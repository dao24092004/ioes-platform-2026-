# 🧪 Benchmark: Dgraph (GraphQL) vs PostgreSQL

Harness đo hiệu năng đọc của hai engine trên **cùng một dataset** ngân hàng câu hỏi,
kèm bước kiểm chứng tương đương ngữ nghĩa.

> 📄 **Báo cáo đầy đủ (kết quả, phân tích, kết luận):**
> [`docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md`](../../../docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md)

---

## File trong thư mục này

| File | Vai trò |
|------|--------|
| `bench-stack.compose.yml` | Dựng cặp Dgraph zero + alpha **riêng** cho benchmark (port `18180`), volume riêng — không đụng instance production |
| `bench-dgraph-vs-postgres.mjs` | Runner đo latency: 7 scenario × (warmup + N lần), xuất p50/p95/p99 |
| `verify-benchmark-equivalence.mjs` | So **tập id** trả về của Dgraph vs PostgreSQL cho 10 case — bắt buộc phải 10/10 `match` |
| `reports/` | Dữ liệu thô (JSON) của các lần chạy |

| File ở `tests/load-data/` | Vai trò |
|-----------------------|---------|
| `generate-benchmark-dataset.mjs` | Sinh dataset deterministic (PRNG mulberry32, seed cố định) |
| `load-benchmark-dataset.mjs` | Nạp dataset vào **cả hai** engine (Postgres `ioes_bench` + Dgraph) |
| `bench-postgres-schema.sql` | DDL + index PostgreSQL tương đương `@search` của Dgraph |

---

## Nguyên tắc

1. **Công bằng** — cùng dataset, cùng mức index, cùng ngữ nghĩa truy vấn.
2. **Kiểm chứng trước khi đo** — phải chạy `verify-benchmark-equivalence.mjs` và
   được 10/10 `match` (Jaccard = 1.0) mới được coi là số đo có ý nghĩa.
3. **Không chạm production** — Dgraph production (`18081`) và DB `ioes_exam`
   không bị đụng.
4. **Báo cáo trung thực** — mọi hạn chế (single-node, cùng máy, dataset 20k–50k)
  đều được nêu rõ trong báo cáo.

---

## Chạy

```bash
# 0. Tham số chung
export PG_ARGS="--pg-port 5433 --pg-database ioes_bench --pg-password ioes_dev_password"
export DG="--dgraph-url http://localhost:18180/graphql"

# 1. Dựng stack Dgraph benchmark
docker compose -f tests/performance/bench-stack.compose.yml up -d
sleep 20

# 2. Sinh dataset
node tests/load-data/generate-benchmark-dataset.mjs \
  --questions 50000 --topics 200 --skills 400 --out /tmp/ioes-bench-50k

# 3. Tạo database benchmark
docker exec ioes-postgres psql -U ioes -d postgres -c "CREATE DATABASE ioes_bench"

# 4. Nạp vào cả hai engine (tự `drop_all` + deploy schema trước khi nạp)
node tests/load-data/load-benchmark-dataset.mjs \
  --dataset /tmp/ioes-bench-50k $PG_ARGS $DG --batch-size 200

# 5. Kiểm chứng tương đương ngữ nghĩa  → phải "match=10 subset=0 mismatch=0"
node tests/performance/verify-benchmark-equivalence.mjs $PG_ARGS $DG

# 6. Đo
node tests/performance/bench-dgraph-vs-postgres.mjs $PG_ARGS $DG --iterations 100 --warmup 20

# 7. Dọn
docker compose -f tests/performance/bench-stack.compose.yml down -v
docker exec ioes-postgres psql -U ioes -d postgres -c "DROP DATABASE ioes_bench"
```

---

## Bẫy đã gặp (xem §6.3 của báo cáo)

| # | Bẫy | Hậu quả |
|---|-----|----------|
| T1 | `default_text_search_config` của container là `english`; index GIN dựng trên `to_tsvector('simple', …)` mà query dùng `websearch_to_tsquery` ⇒ **không match index** | Seq scan: 83 ms thay vì 0.3 ms (276×) — benchmark bị bóp méo hoàn toàn |
| T2 | `addQuestion(upsert: true)` **không xóa** node cũ | Nạp 20k lên 50k ⇒ count lệch ⇒ mọi phép so sánh sai |
| T3 | `updateTopic` nhận **một** `UpdateTopicInput`, không phải mảng | GraphQL reject mutation |
| T4 | `StringTermFilter` (field `language`) **không có** `eq` — chỉ `allofterms`/`anyofterms` | HTTP 500 trên endpoint search |
| T5 | `aggregateQuestion` trả **object** khi không filter, **mảng** khi có filter | `result[0].count` ⇒ crash |
| T6 | Dgraph v25 OOM (exit 137) khi upsert 20k node có index fulltext với RAM limit 2 GB | Cần ≥ 3 GB |

---

## Kết quả tóm tắt (2026-11-15)

| Kịch bản | Loại truy vấn | Dgraph nhanh hơn ở 20k | ở 50k |
|-----------|---------------|------------------------|--------|
| S1-point-lookup | Phẳng + join | 0.39× | 0.38× |
| S2-fulltext-search | Text index | 0.87× | 0.73× |
| S3-filter-paginate | Phẳng + filter | 0.17× | 0.36× |
| S4-traversal-1hop | Đồ thị 1 hop | 0.47× | 0.73× |
| **S5-traversal-2hop** | **Đồ thị 2 hop** | **1.19×** ✅ | **2.43×** ✅ |
| **S6-related-questions** | **Đồ thị self-join** | **1.79×** ✅ | **3.68×** ✅ |
| S7-group-by | Aggregate | 0.16× | 0.14× |

**Kết luận:** Dgraph thắng ở traversal đồ thị nhiều cạnh và **lợi thế tăng theo quy mô
dữ liệu**; PostgreSQL thắng ở truy vấn phẳng. ⇒ Kiến trúc CQRS hiện tại
(PostgreSQL = SoT, Dgraph = read-side) là lựa chọn đúng.
