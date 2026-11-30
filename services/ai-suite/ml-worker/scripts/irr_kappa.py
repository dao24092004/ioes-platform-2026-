"""Độ đồng thuận giữa chuyên gia (RQ2): Cohen's kappa (2 người) / Fleiss' kappa (≥3).

Đầu vào: CSV điểm THẬT do chuyên gia chấm, cột: item, criterion, rater, score
(score nguyên, ví dụ thang Likert 1–5). Không có dữ liệu thì không có kết quả:
script này không sinh số.

Chạy:  python irr_kappa.py ratings.csv [--weighted]
Với 2 người dùng Cohen's kappa (--weighted = trọng số bậc hai, hợp thang thứ tự).
"""
from __future__ import annotations

import csv
import sys
from collections import defaultdict

import numpy as np


def cohen(a, b, cats, weighted):
    k = len(cats); idx = {c: i for i, c in enumerate(cats)}
    m = np.zeros((k, k))
    for x, y in zip(a, b):
        m[idx[x], idx[y]] += 1
    n = m.sum(); po_m = m / n
    pe_m = np.outer(po_m.sum(1), po_m.sum(0))
    w = np.array([[((i - j) / (k - 1)) ** 2 if weighted else float(i != j) for j in range(k)] for i in range(k)])
    return 1 - (w * po_m).sum() / (w * pe_m).sum()


def fleiss(table):
    t = np.array(table, float); n_items, _ = t.shape; n = t[0].sum()
    p_j = t.sum(0) / (n_items * n)
    P_i = ((t ** 2).sum(1) - n) / (n * (n - 1))
    pe = (p_j ** 2).sum()
    return (P_i.mean() - pe) / (1 - pe)


def main(path, *flags):
    weighted = "--weighted" in flags
    data = defaultdict(dict)  # (criterion,item) -> rater -> score
    for r in csv.DictReader(open(path, encoding="utf-8")):
        data[(r["criterion"], r["item"])][r["rater"]] = int(r["score"])
    raters = sorted({rt for d in data.values() for rt in d})
    cats = sorted({s for d in data.values() for s in d.values()})
    print(f"{len(raters)} chuyên gia, {len(data)} lượt chấm, thang {cats}")
    if len(raters) < 2:
        raise SystemExit("Cần ít nhất 2 chuyên gia.")
    for crit in sorted({c for c, _ in data}):
        items = [d for (c, _), d in data.items() if c == crit and len(d) == len(raters)]
        if len(raters) == 2:
            a = [d[raters[0]] for d in items]; b = [d[raters[1]] for d in items]
            k = cohen(a, b, cats, weighted)
            print(f"{crit:25} Cohen's kappa{' (weighted)' if weighted else ''} = {k:.3f}  (n={len(items)})")
        else:
            table = [[sum(1 for s in d.values() if s == c) for c in cats] for d in items]
            print(f"{crit:25} Fleiss' kappa = {fleiss(table):.3f}  (n={len(items)})")


if __name__ == "__main__":
    main(*sys.argv[1:])
