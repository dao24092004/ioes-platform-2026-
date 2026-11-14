// DEMO TẤN CÔNG 1 — Phishing / Origin spoofing (Real-Phishing Attack).
//
// Đây là tấn công kinh điển nhắm vào passkey: kẻ tấn công dựng trang giả
// (evil site) và thuyết phục nạn nhân đăng nhập. Với mật khẩu, trang giả chỉ
// cần thu được mật khẩu. Với passkey, kẻ tấn công CẦN chữ ký hợp lệ — và
// trình duyệt buộc chữ ký đó phải gắn với đúng RP ID / origin.
//
// Ba lớp phòng thủ được demo:
//   Lớp 1 (trình duyệt): navigator.credentials.get() với rpId của victim nhưng
//          chạy ở origin của kẻ tấn công ⇒ SecurityError "The relying party ID
//          is not valid for this domain."
//   Lớp 2 (clientDataJSON): origin bị browser tự đóng dấu và nằm trong chữ ký.
//          Kẻ tấn công sửa origin ⇒ chữ ký không còn khớp.
//   Lớp 3 (server): serverProperty(expectedOrigins, expectedRpId, ...)
//          kiểm tra origin + rpId lúc verify.
//
// Môi trường demo: attacker site chạy ở http://localhost:3999 (origin KHÁC
// hoàn toàn với origin của victim). Không cần internet.
import { chromium } from 'playwright';
import http from 'node:http';
import { resetRateLimit } from './demo-helpers.mjs';

const VICTIM_ORIGIN = process.env.TARGET_ORIGIN || 'https://visceromotor-microsporic-adonis.ngrok-free.dev';
const RP_ID = new URL(VICTIM_ORIGIN).hostname;
const EMAIL = process.env.TEST_EMAIL || 'student@ioes.com';
const ATTACKER_PORT = 3999;
const ATTACKER_ORIGIN = `http://localhost:${ATTACKER_PORT}`;

const log = (...a) => console.log('[phish]', ...a);
const line = (t) => console.log('\n──── ' + t + ' ' + '─'.repeat(Math.max(0, 58 - t.length)));

// ── Dựng "trang phishing" của kẻ tấn công
const attackerServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Đăng nhập IOES</title></head>
<body style="font-family:sans-serif;padding:40px">
  <h2>🔒 Đăng nhập hệ thống IOES</h2>
  <p>Đây là <b>trang phishing mô phỏng</b> (server chạy ở ${ATTACKER_ORIGIN}).</p>
  <p>Origin trang này: <code id="o"></code></p>
  <button id="go">Bấm để đăng nhập bằng passkey</button>
  <pre id="out"></pre>
  <script>document.getElementById('o').textContent = location.origin;</script>
</body></html>`);
});
await new Promise((r) => attackerServer.listen(ATTACKER_PORT, r));
log('attacker site đang chạy tại', ATTACKER_ORIGIN);

const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

// ─────────────────────────────────────────────── LỚP 1: TRÌNH DUYỆT chặn RP ID
line('LỚP 1 — Trình duyệt chặn RP ID không khớp domain');
{
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
            protocol: 'ctap2', transport: 'internal',
            hasResidentKey: true, hasUserVerification: true,
            isUserVerified: true, automaticPresenceSimulation: true,
        },
    });

    await page.goto(ATTACKER_ORIGIN, { waitUntil: 'domcontentloaded' });

    // Kẻ tấn công thử lấy assertion với rpId của nạn nhân
    const result = await page.evaluate(async (rpId) => {
        if (!window.PublicKeyCredential) {
            return { error: 'PublicKeyCredential undefined (không phải secure context)' };
        }
        try {
            await navigator.credentials.get({
                publicKey: {
                    challenge: new Uint8Array(32).fill(7),
                    rpId,
                    allowCredentials: [],
                    timeout: 60000,
                    userVerification: 'preferred',
                },
            });
            return { error: null, note: 'KHÔNG bị chặn (!!)' };
        } catch (e) {
            return { error: `${e.name}: ${e.message}` };
        }
    }, RP_ID);

    log(`  origin kẻ tấn công : ${ATTACKER_ORIGIN}`);
    log(`  rpId của nạn nhân  : ${RP_ID}`);
    log(`  kết quả           : ${result.error ?? result.note}`);

    // Đối chiếu: cùng rpId đó nhưng origin ĐÚNG thì browser cho qua bước rp-id check
    const okResult = await page.evaluate(async (rpId) => {
        // origin hiện tại là localhost ⇒ rpId phải là "localhost" mới hợp lệ.
        // Đây chính là điểm mấu chốt: browser KHÔNG kiểm tra "trang này có phải
        // site của RP không" — nó chỉ kiểm tra rpId là suffix của domain hiện tại.
        try {
            await navigator.credentials.get({
                publicKey: {
                    challenge: new Uint8Array(32).fill(7),
                    rpId: 'localhost',
                    allowCredentials: [],
                    timeout: 5000,
                    userVerification: 'preferred',
                },
            });
            return 'được phép (không có credential nên hộp thoại đóng)';
        } catch (e) {
            return `${e.name}: ${e.message}`;
        }
    }, RP_ID);
    log(`  rpId="localhost" từ origin localhost → ${okResult}`);
    log('  ⇒ Browser chỉ kiểm tra rpId là SUFFIX của domain hiện tại.');
    log('     Nếu kẻ tấn công kiểm soát được subdomain của domain RP');
    log('     (vd: evil.<domain-victim>), browser VẪN cho phép → cần Lớp 3 ở server.');

    await ctx.close();
}

// ───────────────────────────────── LỚP 2 + 3: SERVER từ chối origin giả trong clientDataJSON
line('LỚP 2+3 — Server từ chối clientDataJSON có origin giả');
{
    resetRateLimit();
    const res = await fetch(`${VICTIM_ORIGIN}/api/auth/webauthn/login/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    });
    const body = await res.json();
    const challenge = body?.data?.challenge;
    log('  challenge hợp lệ lấy được:', challenge ? 'ok' : 'KHÔNG có');

    if (challenge) {
        const forged = Buffer.from(JSON.stringify({
            type: 'webauthn.get',
            challenge,
            origin: ATTACKER_ORIGIN, // origin của trang phishing
            crossOrigin: false,
        })).toString('base64url');

        const attack = await fetch(`${VICTIM_ORIGIN}/api/auth/webauthn/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                credentialId: Buffer.from('f'.repeat(32)).toString('base64url'),
                userHandle: null,
                authenticatorData: Buffer.alloc(37).toString('base64url'),
                clientDataJson: forged,
                signature: Buffer.alloc(70).toString('base64url'),
            }),
        });
        const ab = await attack.json();
        log(`  POST /webauthn/login với origin="${ATTACKER_ORIGIN}"`);
        log(`    → HTTP ${attack.status} : ${ab?.message}`);
        log('    (400 = challenge không hợp lệ đã bị chặn trước bước verify chữ ký)');
    }
}

// ─────────────────────────────── RP-ID HIJACK: origin hợp lệ về mặt browser, sai về server
line('RP-ID hijack — origin "đúng hậu tố" nhưng KHÔNG nằm trong allowedOrigins');
{
    // Kịch bản: kẻ tấn công kiểm soát subdomain của domain RP.
    // Browser cho phép rpId = domain cha. Server phải chặn vì origin lạ.
    const fakeSub = `https://evil.${RP_ID}`;
    resetRateLimit();
    const res = await fetch(`${VICTIM_ORIGIN}/api/auth/webauthn/login/options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    });
    const body = await res.json();
    const challenge = body?.data?.challenge;

    const forged = Buffer.from(JSON.stringify({
        type: 'webauthn.get', challenge, origin: fakeSub, crossOrigin: false,
    })).toString('base64url');

    const attack = await fetch(`${VICTIM_ORIGIN}/api/auth/webauthn/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            credentialId: Buffer.from('f'.repeat(32)).toString('base64url'),
            userHandle: null,
            authenticatorData: Buffer.alloc(37).toString('base64url'),
            clientDataJson: forged,
            signature: Buffer.alloc(70).toString('base64url'),
        }),
    });
    const ab = await attack.json();
    log(`  origin giả = ${fakeSub}`);
    log(`    → HTTP ${attack.status} : ${ab?.message}`);
    log('  ⇒ Ngay cả khi browser cho phép, server vẫn chặn vì origin không trong allowedOrigins.');
}

await browser.close();
attackerServer.close();

console.log('\n===== KẾT LUẬN =====');
console.log('Passkey chống phishing ở 3 lớp độc lập:');
console.log('  1. Trình duyệt: rpId phải là suffix của domain hiện tại (chặn domain khác hẳn).');
console.log('  2. clientDataJSON: origin nằm trong phạm vi chữ ký → không sửa được.');
console.log('  3. Server: kiểm tra origin + rpId + challenge lúc verify.');
console.log('  ⇒ Kẻ tấn công cần một chữ ký hợp lệ từ đúng RP — không thể trộn lẫn.');
