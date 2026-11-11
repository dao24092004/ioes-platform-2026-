#!/usr/bin/env bash
# ============================================
# Smoke test các API qua api-gateway (localhost:8080)
#
# Dung:
#   bash scripts/api-smoke-test.sh
#
# Exit code: 0 = tat ca API "OK"/"EXPECTED_4xx" deu tra ve dung
#            1 = co API that bai
# ============================================
set -uo pipefail

GATEWAY="${GATEWAY:-http://localhost:8080}"
EMAIL="${EMAIL:-admin@ioes.com}"
PASSWORD="${PASSWORD:-Test@123}"

PASS=0
FAIL=0
TOKEN=""
declare -a FAILED

# test <NAME> <METHOD> <PATH> [EXPECTED_CODES] [BODY]
# EXPECTED_CODES: "200" hoac "200,201,204" hoac "4xx" (bat ky 4xx deu pass)
# NO_TOKEN=1 -> goi API khong gui Authorization header
# PATH bat dau bang "http" -> goi truc tiep, khong prefix GATEWAY
test_api() {
  local name="$1" method="$2" path="$3" expected="${4:-200}" body="${5:-}"
  local no_token="${NO_TOKEN:-0}"
  local url
  case "$path" in
    http*) url="$path" ;;
    *)     url="$GATEWAY$path" ;;
  esac
  local args=(-s -o /tmp/_resp_body -w '%{http_code}' -X "$method" "$url")

  if [ "$no_token" != "1" ] && [ -n "$TOKEN" ]; then
    args+=(-H "Authorization: Bearer $TOKEN")
  fi
  [ -n "$body" ] && args+=(-H "Content-Type: application/json" -d "$body")

  local code
  code="$(curl "${args[@]}")"
  local resp
  resp="$(head -c 220 /tmp/_resp_body 2>/dev/null | tr '\n' ' ')"

  local ok=0
  if [ "$expected" = "4xx" ]; then
    [[ "$code" =~ ^4[0-9][0-9]$ ]] && ok=1
  else
    for e in ${expected//,/ }; do
      [ "$code" = "$e" ] && ok=1 && break
    done
  fi

  if [ "$ok" = "1" ]; then
    printf '  \033[32mPASS\033[0m  %-46s %s (%s)\n' "$name" "$code" "$method $path"
    PASS=$((PASS + 1))
  else
    printf '  \033[31mFAIL\033[0m  %-46s %s (%s)\n' "$name" "$code" "$method $path"
    printf '        body: %s\n' "$resp"
    FAIL=$((FAIL + 1))
    FAILED+=("$name -> $code $method $path")
  fi
}

echo "============================================"
echo " IOES API Smoke Test  ($GATEWAY)"
echo "============================================"

# ---------------------------------------------------------------
echo ""
echo "[1] AUTH SERVICE"
# ---------------------------------------------------------------
test_api "health (actuator)"      GET  "http://localhost:9000/actuator/health" "200,401,403,503"
test_api "login (wrong password)" POST "/api/auth/login" "401" '{"email":"admin@ioes.com","password":"wrong-pass"}'
test_api "login (valid)"          POST "/api/auth/login" "200" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"

# Lay token tu response login
TOKEN="$(curl -s -X POST "$GATEWAY/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | python3 -c "
import sys,json
try:
    d=json.load(sys.stdin)
    data=d.get('data') or d
    print(data.get('accessToken') or data.get('token') or '')
except Exception:
    print('')
" 2>/dev/null)"

if [ -z "$TOKEN" ]; then
  echo "  \033[31mLOI\033[0m khong lay duoc access token - dung cac test sau"
  exit 1
fi
echo "  -> token OK (${#TOKEN} chars)"

test_api "me (profile)"            GET  "/api/auth/me" "200"
NO_TOKEN=1 test_api "me (no token)"      GET  "/api/auth/me" "401"
NO_TOKEN=1 test_api "me (invalid token)" GET  "/api/auth/me" "401,403"

# ---------------------------------------------------------------
echo ""
echo "[2] CONTENT SERVICE"
# ---------------------------------------------------------------
test_api "topics list"             GET  "/api/v1/topics" "200"
test_api "categories list"         GET  "/api/v1/categories" "200"
test_api "courses list"            GET  "/api/v1/courses" "200"
test_api "course stats"            GET  "/api/v1/courses/stats" "200"
test_api "course detail (no id)"   GET  "/api/v1/courses/00000000-0000-0000-0000-000000000000" "4xx"
test_api "enrollments (mine)"       GET  "/api/v1/courses/enrollments/me" "200"
test_api "course students"          GET  "/api/v1/courses/students" "200,4xx"

# ---------------------------------------------------------------
echo ""
echo "[3] EXAM SUITE"
# ---------------------------------------------------------------
test_api "health"                  GET  "http://localhost:9005/health" "200"
test_api "health live"             GET  "http://localhost:9005/health/live" "200"
test_api "exams list"              GET  "/api/exams" "200"
test_api "exam by id (fake)"       GET  "/api/exams/00000000-0000-0000-0000-000000000000" "4xx"
test_api "attempts list"           GET  "/api/attempts" "200"
test_api "admin overview"          GET  "http://localhost:9005/exams/admin/overview" "200,4xx"
test_api "question bank search"    GET  "/api/question-bank/questions/search?q=math" "200"
test_api "question bank topics"    GET  "/api/question-bank/topics" "200"

# ---------------------------------------------------------------
echo ""
echo "[4] ANALYTICS SERVICE"
# ---------------------------------------------------------------
test_api "leaderboard"             GET  "/api/analytics/leaderboard" "200,4xx"
test_api "leaderboard me"          GET  "/api/analytics/leaderboard/me" "200,4xx"
test_api "user stats"              GET  "/api/analytics/users/00000000-0000-0000-0000-000000000001" "200,4xx"

# ---------------------------------------------------------------
echo ""
echo "[5] NOTIFICATION SERVICE"
# ---------------------------------------------------------------
test_api "notification stats"      GET  "/api/notifications/stats" "200,4xx"
test_api "templates"               GET  "/api/notifications/templates" "200,4xx"
test_api "user notifications"      GET  "/api/notifications/user/00000000-0000-0000-0000-000000000001" "200,4xx"

# ---------------------------------------------------------------
echo ""
echo "[6] BLOCKCHAIN SUITE"
# ---------------------------------------------------------------
test_api "certificate verify"      GET  "/api/certificates/verify/nonexistent-token" "200,4xx"

# ---------------------------------------------------------------
echo ""
echo "[7] AI SUITE"
# ---------------------------------------------------------------
test_api "chat sessions"           GET  "/api/ai/chat/sessions" "200,4xx"

# ---------------------------------------------------------------
echo ""
echo "[8] INFRA (docker services)"
# ---------------------------------------------------------------
test_api "minio (rustfs) health"  GET  "http://localhost:9002/minio/health/live" "200"
test_api "milvus health"           GET  "http://localhost:9095/healthz" "200"
test_api "grafana health"          GET  "http://localhost:3001/api/health" "200"
test_api "jaeger"                  GET  "http://localhost:16686/" "200"
test_api "frontend (vite)"         GET  "http://localhost:3000/" "200"
test_api "eureka apps"             GET  "http://localhost:9999/eureka/apps" "200"

# ---------------------------------------------------------------
echo ""
echo "============================================"
printf " KET QUA:  PASS=%d  FAIL=%d\n" "$PASS" "$FAIL"
echo "============================================"
if [ "$FAIL" -gt 0 ]; then
  echo "Cac API that bai:"
  for f in "${FAILED[@]}"; do echo "  - $f"; done
  exit 1
fi
exit 0
