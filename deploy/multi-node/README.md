# Triển khai đa máy — tối đa 2 thành phần mỗi máy

Các máy khác mạng nên nối bằng **Tailscale** (hướng dẫn đầy đủ và xử lý sự cố: [KET-NOI-MANG.md](KET-NOI-MANG.md)) (hoặc WireGuard): mỗi máy có IP `100.x.y.z`,
gọi nhau như cùng LAN, traffic mã hóa, không mở port ra internet.

Hệ thống có 18 thành phần, chia 9 máy, mỗi máy 2 thành phần
(script từ chối nếu chọn quá 2; đổi bằng `IOES_MAX_UNITS`).

| Máy | Lệnh chạy |
|---|---|
| M1 | `bash scripts/run-node.sh discovery config-server` |
| M2 | `bash scripts/run-node.sh api-gateway auth-service` |
| M3 | `bash scripts/run-node.sh web notification-service` |
| M4 | `bash scripts/run-node.sh content-service analytics-service` |
| M5 | `bash scripts/run-node.sh exam-suite blockchain-suite` |
| M6 | `bash scripts/run-node.sh ai-gateway ml-worker` |
| M7 | `bash scripts/run-node.sh postgres redis` |
| M8 | `bash scripts/run-node.sh mongodb kafka` |
| M9 | `bash scripts/run-node.sh dgraph minio` |

Thứ tự bật: **M7, M8, M9 (hạ tầng) → M1 → M2 → M4, M5, M6 → M3**.
Mỗi script tự chờ phần nó phụ thuộc (Eureka, Config Server, Postgres, gateway) nên bật sai thứ tự chỉ làm nó chờ lâu.
Dừng: thêm `--stop`. Không đủ 9 máy: gộp theo ý, nhưng mỗi máy vẫn tối đa 2 (ghép các thành phần nhẹ như discovery, config-server, notification, web).
`ml-worker` nặng nhất, nên để máy có CPU/GPU mạnh nhất.

## Các bước

1. **Mọi máy**: cài Tailscale, đăng nhập cùng tailnet, lấy IP bằng `tailscale ip -4`.
2. **Mọi máy**: `cp .env.example .env` (mật khẩu giống nhau trên các máy), rồi
   `cp deploy/multi-node/env.node.example .env.node`, điền IP M1..M9. Mỗi máy chỉ đổi `SELF_IP`.
3. **Máy chạy ứng dụng (M1–M6)**: build sẵn jar/dist như khi chạy local. M7–M9 chỉ cần Docker.
4. **Mongo alias** (M4, nơi chạy `content-service`): replica set khai báo member là `mongodb:27017`, nên thêm
   `echo "<IP của M8> mongodb" | sudo tee -a /etc/hosts`.
5. Chạy lần lượt theo thứ tự trên.

## Cơ chế đã xử lý

- **Kafka**: `infrastructure/docker-compose.multinode.yml` đặt `advertised.listeners` = IP Tailscale của máy kafka.
  Nếu để `localhost:29092`, client ở máy khác nhận địa chỉ này rồi tự kết nối ngược vào chính nó.
- **Eureka / Config Server**: script đặt `EUREKA_CLIENT_SERVICEURL_DEFAULTZONE`, `SPRING_CLOUD_CONFIG_URI`,
  `EUREKA_INSTANCE_IPADDRESS` (đăng ký bằng IP Tailscale). Service Node dùng `EUREKA_SERVER_URL`, `HOST_IP`, `EUREKA_*_URL`.
- **Gateway → exam-suite**: route từng hardcode `localhost:9005`, nay đọc `EXAM_SERVICE_URL` (cần build lại jar api-gateway).
- **Web**: dev server proxy tới `VITE_PROXY_API_TARGET` / `VITE_PROXY_WS_TARGET`, script tự đặt.
- Cổng DB chỉ bind vào IP Tailscale của máy chứa nó, không lộ ra internet.

## Giới hạn

- Độ trễ internet: mỗi query DB qua mạng chậm hơn LAN nhiều; có thể thấy API chậm rõ.
- M1 (Eureka/Config) hoặc M7 (Postgres) sập thì hầu hết hệ thống ngừng.
- Eureka port của exam-suite cố định 9005; đổi port thì sửa `EUREKA_*_URL` trong `run-node.sh`.
- Đổi mật khẩu mặc định trong `.env.example` trước khi dùng thật. Có thể siết thêm bằng Tailscale ACL.
