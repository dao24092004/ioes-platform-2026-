#!/usr/bin/env bash
# Chay local stack IOES cho moi truong dev.
#
# Bien moi truong can cho moi service deu lay tu file .env o root repo (da copy
# tu .env.example). Script loai bo comment inline ("KEY=value  # note") de gia
# tri env khong bi nhieu chuoi rong.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="${IOES_LOG_DIR:-$REPO_ROOT/.local-logs}"
mkdir -p "$LOG_DIR"

ENV_FILE="$REPO_ROOT/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "LOI: khong tim thay $ENV_FILE. Chay: cp .env.example .env" >&2
  exit 1
fi

# Load env, bo comment inline.
while IFS= read -r line; do
  case "$line" in
    ''|'#'*) continue ;;
    *=*) ;;
    *) continue ;;
  esac
  key="${line%%=*}"
  val="${line#*=}"
  # Cat comment inline neu co khoang trang truoc '#'.
  val="${val%% #*}"
  val="${val%\"}"; val="${val#\"}"
  val="${val%\'}"; val="${val#\'}"
  export "$key=$val"
done < "$ENV_FILE"

# Kafka trong compose advertise PLAINTEXT_HOST o cong 29092 cho client ngoai
# container. Cac service Java mac dinh 29092 nen khong can doi.
export KAFKA_BOOTSTRAP_SERVERS="${KAFKA_BOOTSTRAP_SERVERS:-localhost:29092}"

run_java() {
  local name="$1" port="$2"; shift 2
  local jar
  jar="$(ls "$REPO_ROOT/services/$name"/target/*.jar 2>/dev/null | grep -v sources | head -1)"
  if [ -z "$jar" ]; then
    echo "  $name: KHONG co jar, bo qua"
    return 1
  fi
  echo "  $name -> :$port (log: $LOG_DIR/$name.log)"
  # SERVER_PORT: configrepo/application.yml dat server.port=${SERVER_PORT:8080}
  # cho moi service. Service nao import configserver se nhan 8080 va khong khoi
  # dong duoc. Phai gan SERVER_PORT rieng cho tung service.
  SERVER_PORT="$port" nohup java -jar "$jar" "$@" >"$LOG_DIR/$name.log" 2>&1 &
  echo $! > "$LOG_DIR/$name.pid"
}

wait_port() {
  local port="$1" name="$2" tries="${3:-120}" n=0
  until (echo > "/dev/tcp/127.0.0.1/$port") >/dev/null 2>&1; do
    n=$((n + 1))
    if [ "$n" -gt "$tries" ]; then
      echo "  $name: TIMEOUT cho port $port"
      tail -15 "$LOG_DIR/$name.log" 2>/dev/null
      return 1
    fi
    sleep 2
  done
  echo "  $name UP tren :$port"
}

stop_stack() {
  echo "Dung cac service"
  for f in "$LOG_DIR"/*.pid; do
    [ -f "$f" ] || continue
    pid="$(cat "$f")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null
      echo "  da dung pid $pid ($(basename "$f" .pid))"
    fi
    rm -f "$f"
  done
  # Dung them theo port: process chay tay (khong qua script) se khong co
  # pid file, va chay lai se gap EADDRINUSE.
  for port in 9999 8888 8080 9000 9001 9004 9005 9009 9200 9100 9101 3000; do
    pids="$(ss -ltnp 2>/dev/null | awk -v p=":$port" '$4 ~ p"$" {print $NF}' \
      | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u)"
    for pid in $pids; do
      kill "$pid" 2>/dev/null && echo "  da dung pid $pid (port $port)"
    done
  done
  exit 0
}

[ "${1:-}" = "--stop" ] && stop_stack

echo "=== Khoi dong Java services ==="
run_java discovery-service 9999
wait_port 9999 discovery-service
run_java config-server 8888
wait_port 8888 config-server
run_java api-gateway 8080
run_java auth-service 9000
run_java content-service 9001 \
  "--spring.datasource.url=jdbc:postgresql://${POSTGRES_HOST:-localhost}:${POSTGRES_PORT:-5433}/ioes_content" \
  "--spring.datasource.username=${POSTGRES_USER:-ioes}" \
  "--spring.datasource.password=${POSTGRES_PASSWORD:-ioes_dev_password}"
run_java notification-service 9009
# config-server tra configrepo/application.yml voi datasource mac dinh tro ve
# ioes_auth cho MOI service. Analytics-service can ioes_analytics nen phai
# override --spring.datasource.url sau khi config server da merge.
#
# Them --spring.application.name=analytics-service: config-repo KHONG co file
# analytics-service.yml, nen service fallback ve application.yml voi
# spring.application.name=${service.name:unknown-service}. Config server
# ghi de application.yml cua service, lam service dang ky Eureka voi ten
# "UNKNOWN-SERVICE" -> gateway khong route duoc sang analytics.
run_java analytics-service 9004 \
  "--spring.application.name=analytics-service" \
  "--spring.datasource.url=jdbc:postgresql://${POSTGRES_HOST:-localhost}:${POSTGRES_PORT:-5433}/ioes_analytics" \
  "--spring.datasource.username=${POSTGRES_USER:-ioes}" \
  "--spring.datasource.password=${POSTGRES_PASSWORD:-ioes_dev_password}"

echo "=== Khoi dong Node services ==="
# Node services dung path alias @ioes/common-node -> libs/common-node/src.
# Phai build lib truoc, roi build service, roi chay bang node dist/... (khong
# dung `pnpm dev` vi script dev cua exam-suite can tsconfig-paths chua co
# trong devDependencies).
(
  cd "$REPO_ROOT/libs/common-node" || exit 1
  ./node_modules/.bin/tsc -p tsconfig.build.json || exit 1
) >"$LOG_DIR/common-node-build.log" 2>&1
echo "  common-node: build xong"

(
  cd "$REPO_ROOT/services/exam-suite" || exit 1
  ./node_modules/.bin/nest build || exit 1
  nohup node dist/services/exam-suite/src/main.js >"$LOG_DIR/exam-suite.log" 2>&1 &
  echo $! > "$LOG_DIR/exam-suite.pid"
)
echo "  exam-suite (log: $LOG_DIR/exam-suite.log)"

(
  cd "$REPO_ROOT/services/blockchain-suite" || exit 1
  ./node_modules/.bin/nest build || exit 1
  nohup node dist/services/blockchain-suite/src/main.js >"$LOG_DIR/blockchain-suite.log" 2>&1 &
  echo $! > "$LOG_DIR/blockchain-suite.pid"
)
echo "  blockchain-suite (log: $LOG_DIR/blockchain-suite.log)"

(
  cd "$REPO_ROOT/services/ai-suite/api-gateway" || exit 1
  ./node_modules/.bin/nest build || exit 1
  nohup node dist/services/ai-suite/api-gateway/src/main.js >"$LOG_DIR/ai-gateway.log" 2>&1 &
  echo $! > "$LOG_DIR/ai-gateway.pid"
)
echo "  ai-gateway -> :9100 (log: $LOG_DIR/ai-gateway.log)"

echo "=== Khoi dong Python services ==="
# ml-worker can venv rieng: .venv/bin/python -m uvicorn ml_worker.main:app
ML_VENV="$REPO_ROOT/services/ai-suite/ml-worker/.venv"
if [ -x "$ML_VENV/bin/python" ]; then
  (
    cd "$REPO_ROOT/services/ai-suite/ml-worker" || exit 1
    nohup "$ML_VENV/bin/python" -m uvicorn ml_worker.main:app \
      --host 0.0.0.0 --port "${ML_WORKER_PORT:-9101}" >"$LOG_DIR/ml-worker.log" 2>&1 &
    echo $! > "$LOG_DIR/ml-worker.pid"
  )
  echo "  ml-worker -> :${ML_WORKER_PORT:-9101} (log: $LOG_DIR/ml-worker.log)"
else
  echo "  ml-worker: THIEU venv ($ML_VENV). Tao bang:"
  echo "    cd services/ai-suite/ml-worker && python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps"
fi

echo "=== Khoi dong Frontend ==="
(
  cd "$REPO_ROOT/apps/web" || exit 1
  nohup pnpm dev >"$LOG_DIR/web.log" 2>&1 &
  echo $! > "$LOG_DIR/web.pid"
)
echo "  web -> :3000 (log: $LOG_DIR/web.log)"

echo ""
echo "Cho mot chut de service len, roi kiem tra:"
echo "  make health-check"
echo "  tail -f $LOG_DIR/*.log"
