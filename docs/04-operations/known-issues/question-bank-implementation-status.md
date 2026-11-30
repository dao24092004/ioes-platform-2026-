# Question Bank Implementation Status Report

**Ngày cập nhật:** 2026-11-18
**Phạm vi:** Module `question-bank` (NestJS trong `services/exam-suite`) + frontend `apps/web`
**Đề tài liên quan:** *"Ứng dụng NoSQL Dgraph hỗ trợ GraphQL trong xây dựng hệ thống quản lý ngân hàng câu hỏi ôn tập"*

> [!IMPORTANT]
> **Báo cáo này được viết lại ngày 2026-11-18.** Bản cũ (2026-09-13) mô tả trạng
> thái *thiết kế* của một hướng tiếp cận đã bị bỏ: backend Question Bank là
> **NestJS** ở `services/exam-suite`, không phải Java ở `services/content-service`.
> Mọi claim trong bản cũ đã được đối chiếu lại với code thật và loại bỏ nếu sai.
> Xem `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`
> cho lịch sử gỡ blocker ngày 2026-11-15.

---

## 1. Tóm tắt điều hành

Trạng thái thật: **read-side Dgraph đã chạy được với dữ liệu thật**, write-side
PostgreSQL là source-of-truth, đồng bộ qua Kafka với cơ chế outbox + idempotent
claim. Phần còn thiếu **không nằm ở ngăn kiến trúc** mà nằm ở:
cạnh đồ thị `similarTo` chưa được sinh trong production, chưa có đo lag đồng bộ,
chưa có load test, và chưa có bước nghiệm thu tài liệu học thuật.

| Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|
| Schema Dgraph GraphQL (7 type) | ✅ Hoàn thành | `database/schemas/dgraph/question-bank-schema.graphql` |
| Write API + outbox (PostgreSQL) | ✅ Hoàn thành | `question-write.service.ts`, `outbox.worker.ts` |
| Kafka sync → Dgraph (idempotent) | ✅ Hoàn thành | `dgraph-sync.consumer.ts`, `topic-sync.consumer.ts` |
| Read API (search / practice / similar) | ✅ Hoàn thành | `question-bank.controller.ts` — 9 endpoint |
| Frontend (component / page / i18n) | ✅ Hoàn thành | `apps/web/src/components/question-bank/`, `pages/{instructor,student}/` |
| Bulk import CSV/TSV | ✅ Hoàn thành | `bulk-import/bulk-import.service.ts` |
| Cold resync (khôi phục Dgraph) | ✅ Hoàn thành | `dgraph-resync.service.ts` + `POST /question-bank/admin/resync` |
| **Cạnh `similarTo` trong production** | ❌ **Chưa có** | Xem §4.1 |
| **`embedding` vector được điền** | ❌ **Chưa có** | Xem §4.2 |
| **Đo lag đồng bộ PG → Dgraph** | ❌ **Chưa có** | Xem §5.1 |
| **Load test k6** | ❌ **Chưa có** | `tests/performance/scenarios/` rỗng |
| **Benchmark multi-node (sharding)** | ❌ **Chưa có** | Xem §5.2 |
| **FR-QB trong BA_DOCUMENT** | ❌ **Chưa có** | Xem §5.3 |
| **ADR-001 approved** | ❌ Đang `Proposed` | Xem §5.4 |

---

## 2. Kiến trúc đã hiện thực

```
Write path (Source of Truth)
  Instructor → REST (api-gateway :8080) → exam-suite :9005
    → PostgreSQL ioes_exam.questions  (transaction + outbox_events, Cùng transaction)
    → Kafka: question-bank.question.{created,updated,deleted,published}
                          ↓
Read path (Dgraph v25.4.0 — read-side, eventually consistent)
  exam-suite consumers → dgraph-reference.resolver → Dgraph upsert (GraphQL mutation)
    → Dgraph /graphql :18080  (7 type: Topic, Question, Skill, QuestionOption, TestCase, AttemptHistory)
                          ↓
  Student/Instructor → REST → exam-suite → Dgraph GraphQL query → response
```

| Thành phần | File |
|---|---|
| Write + outbox (atomic) | `services/exam-suite/src/modules/question-bank/question-write.service.ts` |
| Outbox worker (poll + backoff + DLQ) | `.../outbox.worker.ts` |
| Sync consumer (atomic claim) | `.../dgraph-sync.consumer.ts` |
| Topic sync consumer | `.../topic-sync.consumer.ts` |
| Nested ref resolver (fix Dgraph v25 implicit-node) | `.../dgraph-reference.resolver.ts` |
| Cold resync | `.../dgraph-resync.service.ts` |
| Dgraph client | `.../dgraph.client.ts` |
| GraphQL queries | `.../graphql/queries.ts`, `.../graphql/topic.queries.ts` |

**Điểm kiến trúc đáng chú ý — Dgraph v25 `QuestionFilter` chỉ nhận scalar.**
Vì vậy schema denormalize `topicId: String @search(by: [hash])` song song với quan
hệ `topic: Topic!`. Filter theo topic dùng `topicId` (hash index) để giữ được
`meta.total`; quan hệ đồ thị `topic` vẫn dùng cho traversal. Lý do + trade-off
được ghi ở SPEC §4 D-1.

---

## 3. Số liệu thật đã đo

### 3.1 Test

Lệnh đã chạy thật ngày 2026-11-18:

```bash
# Backend — toàn bộ exam-suite
cd services/exam-suite && npx jest --silent
# → Test Suites: 40 passed, 40 total
# → Tests:       401 passed, 401 total

# Backend — riêng module question-bank
cd services/exam-suite && npx jest src/modules/question-bank --silent
# → Test Suites: 17 passed, 17 total
# → Tests:       186 passed, 186 total

# Frontend — toàn bộ apps/web
cd apps/web && npx vitest run
# → Test Files  20 passed (20)
# → Tests      136 passed (136)
```

> [!NOTE]
> **Coverage chưa đo được.** `@vitest/coverage-v8` chưa được cài trong
> `apps/web/package.json` ⇒ không có số coverage nào là đáng tin cho frontend.
> Báo cáo cũ claim "Frontend Overall 78%" — con số đó **không có cơ sở đo**.
> Backend có `jest --coverage` nhưng chưa chạy trong đợt audit này.
> Việc cài dependency + đo coverage là hạng mục riêng.

### 3.2 Benchmark Dgraph vs PostgreSQL

Nguồn: `docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md`
(scale 20k & 50k câu, 7 kịch bản, kiểm chứng tương đương ngữ nghĩa 10/10).

| Kịch bản | Dgraph | PostgreSQL | Kết luận |
|---|---|---|---|
| S5 — traversal phân cấp topic | **3.06 ms** | 7.44 ms (p50) / 20.37 ms (p95) | Dgraph nhanh hơn **2.43×** |
| S6 — self-join `similarQuestions` + `prerequisites` | **2.98 ms** | 10.98 ms | Dgraph nhanh hơn **3.68×** |
| S1, S2, S3, S7 — point lookup, filter, aggregate | chậm hơn | nhanh hơn **1.5–6×** | PostgreSQL thắng |

**Kết luận khoa học** (trích báo cáo §6.1): lợi thế của Dgraph **chỉ xuất hiện ở
truy vấn traversal đồ thị nhiều cạnh**, không phải engine tổng quát. Đây là cơ
sở cho khuyến nghị R2: dùng Dgraph có chọn lọc, không dùng cho search filter
hay dashboard aggregate.

### 3.3 Quy mô code

| Vùng | Số file | Ghi chú |
|---|---|---|
| `services/exam-suite/src/modules/question-bank/` | 29 file non-spec + 17 spec | Toàn bộ nghiệp vụ Question Bank |
| `apps/web/src/components/question-bank/` | 2 component + 2 test | `QuestionCard` (141 dòng), `QuestionSearch` (137), `QuestionForm` (374) |
| `apps/web/src/services/api/question-bank.api.ts` | 101 dòng | 7 method |
| `apps/web/src/locales/{en,vi}/questionBank.json` | 165 dòng mỗi bản | Dịch đầy đủ |
| `database/schemas/dgraph/question-bank-schema.graphql` | 1 file | 7 type + 2 enum |

---

## 4. Phần còn thiếu (chi tiết)

### 4.1 Cạnh `similarTo` chưa được sinh trong production

Schema khai báo đầy đủ:

```graphql
similarQuestions: [Question] @hasInverse(field: similarTo)
similarTo: [Question] @hasInverse(field: similarQuestions)
```

Nhưng **không có code production nào ghi cạnh này** — grep `similarTo` trong
`services/` và `apps/` (loại trừ test/benchmark) cho **0 kết quả**. Cạnh chỉ
được tạo bởi script nạp dữ liệu benchmark
(`tests/load-data/load-benchmark-dataset.mjs:352`).

**Hệ quả**: `GET /question-bank/questions/:id/similar` trả mảng rỗng trên dữ
liệu thật ⇒ mục tiêu nghiệm thu #3 của ROADMAP §1.1 chưa đạt trên hệ thống
đang chạy. Đồng thời, kịch bản S6 (Dgraph thắng 3.68×) đo trên dataset
benchmark chứ không phải trên luồng nghiệp vụ thật.

**Cần**: cơ chế suy luận `similarTo` — ví dụ cosine similarity trên
`questionText` dùng embedding đã có sẵn ở `ai-suite/ml-worker`, hoặc khai báo
cạnh tường minh khi giảng viên soạn câu hỏi.

### 4.2 `embedding` khai báo nhưng rỗng

```graphql
# NOTE: Dgraph v25 changed embedding directive - dùng plain [Float!] list
embedding: [Float!]
```

Hai vấn đề: (1) consumer không ghi giá trị nào vào field này; (2) Dgraph v25 cần
`@embedding` directive + index HNSW mới query được vector similarity — khai báo
`[Float!]` trần thì **không có index**. ADR-001 §4.1 claim *"Vector embedding cho
recommendation (`@embedding` directive + HNSW index)"* là **overclaim** so với
hiện thực.

### 4.3 Cơ chế bảo trì đồng bộ chưa tự động

- `outbox_events` **không có TTL/cleanup** — bảng phình vô hạn.
- Cả 7 consumer subscribe với `fromBeginning: false` ⇒ nếu Kafka mất retention
  và consumer group bị reset, event cũ **mất vĩnh viễn**.
- `DgraphResyncService` đã tồn tại và có endpoint `POST /question-bank/admin/resync`
  (giới hạn 3 lần/giờ) nhưng là **thủ công**, không có cảnh báo khi Dgraph lệch
  với PostgreSQL.

**Cần**: job định kỳ so `count(questions WHERE status='published')` ở PG với
`aggregateQuestion.count` ở Dgraph → cảnh báo khi lệch. Job này vừa là biện
pháp vận hành, vừa là **bằng chứng "eventual consistency trong thực tế"** mà
luận văn cần.

### 4.4 API write cho Topic / Skill không nằm trong `exam-suite`

ROADMAP §5 Phase C1 liệt kê `POST /question-bank/topics` và
`POST /question-bank/skills`. Thực tế `question-bank.controller.ts` chỉ có 9
endpoint và **không có** endpoint write cho Topic/Skill.

Đây là **quyết định kiến trúc đúng**, không phải thiếu sót: Topic thuộc
`content-service` (`TopicController.java` → `/api/v1/topics`) theo ADR-012, và
được đồng bộ sang Dgraph qua `TopicSyncConsumer` từ Kafka topic
`content.topic.*`. `requiresSkills` vì vậy không bao giờ có nguồn trong hệ
thống hiện tại.

⇒ **Tài liệu cần cập nhật** để phản ánh ranh giới này (xem §6).

### 4.5 `PracticePath` component chưa tồn tại

ROADMAP §5 Phase D1 liệt kê `apps/web/src/components/question-bank/PracticePath.tsx`
— không có file này. Hiện có `PracticePage.tsx` (264 dòng) và
`KnowledgeGraphExplorerPage.tsx` hiển thị cây chủ đề, nhưng chưa có component
trực quan hoá chuỗi `prerequisites → câu hỏi chính → câu hỏi tương tự` — tức là
chưa hiện thực hoá trực quan luận điểm traversal của đề tài.

---

## 5. Phần thiếu cho nghiệm thu luận văn

### 5.1 Chưa đo lag đồng bộ PG → Dgraph

ROADMAP §1.1 mục tiêu #5: *"Lag < 5 giây"*. Chưa có script nào đo. Cách đo:
ghi `created_at` ở PG → poll `queryQuestion(id)` ở Dgraph → `lag = t_found −
t_created`, chạy N=100 lần, lấy p50/p95/p99. Đây là con số **duy nhất** chứng
minh được luận điểm "event-driven sync đủ nhanh cho read-side UX", và nó đo
trên hệ thống thật chứ không phải benchmark tổng hợp.

### 5.2 Chưa có thí nghiệm sharding

Báo cáo benchmark tự ghi nhận ở §6.2 R5: benchmark hiện chỉ đo **single-node**,
nên **chưa kiểm chứng được** tuyên bố về sharding của paper gốc Dgraph
(USENIX 2019 — *"low-latency arbitrary-depth joins in a constant number of
network calls"*). Dựng 3 alpha + zero group, nạp 50k node, chạy lại S5/S6.

### 5.3 Chưa có `FR-QB` trong `BA_DOCUMENT.md`

`docs/01-business/BA_DOCUMENT.md` không có `FR-QB-*` nào (grep `FR-QB` và
`question bank` → 0 kết quả). ROADMAP §5 Phase E3 yêu cầu bổ sung
`FR-QB-001..010`. Thiếu chuỗi traceability `BR-xx → FR-xx → Task N → TC-xx`
(mà `.cursor/rules/09-spec-driven-workflow.mdc` §3 bắt buộc).

### 5.4 ADR-001 còn ở trạng thái `Proposed`

`docs/02-architecture/adr/ADR-001-use-dgraph-for-question-bank.md` là quyết định
kiến trúc cốt lõi của đề tài, đã triển khai thật, nhưng vẫn ghi `Status:
Proposed`. ROADMAP §7.4 DoD yêu cầu *"ADR-001 được approve"*.

### 5.5 Chưa có tài liệu luận văn cho đề tài chính

`docs/05-research/` có 3 paper (agentic-RAG / vision-attention / blockchain) +
benchmark chung, nhưng **đề tài chính không có thư mục riêng** — không có
`methodology.md`, không có `paper-draft.md`. Phần "đóng góp phương pháp" đang
nằm rải rác ở `docs/03-development/specs/` và `docs/03-development/plans/`.

---

## 6. Sai lệch tài liệu đã phát hiện

| # | Tài liệu | Sai lệch |
|---|---|---|
| 1 | ADR-001 §3.2, ROADMAP §2/§3 | Ghi Dgraph **v23.3.0**; thực tế `docker-compose.yml` dùng **v25.4.0**. Toàn bộ blocker 2026-11-15 (RC-1/2/3) là đặc thù v25. |
| 2 | ROADMAP §5 Phase C1 | Liệt kê `POST /skills` + `POST /topics` — đã chuyển sang `content-service` theo ADR-012. |
| 3 | ROADMAP §5 Phase D1 | Liệt kê `PracticePath.tsx` — không tồn tại. |
| 4 | ROADMAP §5 Phase E1 | Liệt kê `tests/performance/question-bank-load.js` — `tests/performance/scenarios/` rỗng. |
| 5 | `question-bank-implementation-status.md` (bản cũ) | Claim 95% hoàn thành, mô tả backend Java ở `content-service` — không tồn tại. |
| 6 | `question-bank-compliance-audit.md` | Claim "100% COMPLIANT"; 5 file Java được dẫn chiếu **không tồn tại** trong repo. |
| 7 | `COMPREHENSIVE_COMPLIANCE_REPORT.md` | Claim "PRODUCTION READY (95%)", "Zero .js files", branch `feature/PROJ-QB-*` — không có branch nào tồn tại. |
| 8 | `question-bank-frontend-implementation.md` | Dẫn chiếu `services/api/question-bank.api.ts` và 2 file E2E không tồn tại. |
| 9 | `E2E_TEST_PLAN.md` | Đánh dấu 3 suite "✅ PASS" nhưng file `.spec.ts` tương ứng **không tồn tại** (chỉ có trong code block mô tả). |

Các tài liệu mục 5–8 đã được viết lại ngày 2026-11-18.

---

## 7. Lộ trình đề xuất

| # | Việc | Effort | Ưu tiên |
|---|---|---|---|
| 1 | Fix label accessibility + 3 test đỏ | 0.5 ngày | ✅ **Đã xong 2026-11-18** |
| 2 | Viết lại 4 báo cáo compliance | 0.5 ngày | ✅ **Đã xong 2026-11-18** |
| 3 | Thêm `FR-QB-001..010` vào `BA_DOCUMENT.md` | 0.5 ngày | 🔴 Cao |
| 4 | Approve ADR-001, ADR-012; đồng bộ version v25 | 0.5 ngày | 🔴 Cao |
| 5 | **Đo lag đồng bộ** (p50/p95/p99, N=100) | 0.5 ngày | 🔴 Cao |
| 6 | Sinh cạnh `similarTo` trong production | 1 ngày | 🔴 Cao |
| 7 | **Đo sharding** (3 alpha) | 1 ngày | 🟠 TB |
| 8 | Viết k6 load test | 0.5 ngày | 🟠 TB |
| 9 | Job so đếm PG ↔ Dgraph + cảnh báo lệch | 0.5 ngày | 🟠 TB |
| 10 | Bổ sung `docs/05-research/dgraph-question-bank/` | 1 ngày | 🟡 Thấp |

---

## 8. Tái lập

```bash
# Backend
cd services/exam-suite && npx jest --silent

# Frontend
cd apps/web && npx vitest run

# Dgraph read-side (cần stack chạy)
curl -X POST http://localhost:18080/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ aggregateQuestion { count } }"}'

# Benchmark Dgraph vs PostgreSQL
# xem docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md §7
```

---

**Báo cáo kế tiếp:** sau khi hoàn tất các hạng mục 🔴 trong §7.
