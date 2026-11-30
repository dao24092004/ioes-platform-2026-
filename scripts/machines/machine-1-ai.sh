#!/usr/bin/env bash
# ============================================
# MÁY 1 — AI (máy của bạn, CHẠY TRƯỚC). Chạy MỘT LẦN là xong:
#
#   bash scripts/machines/machine-1-ai.sh                 # bật mọi thứ + tự kiểm tra
#   bash scripts/machines/machine-1-ai.sh --status        # xem trạng thái
#   bash scripts/machines/machine-1-ai.sh --stop          # tắt (giữ dữ liệu)
#
# Gồm: Milvus (+etcd, minio) và Postgres(ioes_ai) trong Docker, ml-worker (Python) và
# ai-gateway (NestJS) chạy native. Tự nạp corpus vào Milvus lần đầu (~3 phút).
# Chạy ĐỘC LẬP được: chưa có máy khác thì ai-gateway không đăng ký Eureka (chế độ standalone).
# Khi các máy khác đã lên, chạy lại với: --core-ip <IP máy lõi> [--data-ip ..] [--ai-ip ..]
# để ai-gateway đăng ký Eureka cho api-gateway định tuyến /api/ai/**.
#
# Tạm dừng phần chấm thi/giám sát trực tuyến: ml-worker hiện chỉ phục vụ chatbot RAG và
# sinh câu hỏi. Giám sát thi chạy bằng bản mock của exam-suite.
# Tùy chọn: AI_THREADS=4 (số luồng CPU cho mô hình nhúng), --skip-build
# ============================================
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
parse_args "$@"

COMPOSE_FILE="$REPO_ROOT/deploy/multi-node/compose/ai-machine.yml"
ML_DIR="$REPO_ROOT/services/ai-suite/ml-worker"
GW_DIR="$REPO_ROOT/services/ai-suite/api-gateway"
GW_MAIN="dist-local/services/ai-suite/api-gateway/src/main.js"
THREADS="${AI_THREADS:-4}"
ML_PAT="uvicorn ml_worker.main"; GW_PAT="dist-local/services/ai-suite/api-gateway"

ensure_env
# Co 3 dia chi -> tao/cap nhat .env.node (che do ket noi cac may). Khong co -> standalone.
if [ -n "$AI_IP$DATA_IP$CORE_IP" ] || [ -f "$NODE_ENV_FILE" ]; then
  [ -n "$AI_IP$DATA_IP$CORE_IP" ] && ensure_node_env || { set -a; . "$NODE_ENV_FILE"; set +a; }
fi

dc() { docker compose -f "$COMPOSE_FILE" "$@"; }
compose_up() { dc up -d "$@"; }

if [ "$ACTION" = stop ]; then
  step "Tat may AI"; stop_pid ai-gateway "$GW_PAT"; stop_pid ml-worker "$ML_PAT"; dc stop 2>&1 | tail -4; exit 0
fi
if [ "$ACTION" = status ]; then
  step "Trang thai may AI"
  is_running ml-worker "$ML_PAT" && ok "ml-worker dang chay (pid $(cat "$PID_DIR/ml-worker.pid"))" || err "ml-worker khong chay"
  is_running ai-gateway "$GW_PAT" && ok "ai-gateway dang chay (pid $(cat "$PID_DIR/ai-gateway.pid"))" || err "ai-gateway khong chay"
  dc ps --format 'table {{.Name}}\t{{.Status}}' 2>/dev/null
  for p in 9101:ml-worker 9100:ai-gateway 19530:milvus 5433:postgres; do
    (echo > /dev/tcp/127.0.0.1/${p%%:*}) 2>/dev/null && ok "cong ${p%%:*} (${p##*:}) mo" || err "cong ${p%%:*} (${p##*:}) dong"
  done; exit 0
fi

# ---------------------------------------------------------------
step "1/7 Kiem tra moi truong"
need_cmd docker "Cai Docker: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || die "Docker daemon chua chay (hoac user chua thuoc nhom docker)."
need_cmd node "Cai Node.js >= 20"
need_cmd curl "Cai curl"
need_cmd python3 "Cai Python 3"
[ -x "$ML_DIR/.venv/bin/python" ] || die "Thieu venv cua ml-worker. Tao bang:
    cd services/ai-suite/ml-worker && python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps
  (rồi cai cac thu vien trong pyproject.toml neu chua co)"
[ -x "$GW_DIR/node_modules/.bin/tsc" ] || die "Thieu node_modules cua ai-gateway. Chay: pnpm install (o thu muc goc repo)"
ok "docker, node, venv ml-worker, node_modules ai-gateway"
case "${LLM_PROVIDER:-mock}" in
  mock) warn "LLM_PROVIDER=mock: cau tra loi se la ban gia lap, khong phai mo hinh that" ;;
  anthropic) [ -n "${ANTHROPIC_API_KEY:-}" ] && ok "LLM: anthropic (${ANTHROPIC_MODEL:-?})" || die "LLM_PROVIDER=anthropic nhung ANTHROPIC_API_KEY trong .env dang trong" ;;
  gemini) [ -n "${GEMINI_API_KEY:-}" ] && ok "LLM: gemini" || die "LLM_PROVIDER=gemini nhung GEMINI_API_KEY trong .env dang trong" ;;
  *) ok "LLM_PROVIDER=${LLM_PROVIDER}" ;;
esac

SELF="${SELF_IP:-$(tailscale_ip)}"; SELF="${SELF:-127.0.0.1}"
JOINED=0
if [ -n "${DISCOVERY_HOST:-}" ] && (timeout 3 bash -c "echo > /dev/tcp/$DISCOVERY_HOST/9999") 2>/dev/null; then JOINED=1; fi
[ "$JOINED" = 1 ] && ok "Che do KET NOI: thay Eureka o $DISCOVERY_HOST:9999, ai-gateway se dang ky ($SELF)" \
                  || warn "Che do DOC LAP: chua thay may nen tang, ai-gateway khong dang ky Eureka"

# ---------------------------------------------------------------
step "2/7 Bat Milvus + Postgres (Docker)"
export MILVUS_HOST=127.0.0.1 MILVUS_PORT=19530
compose_up 2>&1 | tail -3 || die "docker compose that bai"
step "3/7 Cho Milvus va Postgres san sang"
for i in $(seq 1 60); do
  m=$(docker inspect -f '{{.State.Health.Status}}' ioes-ai-milvus 2>/dev/null); p=$(docker inspect -f '{{.State.Health.Status}}' ioes-ai-postgres 2>/dev/null)
  [ "$m" = healthy ] && [ "$p" = healthy ] && break; sleep 5
done
[ "$m" = healthy ] && ok "milvus healthy" || die "milvus chua healthy (xem: docker logs ioes-ai-milvus)"
[ "$p" = healthy ] && ok "postgres healthy" || die "postgres chua healthy"

# Bang chat cua ai-gateway: 'make migrate' thuc ra khong lam gi, nen ap dung thu cong 1 lan.
psqlx() { docker exec -i -e PGPASSWORD="${POSTGRES_PASSWORD:-ioes_dev_password}" ioes-ai-postgres psql -U ioes -d ioes_ai "$@"; }
if [ "$(psqlx -tAc "select to_regclass('public.chat_sessions') is not null" 2>/dev/null)" = t ]; then
  ok "bang chat da co"
else
  psqlx -v ON_ERROR_STOP=1 -q < "$REPO_ROOT/database/migrations/ai/V1__init_schema.sql" >/dev/null 2>"$LOG_DIR/ai-migrate.log" \
    && ok "da ap dung migration ioes_ai" || { cat "$LOG_DIR/ai-migrate.log" | tail -5; die "migration that bai"; }
fi

# ---------------------------------------------------------------
step "4/7 Nap corpus vao Milvus (neu chua co)"
count=$(cd "$ML_DIR" && OMP_NUM_THREADS=$THREADS "$ML_DIR/.venv/bin/python" - 2>/dev/null <<'PY' | tail -1
import sys; sys.path.insert(0, "src")
try:
    from ml_worker.db import milvus
    print(milvus.count_rows() if milvus.collection_exists() else 0)
except Exception:
    print(0)
PY
)
if [ "${count:-0}" -gt 0 ] 2>/dev/null; then ok "Milvus da co $count doan"; else
  warn "Chua co du lieu, dang nap corpus (~3 phut, dung $THREADS luong CPU)..."
  (cd "$ML_DIR" && OMP_NUM_THREADS=$THREADS MKL_NUM_THREADS=$THREADS nice -n 10 "$ML_DIR/.venv/bin/python" - <<'PY'
import sys; sys.path.insert(0, "src")
from ml_worker.services import ingest
print("INGEST", ingest.ingest(reset=True))
PY
  ) > "$LOG_DIR/ai-ingest.log" 2>&1
  grep -q '^INGEST' "$LOG_DIR/ai-ingest.log" && ok "$(grep '^INGEST' "$LOG_DIR/ai-ingest.log" | cut -c1-120)" || { tail -5 "$LOG_DIR/ai-ingest.log"; die "nap corpus that bai"; }
fi

# ---------------------------------------------------------------
step "5/7 Bat ml-worker (127.0.0.1:9101)"
if is_running ml-worker "$ML_PAT"; then ok "ml-worker dang chay"; else
  (
    cd "$ML_DIR" || exit 1
    OMP_NUM_THREADS=$THREADS MKL_NUM_THREADS=$THREADS \
      setsid nohup nice -n 5 "$ML_DIR/.venv/bin/python" -m uvicorn ml_worker.main:app \
      --host 127.0.0.1 --port 9101 < /dev/null > "$LOG_DIR/ml-worker.log" 2>&1 &
    echo $! > "$PID_DIR/ml-worker.pid"
  )
  wait_tcp 127.0.0.1 9101 ml-worker 40 || { tail -8 "$LOG_DIR/ml-worker.log"; die "ml-worker khong len"; }
fi

step "6/7 Build + bat ai-gateway (0.0.0.0:9100)"
# Build ra dist-local (khong dung dist/: co the thuoc root va la ban cu thieu HOST_IP).
if [ "$SKIP_BUILD" = 0 ] && { [ ! -f "$GW_DIR/$GW_MAIN" ] || [ -n "$(find "$GW_DIR/src" -newer "$GW_DIR/$GW_MAIN" -print -quit)" ]; }; then
  (cd "$GW_DIR" && ./node_modules/.bin/tsc -p tsconfig.build.json --outDir dist-local --incremental false --tsBuildInfoFile null) \
    && ok "da build ai-gateway" || die "build ai-gateway that bai"
fi
[ -f "$GW_DIR/$GW_MAIN" ] || die "Thieu $GW_MAIN (bo --skip-build)"
if is_running ai-gateway "$GW_PAT"; then ok "ai-gateway dang chay"; else
  (
    cd "$GW_DIR" || exit 1
    AI_GATEWAY_PORT=9100 POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5433 AI_DB_NAME=ioes_ai \
    ML_WORKER_URL=http://127.0.0.1:9101 EUREKA_ENABLED=$([ "$JOINED" = 1 ] && echo true || echo false) \
    EUREKA_HOST="${DISCOVERY_HOST:-localhost}" EUREKA_PORT=9999 EUREKA_INSTANCE_HOST="$SELF" HOST_IP="$SELF" \
    NODE_OPTIONS="--max-old-space-size=${NODE_HEAP_MB:-384}" \
      setsid nohup node "$GW_MAIN" < /dev/null > "$LOG_DIR/ai-gateway.log" 2>&1 &
    echo $! > "$PID_DIR/ai-gateway.pid"
  )
  wait_tcp 127.0.0.1 9100 ai-gateway 40 || { tail -8 "$LOG_DIR/ai-gateway.log"; die "ai-gateway khong len"; }
fi

# ---------------------------------------------------------------
step "7/7 Tu kiem tra (goi that vao ml-worker va ai-gateway)"
RES=$(curl -s -m 180 -X POST http://127.0.0.1:9101/v1/rag/query -H 'Content-Type: application/json' \
  -d '{"question":"Flexbox khác Grid thế nào?"}')
echo "$RES" | python3 -c "
import sys, json
try: d = json.load(sys.stdin)
except Exception: print('FAIL khong phai JSON'); sys.exit(1)
print('OK' if d.get('grounded') else 'KHONG_CAN_CU', '|', len(d.get('sources', [])), 'nguon |', d.get('latency_ms'), 'ms |', (d.get('answer') or '')[:110].replace(chr(10), ' '))" > "$LOG_DIR/ai-smoke.txt" 2>&1
head -1 "$LOG_DIR/ai-smoke.txt" | grep -q '^OK' && ok "ml-worker RAG: $(cat "$LOG_DIR/ai-smoke.txt")" || { err "ml-worker RAG: $(cat "$LOG_DIR/ai-smoke.txt")"; tail -5 "$LOG_DIR/ml-worker.log"; }
CH=$(curl -s -m 180 -o "$LOG_DIR/ai-chat.json" -w '%{http_code}' -X POST http://127.0.0.1:9100/chat \
  -H 'Content-Type: application/json' -H 'X-User-Id: 00000000-0000-4000-8000-000000000001' -d '{"question":"Box model gồm những lớp nào?"}')
[ "$CH" = 200 ] || [ "$CH" = 201 ] && ok "ai-gateway /chat tra HTTP $CH (da luu lich su vao Postgres)" || { err "ai-gateway /chat tra HTTP $CH"; head -c 300 "$LOG_DIR/ai-chat.json"; echo; tail -5 "$LOG_DIR/ai-gateway.log"; }

step "XONG"
echo "  ml-worker   : http://127.0.0.1:9101   (chi noi bo may nay)"
echo "  ai-gateway  : http://$SELF:9100       (api-gateway goi vao day qua Eureka)"
echo "  Log         : $LOG_DIR/ml-worker.log, ai-gateway.log"
echo "  Trang thai  : bash scripts/machines/machine-1-ai.sh --status"
echo "  Tat         : bash scripts/machines/machine-1-ai.sh --stop"
[ "$JOINED" = 1 ] || echo "  Khi cac may khac da len: chay lai voi --core-ip <IP may loi> (ai-gateway se dang ky Eureka)"
