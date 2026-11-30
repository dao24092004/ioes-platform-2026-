#!/usr/bin/env bash
# ============================================
# IOES - kiểm tra kết nối mạng từ MÁY NÀY tới các máy còn lại (chế độ đa máy)
#
#   bash scripts/check-connectivity.sh            # kiểm tra Tailscale + ping các máy
#   bash scripts/check-connectivity.sh --ports    # kiểm tra thêm các cổng dịch vụ
#
# Đọc địa chỉ từ .env.node (M1..M9 trong chế độ 9 máy, hoặc A/B/C trong chế độ 3 máy).
# Chạy --ports SAU khi các máy kia đã bật dịch vụ; cổng đóng = dịch vụ chưa chạy hoặc bị chặn.
# ============================================
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_ENV_FILE="${IOES_NODE_ENV:-$REPO_ROOT/.env.node}"
[ -f "$NODE_ENV_FILE" ] || { echo "LOI: thieu $NODE_ENV_FILE" >&2; exit 1; }
set -a; . "$NODE_ENV_FILE"; set +a
: "${SELF_IP:?Dat SELF_IP trong .env.node}"
CHECK_PORTS=0; [ "${1:-}" = "--ports" ] && CHECK_PORTS=1

ok()  { printf "  \033[0;32m✓\033[0m %s\n" "$1"; }
bad() { printf "  \033[0;31m✗\033[0m %s\n" "$1"; FAIL=1; }
FAIL=0

echo "== Tailscale trên máy này =="
if command -v tailscale >/dev/null 2>&1; then
  if tailscale status >/dev/null 2>&1; then
    ok "tailscale đang chạy, IP: $(tailscale ip -4 2>/dev/null | head -1)"
    mine="$(tailscale ip -4 2>/dev/null | head -1)"
    [ "$mine" = "$SELF_IP" ] || bad "SELF_IP ($SELF_IP) khác IP Tailscale thật ($mine): sửa .env.node"
  else
    bad "tailscale chưa đăng nhập hoặc chưa chạy (sudo tailscale up)"
  fi
else
  bad "chưa cài tailscale"
fi

# Danh sách "tên|IP|cổng cách nhau bằng dấu phẩy" theo chế độ đang dùng.
if [ -n "${A:-}" ] && [ -n "${B:-}" ] && [ -n "${C:-}" ]; then
  TARGETS=(
    "A (hạ tầng)|$A|5433,6379,27017,29092,18080,9002"
    "B (nền tảng)|$B|9999,8888,8080,9000,9009,3000"
    "C (ứng dụng)|$C|9001,9004,9005,9200,9100"
  )
else
  TARGETS=(
    "M1 discovery+config|${M1:-}|9999,8888"
    "M2 gateway+auth|${M2:-}|8080,9000"
    "M3 web+notification|${M3:-}|3000,9009"
    "M4 content+analytics|${M4:-}|9001,9004"
    "M5 exam+blockchain|${M5:-}|9005,9200"
    "M6 ai|${M6:-}|9100"
    "M7 postgres+redis|${M7:-}|5433,6379"
    "M8 mongodb+kafka|${M8:-}|27017,29092"
    "M9 dgraph+minio|${M9:-}|18080,9002"
  )
fi

echo "== Kết nối tới các máy khác (SELF_IP=$SELF_IP) =="
for t in "${TARGETS[@]}"; do
  IFS='|' read -r name ip ports <<<"$t"
  [ -n "$ip" ] || { bad "$name: chưa có IP trong .env.node"; continue; }
  [ "$ip" = "$SELF_IP" ] && { echo "  - $name ($ip): máy này, bỏ qua"; continue; }
  if command -v tailscale >/dev/null 2>&1 && tailscale ping --c 2 --timeout 3s "$ip" >/dev/null 2>&1; then
    path="$(tailscale status 2>/dev/null | awk -v ip="$ip" '$1==ip {print}' | grep -oE 'direct|relay "[a-z]+"|peer-relay' | head -1)"
    ok "$name ($ip) ping được ${path:+[$path]}"
  elif ping -c 1 -W 3 "$ip" >/dev/null 2>&1; then
    ok "$name ($ip) ping được"
  else
    bad "$name ($ip) KHÔNG ping được: máy kia chưa vào cùng tailnet, đã tắt, hoặc bị ACL/firewall chặn"
    continue
  fi
  if [ "$CHECK_PORTS" = 1 ]; then
    IFS=',' read -ra pl <<<"$ports"
    for p in "${pl[@]}"; do
      if (timeout 3 bash -c "echo > /dev/tcp/$ip/$p") 2>/dev/null; then ok "    cổng $p mở"; else bad "    cổng $p đóng (dịch vụ chưa chạy hoặc bị chặn)"; fi
    done
  fi
done

echo
[ "$FAIL" = 0 ] && echo "Kết nối ổn." || { echo "Có lỗi, xem deploy/multi-node/KET-NOI-MANG.md mục 'Xử lý sự cố'."; exit 1; }
