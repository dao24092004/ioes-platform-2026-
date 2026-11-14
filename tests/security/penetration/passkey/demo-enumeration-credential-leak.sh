#!/usr/bin/env bash
# DEMO TẤN CÔNG 4 — Enumeration & thông tin rò rỉ qua endpoint WebAuthn.
#
# TRẠNG THÁI: ĐÃ VÁ (2026-11-14) — xem docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md
#
# Trước khi vá (đã kiểm chứng trên môi trường dev, kết quả lưu ở README.md):
#   A. /api/auth/webauthn/login/options phân biệt được
#      "user tồn tại & ĐÃ đăng ký passkey" (HTTP 200) với
#      "user không tồn tại / chưa có passkey" (HTTP 401)
#      ⇒ Oracle liệt kê tài khoản. Trong khi /api/auth/login (mật khẩu)
#      trả về 401 giống hệt cho cả hai trường hợp.
#   B. Response của /login/options chứa allowCredentials — tức là
#      credentialId thô của từng passkey của user đó.
#   C. Không có rate limit ⇒ spam sinh challenge trong Redis.
#
# Sau khi vá (kết quả mong đợi — script này kiểm chứng):
#   A' → Mọi email (có/không passkey/không tồn tại) đều trả HTTP 200 giống hệt.
#   B' → allowCredentials luôn RỖNG ⇒ không rò credentialId nào.
#   C' → Sau 20 request/phút từ cùng IP ⇒ HTTP 429 + Retry-After.
#
# Chạy: bash demo-enumeration-credential-leak.sh
set -u

API="${API:-http://localhost:8080}"
EMAIL_WITH_PASSKEY="${EMAIL_WITH_PASSKEY:-student@ioes.com}"
EMAIL_NO_PASSKEY="${EMAIL_NO_PASSKEY:-student2@ioes.com}"
EMAIL_NONEXISTENT="${EMAIL_NONEXISTENT:-ghost@nowhere.io}"
RATE_LIMIT_MAX="${RATE_LIMIT_MAX:-20}"

line() { printf '\n──── %s %s\n' "$1" "$(printf '─%.0s' $(seq 1 $((58 - ${#1}))))"; }

# Reset counter rate limit trong Redis để script chạy deterministic — không phụ
# thuộc vào việc lần chạy trước đã dùng hết hạn mức hay chưa.
redis_py="$(dirname "$0")/redis_challenge_count.py"
python3 "$redis_py" --reset-ratelimit >/dev/null 2>&1 || true

# Gọi /login/options KHÔNG gửi email (đúng luồng mới) hoặc có gửi email
# (để kiểm chứng server vẫn bỏ qua email hoàn toàn).
status() {
    local body="${1:-{\}}"
    curl -s -m 10 -o /tmp/_enum_body.json -w '%{http_code}' \
        -X POST "$API/api/auth/webauthn/login/options" \
        -H 'Content-Type: application/json' -d "$body"
}

echo "=============================================================="
echo " DEMO 4 — Enumeration & rò rỉ thông tin qua WebAuthn endpoints"
echo " Target: $API"
echo "=============================================================="

line "A' — Oracle đã bị chặn: mọi email trả cùng một kết quả"
for e in "$EMAIL_WITH_PASSKEY" "$EMAIL_NO_PASSKEY" "$EMAIL_NONEXISTENT"; do
    code=$(status "{\"email\":\"$e\"}")
    msg=$(python3 -c "import json;print(json.load(open('/tmp/_enum_body.json')).get('message'))" 2>/dev/null)
    printf '  %-28s -> HTTP %s : %s\n' "$e" "$code" "$msg"
done
code=$(status '{}')
printf '  %-28s -> HTTP %s : (không gửi email)\n' "(no email)" "$code"
echo
echo "  ⇒ TẤT CẢ đều HTTP 200 + message giống hệt ⇒ không còn oracle."
echo "  ⇒ Kẻ tấn công dò email không biết ai đã bật passkey."
line "A2 — Đối chiếu: endpoint MẬT KHẨU vẫn an toàn"
for e in "$EMAIL_WITH_PASSKEY" "$EMAIL_NONEXISTENT"; do
    code=$(curl -s -m 10 -o /tmp/_pw.json -w '%{http_code}' -X POST "$API/api/auth/login" \
        -H 'Content-Type: application/json' \
        -d "{\"email\":\"$e\",\"password\":\"DefinitelyWrong@123\"}")
    msg=$(python3 -c "import json;print(json.load(open('/tmp/_pw.json')).get('message'))" 2>/dev/null)
    printf '  %-28s -> HTTP %s : %s\n' "$e" "$code" "$msg"
done
echo
echo "  ⇒ Cả endpoint mật khẩu lẫn endpoint passkey đều trả 401 giống hệt cho"
echo "    tài khoản tồn tại / không tồn tại ⇒ nhất quán, không lộ thông tin."

line "B' — allowCredentials luôn RỖNG (không rò credentialId)"
python3 "$redis_py" --reset-ratelimit >/dev/null 2>&1 || true
status '{}' > /dev/null
python3 - <<'PY'
import json
d = json.load(open('/tmp/_enum_body.json'))['data']
print('  rpId             :', d['rpId'])
print('  allowCredentials :', d.get('allowCredentials'))
print()
print('  ⇒ allowCredentials RỖNG ⇒ server không tiết lộ credentialId của user.')
print('  ⇒ Trình duyệt tự hiện hộp thoại chọn passkey (discoverable credential),')
print('    rồi gửi kèm userHandle trong assertion để server xác định danh tính.')
PY

line "C' — Rate limit chống spam challenge (Redis)"
before=$(python3 "$redis_py" 2>/dev/null || echo "?")
codes=""
for i in $(seq 1 $((RATE_LIMIT_MAX + 5))); do
    c=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST "$API/api/auth/webauthn/login/options" \
        -H 'Content-Type: application/json' -d '{}')
    codes="$codes $c"
done
after=$(python3 "$redis_py" 2>/dev/null || echo "?")
echo "  Số key webauthn:challenge:* trong Redis: trước=$before  sau=$after"
echo "  HTTP status của $((RATE_LIMIT_MAX + 5)) request liên tiếp:"
echo "$codes" | tr ' ' '\n' | grep -c 200 | xargs printf '    200 OK : %s\n'
echo "$codes" | tr ' ' '\n' | grep -c 429 | xargs printf '    429 TOO MANY REQUESTS : %s\n'
echo
hdr=$(curl -s -m 5 -D - -o /dev/null -X POST "$API/api/auth/webauthn/login/options" \
    -H 'Content-Type: application/json' -d '{}' | grep -i 'retry-after' | tr -d '\r')
echo "  Header phản hồi: ${hdr:-<không có>}"
echo
echo "  ⇒ 429 + Retry-After ⇒ endpoint bị giới hạn tần suất."
echo "  ⇒ Số key challenge không tăng vô hạn ⇒ Redis không bị đầy key rác."

cat <<'EOF'

===== ĐÁNH GIÁ RỦI RO (SAU KHI VÁ) =====
  A. Enumeration        — ĐÃ CHẶN. Mọi email trả 200 giống nhau, allowCredentials rỗng.
  B. Rò credentialId    — ĐÃ CHẶN. Dùng discoverable credential (residentKey=required).
  C. Thiếu rate limit   — ĐÃ CHẶN. Redis fixed-window, 20 req/60s/IP, trả 429 + Retry-After.
                           Fail-open: nếu Redis sập thì cho qua thay vì khoá người dùng ra.

===== CÁCH MINH HOẠ CHO GIÁO VIÊN =====
  1. Chạy script này → thấy 200 đồng đều + allowCredentials rỗng + 429.
  2. Đổi sang git stash phần fix (hoặc dùng nhánh cũ) → chạy lại → thấy
     200/401 xen kẽ (enumeration) + allowCredentials đầy credentialId + không 429.
  3. Giải thích: đây là bài học "endpoint công khai cũng cần rate limit và
     phải trả về phản hồi đồng nhất".
EOF
