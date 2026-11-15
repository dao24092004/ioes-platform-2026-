# 📊 Benchmark thực nghiệm: Dgraph (GraphQL) vs PostgreSQL

> **Ngày chạy:** 2026-11-15
> **Mục tiêu:** Đo định lượng hiệu quả của lựa chọn kiến trúc **CQRS read-side bằng
> Dgraph + GraphQL** cho ngân hàng câu hỏi ôn tập, so với truy vấn trực tiếp
> PostgreSQL (source-of-truth).
> **Phạm vi:** đề tài *"Ứng dụng cơ sở dữ liệu NoSQL Dgraph hỗ trợ GraphQL trong
> xây dựng hệ thống quản lý ngân hàng câu hỏi ôn tập"*.

---

## 1. Tóm tắt điều học

| # | Phát hiện | Bằng chứng |
|---|-----------|------------|
| **F1** | **Dgraph thắng rõ ở truy vấn traversal đồ thị nhiều cạnh** — đúng nơi kiến trúc KG có lợi thế. | S6 (câu hỏi liên quan): Dgraph nhanh hơn **1.74× (20k)** → **3.68× (50k)**. S5 (traversal 2 cấp): **1.23× → 2.43×**. |
| **F2** | **Khoảng cách traversal mở rộng theo quy mô dữ liệu, không hẹp lại.** Từ 20k → 50k câu, lợi thế Dgraph ở S6 tăng từ 1.74× lên 3.68×; p95 của PostgreSQL ở S5 tăng 2.7× (7.61 → 20.37 ms) trong khi Dgraph gần như không đổi (3.55 → 4.17 ms). | Bảng §4. |
| **F3** | **PostgreSQL thắng ở truy vấn phẳng + aggregate.** Point lookup, filter theo topic+độ khó, group-by count — PostgreSQL nhanh hơn 2–6×. | S1: 0.38×; S3: 0.17–0.36×; S7: 0.14×. |
| **F4** | **Chi phí cố định của tầng GraphQL ~1.5–2.5 ms.** Mọi truy vấn Dgraph đều có phần trần ~2.7–3 ms do phân giải GraphQL + network hop, kể cả truy vấn point lookup chỉ trả 1 node. | S1 p50 = 2.89 ms (20k) / 2.96 ms (50k) — không đổi theo dataset. |
| **F5** | **Chi phí ghi bất đối xứng: Dgraph đắt hơn ~5×.** Nạp 50k câu: PostgreSQL 7.6 s vs Dgraph 34.7 s (đã trừ 3 s `drop_all`). | §5. |
| **F6** | **Kết luận kiến trúc:** Dgraph **không** nên thay PostgreSQL ở tầng query tổng quát; nó nên ở **tầng traversal đồ thị** (gợi ý câu hỏi liên quan, lộ trình prereq, cây chủ đề) — nơi mà SQL phải self-join/recursive CTE và chi phí tăng theo độ sâu. | Tổng hợp §6. |

---

## 2. Thiết kế thí nghiệm

### 2.1. Môi trường

| Thành phần | Cấu hình |
|-------------|----------|
| **Dgraph** | `v25.4.0`, **single alpha** (không sharding), zero 1 node, RAM limit 3 GB, GraphQL endpoint `http://localhost:18180/graphql` |
| **PostgreSQL** | `15.19` (Alpine), single node, RAM limit 1 GB, database riêng `ioes_bench` |
| **Schema Dgraph** | **Đúng** schema production: `database/schemas/dgraph/question-bank-schema.graphql` |
| **Client** | Node.js v22.22.1, `fetch` (undici) cho HTTP, `pg@8.23.1` cho PostgreSQL |
| **Số lần đo** | 100 lần/scenario, 20 lần warmup, tuần tự (không tải song song) |

> ⚠️ **Giới hạn thiết bị:** Dgraph và PostgreSQL **cùng chạy trên một máy** (23 GB RAM,
> disk NVMe 99% đã dùng). Vì vậy số đo **không** phản ánh hiệu năng production và
> **không** nên dùng để so sánh với kết quả trong bài báo học thuật khác.

### 2.2. Dataset

Sinh bằng PRNG deterministic (mulberry32, seed `20261115`) — tái lập 100%:

```bash
node tests/load-data/generate-benchmark-dataset.mjs --questions 50000 --topics 200 --skills 400 --out /tmp/ioes-bench-50k
```

| Mốc | Câu hỏi | Chủ đề | Kỹ năng | Cạnh `prerequisites` | Cạnh `similarTo` | Cạnh `requiresSkills` |
|-----|---------|--------|----------|----------------------|------------------|---------------------|
| **20k** | 20 000 | 200 (3 cấp: 30/54/116) | 400 | 25 735 | 14 910 | 39 913 |
| **50k** | 50 000 | 200 | 400 | 64 544 | 37 346 | 99 492 |

Cùng một dataset được nạp vào **cả hai** engine (`bench-*` prefix để không lẫn với
dữ liệu thật).

### 2.3. Bảo đảm công bằng

| Điểm | Cách thực hiện |
|------|----------------|
| **Cùng index** | PostgreSQL được dựng index tương đương `@search` của Dgraph: GIN(`to_tsvector('simple', …)`) cho fulltext, B-tree cho hash/enum/term. Xem `tests/load-data/bench-postgres-schema.sql`. |
| **Cùng ngữ nghĩa** | Mỗi truy vấn SQL được viết lại tương đương Dgraph: `anyoftext` (OR) ⇔ `to_tsquery('simple', 'a | b')`; không stem, không stopword ở cả hai. |
| **Kiểm chứng kết quả** | Script `verify-benchmark-equivalence.mjs` so **tập id** của cả hai engine cho 10 case ⇒ **10/10 match, Jaccard = 1.0** ở cả hai mốc 20k và 50k. |
| **Không chạm production** | Dgraph production (`18081`) và DB `ioes_exam` không bị đụng; benchmark dùng instance Dgraph riêng + DB `ioes_bench`. |
| **Cùng thứ tự điều kiện** | `warmup` 20 lần trước khi đo, để JIT/plan cache ổn định. |

---

## 3. Các kịch bản đo

| ID | Kịch bản | Ý nghĩa nghiệp vụ | Loại truy vấn |
|----|----------|---------------------|----------------|
| **S1** | Point lookup 1 câu hỏi theo id (+ join topic, skills) | Mở màn hình chi tiết câu hỏi | Phẳng + join |
| **S2** | Full-text search (OR), top-20 + tổng số | Tìm kiếm trong ngân hàng câu hỏi | Text index |
| **S3** | Filter topic + difficulty + language, phân trang + tổng số | **Hot-path của `GET /question-bank/questions/search`** | Phẳng + filter |
| **S4** | Traversal cấp 1: topic → questions | Đọc cạnh `topic` của Knowledge Graph | Đồ thị 1 hop |
| **S5** | Traversal cấp 2: topic → subTopics → questions | Cây chủ đề nhiều cấp, lộ trình ôn tập | **Đồ thị 2 hop** |
| **S6** | Câu hỏi liên quan: `similarQuestions` + `prerequisites` + `dependents` | Gợi ý câu ôn tiếp theo | **Đồ thị self-join** |
| **S7** | Group-by count theo độ khó | Dashboard thống kê | Aggregate |

Mỗi kịch bản có **hai** truy vấn (GraphQL + SQL) được viết cạnh nhau trong
`tests/performance/bench-dgraph-vs-postgres.mjs` để đảm bảo dễ đối chiếu khi
review.

---

## 4. Kết quả

### 4.1. Mốc 20 000 câu hỏi

| Kịch bản | Dgraph p50 | PG p50 | Dgraph p95 | PG p95 | Dgraph p99 | PG p99 | Dgraph nhanh hơn |
|---|---|---|---|---|---|---|---|
| S1-point-lookup | 2.96 ms | 1.03 ms | 3.84 ms | 1.37 ms | 4.24 ms | 1.46 ms | **0.35×** |
| S2-fulltext-search | 3.98 ms | 3.74 ms | 5.17 ms | 5.54 ms | 6.60 ms | 6.18 ms | **0.94×** |
| S3-filter-paginate | 7.98 ms | 1.39 ms | 8.89 ms | 2.22 ms | 10.60 ms | 2.24 ms | **0.17×** |
| S4-traversal-1hop | 2.91 ms | 1.38 ms | 3.73 ms | 2.43 ms | 4.12 ms | 2.52 ms | **0.47×** |
| **S5-traversal-2hop** | **2.67 ms** | 3.28 ms | **3.55 ms** | 7.61 ms | **3.91 ms** | 8.08 ms | **1.23×** ✅ |
| **S6-related-questions** | **2.79 ms** | 4.86 ms | **3.37 ms** | 6.37 ms | **3.64 ms** | 6.54 ms | **1.74×** ✅ |
| S7-group-by | 3.86 ms | 0.61 ms | 6.02 ms | 0.93 ms | 6.35 ms | 0.96 ms | **0.16×** |

### 4.2. Mốc 50 000 câu hỏi

| Kịch bản | Dgraph p50 | PG p50 | Dgraph p95 | PG p95 | Dgraph p99 | PG p99 | Dgraph nhanh hơn |
|---|---|---|---|---|---|---|---|
| S1-point-lookup | 2.96 ms | 1.11 ms | 3.72 ms | 1.42 ms | 3.85 ms | 1.43 ms | **0.38×** |
| S2-fulltext-search | 7.66 ms | 5.60 ms | 9.80 ms | 10.09 ms | 12.78 ms | 11.49 ms | **0.73×** |
| S3-filter-paginate | 10.62 ms | 3.80 ms | 12.07 ms | 9.10 ms | 13.27 ms | 9.62 ms | **0.36×** |
| S4-traversal-1hop | 4.03 ms | 2.96 ms | 4.92 ms | 4.68 ms | 9.14 ms | 5.76 ms | **0.73×** |
| **S5-traversal-2hop** | **3.06 ms** | 7.44 ms | **4.17 ms** | 20.37 ms | **4.44 ms** | 21.18 ms | **2.43×** ✅ |
| **S6-related-questions** | **2.98 ms** | 10.98 ms | **3.41 ms** | 13.12 ms | **3.59 ms** | 13.38 ms | **3.68×** ✅ |
| S7-group-by | 6.38 ms | 0.87 ms | 9.61 ms | 1.18 ms | 10.05 ms | 1.27 ms | **0.14×** |

### 4.3. Biểu đồ xu hướng (p50, ms)

```
20k câu                          50k câu
S1  ██ DG 2.96  █ PG 1.03        ██ DG 2.96  █ PG 1.11
S2  ████ DG 3.98 ████ PG 3.74    ████████ DG 7.66 ██████ PG 5.60
S3  ████████ DG 7.98 █ PG 1.39   ███████████ DG 10.62 ████ PG 3.80
S4  ███ DG 2.91  █ PG 1.38       ████ DG 4.03  ███ PG 2.96
S5  ██ DG 2.67   ███ PG 3.28      ███ DG 3.06   ████████ PG 7.44   ◄ Dgraph thắng
S6  ██ DG 2.79   █████ PG 4.86    ███ DG 2.98   ███████████ PG 10.98 ◄ Dgraph thắng mạnh
S7  ████ DG 3.86 █ PG 0.61       ██████ DG 6.38 █ PG 0.87
```

### 4.4. Độ ổn định của phép đo

Hai lần chạy độc lập ở mốc 20k (trước và sau khi chạy Prettier) cho kết quả:

| Kịch bản | Lần 1 (p50) | Lần 2 (p50) | Chênh lệch |
|-----------|-------------|-------------|------------|
| S1 | 2.89 / 1.13 | 2.96 / 1.03 | ±3% / ±9% |
| S2 | 4.17 / 3.64 | 3.98 / 3.74 | ±5% / ±3% |
| S3 | 7.94 / 1.37 | 7.98 / 1.39 | ±1% / ±1% |
| S4 | 3.01 / 1.42 | 2.91 / 1.38 | ±3% / ±3% |
| S5 | 2.78 / 3.30 | 2.67 / 3.28 | ±4% / ±1% |
| S6 | 2.70 / 4.84 | 2.79 / 4.86 | ±3% / ±0% |
| S7 | 3.87 / 0.62 | 3.86 / 0.61 | ±0% / ±2% |

⇒ Biến động ≤ 9%, **thứ hạng và kết luận ổn định** giữa các lần chạy.

### 4.5. Nhận xét chi tiết

**a) S6 — truy vấn "câu hỏi liên quan" (điểm mạnh rõ nhất)**

Đây là truy vấn mà SQL **không thể diễn đạt gọn**: cần tự join 3 lần trên
cùng bảng `questions` (`similar_to`, `prerequisites`, và cạnh ngược của
`prerequisites`). Khi dataset tăng 2.5× (20k → 50k), PostgreSQL chậm đi
**2.26×** (4.86 → 10.98 ms) vì số hàng self-join tăng theo bậc hai, trong khi
Dgraph gần như **không đổi** (2.79 → 2.98 ms) vì traversal trên posting list
giữ nguyên chi phí theo độ sâu, không theo số kết quả trung gian.

Đây chính là luận điểm *"low-latency arbitrary-depth joins trong một network
call"* mà bài báo gốc của Dgraph nêu (Jain, 2019).

**b) S5 — traversal cây chủ đề 2 cấp**

PostgreSQL cần `WITH RECURSIVE`; p95 nhảy từ 7.61 → 20.37 ms khi dữ liệu tăng.
Dgraph trả lời bằng **một** request GraphQL lồng nhau, 3.06–4.17 ms.

**c) S3 — filter + phân trang (hot-path REST)**

Ngược lại: PostgreSQL thắng áp đảo (1.39 vs 7.98 ms). Nguyên nhân:
`aggregateQuestion(filter)` của Dgraph là một lượt quét index riêng **cộng thêm**
với lượt lấy 20 dòng, cộng thêm chi phí phân giải GraphQL.

> ⚠️ **Đây chính là lý do `exam-suite` không nên query thẳng Dgraph cho endpoint
> search** — và cũng là lý do kiến trúc CQRS hiện tại (Postgres là SoT) là đúng.

**d) S7 — group-by aggregate**

Dgraph `queryQuestion(first: 1000)` rồi đếm ở tầng ứng dụng ⇒ tốn băng thông
mạng. PostgreSQL `GROUP BY` chạy ngay trong engine. Chênh lệch lớn nhất
(0.14×) ⇒ **không nên** dùng Dgraph cho báo cáo tổng hợp.

---

## 5. Chi phí ghi (write path)

| Mốc | PostgreSQL (batch insert + index) | Dgraph (`addQuestion` upsert, batch 200) | Tỉ lệ |
|-----|------------------------------------|------------------------------------------|-------|
| 20 000 câu | **3 090 ms** (~6 500 câu/s) | 15 844 ms* (~1 260 câu/s) | **5.1× chậm hơn** |
| 50 000 câu | **7 633 ms** (~6 550 câu/s) | 34 681 ms* (~1 440 câu/s) | **4.5× chậm hơn** |

\* Thời gian Dgraph **đã trừ** 3 500 ms cho `drop_all` + deploy schema
(bắt buộc trước mỗi lần nạp).

**Diễn giải:**
- PostgreSQL ghi hàng loạt rất hiệu quả (COPY/batch insert + index cập nhật tăng dần).
- Dgraph cần tạo posting list cho **mọi** `@search` index (`questionText` fulltext,
  `topicId` hash, `difficulty` enum, `tags` term, `createdAt` day) ⇒ chi phí ghi
  cao hơn nhiều lần so với đọc.
- Trong kiến trúc CQRS hiện tại, PostgreSQL là SoT và Dgraph là read-side nên
  chi phí này **chấp nhận được** — nó đổi lại lợi thế traversal ở §4.5(a).

---

## 6. Kết luận & ảnh hưởng tới kiến trúc

### 6.1. Kết luận khoa học

> Với bài toán ngân hàng câu hỏi ôn tập trên quy mô 20k–50k câu, **Dgraph không
> phải là engine tổng quát nhanh hơn PostgreSQL**. Lợi thế của Dgraph **chỉ
> xuất hiện rõ ở truy vấn traversal đồ thị nhiều cạnh** (gợi ý câu hỏi liên
> quan, lộ trình prerequisite, cây chủ đề), nơi lợi thế đo được là **1.23×–3.68×
> và tăng theo quy mô dữ liệu**. Ngược lại, PostgreSQL nhanh hơn **2–6×** ở
> truy vấn phẳng (point lookup, filter, aggregate) nhờ index B-tree/GIN và
> engine thực thi tối ưu hơn trên một máy.

### 6.2. Khuyến nghị cho đề tài

| # | Khuyến nghị | Cơ sở |
|---|-------------|-------|
| **R1** | **Giữ kiến trúc CQRS hiện tại** (PostgreSQL = SoT, Dgraph = read-side). Kết quả đo **xác nhận** đây là lựa chọn đúng, không phải lựa chọn theo cảm tính. | §4.5(c), §5 |
| **R2** | **Dùng Dgraph có chọn lọc** cho: (i) `GET /questions/:id/similar`, (ii) lộ trình prerequisite, (iii) cây chủ đề nhiều cấp. **Không** dùng cho: search filter, group-by, dashboard aggregate. | §4.5 |
| **R3** | **Giảm chi phí trần ~2–3 ms của tầng GraphQL** bằng cách gom nhiều truy vấn thành 1 request GraphQL duy nhất (batch) — thay vì N request. Đây là khuyến nghị suy ra từ F4. | §4.5(d) |
| **R4** | **Bổ sung vào luận văn** phần định lượng này như một trong các "đóng góp thực nghiệm", kèm **phần giới hạn** (§2.1) để tránh overclaim. | Toàn bộ |
| **R5** | **Chạy lại benchmark trên môi trường nhiều node** (Dgraph ≥ 3 alpha để kích hoạt sharding, PostgreSQL có read-replica) để đo đúng lợi thế *distributed* mà bài báo gốc Dgraph tuyên bố. Hiện tại benchmark chỉ đo **single-node**, nên **chưa** kiểm chứng được tuyên bố về sharding. | §2.1 |

### 6.3. Phát hiện kỹ thuật phụ (đáng ghi vào phụ lục luận văn)

| # | Phát hiện | Ảnh hưởng |
|---|-----------|-----------|
| **T1** | `default_text_search_config` của PostgreSQL container là `english` (stem + stopword). Nếu index GIN dựng trên `to_tsvector('simple', col)` mà query dùng `websearch_to_tsquery(...)` (theo config mặc định) ⇒ **không match index** ⇒ rơi về `Parallel Seq Scan`: 83 ms thay vì 0.3 ms (**276×**). Phải ghi rõ `to_tsvector('simple', ...)` ở **cả** hai vế. | Rất lớn — benchmark có thể bị bóp méo hoàn toàn nếu sót. |
| **T2** | `addQuestion(upsert: true)` của Dgraph **không xóa** node cũ. Nạp dataset 20k lên 50k để lại 30k node rác ⇒ count lệch (50 000 vs 20 000) ⇒ mọi phép so sánh sai. Phải `POST /alter {drop_all: true}` (kèm deploy lại schema) trước mỗi lần nạp. | Bẫy nghiêm trọng trong quy trình benchmark. |
| **T3** | `updateTopic` nhận **một** `UpdateTopicInput`, không phải mảng — ngược với `addTopic(input: [AddTopicInput!]!)`. | Sai type ⇒ GraphQL reject mutation. |
| **T4** | `StringTermFilter` (field `language`) **không có** `eq`; chỉ có `allofterms`/`anyofterms`. Field `topicId` (`@search(by: [hash])`) mới có `eq`. | Sai filter ⇒ HTTP 500 trên endpoint search. |
| **T5** | `aggregateQuestion` trả **object** khi không có filter, **mảng 1 phần tử** khi có filter. Code đọc `result[0].count` sẽ crash trong trường hợp không filter. | Bug runtime tiềm ẩn. |
| **T6** | Dgraph v25 OOM (exit 137) khi upsert 20k node có index fulltext + nhiều edge với RAM limit **2 GB**; tăng lên **3 GB** thì ổn định. | Ảnh hưởng sizing của deployment. |

---

## 7. Tái lập

```bash
# 1. Dựng stack Dgraph benchmark (KHÔNG đụng instance production)
docker compose -f tests/performance/bench-stack.compose.yml up -d

# 2. Sinh dataset (deterministic, seed cố định)
node tests/load-data/generate-benchmark-dataset.mjs \
  --questions 50000 --topics 200 --skills 400 --out /tmp/ioes-bench-50k

# 3. Tạo DB benchmark
docker exec ioes-postgres psql -U ioes -d postgres -c "CREATE DATABASE ioes_bench"

# 4. Nạp vào cả hai engine (tự drop_all + deploy schema)
node tests/load-data/load-benchmark-dataset.mjs \
  --dataset /tmp/ioes-bench-50k \
  --pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password \
  --dgraph-url http://localhost:18180/graphql --batch-size 200

# 5. Kiểm chứng tương đương ngữ nghĩa (phải 10/10 match)
node tests/performance/verify-benchmark-equivalence.mjs \
  --pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password \
  --dgraph-url http://localhost:18180/graphql

# 6. Chạy benchmark
node tests/performance/bench-dgraph-vs-postgres.mjs \
  --pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password \
  --dgraph-url http://localhost:18180/graphql --iterations 100 --warmup 20

# 7. Dọn
docker compose -f tests/performance/bench-stack.compose.yml down -v
docker exec ioes-postgres psql -U ioes -d postgres -c "DROP DATABASE ioes_bench"
```

---

## 8. Tài liệu tham khảo

| Tài liệu | Nguồn | Liên quan |
|-----------|-------|-----------|
| Jain, M. *Dgraph: Synchronously Replicated, Transactional and Distributed Graph Database* | [hypermodeinc/dgraph · paper/dgraph.pdf](https://github.com/hypermodeinc/dgraph/blob/main/paper/dgraph.pdf) (11 trang) | Luận điểm "arbitrary-depth join trong một network call" — §4.5(a) |
| Chiba, H. et al. *Property Graph Exchange Format* | arXiv:1907.03936 | Mô hình property graph mà schema Dgraph hiện dùng |
| *LinGBM: A Performance Benchmark for Approaches to Build GraphQL Servers* | arXiv:2208.04784 | Chi phí tầng GraphQL server — giải thích F4 |
| *Graph or Relational Databases: A Speed Comparison for Process Mining Algorithm* | arXiv:1701.00072 | Đối chiếu định lượng graph vs relational |

Toàn bộ file PDF nằm tại `docs/05-research/references/dgraph-graphql/`
(xem `docs/05-research/references/README.md`).

---

## 9. Dữ liệu thô

| File | Nội dung |
|------|----------|
| `tests/performance/reports/dgraph-vs-postgres-20k.json` | Kết quả đo 20k câu (7 scenario × 100 lần) |
| `tests/performance/reports/dgraph-vs-postgres-50k.json` | Kết quả đo 50k câu (7 scenario × 100 lần) |
| `tests/performance/reports/equivalence-20k.json` | Kiểm chứng tương đương (10/10 match) |
| `tests/performance/reports/equivalence-50k.json` | Kiểm chứng tương đương (10/10 match) |
