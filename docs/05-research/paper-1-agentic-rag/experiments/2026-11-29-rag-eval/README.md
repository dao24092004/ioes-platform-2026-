# Đánh giá RAG — số liệu thật, chạy ngày 2026-11-29

Dữ liệu thô và thống kê cho RQ1/RQ3 (chất lượng truy xuất và sinh trả lời của chuỗi RAG ml-worker).
Mọi số trong `stats.md` sinh trực tiếp từ `raw.jsonl` và `ragas.jsonl`, không chỉnh tay.

## Cách tái lập

```bash
# 1. Milvus tối thiểu (3 container, ~600 MB RAM) và nạp corpus
cd infrastructure && docker compose up -d etcd minio milvus-standalone
cd ../services/ai-suite/ml-worker
python -c "from ml_worker.services import ingest; print(ingest.ingest(reset=True))"   # 96 tài liệu, 2292 đoạn
# 2. Thu thập (venv ml-worker). Resume được, giãn nhịp để không nghẽn máy
EVAL_THREADS=4 EVAL_PACE_SECONDS=1.0 python scripts/eval_collect.py data/eval/ground-truth.json \
    results/raw.jsonl data/eval/queries.json data/eval/queries-khong-dau.json
# 3. Chấm RAGAS (venv riêng, xem docstring eval_ragas.py)
python scripts/eval_ragas.py results/raw.jsonl results/ragas.jsonl
# 4. Thống kê
python scripts/eval_stats.py results/raw.jsonl results/stats.md results/ragas.jsonl
```

## Cấu hình lượt chạy

| Mục | Giá trị |
|---|---|
| Mô hình sinh + judge | `deepseek-v4.1-flash-1017` qua proxy Anthropic-compatible |
| Nhúng | `intfloat/multilingual-e5-small` (CPU) |
| Truy xuất | top_k=8, ngưỡng 0,70, mở rộng truy vấn + RRF |
| Corpus | 96 tài liệu, 2292 đoạn |
| Bộ câu hỏi | `data/eval/queries.json` (24 câu: 20 trong phạm vi, 4 ngoài phạm vi) và bản không dấu |
| RAGAS | 0.4.4: Faithfulness, ResponseRelevancy, LLMContextPrecisionWithoutReference |
| Số lượt | 48, mỗi truy vấn chạy 1 lần |

## Giới hạn (phải nêu khi viết bài)

- **20 câu trong phạm vi, không phải 30.** Bộ câu hỏi tự luận 30 kịch bản của bài báo chưa có trong repo.
- **Một lượt cho mỗi truy vấn**, không lặp; độ biến thiên do lấy mẫu của LLM chưa đo.
- **Judge trùng mô hình sinh** nên có thiên lệch tự chấm.
- **Không có `context_recall` của RAGAS**: chỉ số này cần câu trả lời tham chiếu do người viết, repo chỉ có ground-truth mức tài liệu. Thay bằng `context_recall_doc` và `context_precision_doc` (xác định, mức tài liệu). Không so trực tiếp với số RAGAS.
- `ragas_context_precision` không cần tham chiếu (dùng câu trả lời sinh ra làm tham chiếu).
- Bước chấm bỏ qua câu mô hình từ chối trả lời (1/20 mỗi biến thể), nên faithfulness/answer_relevancy có n=19.
- So sánh cặp có/không dấu chạy nhiều phép thử trên cùng 20 câu, chưa hiệu chỉnh đa phép thử.
- Chưa có điểm chuyên gia, nên **chưa có số liệu Kappa (RQ2)**; `scripts/irr_kappa.py` chỉ tính từ CSV điểm thật.
