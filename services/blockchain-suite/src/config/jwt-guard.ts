import { JwtAuthGuard } from '@ioes/common-node';
import { jwtConfig } from './app.config';

/**
 * Cấu hình {@link JwtAuthGuard} cho blockchain-suite.
 *
 * <p>Guard đọc config từ static field nên phải configure đúng 1 lần trước khi
 * app dùng {@code @UseGuards(JwtAuthGuard)}. Nếu quên, {@code getConfig()} ném
 * {@code "JwtAuthGuard not configured"} và mọi endpoint bảo vệ (ví dụ
 * {@code POST /api/certificates/}) trả 500.
 *
 * <p>Tách ra module riêng (thay vì gọi thẳng trong {@code main.ts}) để test
 * được — import {@code main.ts} sẽ bootstrap cả app.
 *
 * <p>Algorithms: auth-service ký token bằng jjwt với
 * {@code Keys.hmacShaKeyFor(...)} nên thuật toán thực tế phụ thuộc độ dài
 * secret (54 bytes -> HS384), KHÔNG phải luôn là HS256. Cho phép cả 3 thuật
 * toán HMAC để không phụ thuộc độ dài secret.
 */
export function configureJwtGuard(): void {
  JwtAuthGuard.configure({
    secret: jwtConfig.secret,
    algorithms: ['HS256', 'HS384', 'HS512'],
  });
}
