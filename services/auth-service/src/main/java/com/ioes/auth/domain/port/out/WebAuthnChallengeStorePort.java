package com.ioes.auth.domain.port.out;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Cổng lưu challenge của ceremony WebAuthn.
 *
 * <p>Challenge phải là dữ liệu ngẫu nhiên, chỉ dùng một lần và có tuổi thọ
 * ngắn — adapter thật dùng Redis với TTL.
 */
public interface WebAuthnChallengeStorePort {

    /** Lưu challenge cùng ngữ cảnh của ceremony, hết hạn sau {@code ttl}. */
    void save(String key, ChallengePayload payload, Duration ttl);

    /**
     * Đọc và xoá challenge trong một lần gọi — đảm bảo challenge không dùng
     * lại được lần hai (chống replay).
     *
     * @return payload, hoặc {@link Optional#empty()} nếu challenge không tồn tại
     *         hoặc đã hết hạn
     */
    Optional<ChallengePayload> consume(String key);

    /**
     * Ngữ cảnh của một ceremony đang chờ hoàn tất.
     *
     * @param userId        user sở hữu ceremony (null với ceremony đăng nhập
     *                      chưa xác định được user)
     * @param credentialIds các credential id được phép dùng cho ceremony này
     * @param purpose       {@code registration} hoặc {@code authentication}
     */
    record ChallengePayload(UUID userId, List<byte[]> credentialIds, String purpose) {
    }
}
