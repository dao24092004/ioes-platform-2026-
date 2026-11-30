# Kết nối mạng giữa các máy (không chung mạng)

Các máy nằm ở mạng khác nhau (khác nhà, khác ISP, sau NAT) nên **không thể** gọi nhau bằng IP LAN và cũng không
dùng được mạng nội bộ của Docker giữa các máy. Giải pháp: nối chúng vào **một mạng ảo chung bằng Tailscale**.
Mỗi máy có thêm một IP dạng `100.x.y.z`, các máy gọi nhau qua IP đó như trong cùng LAN. Lưu lượng được mã hóa, không cần
mở port trên router.

Áp dụng cho cả chế độ 3 máy (A/B/C) lẫn 9 máy (M1..M9): cả hai đều dùng cùng cơ chế này.

## 1. Thiết lập (làm một lần)

**Người điều phối** (một người):

1. Tạo tài khoản Tailscale (đăng nhập bằng Google/GitHub/Microsoft), vào https://login.tailscale.com/admin/machines.
2. Nếu các máy thuộc **nhiều người khác nhau**: mời họ vào cùng tailnet (Admin console → Users → Invite users). Các máy phải
   cùng một tailnet thì mới thấy nhau. (Tính năng "Share node" cũng có nhưng bị giới hạn hơn, không khuyến nghị.)

**Trên mỗi máy** (A, B, C):

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up            # mở link in ra, đăng nhập đúng tailnet
tailscale ip -4              # ghi lại IP 100.x.y.z của máy này
```

Sau đó điền 3 IP vào `.env.node` (xem `env.node.3machines.example`): `A=`, `B=`, `C=`, rồi **mỗi máy chỉ đổi dòng `SELF_IP`**
thành IP của chính nó. Dùng IP trực tiếp, không dựa vào MagicDNS, để tránh lỗi phân giải tên.

## 2. Kiểm tra kết nối

```bash
bash scripts/check-connectivity.sh            # Tailscale + ping các máy còn lại
bash scripts/check-connectivity.sh --ports    # thêm: kiểm tra từng cổng dịch vụ (chạy sau khi các máy kia đã bật)
```

Script đọc `.env.node`, cảnh báo nếu `SELF_IP` khác IP Tailscale thật, và cho biết đường truyền là `direct`
(nối thẳng, nhanh) hay `relay` (qua máy chủ trung gian của Tailscale, chậm hơn). Có thể kiểm tra tay:

```bash
tailscale status                   # danh sách máy, direct hay relay
tailscale ping 100.64.0.2          # độ trễ thật tới máy B
```

## 3. Cổng mỗi máy cần mở cho máy khác

| Máy | Cổng (TCP) | Ai gọi tới |
|---|---|---|
| **A** hạ tầng | 5433 postgres, 6379 redis, 27017 mongodb, 29092 kafka, 18080 dgraph, 9002 minio | B, C |
| **B** nền tảng | 9999 eureka, 8888 config-server, 8080 gateway, 9000 auth, 9009 notification, 3000 web | C (và người dùng cuối vào 3000, 8080) |
| **C** ứng dụng | 9001 content, 9004 analytics, 9005 exam, 9200 blockchain, 9100 ai-gateway | B (gateway định tuyến, web proxy WebSocket tới 9005). ml-worker (9101) chỉ được gọi trong nội bộ máy C |

Mặc định một tailnet cho phép mọi máy gọi mọi cổng của nhau, nên **không cần làm gì thêm** để chạy được.
Các cổng hạ tầng ở máy A chỉ được publish vào IP Tailscale của máy A (không ra internet), nhờ `docker-compose.multinode.yml`
và các file `m7`–`m9`.

## 4. Giới hạn truy cập (khuyến nghị nếu dùng thật)

Mặc định mọi máy trong tailnet vào được mọi thứ, kể cả Postgres. Để siết lại, gắn tag cho máy và đặt ACL
(Admin console → Access controls). Ví dụ, chỉnh theo nhu cầu:

```jsonc
{
  "tagOwners": {
    "tag:ioes-a": ["autogroup:admin"],
    "tag:ioes-b": ["autogroup:admin"],
    "tag:ioes-c": ["autogroup:admin"],
  },
  "acls": [
    // B và C được vào hạ tầng dữ liệu của A
    {"action": "accept", "src": ["tag:ioes-b", "tag:ioes-c"],
     "dst": ["tag:ioes-a:5433,6379,27017,29092,18080,9002"]},
    // C gọi Eureka, Config Server, gateway, auth, notification ở B
    {"action": "accept", "src": ["tag:ioes-c"],
     "dst": ["tag:ioes-b:9999,8888,8080,9000,9009"]},
    // B (gateway, web) gọi các service ở C
    {"action": "accept", "src": ["tag:ioes-b"],
     "dst": ["tag:ioes-c:9001,9004,9005,9200,9100"]},
    // người dùng trong tailnet vào web và gateway
    {"action": "accept", "src": ["autogroup:member"],
     "dst": ["tag:ioes-b:3000,8080"]},
  ],
}
```

Gắn tag khi đăng nhập: `sudo tailscale up --advertise-tags=tag:ioes-a` (đổi `a` thành `b`/`c` theo máy).
Sau khi bật ACL, chạy lại `check-connectivity.sh --ports` để chắc chắn không chặn nhầm.
Ví dụ này **chưa được thử**; nếu ACL sai bạn sẽ bị mất kết nối, nên sửa từng bước và dùng nút "Preview" trong Admin console.

## 5. Xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `ping` không được | Máy kia chưa `tailscale up`, khác tailnet, hoặc đã tắt | `tailscale status` ở cả hai máy; kiểm tra Admin console |
| Ping được nhưng cổng đóng | Dịch vụ chưa chạy, hoặc ACL chặn | Bật dịch vụ trước; xem `docker ps`; xem lại ACL |
| Ping được, vẫn không vào được dù dịch vụ chạy | Tường lửa trên máy đích (ufw) | `sudo ufw allow in on tailscale0` |
| Container máy A không lên: `cannot assign requested address` | Docker bind cổng vào IP Tailscale khi Tailscale **chưa chạy** (thường gặp sau khi khởi động lại máy) | Đảm bảo `tailscale up` xong rồi chạy lại `bash scripts/node-compose.sh a up -d` |
| Kafka client treo hoặc báo lỗi kết nối | `advertised.listeners` sai | Đã đặt = IP Tailscale máy A; kiểm tra `SELF_IP` trên máy A đúng IP thật |
| content-service báo không phân giải được `mongodb` | Thiếu alias | File M4 đã có `extra_hosts`; nếu chạy native thì thêm `<IP máy A> mongodb` vào `/etc/hosts` |
| Gateway trả 503 cho một service | Service đăng ký Eureka bằng IP sai | Kiểm tra `SELF_IP`; xem `http://<IP máy B>:9999` thấy `ipAddr` đúng IP Tailscale chưa |
| Chậm rõ rệt | Đường truyền là `relay` thay vì `direct` | `tailscale status`; thử mở UDP 41641 hoặc để Tailscale tự dò đường (NAT traversal) |

**Thứ tự khởi động sau khi reboot:** Tailscale trước, Docker sau. Nếu Docker khởi động trước, container có `restart: unless-stopped`
có thể thất bại khi bind IP Tailscale; chạy lại `up -d` là xong. Nếu cần tự động, cho dịch vụ docker chạy sau `tailscaled`
(systemd drop-in `After=tailscaled.service`).

## 6. Phương án khác (nếu không dùng được Tailscale)

- **WireGuard thủ công**: cùng nguyên lý, nhưng tự quản lý khóa và cần ít nhất một máy có IP công khai làm điểm nối. Phức tạp hơn nhiều.
- **Mở cổng công khai + TLS**: không khuyến nghị, phải bật TLS/xác thực cho Kafka, Postgres, Mongo, Redis và allowlist IP.
- **Tunnel HTTP (ngrok, Cloudflare)**: chỉ hợp để đưa **web** ra cho người dùng ngoài tailnet
  (repo đã có `scripts/ngrok-mobile-access.sh`). Không dùng cho Kafka, Postgres vì chúng không phải HTTP.

## 7. Giới hạn của tài liệu này

- Máy phát triển hiện tại **chưa cài Tailscale**, nên toàn bộ phần mạng ở đây **chưa được thử qua mạng thật**. Phần kiểm chứng đã làm
  (Eureka, Config Server, Postgres, Redis, gateway chạy bằng compose) đều chạy trên cùng một máy với địa chỉ `127.0.0.1`.
- Mỗi cuộc gọi DB và Kafka giữa các máy đi qua internet nên chậm hơn LAN; chưa đo độ trễ thực tế.
- Giới hạn gói miễn phí và chính sách của Tailscale (số máy, số người dùng) chưa được kiểm tra; hãy xem trang của Tailscale trước khi dùng lâu dài.
