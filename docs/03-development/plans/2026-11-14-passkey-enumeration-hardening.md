# PLAN — Chặn enumeration & rò rỉ credentialId ở luồng passkey

- **Spec:** `docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md`
- **Nhánh:** `feature/PROJ-webauthn-passkey-login` (đang làm)
- **Quy mô:** L (>8 file, ≥2 service, đổi contract) ⇒ đã có SPEC, PLAN này là điều kiện cho IMPLEMENT.

---

## Task 1 — Rate limit Redis cho endpoint public WebAuthn (R-3)

| | |
|---|---|
| **Requirement** | R-3 |
| **File tạo/sửa** | `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/ratelimit/WebAuthnRateLimiter.java` (mới)<br>`services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/ratelimit/WebAuthnRateLimitFilter.java` (mới)<br>`services/auth-service/src/main/java/com/ioes/auth/config/SecurityConfig.java` (sửa — đăng ký filter)<br>`services/auth-service/src/main/resources/application.yml` (sửa — thêm `webauthn.rate-limit.*`) |
| **Test** | `services/auth-service/src/test/java/com/ioes/auth/infrastructure/security/ratelimit/WebAuthnRateLimiterTest.java` (mới)<br>TC-3.1 `should_AllowRequest_When_UnderLimit`<br>TC-3.2 `should_Return429_When_ExceedingLimit`<br>TC-3.3 `should_FailOpen_When_RedisUnavailable` |

**Ghi chú triển khai:** dùng `StringRedisTemplate` + `INCR`/`EXPIRE`. Filter chạy
trước `JwtAuthenticationFilter`, chỉ áp cho `/webauthn/login/options` và
`/webauthn/login`. Không chặn `/webauthn/register/**` và `/webauthn/credentials/**`
(cần token ⇒ đã có lớp bảo vệ khác).

---

## Task 2 — `beginAuthentication` không tra cứu email (R-1, R-2)

| | |
|---|---|
| **Requirement** | R-1, R-2, R-4 |
| **File tạo/sửa** | `services/auth-service/src/main/java/com/ioes/auth/domain/service/WebAuthnService.java` (sửa)<br>`services/auth-service/src/main/java/com/ioes/auth/domain/port/in/WebAuthnUseCase.java` (sửa — chữ ký `beginAuthentication()`)<br>`services/auth-service/src/main/java/com/ioes/auth/interfaces/rest/controller/WebAuthnController.java` (sửa)<br>`services/auth-service/src/main/java/com/ioes/auth/interfaces/rest/dto/WebAuthnLoginOptionsRequest.java` (sửa — `email` thành optional)<br>`services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCryptoAdapter.java` (sửa — `allowCredentials` rỗng) |
| **Test** | `services/auth-service/src/test/java/com/ioes/auth/interfaces/rest/controller/WebAuthnControllerIntegrationTest.java` (sửa)<br>TC-1.1 `should_Return200_When_LoginOptionsCalledWithoutEmail`<br>TC-1.2 `should_NotLeak_WhetherUserHasPasskey`<br>TC-2.1 `should_ReturnEmptyAllowCredentials`<br>TC-4.1 `should_IgnoreEmail_When_ProvidedForCompatibility` |

**Ghi chú triển khai:**
- `beginAuthentication()` không còn nhận email ⇒ không còn `userRepositoryPort.findByEmail`
  trong nhánh này.
- `allowCredentials` trả `[]`. `createAuthenticationOptions()` vẫn nhận danh sách
  rỗng — không cần đổi chữ ký adapter, chỉ đổi nơi gọi.
- Challenge payload cho authentication không còn gắn `userId` ⇒ `userHandle`
  phải được xác thực ở bước verify (Task 3).

---

## Task 3 — Xác định user từ `userHandle` + fallback `credentialId` (R-2, R-6)

| | |
|---|---|
| **Requirement** | R-2, R-6 |
| **File tạo/sửa** | `services/auth-service/src/main/java/com/ioes/auth/domain/service/WebAuthnService.java` (sửa — `completeAuthentication`)<br>`services/auth-service/src/main/java/com/ioes/auth/domain/port/out/UserRepositoryPort.java` (sửa — thêm `findByUserHandle` hoặc dùng `findById`)<br>`services/auth-service/src/main/java/com/ioes/auth/infrastructure/persistence/adapter/UserRepositoryAdapter.java` (sửa)<br>`services/auth-service/src/main/java/com/ioes/auth/domain/model/User.java` (sửa — `userHandleBytes()`) |
| **Test** | `services/auth-service/src/test/java/com/ioes/auth/domain/service/WebAuthnServiceTest.java` (sửa)<br>TC-2.2 `should_ResolveUser_FromUserHandle_When_Present`<br>TC-2.3 `should_Reject_When_UserHandle_DoesNotMatch_CredentialOwner`<br>TC-2.4 `should_FallbackToCredentialId_When_UserHandle_Absent` |

**Ghi chú triển khai:**
- `userHandle` là 16 byte = UUID user big-endian (`toUserHandle()` đã có ở
  `WebAuthnService.java:309`). Thêm `User.userHandleFromBytes(byte[])` để đảo
  ngược — phải là **cùng một hàm** với `toUserHandle()` để round-trip chính xác.
- Nhánh fallback (`userHandle` rỗng) giữ nguyên hành vi cũ: tra cứu theo
  `credentialId`.
- Nhánh có `userHandle`: tra cứu user theo userHandle ⇒ lấy `userId` ⇒ tra cứu
  credential theo `credentialId` ⇒ **kiểm tra `credential.getUserId().equals(userId)`**
  ⇒ nếu lệch thì 401 (chống việc dùng credential của A để đăng nhập B).

---

## Task 4 — `residentKey: required` (R-6)

| | |
|---|---|
| **Requirement** | R-6 |
| **File tạo/sửa** | `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCryptoAdapter.java` (sửa — `authenticatorSelection`) |
| **Test** | `services/auth-service/src/test/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCeremonyRoundTripTest.java` (sửa)<br>TC-6.1 `should_RequireResidentKey_When_BuildingRegistrationOptions` |

---

## Task 5 — Frontend không gửi email (R-5)

| | |
|---|---|
| **Requirement** | R-5 |
| **File tạo/sửa** | `apps/web/src/services/webauthn/webauthn.api.ts` (sửa — `loginOptions()` bỏ tham số)<br>`apps/web/src/services/webauthn/webauthn.api.test.ts` (sửa)<br>`apps/web/src/hooks/usePasskeys.ts` (sửa — `signInWithPasskey()` bỏ tham số)<br>`apps/web/src/hooks/usePasskeys.test.tsx` (sửa)<br>`apps/web/src/pages/auth/LoginPage.tsx` (sửa — bỏ kiểm tra email)<br>`apps/web/src/locales/*` (sửa — bỏ `auth.passkey.loginRequiresEmail`) |
| **Test** | `apps/web/src/services/webauthn/webauthn.api.test.ts`<br>TC-5.1 `lấy options đăng nhập không cần email`<br>`apps/web/src/hooks/usePasskeys.test.tsx`<br>TC-5.2 `đăng nhập passkey không yêu cầu email` |

---

## Task 6 — Xác minh bằng script tấn công (VERIFY)

| | |
|---|---|
| **Requirement** | G-1, G-2, G-3 |
| **File** | `tests/security/penetration/passkey/demo-enumeration-credential-leak.sh` (cập nhật kỳ vọng) |
| **Test** | Chạy lại toàn bộ `run-all.sh` — demo 5 phải chuyển từ ❌ sang ✅ |

**Kỳ vọng sau khi sửa:**

```
A1 — student@ioes.com    -> HTTP 200 : Login options generated
     student2@ioes.com   -> HTTP 200 : Login options generated   ← KHÔNG còn 401
     ghost@nowhere.io    -> HTTP 200 : Login options generated   ← KHÔNG còn 401
B  — allowCredentials: []                                        ← KHÔNG còn credentialId
C  — HTTP 429 sau khi vượt giới hạn                              ← KHÔNG còn 200
```

---

## Thứ tự thực thi & phụ thuộc

```
Task 1 (rate limit)      — độc lập
Task 2 (bỏ email)   ─┐
Task 3 (userHandle)  ─┼─→ phải đi cùng nhau (Task 3 cần Task 2)
Task 4 (residentKey) ─┘
Task 5 (frontend)        — phụ thuộc Task 2 (API contract)
Task 6 (verify)          — phụ thuộc tất cả
```

## Definition of Done

1. [x] Task 1–5 code xong, không thêm scope ngoài spec.
2. [x] Test mới viết **đã chạy thật** và xanh.
3. [x] `cd services/auth-service && mvn test` — **91 tests, 0 failure, BUILD SUCCESS**.
4. [x] `cd apps/web && npx vitest run` — **115 passed**; 3 failure ở
   `QuestionSearch.test.tsx` là **pre-existing** (đã verify bằng cách stash toàn bộ
   `apps/web/` — vẫn fail 3/7). `type-check`: 22 lỗi, **không đổi** so với
   baseline (verify bằng stash). `lint`: ESLint 8.57.1 vs plugin 9 — lỗi
   **pre-existing** ở mọi file. `vite build`: pass.
5. [x] `bash tests/security/penetration/passkey/run-all.sh` — demo 5 chuyển sang ✅.
6. [x] `bash scripts/api-scan-all.sh` — **OK=66 WARN(4xx)=52 FAIL(5xx)=0**.
7. [x] Báo cáo có: file đổi, lệnh đã chạy, output thật, còn tồn đọng gì.

### Kết quả verify Task 6 (chạy thật 2026-11-14)

```
A' — student@ioes.com    -> HTTP 200 : Login options generated
     student2@ioes.com   -> HTTP 200 : Login options generated   ← KHÔNG còn 401
     ghost@nowhere.io    -> HTTP 200 : Login options generated   ← KHÔNG còn 401
     (no email)          -> HTTP 200
B' — allowCredentials: []                                        ← KHÔNG còn credentialId
C' — 25 request liên tiếp: 19× 200 + 6× 429, Retry-After: 60   ← KHÔNG còn 200 mãi
```

Log backend xác nhận cả 3 lớp phòng thủ vẫn hoạt động:

```
INFO  WebAuthnService : User logged in with passkey: 00000000-0000-0000-0000-000000000005
WARN  WebAuthnService : Sign count went backwards ... possible cloned authenticator
WARN  WebAuthnRateLimitFilter : Blocking WebAuthn 'login-options' request (limit=20/60s)
```

Luồng discoverable hoạt động end-to-end: assertion thực tế gửi
`userHandle = AAAAAAAAAAAAAAAAAAABQ` → decode = `00000000-0000-0000-0000-000000000005`
→ khớp đúng `user.id` trong log ⇒ **danh tính đến từ thiết bị, không phải server tra cứu**.
