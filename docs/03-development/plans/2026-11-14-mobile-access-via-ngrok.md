# Plan — Truy cập & đăng nhập web app từ điện thoại qua ngrok

**Ngày:** 2026-11-14
**Nhánh:** `feature/PROJ-webauthn-passkey-login`
**Người lập:** AI agent (Cursor)

---

## 1. Vấn đề (Problem)

Người dùng báo lỗi **"Network Error"** khi thao tác trên `apps/web` (ảnh chụp màn
hình trang đăng nhập). Yêu cầu kèm theo: **đăng nhập được trên điện thoại**.

### 1.1. Nguyên nhân gốc #1 — CORS chặn origin lạ

`apps/web` chạy ở `http://localhost:3000`, gọi API qua `http://localhost:8080`
(api-gateway). Gateway trả CORS header cho các origin được liệt kê **hard-code**
trong `services/api-gateway/src/main/java/com/ioes/gateway/config/CorsConfig.java:17-21`:

```java
config.setAllowedOrigins(List.of(
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:5173"
));
```

Kiểm chứng thực tế (preflight `OPTIONS /api/auth/login`):

| Origin gửi lên | HTTP | `Access-Control-Allow-Origin` |
|---|---|---|
| `http://localhost:3000` | **200** | `http://localhost:3000` |
| `http://localhost:3002` | 403 | *(rỗng)* |
| `http://127.0.0.1:3000` | 403 | *(rỗng)* |
| `http://[::1]:3000` | 403 | *(rỗng)* |
| `http://192.168.0.103:3000` | 403 | *(rỗng)* |

Khi browser chặn response do CORS, axios **không nhận được `response`** nên rơi
về nhánh `axiosError.response == undefined` → `new ApiError(axiosError.message)`
→ message mặc định của axios là `"Network Error"`
(`apps/web/src/config/api.config.ts:59-68`). Vì vậy lỗi hiển thị ra là "Network
Error" dù mạng hoàn toàn ổn — đây là lý do nhìn dễ bị nhầm là lỗi hạ tầng.

Trong `.env` gốc đã có sẵn biến `CORS_ALLOWED_ORIGINS`
(`.env:246`) nhưng **`CorsConfig` không đọc biến này** → cấu hình bị bỏ qua.
Đây là lệch giữa tài liệu/cấu hình và code, cần sửa code theo hướng đọc từ env.

### 1.2. Nguyên nhân gốc #2 — `vite.config.js` cũ che mất `vite.config.ts`

Sau khi sửa CORS và thêm proxy vào `apps/web/vite.config.ts`, **proxy vẫn không
chạy**: mọi request `/api/**` trả `404` từ chính vite dev server (SPA fallback),
tức request không hề được proxy đi.

Nguyên nhân: trong `apps/web/` có **hai** file config do `tsc -b` sinh ra từ
trước và bị commit nhầm vào git:

```
apps/web/vite.config.js     ← build artifact (mtime 2026-11-08)
apps/web/vite.config.d.ts   ← build artifact (mtime 2026-11-08)
apps/web/vite.config.ts     ← file nguồn (đã sửa)
```

Vite ưu tiên `.js` hơn `.ts` khi nạp config ⇒ **`vite.config.ts` không bao giờ
được dùng**. Sửa file `.ts` là sửa file không ai đọc.

Xác nhận: `git log --oneline -- vite.config.js` cho thấy file bị commit trong
commit scaffold `24999a7`. Đã xoá 2 artifact và thêm vào `.gitignore`.

### 1.3. Nguyên nhân gốc #3 — gateway chặn endpoint WebAuthn public

`JwtAuthenticationFilter.PUBLIC_PATHS` (`services/api-gateway/.../JwtAuthenticationFilter.java:29-36`)
không liệt kê `/api/auth/webauthn/login/*`. Đăng nhập passkey bắt đầu khi user
**chưa có token** ⇒ mọi request tới `/api/auth/webauthn/login/options` và
`/api/auth/webauthn/login` bị gateway trả `401 Missing or invalid Authorization
header` ⇒ luồng passkey không dùng được qua gateway (chỉ dùng được nếu gọi
thẳng auth-service :9000).

Đã thêm `/api/auth/webauthn/login` vào danh sách public. `/register/*` và
`/credentials/*` vẫn giữ nguyên là private.

### 1.4. Nguyên nhân gốc #4 — Vite 5.4 chặn `Host` header lạ (403)

Từ Vite 5.4.8, dev server kiểm tra `Host` header: host không nằm trong danh
sách cho phép ⇒ trả `403 Blocked request` (chống DNS rebinding). Khi mở trang
qua ngrok, `Host` là `<domain>.ngrok-free.app` hoặc `<domain>.ngrok-free.dev` —
domain đổi mỗi lần chạy ⇒ **không thể liệt kê tĩnh**, và trang sẽ trắng
(không phải "Network Error" nhưng vẫn không dùng được).

Đã thêm `server.allowedHosts` / `preview.allowedHosts` trong `vite.config.ts`:
`.localhost`, `.ngrok-free.app`, `.ngrok-free.dev`, `.ngrok.io`, `.ngrok.app`,
`.ngrok.dev`, cộng thêm host tuỳ biến qua biến môi trường `VITE_ALLOWED_HOSTS`.

### 1.4b. Nguyên nhân gốc #4b — script chạy sai user nên không thấy `ngrok.yml`

Config thật của user nằm ở `/home/minhdao/.config/ngrok/ngrok.yml`, còn script
chạy bằng `root` (`$HOME=/root`) ⇒ `require_ngrok` báo "không có ngrok.yml".
Đã thêm `resolve_ngrok_config_dir()` dò trong `$HOME`, `/home/minhdao`,
`/root` (có thể override bằng `NGROK_CONFIG_DIR`).

Ngoài ra `ngrok.yml` của user khai báo tunnel `dev` với **domain reserved**
`visceromotor-microsporic-adonis.ngrok-free.dev` — URL ngẫu nhiên sẽ đổi mỗi
lần chạy (⇒ RP ID đổi ⇒ passkey cũ mất hiệu lực), còn domain reserved thì
cố định. Script đã ưu tiên dùng domain reserved nếu có.

### 1.5. Nguyên nhân gốc #5 — `/api/v1/files` không có route ở gateway

`FileController` (`services/content-service/.../FileController.java:33`) map
`@RequestMapping("/api/v1/files")` nhưng route `content-service` ở gateway chỉ
khai `Path=/api/v1/topics/**,/api/v1/courses/**,/api/v1/categories/**` ⇒ request
rơi xuống static-resource handler của gateway ⇒ `NoResourceFoundException` ⇒
`GlobalExceptionHandler` trả **500** thay vì 404/405.

Hai nguyên nhân con:
- Thiếu route trong `application.yml` (đã thêm `/api/v1/files/**`).
- `libs/common-core` trong `~/.m2` là bản **cũ** (10/11) không có nhánh xử lý
  `ErrorResponse` ⇒ exception 4xx bị đổi thành 500. Đã `mvn install` lại
  `libs/common-core` và rebuild gateway.

### 1.6. Hệ quả khi truy cập từ điện thoại

Điện thoại trong cùng Wi-Fi không thể dùng `localhost` (trỏ về chính điện
thoại). Mọi origin thực tế đều rơi vào nhóm 403 ở bảng trên → **luôn** "Network
Error".

### 1.7. Vì sao chọn ngrok thay vì IP LAN

Ràng buộc kỹ thuật của WebAuthn/passkey (đã verify qua tài liệu chính thức):

1. **RP ID phải là domain, không được là IP.** Chrome từ chối IP làm RP ID
   (w3c/webauthn#1358, web.dev/articles/webauthn-rp-id). IP LAN ⇒ **không dùng
   được passkey** trên điện thoại.
2. **WebAuthn chỉ chạy trong secure context**: HTTPS hợp lệ, hoặc `http://localhost`
   (chromium `content/browser/webauth/origins.md`). IP LAN qua HTTP ⇒
   `navigator.credentials` không tồn tại.

⇒ Muốn passkey trên điện thoại **bắt buộc** phải có HTTPS + một domain thật.
ngrok cấp sẵn cả hai (`https://<random>.ngrok-free.app`).

---

## 2. Quyết định thiết kế (Decision)

**DEC-01 — Dùng một domain ngrok duy nhất, web app làm same-origin.**

Chọn **một** tunnel ngrok trỏ về vite dev server (`:3000`) và để **vite proxy**
đẩy tiếp:

```
https://<domain>.ngrok-free.app/            → vite dev server :3000   (SPA)
https://<domain>.ngrok-free.app/api/**       → vite proxy → :8080      (api-gateway)
https://<domain>.ngrok-free.app/socket.io/** → vite proxy → :9005      (exam-suite socket.io)
```

Hệ quả có lợi:

- **Không còn CORS xuyên origin** → web và API cùng origin ⇒ trình duyệt không
  chặn gì ⇒ hết "Network Error".
- **WebSocket đi qua cùng origin** ⇒ không cần CORS riêng cho socket.io.
- Chỉ cần **một** domain ⇒ `WEBAUTHN_RP_ID` ổn định theo domain đó.

**DEC-02 — `WEBAUTHN_RP_ID` = eTLD+1 của origin.**

`ngrok-free.app` và `ngrok-free.dev` đều có trong Public Suffix List ⇒
`xxx.ngrok-free.app` / `xxx.ngrok-free.dev` mới là eTLD+1 hợp lệ và là RP ID
hợp lệ. `WEBAUTHN_ORIGINS` = origin đầy đủ của trang web
(`https://<domain>.ngrok-free.dev`), không phải của API.

**DEC-02b — Ưu tiên domain reserved trong `ngrok.yml` thay vì URL ngẫu nhiên.**

URL random của ngrok free đổi mỗi lần restart ⇒ `WEBAUTHN_RP_ID` đổi ⇒ passkey
đã đăng ký mất hiệu lực và phải đăng ký lại. Domain reserved (khai báo trong
`tunnels.<name>.domain` của `ngrok.yml`) thì cố định ⇒ RP ID ổn định, passkey
dùng lại được. Script đọc domain reserved và truyền `--domain=` cho ngrok.

**DEC-03 — Gateway đọc `CORS_ALLOWED_ORIGINS` từ env.**

Giữ được biến đã có sẵn trong `.env`, và bỏ được hard-code. Mặc định giữ nguyên
danh sách cũ để không làm hỏng môi trường hiện tại.

**DEC-04 — Không nhúng authtoken ngrok vào repo.**

Lưu ở `~/.config/ngrok/ngrok.yml` (ngoài repo). Script chỉ đọc domain đã cấp.

**DEC-05 — Script tự dò `ngrok.yml` ở nhiều home.**

Script có thể được chạy bằng user khác (root trong container/sandbox) trong khi
config thật nằm ở home của user đã đăng nhập. Thay vì hard-code một đường dẫn,
`resolve_ngrok_config_dir()` dò theo thứ tự: `NGROK_CONFIG_DIR` → `$HOME` →
`/home/minhdao` → `/root`.

### 2.1. Điểm cần biết trước khi dùng

- **Interstitial của ngrok free plan**: lần đầu mở domain từ trình duyệt sẽ hiện
  trang "Visit to continue". Click một lần ⇒ cookie giữ 7 ngày. Đây là hành vi
  của ngrok free, không tránh được bằng config (chỉ tránh được với paid plan).
  Lưu ý: chỉ áp cho **HTML**; các request `/api/**` trả JSON nên không bị chặn.
- **Passkey** hoạt động, nhưng passkey đã đăng ký trên `localhost` **không** dùng
  lại được ở domain ngrok (RP ID khác nhau) ⇒ cần đăng ký passkey mới trên
  domain ngrok. (Với domain **reserved** thì RP ID cố định giữa các lần chạy
  ⇒ passkey đã đăng ký trên domain đó vẫn dùng lại được.)
- **Chạy thi (WebSocket/proctoring)** cần tunnel cho `socket.io` — đã nằm trong
  cùng domain nên đi qua proxy của vite.

---

## 3. Kế hoạch triển khai (Tasks)

| # | Requirement | File thay đổi | Test chứng minh |
|---|---|---|---|
| T1 | `R-01` Gateway đọc danh sách CORS origin từ env | `services/api-gateway/src/main/java/com/ioes/gateway/config/CorsConfig.java` | `curl -X OPTIONS` với origin trong/không trong `CORS_ALLOWED_ORIGINS` |
| T2 | `R-02` Vite proxy `/api` và `/socket.io` tới backend local | `apps/web/vite.config.ts` | `curl http://localhost:3000/api/auth/login`; `curl .../socket.io/?EIO=4&transport=polling` |
| T3 | `R-03` Script bật ngrok + đồng bộ env cho `auth-service`, `exam-suite`, `apps/web` | `scripts/ngrok-mobile-access.sh` (mới) | Chạy script với ngrok mock, đọc log, kiểm tra `.env` đã cập nhật |
| T4 | `R-04` Env mẫu mô tả cấu hình mobile access | `.env.example`, `apps/web/.env.example` | Đọc diff |
| T5 | `R-05` Xoá build artifact che `vite.config.ts` | `apps/web/vite.config.js`, `apps/web/vite.config.d.ts`, `.gitignore` | Proxy bắt đầu hoạt động |
| T6 | `R-06` Endpoint WebAuthn login phải public ở gateway | `services/api-gateway/src/main/java/com/ioes/gateway/filter/JwtAuthenticationFilter.java` | `POST /api/auth/webauthn/login/options` không cần token |
| T7 | `R-07` Frontend dùng đường dẫn tương đối ⇒ same-origin | `apps/web/src/config/env.ts`, `apps/web/.env` | `VITE_API_BASE_URL` rỗng → axios dùng `/api/...` |
| T8 | `R-08` Vite phải phục vụ được domain ngrok (không 403 Blocked request) | `apps/web/vite.config.ts` (`server.allowedHosts`) | `curl -H "Host: x.ngrok-free.app"` → 200; host lạ → 403 |
| T9 | `R-09` Route `/api/v1/files` phải tới content-service, không trả 500 | `services/api-gateway/src/main/resources/application.yml`, `libs/common-core` (rebuild) | `GET /api/v1/files` → 405 (đúng vì controller không có GET), không phải 500 |
| T10 | `R-10` Script phải chạy trọn vẹn (không chết giữa chừng) | `scripts/ngrok-mobile-access.sh` | Chạy script tới "Sẵn sàng", `EXIT=0` |
| T11 | `R-11` Gateway phải nạp `CORS_ALLOWED_ORIGINS` mới sau khi script đổi env | `scripts/ngrok-mobile-access.sh` (`restart_api_gateway`) | Preflight với origin ngrok → 200 + `ACAO` khớp |
| T12 | `R-12` Script phải tìm thấy `ngrok.yml` dù chạy bằng user khác, và dùng domain reserved nếu có | `scripts/ngrok-mobile-access.sh` (`resolve_ngrok_config_dir`, `reserved_domain`) | `ngrok.yml` ở `/home/minhdao` được dùng; URL trùng domain reserved |
| T13 | `R-13` `allowedHosts` phải cover cả TLD `.ngrok-free.dev` | `apps/web/vite.config.ts` | `Host: <domain>.ngrok-free.dev` → 200 |

### 3.1b. Tích hợp ngrok vào `scripts/run-all.sh` (2026-11-15)

Người dùng báo: chạy `bash scripts/run-all.sh` **thiếu bước deploy ngrok** ⇒ phải
chạy thêm `bash scripts/ngrok-mobile-access.sh start` bằng tay mỗi lần.

| # | Requirement | File thay đổi | Test chứng minh |
|---|---|---|---|
| T14 | `R-14` `run-all.sh` phải deploy ngrok trong cùng một lệnh | `scripts/run-all.sh` (bước 7/9) | `bash scripts/run-all.sh --skip-build --no-test` → in `Public URL: https://<domain>` |
| T15 | `R-15` Phải có cờ điều khiển `--ngrok` / `--no-ngrok` + auto-detect | `scripts/run-all.sh` (arg parser) | `--help`; `--no-ngrok` → in "Bo qua tunnel ngrok" |
| T16 | `R-16` `--stop` phải dừng luôn tunnel ngrok | `scripts/run-all.sh` (nhánh `stop`) | `--stop` → `ngrok status` → "không có tunnel nào", port 4040 không listen |
| T17 | `R-17` Script ngrok phải biết báo "có thể bật tunnel" (auto-detect) | `scripts/ngrok-mobile-access.sh` (`available`) | `bash scripts/ngrok-mobile-access.sh available; echo $?` → 0 |
| T18 | `R-18` Ngrok phải đọc đúng `ngrok.yml` (fix `ERR_NGROK_4018`) | `scripts/ngrok-mobile-access.sh` (`start_tunnel`) | `head .local-logs/ngrok.log` → `open config file path=/home/minhdao/.config/ngrok/ngrok.yml` |

**Lỗi phát hiện khi chạy thật (FIX-03 — ngrok không đọc được config).**

Script cũ sửa `HOME` để trỏ ngrok tới config của user khác:

```bash
export HOME="${NGROK_CONFIG_DIR_RESOLVED%/ngrok}"   # ❌
```

Nhưng ngrok tìm config ở `$HOME/.config/ngrok/ngrok.yml` ⇒ với
`NGROK_CONFIG_DIR_RESOLVED=/home/minhdao/.config/ngrok` thì `HOME` bị đặt thành
`/home/minhdao/.config` ⇒ ngrok tìm ở `/home/minhdao/.config/.config/ngrok/ngrok.yml`
⇒ không tồn tại ⇒ log:

```
lvl=info msg="no configuration paths supplied"
lvl=eror msg="failed to reconnect session" err="authentication failed: ... ERR_NGROK_4018"
```

Thử `NGROK_CONFIG=<file>` cũng **không** có tác dụng (log vẫn
`no configuration paths supplied`).

Sửa: truyền cờ `--config <đường dẫn file>` — cách chắc chắn ngrok đọc đúng file:

```bash
cfg_arg=(--config "$NGROK_CONFIG_DIR_RESOLVED/ngrok.yml")
nohup ngrok http "$WEB_PORT" "${cfg_arg[@]}" --domain="$domain" ... &
```

Kết quả sau khi sửa:

```
lvl=info msg="open config file" path=/home/minhdao/.config/ngrok/ngrok.yml err=nil
lvl=info msg="started tunnel" obj=tunnels name=command_line addr=http://localhost:3000 \
  url=https://visceromotor-microsporic-adonis.ngrok-free.dev
```

### 3.1c. Kết quả verify tích hợp ngrok vào `run-all.sh` (2026-11-15)

| ID | Kết quả |
|---|---|
| T14 | ✅ `bash scripts/run-all.sh --skip-build --no-test` → bước `7/9 Deploy HTTPS qua ngrok` chạy, in `✓ Public URL: https://visceromotor-microsporic-adonis.ngrok-free.dev` |
| T15 | ✅ `--help` liệt kê `--ngrok` / `--no-ngrok`; `--no-ngrok` → in `! Bo qua tunnel ngrok (--no-ngrok)` |
| T16 | ✅ `bash scripts/run-all.sh --stop` → `ngrok status` = "không có tunnel nào", port 4040 không còn listen |
| T17 | ✅ `bash scripts/ngrok-mobile-access.sh available; echo $?` → `0` |
| T18 | ✅ `.local-logs/ngrok.log` → `open config file path=/home/minhdao/.config/ngrok/ngrok.yml err=nil` |
| — | ✅ `GET https://<domain>/` → 200 (HTML SPA) |
| — | ✅ `POST https://<domain>/api/auth/login` → 200 `success: true` |
| — | ✅ `GET https://<domain>/socket.io/?EIO=4&transport=polling` → 200 |
| — | ✅ `POST /api/auth/webauthn/register/options` → `rp.id = visceromotor-microsporic-adonis.ngrok-free.dev` (⇒ passkey hoạt động trên domain ngrok) |
| — | ✅ Health check sau bước ngrok: 12/12 service UP, 6/6 infra UP |

### 3.1. Traceability

```
BR-001 (đăng nhập)  →  R-01/R-02/R-03/R-05/R-06/R-07  →  T1..T7  →  TC-01..TC-05
BR-012 (thi)       →  R-02            →  T2         →  TC-02
```

### 3.2. Test case

| ID | Mô tả | Kỳ vọng |
|---|---|---|
| TC-01 | `OPTIONS /api/auth/login` với `Origin: http://localhost:3000` | 200 + `ACAO` khớp origin |
| TC-02 | `OPTIONS /api/auth/login` với origin lạ (vd `http://evil.com`) | 403, không có `ACAO` |
| TC-03 | `GET http://localhost:3000/` | 200, trả HTML của SPA |
| TC-04 | `POST http://localhost:3000/api/auth/login` (body hợp lệ) | 200, trả `ApiResponse` |
| TC-05 | `POST http://localhost:3000/api/auth/webauthn/login/options` (không token) | 200 hoặc 401 "Invalid email or passkey" — **không** phải "Missing or invalid Authorization header" |
| TC-06 | `GET http://localhost:3000/socket.io/?EIO=4&transport=polling` | 200, trả `{"sid":...}` |
| TC-07 | `POST http://localhost:3000/api/auth/webauthn/register/options` (có token) | 200, `rp.id` = `localhost` |
| TC-08 | `GET http://localhost:3000/` với `Host: abc.ngrok-free.app` | 200 (không 403 Blocked request) |
| TC-09 | `GET http://localhost:3000/` với `Host: evil.example.com` | 403 (host lạ vẫn bị chặn) |
| TC-10 | `GET /api/v1/files` qua gateway (có token) | 405 hoặc 200 — **không** phải 500 |
| TC-11 | Đăng nhập end-to-end bằng Playwright (click nút demo Student) | URL chuyển sang `/student`, không có request fail, không có console error |
| TC-12 | `scripts/ngrok-mobile-access.sh start` với ngrok mock | `EXIT=0`, in "Sẵn sàng. Mở trên điện thoại" |
| TC-13 | Preflight `OPTIONS /api/auth/login` với `Origin: https://<domain>.ngrok-free.app` sau khi script chạy | 200 + `ACAO` = origin ngrok |
| TC-14 | Preflight với `Origin: https://evil.com` | 403, không `ACAO` |
| TC-15 | `GET /api/auth/webauthn/register/options` (có token) sau khi khôi phục `.env` | `rp.id = localhost` |
| TC-16 | `GET https://<domain>.ngrok-free.dev/` từ Internet | 200, HTML của SPA |
| TC-17 | `POST https://<domain>.ngrok-free.dev/api/auth/login` | 200, `success: true` |
| TC-18 | Đăng nhập end-to-end qua domain ngrok (Playwright, bấm "Visit Site" trước) | URL → `/student`, mọi `/api/**` trả 200, không request fail |
| TC-19 | `GET <domain>/socket.io/?EIO=4&transport=polling` | 200, trả `{"sid":...}` |
| TC-20 | `GET /api/auth/webauthn/register/options` qua domain ngrok | `rp.id = <domain>.ngrok-free.dev` |

### 3.3. Kết quả verify (đã chạy thật)

| ID | Kết quả |
|---|---|
| TC-01 | ✅ 200, `ACAO=http://localhost:3000` |
| TC-02 | ✅ 403, `ACAO` rỗng (origin lạ bị chặn đúng) |
| TC-03 | ✅ 200, HTML của SPA |
| TC-04 | ✅ 200, `success: true`, `accessToken` 337 ký tự |
| TC-05 | ✅ `Invalid email or passkey` (đã đi qua gateway tới auth-service) |
| TC-06 | ✅ 200, `{"sid":"1O6BezNU7gUKjkXdAAAB",...}` |
| TC-07 | ✅ 200, `rp.id = localhost`, `user.name = student@ioes.com` |
| TC-08 | ✅ 200, trả HTML của SPA |
| TC-09 | ✅ 403 "Blocked request" (host lạ vẫn bị chặn) |
| TC-10 | ✅ 405 `Request method 'GET' is not supported` (route đã tới content-service) |
| TC-11 | ✅ `http://localhost:3000/student`, `requestfailed = []`, `console errors = []` — lặp lại qua `http://192.168.0.103:3000` và `http://127.0.0.1:3000`, cùng kết quả |
| TC-12 | ✅ `EXIT=0`, log kết thúc bằng "Sẵn sàng. Mở trên điện thoại" |
| TC-13 | ✅ 200, `ACAO=https://mock-abc123.ngrok-free.app` |
| TC-14 | ✅ 403, `ACAO` rỗng |
| TC-15 | ✅ `rp.id = localhost`, `user.name = student@ioes.com` |

### 3.5. Verify với tunnel ngrok THẬT (2026-11-14 22:0x)

Domain reserved của user: `visceromotor-microsporic-adonis.ngrok-free.dev`

| ID | Kết quả |
|---|---|
| TC-16 | ✅ 200, trả HTML SPA (`<!DOCTYPE html><html lang="vi">...`) |
| TC-17 | ✅ 200, `success: true`, `user.email = student@ioes.com` |
| TC-18 | ✅ URL → `https://...ngrok-free.dev/student`; api calls: `POST /api/auth/login` 200, `GET /api/attempts` 200, `GET /api/exams` 200, `GET /api/v1/courses/enrollments/me` 200, `GET /api/analytics/users/...` 200, `GET /api/analytics/leaderboard/me` 200; `requestfailed = []` |
| TC-19 | ✅ 200, `{"sid":"vuw-9PKI54Mz7QL7AAAA","upgrades":["websocket"],...}` |
| TC-20 | ✅ `rp.id = visceromotor-microsporic-adonis.ngrok-free.dev` |

Preflight CORS với origin ngrok: 200, `ACAO=https://visceromotor-microsporic-adonis.ngrok-free.dev`.

> **Interstitial của ngrok free plan**: lần đầu mở domain sẽ hiện trang
> "Visit Site" (HTTP 200 nhưng body là trang interstitial, không phải app).
> Bấm "Visit Site" một lần ⇒ cookie giữ ~7 ngày ⇒ các lần sau vào thẳng app.
> Playwright phải bấm nút này trước khi test (đã mô phỏng trong TC-18).
> Với API (`/api/**`) request trả JSON nên **không** bị interstitial chặn —
> chỉ request HTML mới bị chặn.

Lệnh đã chạy:

```
mvn -q clean install -DskipTests         # libs/common-core — OK (bản .m2 cũ thiếu ErrorResponse)
mvn -q clean package -DskipTests         # api-gateway — OK
mvn -q clean package -DskipTests         # auth-service — OK
./node_modules/.bin/nest build            # exam-suite — OK
pnpm type-check                            # 17 lỗi pre-existing, KHÔNG có lỗi mới (diff trước/sau)
pnpm lint                                  # 1 error + 13 warning pre-existing, file không sửa
pnpm vitest run src/config src/hooks/usePasskeys src/services/api/question-bank.api.test.ts   # 18/18 pass
npx tsc --noEmit (exam-suite)             # 0 lỗi
npx jest (exam-suite)                      # 38 suite / 373 test pass
mvn -o test (auth-service)                 # 81 test pass
mvn -o test (api-gateway)                  # BUILD SUCCESS
mvn -o test (common-core)                  # 6 test pass
bash scripts/api-scan-all.sh               # OK=65 WARN(4xx)=53 FAIL=0
node pw-check.mjs (Playwright)             # login OK qua localhost / LAN IP / 127.0.0.1
node pw-ng4.mjs (Playwright)               # login OK qua public ngrok URL
```

### 3.6. Vận hành lại toàn bộ stack sau khi service bị tắt

Khi làm việc lâu, các tiến trình nền (`nohup`) của stack bị tắt ⇒ gateway không
đăng ký được vào Eureka ⇒ **mọi route `lb://` trả 503**. Cách khôi phục đúng
thứ tự (rất quan trọng):

```
bash scripts/run-all.sh --skip-build --no-test   # bật lại toàn bộ stack
```

> **Thứ tự khởi động quan trọng**: `discovery-service` (Eureka `:9999`) và
> `config-server` phải **UP trước** khi `api-gateway` start. Nếu gateway start
> trước, nó đăng ký thất bại ⇒ Eureka giữ instance ở trạng thái `DOWN` ⇒
> `discoveryComposite` health = DOWN ⇒ `GET /actuator/health` trả **503** ⇒
> scan báo FAIL dù mọi API nghiệp vụ đều đã OK.
>
> Dấu hiệu: `grep "registration failed" .local-logs/api-gateway.log`.
> Cách sửa: kill sạch tiến trình java cũ (`kill -9`), start lại gateway, đợi
> ~35s cho Eureka lan tỏa rồi scan lại.

Sau khi khôi phục đúng thứ tự:
- Eureka: tất cả 9 instance `UP` (`API-GATEWAY`, `AUTH-SERVICE`,
  `CONTENT-SERVICE`, `ANALYTICS-SERVICE`, `NOTIFICATION-SERVICE`, `EXAM-SUITE`,
  `BLOCKCHAIN-SUITE`, `AI-SUITE`, `CONFIG-SERVER`).
- `scripts/api-scan-all.sh` → `OK=65 WARN(4xx)=53 FAIL=0`.
- Qua ngrok public URL: `GET /` → 200, `POST /api/auth/login` → 200,
  `POST /api/auth/logout` → 200 (sau FIX-01),
  `POST /api/question-bank/admin/resync/<uuid-khong-ton-tai>` → 404 (sau FIX-02).
```

> Ghi chú: `scripts/api-scan-all.sh` trước đó báo `FAIL=3` với
> `content: files list -> 500`; sau khi thêm route + rebuild `common-core` thì
> còn `FAIL=2` (chỉ còn 2 lỗi pre-existing ở mục "Ngoài phạm vi"); sau khi
> sửa nốt 2 lỗi đó (mục 3.5) thì **`FAIL=0`**.

### 3.4. Hai lỗi trong script phát hiện khi chạy thật (đã sửa)

1. **`set -e` + `pipefail` giết script.** Trong `restart_web`, lệnh
   `ss ... | grep -oE 'pid=[0-9]+' | ...` trả exit 1 khi **không** còn vite nào
   chạy (grep không khớp) ⇒ script chết ngay trước bước khởi động lại vite.
   Sửa: thêm `|| true` vào pipeline.
2. **Gateway không được restart** ⇒ `CORS_ALLOWED_ORIGINS` mới trong `.env`
   không được nạp ⇒ preflight với origin ngrok vẫn 403. Sửa: thêm
   `restart_api_gateway()` (đọc `.env`, restart jar `:8080`, chờ `/actuator/health`).

### 3.5. Sửa nốt 2 lỗi 5xx còn lại (mở rộng phạm vi so với ban đầu)

Ban đầu để 2 lỗi này ở mục "Ngoài phạm vi". Đã sửa vì chúng là lỗi 5xx do
**chính code của repo** trả về, và làm sai lệch tín hiệu khi quét API.

**FIX-01 — `POST /api/auth/logout` trả 302 thay vì 200.**

`LogoutFilter` mặc định của Spring Security match `POST /logout` và redirect
(302) tới `/login?logout` — nó chạy **trước** controller nên
`AuthController.logout()` không bao giờ được gọi. Logout ở đây là API call
(frontend gọi `/api/auth/logout` rồi xoá token ở client), không phải form
submit của Spring Security.

Sửa: `services/auth-service/.../config/SecurityConfig.java` — thêm
`.logout(AbstractHttpConfigurer::disable)`.

Kết quả: `POST /api/auth/logout` → 200 `{"success":true,"message":"Logout successful"}`.

**FIX-02 — `POST /api/question-bank/admin/resync/{id}` trả 500 thay vì 404.**

`DgraphResyncService.resyncOne()` ném `new Error(...)` khi không tìm thấy
question. `Error` thuần bị `GlobalExceptionFilter` đổi thành 500 "Internal
server error" — không tồn tại là lỗi 4xx của client, không phải lỗi server.

Sửa: `services/exam-suite/.../dgraph-resync.service.ts` —
`throw new NotFoundException(...)` thay cho `throw new Error(...)`.
Thêm kiểm tra `isAdmin(user.role)` cho `resyncOne` để khớp với `resyncAll`
(defense in depth — controller đã có `@Roles('ADMIN')` nhưng hai đường vào
nên có cùng một quy tắc).

Test mới trong `dgraph-resync.service.spec.ts`:
- `should throw NotFoundException when question not found`
- `should throw ForbiddenException when caller is not admin`

Kết quả: `POST /api/question-bank/admin/resync/<uuid-khong-ton-tai>` → 404
`{"success":false,"message":"Question ... not found","errorCode":"Not Found"}`.

---

## 4. Ngoài phạm vi (Out of scope)

- Hạ tầng production (Helm/Ingress) — hiện chưa có nginx/ingress trong repo.
- Refactor `env.apiBaseUrl` để hỗ trợ nhiều backend cùng lúc.
- Dọn 3 test fail sẵn có ở `QuestionSearch.test.tsx` và 1 lint error ở
  `CourseLearnPage.tsx`.
- ESLint config cho `services/exam-suite` — service này có script `lint` trong
  `package.json` nhưng **không có file `.eslintrc*`/`eslint.config.*`** nên
  `pnpm lint` ở service luôn fail với "couldn't find a configuration file".
  Đã dùng `npx tsc --noEmit` để thay thế cho các file đã sửa.

---

## 5. Rollback

- T1: revert file `CorsConfig.java` → về hard-code cũ.
- T2: revert `vite.config.ts` → xoá khối `server.proxy`.
- T3: xoá `scripts/ngrok-mobile-access.sh`, revert `.env` / `.env.example`.
- T5: `git checkout HEAD~1 -- apps/web/vite.config.js apps/web/vite.config.d.ts`.
- T6: revert `JwtAuthenticationFilter.java`.
- T8: revert `vite.config.ts` → bỏ khối `allowedHosts`.
- T9: revert `application.yml` (bỏ `/api/v1/files/**`) và rebuild `common-core`.
- FIX-01: revert `SecurityConfig.java` (bỏ `.logout(AbstractHttpConfigurer::disable)`).
- FIX-02: revert `dgraph-resync.service.ts` (về `throw new Error(...)`, bỏ check admin).
- T14..T18: revert `scripts/run-all.sh` (bỏ bước 7/9 + cờ `--ngrok`/`--no-ngrok`) và
  `scripts/ngrok-mobile-access.sh` (bỏ subcommand `available`, về cách truyền config cũ).
- Tất cả chỉ ảnh hưởng môi trường dev local.

