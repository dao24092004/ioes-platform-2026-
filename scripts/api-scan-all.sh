#!/usr/bin/env bash
# ============================================
# Quet TOAN BO API voi HTTP method DUNG va ID THAT (lay tu database)
#
# Dung:
#   bash scripts/api-scan-all.sh
#
# Phan loai:
#   OK    = 2xx
#   WARN  = 4xx (route ton tai, input sai / quyen sai -> binh thuong)
#   FAIL  = 5xx hoac khong connect  => API THAT SU BI CHET
# ============================================
set -uo pipefail

GATEWAY="${GATEWAY:-http://localhost:8080}"
EMAIL="${EMAIL:-admin@ioes.com}"
PASSWORD="${PASSWORD:-Test@123}"

# ID that tu database seed
E_UUID="11111111-1111-4111-8111-000000000001"   # exam
E_UUID2="11111111-1111-4111-8111-000000000002"  # exam
A_UUID="44444444-4444-4444-8444-000000000001"   # exam_attempt
Q_UUID="22222222-2222-4222-8222-000000000001"   # question
T_UUID="00000000-0000-0000-0000-000000000001"   # topic
C_UUID="44444444-4444-4444-8444-000000000001"   # course
CAT_UUID="33333333-3333-4333-8333-000000000001" # category
U_UUID="00000000-0000-0000-0000-000000000001"   # user (admin)
FAKE_UUID="11111111-1111-4111-8111-999999999999" # id khong ton tai

PASS=0; WARN_CNT=0; FAIL=0
declare -a FAILED_API

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; NC='\033[0m'

# check <NAME> <METHOD> <PATH> [BODY]
# PATH bat dau bang "http" -> goi truc tiep (khong prefix GATEWAY)
check() {
  local name="$1" method="$2" path="$3" body="${4:-}"
  local url
  case "$path" in
    http*) url="$path" ;;
    *)     url="$GATEWAY$path" ;;
  esac

  local args=(-s -o /tmp/_scan_body -w '%{http_code}' -m 15 -X "$method" "$url")
  [ -n "$TOKEN" ] && args+=(-H "Authorization: Bearer $TOKEN")
  [ -n "$body" ] && args+=(-H "Content-Type: application/json" -d "$body")

  local code resp
  code="$(curl "${args[@]}" 2>/dev/null)"
  [ -z "$code" ] && code="000"
  resp="$(head -c 240 /tmp/_scan_body 2>/dev/null | tr '\n' ' ')"

  if [[ "$code" =~ ^2[0-9][0-9]$ ]]; then
    printf '  %sOK   %s %-46s %s\n' "$GREEN" "$NC" "$name" "$code"
    PASS=$((PASS + 1))
  elif [[ "$code" =~ ^4[0-9][0-9]$ ]]; then
    printf '  %sWARN %s %-46s %s\n' "$YELLOW" "$NC" "$name" "$code"
    WARN_CNT=$((WARN_CNT + 1))
  else
    printf '  %sFAIL %s %-46s %s  (%s %s)\n' "$RED" "$NC" "$name" "$code" "$method" "$path"
    printf '        body: %s\n' "$resp"
    FAIL=$((FAIL + 1))
    FAILED_API+=("$name -> $code $method $path | $resp")
  fi
}

echo "============================================"
echo " IOES - QUET TOAN BO API ($GATEWAY)"
echo "============================================"

echo ""
echo "[0] LAY TOKEN"
TOKEN=""
for i in $(seq 1 15); do
  TOKEN="$(curl -s -m 10 -X POST "$GATEWAY/api/auth/login" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
    | python3 -c "
import sys,json
try:
    d=json.load(sys.stdin); data=d.get('data') or d
    print(data.get('accessToken') or data.get('token') or '')
except Exception:
    print('')
" 2>/dev/null)"
  [ -n "$TOKEN" ] && break
  sleep 2
done
if [ -z "$TOKEN" ]; then
  echo "  ${RED}LOI${NC} khong lay duoc access token - abort"; exit 1
fi
echo "  ${GREEN}OK${NC} token (${#TOKEN} chars)"

# ---------------------------------------------------------------
echo ""
echo "[1] AUTH SERVICE   (gateway: /api/auth/** -> StripPrefix=2)"
check "auth: register"              POST "/api/auth/register" "{\"email\":\"probe-$RANDOM@test.com\",\"password\":\"Test@1234\",\"fullName\":\"Probe\"}"
check "auth: login"                 POST "/api/auth/login" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
check "auth: refresh"               POST "/api/auth/refresh" '{}'
check "auth: logout"                POST "/api/auth/logout" '{}'
check "auth: me"                    GET  "/api/auth/me"
check "auth: change-password"       POST "/api/auth/change-password" '{"currentPassword":"Test@123","newPassword":"Test@1234"}'
check "auth: webauthn register opt" POST "/api/auth/webauthn/register/options" '{}'
check "auth: webauthn register"     POST "/api/auth/webauthn/register" '{}'
check "auth: webauthn login opt"    POST "/api/auth/webauthn/login/options" '{}'
check "auth: webauthn login"        POST "/api/auth/webauthn/login" '{}'
check "auth: webauthn credentials"  GET  "/api/auth/webauthn/credentials"

echo ""
echo "[1b] ADMIN USER   (gateway: /api/auth/users -> StripPrefix=2)"
check "admin: users stats"          GET    "/api/auth/users/stats"
check "admin: user by id"           GET    "/api/auth/users/$U_UUID"
check "admin: user status"          PATCH  "/api/auth/users/$U_UUID/status" '{"status":"active"}'
check "admin: user role"            PATCH  "/api/auth/users/$U_UUID/role" '{"role":"admin"}'
check "admin: user delete"          DELETE "/api/auth/users/$FAKE_UUID"

# ---------------------------------------------------------------
echo ""
echo "[2] CONTENT SERVICE   (gateway: /api/v1/{topics,courses,categories}, KHONG StripPrefix)"
check "content: topics list"        GET    "/api/v1/topics"
check "content: topic by id"        GET    "/api/v1/topics/$T_UUID"
check "content: topic children"     GET    "/api/v1/topics/$T_UUID/children"
check "content: topic exists"       GET    "/api/v1/topics/$T_UUID/exists"
check "content: categories list"    GET    "/api/v1/categories"
check "content: category by id"     GET    "/api/v1/categories/$CAT_UUID"
check "content: category update"    PATCH  "/api/v1/categories/$CAT_UUID" '{"name":"probe"}'
check "content: courses list"       GET    "/api/v1/courses"
check "content: course stats"       GET    "/api/v1/courses/stats"
check "content: course by id"       GET    "/api/v1/courses/$C_UUID"
check "content: course detail"      GET    "/api/v1/courses/$C_UUID/detail"
check "content: course create"      POST   "/api/v1/courses" '{"title":"probe"}'
check "content: course update"      PATCH  "/api/v1/courses/$C_UUID" '{"title":"probe"}'
check "content: course delete"      DELETE "/api/v1/courses/$FAKE_UUID"
check "content: course submit"      POST   "/api/v1/courses/$C_UUID/submit" '{}'
check "content: course approve"     POST   "/api/v1/courses/$C_UUID/approve" '{}'
check "content: course reject"      POST   "/api/v1/courses/$C_UUID/reject" '{"reason":"probe"}'
check "content: course publish"     POST   "/api/v1/courses/$C_UUID/publish" '{}'
check "content: course chapters"    GET    "/api/v1/courses/$C_UUID/chapters"
check "content: chapter create"     POST   "/api/v1/courses/$C_UUID/chapters" '{"title":"probe"}'
check "content: course tag list"    GET    "/api/v1/courses/$C_UUID/tags"
check "content: course tag set"     PUT    "/api/v1/courses/$C_UUID/tags" '{"tags":["probe"]}'
check "content: course tag add"     POST   "/api/v1/courses/$C_UUID/tags/probe" '{}'
check "content: course tag del"     DELETE "/api/v1/courses/$C_UUID/tags/probe"
check "content: prerequisites"      GET    "/api/v1/courses/$C_UUID/prerequisites"
check "content: prerequisite set"   PUT    "/api/v1/courses/$C_UUID/prerequisites" '{"prerequisiteCourseIds":[]}'
check "content: prerequisite del"   DELETE "/api/v1/courses/$C_UUID/prerequisites/$FAKE_UUID"
check "content: enrollments me"     GET    "/api/v1/courses/enrollments/me"
check "content: course students"    GET    "/api/v1/courses/students"
check "content: enrollment status"  GET    "/api/v1/courses/$C_UUID/enrollment"
check "content: enrollment cancel"  DELETE "/api/v1/courses/$C_UUID/enrollment"
check "content: lesson progress"    PUT    "/api/v1/courses/$C_UUID/lessons/$FAKE_UUID/progress" '{"progress":50}'
check "content: reviews list"       GET    "/api/v1/courses/$C_UUID/reviews"
check "content: review create"      POST   "/api/v1/courses/$C_UUID/reviews" '{"rating":5,"comment":"probe"}'
check "content: review stats"       GET    "/api/v1/courses/$C_UUID/reviews/stats"
check "content: review delete"      DELETE "/api/v1/courses/$C_UUID/reviews/$FAKE_UUID"
check "content: files list"         GET    "/api/v1/files"

# ---------------------------------------------------------------
echo ""
echo "[3] EXAM SUITE   (gateway: /api/exams/**, /api/attempts/** -> StripPrefix=1)"
check "exam: list"                  GET    "/api/exams"
check "exam: by id"                 GET    "/api/exams/$E_UUID"
check "exam: start"                 POST   "/api/exams/$E_UUID/start" '{}'
check "exam: cancel"                POST   "/api/exams/$E_UUID/cancel" '{}'
check "exam: admin overview"        GET    "/api/exams/admin/overview"
check "exam: admin stats"           GET    "/api/exams/admin/stats"
check "exam: grading queue"         GET    "/api/exams/grading/queue"
check "exam: grading stats"         GET    "/api/exams/grading/stats"
check "attempts: list"              GET    "/api/attempts"
check "attempts: by id"             GET    "/api/attempts/$A_UUID"

echo ""
echo "[3b] EXAM SESSION   (gateway: /api/v1/exam-attempts/**, KHONG StripPrefix)"
check "session: by id"              GET  "/api/v1/exam-attempts/$A_UUID"
check "session: answers"            GET  "/api/v1/exam-attempts/$A_UUID/answers"
check "session: submit"             POST "/api/v1/exam-attempts/$A_UUID/submit" '{}'
check "session: active attempts"    GET  "/api/v1/exam-attempts/instructor/exams/$E_UUID/active-attempts"
check "session: proctoring report"  GET  "/api/v1/exam-attempts/$A_UUID/proctoring-report"

echo ""
echo "[3c] QUESTION BANK   (gateway: /api/question-bank/** -> StripPrefix=1)"
check "qb: questions search"        GET    "/api/question-bank/questions/search?q=box"
check "qb: question by id"          GET    "/api/question-bank/questions/$Q_UUID"
check "qb: similar questions"       GET    "/api/question-bank/questions/$Q_UUID/similar"
check "qb: topics list"             GET    "/api/question-bank/topics"
check "qb: topic practice path"     GET    "/api/question-bank/topics/$T_UUID/practice"
check "qb: question create"         POST   "/api/question-bank/questions" '{"questionText":"probe","questionType":"multiple_choice","difficulty":"easy","points":1,"topicId":"'$T_UUID'","options":[{"optionText":"a","isCorrect":true,"position":0}]}'
check "qb: question update"         PUT    "/api/question-bank/questions/$FAKE_UUID" '{"questionText":"probe"}'
check "qb: question delete"         DELETE "/api/question-bank/questions/$FAKE_UUID"
check "qb: question publish"        POST   "/api/question-bank/questions/$FAKE_UUID/publish" '{}'
check "qb: bulk import"             POST   "/api/question-bank/bulk-import" '{}'
check "qb: image upload-url"        POST   "/api/question-bank/questions/$Q_UUID/images/upload-url" '{"fileName":"a.png","contentType":"image/png"}'
check "qb: image confirm"           POST   "/api/question-bank/questions/$Q_UUID/images/confirm" '{"objectKey":"k"}'
check "qb: image proxy"             GET    "/api/question-bank/images/bucket/key"
check "qb: admin resync all"        POST   "/api/question-bank/admin/resync" '{}'
check "qb: admin resync one"        POST   "/api/question-bank/admin/resync/$Q_UUID" '{}'
check "qb: admin storage health"    GET    "/api/question-bank/admin/storage/health"

echo ""
echo "[3d] SUBMISSION   (exam-suite controller 'exams/:examId/submissions')"
check "submission: grade"           POST "/api/exams/$E_UUID/submissions/$A_UUID/grade" '{}'

# ---------------------------------------------------------------
echo ""
echo "[4] ANALYTICS SERVICE   (gateway: /api/analytics/** -> StripPrefix=1)"
check "analytics: leaderboard"      GET  "/api/analytics/leaderboard"
check "analytics: leaderboard me"   GET  "/api/analytics/leaderboard/me"
check "analytics: user stats"       GET  "/api/analytics/users/$U_UUID"
check "analytics: leaderboard rst"  POST "/api/analytics/leaderboard/WEEKLY/reset" '{}'
check "analytics: admin kpi"        GET  "/api/analytics/admin/kpi"
check "analytics: admin growth"     GET  "/api/analytics/admin/user-growth"
check "analytics: internal streak"  POST "/api/analytics/internal/streak" '?userId='$U_UUID'&streak=1'
check "analytics: internal enrolled" POST "/api/analytics/internal/course-enrolled" '?userId='$U_UUID'&courseId='$C_UUID

# ---------------------------------------------------------------
echo ""
echo "[5] NOTIFICATION SERVICE   (gateway: /api/notifications/** -> StripPrefix=1)"
check "notification: send"          POST "/api/notifications/send" '{"userId":"'$U_UUID'","title":"t","message":"m","type":"INFO"}'
check "notification: send-templated" POST "/api/notifications/send-templated" '{"userId":"'$U_UUID'","templateCode":"x"}'
check "notification: user list"     GET  "/api/notifications/user/$U_UUID"
check "notification: stats"         GET  "/api/notifications/stats"
check "notification: templates"     GET  "/api/notifications/templates"
check "notification: by id"         GET  "/api/notifications/$FAKE_UUID"

# ---------------------------------------------------------------
echo ""
echo "[6] BLOCKCHAIN SUITE   (gateway: /api/certificates/** -> StripPrefix=1)"
check "blockchain: certificate verify" GET "/api/certificates/verify/nonexistent-token"

echo ""
echo "[7] AI SUITE   (gateway: /api/ai/** -> StripPrefix=2)"
check "ai: chat sessions"           GET  "/api/ai/chat/sessions"
check "ai: chat session by id"      GET  "/api/ai/chat/$FAKE_UUID"
check "ai: questions generate"      POST "/api/ai/questions/generate" '{"topic":"probe"}'
check "ai: health"                  GET  "/api/ai/health"

echo ""
echo "[8] DIRECT SERVICE (khong qua gateway)"
check "direct: exam-suite health"    GET "http://localhost:9005/health"
check "direct: exam-suite live"      GET "http://localhost:9005/health/live"
check "direct: exam-suite ready"     GET "http://localhost:9005/health/ready"
check "direct: ai-gateway health"    GET "http://localhost:9100/health"
check "direct: ml-worker health"     GET "http://localhost:9101/health"
check "direct: blockchain health"    GET "http://localhost:9200/health"
check "direct: auth actuator"        GET "http://localhost:9000/actuator/health"
check "direct: content actuator"     GET "http://localhost:9001/actuator/health"
check "direct: analytics actuator"   GET "http://localhost:9004/actuator/health"
check "direct: notification act."    GET "http://localhost:9009/actuator/health"
check "direct: gateway actuator"     GET "http://localhost:8080/actuator/health"
check "direct: eureka apps"          GET "http://localhost:9999/eureka/apps"
check "direct: frontend"             GET "http://localhost:3000/"
check "direct: dgraph health"        GET "http://localhost:18081/health"

# ---------------------------------------------------------------
echo ""
echo "============================================"
printf " KET QUA:  OK=%d  WARN(4xx)=%d  FAIL(5xx/loi)=%d\n" "$PASS" "$WARN_CNT" "$FAIL"
echo "============================================"
if [ "$FAIL" -gt 0 ]; then
  echo ""
  echo "API CHET (5xx / khong connect):"
  for f in "${FAILED_API[@]}"; do echo "  - $f"; done
  exit 1
fi
exit 0
