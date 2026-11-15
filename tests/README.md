# 🧪 Cross-cutting Tests

End-to-end, performance, contract, chaos, security tests.

## Cấu trúc

| Thư mục | Tool | Mục đích |
|---------|------|----------|
| [e2e/](./e2e/) | Playwright | Critical user flows |
| [performance/](./performance/) | k6 + Node.js | Load testing (baseline, stress, spike, soak) **+ benchmark Dgraph vs PostgreSQL** |
| [contract/](./contract/) | Pact | Service contract testing |
| [chaos/](./chaos/) | Chaos Mesh | Resilience testing |
| [security/](./security/) | OWASP ZAP, Burp | Security testing |
| [load-data/](./load-data/) | Custom scripts | Test data generators |

## Đã triển khai

### Benchmark Dgraph (GraphQL) vs PostgreSQL

Harness trong [`performance/`](./performance/) so sánh hiệu năng đọc của hai engine
trên cùng dataset ngân hàng câu hỏi (20k & 50k câu), kèm bước **kiểm chứng tương
đương ngữ nghĩa** (10/10 case match, Jaccard = 1.0).

- Hướng dẫn chạy & bẫy đã gặp: [`performance/README.md`](./performance/README.md)
- Báo cáo đầy đủ: [`docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md`](../docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md)
- Generator dataset + schema benchmark: [`load-data/`](./load-data/)

### Load data

| Script | Mục đích |
|--------|----------|
| [`load-data/generate-benchmark-dataset.mjs`](./load-data/generate-benchmark-dataset.mjs) | Sinh dataset câu hỏi deterministic (PRNG seed cố định) — có cây chủ đề nhiều cấp, cạnh `prerequisites`/`similarTo`/`requiresSkills` |
| [`load-data/load-benchmark-dataset.mjs`](./load-data/load-benchmark-dataset.mjs) | Nạp dataset vào **cả** Dgraph lẫn PostgreSQL (dùng DB riêng `ioes_bench`, không đụng `ioes_exam`) |
| [`load-data/bench-postgres-schema.sql`](./load-data/bench-postgres-schema.sql) | DDL + index PostgreSQL tương đương `@search` của Dgraph (GIN tsvector, B-tree) |

## Status

⚠️ _Phần E2E / contract / chaos / security còn để trống — sẽ triển khai ở Sprint 1
(tests cơ bản) và Sprint 6 (full load test). Phần benchmark Dgraph vs PostgreSQL
đã hoàn tất và có báo cáo định lượng._
