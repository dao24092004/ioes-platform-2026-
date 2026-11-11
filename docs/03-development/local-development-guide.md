# Hướng dẫn chạy toàn bộ dự án IOES (Local Development)

> Tài liệu này thay thế phần "Cách chạy services" cũ trong `README.md` (phần cũ
> còn sót đường dẫn `AiProject` và lệnh `mvn install` ở root — repo hiện tại
> **không có** `pom.xml` ở root, mỗi service có `mvnw` riêng).
>
> Mọi lệnh trong tài liệu này đã được chạy thật và verify trên môi trường
> local (2026-11-11): **12/12 service UP, 35/35 API smoke test PASS**.

---

## 1. Tổng quan kiến trúc

IOES gồm 2 tầng tách biệt:

```
┌─────────────────────────────────────────────────────────────┐
│  TẦNG 1 — INFRASTRUCTURE (Docker Compose)                   │
│  PostgreSQL · Redis · MongoDB · Kafka · Zookeeper          │
│  MinIO/RustFS · Milvus · Dgraph · Prometheus · Grafana      │
│  Jaeger · MailHog · Kafka UI · PgAdmin · Redis Commander    │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│  TẦNG 2 — APPLICATION (chạy trên host, ngoài Docker)        │
│                                                             │
│  Java (Spring Boot 3.3)      Node.js (NestJS 10)            │
│  ├ discovery-service :9999  ├ exam-suite        :9005      │
│  ├ config-server     :8888  ├ blockchain-suite  :9200      │
│  ├ api-gateway       :8080  └ ai-gateway       :9100      │
│  ├ auth-service      :9000                                  │
│  ├ content-service   :9001  Python (FastAPI)               │
│  ├ analytics-service :9004  └ ml-worker        :9101        │
│  └ notification-svc  :9009                                  │
│                                                             │
│  Frontend: apps/web (React 18 + Vite)              :3000    │
└─────────────────────────────────────────────────────────────┘
```

**Tại sao app chạy ngoài Docker?** Spring Cloud Config Server + Eureka yêu cầu
service đăng ký bằng hostname nội bộ; chạy app trên host giúp debug/log đọc
trực tiếp, hot-reload frontend còn nhanh hơn nhiều so với rebuild image.

---

## 2. Yêu cầu hệ thống

| Tool | Phiên bản | Ghi chú |
|---|---|---|
| Docker | ≥ 24.x + Compose v2 | Bắt buộc cho tầng infra |
| Node.js | ≥ 20.x | `node -v` |
| pnpm | ≥ 9.x | `npm i -g pnpm` |
| Java | 17.x (Temurin) | `java -version` — compile target 17 |
| Python | 3.11.x | Cho `ml-worker` |
| Maven | ≥ 3.9.x | Hoặc dùng `./mvnw` có sẵn trong mỗi service |

Kiểm tra nhanh trước khi bắt đầu:

```bash
docker --version && docker compose version
node -v && pnpm -v && java -version && python3 --version
```

---

## 3. Chạy lần đầu (một lần duy nhất)

### 3.1. Chuẩn bị `.env`

```bash
cd /home/minhdao/projects/team/ioes-platform-2026-
cp .env.example .env
```

`.env` là nguồn cấu hình duy nhất cho **cả** script `run-local-stack.sh` lẫn
các service. Các biến quan trọng cần kiểm tra lại:

| Biến | Giá trị mặc định local | Ý nghĩa |
|---|---|---|
| `POSTGRES_PORT` | `5433` | Postgres host → `localhost:5433` (không phải 5432) |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:29092` | Kafka ngoài container |
| `DGRAPH_URL` | `http://localhost:18081` | Dgraph GraphQL endpoint |
| `MINIO_ENDPOINT` | `http://localhost:9002` | RustFS/MinIO API |
| `ML_WORKER_PORT` | `9101` | Port FastAPI ml-worker |
| `JWT_SECRET` | — | **Bắt buộc đổi** khi deploy, local để mặc định |

### 3.2. Cài dependency cho từng service

```bash
# Node.js
for d in libs/common-node services/exam-suite services/blockchain-suite services/ai-suite/api-gateway apps/web; do
  (cd "$d" && pnpm install)
done

# Python (ml-worker)
cd services/ai-suite/ml-worker
python3.11 -m venv .venv
.venv/bin/pip install -e . --no-deps
```

### 3.3. Build Java services

Không có `pom.xml` ở root — build **từng service**:

```bash
for s in discovery-service config-server api-gateway auth-service \
         content-service analytics-service notification-service; do
  (cd "services/$s" && mvn -q package -DskipTests)
done
```

Kết quả: `services/<name>/target/<name>-1.0.0.jar`.

### 3.4. `infrastructure/docker-compose.override.yml` (local-only)

File này **không được commit** (`.gitignore:228`). Nội dung hiện tại đã sửa 4
vấn đề môi trường dev:

1. Dgraph đổi port `18080` → `18081` (tránh đụng `brs-backend` của máy dev) —
   dùng `!override` vì Compose mặc định *gộp* danh sách `ports` chứ không thay thế.
2. `minio/minio` đã bị Docker Hub gỡ → thay bằng `rustfs/rustfs` (S3-compatible).
3. `minio-init` dùng `amazon/aws-cli` thay cho `minio/mc` (repo `mc` đã bị xóa).
4. Grafana nới memory limit `256M` → `512M` (tránh OOM-kill).

Nếu clone repo mới mà thiếu file này, copy lại từ máy dev hoặc tạo tối thiểu:

```yaml
services:
  dgraph-alpha:
    ports: !override
      - "18081:8080"
      - "9080:9080"
      - "8000:8000"
```

---

## 4. Chạy toàn bộ dự án

### 4.0. ⭐ Cách nhanh nhất — 1 lệnh

```bash
cd /home/minhdao/projects/team/ioes-platform-2026-
bash scripts/run-all.sh
```

Script tự làm hết 8 bước: kiểm tra prerequisites → tạo `.env` → bật
Docker infra → tạo database → build → khởi động 12 service + frontend →
health check → smoke test. Xong sẽ in:

```
╔══════════════════════════════════════════════════════╗
║  ✓ TOAN BO DU AN DANG CHAY THANH CONG                 ║
╚══════════════════════════════════════════════════════╝
```

Mở **http://localhost:3000** là dùng được.

```bash
bash scripts/run-all.sh --skip-build   # bỏ build (đã build rồi)
bash scripts/run-all.sh --no-test      # không chạy smoke test
bash scripts/run-all.sh --status       # chỉ xem trạng thái hiện tại
bash scripts/run-all.sh --stop         # dừng tất cả (app + Docker)
```

> Toàn bộ quy trình mất **~2 phút** từ lúc bắt đầu đến khi app sẵn sàng
> (đã đo thật: 125s từ số 0, gồm cả thời gian chờ Eureka đồng bộ).

### 4.1. Chạy từng bước thủ công

### 4.1. Bước 1 — Khởi động infrastructure

```bash
cd /home/minhdao/projects/team/ioes-platform-2026-
make docker-up
# tương đương: cd infrastructure && docker compose up -d
```

Chờ ~20–40 giây cho container healthy:

```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

Kiểm tra Postgres đã sẵn sàng:

```bash
docker exec ioes-postgres pg_isready -U ioes
```

### 4.2. Bước 2 — Tạo database + extensions

```bash
make db-init
```

Tạo 7 database riêng (`ioes_auth`, `ioes_content`, `ioes_exam`,
`ioes_analytics`, `ioes_blockchain`, `ioes_notification`, `ioes_ai`) + user
`ioes` + extension `pgcrypto`/`uuid-ossp`.

> Migrations (Flyway) tự chạy khi service khởi động — không cần `make migrate`
> (target `migrate` trong Makefile hiện là **no-op**, chỉ in log).

### 4.3. Bước 3 — Khởi động toàn bộ application

```bash
cd /home/minhdao/projects/team/ioes-platform-2026-
./scripts/run-local-stack.sh
```

Script tự động, **đúng thứ tự**:

1. `discovery-service` :9999 → chờ port lên
2. `config-server` :8888 → chờ port lên
3. `api-gateway` :8080
4. `auth-service` :9000, `content-service` :9001, `notification-service` :9009,
   `analytics-service` :9004
5. Build `libs/common-node` (tsc) → build + chạy `exam-suite` :9005,
   `blockchain-suite` :9200, `ai-gateway` :9100
6. `ml-worker` :9101 (qua `.venv`)
7. `apps/web` (Vite) :3000

Log của mỗi service nằm ở `.local-logs/<service>.log`, PID ở
`.local-logs/<service>.pid`.

**Dừng toàn bộ:**

```bash
./scripts/run-local-stack.sh --stop
```

> `--stop` kill theo PID file **và** theo port (`9999 8888 8080 9000 9001 9004
> 9005 9009 9200 9100 9101 3000`) — nên dừng được cả service chạy tay.

### 4.4. Bước 4 — Kiểm tra

```bash
make health-check
```

Output mẫu (đã chạy thật 2026-11-11):

```
  [APPLICATION SERVICES]
  API Gateway        (:8080)          ✓ UP  HTTP 401 (protected)
  Discovery/Eureka   (:9999)          ✓ UP
  ...
  [INFRASTRUCTURE]
  PostgreSQL  (:5433)                 ✓ UP
  ...
  Tất cả dịch vụ đang hoạt động bình thường.
```

> **Lưu ý:** `make health-check` gọi `scripts/health-check.sh` — script này coi
> HTTP 401/403 là **UP** (4 service có security filter chặn `/actuator/health`)
> và so khớp `"status":"ok"` (lowercase) cho các service NestJS.
> Đừng dùng `grep -q "UP"` thủ công — sẽ báo DOWN giả.

Smoke test toàn diện (35 endpoint qua gateway):

```bash
./scripts/api-smoke-test.sh
```

Kết quả tham chiếu (đã chạy thật 2026-11-11):

```
============================================
 KET QUA:  PASS=35  FAIL=0
============================================
```

---

## 5. Bảng port đầy đủ

### 5.1. Application (host)

| Service | Cổng | Stack | Health endpoint |
|---|---|---|---|
| discovery-service (Eureka) | 9999 | Java | `GET /actuator/health` |
| config-server | 8888 | Java | `GET /actuator/health` |
| api-gateway | 8080 | Java | `GET /actuator/health` (cần token) |
| auth-service | 9000 | Java | `GET /actuator/health` |
| content-service | 9001 | Java | `GET /actuator/health` |
| analytics-service | 9004 | Java | `GET /actuator/health` |
| notification-service | 9009 | Java | `GET /actuator/health` |
| exam-suite | 9005 | Node.js | `GET /health` |
| blockchain-suite | 9200 | Node.js | `GET /health` |
| ai-gateway | 9100 | Node.js | `GET /health` |
| ml-worker | 9101 | Python | `GET /health` |
| web (frontend) | 3000 | React/Vite | `GET /` |

> Lưu ý: `api-gateway`, `auth-service`, `content-service`,
> `notification-service` trả **401/403** cho `/actuator/health` — đây là hành
> vi đúng (security filter chặn actuator), **không** phải service chết.
> Dùng `make health-check` hoặc smoke test để xác nhận.

### 5.2. Infrastructure (Docker)

| Service | Host port | Ghi chú |
|---|---|---|
| PostgreSQL | 5433 | 7 DB riêng |
| Redis | 6379 | |
| MongoDB | 27017 | replica set `rs0` |
| Kafka | 9092 (internal), 29092 (external) | dùng `29092` từ host |
| Zookeeper | 2181 | |
| MinIO / RustFS | 9002 (API), 9011 (Console) | console `http://localhost:9011` |
| Milvus | 19530 | |
| Dgraph alpha | 18081 (GraphQL), 9080 (gRPC), 8000 (Ratel UI) | |
| Dgraph zero | 5080 | |
| Prometheus | 9090 | |
| Grafana | 3001 | admin/admin |
| Jaeger | 16686 | |
| Kafka UI | 8081 | |
| Kafka Connect | 8089 | |
| MailHog | 1025 (SMTP), 8025 (web UI) | |
| PgAdmin | 5050 | |
| Redis Commander | 8082 | |
| Mongo Express | 8083 | |

---

## 6. Truy cập

| Mục đích | URL |
|---|---|
| **Frontend (app chính)** | http://localhost:3000 |
| **Trang đăng nhập** | http://localhost:3000/auth/login |
| API Gateway | http://localhost:8080 |
| Eureka dashboard | http://localhost:9999 |
| Grafana | http://localhost:3001 |
| Jaeger | http://localhost:16686 |
| Kafka UI | http://localhost:8081 |
| MailHog (email test) | http://localhost:8025 |
| MinIO/RustFS console | http://localhost:9011 |
| Dgraph Ratel UI | http://localhost:8000 |
| PgAdmin | http://localhost:5050 |

Frontend gọi API qua `http://localhost:8080` — xem cấu hình trong
`apps/web/src/config/env.ts`.

---

## 6.1. Tài khoản đăng nhập

Seed tự động bởi Flyway khi auth-service khởi động lần đầu
(`services/auth-service/src/main/resources/db/migration/V1__init_schema.sql`).

**Mật khẩu chung: `Test@123`**

| Email | Role | Trang sau đăng nhập | Ghi chú |
|---|---|---|---|
| `admin@ioes.com` | super_admin | `/admin` | Full quyền |
| `admin2@ioes.com` | admin | `/admin` | |
| `instructor@ioes.com` | instructor | `/instructor` | |
| `instructor2@ioes.com` | instructor | `/instructor` | |
| `student@ioes.com` | student | `/student` | |
| `student2@ioes.com` | student | `/student` | |
| `demo@ioes.com` | student | `/student` | |
| `guest@ioes.com` | guest | `/` | Không có route riêng |
| `student3@ioes.com` | student | — | **Chưa verify email → bị chặn** |
| `suspended@ioes.com` | student | — | **Bị đình chỉ → bị chặn** |

Hai tài khoản cuối trả `403 "Account is not active"` — đúng thiết kế, dùng để
kiểm tra luồng block.

Trang login có 4 nút quick-login (chỉ hiện ở `import.meta.env.DEV`) điền sẵn
Super Admin / Admin / Instructor / Student.

### Lấy token thủ công

```bash
TOKEN=$(curl -s -X POST http://localhost:8080/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@ioes.com","password":"Test@123"}' \
  | python3 -c "import sys,json; print((json.load(sys.stdin)['data'])['accessToken'])")

curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/auth/me
```

> Access token hết hạn sau **900 giây (15 phút)**. Refresh token hạn 7 ngày —
> dùng `POST /api/auth/refresh` để lấy token mới.

---

## 7. Chạy từng service riêng lẻ (dev mode)

Khi cần debug 1 service, dừng stack rồi chạy service đó ở chế độ watch:

```bash
./scripts/run-local-stack.sh --stop
```

### Java (hot reload không có, nhưng log trực tiếp)

```bash
cd services/auth-service && ./mvnw spring-boot:run
```

### Node.js (watch mode)

```bash
cd services/exam-suite && pnpm start:dev
cd services/blockchain-suite && pnpm start:dev
```

> `exam-suite` dùng path alias `@ioes/common-node` → `libs/common-node/src`.
> `pnpm start:dev` cần `tsconfig-paths`; nếu lỗi, build lib trước:
> `cd libs/common-node && ./node_modules/.bin/tsc -p tsconfig.build.json`

### Python

```bash
cd services/ai-suite/ml-worker
.venv/bin/python -m uvicorn ml_worker.main:app --reload --port 9101
```

### Frontend

```bash
cd apps/web && pnpm dev
```

---

## 8. Xử lý sự cố

| Triệu chứng | Nguyên nhân | Cách sửa |
|---|---|---|
| `docker compose up -d` abort với "container ioes-kafka is unhealthy" | Kafka cold-start cần ~60s, healthcheck không có `start_period` | `run-all.sh` tự retry 3 lần — nếu chạy tay thì chạy lại lần 2 |
| API trả **500** ngay sau khi start | Gateway chưa refresh Eureka registry (`lb://` chưa có instance) | Chờ ~30s, hoặc dùng `run-all.sh` (đã có bước chờ route) |
| API trả **401** khi gọi tay | Gateway chặn request không có `Authorization: Bearer` | Lấy token qua `/api/auth/login` rồi gửi header (xem mục 6.1) |
| API trả **403** cho `/api/notifications/stats` | Endpoint này đếm toàn bộ bảng → chỉ admin/super_admin | Đúng thiết kế, dùng tài khoản admin |
| API trả **503** "Unable to find instance" | Service chưa đăng ký Eureka | Kiểm tra http://localhost:9999/eureka/apps |
| `make health-check` báo DOWN nhưng app vẫn chạy | Health check cũ dùng `grep -q "UP"` | Đã sửa — dùng `scripts/health-check.sh` (nhận 401/403 là UP) |
| `EADDRINUSE :9005` | Service cũ còn chạy | `./scripts/run-local-stack.sh --stop` rồi chạy lại |
| `connect ECONNREFUSED 127.0.0.1:5433` | Postgres container chưa sẵn sàng | `make docker-up` + đợi `pg_isready` OK |
| `connect ECONNREFUSED 127.0.0.1:29092` | Kafka chưa healthy | `docker ps` xem `ioes-kafka`, đợi `healthy` |
| `KHONG co jar, bo qua` | Chưa build service | `cd services/<name> && mvn -q package -DskipTests` |
| `THIEU venv` cho ml-worker | Chưa tạo venv | `python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps` |
| `Cannot GET /actuator/health` (exam-suite) | Endpoint của NestJS là `/health` | Dùng `GET /health` |
| `403` khi gọi actuator của Java service | Security filter chặn | Bình thường — dùng `make health-check` |
| Eureka không route `lb://blockchain-suite` | Chưa đăng ký Eureka | `blockchain-suite` đã tự đăng ký qua `EurekaService`; kiểm tra http://localhost:9999/eureka/apps |
| Dgraph `connection refused` | Port sai (18080 vs 18081) | Kiểm tra `DGRAPH_URL` trong `.env` khớp `docker-compose.override.yml` |

### Reset sạch

```bash
./scripts/run-local-stack.sh --stop
make docker-down          # giữ volume
make docker-clean         # XOÁ TOÀN BỘ DỮ LIỆU (cần xác nhận)
make docker-up && make db-init && ./scripts/run-local-stack.sh
```

---

## 9. Script liên quan

| Script | Mục đích |
|---|---|
| `scripts/run-all.sh` | **⭐ Chạy toàn bộ dự án bằng 1 lệnh** (8 bước) |
| `scripts/run-local-stack.sh` | Khởi động/dừng application (dùng bởi `run-all.sh`) |
| `scripts/health-check.sh` | Health check 12 app service + 6 container infra |
| `scripts/api-smoke-test.sh` | Smoke test 35 endpoint qua gateway |
| `scripts/run-unit-tests.sh` | Chạy unit test cho exam-suite, blockchain-suite, common-node |
| `scripts/render-test-report.py` | Sinh báo cáo test (PNG/PDF) |
| `scripts/render-test-flow-diagrams.py` | Sinh 8 sơ đồ luồng Graphviz |

---

## 10. Tài liệu liên quan

- `README.md` — tổng quan hệ thống, kiến trúc, ports
- `docs/02-architecture/service-boundaries.md` — ranh giới service
- `docs/04-operations/configuration-guide.md` — cấu hình môi trường
- `docs/04-operations/known-issues/` — lỗi đã biết + bản vá
- `docs/03-development/testing-strategy.md` — chiến lược test
- `docs/03-development/testing-reports/` — báo cáo unit test đã sinh
