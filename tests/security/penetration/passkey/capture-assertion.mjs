// Capture một assertion WebAuthn hợp lệ (dùng Chrome CDP Virtual Authenticator).
//
// Mục đích: lấy payload POST /api/auth/webauthn/login để dùng cho các script
// tấn công (replay, tamper origin, clone authenticator).
//
// Output: ghi JSON ra /tmp/passkey-assertion.json
//   { "loginOptions": {...}, "loginBody": {...}, "rpId": "...", "origin": "..." }
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { resetDemoPasskeys, resetRateLimit } from './demo-helpers.mjs';

const BASE = process.env.TARGET_ORIGIN || 'https://visceromotor-microsporic-adonis.ngrok-free.dev';
const EMAIL = process.env.TEST_EMAIL || 'student@ioes.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Test@123';
const OUT = process.env.OUT_FILE || '/tmp/passkey-assertion.json';

const log = (...a) => console.log('[capture]', ...a);

/**
 * Reset counter rate limit trong Redis.
 *
 * `/webauthn/login/options` bị giới hạn 20 req/60s/IP. Khi chạy cả bộ demo
 * liên tiếp, các demo trước đã dùng hết hạn mức ⇒ bước đăng nhập passkey sẽ
 * trả 429 và script bắt payload thất bại. Reset trước khi assert.
 */

const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ baseURL: BASE });
const page = await context.newPage();

const cdp = await context.newCDPSession(page);
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
    },
});

// Bắt body của POST /webauthn/login
let capturedBody = null;
page.on('request', async (req) => {
    if (req.url().includes('/webauthn/login') && req.method() === 'POST') {
        try {
            capturedBody = JSON.parse(req.postData() || 'null');
            log('đã bắt được POST /webauthn/login');
        } catch { /* ignore */ }
    }
});

await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

// Ngrok interstitial
const interstitial = page.locator('a:has-text("Visit Site"), button:has-text("Visit Site")');
if ((await interstitial.count().catch(() => 0)) > 0) {
    await interstitial.first().click();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2500);
}

// Đăng nhập mật khẩu để có session
await page.getByLabel(/email/i).first().fill(EMAIL);
await page.getByLabel(/mật khẩu|password/i).first().fill(PASSWORD);
await page.getByRole('button', { name: /đăng nhập|sign in|login/i }).first().click();
await page.waitForURL(/\/(student|admin|instructor)/, { timeout: 20000 });
log('đăng nhập mật khẩu OK');

// Dọn passkey của virtual authenticator cũ (nếu có) — account demo tích tụ
// credential qua mỗi lần chạy và sẽ chạm giới hạn 10 passkey/account.
const removed = resetDemoPasskeys(EMAIL);
if (removed > 0) log(`đã xoá ${removed} passkey cũ của virtual authenticator`);

// Đăng ký passkey (nếu chưa có) để chắc chắn có credential
await page.goto('/student/profile', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const secTab = page.getByRole('button', { name: /bảo mật|security/i }).first();
if (await secTab.count().catch(() => 0)) {
    await secTab.click();
    await page.waitForTimeout(600);
    const addBtn = page.getByRole('button', { name: /thêm passkey|add passkey/i }).first();
    if (await addBtn.isVisible().catch(() => false)) {
        await addBtn.click();
        await page.waitForTimeout(3500);
        log('đã thử đăng ký passkey');
    }
}

// Logout
await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
const logoutBtn = page.locator('button[aria-label*="Đăng xuất" i], button[aria-label*="Logout" i]').first();
if ((await logoutBtn.count().catch(() => 0)) > 0) {
    await logoutBtn.click();
    await page.waitForTimeout(1500);
}

// Đăng nhập bằng passkey → bắt payload
await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);

const pkBtn = page.getByRole('button', { name: /passkey/i }).first();
if (!(await pkBtn.isVisible().catch(() => false))) {
    log('KHÔNG thấy nút passkey — isSecureContext =', await page.evaluate(() => window.isSecureContext));
    await browser.close();
    process.exit(2);
}

resetRateLimit();
await pkBtn.click();
await page.waitForTimeout(5000);

if (!capturedBody) {
    log('KHÔNG bắt được payload');
    await browser.close();
    process.exit(3);
}

const out = {
    origin: BASE,
    rpId: new URL(BASE).hostname,
    email: EMAIL,
    loginBody: capturedBody,
};
writeFileSync(OUT, JSON.stringify(out, null, 2));
log('đã lưu ->', OUT);
log('credentialId =', capturedBody.credentialId);

await browser.close();
