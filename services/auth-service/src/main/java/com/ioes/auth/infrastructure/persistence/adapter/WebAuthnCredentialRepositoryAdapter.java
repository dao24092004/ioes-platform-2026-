package com.ioes.auth.infrastructure.persistence.adapter;

import com.ioes.auth.domain.model.WebAuthnCredential;
import com.ioes.auth.domain.port.out.WebAuthnCredentialRepositoryPort;
import com.ioes.auth.infrastructure.persistence.entity.WebAuthnCredentialEntity;
import com.ioes.auth.infrastructure.persistence.repository.WebAuthnJpaRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Map domain ↔ entity cho passkey.
 *
 * <p>Credential id và AAGUID được lưu dạng chuỗi (base64url / hex) trong DB để
 * so sánh bằng {@code =} hoạt động đúng trên Postgres.
 */
@Component
@RequiredArgsConstructor
public class WebAuthnCredentialRepositoryAdapter implements WebAuthnCredentialRepositoryPort {

    private static final String TRANSPORT_SEPARATOR = ",";

    private final WebAuthnJpaRepository jpaRepository;

    @Override
    public WebAuthnCredential save(WebAuthnCredential credential) {
        WebAuthnCredentialEntity entity = toEntity(credential);
        return toDomain(jpaRepository.save(entity));
    }

    @Override
    public Optional<WebAuthnCredential> findByCredentialId(byte[] credentialId) {
        return jpaRepository.findByCredentialId(encode(credentialId)).map(this::toDomain);
    }

    @Override
    public List<WebAuthnCredential> findByUserId(UUID userId) {
        return jpaRepository.findByUserId(userId).stream()
                .map(this::toDomain)
                .toList();
    }

    @Override
    public boolean existsByCredentialId(byte[] credentialId) {
        return jpaRepository.existsByCredentialId(encode(credentialId));
    }

    @Override
    public long countByUserId(UUID userId) {
        return jpaRepository.countByUserId(userId);
    }

    @Override
    public boolean deleteByIdAndUserId(UUID id, UUID userId) {
        // deleteByIdAndUserId chỉ xoá đúng dòng thuộc user — credential của user
        // khác bị bỏ qua, không lộ ra sự tồn tại của nó.
        return jpaRepository.deleteByIdAndUserId(id, userId) > 0;
    }

    private WebAuthnCredentialEntity toEntity(WebAuthnCredential credential) {
        return WebAuthnCredentialEntity.builder()
                .id(credential.getId())
                .userId(credential.getUserId())
                .credentialId(encode(credential.getCredentialId()))
                .aaguid(hex(credential.getAaguid()))
                .publicKey(credential.getPublicKey())
                .coseKeyType(credential.getCoseKeyType())
                .coseAlgorithm(credential.getCoseAlgorithm())
                .signCount(credential.getSignCount())
                .transports(joinTransports(credential.getTransports()))
                .label(credential.getLabel())
                .backedUp(credential.isBackedUp())
                .lastUsedAt(credential.getLastUsedAt())
                .createdAt(credential.getCreatedAt())
                .updatedAt(credential.getUpdatedAt())
                .build();
    }

    private WebAuthnCredential toDomain(WebAuthnCredentialEntity entity) {
        return WebAuthnCredential.builder()
                .id(entity.getId())
                .userId(entity.getUserId())
                .credentialId(decode(entity.getCredentialId()))
                .aaguid(unhex(entity.getAaguid()))
                .publicKey(entity.getPublicKey())
                .coseKeyType(entity.getCoseKeyType())
                .coseAlgorithm(entity.getCoseAlgorithm())
                .signCount(entity.getSignCount())
                .transports(splitTransports(entity.getTransports()))
                .label(entity.getLabel())
                .backedUp(entity.isBackedUp())
                .lastUsedAt(entity.getLastUsedAt())
                .createdAt(entity.getCreatedAt())
                .updatedAt(entity.getUpdatedAt())
                .build();
    }

    private static String joinTransports(Set<String> transports) {
        if (transports == null || transports.isEmpty()) {
            return null;
        }
        return String.join(TRANSPORT_SEPARATOR, transports);
    }

    private static Set<String> splitTransports(String transports) {
        if (transports == null || transports.isBlank()) {
            return Set.of();
        }
        Set<String> result = new LinkedHashSet<>();
        for (String transport : transports.split(TRANSPORT_SEPARATOR)) {
            String trimmed = transport.trim();
            if (!trimmed.isEmpty()) {
                result.add(trimmed);
            }
        }
        return result;
    }

    private static String encode(byte[] value) {
        return value == null ? null : Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    private static byte[] decode(String value) {
        return value == null ? null : Base64.getUrlDecoder().decode(value.getBytes(StandardCharsets.UTF_8));
    }

    private static String hex(byte[] value) {
        if (value == null) {
            return null;
        }
        StringBuilder builder = new StringBuilder(value.length * 2);
        for (byte b : value) {
            builder.append(Character.forDigit((b >> 4) & 0xF, 16));
            builder.append(Character.forDigit(b & 0xF, 16));
        }
        return builder.toString();
    }

    private static byte[] unhex(String value) {
        if (value == null || value.isBlank()) {
            return new byte[16];
        }
        int length = value.length() / 2;
        byte[] result = new byte[length];
        for (int i = 0; i < length; i++) {
            result[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return result;
    }
}
