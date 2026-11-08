package com.ioes.auth.interfaces.rest.dto;

import java.time.Instant;
import java.util.UUID;

/**
 * Thông tin một passkey đã đăng ký, trả về cho client.
 */
public record PasskeyCredentialResponse(
        UUID id,
        String credentialId,
        String label,
        boolean backedUp,
        Instant createdAt,
        Instant lastUsedAt) {
}
