#!/usr/bin/env bash
# ============================================
# IOES - CHAY TOAN BO DU AN (1 LENH)
# ============================================
#
#   bash scripts/run-all.sh
#
# Lam tat ca trong thu tu:
#   1. Kiem tra prerequisites (docker, node, java, python, pnpm)
#   2. Tao .env neu chua co
#   3. Khoi dong infrastructure (Docker Compose)
#   4. Tao database + extensions
#   5. Build Java jars + common-node + NestJS
#   6. Khoi dong 12 service + frontend
#   7. Bat tunnel ngrok (deploy HTTPS cho web app)
#   8. Health check
#   9. Smoke test API qua gateway
#
# Usage:
#   bash scripts/run-all.sh              # chay day du
#   bash scripts/run-all.sh --skip-build # bo qua buoc build (da build roi)
#   bash scripts/run-all.sh --no-test    # khong chay smoke test
#   bash scripts/run-all.sh --ngrok       # bat tunnel ngrok (mac dinh: auto)
#   bash scripts/run-all.sh --no-ngrok   # bo qua tunnel ngrok
#   bash scripts/run-all.sh --stop       # dung toan bo (app + docker + ngrok)
#   bash scripts/run-all.sh --status     # chi xem trang thai
# ============================================
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT" || exit 1

LOG_DIR="$REPO_ROOT/.local-logs"
COMPOSE_DIR="$REPO_ROOT/infrastructure"
mkdir -p "$LOG_DIR"

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
NC='\033[0m'

SKIP_BUILD=0
RUN_TEST=1
ACTION="start"
# 0 = auto (bat neu co ngrok.yml), 1 = bat, 2 = bo qua.
NGROK_MODE=0

for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --no-test)    RUN_TEST=0 ;;
    --ngrok)      NGROK_MODE=1 ;;
    --no-ngrok)   NGROK_MODE=2 ;;
    --stop)       ACTION="stop" ;;
    --status)     ACTION="status" ;;
    -h|--help)
      # Chỉ in phần "Usage:" — grep toàn file sẽ bắt nhầm comment ở bước 7.
      sed -n '/^# Usage:/,/^# =====/p' "$0" | sed 's/^#   //; s/^# //'
      exit 0 ;;
    *) echo "Unknown option: $arg (dung --help)"; exit 1 ;;
  esac
done

step()  { printf "\n${BLUE}==>${NC} %s\n" "$1"; }
ok()    { printf "  ${GREEN}✓${NC} %s\n" "$1"; }
warn()  { printf "  ${YELLOW}!${NC} %s\n" "$1"; }
err()   { printf "  ${RED}✗${NC} %s\n" "$1"; }
die()   { err "$1"; exit 1; }

# ---------------------------------------------------------------
# --stop / --status
# ---------------------------------------------------------------
if [ "$ACTION" = "stop" ]; then
  step "Dung application services"
  bash "$REPO_ROOT/scripts/run-local-stack.sh" --stop || true
  step "Dung tunnel ngrok"
  bash "$REPO_ROOT/scripts/ngrok-mobile-access.sh" stop || true
  step "Dung infrastructure containers"
  (cd "$COMPOSE_DIR" && docker compose down) || true
  ok "Da dung toan bo stack"
  exit 0
fi

if [ "$ACTION" = "status" ]; then
  bash "$REPO_ROOT/scripts/health-check.sh"
  exit $?
fi

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║           IOES - Intelligent Online Examination      ║"
echo "║              CHAY TOAN BO DU AN                      ║"
echo "╚══════════════════════════════════════════════════════╝"

# ---------------------------------------------------------------
# 1. Prerequisites
# ---------------------------------------------------------------
step "1/9 Kiem tra prerequisites"

missing=0
check_cmd() {
  if command -v "$1" >/dev/null 2>&1; then
    ok "$2 ($(command -v "$1"))"
  else
    err "Thieu $2 — can cai dat truoc"
    missing=1
  fi
}

check_cmd docker "docker"
check_cmd java   "java"
check_cmd node   "node"
check_cmd pnpm   "pnpm"
check_cmd python3 "python3"

if [ "$missing" -ne 0 ]; then
  die "Thieu prerequisites. Xem docs/03-development/local-development-guide.md muc 2."
fi

docker info >/dev/null 2>&1 || die "Docker daemon chua chay. Mo Docker Desktop roi chay lai."
ok "Docker daemon OK"

docker compose version >/dev/null 2>&1 || die "Thieu Docker Compose v2."
ok "Docker Compose OK"

# ---------------------------------------------------------------
# 2. .env
# ---------------------------------------------------------------
step "2/9 Cau hinh moi truong (.env)"

if [ ! -f "$REPO_ROOT/.env" ]; then
  if [ -f "$REPO_ROOT/.env.example" ]; then
    cp "$REPO_ROOT/.env.example" "$REPO_ROOT/.env"
    warn "Da tao .env tu .env.example — hay kiem tra lai cac gia tri (DB, Kafka, Dgraph)"
  else
    die "Khong tim thay .env.example o root repo."
  fi
else
  ok ".env da ton tai"
fi

# Load env (bo comment inline) cho phan build/run phia duoi.
set -a
# shellcheck disable=SC1091
while IFS= read -r line; do
  case "$line" in
    ''|'#'*) continue ;;
    *=*) ;;
    *) continue ;;
  esac
  key="${line%%=*}"; val="${line#*=}"
  val="${val%% #*}"; val="${val%\"}"; val="${val#\"}"
  val="${val%\'}"; val="${val#\'}"
  export "$key=$val"
done < "$REPO_ROOT/.env"
set +a

# ---------------------------------------------------------------
# 3. Infrastructure
# ---------------------------------------------------------------
step "3/9 Khoi dong infrastructure (Docker Compose)"

# Compose co the abort giua chung neu mot container chua kip healthy
# (Kafka cold-start can ~60s, healthcheck khong co `start_period`).
# Thu lai toi da 3 lan truoc khi bo cua.
compose_up() {
  (cd "$COMPOSE_DIR" && docker compose up -d) >>"$LOG_DIR/compose-up.log" 2>&1
}

if ! compose_up; then
  warn "docker compose up -d that bai lan 1 — thu lai (xem $LOG_DIR/compose-up.log)"
  sleep 15
  if ! compose_up; then
    warn "that bai lan 2 — thu lai lan 3"
    sleep 20
    if ! compose_up; then
      err "docker compose up -d that bai sau 3 lan."
      err "Xem log: tail -40 $LOG_DIR/compose-up.log"
      err "Kiem tra container: docker ps -a --filter name=ioes-"
      exit 1
    fi
  fi
fi
ok "Container da len (Postgres, Redis, Kafka, MinIO, Dgraph, Milvus, Grafana, Jaeger...)"

# Cho Postgres san sang truoc khi tao database
printf "  "
for i in $(seq 1 30); do
  if docker exec ioes-postgres pg_isready -U ioes >/dev/null 2>&1; then
    ok "PostgreSQL san sang sau ${i}s"
    break
  fi
  printf "."
  sleep 1
  [ "$i" = "30" ] && die "PostgreSQL khong san sang sau 30s."
done

# Cho Kafka healthy — cac service khac (exam-suite, notification) can Kafka
# de dong consumer. Compose co the bo qua container phu neu Kafka chua kip.
printf "  "
for i in $(seq 1 30); do
  kstate="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' ioes-kafka 2>/dev/null)"
  [ "$kstate" = "healthy" ] && { ok "Kafka healthy sau ${i}0s"; break; }
  printf "."
  sleep 10
  [ "$i" = "30" ] && { printf "\n"; warn "Kafka chua healthy (dang $kstate) — van tiep tuc."; }
done

# ---------------------------------------------------------------
# 4. Database
# ---------------------------------------------------------------
step "4/9 Tao database + extensions"

docker exec -i ioes-postgres psql -U ioes -d postgres \
  < "$COMPOSE_DIR/init-scripts/01-init-databases.sql" >/dev/null 2>&1 || true

for db in auth content exam analytics blockchain notification ai; do
  docker exec -i ioes-postgres psql -U ioes -d "ioes_$db" \
    < "$COMPOSE_DIR/init-scripts/02-extensions-$db.sql" >/dev/null 2>&1 || true
done
ok "7 database (ioes_auth, ioes_content, ioes_exam, ioes_analytics, ioes_blockchain, ioes_notification, ioes_ai)"

# Dgraph schema cho question bank
if docker ps --format '{{.Names}}' | grep -q '^ioes-dgraph-schema-init$'; then
  ok "Dgraph schema (question-bank) da apply"
elif [ -f "$COMPOSE_DIR/dgraph-init/question-bank-schema.graphql" ]; then
  warn "Bo qua Dgraph schema — container dgraph-schema-init khong chay. Kiem tra: docker logs ioes-dgraph-schema-init"
fi

# ---------------------------------------------------------------
# 5. Build
# ---------------------------------------------------------------
step "5/9 Build services"

if [ "$SKIP_BUILD" -eq 1 ]; then
  warn "Bo qua build (--skip-build)"
else
  echo "  [Java] 7 service..."
  for s in discovery-service config-server api-gateway auth-service \
           content-service analytics-service notification-service; do
    if [ -f "services/$s/target/$s-1.0.0.jar" ]; then
      printf "    %-22s ${YELLOW}da co jar${NC}\n" "$s"
      continue
    fi
    printf "    %-22s " "$s"
    if (cd "services/$s" && mvn -q package -DskipTests) >/dev/null 2>&1; then
      printf "${GREEN}OK${NC}\n"
    else
      printf "${RED}FAIL${NC}\n"
      err "Build that bai: services/$s"
      exit 1
    fi
  done

  echo "  [Node] common-node + exam-suite + blockchain-suite + ai-gateway..."
  if [ -d "$REPO_ROOT/libs/common-node/node_modules" ]; then
    (cd "$REPO_ROOT/libs/common-node" && ./node_modules/.bin/tsc -p tsconfig.build.json) >/dev/null 2>&1 \
      && ok "common-node build xong" || warn "common-node build loi (service Node co the van chay)"
  else
    warn "libs/common-node chua cai node_modules — chay: cd libs/common-node && pnpm install"
  fi

  for s in services/exam-suite services/blockchain-suite services/ai-suite/api-gateway; do
    if [ ! -d "$REPO_ROOT/$s/node_modules" ]; then
      warn "$s chua cai node_modules — chay: (cd $s && pnpm install)"
      continue
    fi
    printf "    %-32s " "$s"
    if (cd "$REPO_ROOT/$s" && ./node_modules/.bin/nest build) >/dev/null 2>&1; then
      printf "${GREEN}OK${NC}\n"
    else
      printf "${YELLOW}skip${NC}\n"
    fi
  done

  echo "  [Python] ml-worker venv..."
  if [ ! -x "$REPO_ROOT/services/ai-suite/ml-worker/.venv/bin/python" ]; then
    warn "Chua tao venv cho ml-worker. Tao bang:"
    warn "  cd services/ai-suite/ml-worker && python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps"
  else
    ok "ml-worker venv OK"
  fi
fi

# ---------------------------------------------------------------
# 6. Start services
# ---------------------------------------------------------------
step "6/9 Khoi dong 12 service + frontend"

bash "$REPO_ROOT/scripts/run-local-stack.sh" 2>&1 | sed 's/^/  /'

# Cho service len (Eureka + config + gateway can thoi gian)
printf "  "
for i in $(seq 1 45); do
  count=$(ss -ltn 2>/dev/null | grep -cE ":(3000|8080|8888|9000|9001|9004|9005|9009|9100|9101|9200|9999)\b")
  [ "$count" -ge 12 ] && { ok "12/12 port da listen"; break; }
  printf "."
  sleep 2
  if [ "$i" = "45" ]; then
    printf "\n"
    warn "Chi $count/12 port len. Kiem tra log: ls $LOG_DIR"
  fi
done

# ---------------------------------------------------------------
# 7. Deploy qua ngrok
# ---------------------------------------------------------------
step "7/9 Deploy HTTPS qua ngrok"

NGROK_URL=""

# Quyet dinh co bat tunnel hay khong.
#   --ngrok     → bat, bao loi ro rang neu khong bat duoc
#   --no-ngrok  → bo qua hoan toan
#   mac dinh    → auto: bat neu co ngrok.yml (co authtoken); neu khong co thi
#                 bo qua qua va canh bao, vi nhieu nguoi chi chay local.
if [ "$NGROK_MODE" = "2" ]; then
  warn "Bo qua tunnel ngrok (--no-ngrok)"
else
  NGROK_RC=0
  if [ "$NGROK_MODE" = "1" ]; then
    bash "$REPO_ROOT/scripts/ngrok-mobile-access.sh" start 2>&1 | sed 's/^/  /' || NGROK_RC=$?
  else
    # Auto-detect: can co ngrok + authtoken moi bat.
    if bash "$REPO_ROOT/scripts/ngrok-mobile-access.sh" available >/dev/null 2>&1; then
      bash "$REPO_ROOT/scripts/ngrok-mobile-access.sh" start 2>&1 | sed 's/^/  /' || NGROK_RC=$?
    else
      NGROK_RC=99
    fi
  fi

  if [ "$NGROK_RC" = "99" ]; then
    warn "Khong tim thay ngrok.yml — bo qua deploy ngrok."
    warn "  Muon truy cap web app tu dien thoại / Internet:"
    warn "    bash scripts/ngrok-mobile-access.sh start"
  elif [ "$NGROK_RC" -ne 0 ]; then
    err "ngrok khong len — xem $LOG_DIR/ngrok.log"
    warn "Stack van chay binh thuong tren localhost:3000."
  fi
fi

# Lay public URL (neu tunnel dang chay) de in ra cuoi script.
NGROK_URL="$(curl -s -m 5 http://127.0.0.1:4040/api/tunnels 2>/dev/null \
  | grep -o '"public_url":"[^"]*"' | head -1 | cut -d'"' -f4 || true)"

if [ -n "$NGROK_URL" ]; then
  ok "Public URL: $NGROK_URL"
else
  ok "Khong co public URL ngrok (chay local tren localhost:3000)"
fi

# ---------------------------------------------------------------
# 8. Health check
# ---------------------------------------------------------------
step "8/9 Health check"
bash "$REPO_ROOT/scripts/health-check.sh"
HEALTH_RC=$?

# ---------------------------------------------------------------
# 9. Smoke test
# ---------------------------------------------------------------
SMOKE_RC=0
if [ "$RUN_TEST" -eq 1 ]; then
  step "9/9 Smoke test API qua gateway"

  # Gateway route bang Eureka (lb://<service>). Service moi dang ky
  # Eureka can ~30-60s de gateway refresh registry (registry-fetch-interval
  # mac dinh 30s) — smoke test chay truoc luc do se fail.
  #
  # LUU Y 1: gateway tra HTTP 500 (khong phai 503) khi khong tim thay
  # instance — xem api-gateway GlobalExceptionHandler.
  #
  # LUU Y 2: phai gui Bearer token. Khong co token, JwtAuthenticationFilter
  # chan o gateway TRAI (401) — request khong bao gio toi service backend,
  # nen probe se bao "OK" gia. Token lay tu chinh API login.
  printf "  "
  probe_token=""
  for i in $(seq 1 60); do
    # (Re)lay token — auth-service can san sang truoc
    if [ -z "$probe_token" ]; then
      probe_token="$(curl -s -m 8 -X POST http://localhost:8080/api/auth/login \
        -H 'Content-Type: application/json' \
        -d '{"email":"admin@ioes.com","password":"Test@123"}' 2>/dev/null \
        | python3 -c "
import sys,json
try:
    d=json.load(sys.stdin); print((d.get('data') or {}).get('accessToken',''))
except Exception:
    print('')
" 2>/dev/null)"
    fi

    if [ -n "$probe_token" ]; then
      pending=0
      for path in \
        "/api/v1/topics" \
        "/api/exams" \
        "/api/analytics/leaderboard" \
        "/api/notifications/templates" \
        "/api/certificates/verify/nonexistent-token" \
        "/api/ai/chat/sessions" ; do
        code="$(curl -s -o /dev/null -w '%{http_code}' -m 5 \
                 -H "Authorization: Bearer $probe_token" \
                 "http://localhost:8080$path" 2>/dev/null)"
        # 500 = gateway chua tim thay instance trong Eureka registry
        [ "$code" = "500" ] && pending=$((pending + 1))
      done
      [ "$pending" -eq 0 ] && { ok "Gateway da route duoc tat ca service"; break; }
    fi
    printf "."
    sleep 5
    [ "$i" = "60" ] && { printf "\n"; warn "Gateway chua route duoc het — smoke test se fail."; }
  done

  # Chay smoke test. Retry 3 lan: gateway can them vai nhip de dong bo
  # registry Eureka sau khi service vua dang ky.
  smoke_rc=1
  for attempt in 1 2 3; do
    bash "$REPO_ROOT/scripts/api-smoke-test.sh" >"$LOG_DIR/smoke-test.log" 2>&1
    smoke_rc=$?
    if [ "$smoke_rc" -eq 0 ]; then
      tail -20 "$LOG_DIR/smoke-test.log" | sed 's/^/  /'
      break
    fi
    if [ "$attempt" -lt 3 ]; then
      warn "Smoke test that bai lan $attempt — thu lai sau 10s"
      grep -E "FAIL" "$LOG_DIR/smoke-test.log" | head -5 | sed 's/^/    /'
      sleep 10
    else
      tail -20 "$LOG_DIR/smoke-test.log" | sed 's/^/  /'
    fi
  done
  SMOKE_RC=$smoke_rc
else
  step "9/9 Smoke test (bo qua --no-test)"
fi

# ---------------------------------------------------------------
# Tong ket
# ---------------------------------------------------------------
echo ""
echo "╔══════════════════════════════════════════════════════╗"
if [ "$HEALTH_RC" -eq 0 ] && [ "$SMOKE_RC" -eq 0 ]; then
  echo "║  ✓ TOAN BO DU AN DANG CHAY THANH CONG                 ║"
else
  echo "║  ! CO VAN DE — xem chi tiet ben duoi                 ║"
fi
echo "╚══════════════════════════════════════════════════════╝"
echo ""
if [ -n "$NGROK_URL" ]; then
  echo "  ▶ WEB QUA INTERNET (HTTPS)  $NGROK_URL"
  echo "      · Mở trên điện thoại / máy khác cùng hoặc khác mạng"
  echo "      · Passkey hoạt động (RP ID = domain của URL này)"
  echo "      · Ngrok free lần đầu sẽ hiện trang 'Visit Site' — bấm một lần"
  echo ""
fi
echo "  Frontend      http://localhost:3000"
echo "  API Gateway   http://localhost:8080"
echo "  Eureka        http://localhost:9999"
echo "  Grafana       http://localhost:3001"
echo "  Jaeger        http://localhost:16686"
echo "  Kafka UI      http://localhost:8081"
echo "  MailHog       http://localhost:8025"
echo ""
echo "  Log           $LOG_DIR/*.log"
echo "  Dung          bash scripts/run-all.sh --stop"
echo ""

[ "$HEALTH_RC" -eq 0 ] && [ "$SMOKE_RC" -eq 0 ]
