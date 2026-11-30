# Docker Compose riêng cho từng máy

Mỗi máy một file, mỗi file tối đa 2 thành phần (xem [PHAN-CONG.md](../PHAN-CONG.md)).

| Máy | File | Thành phần |
|---|---|---|
| M1 | `m1-discovery-config.yml` | discovery-service, config-server |
| M2 | `m2-gateway-auth.yml` | api-gateway, auth-service |
| M3 | `m3-web-notification.yml` | web (Vite dev), notification-service |
| M4 | `m4-content-analytics.yml` | content-service, analytics-service |
| M5 | `m5-exam-blockchain.yml` | exam-suite, blockchain-suite |
| M6 | `m6-ai.yml` | ai-gateway (ml-worker chạy native) |
| M7 | `m7-postgres-redis.yml` | postgres, redis |
| M8 | `m8-mongodb-kafka.yml` | mongodb, kafka (+ zookeeper) |
| M9 | `m9-dgraph-minio.yml` | dgraph, minio (rustfs) |

## Cách chạy

Luôn chạy qua launcher, không gọi `docker compose -f` trực tiếp (launcher nạp `.env` + `.env.node`
để nội suy `${...}` và đặt `HOST_UID/HOST_GID`):

```bash
cp .env.example .env
cp deploy/multi-node/env.node.example .env.node     # điền IP M1..M9, đổi SELF_IP theo máy
bash scripts/node-compose.sh m7 up -d
bash scripts/node-compose.sh m7 logs -f
bash scripts/node-compose.sh m7 down                # thêm -v để xóa cả dữ liệu
bash scripts/node-compose.sh m2 config              # xem file đã nội suy (có lộ giá trị .env, đừng dán lên chat)
```

Thứ tự bật: M7, M8, M9 → M1 → M2 → M4, M5, M6 → M3. Mỗi service ứng dụng tự chờ Eureka, Config Server
và Postgres (vòng lặp `/dev/tcp`) nên bật sai thứ tự chỉ phải chờ, cộng với `restart: unless-stopped`.

## Cách đóng gói (M1–M6) và hệ quả

Không build image mới. Container dùng image runtime có sẵn và **mount jar/dist đã build trên máy** (chỉ đọc):

- Java: `eclipse-temurin:17-jre`, mount `services/<tên>/target`. Cần `mvn package` trước.
- Node: `node:20-bookworm-slim`, mount cả repo. Cần `pnpm install` và build `dist/` + `libs/common-node` trước.
- `network_mode: host` để IP Tailscale của máy dùng trực tiếp, Eureka đăng ký đúng IP.
- Chạy bằng uid/gid của bạn để không sinh file root trong repo.

Hệ quả: **M1–M6 chỉ chạy trên Linux** (host network và `node_modules` glibc đã cài sẵn). M7–M9 dùng cổng publish nên chạy được ở mọi nơi có Docker.
Không dùng các Dockerfile cũ trong `services/*`: bản Java tham chiếu `services/common-library` không tồn tại,
content-service và analytics-service không có Dockerfile.

## Điều chỉnh cho máy yếu

Đặt trong `.env.node` (có mặc định):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `JAVA_OPTS` | `-Xms128m -Xmx512m` | Heap mỗi JVM |
| `NODE_HEAP_MB` | `384` | Heap mỗi tiến trình Node |
| `KAFKA_HEAP_OPTS` | `-Xms256m -Xmx512m` | Heap Kafka |

Mỗi container còn có giới hạn bộ nhớ riêng (512M–1G) trong file compose.

## Chi tiết cần biết

- **M4** có `extra_hosts: mongodb=<M8>` thay cho việc sửa `/etc/hosts` (replica set khai báo member là `mongodb:27017`).
- **M6**: ml-worker không nằm trong compose vì `.venv` trỏ tới Python của máy chủ; chạy bằng `bash scripts/run-node.sh ml-worker`.
- **M9** tạo thêm bucket `ioes-questions` và `ioes-temp` (compose gốc chỉ tạo 3 bucket), vì exam-suite cấu hình dùng hai bucket này.
- **M3** chạy Vite dev server (không phải bản build nginx) để proxy tới gateway và WebSocket của exam-suite.

## Đã kiểm chứng và chưa

- Đã chạy thật (địa chỉ đặt `127.0.0.1` trên một máy): **M1** (Eureka và Config Server trả HTTP 200), **M7** (Postgres và Redis healthy),
  **M2** (api-gateway và auth-service đăng ký Eureka với đúng `ipAddr` đã đặt). `extra_hosts` kết hợp host network cũng đã thử.
- Mới chỉ kiểm tra cú pháp (`docker compose config`) cho cả 9 file, **chưa chạy**: M3, M4, M5, M6, M8, M9.
  Chưa thử qua mạng Tailscale thật giữa các máy.

## Chế độ 3 máy

> Bản 3 máy mới nhất (AI / Dữ liệu / Lõi, mỗi máy một script chạy một lần) nằm ở [../HUONG-DAN-CAI-DAT.md](../HUONG-DAN-CAI-DAT.md). Các nhóm A/B/C dưới đây là cách chia khác.

> **Các máy không chung mạng?** Cần nối chúng bằng Tailscale trước: xem [../KET-NOI-MANG.md](../KET-NOI-MANG.md) (cài đặt, kiểm tra, ACL, xử lý sự cố).

Khi chỉ có 3 máy, gộp các file trên bằng `include` (thư mục `3-machines/`), mỗi máy 6 thành phần:

| Máy | Lệnh | Thành phần | Gộp từ |
|---|---|---|---|
| A | `bash scripts/node-compose.sh a up -d` | postgres, redis, mongodb, kafka (+zookeeper), dgraph, minio | M7 + M8 + M9 |
| B | `bash scripts/node-compose.sh b up -d` | discovery, config-server, api-gateway, auth-service, notification-service, web | M1 + M2 + M3 |
| C | `bash scripts/node-compose.sh c up -d` | content-service, analytics-service, exam-suite, blockchain-suite, ai-gateway | M4 + M5 + M6 |

Cách chia: A giữ toàn bộ dữ liệu (nặng nhất về RAM, ít CPU), B là nền tảng và cổng vào, C là phần tính toán nghiệp vụ và AI.
ml-worker vẫn chạy native trên máy C: `IOES_MAX_UNITS=6 bash scripts/run-node.sh ml-worker`.

Thứ tự bật: **A → B → C**. Dùng `deploy/multi-node/env.node.3machines.example` làm `.env.node` (chỉ 3 IP thật `A`, `B`, `C`,
mỗi máy đổi `SELF_IP`). Không cần đổi gì trong các file compose.

Chạy không dùng Docker: `IOES_MAX_UNITS=6 bash scripts/run-node.sh <các thành phần>`.

Đã chạy thật máy B (6 thành phần, kèm postgres và redis của máy A, địa chỉ `127.0.0.1`): cả 4 service Java đăng ký Eureka với đúng `ipAddr`,
Vite trả HTTP 200, gateway sống (401 vì cần xác thực). Bộ nhớ đo được của 6 container máy B khoảng 1,6 GB.
**Chưa chạy** máy A đầy đủ (mongodb, kafka, dgraph, minio) và máy C; chưa kiểm tra Vite proxy tới gateway và chưa thử qua Tailscale thật.
