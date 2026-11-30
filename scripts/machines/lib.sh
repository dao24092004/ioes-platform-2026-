#!/usr/bin/env bash
# Thư viện dùng chung cho scripts/machines/machine-*.sh (không chạy trực tiếp).

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="${IOES_LOG_DIR:-$REPO_ROOT/.local-logs}"
ENV_FILE="$REPO_ROOT/.env"
NODE_ENV_FILE="${IOES_NODE_ENV:-$REPO_ROOT/.env.node}"
NODE_ENV_TEMPLATE="$REPO_ROOT/deploy/multi-node/env.node.ai-first.example"
mkdir -p "$LOG_DIR"
# PID o thu muc rieng: .local-logs/*.pid cu co the thuoc root va khong ghi de duoc.
PID_DIR="$LOG_DIR/machines"; mkdir -p "$PID_DIR"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; BLUE='\033[0;34m'; NC='\033[0m'
step() { printf "\n${BLUE}==>${NC} %s\n" "$1"; }
ok()   { printf "  ${GREEN}✓${NC} %s\n" "$1"; }
warn() { printf "  ${YELLOW}!${NC} %s\n" "$1"; }
err()  { printf "  ${RED}✗${NC} %s\n" "$1"; }
die()  { err "$1"; exit 1; }

# Cờ chung: --ai-ip --data-ip --core-ip --self-ip --skip-build --stop --status
AI_IP=""; DATA_IP=""; CORE_IP=""; SELF_IP_FLAG=""; SKIP_BUILD=0; ACTION="start"
parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --ai-ip)     AI_IP="${2:?thieu gia tri}"; shift 2 ;;
      --data-ip)   DATA_IP="${2:?thieu gia tri}"; shift 2 ;;
      --core-ip)   CORE_IP="${2:?thieu gia tri}"; shift 2 ;;
      --self-ip)   SELF_IP_FLAG="${2:?thieu gia tri}"; shift 2 ;;
      --skip-build) SKIP_BUILD=1; shift ;;
      --stop)      ACTION="stop"; shift ;;
      --status)    ACTION="status"; shift ;;
      -h|--help)   sed -n '2,20p' "$0"; exit 0 ;;
      *) die "Tham so khong hop le: $1 (dung --help)" ;;
    esac
  done
}

need_cmd() { command -v "$1" >/dev/null 2>&1 || die "Thieu lenh '$1'. $2"; }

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

# .env: ban dev cua repo dung chung mat khau mac dinh nen KHONG can gui .env cho nhau.
ensure_env() {
  if [ ! -f "$ENV_FILE" ]; then
    cp "$REPO_ROOT/.env.example" "$ENV_FILE" && ok "Da tao .env tu .env.example"
  fi
  load_env_file "$ENV_FILE"
}

# set_kv <file> <KEY> <value>: dat KEY=value (thay dong cu hoac them moi).
set_kv() {
  local f="$1" k="$2" v="$3"
  if grep -q "^$k=" "$f" 2>/dev/null; then sed -i "s|^$k=.*|$k=$v|" "$f"; else echo "$k=$v" >> "$f"; fi
}

tailscale_ip() { command -v tailscale >/dev/null 2>&1 && tailscale ip -4 2>/dev/null | head -1; }

# Tao/cap nhat .env.node tu 3 dia chi, tu dat SELF_IP bang IP Tailscale cua may nay.
ensure_node_env() {
  if [ ! -f "$NODE_ENV_FILE" ]; then
    [ -n "$AI_IP" ] && [ -n "$DATA_IP" ] && [ -n "$CORE_IP" ] || die \
"Lan dau chay can 3 dia chi Tailscale cua 3 may. Chay lai voi:
    --ai-ip <IP may AI> --data-ip <IP may du lieu> --core-ip <IP may nen tang>
  (lay IP bang: tailscale ip -4 tren tung may)"
    cp "$NODE_ENV_TEMPLATE" "$NODE_ENV_FILE" && ok "Da tao $(basename "$NODE_ENV_FILE")"
  fi
  [ -n "$AI_IP" ]   && set_kv "$NODE_ENV_FILE" AI "$AI_IP"
  [ -n "$DATA_IP" ] && set_kv "$NODE_ENV_FILE" DATA "$DATA_IP"
  [ -n "$CORE_IP" ] && set_kv "$NODE_ENV_FILE" CORE "$CORE_IP"
  local me="${SELF_IP_FLAG:-$(tailscale_ip)}"
  if [ -n "$me" ]; then set_kv "$NODE_ENV_FILE" SELF_IP "$me"; ok "SELF_IP = $me"
  elif ! grep -q '^SELF_IP=' "$NODE_ENV_FILE"; then die "Khong biet IP may nay: cai Tailscale (sudo tailscale up) hoac them --self-ip <IP>"
  fi
  set -a; . "$NODE_ENV_FILE"; set +a
}

wait_tcp() {  # wait_tcp host port ten [so lan thu, moi lan 3s]
  local host="$1" port="$2" name="$3" tries="${4:-100}" n=0
  until (echo > "/dev/tcp/$host/$port") >/dev/null 2>&1; do
    n=$((n + 1)); [ "$n" -gt "$tries" ] && { err "$name: het gio cho $host:$port"; return 1; }
    sleep 3
  done
  ok "$name san sang ($host:$port)"
}

# is_running <ten> <mau-lenh>: PID con song VA dong lenh khop mau (tranh PID bi tai su dung).
is_running() {
  local f="$PID_DIR/$1.pid" pid
  [ -f "$f" ] || return 1
  pid="$(cat "$f" 2>/dev/null)"; [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 1
  [ -z "${2:-}" ] || ps -p "$pid" -o args= 2>/dev/null | grep -q -- "$2"
}
stop_pid() {
  local f="$PID_DIR/$1.pid"
  if is_running "$1" "${2:-}"; then kill "$(cat "$f")" 2>/dev/null && ok "da dung $1"; else warn "$1: khong chay"; fi
  rm -f "$f"
}
