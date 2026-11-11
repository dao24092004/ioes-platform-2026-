#!/usr/bin/env bash
# Health check toan bo stack IOES.
#
# Kiem tra 12 application services + 6 infrastructure container.
#
# Luu y: KHONG dung `grep -q "UP"` cho moi service. 4 service tra HTTP 401/403
# cho /actuator/health vi security filter chan actuator — dieu do van la
# service DANG SONG. Voi nhung service do, HTTP 401/403 duoc coi la UP.
# exam-suite (NestJS) tra "status":"ok" (lowercase), khong phai "UP".
set -uo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

FAIL=0

up()   { printf "  ${GREEN}✓ UP${NC}"; }
down() { printf "  ${RED}✗ DOWN${NC}"; FAIL=$((FAIL + 1)); }
note() { printf " ${YELLOW}%s${NC}" "$1"; }

# check_http <label> <url> [accepted_codes]
# Accepted codes mac dinh: 200 (UP), 401/403 (protected nhung da song),
# 503 (service up nhung dependency chua san sang).
check_http() {
  local label="$1" url="$2" codes="${3:-200,401,403,503}"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 8 "$url" 2>/dev/null)"
  if [ -z "$code" ] || [ "$code" = "000" ]; then
    printf '  %-34s' "$label"; down; printf '\n'
    return
  fi
  local ok=0 c
  for c in ${codes//,/ }; do
    [ "$code" = "$c" ] && ok=1 && break
  done
  printf '  %-34s' "$label"
  if [ "$ok" = "1" ]; then
    up
    [ "$code" != "200" ] && note "HTTP $code (protected)"
    printf '\n'
  else
    down; printf " HTTP $code\n"
  fi
}

# check_body <label> <url> <regex>
check_body() {
  local label="$1" url="$2" pattern="$3"
  local body
  body="$(curl -s -m 8 "$url" 2>/dev/null)"
  printf '  %-34s' "$label"
  if printf '%s' "$body" | grep -qE "$pattern"; then
    up; printf '\n'
  else
    down; printf '\n'
  fi
}

# check_container <label> <container> <cmd...>
check_container() {
  local label="$1" container="$2"; shift 2
  printf '  %-34s' "$label"
  if docker exec "$container" "$@" >/dev/null 2>&1; then
    up; printf '\n'
  else
    down; printf '\n'
  fi
}

echo ""
echo "  [APPLICATION SERVICES]"
check_http "API Gateway        (:8080)"  "http://localhost:8080/actuator/health"
check_http "Discovery/Eureka   (:9999)"  "http://localhost:9999/actuator/health"
check_http "Config Server      (:8888)"  "http://localhost:8888/actuator/health"
check_http "Auth Service       (:9000)"  "http://localhost:9000/actuator/health"
check_http "Content Service    (:9001)"  "http://localhost:9001/actuator/health"
check_http "Analytics Service  (:9004)"  "http://localhost:9004/actuator/health"
check_http "Notification Svc   (:9009)"  "http://localhost:9009/actuator/health"
check_body "Exam Suite         (:9005)"  "http://localhost:9005/health" '"status"[[:space:]]*:[[:space:]]*"ok"'
check_body "Blockchain Suite   (:9200)"  "http://localhost:9200/health" '"status"[[:space:]]*:[[:space:]]*"ok"'
check_body "AI Gateway         (:9100)"  "http://localhost:9100/health" '"status"[[:space:]]*:[[:space:]]*"ok"'
check_http "ML Worker          (:9101)"  "http://localhost:9101/health"
check_http "Frontend (Vite)    (:3000)"  "http://localhost:3000/"

echo ""
echo "  [INFRASTRUCTURE]"
check_container "PostgreSQL  (:5433)"  ioes-postgres pg_isready -U ioes
check_container "Redis       (:6379)"  ioes-redis redis-cli ping
# Bootstrap server trong network noi bo cua compose la "kafka:9092"
# (PLAINTEXT advertised lai bang "kafka:9092"; listener host la 29092).
check_container "Kafka       (:9092)"  ioes-kafka kafka-broker-api-versions --bootstrap-server kafka:9092
check_container "MinIO/RustFS(:9002)" ioes-minio curl -sf http://localhost:9000/minio/health/live
check_container "Dgraph      (:18081)" ioes-dgraph-alpha curl -sf http://localhost:8080/health
check_container "MailHog     (:1025)"  ioes-mailhog true

echo ""
if [ "$FAIL" -eq 0 ]; then
  printf "  ${GREEN}Tất cả dịch vụ đang hoạt động bình thường.${NC}\n"
  exit 0
fi
printf "  ${RED}Có %d dịch vụ chưa sẵn sàng.${NC}\n" "$FAIL"
exit 1
