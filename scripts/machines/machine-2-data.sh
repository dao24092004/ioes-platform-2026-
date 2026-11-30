#!/usr/bin/env bash
# ============================================
# MÁY 2 — DỮ LIỆU. Chạy MỘT LẦN là xong:
#
#   Lần đầu : bash scripts/machines/machine-2-data.sh --ai-ip <IP> --data-ip <IP> --core-ip <IP>
#   Lần sau : bash scripts/machines/machine-2-data.sh
#             bash scripts/machines/machine-2-data.sh --status | --stop
#
# Gồm (Docker): postgres, redis, mongodb, kafka(+zookeeper), dgraph, minio.
# IP là IP Tailscale của 3 máy (tailscale ip -4). Script tự đặt SELF_IP của máy này.
# Chỉ cần Docker, chạy được cả khi máy khác chưa bật.
# ============================================
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
parse_args "$@"

step "Chuan bi cau hinh"
need_cmd docker "Cai Docker: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || die "Docker daemon chua chay (hoac user chua thuoc nhom docker)."
ensure_env
ensure_node_env
command -v tailscale >/dev/null 2>&1 || warn "Chua cai Tailscale: cac may khac se khong noi toi duoc may nay"

NC_SH="$REPO_ROOT/scripts/node-compose.sh"
if [ "$ACTION" = stop ];   then step "Tat may du lieu (giu du lieu)"; bash "$NC_SH" a stop 2>&1 | tail -12; exit 0; fi
if [ "$ACTION" = status ]; then step "Trang thai may du lieu"; bash "$NC_SH" a ps; exit 0; fi

step "Bat postgres, redis, mongodb, kafka, dgraph, minio"
bash "$NC_SH" a up -d 2>&1 | tail -15 || die "docker compose that bai"

step "Cho cac dich vu healthy (kafka co the mat ~1-2 phut)"
FAIL=0
for c in ioes-postgres ioes-redis ioes-mongodb ioes-zookeeper ioes-kafka ioes-dgraph-alpha ioes-minio; do
  s=""
  for i in $(seq 1 60); do
    s=$(docker inspect -f '{{.State.Health.Status}}' "$c" 2>/dev/null); [ "$s" = healthy ] && break; sleep 5
  done
  [ "$s" = healthy ] && ok "$c healthy" || { err "$c: ${s:-khong ton tai} (xem: docker logs $c)"; FAIL=1; }
done

step "XONG"
echo "  Cac cong (chi mo tren IP Tailscale $SELF_IP): postgres 5433, redis 6379, mongodb 27017, kafka 29092, dgraph 18080, minio 9002"
echo "  Tiep theo: chay machine-3-core.sh tren may Loi (neu may AI chua len thi chay machine-1-ai.sh truoc)"
echo "  Kiem tra mang: bash scripts/check-connectivity.sh --ports"
[ "$FAIL" = 0 ] || { echo "  Co dich vu chua healthy, xem log o tren."; exit 1; }
