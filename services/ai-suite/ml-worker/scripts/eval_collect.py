"""Thu thập dữ liệu thô cho đánh giá RAG (RQ1, RQ3): một dòng JSONL mỗi truy vấn.

Chạy đúng đường ml-worker dùng thật: ``rag.retrieve`` (mở rộng truy vấn + RRF)
rồi chuỗi sinh trả lời, nên số đo phản ánh hệ thống thật. Ghi lại thứ mà bước
chấm điểm cần: ngữ cảnh đầy đủ, câu trả lời, tài liệu truy xuất theo thứ hạng,
độ trễ và token.

Thân thiện với máy yếu:
  * Chạy tuần tự, mỗi lượt giãn nhịp EVAL_PACE_SECONDS (mặc định 1,0).
  * Ghi từng dòng ngay; chạy lại sẽ BỎ QUA truy vấn đã có (resume), nên ngắt
    giữa chừng không mất gì.
  * Giới hạn luồng CPU qua EVAL_THREADS (mặc định 4) cho mô hình nhúng.

Chạy:
    EVAL_THREADS=4 python scripts/eval_collect.py data/eval/ground-truth.json \
        results/raw.jsonl data/eval/queries.json data/eval/queries-khong-dau.json
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

THREADS = os.environ.get("EVAL_THREADS", "4")
for var in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ.setdefault(var, THREADS)

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from ml_worker.services import rag  # noqa: E402
from ml_worker.services.llm import active_model_name, get_chat_model, text_of  # noqa: E402

PACE = float(os.environ.get("EVAL_PACE_SECONDS", "1.0"))
LIMIT = int(os.environ.get("EVAL_LIMIT", "0"))


def collect_one(query: str) -> dict:
    t0 = time.perf_counter()
    docs = rag.retrieve(query)
    t_retrieve = time.perf_counter() - t0

    record = {
        "retrieval_ms": int(t_retrieve * 1000),
        "retrieved_doc_ids": [],
        "contexts": [],
        "answer": rag.NO_CONTEXT_ANSWER,
        "grounded": False,
        "generation_ms": 0,
        "usage": {},
        "error": None,
    }
    seen: list[str] = []
    for doc, _score in docs:
        did = str(doc.metadata.get("doc_id", "?"))
        if did not in seen:
            seen.append(did)
    record["retrieved_doc_ids"] = seen
    record["contexts"] = [doc.page_content for doc, _ in docs]

    if not docs:
        return record

    t1 = time.perf_counter()
    try:
        message = (rag.PROMPT | get_chat_model()).invoke(
            {"context": rag._format_context(docs), "question": query}
        )
    except Exception as exc:  # noqa: BLE001 - ghi lại lỗi, không dừng cả lượt chạy
        record["error"] = f"{type(exc).__name__}: {exc}"[:300]
        return record
    record["generation_ms"] = int((time.perf_counter() - t1) * 1000)

    raw = text_of(message).strip()
    usage = rag._extract_usage(message)
    record["usage"] = usage.model_dump()
    record["grounded"] = rag.INSUFFICIENT_MARKER not in raw
    record["answer"] = raw if record["grounded"] else rag.NO_CONTEXT_ANSWER
    if not record["grounded"]:
        # Giữ ngữ cảnh đã truy xuất để vẫn đo được chất lượng truy xuất.
        record["refused_by_model"] = True
    return record


def main(truth_path: str, out_path: str, *query_files: str) -> int:
    truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    done: set[str] = set()
    if out.exists():
        for line in out.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                done.add(f"{r['variant']}:{r['id']}")

    model = active_model_name()
    n = 0
    with out.open("a", encoding="utf-8") as fh:
        for path in query_files:
            variant = "khong_dau" if "khong-dau" in path else "co_dau"
            queries = json.loads(Path(path).read_text(encoding="utf-8"))["queries"]
            for q in queries:
                key = f"{variant}:{q['id']}"
                if key in done:
                    continue
                if LIMIT and n >= LIMIT:
                    print(f"Dừng ở giới hạn EVAL_LIMIT={LIMIT}")
                    return 0
                if PACE:
                    time.sleep(PACE)
                rec = collect_one(q["query"])
                rec.update(
                    id=q["id"],
                    variant=variant,
                    query=q["query"],
                    relevant_doc_ids=truth.get(q["id"], []),
                    model=model,
                    ts=time.strftime("%Y-%m-%dT%H:%M:%S"),
                )
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                fh.flush()
                n += 1
                print(
                    f"[{n:02d}] {key:14} grounded={rec['grounded']!s:5} "
                    f"ctx={len(rec['contexts']):2d} retr={rec['retrieval_ms']:5d}ms "
                    f"gen={rec['generation_ms']:5d}ms {rec['error'] or ''}"
                )
    print(f"Xong. Ghi {n} dòng vào {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(*sys.argv[1:]))
