# Hướng dẫn cài và chạy IOES trên 3 máy

Dành cho người được nhờ chạy một máy trong hệ thống. Mỗi máy chỉ cần **một lệnh**, script tự lo phần còn lại.

**Địa chỉ IP hiện tại của các máy và trạng thái từng máy:** xem [THONG-TIN-MAY.md](THONG-TIN-MAY.md).

## 1. Ba máy và việc của từng máy

| Máy | Vai trò | Chạy gì | Lệnh |
|---|---|---|---|
| **1 — AI** | Phần AI (chatbot RAG, sinh câu hỏi). **Chạy trước.** | Milvus, Postgres (lịch sử chat), ml-worker, ai-gateway | `bash scripts/machines/machine-1-ai.sh` |
| **2 — Dữ liệu** | Cơ sở dữ liệu cho cả hệ thống | postgres, redis, mongodb, kafka, dgraph, minio | `bash scripts/machines/machine-2-data.sh` |
| **3 — Lõi** | Nền tảng, cổng vào, web, nghiệp vụ | discovery, config-server, api-gateway, auth, notification, web, content, analytics, exam-suite, blockchain-suite | `bash scripts/machines/machine-3-core.sh` |

Thứ tự bật: **Máy 1 → Máy 2 → Máy 3**, sau đó chạy lại Máy 1 một lần để nối vào hệ thống (mục 5).
Máy 1 chạy **độc lập** được, không cần hai máy kia, nên bật được ngay để thử phần AI.

**Phạm vi hiện tại:** chấm thi và giám sát thi trực tuyến bằng AI đang **tạm dừng** (exam-suite dùng bản mock, không gọi ml-worker).
Phần AI đang hoạt động là chatbot hỏi đáp học liệu (RAG) và sinh câu hỏi.

## 2. Chuẩn bị chung (cả 3 máy)

1. **Hệ điều hành:** Linux. Máy 3 bắt buộc Linux (dùng host network). Máy 1 và 2 cần Docker.
2. **Cài Docker:** https://docs.docker.com/engine/install/ rồi thêm user vào nhóm docker (`sudo usermod -aG docker $USER`, đăng nhập lại).
3. **Cài Tailscale** để các máy khác mạng nhìn thấy nhau, và lấy IP:
   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up            # đăng nhập đúng tailnet do người điều phối mời
   tailscale ip -4              # ghi lại IP 100.x.y.z của máy này
   ```
4. **Lấy code** (nhánh do người điều phối cho) và vào thư mục dự án.
5. Gom 3 địa chỉ IP Tailscale của 3 máy, gọi tắt là `IP_AI`, `IP_DATA`, `IP_CORE`.

Không cần gửi file `.env` cho nhau: script tự tạo `.env` từ `.env.example` (mật khẩu mặc định giống nhau trên mọi máy).
Chỉ **Máy 1** cần khóa LLM (`ANTHROPIC_API_KEY` trong `.env`), các máy khác không cần.

Chi tiết nối mạng, kiểm tra và xử lý sự cố: [KET-NOI-MANG.md](KET-NOI-MANG.md).

## 3. Máy 1 — AI (người điều phối, chạy trước)

Yêu cầu thêm: Node.js ≥ 20, `pnpm install` đã chạy, venv của ml-worker
(`cd services/ai-suite/ml-worker && python3.11 -m venv .venv && .venv/bin/pip install -e . --no-deps`), `ANTHROPIC_API_KEY` trong `.env`.

```bash
bash scripts/machines/machine-1-ai.sh
```

Script tự làm: bật Milvus và Postgres, áp dụng bảng chat, nạp học liệu vào Milvus (lần đầu khoảng 3 phút), bật ml-worker và ai-gateway,
rồi **tự gọi thử** chatbot. Thấy `✓ ml-worker RAG: OK` và `✓ ai-gateway /chat tra HTTP 201` là xong. Lần chạy sau chỉ mất khoảng nửa phút.

```bash
bash scripts/machines/machine-1-ai.sh --status    # xem trạng thái
bash scripts/machines/machine-1-ai.sh --stop      # tắt (giữ dữ liệu)
```

Tùy chọn máy yếu: `AI_THREADS=2 bash scripts/machines/machine-1-ai.sh` (giảm số luồng CPU của mô hình nhúng).
RAM đo được: ml-worker khoảng 1,1 GB, ai-gateway khoảng 150 MB, 4 container Docker khoảng 0,55 GB, tổng khoảng **1,8 GB**.

## 4. Máy 2 — Dữ liệu, rồi Máy 3 — Lõi

**Máy 2** (chỉ cần Docker). Lần đầu truyền 3 IP, các lần sau không cần:

```bash
bash scripts/machines/machine-2-data.sh --ai-ip IP_AI --data-ip IP_DATA --core-ip IP_CORE
```

Script bật 6 thành phần dữ liệu và chờ tất cả healthy (Kafka có thể mất 1–2 phút).

**Máy 3** (cần Java 17, Maven, Node ≥ 20, pnpm để build lần đầu, có thể mất 10–20 phút):

```bash
bash scripts/machines/machine-3-core.sh --ai-ip IP_AI --data-ip IP_DATA --core-ip IP_CORE
```

Script tự build phần còn thiếu, tự **chờ Máy 2 lên**, bật 10 thành phần, rồi in danh sách service đã đăng ký Eureka.
Đã build sẵn thì thêm `--skip-build` cho nhanh.

## 5. Nối Máy 1 vào hệ thống

Khi Máy 3 đã lên, chạy lại trên **Máy 1** kèm địa chỉ máy Lõi:

```bash
bash scripts/machines/machine-1-ai.sh --ai-ip IP_AI --data-ip IP_DATA --core-ip IP_CORE
```

Lần này script thấy Eureka của Máy 3 nên chuyển sang **chế độ kết nối**: ai-gateway đăng ký Eureka bằng IP Tailscale của Máy 1,
và api-gateway (Máy 3) định tuyến `/api/ai/**` sang đó.

## 6. Kiểm tra toàn hệ thống

```bash
bash scripts/check-connectivity.sh --ports      # chạy trên bất kỳ máy nào: ping + kiểm tra từng cổng
```

- Web: `http://IP_CORE:3000`
- API gateway: `http://IP_CORE:8080`
- Eureka (danh sách service đã đăng ký): `http://IP_CORE:9999`

## 7. Sự cố thường gặp

| Triệu chứng | Cách xử lý |
|---|---|
| `Lan dau chay can 3 dia chi Tailscale` | Chạy lại với đủ `--ai-ip --data-ip --core-ip` |
| `Khong biet IP may nay` | Chưa `tailscale up`; hoặc thêm `--self-ip <IP máy này>` |
| Container Máy 2 không lên: `cannot assign requested address` | Tailscale chưa chạy khi Docker bind cổng; `sudo tailscale up` rồi chạy lại lệnh |
| Máy 3 đứng ở "Cho may Du lieu" | Máy 2 chưa lên hoặc chưa nhìn thấy nhau: `bash scripts/check-connectivity.sh` |
| Máy 1 báo `LLM_PROVIDER=anthropic nhung ANTHROPIC_API_KEY ... trong` | Điền khóa vào `.env` của Máy 1 |
| Máy 1 báo thiếu venv của ml-worker | Tạo venv theo mục 3 |
| `/api/ai/**` trả 503 | Chưa làm bước 5, hoặc ai-gateway chưa đăng ký Eureka: xem `http://IP_CORE:9999` |
| Một lệnh `docker` báo permission denied | User chưa thuộc nhóm docker (mục 2) |

Log của các tiến trình trên Máy 1 nằm ở `.local-logs/` (ml-worker.log, ai-gateway.log). Log container: `docker logs <tên>`.

## 8. Lưu ý bảo mật

- ai-gateway tin header `X-User-Id` do api-gateway chèn vào. Ai gọi thẳng cổng 9100 của Máy 1 và tự đặt header này thì mạo danh được người dùng.
  Vì vậy chỉ để Máy 1 nằm trong tailnet, và nên giới hạn bằng ACL chỉ cho Máy 3 gọi vào cổng 9100 (xem KET-NOI-MANG.md mục 4).
- Mật khẩu mặc định trong `.env.example` chỉ phù hợp cho thử nghiệm trong mạng riêng Tailscale. Đừng mở các cổng ra internet.

## 9. Đã kiểm chứng và chưa

Máy 1 đã được chạy thật trên một máy (độc lập và cả chế độ kết nối với Eureka giả lập): RAG trả lời đúng có nguồn, `/chat` lưu lịch sử vào Postgres,
chạy lại không làm gì thừa, `--stop` dừng sạch. ai-gateway đăng ký Eureka đúng IP của máy mình.

**Chưa chạy thật:** `machine-2-data.sh` và `machine-3-core.sh` mới được kiểm tra cú pháp, thông báo lỗi, và danh sách thành phần
(từng phần compose của chúng đã chạy thật riêng lẻ ở các lần thử trước, nhưng chưa cả hai script trọn vẹn). Chưa thử trên 3 máy thật qua Tailscale,
chưa đo RAM Máy 2 và Máy 3.
