# SPEC — Chặn enumeration & rò rỉ credentialId ở luồng passkey

- **Ngày:** 2026-11-14
- **Trạng thái:** Draft (chờ duyệt)
- **Phạm vi:** `auth-service` (Java) + `apps/web` (React)
- **Bắt nguồn:** `tests/security/penetration/passkey/README.md` — mục 6 (Tấn công 5)

---

## 1. Vấn đề

`POST /api/auth/webauthn/login/options` nhận `email` và trả về **HTTP 200 + danh
sách `allowCredentials`** nếu user tồn tại và đã có passkey; **HTTP 401** nếu
user không tồn tại hoặc chưa có passkey.

Hệ quả (đã kiểm chứng bằng script `demo-enumeration-credential-leak.sh`):

| Trường hợp | HTTP | Body |
|---|---|---|
| `student@ioes.com` (có passkey) | **200** | `allowCredentials` = 5 credentialId thô |
| `student2@ioes.com` (tồn tại, chưa có passkey) | 401 | `Invalid email or passkey` |
| `ghost@nowhere.io` (không tồn tại) | 401 | `Invalid email or passkey` |

1. **Enumeration (MEDIUM).** Kẻ tấn công dò email và biết chính xác tài khoản
   nào đã bật passkey. Endpoint mật khẩu `POST /api/auth/login` trả 401
   **giống hệt** cho cả hai trường hợp (`AuthService.java:63`) ⇒ passkey
   endpoint đang yếu hơn endpoint mật khẩu.
2. **Rò `credentialId` (LOW).** `credentialId` vốn không phải bí mật, nhưng trả
   về cho bất kỳ ai biết email biến nó thành **device fingerprint**: số thiết
   bị đã đăng ký + loại authenticator (`internal` / `hybrid` / `usb`).
3. **Thiếu rate limit (MEDIUM).** 200 request liên tiếp ⇒ 200 key challenge mới
   trong Redis (TTL 5 phút), HTTP vẫn 200 (không có 429). Không có rate limit
   ở api-gateway lẫn auth-service.

## 2. Mục tiêu

| ID | Mục tiêu |
|---|---|
| **G-1** | `/webauthn/login/options` không được phân biệt được tài khoản nào tồn tại / có passkey. |
| **G-2** | Response không chứa `credentialId` thô của bất kỳ ai. |
| **G-3** | Giới hạn tần suất gọi các endpoint public của WebAuthn. |
| **G-4** | Không phá vỡ luồng đăng nhập passkey đang hoạt động. |

## 3. Ràng buộc (không nằm trong phạm vi lần này)

- **Không** đổi kiến trúc, **không** thêm service.
- **Không** sửa luồng đăng **ký** passkey (giữ nguyên `excludeCredentials`).
- **Không** thay đổi `POST /api/auth/login` (luồng mật khẩu).
- **Không** triển khai `verifyEmail` — vấn đề riêng, không liên quan.

---

## 4. Giải pháp — chuyển sang Discoverable Credential (modalidade "usernameless")

Theo đặc tả WebAuthn Level 2/3 và khuyến nghị FIDO2 cho passkey đồng bộ
đa thiết bị: **client không gửi `email`**. Server trả `allowCredentials: []`
và `userHandle` (user id) được authenticator trả về trong assertion.

### 4.1. R-1 — `POST /webauthn/login/options` không nhận email

- **Request:** không có body hoặc body rỗng `{}`.
- **Response (200, luôn):**
  ```json
  {
    "success": true,
    "message": "Login options generated",
    "data": {
      "challenge": "<base64url 32 bytes>",
      "timeout": 60000,
      "rpId": "visceromotor-microsporic-adonis.ngrok-free.dev",
      "allowCredentials": [],
      "userVerification": "preferred"
    }
  }
  ```
- **Không** có nhánh nào trả 401 dựa trên email. Endpoint **luôn** trả 200.

**Hệ quả an toàn:** server không còn biết "ai đang đăng nhập" cho tới khi
assertion về. Không có oracle ⇒ không enumeration.

**Đánh đổi:** trình duyệt sẽ hiển thị hộp thoại chọn passkey (nếu thiết bị có
nhiều passkey) thay vì tự động lọc theo email. Đây là hành vi chuẩn của
"sign in with a passkey" trên Google/Apple/Microsoft.

### 4.2. R-2 — `POST /webauthn/login` xác định user từ `userHandle`

- `userHandle` **bắt buộc** (discoverable credential luôn có user handle).
- Server dùng `userHandle` → tìm `userId` → kiểm tra user active/locked →
  kiểm tra `credentialId` có thuộc user đó không → verify chữ ký.
- Sai `userHandle` ⇒ 401 với thông điệp chung `Invalid email or passkey`
  (không rò trạng thái).

**Quyết định (DEC-1):** tra cứu user theo `userHandle` **không** dùng
`credentialId` làm khoá chính. Lý do: `credentialId` là public identifier —
dùng nó làm khoá tra cứu sẽ biến nó thành thứ mang ý nghĩa xác thực.
`userHandle` là UUID user, không chứa PII, và browser trả về nó **chỉ** khi
authenticator thực sự giữ private key.

### 4.3. R-3 — Rate limit bằng Redis token bucket

Áp dụng cho **mọi** endpoint public của WebAuthn:

| Endpoint | Bucket | Hành vi khi vượt |
|---|---|---|
| `POST /webauthn/login/options` | 20 req / 60s / IP | 429 |
| `POST /webauthn/login` | 20 req / 60s / IP | 429 |

- Dùng Redis `INCR` + `EXPIRE` (fixed window đơn giản, đủ cho môi trường dev).
- Key: `webauthn:ratelimit:<purpose>:<ip>`.
- Trả **429** kèm header `Retry-After` (giây còn lại của window).
- **Fail-open**: nếu Redis lỗi ⇒ cho qua (không chặn người dùng hợp lệ khi
  hạ tầng lỗi). Ghi log WARN.

**Lý do fail-open:** rate limit là biện pháp phụ. Nếu Redis chết mà ta
fail-closed, mọi người dùng không đăng nhập được passkey — sự cố lớn hơn rủi
ro enumeration.

### 4.4. R-4 — Tương thích ngược (transition)

`POST /webauthn/login/options` nhận `email` **nếu có** nhưng **bỏ qua** nó:
- Không dùng email để tra cứu user.
- Không trả `allowCredentials` dù email có hợp lệ.
- Luôn trả 200 với `allowCredentials: []`.

Nhờ vậy frontend cũ (đã deploy) vẫn gửi `email` và **không** gặp lỗi 400 —
nó chỉ nhận `allowCredentials: []` và browser sẽ hiển thị hộp thoại chọn
passkey. Frontend mới sẽ không gửi email.

**Quyết định (DEC-2):** giữ `email` là field optional trong DTO thay vì xoá
hẳn, để không phá vỡ client đang chạy. Sẽ gỡ ở đợt sau (deprecation).

### 4.5. R-5 — Frontend đăng nhập passkey không cần email

- `webauthnApi.loginOptions()` không còn tham số `email`.
- `useLoginWithPasskey.signInWithPasskey()` không cần email.
- `LoginPage.handlePasskeyLogin()` không yêu cầu nhập email trước.
- Thông điệp i18n `auth.passkey.loginRequiresEmail` bị bỏ (không còn dùng).

### 4.6. R-6 — Đăng ký passkey phải tạo **discoverable credential**

Để R-1/R-2 hoạt động, credential phải là **discoverable** (resident key),
nếu không authenticator sẽ không trả `userHandle`.

Hiện tại `WebAuthnCryptoAdapter.createRegistrationOptions()` đặt:

```java
"authenticatorSelection", Map.of(
        "residentKey", "preferred",
        "requireResidentKey", false,
        "userVerification", "preferred")
```

⇒ Đổi thành:

```java
"authenticatorSelection", Map.of(
        "residentKey", "required",
        "requireResidentKey", true,
        "userVerification", "preferred")
```

**Quyết định (DEC-3):** đổi sang `required`. Credential cũ đã đăng ký với
`residentKey: preferred` vẫn dùng được cho luồng cũ, nhưng **không** đảm bảo
trả `userHandle` nếu authenticator đã lưu dạng non-resident. Hệ quả: người
dùng có passkey cũ sẽ phải **đăng ký lại** một passkey mới để dùng được luồng
discoverable.

⇒ Vì vậy luồng login phải **chấp nhận cả hai**: nếu assertion **không** có
`userHandle`, server fallback sang tra cứu theo `credentialId` (như hiện tại).
Cả hai nhánh đều cuối cùng verify chữ ký bằng public key của credential đó —
nên **không** có lỗ hổng: `credentialId` vẫn phải khớp với chữ ký hợp lệ.

**Ràng buộc bảo mật của nhánh fallback:** tra cứu theo `credentialId` phải
trả về credential thuộc đúng user mà `userHandle` khai báo (nếu có). Nếu
`userHandle` có mà không khớp credential ⇒ 401.

---

## 5. Traceability

| Requirement | Nguồn | Test chứng minh |
|---|---|---|
| R-1 | G-1 | `WebAuthnControllerIntegrationTest.should_Return200_When_LoginOptionsCalledWithoutEmail` |
| R-1 | G-1 | `WebAuthnControllerIntegrationTest.should_NotLeak_WhetherUserHasPasskey` |
| R-2 | G-2 | `WebAuthnControllerIntegrationTest.should_ReturnEmptyAllowCredentials` |
| R-3 | G-3 | `WebAuthnRateLimiterTest.should_Return429_When_ExceedingLimit` |
| R-3 | G-3 | `WebAuthnRateLimiterTest.should_FailOpen_When_RedisUnavailable` |
| R-4 | G-1 | `WebAuthnControllerIntegrationTest.should_IgnoreEmail_When_ProvidedForCompatibility` |
| R-5 | G-4 | `usePasskeys.test.tsx` — hook đăng nhập không cần email |
| R-6 | G-4 | `WebAuthnCeremonyRoundTripTest` — residentKey required |
| R-2/R-6 | G-2 | `demo-enumeration-credential-leak.sh` — chạy lại, phải không còn lộ |

## 6. Đề xuất triển khai

| Bước | Nội dung | Rollback |
|---|---|---|
| 1 | Rate limit (R-3) — không đổi contract | tắt qua env |
| 2 | `allowCredentials: []` + bỏ tra cứu email (R-1, R-2) | revert commit |
| 3 | `residentKey: required` (R-6) | revert commit |
| 4 | Frontend không gửi email (R-5) | revert commit |

Bước 2 và 3 nên đi cùng nhau — nếu chỉ làm bước 2 mà chưa làm bước 3 thì
credential cũ (non-resident) sẽ không trả `userHandle` ⇒ cần nhánh fallback
(R-6) để không làm hỏng người dùng hiện tại.

## 7. Open questions

- **[TBD]** Có giữ endpoint mới `POST /webauthn/login/discoverable/options` và
  deprecate endpoint cũ, hay đổi tại chỗ? — *Chọn: đổi tại chỗ, endpoint còn
  dùng bởi 1 frontend duy nhất, không có client ngoài repo.*
- **[TBD]** Rate limit có nên tính theo IP hay theo email? — *Chọn: theo IP,
  vì sau R-1 server không biết email trước khi assert.*
