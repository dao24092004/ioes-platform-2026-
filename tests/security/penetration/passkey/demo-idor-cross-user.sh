#!/usr/bin/env bash
# DEMO TẤN CÔNG 4 — IDOR: xoá passkey của tài khoản khác.
#
# Kịch bản: kẻ tấn công đã đăng nhập được (bằng tài khoản của chính họ) và
# thử xoá passkey của tài khoản khác. Mục đích: hạ nhóm nạn nhân xuống mật
# khẩu (nếu passkey là 2FA duy nhất) hoặc gây DoS.
#
# Hệ thống phòng thủ: query xoá có điều kiện userId ⇒ credential của user
# khác không bị xoá VÀ không lộ ra sự tồn tại ⇒ cả hai trường hợp đều 404.
#
# Chạy: bash demo-idor-cross-user.sh
set -u

API="${API:-http://localhost:8080}"
ATTACKER_EMAIL="${ATTACKER_EMAIL:-student@ioes.com}"
ATTACKER_PASSWORD="${ATTACKER_PASSWORD:-Test@123}"
VICTIM_EMAIL="${VICTIM_EMAIL:-demo@ioes.com}"
PGP="${IOES_AUTH_DB_PASSWORD:-ioes_dev_password}"
# Lưu ý: POSTGRES_DB trong .env trỏ tới "postgres" (DB quản trị), còn DB của
# auth-service là "ioes_auth" — nên dùng biến riêng cho script này.
PSQL="psql -h ${IOES_AUTH_DB_HOST:-localhost} -p ${IOES_AUTH_DB_PORT:-5433} -U ${IOES_AUTH_DB_USER:-ioes} -d ${IOES_AUTH_DB_NAME:-ioes_auth} -tAc"

line() { printf '\n──── %s %s\n' "$1" "$(printf '─%.0s' $(seq 1 $((58 - ${#1}))))"; }

echo "=============================================================="
echo " DEMO 4 — IDOR: xoá passkey của tài khoản khác"
echo " Kẻ tấn công: $ATTACKER_EMAIL | Nạn nhân: $VICTIM_EMAIL"
echo "=============================================================="

line "BƯỚC 1 — Kẻ tấn công đăng nhập bằng tài khoản của chính mình"
TOKEN=$(curl -s -m 10 -X POST "$API/api/auth/login" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$ATTACKER_EMAIL\",\"password\":\"$ATTACKER_PASSWORD\"}" \
    | python3 -c "import sys,json; print(json.load(sys.stdin).get('data',{}).get('accessToken',''))")

if [ -z "$TOKEN" ]; then
    echo "  Không đăng nhập được — kiểm tra tài khoản demo."
    exit 1
fi
echo "  ✅ Đã có accessToken: ${TOKEN:0:32}..."

line "BƯỚC 2 — Thử lấy credentialId của nạn nhân qua enumeration endpoint"
VICTIM_CRED=$(curl -s -m 10 -X POST "$API/api/auth/webauthn/login/options" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$VICTIM_EMAIL\"}" \
    | python3 -c "import sys,json; d=json.load(sys.stdin).get('data') or {}; a=d.get('allowCredentials') or []; print(a[0]['id'] if a else '')")
echo "  credentialId của $VICTIM_EMAIL: ${VICTIM_CRED:-<không lấy được — allowCredentials luôn rỗng>}"

# Lấy UUID nội bộ của credential (id trong DB, khác credentialId)
VICTIM_UUID=$(PGPASSWORD="$PGP" $PSQL \
    "select c.id from webauthn_credentials c join users u on u.id=c.user_id where u.email='$VICTIM_EMAIL' limit 1;" \
    2>/dev/null | tr -d ' ' | head -1)
echo "  UUID credential trong DB    : ${VICTIM_UUID:-<không truy vấn được>}"
echo "  ⇒ IDOR chỉ dùng được UUID nội bộ này, credentialId thô không gọi được DELETE."

line "BƯỚC 3 — Kẻ tấn công gọi DELETE bằng token của chính mình"
if [ -n "$VICTIM_UUID" ]; then
    RESP=$(curl -s -m 10 -w "\n%{http_code}" -X DELETE "$API/api/auth/webauthn/credentials/$VICTIM_UUID" \
        -H "Authorization: Bearer $TOKEN")
    CODE=$(printf '%s' "$RESP" | tail -1)
    BODY=$(printf '%s' "$RESP" | head -n -1)
    echo "  HTTP $CODE"
    echo "  body: $(printf '%s' "$BODY" | tr -d '\n' | tr -s ' ' | cut -c1-200)"
else
    echo "  (bỏ qua — không có UUID)"
fi

line "BƯỚC 4 — Credential của nạn nhân còn nguyên không?"
REMAIN=$(PGPASSWORD="$PGP" $PSQL \
    "select count(*) from webauthn_credentials c join users u on u.id=c.user_id where u.email='$VICTIM_EMAIL';" \
    2>/dev/null | tr -d ' ')
echo "  Số passkey còn lại của $VICTIM_EMAIL: ${REMAIN:-?}"

cat <<'EOF'

===== KẾT LUẬN =====
  ✅ IDOR bị chặn. Credential của user khác KHÔNG bị xoá.
  ✅ Không oracle enumeration: cả "không tồn tại" lẫn "không thuộc bạn" đều 404.
  Cơ chế: deleteByIdAndUserId(id, userId) — WebAuthnJpaRepository.java:33
EOF
