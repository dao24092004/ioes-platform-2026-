package com.ioes.auth.infrastructure.security.ratelimit;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

/**
 * Test cho {@link WebAuthnRateLimiter}.
 *
 * <p>Chỉ kiểm tra logic fixed-window counter — Redis thật không cần thiết vì
 * đây là hành vi thuần túy về bộ đếm.
 */
@ExtendWith(MockitoExtension.class)
class WebAuthnRateLimiterTest {

    @Mock
    private StringRedisTemplate redisTemplate;

    @Mock
    private ValueOperations<String, String> valueOperations;

    private WebAuthnRateLimiter rateLimiter;

    @BeforeEach
    void setUp() {
        lenient().when(redisTemplate.opsForValue()).thenReturn(valueOperations);
        rateLimiter = new WebAuthnRateLimiter(redisTemplate);
    }

    @Test
    @DisplayName("cho phép request khi chưa vượt hạn mức")
    void allowsRequestUnderLimit() {
        when(valueOperations.increment(anyString())).thenReturn(1L);

        WebAuthnRateLimiter.RateLimitResult result =
                rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));

        assertThat(result.allowed()).isTrue();
    }

    @Test
    @DisplayName("cho phép request đúng bằng hạn mức")
    void allowsRequestAtLimit() {
        when(valueOperations.increment(anyString())).thenReturn(20L);

        WebAuthnRateLimiter.RateLimitResult result =
                rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));

        assertThat(result.allowed()).isTrue();
    }

    @Test
    @DisplayName("chặn request khi vượt hạn mức")
    void rejectsRequestOverLimit() {
        when(valueOperations.increment(anyString())).thenReturn(21L);
        when(redisTemplate.getExpire(anyString())).thenReturn(42L);

        WebAuthnRateLimiter.RateLimitResult result =
                rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));

        assertThat(result.allowed()).isFalse();
        assertThat(result.retryAfter()).isEqualTo(42L);
    }

    @Test
    @DisplayName("chỉ request đầu tiên mới đặt hạn window")
    void setsExpiryOnlyOnFirstRequest() {
        when(valueOperations.increment(anyString())).thenReturn(1L);

        rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));

        org.mockito.Mockito.verify(redisTemplate).expire(anyString(), anyLong(), any());
    }

    @Test
    @DisplayName("fail-open khi Redis lỗi — không chặn người dùng hợp lệ")
    void failsOpenWhenRedisUnavailable() {
        when(valueOperations.increment(anyString()))
                .thenThrow(new RedisConnectionFailureException("redis down"));

        WebAuthnRateLimiter.RateLimitResult result =
                rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));

        assertThat(result.allowed()).isTrue();
    }

    @Test
    @DisplayName("bộ đếm tách theo purpose — endpoint này không ảnh hưởng endpoint kia")
    void separatesCountersByPurpose() {
        when(valueOperations.increment(anyString())).thenReturn(1L);

        rateLimiter.tryAcquire("login-options", "10.0.0.1", 20, Duration.ofSeconds(60));
        rateLimiter.tryAcquire("login", "10.0.0.1", 20, Duration.ofSeconds(60));

        org.mockito.Mockito.verify(valueOperations).increment(
                org.mockito.ArgumentMatchers.contains("login-options"));
        org.mockito.Mockito.verify(valueOperations).increment(
                org.mockito.ArgumentMatchers.contains("login:"));
    }
}
