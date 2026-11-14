// Helper dùng chung cho các script demo passkey.
//
// Vấn đề: Chrome DevTools virtual authenticator là EPHEMERAL — mỗi lần chạy
// script tạo một authenticator mới, không có credential nào. Nhưng account demo
// (`student@ioes.com`) lại tích tụ credential từ các lần chạy trước (mỗi
// lần chạy đăng ký 1 credential), cho tới khi chạm giới hạn
// `MAX_CREDENTIALS_PER_USER = 10` ⇒ server trả
// `409 Too many passkeys registered for this account` ⇒ demo không đăng ký
// được passkey mới ⇒ baseline đăng nhập fail (401) và kết luận demo sai.
//
// Cách khắc phục: xoá các credential của account demo TRƯỚC khi chạy demo,
// để mỗi lần chạy bắt đầu từ trạng thái sạch và cho kết quả deterministic.
//
// Chỉ xoá credential có AAGUID của virtual authenticator (Chrome devtools dùng
// AAGUID cố định `01020304050607080102030405060708`) — passkey đăng ký từ
// thiết bị thật của người dùng không bị đụng tới.
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIRTUAL_AAGUID = '01020304050607080102030405060708';

const PG = "PGPASSWORD=ioes_dev_password psql -h localhost -p 5433 -U ioes -d ioes_auth -tAc";

/** Chạy SQL và trả về output đã trim. */
export function sql(query) {
    return execSync(`${PG} "${query}"`, { encoding: 'utf8' }).trim();
}

/**
 * Xoá passkey của virtual authenticator khỏi account demo.
 *
 * @returns {number} số credential đã xoá
 */
export function resetDemoPasskeys(email) {
    const count = Number(
        sql(
            `select count(*) from webauthn_credentials c join users u on u.id = c.user_id ` +
            `where u.email = '${email}' and c.aaguid = '${VIRTUAL_AAGUID}'`,
        ) || 0,
    );
    if (count > 0) {
        sql(
            `delete from webauthn_credentials c using users u ` +
            `where c.user_id = u.id and u.email = '${email}' and c.aaguid = '${VIRTUAL_AAGUID}'`,
        );
    }
    return count;
}

/**
 * Reset counter rate limit trong Redis.
 *
 * `/webauthn/login/options` bị giới hạn 20 req/60s/IP. Khi chạy cả bộ demo
 * liên tiếp, hạn mức có thể đã cạn ⇒ bước lấy challenge hoặc đăng nhập passkey
 * sẽ trả 429 và demo báo nhầm "KHÔNG lấy được challenge" / baseline 401 thay vì
 * kết luận đúng về lớp phòng thủ.
 */
export function resetRateLimit() {
    try {
        const dir = dirname(fileURLToPath(import.meta.url));
        execSync(`python3 ${join(dir, 'redis_challenge_count.py')} --reset-ratelimit`, {
            encoding: 'utf8',
            stdio: 'ignore',
        });
    } catch {
        // Không reset được cũng không chặn demo — rate limit sẽ tự hết hạn.
    }
}
