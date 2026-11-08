# Intent — Đăng nhập bằng WebAuthn (Passkey) cho IOES

- **Ngày:** 2026-11-08
- **Slug:** `webauthn-passkey-login`
- **Quy mô:** **L** (chạm `auth-service` + `apps/web` + schema DB + dependency mới)
- **Trạng thái:** Draft — chờ duyệt

## 1. Vấn đề

IOES hiện chỉ có **một** phương thức xác thực: email + mật khẩu.
`services/auth-service/src/main/java/com/ioes/auth/domain/service/AuthService.java:59-95` kiểm tra
BCrypt rồi phát JWT. Hệ quả trực tiếp trong `apps/web/src/pages/auth/LoginPage.tsx`:

- Mật khẩu bị lộ qua phishing, dùng lại lại, hay lộ qua credential stuffing.
- Người dùng phải nhớ mật khẩu cho mọi lần đăng nhập vào hệ thống thi cử.
- Không có bước xác thực thứ hai (MFA) — cột `mfa_enabled` trong
  `database/migrations/auth-service/V1__init_schema.sql:35` tồn tại nhưng **không có code nào dùng**.

WebAuthn (FIDO2 / Passkey) là chuẩn web được hỗ trợ native từ Chrome 67, Edge 18, Firefox 60,
Safari 14 (theo tài liệu WebAuthn4J Spring Security). Passkey là hình thức xác thực
public-key: khóa riêng nằm trong authenticator (Secure Enclave, TPM, hoặc khoá phần cứng),
server chỉ giữ public key — **mật khẩu không bao giờ rời khỏi thiết bị**.

## 2. Mục tiêu

1. Cho phép người dùng đăng nhập bằng **passkey** thay cho mật khẩu, song song với luồng
   email + mật khẩu hiện có (không phá vỡ người dùng cũ).
2. Cho phép người dùng **đăng ký** passkey từ trang hồ sơ, sau khi đã đăng nhập.
3. Lưu credential (public key + metadata) trong **DB của `auth-service`** — không đụng DB
   service khác, không foreign key chéo service.
4. Giữ đúng nguyên tắc kiến trúc hiện hành: hexagonal trong `auth-service`
   (`domain/` → `application/` → `infrastructure/` → `interfaces/`), frontend theo cấu trúc
   `apps/web/src/{pages,services,hooks}`.

## 3. Phạm vi (In scope)

| # | Hạng mục |
|---|---------|
| R1 | Đăng ký passkey (attestation ceremony) cho user đang đăng nhập |
| R2 | Đăng nhập bằng passkey (assertion ceremony), trả về đúng `AuthResponse` như `POST /login` |
| R3 | Liệt kê / xoá passkey của user hiện tại |
| R4 | UI đăng ký + quản lý passkey trong trang hồ sơ (tab Security) |
| R5 | Nút "Đăng nhập bằng passkey" trên trang Login |
| R6 | Bảng `webauthn_credentials` + migration Flyway |
| R7 | Challenge ceremony lưu ở Redis, TTL ngắn |

## 4. Ngoài phạm vi (Out of scope)

- **Passwordless hoàn toàn** (không còn mật khẩu) — user đã chốt giữ luồng cũ.
- **Discoverable credential / usernameless login** (đăng nhập không cần nhập email) —
  user đã chốt luồng hybrid, và luồng này cần user-handle mapping phức tạp hơn.
- **TOTP / MFA app** — chưa đụng tới `mfa_enabled`.
- **Syncing passkey giữa nhiều thiết bị** — do browser/Google Password Manager quản lý.
- **Conditional UI / autofill passkey** (`mediation: 'conditional'`) — có thể thêm sau.
- **Passkey cho tổ chức ngoài (relying party ID riêng)** — IOES dùng `rpId` theo domain.

## 5. Ràng buộc (Constraints)

- **Không đổi kiến trúc** — không thêm service, không đổi contract của service khác.
- **Không sửa luồng `POST /login` hiện có** — passkey là endpoint mới, cạnh tranh.
- **Dependency:** thêm `com.webauthn4j:webauthn4j-core` vào `auth-service`
  (jar đã có sẵn trong `~/.m2` ở bản `0.29.1.RELEASE`, resolve được với Spring Boot 3.3 /
  Jackson 2.17.1, **không** kéo theo Kotlin runtime).
- **Frontend:** thêm `@simplewebauthn/browser` (0 dependency, có type defs).
- **Database:** migration `V2__add_webauthn_credentials.sql` trong
  `services/auth-service/src/main/resources/db/migration/`.
- **WebAuthn chỉ chạy trong Secure Context** — `localhost` được miễn, production phải HTTPS.

## 6. Rủi ro

| Rủi ro | Mức | Giảm thiểu |
|--------|-----|-------------|
| Attestation từ authenticator kém → verify fail | TB | Chỉ nhận `attestation: none` (user đã chốt), bỏ qua kiểm tra trust chain |
| Credential bị clone (synced passkey) | TB | Dùng `signCount` + `backupEligible/backupState`; ghi cảnh báo khi backup |
| RP ID / origin sai → browser từ chối | TB | Cấu hình `rpId` + `origin` từ env, không hardcode |
| Challenge tái sử dụng (replay) | TB | Lưu challenge 1 lần trong Redis, TTL 5 phút, xoá sau khi verify |
| Redis sập → không đăng nhập được bằng passkey | TB | Fail-closed rõ ràng; luồng mật khẩu vẫn chạy |
| Chưa có HTTPS ở môi trường staging | TB | Ghi rõ trong spec, dùng `localhost` khi dev |

## 7. Open questions

- [ ] **[TBD]** `rpId` và `origin` lấy từ biến môi trường nào — đề xuất
      `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN`, mặc định `localhost` / `http://localhost:8080`.
- [ ] **[TBD]** Có cần giới hạn số passkey tối đa mỗi user không (ví dụ 10)? Đề xuất có.
- [ ] **[TBD]** Tên hiển thị passkey do user tự nhập hay sinh tự động từ UA? Đề xuất: sinh tự
      động (`Chrome trên macOS`), user có thể sửa sau.

## 8. Traceability

- Business rule nguồn: `BR-AUTH-01` (đăng nhập bằng email + mật khẩu) — giữ nguyên.
- `BR-AUTH-07` (đăng nhập bằng passkey) — **mới**, đề xuất thêm vào `BA_DOCUMENT.md`.
- Chi tiết kỹ thuật: `docs/03-development/specs/2026-11-08-webauthn-passkey-login-spec.md`
- Kế hoạch triển khai: `docs/03-development/plans/2026-11-08-webauthn-passkey-login.md`
