# Thống kê đánh giá RAG

Nguồn: `results/raw.jsonl`, 48 lượt, mô hình `deepseek-v4.1-flash-1017`


## Biến thể `co_dau` — 20 câu trong phạm vi

| Chỉ số | Mean ± SD (95% CI) |
|---|---|
| hit | 1.000 ± 0.000 (95% CI 1.000–1.000, n=20) |
| mrr | 0.681 ± 0.309 (95% CI 0.537–0.826, n=20) |
| context_recall_doc | 0.892 ± 0.197 (95% CI 0.799–0.984, n=20) |
| context_precision_doc | 0.190 ± 0.106 (95% CI 0.140–0.240, n=20) |
| grounded | 0.950 ± 0.224 (95% CI 0.845–1.000, n=20) |
| faithfulness | 0.966 ± 0.105 (95% CI 0.915–1.000, n=19) |
| answer_relevancy | 0.907 ± 0.022 (95% CI 0.896–0.918, n=19) |
| ragas_context_precision | 0.475 ± 0.186 (95% CI 0.385–0.565, n=19) |
| latency_total_ms | 8921.800 ± 3367.734 (95% CI 7345.652–10497.948, n=20) |
| total_tokens | 2201.600 ± 272.292 (95% CI 2074.163–2329.037, n=20) |

Câu ngoài phạm vi: từ chối đúng 4/4


## Biến thể `khong_dau` — 20 câu trong phạm vi

| Chỉ số | Mean ± SD (95% CI) |
|---|---|
| hit | 1.000 ± 0.000 (95% CI 1.000–1.000, n=20) |
| mrr | 0.597 ± 0.349 (95% CI 0.433–0.760, n=20) |
| context_recall_doc | 0.892 ± 0.197 (95% CI 0.799–0.984, n=20) |
| context_precision_doc | 0.157 ± 0.085 (95% CI 0.117–0.196, n=20) |
| grounded | 0.950 ± 0.224 (95% CI 0.845–1.000, n=20) |
| faithfulness | 0.935 ± 0.115 (95% CI 0.880–0.990, n=19) |
| answer_relevancy | 0.862 ± 0.034 (95% CI 0.846–0.879, n=19) |
| ragas_context_precision | 0.390 ± 0.157 (95% CI 0.315–0.466, n=19) |
| latency_total_ms | 9631.250 ± 2090.742 (95% CI 8652.753–10609.747, n=20) |
| total_tokens | 2527.100 ± 476.755 (95% CI 2303.972–2750.228, n=20) |

Câu ngoài phạm vi: từ chối đúng 4/4


## So sánh cặp `co_dau` − `khong_dau` (20 câu chung)

| Chỉ số | Kết quả |
|---|---|
| hit | không có chênh lệch |
| mrr | Δ=+0.085, t-test p=0.0532, Wilcoxon p=0.0373, Cohen's d_z=+0.46 |
| context_recall_doc | không có chênh lệch |
| context_precision_doc | Δ=+0.033, t-test p=0.0033, Wilcoxon p=0.0031, Cohen's d_z=+0.75 |
| grounded | không có chênh lệch |
| latency_total_ms | Δ=-709.450, t-test p=0.4109, Wilcoxon p=0.3683, Cohen's d_z=-0.19 |
| total_tokens | Δ=-325.500, t-test p=0.0002, Wilcoxon p=0.0006, Cohen's d_z=-1.00 |
