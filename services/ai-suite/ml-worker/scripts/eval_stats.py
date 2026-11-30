"""Thống kê từ dữ liệu thô của eval_collect.py (+ điểm RAGAS nếu có).

Chỉ số xác định (không cần LLM chấm), tính ở mức tài liệu theo ground-truth.json:
  context_recall_doc    = |đúng ∩ truy xuất| / |đúng|
  context_precision_doc = |đúng ∩ truy xuất| / |truy xuất|
  hit, mrr              = có tài liệu đúng trong ngữ cảnh; 1/hạng đầu tiên đúng
Chỉ số RAGAS (nếu có ragas.jsonl): faithfulness, answer_relevancy, context_precision.
Câu ngoài phạm vi (không có ground-truth) chỉ tính tỉ lệ từ chối đúng.

Chạy:  python eval_stats.py results/raw.jsonl results/stats.md [results/ragas.jsonl]
Cần numpy, scipy.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
from scipy import stats


def load(path):
    return [json.loads(l) for l in Path(path).read_text(encoding="utf-8").splitlines() if l.strip()]


def doc_metrics(r):
    rel, got = set(r["relevant_doc_ids"]), r["retrieved_doc_ids"]
    inter = rel & set(got)
    rank = next((i + 1 for i, d in enumerate(got) if d in rel), 0)
    return {
        "context_recall_doc": len(inter) / len(rel),
        "context_precision_doc": len(inter) / len(got) if got else 0.0,
        "hit": 1.0 if inter else 0.0,
        "mrr": 1.0 / rank if rank else 0.0,
        "grounded": 1.0 if r["grounded"] else 0.0,
        "latency_total_ms": r["retrieval_ms"] + r["generation_ms"],
        "total_tokens": (r.get("usage") or {}).get("total_tokens") or float("nan"),
    }


BOUNDED = {"hit", "mrr", "context_recall_doc", "context_precision_doc", "grounded",
           "faithfulness", "answer_relevancy", "ragas_context_precision"}


def summ(x, bounded=False):
    x = np.array([v for v in x if not math.isnan(v)], dtype=float)
    n = len(x)
    if n == 0:
        return "n/a"
    m, sd = x.mean(), x.std(ddof=1) if n > 1 else 0.0
    ci = stats.t.interval(0.95, n - 1, loc=m, scale=sd / math.sqrt(n)) if n > 1 and sd > 0 else (m, m)
    lo, hi = ci
    if bounded:  # chỉ số thuộc [0,1]: khoảng tin cậy chuẩn có thể tràn ra ngoài
        lo, hi = max(0.0, lo), min(1.0, hi)
    return f"{m:.3f} ± {sd:.3f} (95% CI {lo:.3f}–{hi:.3f}, n={n})"


def paired(a, b):
    a, b = np.array(a, float), np.array(b, float)
    d = a - b
    if len(d) < 2 or np.allclose(d, 0):
        return "không có chênh lệch"
    t, p = stats.ttest_rel(a, b)
    try:
        w = stats.wilcoxon(a, b)
        pw = f"{w.pvalue:.4f}"
    except ValueError:
        pw = "n/a"
    dz = d.mean() / d.std(ddof=1)
    return f"Δ={d.mean():+.3f}, t-test p={p:.4f}, Wilcoxon p={pw}, Cohen's d_z={dz:+.2f}"


def main(raw, out, ragas=None):
    rows = load(raw)
    ragas_by = {}
    if ragas and Path(ragas).exists():
        for r in load(ragas):
            ragas_by[f"{r['variant']}:{r['id']}"] = r
    lines = [f"# Thống kê đánh giá RAG\n", f"Nguồn: `{raw}`, {len(rows)} lượt, mô hình `{rows[0]['model']}`\n"]
    scored = {v: {} for v in {r["variant"] for r in rows}}
    oos = {v: [] for v in scored}
    for r in rows:
        if r["error"]:
            continue
        if r["relevant_doc_ids"]:
            m = doc_metrics(r)
            rg = ragas_by.get(f"{r['variant']}:{r['id']}", {})
            for k in ("faithfulness", "answer_relevancy", "ragas_context_precision"):
                if rg.get(k) is not None:
                    m[k] = rg[k]
            scored[r["variant"]][r["id"]] = m
        else:
            oos[r["variant"]].append(0.0 if r["grounded"] else 1.0)

    errs = [f"{r['variant']}:{r['id']}" for r in rows if r["error"]]
    if errs:
        lines.append(f"**Lượt lỗi (loại khỏi thống kê): {len(errs)}** — {', '.join(errs)}\n")

    keys = ["hit", "mrr", "context_recall_doc", "context_precision_doc", "grounded",
            "faithfulness", "answer_relevancy", "ragas_context_precision",
            "latency_total_ms", "total_tokens"]
    for v, per in scored.items():
        lines.append(f"\n## Biến thể `{v}` — {len(per)} câu trong phạm vi\n")
        lines.append("| Chỉ số | Mean ± SD (95% CI) |\n|---|---|")
        for k in keys:
            vals = [m[k] for m in per.values() if k in m]
            if vals:
                lines.append(f"| {k} | {summ(vals, k in BOUNDED)} |")
        if oos[v]:
            lines.append(f"\nCâu ngoài phạm vi: từ chối đúng {int(sum(oos[v]))}/{len(oos[v])}\n")

    if len(scored) == 2:
        (va, pa), (vb, pb) = scored.items()
        common = sorted(set(pa) & set(pb))
        lines.append(f"\n## So sánh cặp `{va}` − `{vb}` ({len(common)} câu chung)\n")
        lines.append("| Chỉ số | Kết quả |\n|---|---|")
        for k in keys:
            if all(k in pa[i] and k in pb[i] for i in common) and common:
                lines.append(f"| {k} | {paired([pa[i][k] for i in common], [pb[i][k] for i in common])} |")

    Path(out).write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main(*sys.argv[1:])
