#!/usr/bin/env bash
# ============================================
# IOES - CHAY TOI DA 2 THANH PHAN TREN MOT MAY (che do da may, khac mang)
#
#   bash scripts/run-node.sh <thanh-phan> [<thanh-phan>] [--stop]
#
# Thanh phan ha tang (Docker): postgres redis mongodb kafka dgraph minio
# Thanh phan ung dung        : discovery config-server api-gateway auth-service
#                              content-service notification-service analytics-service
#                              exam-suite blockchain-suite ai-gateway ml-worker web
#
# Vi du:
#   bash scripts/run-node.sh discovery config-server
#   bash scripts/run-node.sh postgres redis
#   bash scripts/run-node.sh ml-worker --stop
#
# Cac may noi voi nhau qua Tailscale/WireGuard. Dia chi tung thanh phan khai bao
# trong .env.node (xem deploy/multi-node/README.md). Can build san jar/dist.
# ============================================
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="${IOES_LOG_DIR:-$REPO_ROOT/.local-logs}"
mkdir -p "$LOG_DIR"
cd "$REPO_ROOT" || exit 1   # config-server tim config-repo theo duong dan tuong doi

INFRA_UNITS="postgres redis mongodb kafka dgraph minio"
APP_UNITS="discovery config-server api-gateway auth-service content-service notification-service analytics-service exam-suite blockchain-suite ai-gateway ml-worker web"
MAX_UNITS="${IOES_MAX_UNITS:-2}"

ACTION="start"; UNITS=()
for a in "$@"; do
  case "$a" in
    --stop) ACTION="stop" ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) UNITS+=("$a") ;;
  esac
done
[ "${#UNITS[@]}" -ge 1 ] || { sed -n '2,18p' "$0"; exit 1; }
if [ "${#UNITS[@]}" -gt "$MAX_UNITS" ]; then
  echo "LOI: toi da $MAX_UNITS thanh phan moi may (dang chon ${#UNITS[@]}). Doi IOES_MAX_UNITS neu muon." >&2; exit 1
fi
for u in "${UNITS[@]}"; do
  case " $INFRA_UNITS $APP_UNITS " in *" $u "*) ;; *) echo "LOI: thanh phan khong hop le: $u" >&2; exit 1 ;; esac
done
is_infra() { case " $INFRA_UNITS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# ---- Nap cau hinh ----
load_env_file() {
  local f="$1" line key val
  while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; *=*) ;; *) continue ;; esac
    key="${line%%=*}"; val="${line#*=}"
    val="${val%% #*}"
    val="${val%\"}"; val="${val#\"}"; val="${val%\'}"; val="${val#\'}"
    export "$key=$val"
  done < "$f"
}
[ -f "$REPO_ROOT/.env" ] || { echo "LOI: thieu .env (cp .env.example .env)" >&2; exit 1; }
NODE_ENV_FILE="${IOES_NODE_ENV:-$REPO_ROOT/.env.node}"
[ -f "$NODE_ENV_FILE" ] || { echo "LOI: thieu $NODE_ENV_FILE (cp deploy/multi-node/env.node.example .env.node)" >&2; exit 1; }
load_env_file "$REPO_ROOT/.env"
# .env.node nap bang source de ${...} duoc expand; ghi de localhost -> dia chi Tailscale.
set -a; . "$NODE_ENV_FILE"; set +a
: "${SELF_IP:?Dat SELF_IP (IP Tailscale cua may nay) trong .env.node}"

# ---- Tro dich vu ve dung may (Spring doc env qua relaxed binding) ----
export EUREKA_CLIENT_SERVICEURL_DEFAULTZONE="http://$DISCOVERY_HOST:9999/eureka/"
export SPRING_CLOUD_CONFIG_URI="http://$CONFIG_HOST:8888"
export EUREKA_INSTANCE_IPADDRESS="$SELF_IP"      # dang ky IP Tailscale, khong phai IP docker/LAN
export EUREKA_INSTANCE_PREFERIPADDRESS=true
# Service Node dang ky Eureka bang cac bien nay.
export EUREKA_SERVER_URL="http://$DISCOVERY_HOST:9999/eureka"
export HOST_IP="$SELF_IP" EUREKA_INSTANCE_HOST="$SELF_IP" EUREKA_HOST_NAME="$SELF_IP"
export EUREKA_HEALTH_URL="http://$SELF_IP:9005/health"
export EUREKA_STATUS_URL="http://$SELF_IP:9005/health"
export EUREKA_HOME_URL="http://$SELF_IP:9005"
# Frontend dev server proxy toi gateway va WebSocket cua exam-suite.
export VITE_PROXY_API_TARGET="http://$GATEWAY_HOST:8080"
export VITE_PROXY_WS_TARGET="http://$EXAM_HOST:9005"

# ---- Tien ich ----
wait_tcp() {
  local host="$1" port="$2" name="$3" tries="${4:-150}" n=0
  until (echo > "/dev/tcp/$host/$port") >/dev/null 2>&1; do
    n=$((n + 1))
    if [ "$n" -gt "$tries" ]; then echo "  $name: TIMEOUT cho $host:$port"; return 1; fi
    sleep 2
  done
  echo "  $name san sang tai $host:$port"
}
wait_platform() { # Eureka + Config Server (+ Postgres neu can)
  wait_tcp "$DISCOVERY_HOST" 9999 discovery || return 1
  wait_tcp "$CONFIG_HOST" 8888 config-server || return 1
  [ "${1:-}" = db ] && { wait_tcp "$POSTGRES_HOST" "${POSTGRES_PORT:-5433}" postgres || return 1; }
  return 0
}
run_java() {
  local name="$1" port="$2"; shift 2
  local jar
  jar="$(ls "$REPO_ROOT/services/$name"/target/*.jar 2>/dev/null | grep -v sources | head -1)"
  [ -n "$jar" ] || { echo "  $name: KHONG co jar (build truoc)"; return 1; }
  echo "  $name -> :$port (log: $LOG_DIR/$name.log)"
  SERVER_PORT="$port" nohup java -jar "$jar" "$@" >"$LOG_DIR/$name.log" 2>&1 &
  echo $! > "$LOG_DIR/$name.pid"
}
pg_url() { echo "jdbc:postgresql://$POSTGRES_HOST:${POSTGRES_PORT:-5433}/$1"; }
build_common_node() {
  (cd "$REPO_ROOT/libs/common-node" && ./node_modules/.bin/tsc -p tsconfig.build.json) >"$LOG_DIR/common-node-build.log" 2>&1 \
    || { echo "  common-node build loi: $LOG_DIR/common-node-build.log"; return 1; }
}
node_service() { # <ten> <main.js> <thu muc>
  (
    cd "$REPO_ROOT/$3" || exit 1
    ./node_modules/.bin/nest build || exit 1
    nohup node "$2" >"$LOG_DIR/$1.log" 2>&1 &
    echo $! > "$LOG_DIR/$1.pid"
  )
  echo "  $1 (log: $LOG_DIR/$1.log)"
}

# ---- Ha tang: Docker compose (chi cac container can) ----
compose_services_for() {
  case "$1" in
    postgres) echo "postgres" ;;
    redis)    echo "redis" ;;
    mongodb)  echo "mongodb" ;;
    kafka)    echo "zookeeper kafka" ;;
    dgraph)   echo "dgraph-zero dgraph-alpha dgraph-schema-init" ;;
    minio)    echo "minio minio-init" ;;
  esac
}
run_compose() { # start|stop <services...>
  local verb="$1"; shift
  # Moi thanh phan ha tang publish port ra IP Tailscale cua chinh may nay.
  export DATA_BIND_IP="$SELF_IP"
  # -f tuong minh TAT auto-load docker-compose.override.yml, nen them lai thu cong.
  local files=(-f docker-compose.yml)
  [ -f "$REPO_ROOT/infrastructure/docker-compose.override.yml" ] && files+=(-f docker-compose.override.yml)
  files+=(-f docker-compose.multinode.yml)
  (cd "$REPO_ROOT/infrastructure" && if [ "$verb" = stop ]; then docker compose "${files[@]}" stop "$@"; else docker compose "${files[@]}" up -d "$@"; fi)
}

start_unit() {
  case "$1" in
    discovery)      run_java discovery-service 9999 ;;
    config-server)  wait_tcp "$DISCOVERY_HOST" 9999 discovery || return 1; run_java config-server 8888 ;;
    api-gateway)    wait_platform db || return 1; run_java api-gateway 8080 ;;
    auth-service)   wait_platform db || return 1; run_java auth-service 9000 ;;
    notification-service) wait_platform db || return 1; run_java notification-service 9009 ;;
    content-service)
      wait_platform db || return 1
      run_java content-service 9001 \
        "--spring.datasource.url=$(pg_url ioes_content)" \
        "--spring.datasource.username=${POSTGRES_USER:-ioes}" \
        "--spring.datasource.password=${POSTGRES_PASSWORD:-ioes_dev_password}" ;;
    analytics-service)
      wait_platform db || return 1
      run_java analytics-service 9004 \
        "--spring.application.name=analytics-service" \
        "--spring.config.import=optional:configserver:http://$CONFIG_HOST:8888" \
        "--spring.datasource.url=$(pg_url ioes_analytics)" \
        "--spring.datasource.username=${POSTGRES_USER:-ioes}" \
        "--spring.datasource.password=${POSTGRES_PASSWORD:-ioes_dev_password}" ;;
    exam-suite)
      wait_platform db || return 1; build_common_node || return 1
      node_service exam-suite dist/services/exam-suite/src/main.js services/exam-suite ;;
    blockchain-suite)
      wait_platform db || return 1; build_common_node || return 1
      node_service blockchain-suite dist/services/blockchain-suite/src/main.js services/blockchain-suite ;;
    ai-gateway)
      wait_tcp "$DISCOVERY_HOST" 9999 discovery || return 1; build_common_node || return 1
      # ai-gateway doc EUREKA_HOST/EUREKA_PORT (host+port server). Khong dat chung vi
      # exam-suite dung EUREKA_PORT lam port cua chinh no (9005).
      EUREKA_HOST="$DISCOVERY_HOST" EUREKA_PORT=9999 \
        node_service ai-gateway dist/services/ai-suite/api-gateway/src/main.js services/ai-suite/api-gateway ;;
    ml-worker)
      local venv="$REPO_ROOT/services/ai-suite/ml-worker/.venv"
      [ -x "$venv/bin/python" ] || { echo "  ml-worker: THIEU venv ($venv)"; return 1; }
      (
        cd "$REPO_ROOT/services/ai-suite/ml-worker" || exit 1
        nohup "$venv/bin/python" -m uvicorn ml_worker.main:app --host 0.0.0.0 --port "${ML_WORKER_PORT:-9101}" \
          >"$LOG_DIR/ml-worker.log" 2>&1 &
        echo $! > "$LOG_DIR/ml-worker.pid"
      )
      echo "  ml-worker -> :${ML_WORKER_PORT:-9101}" ;;
    web)
      wait_tcp "$GATEWAY_HOST" 8080 api-gateway || return 1
      (
        cd "$REPO_ROOT/apps/web" || exit 1
        nohup pnpm dev >"$LOG_DIR/web.log" 2>&1 &
        echo $! > "$LOG_DIR/web.pid"
      )
      echo "  web -> :3000" ;;
  esac
}

pid_name() { case "$1" in discovery) echo discovery-service ;; *) echo "$1" ;; esac; }
stop_unit() {
  local f; f="$LOG_DIR/$(pid_name "$1").pid"
  [ -f "$f" ] || { echo "  $1: khong co pid"; return 0; }
  local pid; pid="$(cat "$f")"
  kill -0 "$pid" 2>/dev/null && kill "$pid" && echo "  da dung $1 (pid $pid)"
  rm -f "$f"
}

# ---- Thuc thi ----
echo "=== Node $SELF_IP: ${UNITS[*]} ($ACTION) ==="
INFRA_SVCS=()
for u in "${UNITS[@]}"; do is_infra "$u" && INFRA_SVCS+=($(compose_services_for "$u")); done
if [ "${#INFRA_SVCS[@]}" -gt 0 ]; then
  run_compose "$([ "$ACTION" = stop ] && echo stop || echo start)" "${INFRA_SVCS[@]}" || exit 1
fi
for u in "${UNITS[@]}"; do
  is_infra "$u" && continue
  if [ "$ACTION" = stop ]; then stop_unit "$u"; else start_unit "$u" || exit 1; fi
done
[ "$ACTION" = start ] && echo "Xem log: tail -f $LOG_DIR/*.log"
exit 0
