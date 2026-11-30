# Thông tin các máy trong hệ thống

Cập nhật: 2026-11-30. Điền IP của Máy 2 và Máy 3 vào bảng khi hai người kia gửi lại (`tailscale ip -4` trên máy của họ).
Cách cài và chạy từng máy: [HUONG-DAN-CAI-DAT.md](HUONG-DAN-CAI-DAT.md). Kết nối mạng: [KET-NOI-MANG.md](KET-NOI-MANG.md).

| Máy | Vai trò | Người phụ trách | IP Tailscale | Trạng thái |
|---|---|---|---|---|
| **1 — AI** | ml-worker, ai-gateway, Milvus, Postgres (lịch sử chat) | chủ dự án | `100.117.244.92` | Đã cài Tailscale, đã chạy (chế độ độc lập) |
| **2 — Dữ liệu** | postgres, redis, mongodb, kafka, dgraph, minio | _chưa có_ | _chưa có_ | Chưa cài |
| **3 — Lõi** | nền tảng, gateway, web, ứng dụng nghiệp vụ | _chưa có_ | _chưa có_ | Chưa cài |

## Máy 1 — AI

- Hệ điều hành: Linux (Ubuntu), Tailscale 1.104.7.
- Cổng:

  | Cổng | Thành phần | Truy cập |
  |---|---|---|
  | 9100 | ai-gateway | Nghe trên mọi giao diện, nên máy khác trong tailnet gọi được qua `100.117.244.92:9100` |
  | 9101 | ml-worker | Chỉ `127.0.0.1` (nội bộ máy) |
  | 19530 | Milvus | Chỉ `127.0.0.1` |
  | 5433 | Postgres (ioes_ai) | Chỉ `127.0.0.1` |

- Chế độ hiện tại: **độc lập**, ai-gateway chưa đăng ký Eureka vì chưa có Máy 3. Chạy lại với đủ 3 IP khi Máy 3 đã lên (xem bên dưới).
- Học liệu đã nạp: 2292 đoạn (96 tài liệu). RAM đo được khoảng 1,8 GB.
- Đã kiểm tra: chatbot RAG trả lời có nguồn, `/chat` trả HTTP 201 và lưu lịch sử vào Postgres, ai-gateway nghe được trên IP Tailscale (từ chính máy này).
- **Chưa kiểm tra:** gọi từ Máy 2 hoặc Máy 3 qua Tailscale, vì chúng chưa vào tailnet.
- Chấm thi và giám sát thi bằng AI đang **tạm dừng** (exam-suite dùng bản mock).

## Lệnh cho các máy (đã điền IP Máy 1)

Thay `<IP_MAY2>` và `<IP_MAY3>` bằng IP Tailscale của hai máy còn lại.

```bash
# Máy 2 (Dữ liệu)
bash scripts/machines/machine-2-data.sh --ai-ip 100.117.244.92 --data-ip <IP_MAY2> --core-ip <IP_MAY3>

# Máy 3 (Lõi)
bash scripts/machines/machine-3-core.sh --ai-ip 100.117.244.92 --data-ip <IP_MAY2> --core-ip <IP_MAY3>

# Máy 1 (chạy lại sau khi Máy 3 đã lên, để ai-gateway đăng ký Eureka)
bash scripts/machines/machine-1-ai.sh --ai-ip 100.117.244.92 --data-ip <IP_MAY2> --core-ip <IP_MAY3>
```

Thứ tự bật: Máy 1 (đã chạy) → Máy 2 → Máy 3 → chạy lại Máy 1.
