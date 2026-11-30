# Phân công chạy IOES trên nhiều máy

> **Đang dùng bản 3 máy (AI / Dữ liệu / Lõi)?** Làm theo [HUONG-DAN-CAI-DAT.md](HUONG-DAN-CAI-DAT.md): mỗi máy một lệnh `scripts/machines/machine-N-*.sh`. IP và trạng thái các máy: [THONG-TIN-MAY.md](THONG-TIN-MAY.md).

> Cách nối các máy khác mạng (Tailscale), kiểm tra và xử lý sự cố: [KET-NOI-MANG.md](KET-NOI-MANG.md).
>
> Chỉ có 3 máy? Xem mục "Chế độ 3 máy" trong [compose/README.md](compose/README.md) (máy A = hạ tầng, B = nền tảng + gateway + web, C = ứng dụng + AI).

Mỗi người giữ **1 máy**, chạy **tối đa 2 thành phần**. Các máy khác mạng nên nối với nhau bằng Tailscale.

| Máy | Người phụ trách | Chạy | Cần cài |
|---|---|---|---|
| M7 | ........ | `postgres redis` | Docker |
| M8 | ........ | `mongodb kafka` | Docker |
| M9 | ........ | `dgraph minio` | Docker |
| M1 | ........ | `discovery config-server` | Java 17 |
| M2 | ........ | `api-gateway auth-service` | Java 17 |
| M4 | ........ | `content-service analytics-service` | Java 17 |
| M5 | ........ | `exam-suite blockchain-suite` | Node ≥ 20, pnpm |
| M6 | ........ | `ai-gateway ml-worker` | Node ≥ 20, pnpm, Python 3.11 (máy mạnh nhất) |
| M3 | ........ | `web notification-service` | Java 17, Node ≥ 20, pnpm |

**Thứ tự bật:** M7, M8, M9 → M1 → M2 → M4, M5, M6 → M3.
Bật sai thứ tự không hỏng, chỉ phải chờ lâu hơn (script tự chờ phần nó cần).

## Việc mỗi người làm

1. Cài Tailscale, đăng nhập cùng tailnet do người điều phối mời:
   `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`
   Gửi IP của máy mình (`tailscale ip -4`) cho người điều phối. Kiểm tra bằng `bash scripts/check-connectivity.sh` (chi tiết ở KET-NOI-MANG.md).
2. Lấy code nhánh `feature/PROJ-webauthn-passkey-login` về máy.
3. `cp .env.example .env`. **Mật khẩu trong `.env` phải giống nhau trên mọi máy** (dùng bản của người điều phối).
4. `cp deploy/multi-node/env.node.example .env.node`, điền bảng IP M1..M9 do người điều phối gửi.
   **Chỉ đổi dòng `SELF_IP` thành IP máy mình.**
5. Build theo thành phần của mình (M7, M8, M9 bỏ qua bước này):
   - Java (M1, M2, M3, M4): build jar của service mình chạy, ví dụ `mvn -pl services/<tên> -am package -DskipTests`.
   - Node (M3, M5, M6): `pnpm install`, nếu `dist/` bị root sở hữu thì `sudo chown -R $USER dist`.
   - ml-worker (M6): `cd services/ai-suite/ml-worker && python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps`.
6. Riêng **M4**: `echo "<IP của M8> mongodb" | sudo tee -a /etc/hosts`.
7. Chạy máy mình, theo thứ tự bật ở trên. Có hai cách, chọn một:
   - **Docker Compose (khuyến nghị)**: `bash scripts/node-compose.sh m<số> up -d`, dừng bằng `down`, xem log bằng `logs -f`.
     File riêng từng máy nằm ở `deploy/multi-node/compose/` (M1–M6 chỉ chạy trên Linux).
   - **Chạy trực tiếp**: `bash scripts/run-node.sh <thành phần> <thành phần>`, dừng bằng `--stop`, log ở `.local-logs/`.

## Người điều phối

- Tạo tailnet, mời mọi người, thu IP rồi gửi lại bảng M1..M9.
- Gửi `.env` chung (mật khẩu), và nhớ build lại jar api-gateway sau khi lấy code mới.
- Lưu ý: nếu mở web bằng IP Tailscale thì passkey/WebAuthn không chạy (cần HTTPS và domain khớp); đăng nhập thường vẫn dùng được.
