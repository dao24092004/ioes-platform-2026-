package com.ioes.auth.domain.model;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

/**
 * Một public-key credential (passkey) đã đăng ký cho một user.
 *
 * <p>Domain model thuần — không import WebAuthn4J, JPA hay Spring. Toàn bộ
 * hiểu biết về định dạng COSE / WebAuthn nằm ở
 * {@code infrastructure/security/webauthn/}.
 *
 * <p>{@code publicKey} là COSE key dạng CBOR (không phải X.509/DER) — đúng định
 * dạng WebAuthn4J dùng để dựng lại {@code COSEKey} khi kiểm tra chữ ký.
 */
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class WebAuthnCredential {

    /** Id của bản ghi trong DB — dùng cho endpoint xoá. */
    private UUID id;

    /** Chủ sở hữu của passkey. */
    private UUID userId;

    /** Credential id do authenticator sinh ra. */
    private byte[] credentialId;

    /** AAGUID 16 byte của authenticator. */
    private byte[] aaguid;

    /** COSE key (CBOR) của public key. */
    private byte[] publicKey;

    /** Loại key theo COSE: {@code EC2}, {@code RSA}, {@code OKP}. */
    private String coseKeyType;

    /** Thuật toán COSE (ví dụ {@code -7} = ES256). */
    private int coseAlgorithm;

    /**
     * Signature counter của authenticator.
     *
     * <p>Với passkey đồng bộ qua cloud, authenticator có thể luôn trả về {@code 0}
     * — lúc đó {@link #backedUp} là {@code true} và counter không còn đáng tin
     * để phát hiện credential bị clone.
     */
    private long signCount;

    /** Cách client tới authenticator: {@code internal}, {@code hybrid}, {@code usb}, {@code nfc}, {@code ble}. */
    private Set<String> transports;

    /** Nhãn hiển thị cho người dùng, ví dụ {@code "Chrome trên macOS"}. */
    private String label;

    /** {@code true} khi passkey được đồng bộ qua cloud. */
    private boolean backedUp;

    private Instant lastUsedAt;

    private Instant createdAt;

    private Instant updatedAt;
}
