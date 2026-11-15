# 📝 Research Documentation

Tài liệu nghiên cứu cho 3 papers:

| Paper | Chủ đề | Thư mục |
|-------|--------|---------|
| **Paper 1** | Agentic RAG - Personalized Learning Path (5 agents) | [paper-1-agentic-rag/](./paper-1-agentic-rag/) |
| **Paper 2** | Vision Attention - CNN+LSTM cho proctoring | [paper-2-vision-attention/](./paper-2-vision-attention/) |
| **Paper 3** | Blockchain Records - Academic records on-chain | [paper-3-blockchain-records/](./paper-3-blockchain-records/) |

## Mỗi paper gồm

- `README.md` - Tổng quan
- `proposal.md` - Đề xuất nghiên cứu
- `methodology.md` - Phương pháp
- `experiments/` - Kết quả thử nghiệm
- `paper-draft.md` - Bản thảo paper

---

## 📚 Tài liệu tham khảo học thuật

[`references/`](./references/) — 16 paper/bài báo tải về từ arXiv và repo chính thức
Dgraph, dùng làm nguồn trích dẫn cho cả 3 papers lẫn đề tài chính.
Xem [references/README.md](./references/README.md) để biết paper nào dùng cho đâu.

| Nhóm | Số lượng | Nội dung |
|------|----------|----------|
| `references/dgraph-graphql/` | 4 | Paper gốc Dgraph (USENIX), property graph, benchmark GraphQL server, so sánh graph vs relational |
| `references/paper-1-agentic-rag/` | 4 | Self-RAG, ReAct, GraphRAG learning path, survey learning path |
| `references/paper-2-vision-attention/` | 4 | CNN+LSTM student engagement, WITS CNN, ST-GCN, multimodal attention review |
| `references/paper-3-blockchain-records/` | 4 | Blockchain education potential, educational record repository, systematic mapping study, EduCTX |

---

## 🧪 Thí nghiệm (experiments)

[`experiments/`](./experiments/) — kết quả đo thực nghiệm dùng chung.

| Báo cáo | Nội dung |
|---------|----------|
| [2026-11-15-dgraph-vs-postgres-benchmark.md](./experiments/2026-11-15-dgraph-vs-postgres-benchmark.md) | **Benchmark định lượng Dgraph (GraphQL) vs PostgreSQL** trên ngân hàng câu hỏi — 20k & 50k câu, 7 kịch bản, kiểm chứng tương đương ngữ nghĩa 10/10 |

> ℹ️ Harness của benchmark nằm ở `tests/performance/` và `tests/load-data/` (theo
> `tests/README.md`), dữ liệu thô ở `tests/performance/reports/`.

---

## Status

⚠️ _Phần proposal/methodology/paper-draft của từng paper sẽ được triển khai chi tiết
khi bắt đầu nghiên cứu. Phần tài liệu tham khảo và thí nghiệm benchmark đã có._
