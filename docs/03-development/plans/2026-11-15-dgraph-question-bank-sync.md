# PLAN — Gỡ blocker đồng bộ Question Bank lên Dgraph (P0)

- **Spec:** `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`
- **Nhánh:** `feature/PROJ-webauthn-passkey-login` (đang làm)
- **Quy mô:** L (>8 file, đổi schema Dgraph + contract filter) ⇒ đã có SPEC, PLAN này là điều kiện cho IMPLEMENT.
- **Bối cảnh:** audit ngày 2026-11-15 phát hiện Dgraph read-side **rỗng hoàn toàn**
  (`aggregateQuestion.count = 0`) dù PostgreSQL có 5 câu hỏi published. Toàn bộ
  event sync đã rơi vào DLQ.

---

## 0. Kết quả xác minh (runtime evidence, không phải suy đoán)

Tất cả kết luận dưới đây đã được kiểm chứng bằng cách gọi trực tiếp Dgraph Alpha
(`http://localhost:18081/graphql`) và đọc Kafka DLQ.

| # | Hiện tượng | Bằng chứng | Nguyên nhân |
|---|-----------|-----------|-------------|
| E1 | Mutation bị reject | `{"errors":[{"message":"unknown field","path":["variable","input","publishedAt"]}]}` | Schema Dgraph thiếu `publishedAt` + `updatedBy` |
| E2 | Edge `topic` fail | `type Topic requires a value for field name` | Consumer gửi `topic: {id}` — node chưa tồn tại ⇒ Dgraph cố tạo implicit node, đòi field `!` |
| E3 | Edge `requiresSkills` fail | `type Skill requires a value for field name` | Không có node Skill; **không có nguồn Skill trong hệ thống** |
| E4 | Edge `prerequisites` fail | `type Question requires a value for field questionText` | Node đích chưa sync ⇒ không đủ field bắt buộc |
| E5 | `topic` không filter được | `{"message":"unknown field","path":["variable","f","topic"]}` | `QuestionFilter` v25 **không có** field `topic` (chỉ có scalar) |
| E6 | `language` filter sai | `{"message":"unknown field","path":["variable","f","language","eq"]}` | `StringTermFilter` chỉ có `allofterms`/`anyofterms` (**scalar**, không phải array) |
| E7 | `min/maxDifficulty` chưa implement | `SearchQuestionDto` có field nhưng `buildFilter` bỏ qua | Dgraph enum hash hỗ trợ `in: [...]` |
| E8 | Topic sync fail | `content.topic.created.dlq` có 1 msg, `content.topic.updated.dlq` có 3 msg | `parentTopic: {id}` khi parent chưa tồn tại ⇒ E2 |
| E9 | Không có nguồn Skill | `\dt` của `ioes_content` và `ioes_exam`: không có bảng `skills`; `skill_ids` NULL ở 5/5 câu | Gap chưa có scope owner |
| E10 | Nguồn Topic OK | `ioes_content.topics` có dữ liệu; `GET /api/v1/topics/{id}` trả `TopicResponse{id,name,slug,parentTopicId,level,isActive,createdAt,updatedAt}` | Dùng để self-heal topic node |

### Quy tắc Dgraph v25 rút ra (áp dụng cho mọi mutation)

1. `upsert: true` + nested ref chỉ có `{id}`:
   - Node đích **đã tồn tại** → OK (chỉ tạo edge).
   - Node đích **chưa tồn tại** → Dgraph cố tạo implicit node ⇒ **bắt buộc đủ mọi
     field không-null** (`Topic`: `name`, `slug`, `createdAt`, `updatedAt`;
     `Question`: `questionText`, `topic`, `questionType`, `difficulty`, `points`,
     `createdBy`, `createdAt`, `updatedAt`).
2. `updateQuestion(set: {prerequisites:[{id}]})` cũng chịu đúng quy tắc trên
   (verify: `type Question requires a value for field questionText`).
3. `QuestionFilter` chỉ chứa **scalar** của `Question`. Filter theo quan hệ phải
   đi qua **denormalized scalar** (`topicId`) hoặc nested query từ `Topic`
   (nested `filter`/`first`/`offset` **có** hoạt động — verify pass).
4. `StringTermFilter.allofterms` / `anyofterms` nhận **1 string** (không phải array).
5. Enum hash filter hỗ trợ `eq` và `in: [A, B, C]`.
6. `has` filter nhận **danh sách tên field**: `not: { has: ["deletedAt"] }` — đúng.

---

## Task 1 — Bổ sung field thiếu trong Dgraph schema (R-1)

| | |
|---|---|
| **Requirement** | R-1 |
| **File sửa** | `database/schemas/dgraph/question-bank-schema.graphql`<br>`infrastructure/dgraph-init/question-bank-schema.graphql` |
| **Test** | `services/exam-suite/src/modules/question-bank/dgraph-schema.contract.spec.ts` (mới) — assert 2 file schema giống nhau và có `publishedAt`, `updatedBy`, `topicId` |

**Nội dung thêm vào `type Question`:**

```graphql
    publishedAt: DateTime @search(by: [day])   # ADR-011 — đã quyết định, chưa implement
    updatedBy: String                           # đối xứng với createdBy
    topicId: String @search(by: [hash])         # denormalized read-model key cho filter theo topic
```

**Ghi chú:**
- `publishedAt` là **ADR-011 đã Approved** nhưng plan ghi "Done" trong khi file
  schema chưa hề được sửa → đây là lỗi traceability, fix ở Task này.
- `topicId` là **denormalization chuẩn của CQRS read-model**: giữ `topic: Topic!`
  nguyên vẹn (quan hệ đồ thị) **và** thêm key scalar để filter + `aggregateQuestion`
  count được. Đây là lý do E5 được giải quyết mà không phải đổi sang nested query
  (nested query không có `aggregate` ⇒ mất `meta.total`).
- Hai file schema phải **giữ nguyên giống nhau** (hiện đang giống) — thêm test
  chống lệch.

---

## Task 2 — Deploy schema lên Dgraph Alpha (R-1)

| | |
|---|---|
| **Requirement** | R-1 |
| **Lệnh** | `curl -X POST http://localhost:18081/admin/schema --data-binary @database/schemas/dgraph/question-bank-schema.graphql` |
| **Verify** | Introspection `__type(name:"AddQuestionInput")` có `publishedAt`, `updatedBy`, `topicId`; `QuestionFilter` có `topicId` |

> Host port theo `infrastructure/docker-compose.override.yml` là **18081**
> (18080 đã bị `brs-backend` chiếm — xem `docs/02-architecture/adr/ADR-010`).

---

## Task 3 — `DgraphSyncConsumer` resolve đầy đủ node đích (R-2)

| | |
|---|---|
| **Requirement** | R-2 |
| **File sửa** | `services/exam-suite/src/modules/question-bank/dgraph-sync.consumer.ts`<br>`services/exam-suite/src/modules/question-bank/content-service.client.ts` (mở rộng `Topic`) |
| **Test** | `services/exam-suite/src/modules/question-bank/dgraph-sync.consumer.spec.ts` (mới)<br>TC-2.1 `should_IncludeTopicNameAndSlug_When_UpsertingQuestion`<br>TC-2.2 `should_SkipRequiresSkills_When_NoSkillSourceAvailable`<br>TC-2.3 `should_BuildPrerequisiteRefs_With_RequiredFields_When_PrerequisiteFound`<br>TC-2.4 `should_OmitPrerequisite_When_NotFoundInPostgres` |

**Chiến lược:**

1. **Topic node** — trước khi upsert question, đảm bảo node Topic tồn tại:
   - `ContentServiceClient.getTopic(topicId)` (ADR-012, đã có sẵn trong module) ⇒
     lấy `name`, `slug`, `level`.
   - Nếu content-service lỗi ⇒ query Dgraph xem topic đã có chưa:
     - đã có → gửi `topic: { id }` (đủ, vì node tồn tại).
     - chưa có → **placeholder** `name = slug = topicId` để không chặn luồng;
       `TopicSyncConsumer` sẽ upsert lại đúng `name`/`slug` sau (idempotent vì `@id`).
   - Luôn gửi `topic: { id, name, slug, createdAt, updatedAt }` ⇒ Dgraph vừa tạo
     node nếu thiếu, vừa update nếu có.
2. **`requiresSkills`** — **loại bỏ khỏi mutation** (xem R-4/gap E9). Không có
   bảng `skills` ở bất kỳ DB nào, `skill_ids` NULL ở 5/5 câu hỏi ⇒ không có
   nguồn để sinh `Skill.name`/`slug` bắt buộc. Ghi vào *Open questions* của SPEC.
3. **`prerequisites`** — dựng nested ref **đầy đủ field bắt buộc** từ PostgreSQL
   (cùng DB, cùng service ⇒ không vi phạm service boundary):
   - `questionText`, `questionType`, `difficulty`, `points`, `createdBy`,
     `createdAt`, `updatedAt` lấy từ bảng `questions`.
   - `topic` dùng **topic đã resolve** của chính câu hỏi hiện tại.
   - Prerequisite không tồn tại trong PG ⇒ **bỏ qua edge** (không làm hỏng cả
     mutation).
4. **Fallback an toàn**: nếu vẫn lỗi Dgraph (ví dụ node đích thiếu field khác),
   log kèm payload đã sanitize + ném lỗi để Kafka retry → DLQ như hiện tại.

---

## Task 4 — `TopicSyncConsumer` xử lý `parentTopic` (R-3)

| | |
|---|---|
| **Requirement** | R-3 |
| **File sửa** | `services/exam-suite/src/modules/question-bank/topic-sync.consumer.ts` |
| **Test** | `services/exam-suite/src/modules/question-bank/topic-sync.consumer.spec.ts` (mới)<br>TC-3.1 `should_IncludeParentTopic_When_ParentAlreadyInDgraph`<br>TC-3.2 `should_OmitParentTopic_When_ParentUnknown` |

- E8 cho thấy `parentTopic: {id}` làm hỏng mutation topic con.
- Fix: trước khi upsert, **kiểm tra parent đã tồn tại trong Dgraph chưa**:
  - có → gửi `parentTopic: { id }`.
  - chưa → upsert topic **không kèm** `parentTopic` (node con vẫn tạo được),
    log warn. Quan hệ cha–con sẽ được set ở lần sync sau của event cha.
- Thêm query helper `GET_TOPIC_BY_ID_QUERY` vào `graphql/topic.queries.ts`.

---

## Task 5 — Sửa `buildFilter` cho đúng semantics Dgraph v25 (R-5)

| | |
|---|---|
| **Requirement** | R-5 |
| **File sửa** | `services/exam-suite/src/modules/question-bank/question-bank.service.ts` |
| **Test** | `services/exam-suite/src/modules/question-bank/question-bank.service.spec.ts` (sửa)<br>TC-5.1 `should_UseTopicIdHashFilter_When_TopicIdProvided`<br>TC-5.2 `should_UseAllofterms_When_LanguageProvided`<br>TC-5.3 `should_UseDifficultyIn_When_MinMaxDifficultyProvided`<br>TC-5.4 `should_ExcludeDeleted_When_BuildingFilter` |

| Filter cũ (sai) | Filter mới | Lý do |
|-----------------|-------------|-------|
| `topic: { id: { eq } }` | `topicId: { eq: dto.topicId }` | E5 — `QuestionFilter` không có `topic`; dùng denormalized `topicId` (Task 1) |
| `language: { eq }` | `language: { allofterms: dto.language }` | E6 — `StringTermFilter` chỉ có `allofterms`/`anyofterms` |
| (thiếu) | `difficulty: { in: [MIN..MAX] }` | E7 — enum hash hỗ trợ `in` |
| `not: { has: ['deletedAt'] }` | giữ nguyên | verify pass |

- `minDifficulty`/`maxDifficulty` là **số 1..5** ⇒ map sang danh sách enum
  `Difficulty` trong khoảng rồi dùng `in`.
- Cập nhật comment trong `SEARCH_QUESTIONS_QUERY` (đang mô tả sai filter).

---

## Task 6 — Đồng bộ lại dữ liệu và verify (R-6)

| | |
|---|---|
| **Requirement** | R-6 |
| **Lệnh** | 1. `docker exec ioes-dgraph-alpha curl ... /admin/schema` (Task 2)<br>2. Khởi động `exam-suite` (consumer Kafka) + `content-service`<br>3. Trigger resync: `POST /api/question-bank/admin/resync` (admin token)<br>4. Verify: `aggregateQuestion { count } > 0` và `queryQuestion` trả đúng 5 câu |
| **Verify** | Output thật của GraphQL query + `GET /api/question-bank/questions/search?limit=10` |

- Kiểm tra topic `00000000-0000-0000-0000-000000000001` có tồn tại ở
  `ioes_content.topics` (đã verify: **có**) ⇒ 5 câu hỏi published đều trỏ topic
  này ⇒ sau khi fix, cả 5 câu phải sync được.
- 5 câu hỏi không có `prerequisites`/`skill_ids` ⇒ giữa chừng sẽ ra 5/5.

---

## KẾT QUẢ THỰC THI (cập nhật 2026-11-15)

### Task 1 — Schema Dgraph ✅

Thêm vào `type Question` (cả 2 file, giữ giống nhau):
`publishedAt: DateTime @search(by: [day])`, `updatedBy: String`, `topicId: String @search(by: [hash])`.

### Task 2 — Deploy schema ✅

```
curl -X POST http://localhost:18081/admin/schema --data-binary @database/schemas/dgraph/question-bank-schema.graphql
```
Introspection `__type(name:"AddQuestionInput")` → có `publishedAt`, `updatedBy`, `topicId`;
`QuestionFilter` → có `topicId`.

### Task 3 — `DgraphSyncConsumer` resolve đầy đủ node đích ✅

- Thêm `DgraphReferenceResolver` (`services/exam-suite/src/modules/question-bank/dgraph-reference.resolver.ts`)
  + `dgraph-reference.resolver.spec.ts` (5 test).
- `requiresSkills` bị loại khỏi mutation (OQ-1).
- `prerequisites` dựng từ PostgreSQL, thiếu thì bỏ edge.
- **Bổ sung sau verify (2026-11-15):** `GET_TOPIC_BY_ID_QUERY` lấy thêm
  `createdAt`/`updatedAt`; resolver giữ nguyên timestamp của node Topic đã có,
  tránh `upsert: true` ghi đè `createdAt` topic mỗi lần sync câu hỏi.
  Test: `should_PreserveTopicTimestamps_When_ResolvedFromDgraphCache`.

### Task 4 — `TopicSyncConsumer` xử lý `parentTopic` ✅

`topicExists()` check trước khi gắn `parentTopic`; thêm `TOPIC_EXISTS_QUERY`,
`GET_TOPIC_BY_ID_QUERY`.

### Task 5 — `buildFilter` đúng semantics Dgraph v25 ✅

| Filter | Cú pháp mới |
|--------|--------------|
| topic | `topicId: { eq }` |
| language | `language: { allofterms }` |
| difficulty | `difficulty: { eq }` |
| min/maxDifficulty | `difficulty: { in: [enum...] }` |
| soft delete | `not: { has: ['deletedAt'] }` |

### Task 6 — Đồng bộ và verify ✅ (bằng chứng thật)

Cách trigger (không cần admin token của `auth-service`): insert trực tiếp vào
`ioes_exam.outbox_events` với `topic='question-bank.question.updated'`,
`status='PENDING'` → `OutboxWorker` publish → `DgraphSyncConsumer` upsert.

Kết quả đo:

| Hạng mục | Trước | Sau |
|----------|-------|-----|
| `aggregateQuestion.count` | 0 | **5** (khớt `ioes_exam.questions` published) |
| `queryQuestion` | `[]` | 5 câu có `questionText`, `topicId`, `publishedAt`, `difficulty`, `language` |
| Topic `00000000-...0001` trong Dgraph | không có | `name="Probe Topic Uniq"`, `slug="probe-topic-uniq"` |
| DLQ `question-bank.question.updated.dlq` | tăng liên tục | **không tăng** sau resync (offset giữ nguyên `0:41 / 1:43 / 2:39`) |

Dọn 5 node test cũ (`q-A`,`q-B`,`q-C`,`q-G`,`q-H` — không có trong PostgreSQL,
do test mutation thủ công trước đó) để read-model khớp đúng PG.

### Task 7 — Kiểm chứng bằng lệnh thật ✅

| Lệnh | Kết quả |
|------|---------|
| `cd services/exam-suite && pnpm jest` | **40 suites / 401 tests pass** |
| `cd services/exam-suite && npx tsc --noEmit -p tsconfig.json` | exit 0, không lỗi |
| `cd services/exam-suite && pnpm lint` | ❌ **pre-existing**: không có file `.eslintrc*` trong `services/exam-suite` ⇒ ESLint báo "couldn't find a configuration file". Không phải lỗi do thay đổi P0 (không có config nào để lint). |

---

## Ngoài phạm vi P0 (chuyển P1/P2)

| Hạng mục | Lý do không làm ở P0 |
|----------|---------------------|
| Đối chiếu contract FE/BE (`id`/`uid`, `items`/`questions`, `meta.total`) | Độc lập với data sync; làm sau khi Dgraph có dữ liệu thật |
| Nới `@IsUUID('4')` → `@IsUUID()` cho `SearchQuestionDto.topicId` | External id từ content-service; topic seed là UUID v0 ⇒ filter topic trả 400 (SPEC OQ-5) |
| Service-to-service auth cho `ContentServiceClient` | Endpoint topics của content-service yêu cầu JWT ⇒ 403; đường event-driven (ADR-012) đã cover (SPEC OQ-6) |
| `htmlFor`/`id` trong `QuestionSearch.tsx` (3 test Vitest fail) | Không liên quan P0 |
| `data-testid` cho Playwright | Không liên quan P0 |
| `useTranslation` cho component | Không liên quan P0 |
| `DGRAPH_*` trong Helm `values.yaml` | Hạ tầng, cần review riêng |
| Đăng ký `CacheInterceptor` cho `@Cache` | Độc lập |
| Cập nhật `ADR-001`/`ADR-011`/`ADR-012` + `known-issues` | Làm sau khi P0 verify xong, để mô tả đúng trạng thái thật |
| Nguồn Skill (bảng `skills`, skill service) | Gap nghiệp vụ, cần scope owner mới (SPEC Open questions) |
| Purge 123 message DLQ cũ | Dữ liệu lịch sử trước fix — giữ lại để audit luận văn đồ án |
