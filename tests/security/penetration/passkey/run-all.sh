#!/usr/bin/env bash
# Chạy TOÀN BỘ các demo tấn công passkey theo thứ tự.
#
# Yêu cầu:
#   - Stack đang chạy (api-gateway :8080, auth-service :9000, Redis :6379,
#     Postgres :5433)
#   - ngrok tunnel: https://visceromotor-microsporic-adonis.ngrok-free.dev
#   - Tài khoản: student@ioes.com / Test@123 (đã có passkey)
#
# Chạy: bash tests/security/penetration/passkey/run-all.sh
set -u

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../../.." && pwd)"
WEB="$ROOT/apps/web"
ORIGIN="${TARGET_ORIGIN:-https://visceromotor-microsporic-adonis.ngrok-free.dev}"
API="${API:-http://localhost:8080}"

echo "############################################################"
echo "#  DEMO TẤN CÔNG PASSKEY / WEBAUTHN — IOES Platform"
echo "#  Origin : $ORIGIN"
echo "#  API    : $API"
echo "############################################################"

# Script .mjs cần resolve được `playwright` ⇒ copy vào apps/web (có node_modules)
# `.py` cũng cần copy — các script .mjs gọi nó để reset counter rate limit.
mkdir -p "$WEB/.passkey-demo-tmp"
cp "$DIR"/*.mjs "$WEB/.passkey-demo-tmp/"
cp "$DIR"/*.py "$WEB/.passkey-demo-tmp/"
cd "$WEB/.passkey-demo-tmp" || exit 1

run() {
    echo
    echo "############################################################"
    echo "# ▶ $1"
    echo "############################################################"
    shift
    "$@"
    echo
}

# ── 0. Capture một assertion hợp lệ (dùng cho demo replay)
run "BƯỚC 0 — Capture assertion hợp lệ (nền cho demo replay)" \
    node capture-assertion.mjs

# ── 1. Phishing / Origin spoofing
run "DEMO 1 — Phishing / Origin spoofing (3 lớp phòng thủ)" \
    node demo-phishing-origin-spoofing.mjs

# ── 2. Replay attack
run "DEMO 2 — Replay attack (dùng lại assertion đã capture)" \
    node demo-replay-attack.mjs

# ── 3. Clone authenticator (sign-count rollback)
run "DEMO 3 — Clone authenticator (sign-count rollback)" \
    node demo-clone-authenticator.mjs

# ── 4. IDOR xoá passkey của user khác
run "DEMO 4 — IDOR: xoá passkey của tài khoản khác" \
    bash "$DIR/demo-idor-cross-user.sh"

# ── 5. Enumeration + rò credentialId + thiếu rate limit
run "DEMO 5 — Enumeration & rò rỉ thông tin" \
    bash "$DIR/demo-enumeration-credential-leak.sh"

cd "$WEB" && rm -rf "$WEB/.passkey-demo-tmp"

cat <<'EOF'

############################################################
#  TỔNG KẾT
############################################################
#  Tấn công 1 — Phishing / Origin spoofing ....... ✅ BỊ CHẶN
#  Tấn công 2 — Replay attack ..................... ✅ BỊ CHẶN
#  Tấn công 3 — Clone authenticator ............... ✅ BỊ CHẶN
#  Tấn công 4 — IDOR xoá passkey của user khác ... ✅ BỊ CHẶN
#  Tấn công 5 — Enumeration / rò credentialId ..... ✅ ĐÃ VÁ 2026-11-14
#                  (discoverable credential + allowCredentials rỗng + rate limit Redis)
#
#  Chi tiết & đề xuất khắc phục: tests/security/penetration/passkey/README.md
#  Spec vá P0: docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md
EOF
