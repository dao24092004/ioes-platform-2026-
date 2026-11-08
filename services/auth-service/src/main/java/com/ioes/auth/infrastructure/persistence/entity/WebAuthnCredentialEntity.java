package com.ioes.auth.infrastructure.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.annotation.LastModifiedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;
import java.util.UUID;

/**
 * Bản ghi public-key credential (passkey) trong DB.
 *
 * <p>{@code credentialId} lưu dạng base64url chuỗi (không phải bytea) để so
 * sánh bằng {@code =} hoạt động đúng trên mọi driver — bytea equality trong
 * JDBC từng gây lỗi so sánh.
 *
 * <p>{@code publicKey} lưu COSE key dạng CBOR — đúng định dạng webauthn4j dùng
 * để dựng lại {@code COSEKey} khi kiểm tra chữ ký assertion.
 */
@Entity
@Table(name = "webauthn_credentials", indexes = {
        @Index(name = "idx_webauthn_credentials_user_id", columnList = "user_id")
})
@EntityListeners(AuditingEntityListener.class)
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class WebAuthnCredentialEntity {

    @Id
    @Column(name = "id", nullable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    /** Base64url của credential id do authenticator sinh ra. */
    @Column(name = "credential_id", nullable = false, unique = true, length = 255)
    private String credentialId;

    /** AAGUID 16 byte của authenticator, dạng hex không gạch. */
    @Column(name = "aaguid", nullable = false, length = 64)
    private String aaguid;

    /** COSE key (CBOR) của public key. */
    @Column(name = "public_key", nullable = false, columnDefinition = "bytea")
    private byte[] publicKey;

    /** Loại key theo COSE: EC2 / RSA / OKP. */
    @Column(name = "cose_key_type", nullable = false, length = 20)
    private String coseKeyType;

    /** Thuật toán COSE (ví dụ -7 = ES256). */
    @Column(name = "cose_algorithm", nullable = false)
    private int coseAlgorithm;

    @Column(name = "sign_count", nullable = false)
    private long signCount;

    /** Danh sách transport nối bằng dấu phẩy: internal, hybrid, usb, nfc, ble. */
    @Column(name = "transports", length = 255)
    private String transports;

    @Column(name = "label", length = 100)
    private String label;

    /** True khi passkey được đồng bộ qua cloud — lúc đó sign counter không đáng tin. */
    @Column(name = "backed_up", nullable = false)
    private boolean backedUp;

    @Column(name = "last_used_at")
    private Instant lastUsedAt;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @LastModifiedDate
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;
}
