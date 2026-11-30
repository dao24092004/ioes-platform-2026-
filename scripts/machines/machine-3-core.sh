#!/usr/bin/env bash
# ============================================
# MÁY 3 — LÕI (nền tảng + gateway + web + ứng dụng). Chạy MỘT LẦN là xong:
#
#   Lần đầu : bash scripts/machines/machine-3-core.sh --ai-ip <IP> --data-ip <IP> --core-ip <IP>
#   Lần sau : bash scripts/machines/machine-3-core.sh
#             bash scripts/machines/machine-3-core.sh --status | --stop | --skip-build
#
# Gồm (Docker, chạy jar/dist đã build): discovery, config-server, api-gateway, auth-service,
# notification-service, web, content-service, analytics-service, exam-suite, blockchain-suite.
# Cần Linux, Docker, Java 17 + Maven, Node >= 20 + pnpm (để build lần đầu).
# Tự build phần còn thiếu (lần đầu có thể mất 10-20 phút), tự chờ máy Dữ liệu lên.
# Chấm thi/giám sát trực tuyến bằng AI đang TẠM DỪNG (dùng bản mock).
# ============================================
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
parse_args "$@"

step "1/5 Kiem tra moi truong"
[ "$(uname -s)" = Linux ] || die "May Loi chi chay tren Linux (host network + node_modules glibc)."
need_cmd docker "Cai Docker: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || die "Docker daemon chua chay (hoac user chua thuoc nhom docker)."
ensure_env
ensure_node_env
NC_SH="$REPO_ROOT/scripts/node-compose.sh"
if [ "$ACTION" = stop ];   then step "Tat may Loi"; bash "$NC_SH" p stop 2>&1 | tail -15; exit 0; fi
if [ "$ACTION" = status ]; then step "Trang thai may Loi"; bash "$NC_SH" p ps; exit 0; fi

JAVA_SVCS="discovery-service config-server api-gateway auth-service notification-service content-service analytics-service"
if [ "$SKIP_BUILD" = 0 ]; then
  need_cmd java "Cai JDK 17"; need_cmd mvn "Cai Maven"; need_cmd node "Cai Node.js >= 20"; need_cmd pnpm "Cai pnpm (npm i -g pnpm)"
  step "2/5 Build phan con thieu (bo qua phan da co)"
  missing=""
  for s in $JAVA_SVCS; do ls "$REPO_ROOT/services/$s"/target/*.jar >/dev/null 2>&1 || missing="$missing services/$s"; done
  if [ -n "$missing" ]; then
    warn "Thieu jar:$missing. Dang build bang Maven..."
    (cd "$REPO_ROOT" && mvn -q -DskipTests -pl "$(echo $missing | tr ' ' ',')" -am package) \
      && ok "build Java xong" || die "build Maven that bai"
  else ok "jar Java da du"; fi
  if [ ! -x "$REPO_ROOT/services/exam-suite/node_modules/.bin/nest" ] || [ ! -x "$REPO_ROOT/apps/web/node_modules/.bin/vite" ]; then
    warn "Thieu node_modules, chay pnpm install..."; (cd "$REPO_ROOT" && pnpm install) || die "pnpm install that bai"
  fi
  (cd "$REPO_ROOT/libs/common-node" && ./node_modules/.bin/tsc -p tsconfig.build.json) >"$LOG_DIR/common-node-build.log" 2>&1 \
    && ok "common-node da build" || { tail -5 "$LOG_DIR/common-node-build.log"; die "build common-node that bai"; }
  for pair in exam-suite:dist/services/exam-suite/src/main.js blockchain-suite:dist/services/blockchain-suite/src/main.js; do
    s="${pair%%:*}"; main="${pair#*:}"
    if [ -f "$REPO_ROOT/services/$s/$main" ]; then ok "$s da build"; else
      warn "Build $s..."; (cd "$REPO_ROOT/services/$s" && ./node_modules/.bin/nest build) && ok "$s build xong" || die "build $s that bai"
    fi
  done
else
  step "2/5 Bo qua build (--skip-build)"
fi

step "3/5 Cho may Du lieu (${DATA:-?})"
wait_tcp "$POSTGRES_HOST" "${POSTGRES_PORT:-5433}" postgres 200 || die "May Du lieu chua len. Chay machine-2-data.sh tren may do truoc."
wait_tcp "$M8" 29092 kafka 100 || warn "Kafka chua san sang (mot so tinh nang su kien se loi den khi may do len)"

step "4/5 Bat 10 thanh phan (Docker)"
bash "$NC_SH" p up -d 2>&1 | tail -14 || die "docker compose that bai"

step "5/5 Cho nen tang len + kiem tra"
wait_tcp 127.0.0.1 9999 eureka 100 || die "Eureka khong len (docker logs ioes-discovery-service)"
wait_tcp 127.0.0.1 8080 api-gateway 100 || warn "api-gateway chua len"
wait_tcp 127.0.0.1 3000 web 60 || warn "web chua len"
sleep 20
echo "  Dich vu da dang ky Eureka:"
curl -s -H 'Accept: application/json' http://127.0.0.1:9999/eureka/apps | python3 -c "
import sys, json
try:
    apps = json.load(sys.stdin)['applications']['application']
except Exception:
    print('    (chua doc duoc danh sach)'); sys.exit(0)
for a in apps:
    for i in a['instance']: print('    %-22s %s:%s %s' % (a['name'], i['ipAddr'], i['port']['\$'], i['status']))
"
step "XONG"
echo "  Web           : http://$SELF_IP:3000"
echo "  API gateway   : http://$SELF_IP:8080"
echo "  AI (/api/ai/**): can may AI chay va dang ky Eureka (machine-1-ai.sh --core-ip $SELF_IP)"
echo "  Kiem tra mang : bash scripts/check-connectivity.sh --ports"
echo "  Tat           : bash scripts/machines/machine-3-core.sh --stop"
