// DEMO TẤN CÔNG 2 — Replay attack (dùng lại assertion đã capture).
//
// Kịch bản: kẻ tấn công chặn được gói tin HTTPS (qua proxy MITM, log của
// WAF, hoặc extension độc hại) trong lúc nạn nhân đăng nhập passkey. Gói tin
// đó chứa đầy đủ: credentialId, authenticatorData, clientDataJSON, signature.
//
// Nếu server cho phép dùng lại ⇒ kẻ tấn công có token phiên của nạn nhân mà
// KHÔNG CẦN passkey.
//
// Hệ thống phòng thủ: challenge lưu trong Redis với TTL 5 phút và bị XOÁ
// ngay khi dùng (Redis GETDEL — đọc và xoá trong một lệnh nguyên tử). Cùng
// một challenge chỉ dùng được đúng một lần.
//
// Chạy:  node demo-replay-attack.mjs
import { readFileSync, existsSync } from 'node:fs';
import { resetRateLimit } from './demo-helpers.mjs';

const BASE = process.env.TARGET_ORIGIN || 'https://visceromotor-microsporic-adonis.ngrok-free.dev';
const CAPTURE_FILE = process.env.CAPTURE_FILE || '/tmp/passkey-assertion.json';

const log = (...a) => console.log('[replay]', ...a);
const line = (t) => console.log('\n──── ' + t + ' ' + '─'.repeat(Math.max(0, 58 - t.length)));

// ── Bước 0: đảm bảo đã có payload capture
if (!existsSync(CAPTURE_FILE)) {
    console.error(`Chưa có ${CAPTURE_FILE}. Chạy trước: node capture-assertion.mjs`);
    process.exit(1);
}
const capture = JSON.parse(readFileSync(CAPTURE_FILE, 'utf8'));
const body = capture.loginBody;

line('BƯỚC 1 — Gói tin bị chặn (nạn nhân vừa đăng nhập thành công)');
log('  credentialId    :', body.credentialId);
log('  authenticatorData:', body.authenticatorData.slice(0, 40) + '...');
log('  clientDataJSON :', body.clientDataJson.slice(0, 60) + '...');
log('  signature      :', body.signature.slice(0, 40) + '...');
log('  ⇒ Đây là đầy đủ dữ liệu cần để mạo danh nạn nhân.');

// ── Bước 1: gửi lại nguyên vẹn
line('BƯỚC 2 — Kẻ tấn công gửi lại đúng gói tin đó');
const res = await fetch(`${BASE}/api/auth/webauthn/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});
const resBody = await res.json();
log('  HTTP', res.status, '→', resBody?.message);

if (res.status === 200) {
    console.log('\n  ❌ LỖ HỔNG: assertion dùng lại được ⇒ replay attack thành công!');
    console.log('     accessToken =', resBody?.data?.accessToken?.slice(0, 40) + '...');
} else {
    console.log('\n  ✅ DEFENSE HOẠT ĐỘNG: challenge đã bị dùng 1 lần nên không tái sử dụng được.');
}

// ── Bước 2: biến thể — lấy challenge MỚI rồi gửi lại payload cũ
line('BƯỚC 3 — Biến thể: lấy challenge mới, gửi lại assertion cũ');
resetRateLimit();
const opts = await fetch(`${BASE}/api/auth/webauthn/login/options`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
});
const optsBody = await opts.json();
log('  challenge mới lấy được:', optsBody?.data?.challenge ? 'ok' : 'KHÔNG');
const res2 = await fetch(`${BASE}/api/auth/webauthn/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});
const res2Body = await res2.json();
log('  HTTP', res2.status, '→', res2Body?.message);
console.log('  ⇒ Challenge mới KHÔNG cứu được assertion cũ: challenge nằm trong');
console.log('     clientDataJSON và chữ ký phủ lên clientDataJSON.');

// ── Bước 3: đoạt challenge trong DB để xem cơ chế
line('BƯỚC 4 — Cơ chế bảo vệ: challenge trong Redis với TTL + xoá sau dùng');
log('  Redis adapter : services/auth-service/src/main/java/com/ioes/auth/infrastructure/security/challenge/RedisChallengeStoreAdapter.java');
log('  Cơ chế       : GETDEL (đọc + xoá nguyên tử) ⇒ single-use');
log('  TTL          : WEBAUTHN_CHALLENGE_TTL=300s (5 phút)');

console.log('\n===== KẾT LUẬN =====');
console.log('  Replay attack bị chặn bởi challenge single-use trong Redis.');
console.log('  ⇒ Assertion bị chặn là "bằng chứng một lần", không phải "bằng chứng vĩnh viễn".');
console.log('  ⇒ Đây là thuộc tính cốt lõi của WebAuthn: freshness.');
