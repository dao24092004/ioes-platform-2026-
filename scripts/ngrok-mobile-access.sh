#!/usr/bin/env bash
#
# Bật truy cập web app từ điện thoại qua ngrok.
#
# Vì sao cần script này:
#   - WebAuthn/passkey chỉ chạy trong secure context (HTTPS hợp lệ hoặc
#     http://localhost) và RP ID phải là domain — KHÔNG phải IP. Nên mở app
#     bằng http://192.168.x.x:3000 sẽ không dùng được passkey (Chrome từ chối
#     IP làm RP ID). ngrok cấp sẵn HTTPS + một domain thật.
#   - Toàn bộ request (SPA, REST, WebSocket) đi qua MỘT domain ⇒ cùng origin
#     ⇒ không còn lỗi CORS ("Network Error").
#
# Luồng:
#   1. Bật tunnel ngrok trỏ về vite dev server (:3000).
#   2. Đọc domain được cấp.
#   3. Ghi domain vào .env (CORS + WEBAUTHN) và apps/web/.env (VITE_API_BASE_URL).
#   4. Restart auth-service (để đọc lại WEBAUTHN_RP_ID / WEBAUTHN_ORIGINS) và
#      vite dev server (để đọc lại VITE_API_BASE_URL).
#
# Yêu cầu: ngrok đã cài và đã có authtoken (~/.config/ngrok/ngrok.yml).
#
# Usage:
#   scripts/ngrok-mobile-access.sh start      # bật tunnel + cập nhật env + restart
#   scripts/ngrok-mobile-access.sh stop       # dừng tunnel
#   scripts/ngrok-mobile-access.sh status     # in domain hiện tại
#   scripts/ngrok-mobile-access.sh available  # exit 0 nếu có thể bật tunnel
#                                               # (exit 1 nếu thiếu ngrok/authtoken)
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_ROOT/.env"
WEB_ENV_FILE="$REPO_ROOT/apps/web/.env"
LOG_DIR="${IOES_LOG_DIR:-$REPO_ROOT/.local-logs}"
NGROK_LOG="$LOG_DIR/ngrok.log"
NGROK_PID_FILE="$LOG_DIR/ngrok.pid"

# Port của vite dev server — tunnel trỏ vào đây.
WEB_PORT="${WEB_PORT:-3000}"
GATEWAY_PORT="${GATEWAY_PORT:-8080}"

# Thư mục chứa cấu hình ngrok (chứa authtoken).
#
# Script có thể chạy bằng user khác (ví dụ root trong container) trong khi
# config thật nằm ở home của user đã đăng nhập. `NGROK_CONFIG_DIR` cho phép
# chỉ định; nếu không, dò tìm trong các home thường gặp.
resolve_ngrok_config_dir() {
  local candidates=(
    "${NGROK_CONFIG_DIR:-}"
    "$HOME/.config/ngrok"
    "/home/minhdao/.config/ngrok"
    "/root/.config/ngrok"
  )
  for dir in "${candidates[@]}"; do
    [ -n "$dir" ] || continue
    if [ -f "$dir/ngrok.yml" ]; then
      printf '%s' "$dir"
      return 0
    fi
  done
  return 1
}

# Domain reserved trong `ngrok.yml` (nếu có) — dùng thay vì URL random.
reserved_domain() {
  local cfg_dir="$1"
  [ -f "$cfg_dir/ngrok.yml" ] || return 1
  awk '/^[[:space:]]*domain:[[:space:]]*/ { print $2; exit }' "$cfg_dir/ngrok.yml" 2>/dev/null | tr -d '"'"'"'\r'
}

mkdir -p "$LOG_DIR"

log()  { printf '[ngrok-mobile] %s\n' "$*"; }
fail() { printf '[ngrok-mobile] ERROR: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------------------
# env helpers
# ---------------------------------------------------------------------------

# set_env <file> <key> <value> — thay hoặc thêm dòng KEY=VALUE trong file.
# Giữ nguyên file nếu giá trị không đổi (tránh restart không cần thiết).
set_env() {
  local file="$1" key="$2" value="$3"
  local current=""
  if [ -f "$file" ]; then
    current="$(grep -E "^${key}=" "$file" | head -1 | cut -d= -f2- || true)"
  fi
  if [ "$current" = "$value" ]; then
    log "$key đã đúng (giữ nguyên)"
    return 0
  fi
  touch "$file"
  if grep -qE "^${key}=" "$file"; then
    # Dùng awk thay vì sed -i để chạy được trên macOS (BSD sed) lẫn GNU sed.
    awk -v k="$key" -v v="$value" '
      BEGIN { FS = OFS = "=" }
      $1 == k { print k "=" v; done = 1; next }
      { print }
      END { if (!done) print k "=" v }
    ' "$file" > "$file.tmp" && mv "$file.tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
  log "đã cập nhật $key=$value trong $(basename "$file")"
}

# ---------------------------------------------------------------------------
# ngrok
# ---------------------------------------------------------------------------

require_ngrok() {
  command -v ngrok >/dev/null 2>&1 || fail "chưa cài ngrok (https://ngrok.com/download)"
  local cfg_dir
  if ! cfg_dir="$(resolve_ngrok_config_dir)"; then
    fail "không tìm thấy ngrok.yml — lấy authtoken tại dashboard.ngrok.com rồi đặt vào ~/.config/ngrok/ngrok.yml"
  fi
  grep -q "authtoken:" "$cfg_dir/ngrok.yml" || fail "$cfg_dir/ngrok.yml chưa có authtoken"
  NGROK_CONFIG_DIR_RESOLVED="$cfg_dir"
  log "dùng cấu hình ngrok tại $cfg_dir"
}

# Đọc public URL của tunnel từ API nội bộ của ngrok agent.
current_url() {
  curl -s -m 5 http://127.0.0.1:4040/api/tunnels 2>/dev/null \
    | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4 || true
}

start_tunnel() {
  if [ -f "$NGROK_PID_FILE" ] && kill -0 "$(cat "$NGROK_PID_FILE")" 2>/dev/null; then
    log "tunnel đang chạy (pid $(cat "$NGROK_PID_FILE"))"
    return 0
  fi

  # Nếu `ngrok.yml` đã khai báo tunnel `dev` với domain reserved thì dùng
  # domain đó — URL ngẫu nhiên sẽ đổi mỗi lần chạy, còn domain reserved thì
  # cố định nên passkey đã đăng ký vẫn dùng lại được (RP ID không đổi).
  local domain=""
  domain="$(reserved_domain "${NGROK_CONFIG_DIR_RESOLVED:-}" || true)"

  log "khởi động ngrok tunnel :$WEB_PORT → $WEB_PORT"
  # Truyền config bằng cờ `--config <file>` — đây là cách chắc chắn ngrok đọc
  # đúng file cấu hình.
  #
  # KHÔNG dùng `HOME` (ngrok tìm ở `$HOME/.config/ngrok/ngrok.yml` ⇒ trỏ
  # `/home/minhdao/.config` sẽ thành `/home/minhdao/.config/.config/ngrok/...`)
  # và cũng KHÔNG dùng `NGROK_CONFIG` (biến này bị ngrok bỏ qua trong bản
  # CLI hiện tại — log in ra `no configuration paths supplied`).
  local cfg_arg=()
  if [ -n "${NGROK_CONFIG_DIR_RESOLVED:-}" ] && [ -f "$NGROK_CONFIG_DIR_RESOLVED/ngrok.yml" ]; then
    cfg_arg=(--config "$NGROK_CONFIG_DIR_RESOLVED/ngrok.yml")
  fi

  if [ -n "$domain" ]; then
    log "dùng domain reserved: $domain"
    nohup ngrok http "$WEB_PORT" "${cfg_arg[@]}" --domain="$domain" --log=stdout --log-format=logfmt \
      > "$NGROK_LOG" 2>&1 &
  else
    nohup ngrok http "$WEB_PORT" "${cfg_arg[@]}" --log=stdout --log-format=logfmt > "$NGROK_LOG" 2>&1 &
  fi
  echo $! > "$NGROK_PID_FILE"

  # Chờ agent lên và có public URL.
  local url=""
  for _ in $(seq 1 30); do
    sleep 1
    url="$(current_url)"
    [ -n "$url" ] && break
  done
  [ -n "$url" ] || fail "ngrok không lên trong 30s — xem $NGROK_LOG"
  log "public URL: $url"
}

stop_tunnel() {
  if [ -f "$NGROK_PID_FILE" ]; then
    local pid; pid="$(cat "$NGROK_PID_FILE")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      log "đã dừng ngrok (pid $pid)"
    fi
    rm -f "$NGROK_PID_FILE"
  else
    log "không có tunnel nào đang chạy"
  fi
}

# ---------------------------------------------------------------------------
# restart các service cần đọc lại env
# ---------------------------------------------------------------------------

restart_api_gateway() {
  local pid_file="$LOG_DIR/api-gateway.pid"
  local jar="$REPO_ROOT/services/api-gateway/target/api-gateway-1.0.0.jar"

  if [ ! -f "$jar" ]; then
    log "bỏ qua restart api-gateway (chưa có $jar)"
    return 0
  fi

  if [ -f "$pid_file" ]; then
    local old_pid; old_pid="$(cat "$pid_file")"
    if kill -0 "$old_pid" 2>/dev/null; then
      log "dừng api-gateway cũ (pid $old_pid)"
      kill "$old_pid" 2>/dev/null || true
      for _ in $(seq 1 30); do
        sleep 1
        kill -0 "$old_pid" 2>/dev/null || break
      done
    fi
  fi

  log "khởi động lại api-gateway để nạp CORS_ALLOWED_ORIGINS mới"
  (
    cd "$REPO_ROOT"
    set -a
    # shellcheck disable=SC1090
    [ -f "$ENV_FILE" ] && . "$ENV_FILE"
    set +a
    SERVER_PORT="${GATEWAY_PORT:-8080}" nohup java -jar "$jar" > "$LOG_DIR/api-gateway.log" 2>&1 &
    echo $! > "$pid_file"
  )

  for _ in $(seq 1 60); do
    sleep 2
    if curl -s -o /dev/null -m 2 "http://127.0.0.1:${GATEWAY_PORT:-8080}/actuator/health" 2>/dev/null; then
      log "api-gateway đã lên :${GATEWAY_PORT:-8080}"
      return 0
    fi
  done
  log "cảnh báo: api-gateway chưa lên :${GATEWAY_PORT:-8080} — xem $LOG_DIR/api-gateway.log"
}

restart_auth_service() {
  local pid_file="$LOG_DIR/auth-service.pid"
  local jar="$REPO_ROOT/services/auth-service/target/auth-service-1.0.0.jar"

  if [ ! -f "$jar" ]; then
    log "bỏ qua restart auth-service (chưa có $jar)"
    return 0
  fi

  # Dừng instance cũ (nếu còn sống) để port :9000 trống.
  if [ -f "$pid_file" ]; then
    local old_pid; old_pid="$(cat "$pid_file")"
    if kill -0 "$old_pid" 2>/dev/null; then
      log "dừng auth-service cũ (pid $old_pid)"
      kill "$old_pid" 2>/dev/null || true
      # Chờ process thoát, tránh EADDRINUSE.
      for _ in $(seq 1 30); do
        sleep 1
        kill -0 "$old_pid" 2>/dev/null || break
      done
    fi
  fi

  log "khởi động lại auth-service để nạp WEBAUTHN_RP_ID/WEBAUTHN_ORIGINS mới"
  (
    cd "$REPO_ROOT"
    # Nạp .env giống scripts/run-local-stack.sh để service thấy biến mới.
    set -a
    # shellcheck disable=SC1090
    [ -f "$ENV_FILE" ] && . "$ENV_FILE"
    set +a
    SERVER_PORT=9000 nohup java -jar "$jar" > "$LOG_DIR/auth-service.log" 2>&1 &
    echo $! > "$pid_file"
  )

  for _ in $(seq 1 60); do
    sleep 2
    if curl -s -o /dev/null -m 2 http://127.0.0.1:9000/actuator/health 2>/dev/null; then
      log "auth-service đã lên :9000"
      return 0
    fi
  done
  log "cảnh báo: auth-service chưa lên :9000 — xem $LOG_DIR/auth-service.log"
}

restart_exam_suite() {
  local pid_file="$LOG_DIR/exam-suite.pid"
  local dist="$REPO_ROOT/services/exam-suite/dist/services/exam-suite/src/main.js"

  if [ ! -f "$dist" ]; then
    log "bỏ qua restart exam-suite (chưa có $dist)"
    return 0
  fi

  if [ -f "$pid_file" ]; then
    local old_pid; old_pid="$(cat "$pid_file")"
    if kill -0 "$old_pid" 2>/dev/null; then
      log "dừng exam-suite cũ (pid $old_pid)"
      kill "$old_pid" 2>/dev/null || true
      for _ in $(seq 1 20); do
        sleep 1
        kill -0 "$old_pid" 2>/dev/null || break
      done
    fi
  fi

  log "khởi động lại exam-suite để nạp WS_CORS_ORIGINS mới"
  (
    cd "$REPO_ROOT"
    set -a
    # shellcheck disable=SC1090
    [ -f "$ENV_FILE" ] && . "$ENV_FILE"
    set +a
    nohup node "$dist" > "$LOG_DIR/exam-suite.log" 2>&1 &
    echo $! > "$pid_file"
  )

  for _ in $(seq 1 30); do
    sleep 2
    if curl -s -o /dev/null -m 2 http://127.0.0.1:9005/health 2>/dev/null; then
      log "exam-suite đã lên :9005"
      return 0
    fi
  done
  log "cảnh báo: exam-suite chưa lên :9005 — xem $LOG_DIR/exam-suite.log"
}

restart_web() {
  local pid_file="$LOG_DIR/web.pid"

  # Dừng mọi vite dev server đang chạy (kể cả bản không có pid file) để port
  # :3000 trống và cấu hình proxy mới được nạp.
  for port in 3000 3002; do
    local pids
    # `grep` trả exit 1 khi không khớp — dưới `set -e` + `pipefail` sẽ giết
    # script ngay, nên phải ép `|| true`.
    pids="$(ss -ltnp 2>/dev/null | awk -v p=":$port" '$4 ~ p"$" {print $NF}' \
      | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u || true)"
    for pid in $pids; do
      log "dừng vite dev server cũ (pid $pid, port $port)"
      kill "$pid" 2>/dev/null || true
    done
  done
  sleep 2

  log "khởi động lại vite dev server để nạp VITE_API_BASE_URL mới"
  (
    cd "$REPO_ROOT/apps/web"
    nohup pnpm dev > "$LOG_DIR/web.log" 2>&1 &
    echo $! > "$pid_file"
  )

  for _ in $(seq 1 30); do
    sleep 1
    if curl -s -o /dev/null -m 2 http://127.0.0.1:3000/ 2>/dev/null; then
      log "vite dev server đã lên :3000"
      return 0
    fi
  done
  log "cảnh báo: vite chưa lên :3000 — xem $LOG_DIR/web.log"
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

case "${1:-start}" in
  start)
    require_ngrok
    start_tunnel

    URL="$(current_url)"
    [ -n "$URL" ] || fail "không đọc được public URL"

    DOMAIN="${URL#https://}"
    DOMAIN="${DOMAIN%%/*}"

    # 1) CORS của gateway — thêm origin ngrok vào danh sách đang có.
    #    Vẫn cần bước này: proxy của vite đẩy request tới gateway với `Host`
    #    của domain ngrok, và gateway trả header CORS dựa trên `Origin` gửi lên.
    if [ -f "$ENV_FILE" ]; then
      CURRENT_ORIGINS="$(grep -E "^CORS_ALLOWED_ORIGINS=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
    else
      CURRENT_ORIGINS=""
    fi
    NEW_ORIGINS="$CURRENT_ORIGINS"
    case ",$NEW_ORIGINS," in
      *",$URL,"*) ;;
      *) NEW_ORIGINS="${NEW_ORIGINS:+$NEW_ORIGINS,}$URL" ;;
    esac
    set_env "$ENV_FILE" "CORS_ALLOWED_ORIGINS" "$NEW_ORIGINS"

    # 2) WebAuthn — RP ID phải là eTLD+1 của origin. `ngrok-free.app` nằm
    #    trong Public Suffix List nên `xxx.ngrok-free.app` mới là eTLD+1 hợp lệ.
    #    Origins là origin của TRANG WEB (không phải của API).
    set_env "$ENV_FILE" "WEBAUTHN_RP_ID" "$DOMAIN"
    set_env "$ENV_FILE" "WEBAUTHN_ORIGINS" "$URL"

    # 3) CORS của WebSocket (socket.io trên exam-suite). Exam-suite đọc
    #    `WS_CORS_ORIGINS`; `EXAM_WS_CORS_ORIGINS` mới là biến đang có trong .env
    #    nên cần ghi cả hai để chắc chắn.
    set_env "$ENV_FILE" "WS_CORS_ORIGINS" "$URL"
    set_env "$ENV_FILE" "EXAM_WS_CORS_ORIGINS" "$URL"

    # 4) Web app dùng đường dẫn tương đối ⇒ request cùng origin với trang ⇒
    #    không cần CORS, và không phụ thuộc domain ngrok có đổi hay không.
    set_env "$WEB_ENV_FILE" "VITE_API_BASE_URL" ""

    restart_api_gateway
    restart_auth_service
    restart_exam_suite
    restart_web

    log ""
    log "Sẵn sàng. Mở trên điện thoại (cùng Wi-Fi):  $URL"
    log "Lần đầu ngrok free sẽ hiện trang 'Visit to continue' — bấm một lần."
    log "Passkey đã đăng ký trên localhost KHÔNG dùng lại được ở domain này (RP ID khác)."
    ;;
  stop)
    stop_tunnel
    ;;
  status)
    URL="$(current_url)"
    if [ -n "$URL" ]; then
      log "đang chạy: $URL"
    else
      log "không có tunnel nào"
    fi
    ;;
  available)
    # Chỉ kiểm tra khả năng bật tunnel — không đụng gì tới hệ thống.
    # Dùng bởi `run-all.sh` để auto-detect có nên deploy ngrok hay không.
    command -v ngrok >/dev/null 2>&1 || exit 1
    cfg_dir="$(resolve_ngrok_config_dir)" || exit 1
    grep -q "authtoken:" "$cfg_dir/ngrok.yml" || exit 1
    exit 0
    ;;
  *)
    fail "lệnh không hợp lệ: '$1' (dùng start | stop | status)"
    ;;
esac
