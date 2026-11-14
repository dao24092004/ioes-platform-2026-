// DEMO TẤN CÔNG 3 — Clone authenticator / Sign-count rollback.
//
// Kịch bản đúng như tấn công thật:
//   1. Nạn nhân đăng ký passkey, đăng nhập vài lần ⇒ server lưu sign_count = N.
//   2. Kẻ tấn công COPY khóa riêng từ thiết bị (đánh cắp / bị cưỡng chế).
//      Bản clone có counter BẮT ĐẦU LẠI TỪ 0 và tiến chậm hơn bản gốc.
//   3. Khi bản clone assert, nó trả counter NHỎ HƠN giá trị server đang lưu.
//      ⇒ Server phải từ chối (rollback detection).
//
// Vì không thể clone khóa thật trong demo, ta MÔ PHỎNG đúng trạng thái server
// nhìn thấy: nâng sign_count trong DB lên cao (như thể bản gốc đã assert
// nhiều lần hơn), rồi để authenticator ảo assert với counter thấp hơn.
//
// Kết quả mong đợi: HTTP 401 "Invalid email or passkey" + log backend ghi
// "Sign count went backwards for credential of user ... possible cloned authenticator".
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import { resetDemoPasskeys, resetRateLimit, sql } from './demo-helpers.mjs';

const BASE = process.env.TARGET_ORIGIN || 'https://visceromotor-microsporic-adonis.ngrok-free.dev';
const EMAIL = process.env.TEST_EMAIL || 'student@ioes.com';
const PASSWORD = process.env.TEST_PASSWORD || 'Test@123';
const PG = "PGPASSWORD=ioes_dev_password psql -h localhost -p 5433 -U ioes -d ioes_auth -tAc";

const log = (...a) => console.log('[clone]', ...a);
const q = (s) => sql(s);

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

let lastStatus = null;
let lastBody = null;
page.on('response', async (res) => {
    if (res.url().includes('/webauthn/login') && res.request().method() === 'POST') {
        lastStatus = res.status();
        lastBody = await res.text().catch(() => '');
    }
});

async function dismissNgrok() {
    const it = page.locator('a:has-text("Visit Site"), button:has-text("Visit Site")');
    if ((await it.count().catch(() => 0)) > 0) {
        await it.first().click();
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(2500);
    }
}

async function loginWithPassword() {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await dismissNgrok();
    await page.getByLabel(/email/i).first().fill(EMAIL);
    await page.getByLabel(/mật khẩu|password/i).first().fill(PASSWORD);
    await page.getByRole('button', { name: /đăng nhập|sign in|login/i }).first().click();
    await page.waitForURL(/\/(student|admin|instructor)/, { timeout: 20000 });
}

async function logout() {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const b = page.locator('button[aria-label*="Đăng xuất" i], button[aria-label*="Logout" i]').first();
    if ((await b.count().catch(() => 0)) > 0) {
        await b.click();
        await page.waitForTimeout(1500);
    }
}

async function passkeyLogin() {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const btn = page.getByRole('button', { name: /passkey/i }).first();
    if (!(await btn.isVisible().catch(() => false))) {
        log('nút passkey không hiện — isSecureContext =', await page.evaluate(() => window.isSecureContext));
        return false;
    }
    await btn.click();
    await page.waitForTimeout(4500);
    return true;
}

/**
 * Reset counter rate limit trong Redis.
 *
 * Endpoint `/webauthn/login/options` bị giới hạn 20 req/60s/IP. Khi chạy cả
 * bộ demo liên tiếp (đặc biệt là `run-all.sh`), các demo trước đó đã dùng
 * hết hạn mức ⇒ baseline của demo này sẽ trả 429 thay vì 200, và nhìn giống
 * hệt một lỗi cấu hình. Reset trước mỗi lần assert để kết quả demo phản ánh
 * đúng hành vi cần kiểm tra.
 */

// ---------------------------------------------------------------- baseline
await loginWithPassword();
log('đăng nhập mật khẩu OK');

// Dọn passkey của virtual authenticator cũ (nếu có) — account demo tích tụ
// credential qua mỗi lần chạy và sẽ chạm giới hạn 10 passkey/account.
const removed = resetDemoPasskeys(EMAIL);
if (removed > 0) log(`đã xoá ${removed} passkey cũ của virtual authenticator`);

// Đăng ký passkey (nếu chưa có) — dùng chính authenticator ảo
await page.goto('/student/profile', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const sec = page.getByRole('button', { name: /bảo mật|security/i }).first();
if (await sec.count().catch(() => 0)) {
    await sec.click();
    await page.waitForTimeout(600);
    const add = page.getByRole('button', { name: /thêm passkey|add passkey/i }).first();
    if (await add.isVisible().catch(() => false)) {
        await add.click();
        await page.waitForTimeout(3500);
    }
}

// Đăng nhập passkey lần 1 ⇒ baseline hợp lệ
await logout();
lastStatus = null;
resetRateLimit();
await passkeyLogin();
log('PASSKEY HỢP LỆ (baseline) → HTTP', lastStatus);

// ---------------------------------------------------------------- mô phỏng clone
const credRows = q(
    `select c.id, c.credential_id, c.sign_count from webauthn_credentials c ` +
    `join users u on u.id = c.user_id where u.email = '${EMAIL}' order by c.created_at desc`,
).split('\n').filter(Boolean);

if (credRows.length === 0) {
    log('không có credential nào để demo');
    await browser.close();
    process.exit(1);
}

const [credUuid, credIdB64, storedBefore] = credRows[0].split('|');
log('credential dùng để demo:', credIdB64, '| sign_count hiện tại =', storedBefore);

// Nâng counter trong DB ⇒ mô phỏng "bản gốc đã assert nhiều hơn bản clone"
const FAKE_HIGH = 9999;
q(`update webauthn_credentials set sign_count = ${FAKE_HIGH} where id = '${credUuid}'`);
log(`đã mô phỏng clone: đặt sign_count trong DB = ${FAKE_HIGH}`);

// Bản clone assert với counter thấp hơn
await logout();
lastStatus = null;
lastBody = null;
resetRateLimit();
await passkeyLogin();

console.log('');
console.log('===== KẾT QUẢ =====');
console.log('HTTP status :', lastStatus);
console.log('body        :', (lastBody || '').replace(/\s+/g, ' ').slice(0, 300));
console.log('');

if (lastStatus === 401) {
    console.log('✅ DEFENSE HOẠT ĐỘNG — server từ chối passkey clone (sign-count rollback).');
} else {
    console.log('❌ DEFENSE KHÔNG chặn được (sign-count rollback) — cần sửa.');
}

// Khôi phục counter để không làm hỏng dữ liệu demo
q(`update webauthn_credentials set sign_count = ${storedBefore} where id = '${credUuid}'`);
log(`đã khôi phục sign_count = ${storedBefore}`);

await browser.close();
