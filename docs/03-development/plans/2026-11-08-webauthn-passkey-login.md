# Implementation Plan — Đăng nhập bằng WebAuthn (Passkey)

**Goal:** Thêm đăng ký passkey + đăng nhập bằng passkey cho IOES, giữ nguyên luồng email + mật khẩu.

**Architecture:** `auth-service` (Java/Spring Boot 3) xử lý cả hai ceremony WebAuthn theo hexagonal
đã có sẵn: `domain/` không biết gì về webauthn4j, toàn bộ hiểu biết WebAuthn nằm ở
`infrastructure/security/webauthn/`. Challenge ceremony lưu ở Redis với TTL. Frontend dùng
`@simplewebauthn/browser` để gọi `navigator.credentials`.

**Tech Stack:** Java 17 + Spring Boot 3.3 + webauthn4j-core 0.29.1.RELEASE + Redis (Spring Data
Redis) + PostgreSQL (Flyway) · React 18 + TypeScript + `@simplewebauthn/browser` + TanStack Query + vitest.

**Spec:** `docs/03-development/specs/2026-11-08-webauthn-passkey-login-spec.md`
**Intent:** `docs/03-development/specs/2026-11-08-webauthn-passkey-login-intent.md`

## Global Constraints

- **Không sửa** `POST /login` hiện có. Passkey là endpoint mới dưới `/webauthn/*`.
- `domain/` của `auth-service` **không** được import `org.springframework.*`, `jakarta.persistence.*`
  hay `com.webauthn4j.*` — vi phạm `.cursor/rules/06-architecture.mdc` ("Framework dependencies trong
  Domain layer").
- Endpoint mới nằm dưới prefix của auth-service → gateway tự route (`/api/auth/**`, `StripPrefix=2`),
  **không sửa `api-gateway`**.
- CORS của gateway (`services/api-gateway/src/main/java/com/ioes/gateway/config/CorsConfig.java:15-35`)
  đã cho `POST`, `DELETE`, `OPTIONS`, `allowedHeaders=*` → không cần sửa.
- Mọi response dùng envelope `ApiResponse<T>` (`libs/common-core/.../ApiResponse.java`).
- Test backend chạy bằng `mvn -pl services/auth-service -am test`. Test frontend: `pnpm vitest run <file>`
  trong `apps/web`.
- `apps/web` hiện có **17 lỗi type-check sẵn có** (baseline) — không được làm tăng con số này.
- Naming test: `should_X_When_Y` (Java) / `it('should ...')` (TS).
- Commit theo Conventional Commits, scope `(auth)` cho backend, `(web)` cho frontend.

---

### Task 1: Dependency + cấu hình + schema

**Requirements:** R6, R7 · **Files:**
- Modify: `services/auth-service/pom.xml` — thêm `com.webauthn4j:webauthn4j-core:0.29.1.RELEASE`
- Modify: `services/auth-service/src/main/resources/application.yml` — khối `webauthn.*`
- Create: `services/auth-service/src/main/resources/db/migration/V2__add_webauthn_credentials.sql`
- Modify: `services/auth-service/src/main/resources/application-local.yml` / `-staging` / `-prod` nếu cần override

- [x] **Step 1: Thêm dependency**

```xml
<properties>
    ...
    <webauthn4j.version>0.29.1.RELEASE</webauthn4j.version>
</properties>

<dependency>
    <groupId>com.webauthn4j</groupId>
    <artifactId>webauthn4j-core</artifactId>
    <version>${webauthn4j.version}</version>
</dependency>
```

> Không dùng `webauthn4j-spring-security*`: repo có JWT filter riêng (`config/JwtAuthenticationFilter.java`)
> và không dùng `AuthenticationManager` của Spring Security cho luồng login.

- [x] **Step 2: Thêm cấu hình `webauthn` vào `application.yml`**

```yaml
webauthn:
  rp:
    id: ${WEBAUTHN_RP_ID:localhost}
    name: ${WEBAUTHN_RP_NAME:IOES}
  origins: ${WEBAUTHN_ORIGINS:http://localhost:8080}
  challenge-ttl-seconds: ${WEBAUTHN_CHALLENGE_TTL:300}
  timeout-ms: ${WEBAUTHN_TIMEOUT_MS:60000}
```

- [x] **Step 3: Tạo migration `V2__add_webauthn_credentials.sql`**

Nội dung theo spec §6. Dùng `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS` để khớp
phong cách file `V1__init_schema.sql` hiện tại của service (file đó đã dùng `IF NOT EXISTS`).

- [x] **Step 4: Xác minh build**

```bash
mvn -q -pl services/auth-service -am clean compile
```

Phải pass. Nếu Maven không resolve được (offline), kiểm tra `~/.m2/repository/com/webauthn4j/webauthn4j-core/0.29.1.RELEASE/`
đã có jar.

---

### Task 2: Domain model + ports

**Requirements:** R1, R2, R3 · **Files:**
- Create: `services/auth-service/src/main/java/com/ioes/auth/domain/model/WebAuthnCredential.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/domain/port/in/WebAuthnUseCase.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/domain/port/out/WebAuthnCredentialRepositoryPort.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/domain/port/out/WebAuthnChallengeStorePort.java`

- [x] **Step 1: `WebAuthnCredential` (POJO domain, `@Builder @Getter @Setter`)**

Field: `id (UUID)`, `userId (UUID)`, `credentialId (byte[])`, `aaguid (byte[])`,
`publicKey (byte[])` — **COSE key bytes CBOR**, `coseKeyType (String)`, `coseAlgorithm (int)`,
`signCount (long)`, `transports (Set<String>)`, `label (String)`, `backedUp (boolean)`,
`lastUsedAt (Instant)`, `createdAt`, `updatedAt`.

- [x] **Step 2: `WebAuthnCredentialRepositoryPort`**

```java
public interface WebAuthnCredentialRepositoryPort {
    WebAuthnCredential save(WebAuthnCredential credential);
    Optional<WebAuthnCredential> findByCredentialId(byte[] credentialId);
    List<WebAuthnCredential> findByUserId(UUID userId);
    List<WebAuthnCredential> findByUserIdAndCredentialId(UUID userId, byte[] credentialId);
    boolean existsByCredentialId(byte[] credentialId);
    long countByUserId(UUID userId);
    void deleteByIdAndUserId(UUID id, UUID userId);
}
```

- [x] **Step 3: `WebAuthnChallengeStorePort`**

```java
public interface WebAuthnChallengeStorePort {
    void save(String key, ChallengePayload payload, Duration ttl);
    Optional<ChallengePayload> consume(String key);   // đọc + xoá, trả null nếu hết hạn
}
```

`ChallengePayload` là record trong cùng package: `userId (UUID)`, `credentialIds (List<byte[]>)`,
`purpose (String)`.

- [x] **Step 4: `WebAuthnUseCase`**

```java
public interface WebAuthnUseCase {
    RegistrationOptions beginRegistration(UUID userId);
    PasskeyCredential completeRegistration(UUID userId, RegistrationCommand command);
    AuthenticationOptions beginAuthentication(String email);
    LoginResult completeAuthentication(AuthenticationCommand command);
    List<PasskeyCredential> listCredentials(UUID userId);
    void deleteCredential(UUID userId, UUID credentialId);
}
```

Các record lồng nhau: `RegistrationOptions`, `PasskeyCredential`, `AuthenticationOptions`,
`RegistrationCommand`, `AuthenticationCommand`, `LoginResult (user, accessToken, refreshToken, expiresIn)`.

> `LoginResult` trùng tên với `AuthUseCase.LoginResult` — đặt tên `PasskeyLoginResult` để tránh nhập nhằng.

- [x] **Step 5: Verify không có import vi phạm**

```bash
grep -rn "import org.springframework\|import jakarta\|import com.webauthn4j" services/auth-service/src/main/java/com/ioes/auth/domain/
```

Phải **không** có kết quả.

---

### Task 3: Infrastructure — WebAuthn4J adapter

**Requirements:** R1, R2 · **Files:**
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnManagerConfig.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCryptoAdapter.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/challenge/RedisChallengeStoreAdapter.java`

- [x] **Step 1: `WebAuthnManagerConfig`**

```java
@Configuration
public class WebAuthnManagerConfig {
    @Bean
    public ObjectConverter webAuthnObjectConverter() {
        return new ObjectConverter();
    }

    @Bean
    public WebAuthnManager webAuthnManager(ObjectConverter objectConverter) {
        return WebAuthnManager.createNonStrictWebAuthnManager(objectConverter);
    }
}
```

> `createNonStrictWebAuthnManager` bỏ qua kiểm tra trust chain của CA — đúng với DEC-06
> (`attestation: none`).

- [x] **Step 2: `WebAuthnCryptoAdapter` — lớp duy nhất biết về webauthn4j**

Trách nhiệm:
- `createRegistrationOptions(userId, email, displayName, excludeCredentials, timeout)` →
  `PublicKeyCredentialCreationOptions` (dùng `DefaultChallenge`, `PublicKeyCredentialRpEntity`,
  `PublicKeyCredentialUserEntity`, `AuthenticatorSelectionCriteria(residentKey=PREFERRED,
  userVerification=PREFERRED)`, `AttestationConveyancePreference.NONE`,
  `PublicKeyCredentialParameters(PUBLIC_KEY, alg=-7 ES256)`).
- `createAuthenticationOptions(challenge, rpId, allowCredentials, timeout)` →
  `PublicKeyCredentialRequestOptions`.
- `verifyRegistration(attestationObject, clientDataJSON, transports, challenge, rpId, origin)` →
  trả `RegistrationData`.
- `verifyAuthentication(credentialId, authenticatorData, clientDataJSON, signature, userHandle,
  challenge, rpId, origin, storedPublicKeyBytes, storedAlgorithm)` → trả `AuthenticationData`.
- `serializeOptions(options)` → `Map<String, Object>` JSON đúng shape W3C mà
  `@simplewebauthn/browser` nhận (`optionsJSON`).

Với `verifyAuthentication`, dựng lại authenticator từ DB (DEC-08):

```java
AttestedCredentialData acd = new AttestedCredentialData(
        new AAGUID(storedAaguid),
        credentialId,
        coseKeyFrom(storedPublicKeyBytes, storedKeyType, storedAlgorithm));
AuthenticatorImpl authenticator = new AuthenticatorImpl(acd, new NoneAttestationStatement(), 0L, transports);
AuthenticationParameters params = new AuthenticationParameters(
        new ServerProperty(origin, rpId, challenge),
        authenticator,
        List.of(credentialId),
        false,   // userVerificationRequired
        true);   // userPresenceRequired
AuthenticationData data = webAuthnManager.verify(
        new AuthenticationRequest(credentialId, userHandle, authenticatorData, clientDataJSON, signature),
        params);
```

`coseKeyFrom(...)` dùng `ObjectConverter.getCborConverter().readValue(bytes, COSEKeyEnvelope.class)`
rồi `.getCoseKey()` — đã kiểm chứng round-trip hoạt động (xem "Đã kiểm chứng" bên dưới).

- [x] **Step 3: `RedisChallengeStoreAdapter`**

Dùng `StringRedisTemplate`. Key: `webauthn:challenge:<purpose>:<challengeB64Url>`.
Value: JSON của `ChallengePayload` (serialize thủ công bằng `ObjectMapper` của Spring, **không** dùng
`GenericJackson2JsonRedisSerializer` vì nó ghi type info vào JSON).
`consume` dùng `GETDEL` (`redisTemplate.opsForValue().getAndDelete(key)` — có sẵn từ Spring Data
Redis 2.6 / Boot 3.x) để đảm bảo chỉ dùng được một lần.

- [x] **Step 4: Unit test cho adapter**

`services/auth-service/src/test/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCryptoAdapterTest.java`:
- `should_Reject_When_ChallengeMismatch` — challenge trong `clientDataJSON` khác challenge server
  → ném lỗi.
- `should_Reject_When_OriginMismatch`.
- `should_Reject_When_SignatureTampered`.

Cần dựng `clientDataJSON` giả:
`{"type":"webauthn.get","challenge":"<b64url>","origin":"http://localhost:8080"}`.

---

### Task 4: `WebAuthnService` — business logic

**Requirements:** R1, R2 · **Files:**
- Create: `services/auth-service/src/main/java/com/ioes/auth/domain/service/WebAuthnService.java`
- Create: `services/auth-service/src/test/java/com/ioes/auth/domain/service/WebAuthnServiceTest.java`

> `WebAuthnService` ở `domain/service/` nhưng **không** import webauthn4j — nó gọi qua một port
> `WebAuthnCryptoPort` mà `WebAuthnCryptoAdapter` implement. Thêm port này ở Task 2:
> `domain/port/out/WebAuthnCryptoPort.java`.

- [x] **Step 1: Viết test đỏ trước (TDD)**

Test cases bắt buộc:
- `should_Throw_When_UserHasNoPasskey` (beginAuthentication với email không có passkey)
- `should_Throw_When_EmailUnknown` → message không tiết lộ ("Invalid email or passkey")
- `should_SaveCredential_When_RegistrationSucceeds`
- `should_Throw_When_CredentialAlreadyExists`
- `should_Throw_When_ChallengeExpired`
- `should_Reject_When_SignCountGoesBackwards`
- `should_AcceptZeroSignCount_When_CredentialIsBackedUp`
- `should_NotIncrementFailedLoginAttempts_When_PasskeyLogin` (NFR-6)
- `should_NotLogin_When_UserInactive` / `should_NotLogin_When_UserLocked`

- [x] **Step 2: Implement `WebAuthnService`**

Điểm chính:
- `beginRegistration`: tạo challenge ngẫu nhiên 32 byte, lưu Redis TTL, trả options.
- `completeRegistration`: consume challenge → verify → kiểm tra `existsByCredentialId` → lưu
  `WebAuthnCredential` (publicKey = COSE bytes từ `RegistrationData`).
- `beginAuthentication(email)`: tìm user → lấy credentials → nếu rỗng → `ApiException.unauthorized`
  → tạo challenge, lưu Redis kèm `credentialIds` → trả options có `allowCredentials`.
- `completeAuthentication`: consume challenge → tìm credential theo `credentialId` trong danh sách
  challenge cho phép → verify → kiểm tra `signCount` → cập nhật `signCount` + `lastUsedAt` →
  kiểm tra user active/locked → phát JWT qua `JwtTokenProvider`.

  **Quan trọng:** `AuthService.login` (`domain/service/AuthService.java:59-95`) là nơi phát JWT.
  Để không nhân bản logic, `WebAuthnService` **gọi** `AuthUseCase`/`AuthService`? —
  **Không**, vì `AuthService.login` cần mật khẩu. Thay vào đó:
  - Tách phần phát JWT thành method public trên `AuthService`:
    `public LoginResult issueSession(User user, String ipAddress)` — và `login()` gọi lại nó.
  - `WebAuthnService` phụ thuộc `AuthService` (cùng layer `domain/service/`) là hợp lệ, không vi
    phạm quy tắc phân lớp.

- [x] **Step 3: Chạy test, phải xanh**

```bash
mvn -pl services/auth-service -am test -Dtest=WebAuthnServiceTest
```

---

### Task 5: Persistence adapter

**Requirements:** R3 · **Files:**
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/persistence/entity/WebAuthnCredentialEntity.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/persistence/repository/WebAuthnJpaRepository.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/infrastructure/persistence/adapter/WebAuthnCredentialRepositoryAdapter.java`

- [x] **Step 1: `WebAuthnCredentialEntity`**

`@Entity @Table(name = "webauthn_credentials")`, map đúng tên cột trong migration
(`user_id`, `credential_id`, `aaguid`, `public_key`, `cose_key_type`, `cose_algorithm`,
`sign_count`, `transports`, `label`, `backed_up`, `last_used_at`).
`publicKey` kiểu `byte[]` → `@Lob` hoặc `@Column(columnDefinition = "bytea")`.
`transports` lưu dạng `VARCHAR(255)` nối bằng `,` (đơn giản hơn JSONB, đọc được bằng mắt).

- [x] **Step 2: `WebAuthnJpaRepository`**

```java
@Repository
public interface WebAuthnJpaRepository extends JpaRepository<WebAuthnCredentialEntity, UUID> {
    Optional<WebAuthnCredentialEntity> findByCredentialId(byte[] credentialId);
    List<WebAuthnCredentialEntity> findByUserId(UUID userId);
    boolean existsByCredentialId(byte[] credentialId);
    long countByUserId(UUID userId);
    void deleteByIdAndUserId(UUID id, UUID userId);
}
```

> `byte[]` trong `findByCredentialId` sẽ dùng `=` bytea — Postgres so sánh bytea theo giá trị,
> OK. Nếu Hibernate sinh SQL lỗi, dùng `@Query("... where e.credentialId = :cid")` với
> `@Param` — hoặc lưu `credential_id` dạng base64url `VARCHAR` để so sánh chuỗi.
> **Task này phải chạy thật `mvn test` với Postgres để xác nhận** — nếu không, chuyển sang
> lưu `credential_id` dạng base64url `VARCHAR(255)` (đã có `UNIQUE`).

- [x] **Step 3: `WebAuthnCredentialRepositoryAdapter`**

Map domain ↔ entity, theo đúng style `UserRepositoryAdapter`.

- [x] **Step 4: Test adapter**

`WebAuthnCredentialRepositoryAdapterTest` — mock `WebAuthnJpaRepository`, kiểm tra round-trip
domain ↔ entity, đặc biệt là `transports` và `publicKey` byte[].

---

### Task 6: REST controller + SecurityConfig

**Requirements:** R1, R2, R3, R4 · **Files:**
- Create: `services/auth-service/src/main/java/com/ioes/auth/interfaces/rest/controller/WebAuthnController.java`
- Create: `services/auth-service/src/main/java/com/ioes/auth/interfaces/rest/dto/*.java`
  (`WebAuthnRegisterRequest`, `WebAuthnLoginOptionsRequest`, `WebAuthnLoginRequest`,
  `PasskeyCredentialResponse`, `PublicKeyCredentialCreationOptionsResponse`,
  `PublicKeyCredentialRequestOptionsResponse`)
- Modify: `services/auth-service/src/main/java/com/ioes/auth/config/SecurityConfig.java`

- [x] **Step 1: SecurityConfig**

```java
.requestMatchers("/login", "/register", "/refresh", "/error",
                 "/webauthn/login/options", "/webauthn/login").permitAll()
```

Các endpoint `/webauthn/register/**` và `/webauthn/credentials/**` **không** permitAll → yêu cầu
Bearer token, `@AuthenticationPrincipal UUID userId` sẽ có giá trị.

- [x] **Step 2: DTO**

Tất cả record trong `interfaces/rest/dto/`. Field JSON base64url là `String`; chuyển đổi
byte[] ⇄ base64url bằng `java.util.Base64.getUrlEncoder().withoutPadding()` — dùng **base64url
không padding** để khớp `@simplewebauthn/browser`.

- [x] **Step 3: `WebAuthnController`**

```java
@RestController
@RequestMapping("/webauthn")
@RequiredArgsConstructor
public class WebAuthnController {

    private final WebAuthnUseCase webAuthnUseCase;

    @PostMapping("/register/options")
    public ResponseEntity<ApiResponse<PublicKeyCredentialCreationOptionsResponse>> registerOptions(
            @AuthenticationPrincipal UUID userId) { ... }

    @PostMapping("/register")
    public ResponseEntity<ApiResponse<PasskeyCredentialResponse>> register(
            @AuthenticationPrincipal UUID userId,
            @Valid @RequestBody WebAuthnRegisterRequest request) { ... }

    @PostMapping("/login/options")
    public ResponseEntity<ApiResponse<PublicKeyCredentialRequestOptionsResponse>> loginOptions(
            @Valid @RequestBody WebAuthnLoginOptionsRequest request) { ... }

    @PostMapping("/login")
    public ResponseEntity<ApiResponse<AuthResponse>> login(
            @Valid @RequestBody WebAuthnLoginRequest request,
            HttpServletRequest httpRequest) { ... }

    @GetMapping("/credentials")
    public ResponseEntity<ApiResponse<List<PasskeyCredentialResponse>>> credentials(
            @AuthenticationPrincipal UUID userId) { ... }

    @DeleteMapping("/credentials/{id}")
    public ResponseEntity<ApiResponse<Void>> deleteCredential(
            @AuthenticationPrincipal UUID userId,
            @PathVariable UUID id) { ... }
}
```

Lấy client IP giống `AuthController.getClientIp` (`AuthController.java:129-138`) — **tách thành
helper dùng chung** trong `interfaces/rest/support/ClientIpResolver.java` để không copy-paste.

- [x] **Step 4: Test controller**

`services/auth-service/src/test/java/com/ioes/auth/interfaces/rest/controller/WebAuthnControllerIntegrationTest.java`:
- `should_Return401_When_RegisterOptions_WithoutToken`
- `should_Return401_When_LoginOptions_WithUnknownEmail`
- `should_Return200_When_ListCredentials`
- `should_Return404_When_DeleteCredential_OfAnotherUser`

---

### Task 7: Backend — verify thật với authenticator mô phỏng

**Requirements:** R1, R2 · **Files:**
- Create: `services/auth-service/src/test/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCeremonyRoundTripTest.java`

- [x] **Step 1: Test round-trip đầy đủ**

Dùng `@Test` với `WebAuthnManager` và một authenticator mô phỏng bằng thư viện:
- **Cách 1 (khuyến nghị):** dùng `com.webauthn4j:webauthn4j-test` / fixture có sẵn trong webauthn4j.
- **Cách 2 (fallback):** tự dựng `clientDataJSON` + `attestationObject` giả với `attestation: none`:
  - `attestationObject` = CBOR `{ "fmt": "none", "attStmt": {}, "authData": <bytes> }`
  - `authData` = `rpIdHash(32) || flags(1) || signCount(4) || attestedCredentialData`
  - `attestedCredentialData` = `aaguid(16) || credIdLen(2) || credId || coseKey(CBOR)`
  - `clientDataJSON` = `{"type":"webauthn.create","challenge":"<b64url>","origin":"http://localhost:8080"}`

  Cần **CBOR encoder** cho `attestationObject`. `webauthn4j-core` có
  `com.fasterxml.jackson.dataformat.cbor.CBORFactory` — dùng nó để ghi map.

- [x] **Step 2: Chạy test**

```bash
mvn -pl services/auth-service -am test -Dtest=WebAuthnCeremonyRoundTripTest
```

Phải xanh. Đây là bằng chứng quan trọng nhất cho toàn bộ tính năng.

---

### Task 8: Frontend — API client + hook

**Requirements:** R5, R6 · **Files:**
- Modify: `apps/web/package.json` — thêm `"@simplewebauthn/browser": "^14.0.0"`
- Create: `apps/web/src/services/webauthn/webauthn.client.ts`
- Modify: `apps/web/src/services/api/auth.api.ts` — thêm `webauthnApi`
- Create: `apps/web/src/services/api/auth.api.test.ts`
- Create: `apps/web/src/hooks/usePasskeys.ts`

- [x] **Step 1: Cài dependency**

```bash
cd apps/web && pnpm add @simplewebauthn/browser@^14.0.0
```

> Repo **chưa có lockfile** (`pnpm-lock.yaml` không tồn tại) — `pnpm add` sẽ tạo mới. Phải commit
> lockfile kèm theo, và không format các file khác.

- [x] **Step 2: `webauthn.client.ts`**

Wrapper mỏng quanh `@simplewebauthn/browser`:

```ts
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';

export const webauthnSupported = () => browserSupportsWebAuthn();
export const createPasskey = (optionsJSON) => startRegistration({ optionsJSON });
export const getPasskeyAssertion = (optionsJSON) => startAuthentication({ optionsJSON });
```

Map lỗi `WebAuthnError` sang message tiếng Việt thân thiện (user huỷ → không coi là lỗi).

- [x] **Step 3: `auth.api.ts` — thêm `webauthnApi`**

```ts
const BASE = '/api/auth/webauthn';

export interface PublicKeyCredentialCreationOptionsJSON { rp: {...}; user: {...}; challenge: string; pubKeyCredParams: {...}[]; timeout?: number; excludeCredentials?: {...}[]; authenticatorSelection?: {...}; attestation?: string; }
export interface PublicKeyCredentialRequestOptionsJSON { challenge: string; timeout?: number; rpId?: string; allowCredentials?: {...}[]; userVerification?: string; }

export const webauthnApi = {
  registerOptions: () => unwrap(apiClient.post<ApiEnvelope<...>>(`${BASE}/register/options`)),
  register: (payload) => unwrap(apiClient.post<ApiEnvelope<PasskeyCredential>>(`${BASE}/register`, payload)),
  loginOptions: (email) => unwrap(apiClient.post<ApiEnvelope<...>>(`${BASE}/login/options`, { email })),
  login: (payload) => unwrap(apiClient.post<ApiEnvelope<AuthSession>>(`${BASE}/login`, payload)),
  list: () => unwrap(apiClient.get<ApiEnvelope<PasskeyCredential[]>>(`${BASE}/credentials`)),
  remove: (id) => unwrapVoid(apiClient.delete<ApiEnvelope<void>>(`${BASE}/credentials/${id}`)),
};
```

> **Kiểm tra `apiClient.delete` có tồn tại không** — `apiClient` là axios instance nên có, nhưng
> `unwrapVoid` nhận `Promise<{data}>` — `apiClient.delete` trả về đúng shape.

- [x] **Step 4: `auth.api.test.ts`**

Theo đúng style `notification.api.test.ts`: mock `apiClient.post/get/delete` bằng `vi.hoisted`,
kiểm tra đường dẫn + payload + `ApiError` khi `success: false`.

- [x] **Step 5: `usePasskeys.ts`**

React Query hooks: `useRegisterPasskey`, `useLoginWithPasskey`, `usePasskeyList`,
`useDeletePasskey`. Mỗi hook bắt lỗi và trả message đã bản dịch.

---

### Task 9: Frontend — UI

**Requirements:** R5, R6 · **Files:**
- Modify: `apps/web/src/pages/auth/LoginPage.tsx`
- Modify: `apps/web/src/pages/student/ProfilePage.tsx`
- Modify: `apps/web/src/locales/vi/common.json`
- Modify: `apps/web/src/locales/en/common.json`

- [x] **Step 1: i18n**

Thêm nhóm `auth.passkey.*` trong cả `vi` và `en` (giữ **cùng key set** — dùng script kiểm tra
key đối xứng nếu repo có).

- [x] **Step 2: `LoginPage.tsx`**

Thêm nút "Đăng nhập bằng passkey" dưới nút đăng nhập mật khẩu, phía trên divider "hoặc đăng nhập với".
- Ẩn nếu `!webauthnSupported()`.
- Click → `webauthnApi.loginOptions(email)` → `getPasskeyAssertion(options)` → `webauthnApi.login(...)`
  → `login(user, accessToken)` → `navigate(homeForRole(user.role))`.
- Bắt lỗi: email trống → báo "Nhập email trước"; user huỷ → im lặng; lỗi khác → hiện message.

- [x] **Step 3: `ProfilePage.tsx` — tab Security**

Thêm card "Passkey" **trên** card "Đổi mật khẩu":
- Danh sách passkey: nhãn, ngày tạo, lần dùng cuối, badge "đã đồng bộ" nếu `backedUp`.
- Nút "Thêm passkey" → `webauthnApi.registerOptions()` → `createPasskey(options)` →
  `webauthnApi.register(payload)` → invalidate query list.
- Nút xoá (icon thùng rác) → `webauthnApi.remove(id)` → invalidate list.
- Nếu `!webauthnSupported()` → hiện dòng "Trình duyệt này không hỗ trợ passkey."

- [x] **Step 4: Chạy type-check + lint + test**

```bash
cd apps/web
pnpm type-check   # không được tăng lỗi so với baseline 17
pnpm lint
pnpm vitest run src/services/api/auth.api.test.ts
```

---

### Task 10: Tài liệu + commit

**Requirements:** — · **Files:**
- Modify: `docs/03-development/README.md` — thêm link tới intent/spec/plan

- [x] **Step 1: Cập nhật README tài liệu**

- [x] **Step 2: Cập nhật `BA_DOCUMENT.md`** — thêm `BR-AUTH-07` (đăng nhập bằng passkey) nếu file này
      tồn tại và có mục `BR-AUTH`.

- [x] **Step 3: Commit theo từng nhóm**

```bash
git checkout -b feature/PROJ-webauthn-passkey-login

git add services/auth-service/pom.xml services/auth-service/src/main/resources
git commit -m "feat(auth): add webauthn4j dependency, config and credential schema"

git add services/auth-service/src/main/java/com/ioes/auth/domain
git commit -m "feat(auth): add webauthn domain model and ports"

git add services/auth-service/src/main/java/com/ioes/auth/infrastructure
git commit -m "feat(auth): add webauthn4j adapter, redis challenge store and persistence"

git add services/auth-service/src/main/java/com/ioes/auth/interfaces services/auth-service/src/main/java/com/ioes/auth/config
git commit -m "feat(auth): expose webauthn registration and login endpoints"

git add apps/web/package.json apps/web/pnpm-lock.yaml
git commit -m "deps(web): add @simplewebauthn/browser"

git add apps/web/src
git commit -m "feat(web): add passkey registration and login"

git add docs
git commit -m "docs(auth): add webauthn passkey intent, spec and plan"

Refs: PROJ-WEBAUTHN
```

---

## Đã kiểm chứng (verification evidence)

Các bước sau đã chạy thật trên máy trước khi viết plan này:

1. **Dependency resolve**: `webauthn4j-core:0.29.1.RELEASE` resolve được với Spring Boot 3.3.0
   → `jackson-databind:2.17.1` + `jackson-dataformat-cbor:2.17.1`, **không** có Kotlin runtime.
2. **Không kéo dependency nặng**: `mvn dependency:tree` cho `webauthn4j-core` chỉ ra 2 dependency
   Jackson + slf4j.
3. **Round-trip `AttestedCredentialData`** (chạy thật với `mvn exec:java`):
   - `EC2COSEKey.create(ECPublicKey)` → serialize 113 byte → deserialize → `credentialId` khớp,
     `aaguid` khớp, `getCOSEKey()` trả về `EC2COSEKey` với `getPublicKey()` đúng.
   - `extractCredentialId(bytes)` khớp `credentialId`.
   → Cơ chế DEC-08 (lưu COSE key bytes trong DB) **khả thi**.
4. **CORS gateway**: `services/api-gateway/src/main/java/com/ioes/gateway/config/CorsConfig.java:15-35`
   cho phép `POST`, `DELETE`, `OPTIONS` + `allowedHeaders=*` → không cần sửa gateway.

## Kết quả triển khai (đã chạy thật)

### Backend — `mvn -o -pl services/auth-service -am test` → **BUILD SUCCESS, 79/79 test xanh**

| Test class | Số test | Phủ |
|---|---|---|
| `WebAuthnServiceTest` | 20 | Business logic: challenge TTL, giới hạn 10 passkey, sign counter lùi, passkey đồng bộ, user inactive/locked, không tăng `failedLoginAttempts` |
| `WebAuthnCeremonyRoundTripTest` | 12 | Ceremony WebAuthn thật với authenticator mô phỏng: đăng ký + đăng nhập, chữ ký bị sửa, challenge/origin/rpId sai |
| `WebAuthnControllerIntegrationTest` | 8 | HTTP thật qua `SecurityConfig` + `JwtAuthenticationFilter`: 401/403/404/400, phân quyền Bearer token |
| `AuthControllerIntegrationTest` | 1 | Context load (bổ sung `jwt.secret` cho test — trước đó fail vì placeholder `JWT_SECRET`) |

### Frontend — `pnpm vitest run` → **116/119 test xanh** (3 fail là baseline có sẵn)

| Test file | Số test | Phủ |
|---|---|---|
| `webauthn.api.test.ts` | 8 | Đường dẫn, payload, `ApiError` khi backend từ chối |
| `webauthn.client.test.ts` | 9 | Mapping ceremony → payload, chuẩn hoá lỗi trình duyệt (`NotAllowedError` → huỷ, `InvalidStateError` → đã có passkey, …) |
| `usePasskeys.test.tsx` | 7 | Hook: đăng nhập đầy đủ, email trống, người dùng huỷ, đăng ký, xoá, danh sách |

**Baseline không tăng**: `pnpm type-check` vẫn **17 lỗi** (đúng bằng baseline, không lỗi nào nằm trong file mới).
`pnpm lint` không thêm warning nào trong file mới. 3 test fail (`QuestionSearch.test.tsx`) là lỗi
có sẵn — đã `git stash` để xác nhận fail y hệt khi không có thay đổi của PR này.

## Rủi ro còn lại khi triển khai

| ID | Rủi ro | Xử lý |
|----|--------|--------|
| V-1 | `byte[]` làm tham số `findByCredentialId` có thể sinh SQL bytea so sánh lỗi | ✅ Đã xử lý: `credential_id` lưu dạng base64url `VARCHAR(255)` UNIQUE — so sánh bằng `=` hoạt động trên mọi driver |
| V-2 | Test với authenticator thật chưa có (CI không có thiết bị) | ✅ Đã xử lý: `MockAuthenticator` dựng credential P-256 / ES256 thật, ký assertion đúng chuẩn W3C |
| V-3 | `attestation: none` không phát hiện authenticator giả mạo | Chấp nhận theo DEC-06; ghi vào spec là giới hạn đã biết |
| V-4 | `apps/web` chưa có lockfile → `pnpm add` tạo lockfile mới, có thể kéo version mới của dependency khác | Lockfile chưa được track trong git (`pnpm-lock.yaml` nằm ngoài index) — cần quyết định của team về việc commit lockfile |
| V-5 | `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS` chưa xác nhận với DevOps | Cần set trước khi deploy môi trường thật; mặc định hiện tại là `localhost` / `http://localhost:8080` |
