# SPEC — Đăng nhập bằng WebAuthn (Passkey) cho IOES

- **Ngày:** 2026-11-08
- **Slug:** `webauthn-passkey-login`
- **Intent:** [`2026-11-08-webauthn-passkey-login-intent.md`](./2026-11-08-webauthn-passkey-login-intent.md)
- **Trạng thái:** Draft — chờ duyệt
- **Quy mô:** L → cần SPEC + PLAN (theo `.cursor/rules/09-spec-driven-workflow.mdc`)

## 1. Bối cảnh hệ thống hiện tại

| Mảng | Hiện trạng (đã đọc code) |
|------|--------------------------|
| Xác thực | `services/auth-service/.../domain/service/AuthService.java:59-95` — BCrypt + JWT |
| Endpoint | `services/auth-service/.../interfaces/rest/controller/AuthController.java:49-74` — `POST /login` |
| Security chain | `services/auth-service/.../config/SecurityConfig.java:27-38` — permitAll `/login`, `/register`, `/refresh`; JWT filter trước `UsernamePasswordAuthenticationFilter` |
| JWT | `libs/common-jwt/.../JwtTokenProvider.java:64-95` — access 900s, refresh 604800s, `type` claim |
| Schema | `services/auth-service/src/main/resources/db/migration/V1__init_schema.sql` — bảng `users`, `sessions`, `oauth_accounts` |
| Redis | `spring-boot-starter-data-redis` đã khai trong `services/auth-service/pom.xml`; `spring.data.redis.*` trong `application.yml:44-49`; **chưa có code nào dùng** |
| Frontend API | `apps/web/src/services/api/auth.api.ts` — axios + `unwrap()` từ `@/config/api.config` |
| Frontend store | `apps/web/src/app/store/authStore.ts` — zustand + persist, giữ `user` + `accessToken` |
| Frontend login | `apps/web/src/pages/auth/LoginPage.tsx:60-115` — form email/mật khẩu, `login(user, accessToken)` rồi `navigate(homeForRole(role))` |
| Frontend profile | `apps/web/src/pages/student/ProfilePage.tsx:9` — tab `security` đã có sẵn (đổi mật khẩu) |
| Gateway | `services/api-gateway/src/main/resources/application.yml:51-56` — `Path=/api/auth/**`, `StripPrefix=2` → auth-service nhận `/login`, `/register`… |

**Hệ quả:** gateway đã route `/api/auth/**` → auth-service, nên **mọi endpoint WebAuthn mới đặt dưới
prefix auth-service sẽ ra `/api/auth/...` trên gateway mà không cần sửa gateway.**

## 2. Quyết định thiết kế (DEC)

| ID | Quyết định | Lý do |
|----|-----------|--------|
| DEC-01 | Dùng `com.webauthn4j:webauthn4j-core:0.29.1.RELEASE` | Thư viện Java thuần, không cần Spring Security integration (repo có JWT filter riêng). Jar đã có sẵn trong `~/.m2`; resolve được với Spring Boot 3.3 (Jackson 2.17.1); **không** kéo Kotlin runtime (đã kiểm tra constant pool của `WebAuthnManager.class`). |
| DEC-02 | Dùng `@simplewebauthn/browser` (frontend) | 0 runtime dependency, có type definitions, JSON shape (`optionsJSON`) khớp chuẩn W3C mà webauthn4j parse được. |
| DEC-03 | Passkey là phương thức **thứ hai**, không bắt buộc | Giữ nguyên `POST /login`; user đã chốt luồng hybrid. |
| DEC-04 | Đăng ký passkey trong trang hồ sơ (tab Security) | User đã chốt; đăng ký cần user đã đăng nhập (re-authentication). |
| DEC-05 | Challenge lưu ở **Redis**, TTL 5 phút, xoá sau khi verify | User đã chốt. Chống replay; auth-service đã có sẵn dependency + config. |
| DEC-06 | `attestation: none` | User đã chốt. Không lưu trust chain, không cần metadata service. |
| DEC-07 | Chỉ hỗ trợ **email + passkey** (không usernameless) | User đã chốt; `allowCredentials` suy ra từ danh sách credential của user. |
| DEC-08 | Tái dựng `AuthenticatorImpl` từ DB khi verify | webauthn4j cần `AttestedCredentialData` (aaguid + credentialId + COSE key) để kiểm chữ ký. Ta lưu 3 cột này dạng BYTEA, dựng lại bằng `AttestedCredentialData` + `EC2COSEKey`/`RSACOSEKey`. |

## 3. Yêu cầu chức năng (FR)

### FR-1 — Đăng ký passkey

| | |
|---|---|
| **Mô tả** | User đã đăng nhập đăng ký một passkey trên thiết bị. |
| **Precondition** | Bearer token hợp lệ (`@AuthenticationPrincipal UUID userId`). |
| **Hành vi** | 1. Client gọi `POST /webauthn/register/options` → server sinh challenge 32 byte ngẫu nhiên, lưu Redis key `webauthn:challenge:reg:<challengeB64Url>` (TTL 300s) kèm `userId`, trả `PublicKeyCredentialCreationOptions` (JSON). 2. Browser tạo credential, client gọi `POST /webauthn/register` với `{ attestationObject, clientDataJSON, transports }`. 3. Server verify chữ ký attestation, lưu `webauthn_credentials`, xoá challenge, trả thông tin passkey vừa tạo. |
| **Lỗi** | Challenge hết hạn / không tồn tại → 400 `Challenge expired or already used`. Attestation sai → 400 `Invalid passkey registration`. Credential đã tồn tại → 409 `Passkey already registered`. |
| **Trace** | R1 |

### FR-2 — Đăng nhập bằng passkey

| | |
|---|---|
| **Mô tả** | User đăng nhập bằng passkey thay cho mật khẩu. |
| **Precondition** | Email hợp lệ + user đã đăng ký ≥ 1 passkey. |
| **Hành vi** | 1. Client gọi `POST /webauthn/login/options` body `{ email }` → server tìm user theo email, lấy danh sách credential, sinh challenge, lưu Redis kèm `userId` + danh sách `credentialId` hợp lệ, trả `PublicKeyCredentialRequestOptions` với `allowCredentials` = danh sách đó. 2. Browser ký, client gọi `POST /webauthn/login` body `{ credentialId, authenticatorData, clientDataJSON, signature, userHandle }`. 3. Server verify chữ ký bằng public key lưu trong DB, kiểm tra `signCount` không lùi, cập nhật `signCount`, phát JWT **giống hệt** `POST /login`. |
| **Lỗi** | Email không tồn tại → 401 `Invalid email or passkey` (không tiết lộ user tồn tại). User không có passkey → 401. Chữ ký sai → 401. |
| **Trace** | R2 |

### FR-3 — Liệt kê passkey

| | |
|---|---|
| **Mô tả** | Xem danh sách passkey đã đăng ký. |
| **Precondition** | Bearer token hợp lệ. |
| **Hành vi** | `GET /webauthn/credentials` → danh sách `{ id, credentialId, label, createdAt, lastUsedAt, backedUp }`. |
| **Trace** | R3 |

### FR-4 — Xoá passkey

| | |
|---|---|
| **Mô tả** | Gỡ bỏ một passkey. |
| **Precondition** | Bearer token hợp lệ. |
| **Hành vi** | `DELETE /webauthn/credentials/{id}` → xoá đúng credential thuộc user hiện tại; credential của user khác → 404. |
| **Trace** | R3 |

### FR-5 — UI đăng ký / quản lý passkey

| | |
|---|---|
| **Mô tả** | Tab Security trong `apps/web/src/pages/student/ProfilePage.tsx` hiển thị danh sách passkey, nút "Thêm passkey", nút xoá. |
| **Hành vi** | Chỉ hiện nút "Thêm passkey" khi `browserSupportsWebAuthn()` trả true; nếu không thì hiện dòng giải thích. |
| **Trace** | R4 |

### FR-6 — Nút đăng nhập bằng passkey trên trang Login

| | |
|---|---|
| **Mô tả** | `apps/web/src/pages/auth/LoginPage.tsx` có nút "Đăng nhập bằng passkey". |
| **Hành vi** | Click → gọi `POST /webauthn/login/options` với email đã nhập → `startAuthentication` → `POST /webauthn/login` → `login(user, accessToken)` + `navigate(homeForRole(role))` **giống hệt** luồng mật khẩu. |
| **Trace** | R5 |

## 4. Yêu cầu phi chức năng (NFR)

| ID | Yêu cầu |
|----|---------|
| NFR-1 | Backend: coverage ≥ 85% cho business logic mới (`WebAuthnService`), ≥ 80% cho controller. |
| NFR-2 | Frontend: `pnpm type-check` không có lỗi mới; `pnpm lint` sạch. |
| NFR-3 | Không log credential, public key, signature, hay challenge ra log ở mức INFO. Chỉ log `userId` + `credentialId` (dạng base64url đã cắt ngắn). |
| NFR-4 | `rpId` / `origin` cấu hình qua env, không hardcode domain production. |
| NFR-5 | Timeout ceremony client: 60.000 ms (`navigator.credentials` timeout). |
| NFR-6 | Passkey login **không** tăng `failedLoginAttempts` (khác luồng mật khẩu) — tránh khoá nhầm do lỗi người dùng. |

## 5. Contract API

> Tất cả response dùng envelope `ApiResponse<T>` của `libs/common-core/.../ApiResponse.java`.
> Gateway strip prefix → client gọi `/api/auth/webauthn/...`.

### 5.1 `POST /webauthn/register/options`

- **Auth**: Bearer token (bắt buộc)
- **Request**: không có body
- **Response 200** — `data` là `PublicKeyCredentialCreationOptions` (JSON chuẩn W3C, base64url):

```json
{
  "rp": { "id": "localhost", "name": "IOES" },
  "user": { "id": "<base64url>", "name": "nam.nh@fpt.edu.vn", "displayName": "Nam" },
  "challenge": "<base64url>",
  "pubKeyCredParams": [{ "type": "public-key", "alg": -7 }],
  "timeout": 60000,
  "excludeCredentials": [{ "type": "public-key", "id": "<base64url>" }],
  "authenticatorSelection": { "residentKey": "preferred", "requireResidentKey": false, "userVerification": "preferred" },
  "attestation": "none"
}
```

### 5.2 `POST /webauthn/register`

- **Auth**: Bearer token
- **Request**:

```json
{
  "attestationObject": "<base64url>",
  "clientDataJSON": "<base64url>",
  "transports": ["internal", "hybrid"]
}
```

- **Response 200** — `data` là `PasskeyCredentialResponse`:

```json
{
  "id": "<uuid của bản ghi>",
  "credentialId": "<base64url>",
  "label": "Chrome trên macOS",
  "createdAt": "2026-11-08T10:00:00Z",
  "lastUsedAt": null,
  "backedUp": false
}
```

### 5.3 `POST /webauthn/login/options`

- **Auth**: public
- **Request**: `{ "email": "nam.nh@fpt.edu.vn" }`
- **Response 200** — `data` là `PublicKeyCredentialRequestOptions`:

```json
{
  "challenge": "<base64url>",
  "timeout": 60000,
  "rpId": "localhost",
  "allowCredentials": [{ "type": "public-key", "id": "<base64url>", "transports": ["internal"] }],
  "userVerification": "preferred"
}
```

### 5.4 `POST /webauthn/login`

- **Auth**: public
- **Request**:

```json
{
  "credentialId": "<base64url>",
  "authenticatorData": "<base64url>",
  "clientDataJSON": "<base64url>",
  "signature": "<base64url>",
  "userHandle": "<base64url hoặc null>"
}
```

- **Response 200** — `data` là `AuthResponse` (giống hệt `POST /login`):

```json
{
  "user": { "id": "...", "email": "...", "fullName": "...", "role": "student", "status": "active", "emailVerified": true, "createdAt": "..." },
  "accessToken": "...",
  "refreshToken": "...",
  "tokenType": "Bearer",
  "expiresIn": 900
}
```

### 5.5 `GET /webauthn/credentials`

- **Auth**: Bearer token
- **Response 200** — `data` là `PasskeyCredentialResponse[]`.

### 5.6 `DELETE /webauthn/credentials/{id}`

- **Auth**: Bearer token
- **Response 200** — `data: null`.

## 6. Schema DB

Migration `services/auth-service/src/main/resources/db/migration/V2__add_webauthn_credentials.sql`:

```sql
CREATE TABLE IF NOT EXISTS webauthn_credentials (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id VARCHAR(255) NOT NULL UNIQUE,
    aaguid VARCHAR(64) NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
    public_key BYTEA NOT NULL,
    cose_key_type VARCHAR(20) NOT NULL,
    cose_algorithm INTEGER NOT NULL,
    sign_count BIGINT NOT NULL DEFAULT 0,
    transports VARCHAR(255),
    label VARCHAR(100),
    backed_up BOOLEAN NOT NULL DEFAULT FALSE,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user_id ON webauthn_credentials(user_id);
```

> `public_key` lưu **COSE key bytes** (CBOR), không phải X.509/DER — đây là định dạng webauthn4j
> dùng để dựng lại `COSEKey` (DEC-08).

## 7. Cấu trúc code (backend)

```
services/auth-service/src/main/java/com/ioes/auth/
├── domain/
│   ├── model/WebAuthnCredential.java              # POJO domain
│   ├── port/in/WebAuthnUseCase.java                # interface + records
│   ├── port/out/WebAuthnCredentialRepositoryPort.java
│   ├── port/out/WebAuthnChallengeStorePort.java    # abstraction cho Redis
│   └── service/WebAuthnService.java                # business logic thuần
├── infrastructure/
│   ├── persistence/entity/WebAuthnCredentialEntity.java
│   ├── persistence/repository/WebAuthnJpaRepository.java
│   ├── persistence/adapter/WebAuthnCredentialRepositoryAdapter.java
│   ├── security/webauthn/WebAuthnManagerConfig.java    # bean WebAuthnManager + ObjectMapper
│   ├── security/webauthn/WebAuthnCredentialMapper.java  # domain <-> webauthn4j
│   └── security/challenge/RedisChallengeStoreAdapter.java
└── interfaces/rest/
    ├── controller/WebAuthnController.java
    └── dto/ (WebAuthnRegisterRequest, WebAuthnLoginOptionsRequest,
              WebAuthnLoginRequest, PasskeyCredentialResponse,
              PublicKeyCredentialCreationOptionsResponse,
              PublicKeyCredentialRequestOptionsResponse)
```

**Quy tắc phân lớp** (theo `.cursor/rules/06-architecture.mdc` + `08-folder-structure.mdc`):

- `domain/` **không** import bất kỳ class của Spring, JPA, hay webauthn4j.
  `WebAuthnService` chỉ làm việc với `WebAuthnCredential` (domain model) và port.
- Toàn bộ hiểu biết về WebAuthn4J (verify chữ ký, parse JSON, dựng `AttestedCredentialData`)
  nằm ở `infrastructure/security/webauthn/`.
- `interfaces/rest/` chỉ map DTO ↔ use case, không chứa logic crypto.

**Cấu hình mới** (`application.yml`):

```yaml
webauthn:
  rp:
    id: ${WEBAUTHN_RP_ID:localhost}
    name: ${WEBAUTHN_RP_NAME:IOES}
  origins: ${WEBAUTHN_ORIGINS:http://localhost:8080}
  challenge-ttl-seconds: ${WEBAUTHN_CHALLENGE_TTL:300}
  timeout-ms: ${WEBAUTHN_TIMEOUT_MS:60000}
```

## 8. Cấu trúc code (frontend)

```
apps/web/src/
├── services/api/auth.api.ts                 # + webauthnApi
├── services/webauthn/webauthn.client.ts     # wrapper @simplewebauthn/browser
├── hooks/usePasskeys.ts                     # react-query hooks
├── pages/auth/LoginPage.tsx                 # + nút passkey
├── pages/student/ProfilePage.tsx            # + tab quản lý passkey
└── locales/{vi,en}/common.json              # + key auth.passkey.*
```

## 9. Rủi ro & giảm thiểu (chi tiết)

| ID | Rủi ro | Giảm thiểu |
|----|--------|-----------|
| RK-1 | `signCount` lùi (cloned credential) | So sánh `signCount` mới với giá trị lưu; lùi → 401 + log cảnh báo. Với passkey synced (`backedUp=true`) authenticator có thể trả `signCount = 0` → bỏ qua kiểm tra khi `backedUp`. |
| RK-2 | Redis không sẵn sàng | Fail-closed với message rõ ràng; luồng mật khẩu không bị ảnh hưởng. |
| RK-3 | Browser không hỗ trợ WebAuthn | Frontend kiểm tra `browserSupportsWebAuthn()` và ẩn nút. |
| RK-4 | Sai `rpId`/`origin` | Cấu hình từ env; nếu origin không khớp, server trả lỗi rõ ràng kèm hướng cấu hình. |
| RK-5 | Người dùng khoá tài khoản mất passkey | Không tự ý disable passkey; UI cho xoá passkey từ trang hồ sơ khi còn đăng nhập được. |
| RK-6 | CORS / preflight | Endpoint dùng `POST` + `application/json` → gateway phải cho preflight. **Đã kiểm tra** `CorsConfig` của api-gateway (`services/api-gateway/src/main/java/com/ioes/gateway/config/CorsConfig.java:15-35`) — cho phép `POST`, `DELETE`, `OPTIONS` + `allowedHeaders=*` → không cần sửa gateway. |

## 10. Open questions

- [ ] **[TBD]** Tên biến môi trường cuối cùng: `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS` — cần
      xác nhận với DevOps trước khi merge. *(Hiện đã dùng trong code với giá trị mặc định
      `localhost` / `http://localhost:8080`.)*
- [x] **Đã chốt** Giới hạn số passkey tối đa / user = **10** (`MAX_CREDENTIALS_PER_USER` trong
      `WebAuthnService`; vượt → 409).
- [x] **Đã chốt** Nhãn passkey **sinh tự động** từ transport (`internal` → "Passkey (thiết bị này)",
      `hybrid` → "Passkey (thiết bị khác)"), user sửa sau được.
- [x] **Đã chốt** Không có endpoint xoá toàn bộ passkey khi đổi mật khẩu — đổi mật khẩu không
      liên quan tới passkey.

## 11. Traceability

| Business | FR | Test | Task (plan) |
|----------|----|------|-------------|
| BR-AUTH-01 (giữ nguyên) | — | `AuthServiceTest` hiện có | — |
| BR-AUTH-07 (mới) | FR-1 | `WebAuthnServiceTest` | Task 4 |
| BR-AUTH-07 | FR-2 | `WebAuthnServiceTest` | Task 5 |
| BR-AUTH-07 | FR-3, FR-4 | `WebAuthnControllerIntegrationTest` | Task 6 |
| BR-AUTH-07 | FR-5 | `usePasskeys.test.tsx` | Task 9 |
| BR-AUTH-07 | FR-6 | `webauthn.api.test.ts` | Task 8 |
| BR-AUTH-08 (mới) | FR-1, FR-2 | `WebAuthnCeremonyRoundTripTest` (challenge sai → reject) | Task 7 |
| BR-AUTH-09 (mới) | FR-1 | `WebAuthnServiceTest.tooManyCredentials` | Task 4 |
| BR-AUTH-10 (mới) | FR-2 | `WebAuthnServiceTest.doesNotIncrementFailedLoginAttempts` | Task 4 |
| BR-AUTH-11 (mới) | FR-4 | `WebAuthnControllerIntegrationTest.should_Return404_When_DeleteCredential_OfAnotherUser` | Task 6 |

### Đối chiếu frontend

| FR | Kiểm chứng |
|----|-----------|
| FR-1 (đăng ký) | `webauthn.client.test.ts` (map `attestationObject`/`clientDataJSON`/`transports`) + `usePasskeys.test.tsx` (`useRegisterPasskey`) |
| FR-2 (đăng nhập) | `webauthn.client.test.ts` (map assertion, `userHandle` optional) + `usePasskeys.test.tsx` (`useLoginWithPasskey`) |
| FR-3, FR-4 (quản lý) | `usePasskeys.test.tsx` (`usePasskeyList`, `useDeletePasskey`) |
| FR-5 (UI hồ sơ) | `apps/web/src/pages/student/ProfilePage.tsx` — tab Security, card Passkey đặt trên card đổi mật khẩu |
| FR-6 (nút trang Login) | `apps/web/src/pages/auth/LoginPage.tsx` — nút ẩn khi trình duyệt không hỗ trợ WebAuthn |
| RK-3 (browser không hỗ trợ) | `webauthn.client.test.ts` — "báo không hỗ trợ khi trình duyệt thiếu PublicKeyCredential" |
