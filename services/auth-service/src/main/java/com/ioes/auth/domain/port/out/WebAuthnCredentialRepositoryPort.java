package com.ioes.auth.domain.port.out;

import com.ioes.auth.domain.model.WebAuthnCredential;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Cổng lưu trữ passkey. Adapter thật nằm ở
 * {@code infrastructure/persistence/adapter/WebAuthnCredentialRepositoryAdapter}.
 */
public interface WebAuthnCredentialRepositoryPort {

    WebAuthnCredential save(WebAuthnCredential credential);

    Optional<WebAuthnCredential> findByCredentialId(byte[] credentialId);

    List<WebAuthnCredential> findByUserId(UUID userId);

    boolean existsByCredentialId(byte[] credentialId);

    long countByUserId(UUID userId);

    /**
     * Xoá credential thuộc đúng {@code userId} — credential của user khác bị
     * bỏ qua (không ném lỗi) để không lộ sự tồn tại của credential đó.
     *
     * @return {@code true} nếu có dòng bị xoá
     */
    boolean deleteByIdAndUserId(UUID id, UUID userId);
}
