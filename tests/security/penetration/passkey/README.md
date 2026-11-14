# Passkey / WebAuthn — Các kiểu tấn công & kịch bản demo

> Tài liệu dùng để **demo với giảng viên**. Mọi kết luận trong tài liệu này
> đã được **chạy thật** trên môi trường dev (`http://localhost:8080` +
> `https://visceromotor-microsporic-adonis.ngrok-free.dev`) và ghi lại output
> thật — không phải phỏng đoán.
>
> Ngày chạy: 2026-11-14 · Stack: auth-service (Spring Boot 3 + webauthn4j 0.5.x)
>
> **Cập nhật 2026-11-14 (sau khi vá P0):** tấn công #6 đã được khắc phục.
> Mục 6 ghi lại cả **trạng thái lỗ hổng (trước khi vá)** lẫn **bằng chứng
> đã vá (sau khi vá)**. Spec: `docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md`.

---

## 0. TL;DR — 6 kiểu tấn công, **đã chặn toàn bộ**

| # | Kiểu tấn công | Kết quả | Bằng chứng |
|---|---|---|---|
| 1 | **Phishing / Origin spoofing** | ✅ Bị chặn (3 lớp) | `demo-phishing-origin-spoofing.mjs` |
| 2 | **Replay attack** (dùng lại assertion) | ✅ Bị chặn | `demo-replay-attack.mjs` |
| 3 | **Clone authenticator** (signCount rollback) | ✅ Bị chặn | `demo-clone-authenticator.mjs` |
| 4 | **MitM / sửa clientDataJSON** | ✅ Bị chặn | `demo-phishing-origin-spoofing.mjs` (Lớp 2+3) |
| 5 | **IDOR — xoá passkey của user khác** | ✅ Bị chặn | `demo-idor-cross-user.sh` |
| 6 | **Enumeration + rò credentialId + thiếu rate limit** | ✅ **Đã vá 2026-11-14** | `demo-enumeration-credential-leak.sh` |

> **Cách demo "trước vs sau" cho giảng viên:** phần lớn script in ra output
> của trạng thái **hiện tại (đã vá)**. Mục 6 giữ lại output **trước khi vá** để
> đối chiếu — đó là phần thú vị nhất khi trình bày: một oracle enumeration
> đơn giản đã bị đóng bằng 3 thay đổi (discoverable credential + phản hồi
> đồng nhất + rate limit).

---

## 1. Chuẩn bị

```bash
# 1. Stack đang chạy
cd /home/minhdao/projects/team/ioes-platform-2026-
./scripts/api-scan-all.sh          # kỳ vọng: OK=66 WARN(4xx)=52 FAIL=0

# 2. Tunnel HTTPS (bắt buộc — WebAuthn cần Secure Context)
ngrok http 3000 --domain=visceromotor-microsporic-adonis.ngrok-free.dev --log=stdout

# 3. Tài khoản demo
#    student@ioes.com / Test@123  (đã có passkey)
#    demo@ioes.com   / Test@123  (đã có passkey)

# 4. Chạy toàn bộ demo
bash tests/security/penetration/passkey/run-all.sh
```

Script `.mjs` cần resolve được `playwright` ⇒ `run-all.sh` tự copy chúng vào
`apps/web/` (nơi có `node_modules`) rồi chạy, và xoá thư mục tạm khi xong.

Chạy từng demo riêng:

```bash
cd apps/web
mkdir -p .passkey-demo-tmp
cp ../../tests/security/penetration/passkey/*.mjs \
   ../../tests/security/penetration/passkey/*.py .passkey-demo-tmp/
cd .passkey-demo-tmp
node demo-phishing-origin-spoofing.mjs
node capture-assertion.mjs && node demo-replay-attack.mjs
node demo-clone-authenticator.mjs
cd ../../.. && bash tests/security/penetration/passkey/demo-idor-cross-user.sh
bash tests/security/penetration/passkey/demo-enumeration-credential-leak.sh
```

---

## 2. Tấn công 1 — Phishing / Origin spoofing (Real-Phishing Attack)

### 2.1. Bối cảnh

Đây là tấn công **kinh điển và nguy hiểm nhất** nhắm vào passkey. Kẻ tấn công
dựng trang giả `ioes-login.example.com` trông y hệt trang thật, gửi link cho
nạn nhân. Với đăng nhập bằng mật khẩu, chỉ cần một `<form>` là lấy được mật
khẩu. Với passkey, kẻ tấn công **cần một chữ ký hợp lệ** — và trình duyệt +
server cùng ngăn việc lấy chữ ký đó ở sai chỗ.

### 2.2. Ba lớp phòng thủ (và demo từng lớp)

```
Nạn nhân                Trang phishing                 Server RP
   │                        │                            │
   │  bấm "đăng nhập"        │                            │
   ├───────────────────────► │                            │
   │                        │  LỚP 1: browser check       │
   │                        │  rp.id phải = suffix domain │
   │  ◄── SecurityError ────┤  của origin hiện tại        │
   │                        │                            │
   │  (nếu browser cho qua) │                            │
   ├───────────────────────► │  LỚP 2: clientDataJSON     │
   │                        │  origin nằm trong chữ ký    │
   │                        │  → sửa origin = hỏng chữ ký │
   │                        │                            │
   │                        │  LỚP 3: server verify       │
   │                        ├───────────────────────────►│
   │                        │  origin ∈ allowedOrigins?  │
   │                        │  rpId ∈ expectedRpId?      │
   │                        │  challenge còn sống?        │
   │  ◄────── 401 ──────────┴────────────────────────────┤
```

### 2.3. Output thật

```
──── LỚP 1 — Trình duyệt chặn RP ID không khớp domain ──────────
[phish]   origin kẻ tấn công : http://localhost:3999
[phish]   rpId của nạn nhân  : visceromotor-microsporic-adonis.ngrok-free.dev
[phish]   kết quả           : SecurityError: The relying party ID is not a
          registrable domain suffix of, nor equal to the current domain.

──── LỚP 2+3 — Server từ chối clientDataJSON có origin giả ─────
[phish]   POST /webauthn/login với origin="http://localhost:3999"
[phish]     → HTTP 401 : Invalid email or passkey

──── RP-ID hijack — origin "đúng hậu tố" nhưng KHÔNG nằm trong allowedOrigins ─
[phish]   origin giả = https://evil.visceromotor-microsporic-adonis.ngrok-free.dev
[phish]     → HTTP 401 : Invalid email or passkey
```

### 2.4. Điểm cần nói với giảng viên

> **Điểm mấu chốt:** Trình duyệt **không** kiểm tra "trang này có phải site
> của RP không". Nó chỉ kiểm tra `rp.id` là **suffix của domain hiện tại**.
> Nếu kẻ tấn công kiểm soát được một subdomain của domain RP
> (ví dụ `evil.<domain-victim>`), trình duyệt vẫn cho phép — và lúc đó
> **chỉ Lớp 3 (server) mới cứu được**. Đó là lý do `WEBAUTHN_ORIGINS` phải
> được khai báo chính xác, tuyệt đối không dùng wildcard.

Code liên quan:
- `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/webauthn/WebAuthnCryptoAdapter.java:309` — `serverProperty(origins, rpId, challenge)`
- `services/auth-service/src/main/resources/application.yml:99-101` — `webauthn.rp.id`, `webauthn.origins`

### 2.5. Chạy lại

```bash
cd apps/web && node demo-phishing-origin-spoofing.mjs
```

---

## 3. Tấn công 2 — Replay attack

### 3.1. Bối cảnh

Kẻ tấn công nằm trên đường truyền (proxy MITM, log WAF, extension trình
duyệt độc hại) và **chặn được gói tin HTTPS** lúc nạn nhân đăng nhập. Gói tin
đó chứa đầy đủ `credentialId`, `authenticatorData`, `clientDataJSON`,
`signature`. Nếu server cho phép tái sử dụng ⇒ kẻ tấn công có token phiên mà
**không cần passkey, không cần mật khẩu**.

### 3.2. Cơ chế phòng thủ

Challenge (32 byte ngẫu nhiên) được:
1. Sinh bởi server, lưu vào Redis key `webauthn:challenge:authentication:<b64>` với TTL 5 phút.
2. **Đọc và xoá trong MỘT lệnh nguyên tử** (`GETDEL`) khi verify → single-use.
3. Challenge nằm **bên trong `clientDataJSON`**, mà `clientDataJSON` nằm trong
   phạm vi chữ ký → kẻ tấn công không thể đổi challenge mà vẫn giữ chữ ký hợp lệ.

Code:
- `services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/challenge/RedisChallengeStoreAdapter.java:53` — `getAndDelete(...)`
- `services/auth-service/src/main/java/com/ioes/auth/domain/service/WebAuthnService.java:277` — `readChallenge(...)` tiêu thụ challenge

### 3.3. Output thật

```
──── BƯỚC 1 — Gói tin bị chặn (nạn nhân vừa đăng nhập thành công)
[replay]   credentialId    : RFpq73PaKnF02x6OKnNEj6PYTQe-teAOqMIeH2PSMHc
[replay]   authenticatorData: 5NEXdkyjmV8yrGsRlRAIJI6DU2ijB0WgqPHlXVsL...
[replay]   clientDataJSON : eyJ0eXBlIjoid2ViYXV0aG4uZ2V0IiwiY2hhbGxlbmdlIjoibjRZNXdEbVlW...
[replay]   signature      : MEUCIAFAXpSPCJ8F-14vxXoXQ-yLfTjN6JDmiyw8...

──── BƯỚC 2 — Kẻ tấn công gửi lại đúng gói tin đó
[replay]   HTTP 400 → Challenge expired or already used
  ✅ DEFENSE HOẠT ĐỘNG

──── BƯỚC 3 — Biến thể: lấy challenge mới, gửi lại assertion cũ
[replay]   challenge mới lấy được: ok
[replay]   HTTP 400 → Challenge expired or already used
  ⇒ Challenge mới KHÔNG cứu được assertion cũ.
```

### 3.4. Chạy lại

```bash
cd apps/web
node capture-assertion.mjs      # bước 1: đăng nhập passkey + bắt payload
node demo-replay-attack.mjs     # bước 2: gửi lại payload
```

---

## 4. Tấn công 3 — Clone authenticator (sign-count rollback)

### 4.1. Bối cảnh

Kẻ tấn công **copy khóa riêng** từ thiết bị của nạn nhân (đánh cắp máy, bị
cưỡng chế, malware). Bản clone có **sign counter bắt đầu lại từ 0** và tiến
chậm hơn bản gốc. Khi bản clone assert, nó trả counter **nhỏ hơn** giá trị
server đang lưu ⇒ server phải nghi ngờ clone.

### 4.2. Cơ chế phòng thủ

`WebAuthnService.completeAuthentication()` kiểm tra rollback:

```java
if (!credential.isBackedUp() && !verified.backedUp()
        && verified.signCount() > 0 && credential.getSignCount() > 0
        && verified.signCount() <= credential.getSignCount()) {
    log.warn("Sign count went backwards for credential of user {} — possible cloned authenticator",
            credential.getUserId());
    throw ApiException.unauthorized(INVALID_PASSKEY_MESSAGE);
}
```

Ngoại lệ: passkey đồng bộ qua cloud luôn trả counter = 0 ⇒ bỏ qua kiểm tra cho
trường hợp `backedUp = true` (cờ BS trong authenticatorData).

### 4.3. Cách demo (không cần clone khóa thật)

Vì không thể clone khóa thật trong môi trường demo, ta **mô phỏng đúng trạng
thái server nhìn thấy**: nâng `sign_count` trong DB lên cao (như thể bản gốc
đã assert nhiều lần hơn bản clone), rồi để authenticator ảo assert với counter
thấp hơn. Kết quả **giống hệt** tình huống clone thật.

### 4.4. Output thật

```
[clone] đăng nhập mật khẩu OK
[clone] PASSKEY HỢP LỆ (baseline) → HTTP 200
[clone] credential dùng để demo: riZRHHoBHInnDBU1JEaJe_VOWBfbuw5TCj9rNFXyaxo | sign_count hiện tại = 3
[clone] đã mô phỏng clone: đặt sign_count trong DB = 9999

===== KẾT QUẢ =====
HTTP status : 401
body        : { "success": false, "message": "Invalid email or passkey", ... }

✅ DEFENSE HOẠT ĐỘNG — server từ chối passkey clone (sign-count rollback).
[clone] đã khôi phục sign_count = 3
```

Log backend:

```
2026-11-14T23:58:14.130+07:00  WARN 41191 --- [auth-service] [nio-9000-exec-6]
  c.i.auth.domain.service.WebAuthnService  : Sign count went backwards for
  credential of user 00000000-0000-0000-0000-000000000005 — possible cloned authenticator
```

### 4.5. Chạy lại

```bash
cd apps/web && node demo-clone-authenticator.mjs
```

> Script tự khôi phục `sign_count` về giá trị cũ ở cuối — không làm hỏng dữ liệu demo.

---

## 5. Tấn công 4 — IDOR: xoá passkey của người khác

### 5.1. Bối cảnh

Kẻ tấn công đăng nhập được (bằng mật khẩu hoặc passkey của chính họ) rồi
thử **xoá passkey của tài khoản khác** — mục đích: hạ nhóm nạn nhân xuống
mật khẩu (nếu passkey là phương thức 2FA duy nhất) hoặc gây DoS.

### 5.2. Output thật

```
$ curl -X DELETE .../api/auth/webauthn/credentials/e5e311d6-8590-4dee-8117-ace3e80f713b \
       -H "Authorization: Bearer <token của student@ioes.com>"
HTTP 404
{ "success": false, "message": "Passkey not found", ... }

--- credential của demo@ioes.com còn không? → 1 (còn nguyên)
```

### 5.3. Cơ chế phòng thủ

Query xoá có điều kiện `userId`:

```java
@Modifying
@Query("delete from WebAuthnCredentialEntity c where c.id = :id and c.userId = :userId")
int deleteByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);
```

Credential của user khác **không bị xoá và không lộ ra sự tồn tại** → cả hai
trường hợp đều trả 404 ⇒ không có oracle enumeration qua endpoint này.

### 5.4. Chạy lại

```bash
bash demo-idor-cross-user.sh
```

---

## 6. Tấn công 5 — Enumeration + rò credentialId + thiếu rate limit ✅ ĐÃ VÁ

> **Trạng thái:** lỗ hổng thật phát hiện 2026-11-14, đã vá cùng ngày.
> Mục 6.1–6.3 giữ lại output **trước khi vá** (bằng chứng lỗ hổng có thật).
> Mục 6.5 là output **sau khi vá** (bằng chứng khắc phục hoạt động).
> Spec: `docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md`

### 6.1. Phát hiện A — Oracle liệt kê tài khoản (TRƯỚC KHI VÁ)

`POST /api/auth/webauthn/login/options` phân biệt được:

| Email | HTTP | Message | Thực tế |
|---|---|---|---|
| `student@ioes.com` | **200** | Login options generated | tồn tại **+ có passkey** |
| `student2@ioes.com` | 401 | Invalid email or passkey | tồn tại, **chưa** có passkey |
| `ghost@nowhere.io` | 401 | Invalid email or passkey | **không** tồn tại |

Trong khi đó `POST /api/auth/login` (mật khẩu) trả **401 giống hệt** cho cả
`student@ioes.com` lẫn `ghost@nowhere.io` ⇒ endpoint mật khẩu an toàn, endpoint
passkey thì không.

> **Cần sửa:** `WebAuthnService.beginAuthentication()` (`WebAuthnService.java:145`)
> ném `ApiException.unauthorized` khi user không tồn tại **hoặc** chưa có passkey.
> Cả hai nhánh đều khác nhau về *trạng thái HTTP* so với nhánh thành công.
>
> **Cách khắc phục chuẩn WebAuthn:** dùng **discoverable credential**
> (`residentKey: "required"`, `allowCredentials: []`, `userHandle` trả về từ
> authenticator). Khi đó endpoint `/login/options` **không cần email** ⇒ không
> có oracle nào để enumeration. Đây cũng là hướng FIDO2 khuyến nghị
> (passkey đồng bộ đa thiết bị).

### 6.2. Phát hiện B — Rò `credentialId` thô

Response `/login/options` chứa `allowCredentials` — mỗi phần tử là
**credentialId thật** của một thiết bị đã đăng ký, kèm `transports`:

```
  allowCredentials (credentialId thô):
    - gxCgVLsDbxBaOA-RKny01Ibf8o8vkFVkoWr2QZeOTtQ | transports: ['internal']
    - kcxdVdP0hg0QqU1NJEExGYoFu1jxgkNNHsnsEXgf2uc | transports: ['internal']
    - LVxgjJREaQ22SsooLvtAEg4yo03Upc_hyBbnkJGwric | transports: ['internal']
    - RFpq73PaKnF02x6OKnNEj6PYTQe-teAOqMIeH2PSMHc | transports: ['internal']
    - riZRHHoBHInnDBU1JEaJe_VOWBfbuw5TCj9rNFXyaxo | transports: ['internal']
```

`credentialId` theo thiết kế WebAuthn **không phải bí mật** (nó là public
identifier, tương tự username) — nhưng trả về cho bất kỳ ai biết email thì
biến nó thành **device fingerprint**: kẻ tấn công biết nạn nhân dùng bao nhiêu
thiết bị và loại gì (`internal` = máy này, `hybrid` = điện thoại,
`usb` = khóa bảo mật).

> **Cách khắc phục:** trả `allowCredentials: []` và chuyển sang discoverable
> credential — vừa chặn enumeration (A), vừa chặn rò fingerprint (B).

### 6.3. Phát hiện C — Không có rate limit

```
  Số key webauthn:challenge:* trong Redis: trước=858  sau=1058   (200 request)
  HTTP status sau 200 request liên tiếp: 200  (429 = có rate limit)
```

Không có 429 ⇒ không có rate limit ở gateway lẫn auth-service. Hệ quả:
1. Enumeration (A) không bị chặn.
2. Mỗi request sinh 1 key challenge trong Redis, TTL 5 phút ⇒ kẻ tấn công
   có thể **đầy bộ nhớ Redis** (Redis là hạ tầng dùng chung cho exam-suite).
3. `/api/auth/login` có lockout 5 lần/15 phút, nhưng `/api/auth/webauthn/*`
   thì **không giới hạn** (`WebAuthnService.java:227` — NFR-6: passkey login
   không tăng `failedLoginAttempts`).

> Với passkey, brute-force bất khả thi về mặt toán học (ECDSA P-256), nên bỏ
> lockout là chấp nhận được. **Nhưng** `/login/options` vẫn cần rate limit vì
> nó **không cần bí mật nào** để gọi.

### 6.4. Chạy lại

```bash
bash demo-enumeration-credential-leak.sh
```

### 6.5. Bằng chứng SAU KHI VÁ (2026-11-14)

Ba thay đổi chính:

| # | Thay đổi | File |
|---|---|---|
| 1 | `/login/options` **không nhận email**, luôn trả 200 + `allowCredentials: []` | `WebAuthnService.beginAuthentication()`, `WebAuthnController.loginOptions()` |
| 2 | Đăng ký passkey yêu cầu **resident key** ⇒ authenticator trả `userHandle` | `WebAuthnCryptoAdapter.createRegistrationOptions()` |
| 3 | **Rate limit Redis** 20 req/60s/IP cho `/webauthn/login/options` + `/webauthn/login` | `WebAuthnRateLimiter`, `WebAuthnRateLimitFilter` |

Thêm: server verify `userHandle` khớp chủ sở hữu credential (chống dùng
credential của người khác) — `WebAuthnService.completeAuthentication()`.

Output thật sau khi vá:

```
──── A' — Oracle đã bị chặn: mọi email trả cùng một kết quả ───
  student@ioes.com             -> HTTP 200 : Login options generated
  student2@ioes.com            -> HTTP 200 : Login options generated
  ghost@nowhere.io             -> HTTP 200 : Login options generated
  (no email)                   -> HTTP 200 : (không gửi email)

  ⇒ TẤT CẢ đều HTTP 200 + message giống hệt ⇒ không còn oracle.

──── B' — allowCredentials luôn RỔNG (không rò credentialId) ───
  rpId             : visceromotor-microsporic-adonis.ngrok-free.dev
  allowCredentials : []

──── C' — Rate limit chống spam challenge (Redis) ──────────────
  HTTP status của 25 request liên tiếp:
    200 OK : 19
    429 TOO MANY REQUESTS : 6
  Header phản hồi: Retry-After: 60
```

**Điểm cần nói với giảng viên:**

> **Trước khi vá:** 1 email → 1 request HTTP → biết ngay tài khoản đó có
> passkey hay không. Đó là oracle enumeration kinh điển, chỉ cần vài dòng
> shell là dò được hàng nghìn tài khoản.
>
> **Sau khi vá:** endpoint **không còn biết gì về người dùng** — nó chỉ cấp
> một challenge ngẫu nhiên. Danh tính đến từ `userHandle` mà chính
> authenticator trả về, tức là **dữ liệu do thiết bị sinh ra chứ không phải
> do server tra cứu**. Server chỉ còn 1 việc: kiểm tra `userHandle` có khớp
> chủ sở hữu credential hay không.
>
> Bài học: **endpoint công khai cũng phải rate limit**, và phản hồi phải
> **đồng nhất** — phản hồi khác nhau theo trạng thái tài khoản chính là
> oracle, dù mã trả về có trùng hay không.

**Cách demo đối chiếu trước/sau cho giảng viên:**

```bash
# Trạng thái hiện tại (đã vá) → 200 đồng đều, allowCredentials rỗng, có 429
bash demo-enumeration-credential-leak.sh

# Trạng thái trước khi vá → dùng nhánh cũ hoặc stash phần fix
git stash push -- services/auth-service/src/main/java/com/ioes/auth/
# ... rebuild + restart auth-service, chạy lại script ...
# → thấy 200/401 xen kẽ, allowCredentials đầy credentialId, không có 429
```

---

## 7. Bảng tổng hợp — WebAuthn đổi cái gì so với mật khẩu

| Đặc tính | Mật khẩu | Passkey (WebAuthn) |
|---|---|---|
| **Chống phishing** | ❌ Yếu — trang giả lấy được mật khẩu | ✅ Mạnh — RP ID + origin + chữ ký |
| **Chống credential stuffing** | ❌ Yếu — dùng lại mật khẩu bị lộ | ✅ Không có "mật khẩu" để tái sử dụng |
| **Chống brute-force** | ⚠️ Lockout 5 lần/15' | ✅ Bất khả thi về toán học |
| **Chống replay** | ⚠️ Token phiên có thể tái dùng nếu không rotate | ✅ Challenge single-use (Redis GETDEL) |
| **Chống clone thiết bị** | ❌ Không phát hiện được | ✅ Sign-count rollback detection |
| **Chống MITM** | ⚠️ Phụ thuộc TLS | ✅ Chữ ký phủ `clientDataJSON` (origin + challenge) |
| **Rò thông tin** | ✅ Phản hồi đồng nhất | ✅ Phản hồi đồng nhất + `allowCredentials` rỗng (đã vá 2026-11-14) |
| **Khả năng đánh cắp** | ⚠️ Người dùng gõ nhầm vào trang giả | ✅ Không có gì để đánh cắp |
| **Chống spam endpoint** | ⚠️ Có lockout sai 5 lần | ✅ Rate limit Redis 20 req/60s/IP (đã vá 2026-11-14) |

---

## 8. Danh sách file

```
tests/security/penetration/passkey/
├── README.md                              # tài liệu này
├── demo-helpers.mjs                       # helper dùng chung (reset passkey + rate limit)
├── capture-assertion.mjs                  # bắt payload POST /webauthn/login
├── demo-phishing-origin-spoofing.mjs      # Tấn công 1 + 4
├── demo-replay-attack.mjs                 # Tấn công 2
├── demo-clone-authenticator.mjs           # Tấn công 3
├── demo-idor-cross-user.sh                # Tấn công 5
├── demo-enumeration-credential-leak.sh    # Tấn công 6 (trước & sau khi vá)
├── redis_challenge_count.py               # đếm key challenge + reset rate limit
└── run-all.sh                             # chạy tất cả
```

> **Lưu ý về tính deterministic:** Chrome DevTools virtual authenticator là
> *ephemeral* — mỗi lần chạy script tạo authenticator mới, không có credential
> cũ. Nếu không dọn passkey cũ trong DB, mỗi lần chạy lại sẽ tích tụ thêm 1
> credential cho account demo cho tới khi chạm giới hạn
> `MAX_CREDENTIALS_PER_USER = 10` ⇒ server trả `409 Too many passkeys` ⇒ demo
> fail với kết luận sai. `demo-helpers.mjs` xoá các credential có AAGUID của
> virtual authenticator (`01020304050607080102030405060708`) trước mỗi lần
> chạy — **không đụng tới passkey đăng ký từ thiết bị thật**.
>
> Script cũng reset counter rate limit trong Redis trước mỗi lần gọi
> `/webauthn/login/options`, vì endpoint này giới hạn 20 req/60s/IP — nếu không
> reset, các demo trước trong `run-all.sh` sẽ dùng hết hạn mức và demo sau
> nhận 429, trông giống lỗi cấu hình.

## 9. Trạng thái khắc phục

| Ưu tiên | Vấn đề | Cách khắc phục | Trạng thái |
|---|---|---|---|
| **P0** | Enumeration qua `/webauthn/login/options` | **Discoverable credential**: `allowCredentials: []`, `userHandle` từ authenticator, bỏ `email` khỏi request | ✅ Đã vá 2026-11-14 |
| **P1** | Thiếu rate limit | Redis fixed-window 20 req/60s/IP, trả 429 + `Retry-After`, fail-open | ✅ Đã vá 2026-11-14 |
| **P2** | Rò `credentialId` + device fingerprint | Làm cùng P0 (discoverable credential loại bỏ `allowCredentials`) | ✅ Đã vá 2026-11-14 |
| **P3** | `WEBAUTHN_ORIGINS` hard-code 1 origin trong `.env` | Tách config theo môi trường, thêm test khẳng định origin không bao giờ rơi vào wildcard | ⏳ Chưa làm |

Spec + plan:
- `docs/03-development/specs/2026-11-14-passkey-enumeration-hardening-spec.md`
- `docs/03-development/plans/2026-11-14-passkey-enumeration-hardening.md`
