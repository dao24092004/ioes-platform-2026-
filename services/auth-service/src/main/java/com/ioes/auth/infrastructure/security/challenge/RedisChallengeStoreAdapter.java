package com.ioes.auth.infrastructure.security.challenge;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ioes.auth.domain.port.out.WebAuthnChallengeStorePort;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Lưu challenge ceremony ở Redis với TTL ngắn.
 *
 * <p>Dùng {@code GETDEL} (Redis 6.2+) để đọc và xoá trong một lệnh — challenge
 * chỉ dùng được đúng một lần, chống replay.
 *
 * <p>Giá trị được serialize thủ công thành JSON đơn giản thay vì dùng
 * {@code GenericJackson2JsonRedisSerializer} (serializer đó ghi type info vào
 * JSON, khó đọc và dễ hỏng khi đổi cấu trúc).
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RedisChallengeStoreAdapter implements WebAuthnChallengeStorePort {

    private static final String KEY_PREFIX = "webauthn:challenge:";

    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;

    @Override
    public void save(String key, ChallengePayload payload, Duration ttl) {
        try {
            String value = objectMapper.writeValueAsString(toRecord(payload));
            redisTemplate.opsForValue().set(KEY_PREFIX + key, value, ttl);
        } catch (Exception ex) {
            // Fail-closed: không lưu được challenge thì ceremony không thể hoàn
            // tất — nhưng luồng đăng nhập bằng mật khẩu vẫn chạy bình thường.
            log.error("Cannot store WebAuthn challenge in Redis", ex);
            throw new WebAuthnChallengeStoreException("Cannot store WebAuthn challenge", ex);
        }
    }

    @Override
    public Optional<ChallengePayload> consume(String key) {
        try {
            String value = redisTemplate.opsForValue().getAndDelete(KEY_PREFIX + key);
            if (value == null) {
                return Optional.empty();
            }
            StoredChallenge stored = objectMapper.readValue(value, StoredChallenge.class);
            return Optional.of(fromRecord(stored));
        } catch (Exception ex) {
            log.error("Cannot read WebAuthn challenge from Redis", ex);
            throw new WebAuthnChallengeStoreException("Cannot read WebAuthn challenge", ex);
        }
    }

    private StoredChallenge toRecord(ChallengePayload payload) {
        List<String> credentialIds = new ArrayList<>();
        if (payload.credentialIds() != null) {
            for (byte[] id : payload.credentialIds()) {
                credentialIds.add(Base64.getUrlEncoder().withoutPadding().encodeToString(id));
            }
        }
        return new StoredChallenge(
                payload.userId() == null ? null : payload.userId().toString(),
                credentialIds,
                payload.purpose());
    }

    private ChallengePayload fromRecord(StoredChallenge stored) {
        List<byte[]> credentialIds = new ArrayList<>();
        if (stored.credentialIds() != null) {
            for (String id : stored.credentialIds()) {
                credentialIds.add(Base64.getUrlDecoder().decode(id));
            }
        }
        UUID userId = stored.userId() == null ? null : UUID.fromString(stored.userId());
        return new ChallengePayload(userId, credentialIds, stored.purpose());
    }

    /**
     * Dạng JSON lưu trong Redis — {@code byte[]} không serialize thẳng được nên
     * credential id được mã hoá base64url.
     */
    record StoredChallenge(String userId, List<String> credentialIds, String purpose) {
    }
}
