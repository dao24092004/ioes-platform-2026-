# 📚 Tài liệu tham khảo học thuật

Nguồn: **arXiv** (mở, có DOI) + **repo chính thức Dgraph** (USENIX ATC 2019).
Tải về ngày **2026-11-15**. Tất cả file đã được kiểm tra nội dung trang 1 để xác
nhận đúng đề tài (không phải paper trùng id).

> **Lưu ý bản quyền:** các file PDF ở đây để **phục vụ nghiên cứu nội bộ và
> trích dẫn trong luận văn**. Khi nộp bài hoặc công bố, phải trích dẫn đúng
> tác giả/nhà xuất bản theo mục *Nguồn* bên dưới.

---

## 1. `dgraph-graphql/` — Nền tảng cho đề tài chính

> Đề tài: *"Ứng dụng cơ sở dữ liệu NoSQL Dgraph hỗ trợ GraphQL trong xây dựng
> hệ thống quản lý ngân hàng câu hỏi ôn tập"*

| File | Paper | Nguồn | Dùng để làm gì |
|------|-------|-------|----------------|
| `dgraph-usenix2019.pdf` | **Dgraph: Synchronously Replicated, Transactional and Distributed Graph Database** (Manish Jain, Dgraph Labs) | [hypermodeinc/dgraph · paper/dgraph.pdf](https://github.com/hypermodeinc/dgraph/blob/main/paper/dgraph.pdf) — 11 trang | **Paper gốc của Dgraph.** Nền tảng lý thuyết cho mọi tuyên bố trong luận văn về sharding, MVCC, Raft, posting list, arbitrary-depth join. Nêu rõ cơ chế *"low-latency arbitrary-depth joins in a constant number of network calls"* — đây là luận điểm cốt lõi khi so sánh với PostgreSQL (nhiều `JOIN` ⇒ nhiều round-trip). |
| `graphql-server-benchmark-linGBM.pdf` | **LinGBM: A Performance Benchmark for Approaches to Build GraphQL Servers** (Extended Version) | arXiv:2208.04784 — 27 trang | Benchmark hiệu năng **server GraphQL** (phân giải query, điều phối, hiệu suất resolver). Dùng để biện minh chi phí của tầng GraphQL trên Dgraph khi so với REST truyền thống. |
| `graph-vs-relational-speed-comparison.pdf` | **Graph or Relational Databases: A Speed Comparison for Process Mining Algorithm** | arXiv:1701.00072 — 22 trang | So sánh **định lượng** graph DB vs relational DB. Nhóm tác giả cũng là tác giả của `Property Graph Exchange Format` (dưới). Dùng làm tài liệu đối chiếu để **không phóng đại** claim của mình. |
| `property-graph-exchange-format.pdf` | **Property Graph Exchange Format** (Chiba, Yamanaka, Matsumoto) | arXiv:1907.03936 | Mô hình **property graph** chuẩn — cơ sở lý thuyết để mô tả schema Dgraph (`type Question`, `topic: Topic! @hasInverse`) theo đúng thuật ngữ học thuật thay vì mô tả "quan hệ" chung chung. |

### Liên hệ trực tiếp với code trong repo

| Paper | Điểm đối chiếu | File trong repo |
|-------|----------------|-----------------|
| Dgraph USENIX 2019 | sharding / arbitrary-depth join | `database/schemas/dgraph/question-bank-schema.graphql` |
| Property Graph Exchange Format | mô hình property graph, `@hasInverse` | `database/schemas/dgraph/question-bank-schema.graphql` |
| Dgraph USENIX 2019 | MVCC + transaction ⇒ **không** phải nguồn sự thật | `services/exam-suite/src/modules/question-bank/dgraph-resync.service.ts` (PostgreSQL mới là SoT, Dgraph là read-side) |
| LinGBM | chi phí tầng GraphQL resolver | `services/exam-suite/src/modules/question-bank/graphql/queries.ts` |

---

## 2. `paper-1-agentic-rag/` — Agentic RAG & Learning Path

| File | Paper | Nguồn | Dùng để làm gì |
|------|-------|-------|----------------|
| `p1-self-rag.pdf` | **Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection** (Asai et al., ICLR 2024) | arXiv:2310.11511 — 30 trang | Học **retrieve–critique–retry**. Áp dụng cho `DgraphReferenceResolver`: khi content-service 403 ⇒ fallback Dgraph cache ⇒ placeholder, thay vì drop event. |
| `p1-react.pdf` | **ReAct: Synergizing Reasoning and Acting in Language Models** (Yao et al., ICLR 2023) | arXiv:2210.03629 — 33 trang | Mô hình **thought–action–observation** — khung chuẩn để mô tả agent đa bước. Nền cho thiết kế 5 agent. |
| `p1-graphrag-learning-path.pdf` | **GraphRAG-Induced Dual Knowledge Structure Graphs for Personalized Learning Path Recommendation** | arXiv:2506.22303 — 10 trang | **Gần đề tài nhất trong nhóm này**: dùng *dual knowledge structure graph* (KG + prerequisite graph) để sinh lộ trình ôn tập cá nhân hoá. Trùng trực tiếp với mô hình `prerequisites`/`dependents` của Dgraph schema. |
| `p1-learning-path-survey.pdf` | **On Conceptualisation and an Overview of Learning Path Recommender Systems in E-Learning** | arXiv:2406.10245 — 12 trang | Survey định nghĩa các khái niệm lộ trình học — cần thiết để **định nghĩa nghiệp vụ** trước khi xây. |

---

## 3. `paper-2-vision-attention/` — Vision Attention (CNN + LSTM)

| File | Paper | Nguồn | Dùng để làm gì |
|------|-------|-------|----------------|
| `p2-student-engagement-cnn-lstm.pdf` | **Prediction and Localization of Student Engagement in the Wild** (Kaur, Mustafa, Love, Bandi, Khan, Chen, Li, Thiran, Manmatharu, et al.) | arXiv:1804.00858 — 9 trang | **Paper gốc** cho mô hình **CNN + LSTM** suy luận mức độ tập trung (engagement) từ webcam. Khớp trực tiếp với `services/ai-suite/proctoring` trong repo. |
| `p2-wits-cnn-engagement.pdf` | **The Wits Intelligent Teaching System: Detecting Student Engagement During Lectures Using Convolutional Neural Networks** | arXiv:2105.13794 — 5 trang | Phương pháp CNN thuần cho engagement detection — so sánh ablation với biến thể LSTM. |
| `p2-engagement-st-gcn.pdf` | **Engagement Measurement Based on Facial Landmarks and Spatial-Temporal Graph Convolutional Networks** | arXiv:2403.17175 — 18 trang | Biến thể **ST-GCN** trên facial landmarks — hướng nâng cấp sau LSTM. |
| `p2-multimodal-attention-assessment.pdf` | **Multimodal Machine Learning for Automated Assessment of Attention-Related Processes during Learning** | arXiv:2407.05803 — 254 trang | Bài review lớn về đánh giá mức độ tập trung đa phương thức — dùng làm **related work** và định khoảng trống nghiên cứu. |

---

## 4. `paper-3-blockchain-records/` — Blockchain Academic Records

| File | Paper | Nguồn | Dùng để làm gì |
|------|-------|-------|----------------|
| `p3-blockchain-education-potential.pdf` | **Blockchain and its Potential in Education** (Turcu, Turcu, Chiuchișan) | arXiv:1903.09300 — 8 trang | Bài tổng quan sớm về tiềm năng blockchain trong giáo dục — bối cảnh nghiên cứu. |
| `p3-blockchain-educational-record-repo.pdf` | **A Blockchain-based Educational Record Repository** (Bessa & Martins) | arXiv:1904.00315 — 8 trang | **Paper trực tiếp nhất** cho hướng "lưu hồ sơ học thuật on-chain" — khớp `services/blockchain-suite` trong repo. |
| `p3-blockchain-higher-ed-mapping-study.pdf` | **Blockchain-Based Applications in Higher Education: A Systematic Mapping Study** | arXiv:2006.14528 — 15 trang | **Systematic mapping study** — bản đồ lĩnh vực, dùng để chứng minh khoảng trống nghiên cứu cụ thể. |
| `p3-eductx.pdf` | **EduCTX: A blockchain-based higher education credit platform** | arXiv:1710.09918 — 8 trang | Kiến trúc tham chiếu cho credit platform on-chain. |

---

## 5. Quy trình bổ sung tài liệu

```bash
# 1. Tìm theo tiêu đề chính xác (dùng API arXiv, KHÔNG đoán id)
curl -s "https://export.arxiv.org/api/query?search_query=ti:%22Self-RAG%22&max_results=4" \
  | grep -E "<id>|<title>"

# 2. Tải
curl -sL -o <tên>.pdf https://arxiv.org/pdf/<arxiv-id>

# 3. BẮT BUỘC kiểm tra đúng paper (id arXiv có thể trùng nội dung khác)
pdftotext -f 1 -l 1 <tên>.pdf - | head -10

# 4. Cập nhật bảng trong README này
```

> ⚠️ **Bài học từ lần tải đầu:** chỉ đoán arXiv id là **không an toàn** —
> `2110.07770`, `2307.13854`, `1806.06461`, `2106.04362` đều trả về paper
> hoàn toàn khác đề tài (một paper tiếng Trung về hàng không, một paper về
> protein…). Phải tra cứu qua API `search_query` rồi **xác minh trang 1**.

---

## 6. Nguồn khác nên tra (chưa tải vì cần tài khoản / không open-access)

| Tài liệu | Lý do chưa tải | Nguồn |
|----------|----------------|-------|
| Dgraph docs chính thức (GraphQL schema, `@search`, upsert) | Tài liệu web, không phải paper | <https://dgraph.io/docs/graphql/schema/> |
| GraphQL Specification (June 2018) | Bản chính thức do GraphQL Foundation phát hành | <https://spec.graphql.org/June2018/> |
| Jepsen report của Dgraph | Dgraph là DB đầu tiên được Jepsen test về ACID | <https://jepsen.io/analyses/dgraph> |
| VLDB 2019 — *Graph processing* | Dgraph là hệ quản trị ứng dụng, không phải engine xử lý graph | <https://www.vldb.org/pvldb/> |

---

## Liên kết

- `docs/05-research/README.md` — tổng quan 3 papers
- `docs/05-research/paper-*/experiments/` — kết quả thử nghiệm
- `docs/02-architecture/adr/ADR-001-use-dgraph-for-question-bank.md` — ADR của đề tài chính
- `docs/03-development/research/` — khảo sát nội bộ (backend endpoint inventory…)
