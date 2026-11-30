"""Chấm điểm RAGAS cho dữ liệu thô của eval_collect.py.

Chạy trong venv RIÊNG có ragas (ragas kéo langchain-core 1.x, làm hỏng venv của
ml-worker nếu cài chung):

    python -m venv .venv-ragas && .venv-ragas/bin/pip install torch \
        --index-url https://download.pytorch.org/whl/cpu
    .venv-ragas/bin/pip install ragas sentence-transformers langchain-anthropic scipy numpy
    .venv-ragas/bin/python scripts/eval_ragas.py results/raw.jsonl results/ragas.jsonl

Chỉ số: faithfulness, answer_relevancy (ResponseRelevancy), ragas_context_precision
(LLMContextPrecisionWithoutReference).

KHÔNG có context_recall của RAGAS: chỉ số đó cần câu trả lời tham chiếu do người
viết, mà repo chỉ có ground-truth ở mức tài liệu. Recall/precision mức tài liệu
tính xác định trong eval_stats.py.

Judge là cùng một mô hình với bên sinh câu trả lời (xem ANTHROPIC_MODEL), nên có
thiên lệch tự chấm; nêu rõ khi báo cáo.

Nhẹ máy: tối đa EVAL_RAGAS_WORKERS (mặc định 2) lượt gọi song song; ghi từng lô,
chạy lại sẽ bỏ qua dòng đã chấm.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
THREADS = os.environ.get("EVAL_THREADS", "4")
for var in ("OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(var, THREADS)


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.split(" #")[0].strip().strip("\"'")
        os.environ.setdefault(k.strip(), v)


_load_dotenv(ROOT / ".env")

from langchain_anthropic import ChatAnthropic  # noqa: E402
from langchain_core.embeddings import Embeddings  # noqa: E402
from ragas import EvaluationDataset, SingleTurnSample, evaluate  # noqa: E402
from ragas.embeddings import LangchainEmbeddingsWrapper  # noqa: E402
from ragas.llms import LangchainLLMWrapper  # noqa: E402
from ragas.metrics import (  # noqa: E402
    Faithfulness,
    LLMContextPrecisionWithoutReference,
    ResponseRelevancy,
)
from ragas.run_config import RunConfig  # noqa: E402


class E5Embeddings(Embeddings):
    """Cùng mô hình nhúng mà ml-worker dùng, để đo độ liên quan cùng không gian."""

    def __init__(self, name: str = "intfloat/multilingual-e5-small") -> None:
        from sentence_transformers import SentenceTransformer

        self.model = name  # ragas đọc .model như chuỗi tên
        self._st = SentenceTransformer(name, device="cpu")

    def embed_documents(self, texts):
        return self._st.encode([f"passage: {t}" for t in texts], normalize_embeddings=True).tolist()

    def embed_query(self, text):
        return self._st.encode([f"query: {text}"], normalize_embeddings=True)[0].tolist()


def _finished(result) -> bool:
    """Proxy trả finish_reason="end_turn" (không chuẩn) nên bộ kiểm mặc định của
    ragas coi mọi lượt là chưa xong. Chỉ chấp nhận dấu hiệu kết thúc bình thường;
    "max_tokens" vẫn bị coi là bị cắt cụt."""
    for gens in result.generations:
        for g in gens:
            meta = getattr(getattr(g, "message", None), "response_metadata", None) or {}
            if meta.get("stop_reason", meta.get("finish_reason")) not in ("end_turn", "stop", "stop_sequence"):
                return False
    return True


def main(raw_path: str, out_path: str) -> int:
    rows = [json.loads(l) for l in Path(raw_path).read_text(encoding="utf-8").splitlines() if l.strip()]
    out = Path(out_path)
    done = set()
    if out.exists():
        done = {f"{r['variant']}:{r['id']}" for r in map(json.loads, out.read_text(encoding="utf-8").splitlines()) if r}

    # Chỉ chấm câu mô hình thực sự trả lời; câu từ chối không có "câu trả lời" để chấm.
    todo = [r for r in rows if r["grounded"] and r["contexts"] and not r["error"]
            and f"{r['variant']}:{r['id']}" not in done]
    print(f"Cần chấm {len(todo)} / {len(rows)} dòng")
    if not todo:
        return 0

    llm = LangchainLLMWrapper(is_finished_parser=_finished, langchain_llm=ChatAnthropic(
        model=os.environ["ANTHROPIC_MODEL"],
        base_url=os.environ["ANTHROPIC_BASE_URL"],
        api_key=os.environ["ANTHROPIC_API_KEY"],
        temperature=0,
        max_tokens=2048,
        timeout=120,
        max_retries=3,
    ))
    emb = LangchainEmbeddingsWrapper(E5Embeddings())
    metrics = [Faithfulness(), ResponseRelevancy(), LLMContextPrecisionWithoutReference()]
    workers = int(os.environ.get("EVAL_RAGAS_WORKERS", "2"))
    batch = int(os.environ.get("EVAL_RAGAS_BATCH", "4"))

    for i in range(0, len(todo), batch):
        chunk = todo[i:i + batch]
        ds = EvaluationDataset(samples=[
            SingleTurnSample(user_input=r["query"], retrieved_contexts=r["contexts"], response=r["answer"])
            for r in chunk
        ])
        res = evaluate(ds, metrics=metrics, llm=llm, embeddings=emb, show_progress=False,
                       run_config=RunConfig(max_workers=workers, timeout=180, max_retries=3))
        df = res.to_pandas()
        with out.open("a", encoding="utf-8") as fh:
            for r, (_, row) in zip(chunk, df.iterrows()):
                def g(*names):
                    for n in names:
                        if n in row and row[n] == row[n]:  # loại NaN
                            return float(row[n])
                    return None
                rec = {
                    "id": r["id"], "variant": r["variant"],
                    "faithfulness": g("faithfulness"),
                    "answer_relevancy": g("answer_relevancy"),
                    "ragas_context_precision": g("llm_context_precision_without_reference"),
                }
                if all(rec[k] is None for k in ("faithfulness", "answer_relevancy", "ragas_context_precision")):
                    print(f"  BO QUA {r['variant']}:{r['id']}: cả 3 chỉ số rỗng, không ghi (sẽ thử lại lần sau)")
                    continue
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print(f"  lô {i // batch + 1}/{-(-len(todo) // batch)} xong ({time.strftime('%H:%M:%S')})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(*sys.argv[1:]))
