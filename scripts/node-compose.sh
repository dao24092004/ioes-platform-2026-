#!/usr/bin/env bash
# ============================================
# IOES - chạy docker compose RIÊNG cho từng máy (chế độ đa máy)
#
#   bash scripts/node-compose.sh <m1..m9 | a | b | c> <lệnh docker compose...>
#     m1..m9 : chế độ 9 máy (mỗi máy 2 thành phần)
#     a b c  : chế độ 3 máy (A=hạ tầng, B=nền tảng+gateway+web, C=ứng dụng+AI)
#     p      : máy LÕI của bản AI-first (M1..M5); dữ liệu dùng "a"
#
# Ví dụ:
#   bash scripts/node-compose.sh m7 up -d
#   bash scripts/node-compose.sh m4 logs -f
#   bash scripts/node-compose.sh m1 down
#   bash scripts/node-compose.sh m2 config        # xem file đã nội suy biến
#
# Launcher nạp .env rồi .env.node (có expand ${...}) vào môi trường để compose
# nội suy, và đặt HOST_UID/HOST_GID để container ghi file bằng quyền của bạn
# (tránh sinh file root trong repo).
# ============================================
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_DIR="$REPO_ROOT/deploy/multi-node/compose"

M="${1:-}"; shift || true
case "$M" in m[1-9]|a|b|c|p) ;; *) sed -n '2,16p' "$0"; exit 1 ;; esac
[ "$#" -ge 1 ] || { echo "LOI: thieu lenh docker compose (vd: up -d)" >&2; exit 1; }
# a|b|c = che do 3 may (gop M7-M9 / M1-M3 / M4-M6); m1..m9 = che do 9 may.
case "$M" in
  a|b|c|p) FILE="$(ls "$COMPOSE_DIR"/3-machines/"$M"-*.yml 2>/dev/null | head -1)" ;;
  *)     FILE="$(ls "$COMPOSE_DIR"/"$M"-*.yml 2>/dev/null | head -1)" ;;
esac
[ -n "$FILE" ] || { echo "LOI: khong tim thay file compose cho $M" >&2; exit 1; }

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
set -a; . "$NODE_ENV_FILE"; set +a
: "${SELF_IP:?Dat SELF_IP trong .env.node}"

export HOST_UID="$(id -u)" HOST_GID="$(id -g)"
exec docker compose -f "$FILE" "$@"
