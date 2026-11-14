package com.ioes.auth.infrastructure.security.ratelimit;

import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.concurrent.TimeUnit;

/**
 * Giới hạn tần suất gọi các endpoint public của WebAuthn.
 *
 * <p>Fixed window counter trên Redis: {@code INCR} để tăng bộ đếm, {@code EXPIRE}
 * để đặt hạn window. Cài đặt đủ đơn giản cho môi trường dev và không cần
 * script Lua như token bucket trượt.
 *
 * <p><b>Fail-open.</b> Nếu Redis lỗi thì cho request đi qua. Lý do: rate limit
 * là biện pháp phụ, còn chặn nhầm lúc hạ tầng hỏng làm mất khả năng đăng nhập
 * của mọi người dùng — sự cố lớn hơn nhiều so với rủi ro enumeration mà
 * rate limit chỉ giảm thiểu.
 */
@Slf4j
@Component
public class WebAuthnRateLimiter {

    private static final String KEY_PREFIX = "webauthn:ratelimit:";

    private final StringRedisTemplate redisTemplate;

    public WebAuthnRateLimiter(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    /**
     * Ghi nhận một lần gọi và trả về kết quả rate limit.
     *
     * @param purpose  nhóm endpoint (dùng để tách bộ đếm)
     * @param clientId định danh client — hiện là IP
     * @param limit    số lần gọi tối đa trong một window
     * @param window   độ dài window
     */
    public RateLimitResult tryAcquire(String purpose, String clientId, int limit, Duration window) {
        String key = KEY_PREFIX + purpose + ":" + clientId;
        try {
            Long count = redisTemplate.opsForValue().increment(key);
            if (count == null) {
                return RateLimitResult.allowed(limit);
            }
            if (count == 1L) {
                // Chỉ request đầu tiên trong window mới đặt hạn — nếu mọi request
                // đều EXPIRE thì bộ đếm sống mãi và không bao giờ reset.
                redisTemplate.expire(key, window.toSeconds(), TimeUnit.SECONDS);
            }
            if (count > limit) {
                long retryAfter = Math.max(1L, remainingSeconds(key));
                log.warn("Rate limit exceeded for WebAuthn endpoint '{}' (client={}, count={})",
                        purpose, clientId, count);
                return RateLimitResult.rejected(retryAfter);
            }
            return RateLimitResult.allowed(limit);
        } catch (Exception ex) {
            // Fail-open — xem javadoc của class.
            log.warn("WebAuthn rate limiter unavailable, allowing request: {}", ex.getMessage());
            return RateLimitResult.allowed(limit);
        }
    }

    private long remainingSeconds(String key) {
        try {
            Long ttl = redisTemplate.getExpire(key);
            return ttl == null || ttl < 0 ? 1L : ttl;
        } catch (Exception ex) {
            return 1L;
        }
    }

    /**
     * Kết quả kiểm tra rate limit.
     *
     * @param allowed    request có được phép đi tiếp không
     * @param retryAfter số giây còn lại của window (chỉ có nghĩa khi bị chặn)
     * @param limit      hạn mức đã cấu hình
     */
    public record RateLimitResult(boolean allowed, long retryAfter, int limit) {

        public static RateLimitResult allowed(int limit) {
            return new RateLimitResult(true, 0L, limit);
        }

        public static RateLimitResult rejected(long retryAfter) {
            return new RateLimitResult(false, retryAfter, 0);
        }
    }
}
