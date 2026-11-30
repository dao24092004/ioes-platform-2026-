# SPEC — Gỡ blocker đồng bộ Question Bank lên Dgraph (read-side rỗng)

- **Plan:** `docs/03-development/plans/2026-11-15-dgraph-question-bank-sync.md`
- **Ngày:** 2026-11-15
- **Quy mô:** L (đổi schema Dgraph + contract filter + 2 consumer + service) ⇒ SPEC + PLAN + cập nhật ADR liên quan.
- **Nguồn:** audit ngày 2026-11-15 trên nhánh `feature/PROJ-webauthn-passkey-login`.

---

## 1. Problem statement

Đề tài *"Ứng dụng cơ sở dữ liệu NoSQL Dgraph hỗ trợ GraphQL trong xây dựng hệ thống
quản lý ngân hàng câu hỏi ôn tập"* phụ thuộc vào **Dgraph read-side có dữ liệu thật**.

Trạng thái thực tế (runtime, đo ngày 2026-11-15):

| Tầng | Trạng thái |
|------|-----------|
| PostgreSQL `ioes_exam.questions` | ✅ 5 câu `status=published`, `topic_id` hợp lệ |
| Kafka `question-bank.question.*` | ✅ có event |
| Consumer → Dgraph | ❌ **mọi mutation bị reject** |
| Dgraph `aggregateQuestion.count` | ❌ **0** |
| DLQ `question-bank.question.updated.dlq` | ❌ 99 message |

⇒ Read-side rỗng ⇒ search/practice/topic-tree trả `items: []` ⇒ tính năng cốt lõi
của đề tài **chưa chạy được dù 1 câu hỏi nào**.

**Đối chiếu tài liệu hiện có (sai lệch phải ghi nhận, không tự "cho khớp"):**

- `docs/04-operations/known-issues/question-bank-implementation-status.md` ghi "95% hoàn thành" — **không đúng**; backend thật là NestJS ở `services/exam-suite`, không phải Java.
- `docs/02-architecture/adr/ADR-011-dgraph-schema-add-published-at.md` §"Migration plan" đánh dấu ✅ Done cho bước edit schema — **file schema chưa hề được sửa**.

---

## 2. Root cause

Không phải một lỗi đơn lẻ mà là **3 nhóm lỗi độc lập cùng chặn luồng**:

### RC-1 — Contract lệch giữa consumer payload và Dgraph schema

`DgraphSyncConsumer` gửi `publishedAt` + `updatedBy` (đúng contract event ở
`libs/common-node/src/events/question-event.ts:21-23`) nhưng schema Dgraph không
khai báo 2 field này ⇒ `unknown field` ⇒ mutation reject ⇒ circuit breaker OPEN ⇒
99 event rơi DLQ.

`publishedAt` đã được **ADR-011 Approved** nhưng chưa implement — gap traceability.

### RC-2 — Nested edge mutation khi node đích chưa tồn tại

Dgraph v25 `upsert: true` với nested ref chỉ `{id}`:

- node đích **đã có** → tạo edge, OK.
- node đích **chưa có** → Dgraph cố tạo *implicit node* ⇒ đòi đủ field `!`.

⇒ `topic: {id}`, `requiresSkills: [{id}]`, `prerequisites: [{id}]` đều fail khi
node đích chưa sync. Và `requiresSkills` **vĩnh viễn** fail vì không tồn tại
nguồn Skill.

### RC-3 — Filter shape không tương thích `QuestionFilter` v25

`buildFilter` (`question-bank.service.ts:366-400`) dùng shape cũ:

- `topic: { id: { eq } }` ⇒ `unknown field topic` (filter chỉ nhận scalar).
- `language: { eq }` ⇒ `unknown field eq` (`StringTermFilter` chỉ có `allofterms`/`anyofterms`).
- `minDifficulty`/`maxDifficulty` có trong DTO nhưng **không được dùng**.

⇒ mọi search có `topicId` hoặc `language` trả **HTTP 500**.

---

## 3. Requirements

| ID | Requirement | Traceability |
|----|-------------|--------------|
| **R-1** | Dgraph schema phải khai báo `publishedAt: DateTime`, `updatedBy: String` và `topicId: String @search(by: [hash])` trên `type Question`; schema phải được deploy lên Dgraph Alpha và verify bằng introspection | ADR-011 §2 (publishedAt), RC-1, RC-3 |
| **R-2** | `DgraphSyncConsumer` phải upsert được Question khi node `Topic`/`Skill`/prerequisite chưa tồn tại trong Dgraph, mà **không** làm hỏng toàn bộ mutation | RC-2, E2/E3/E4 |
| **R-3** | `TopicSyncConsumer` phải upsert được Topic có `parentTopic` mà không phụ thuộc thứ tự event cha–con | RC-2, E8 |
| **R-4** | Câu hỏi đã publish phải xuất hiện trong Dgraph read-side, `aggregateQuestion.count > 0` | mục tiêu đề tài |
| **R-5** | `GET /api/question-bank/questions/search` phải hỗ trợ đầy đủ filter (`q`, `questionType`, `difficulty`, `topicId`, `language`, `minDifficulty`, `maxDifficulty`) mà **không** trả 500 | RC-3, E5/E6/E7 |
| **R-6** | Mọi claim trong báo cáo phải kèm lệnh đã chạy và output thật | `.cursor/rules/10-ai-agent-discipline.mdc` §4 |

### Non-goals (P0)

- Không tạo nguồn Skill mới (cần scope owner nghiệp vụ).
- Không đối chiếu contract frontend ↔ backend (P1).
- Không sửa hạ tầng Helm / CI (P2).

---

## 4. Design decisions

### D-1 — Denormalize `topicId` thay vì đổi sang nested query

Hai lựa chọn cho filter theo topic:

| | A. Nested query từ `Topic` | **B. Denormalized `topicId` (chọn)** |
|---|---|---|
| Cách làm | `queryTopic(filter:{id:{eq}}){ questions(first, offset, filter) }` | `queryQuestion(filter:{topicId:{eq}})` |
| `meta.total` | ❌ không có `aggregate` cho nested list | ✅ `aggregateQuestion(filter)` chạy được |
| Phân trang | ✅ `first`/`offset` | ✅ `first`/`offset` |
| Query plan | 1 query, nhưng phải đổi shape response | 1 query, giữ nguyên shape |
| Đánh đổi | không | denormalize 1 field, phải set trong consumer |

**Chọn B** vì API search đã cam kết trả `meta.total` (`SearchQuestionDto` → `meta.page/limit/total`); option A làm mất đúng phần cần nhất. Denormalization là pattern chuẩn của CQRS read-model (`courseId` trong schema đã làm y hệt).

Quan hệ đồ thị `topic: Topic!` **giữ nguyên** — không mất tính năng graph traversal.

### D-2 — Đủ field bắt buộc cho nested ref thay vì bỏ edge

Thay vì bỏ `topic`/`prerequisites` (mất quan hệ), ta gửi **nested ref đầy đủ field
bắt buộc** ⇒ Dgraph vừa tạo node nếu thiếu, vừa nối edge nếu có. Đây là cách
Dgraph v25 hỗ trợ "upsert có điều kiện".

- `topic` ⇒ lấy `name`/`slug` từ `ContentServiceClient` (ADR-012 đã có sẵn trong
  module `question-bank`), fallback placeholder nếu content-service lỗi.
- `prerequisites` ⇒ lấy từ PostgreSQL (cùng service `exam-suite` ⇒ không vi phạm
  service boundary vì không có FK giữa 2 DB).
- `requiresSkills` ⇒ **loại bỏ** (xem D-3).

### D-3 — `requiresSkills` tạm không đồng bộ (không có nguồn)

| Kiểm tra | Kết quả |
|----------|---------|
| Bảng `skills` trong `ioes_content` | ❌ không có |
| Bảng `skills` trong `ioes_exam` | ❌ không có |
| `questions.skill_ids` | NULL ở 5/5 câu |
| Consumer/service nào sinh `Skill` | ❌ không có |

`Skill.name` và `Skill.slug` là field bắt buộc trong schema, không có nguồn để sinh ⇒
mọi lần gửi `requiresSkills` đều fail ⇒ toàn bộ mutation question fail theo.

→ P0: **không gửi** `requiresSkills`. Ghi vào Open questions để scope owner quyết
định (thêm bảng `skills` ở content-service + topic/skill sync, hoặc bỏ `Skill` khỏi
schema).

### D-4 — `TopicSyncConsumer` không phụ thuộc thứ tự event

Dùng **query existence check** trước khi gắn `parentTopic`:

- parent đã tồn tại → `parentTopic: { id }`.
- parent chưa tồn tại → upsert topic **không** `parentTopic`; quan hệ cha–con được
  set ở lần sync sau của event cha.

Cách này giữ được tính idempotent và không cần state ngoài.

---

## 5. Acceptance criteria

| # | Tiêu chí | Kiểm chứng | Kết quả 2026-11-15 |
|---|----------|-----------|--------------------|
| AC-1 | Schema Dgraph có `publishedAt`, `updatedBy`, `topicId` | `__type(name:"AddQuestionInput")` introspection | ✅ pass |
| AC-2 | 2 file schema giống nhau | test `dgraph-schema.contract.spec.ts` | ✅ pass |
| AC-3 | Upsert question thành công khi topic chưa tồn tại | test consumer TC-2.1 + live mutation | ✅ pass (5/5 câu) |
| AC-4 | Không còn field lạ trong mutation | live mutation không trả `unknown field` | ✅ pass |
| AC-5 | Search filter đủ 7 nhánh, không 500 | test `question-bank.service.spec.ts` + live query | ✅ pass (mọi filter HTTP 200) |
| AC-6 | `aggregateQuestion.count >= 5` | live GraphQL query | ✅ `count = 5` (khớt PG) |
| AC-7 | `GET /api/question-bank/questions/search?limit=10` trả `items.length > 0` | live HTTP call | ✅ `items=5, meta.total=5` |
| AC-8 | Test mới xanh, type-check/lint không có lỗi mới | `pnpm test`, `pnpm type-check`, `pnpm lint` | ✅ `40 suites / 401 tests` pass; `tsc --noEmit` exit 0 |

### 5.1 Bằng chứng runtime (đo ngày 2026-11-15, sau khi restart `exam-suite`)

`aggregateQuestion.count = 5` — khớp đúng 5 câu `status=published` trong
`ioes_exam.questions` (câu `...0001` đã soft-delete nên không tính).

Search API (HTTP thật, token HS256 ký bằng `JWT_SECRET` dùng chung):

| Filter | HTTP | `items` | `meta.total` |
|--------|------|---------|--------------|
| (không filter) | 200 | 5 | 5 |
| `language=vi` | 200 | 5 | 5 |
| `q=Promise` | 200 | 1 | 1 |
| `questionType=true_false` | 200 | 2 | 2 |
| `difficulty=easy` | 200 | 2 | 2 |
| `minDifficulty=1&maxDifficulty=5` | 200 | 5 | 5 |
| `minDifficulty=2&maxDifficulty=3` | 200 | 4 | 4 |
| `topicId=<uuid-v4 không tồn tại>` | 200 | 0 | 0 |

### 5.2 Hệ quả phát hiện khi verify (đã xử lý trong P0)

1. **`topicId` DTO chặn UUID không phải v4.** `SearchQuestionDto.topicId` dùng
   `@IsUUID('4')`, còn topic trong seed `00000000-0000-0000-0000-000000000001`
   là UUID version 0 ⇒ `POST/GET search?topicId=...` trả **400 "topicId must be a
   UUID"**. Đây là hạn chế validation của DTO, **không** phải lỗi filter Dgraph
   (`filters['topicId'] = { eq }` đã được verify hoạt động bằng GraphQL thuần).
   → Chuyển sang P1: nới `@IsUUID('4')` → `@IsUUID()` cho `topicId`, vì `topicId`
   là **external id** từ content-service (không phải id do exam-suite sinh ra).

2. **Topic trong Dgraph bị ghi đè timestamp.** `addQuestion(upsert: true)` với
   nested `topic` **ghi đè field của node Topic đã tồn tại**. Resolver trước đó
   gán `createdAt = updatedAt = now` mỗi lần sync câu hỏi ⇒ `createdAt` của topic
   bị "trôi" theo thời gian sync. Đã sửa: `GET_TOPIC_BY_ID_QUERY` lấy thêm
   `createdAt`/`updatedAt` và resolver giữ nguyên timestamp của node đã có
   (test `should_PreserveTopicTimestamps_When_ResolvedFromDgraphCache`).

3. **Topic `00000000-...0001` lúc đầu có `name = slug = topicId` (placeholder).**
   Nguyên nhân: `GET /api/v1/topics/{id}` của content-service yêu cầu JWT
   (`SecurityConfig.anyRequest().authenticated()`) ⇒ `ContentServiceClient`
   không có token ⇒ 403 ⇒ resolver fallback sang placeholder. Đường **event-driven
   (ADR-012) vẫn đúng**: `PATCH /api/v1/topics/{id}` → `TopicUpdatedEvent` →
   `TopicSyncConsumer` → Dgraph, và topic trong Dgraph đã có đúng
   `name="Probe Topic Uniq"`, `slug="probe-topic-uniq"`. ⇒ Đây là **fallback
   tạm**, không phải blocker. Gap thật: `ContentServiceClient` chưa có cơ chế
   service-to-service auth ⇒ chuyển P1.

4. **DLQ còn 123 message cũ** (`question-bank.question.updated.dlq`, tất cả
   `occurredAt` ngày 2026-11-14, trước khi fix). Sau khi fix, resync lại 5 câu
   **không sinh message DLQ mới** (offset DLQ giữ nguyên `0:41 / 1:43 / 2:39`).
   ⇒ DLQ backlog là dữ liệu lịch sử, có thể purge sau khi xác nhận không còn
   message mới (giữ lại để audit luận văn đồ án).

---

## 6. Open questions

| # | Câu hỏi | Người quyết định | Trạng thái |
|---|---------|------------------|-----------|
| OQ-1 | Nguồn Skill sẽ đặt ở đâu (content-service table `skills`? hay AI-suite?) và ai là owner? | Product/BA | **Chặn `requiresSkills`** — tạm bỏ ở P0 |
| OQ-2 | `ADR-001` mô tả backend Java còn thực tế là NestJS — cập nhật ADR hay viết ADR-013 supersede? | Solution Architect | P2 |
| OQ-3 | Có cần `Skill` trong schema khi chưa có nguồn, hay gỡ tạm? | Solution Architect | P2 — gỡ schema cần `--reset` (mất data) nên hoãn |
| OQ-4 | `DGRAPH_URL` host port trong Helm values chưa có → set default nào cho cluster? | DevOps | P2 |
| OQ-5 | `SearchQuestionDto.topicId` dùng `@IsUUID('4')` nhưng topic id là external id từ content-service (seed dùng UUID v0) ⇒ filter theo topic bị 400. Nới thành `@IsUUID()` hay giữ nguyên và sửa seed? | Solution Architect | **P1** — đã ghi nhận ở §5.2 |
| OQ-6 | `ContentServiceClient` (exam-suite → content-service) không có service-to-service credential ⇒ `GET /api/v1/topics/{id}` trả 403. Cơ chế nào: token riêng cho service, hay chỉ dựa vào event-driven (ADR-012) + Dgraph cache? | Solution Architect | **P1** — event-driven đã cover, HTTP chỉ là fallback tối ưu |

---

## 7. References

- `docs/02-architecture/adr/ADR-001-use-dgraph-for-question-bank.md`
- `docs/02-architecture/adr/ADR-011-dgraph-schema-add-published-at.md` (Approved, chưa implement)
- `docs/02-architecture/adr/ADR-012-separate-topic-management.md`
- `database/schemas/dgraph/question-bank-schema.graphql`
- `services/exam-suite/src/modules/question-bank/{dgraph-sync.consumer.ts,topic-sync.consumer.ts,question-bank.service.ts,dgraph-enum.mapper.ts}`
- `libs/common-node/src/events/question-event.ts`
- Dgraph v25 GraphQL docs: https://dgraph.io/docs/graphql/schema/
