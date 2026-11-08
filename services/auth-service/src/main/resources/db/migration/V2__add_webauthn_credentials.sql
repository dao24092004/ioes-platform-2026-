-- ============================================
-- IOES - Auth Service: WebAuthn (Passkey) Credentials
-- Version: 2.0.0
--
-- Mỗi hàng là một public-key credential đã đăng ký cho một user.
-- Khóa riêng nằm ở thiết bị (Secure Enclave / TPM), server chỉ giữ public key.
--
-- `public_key` lưu COSE key dạng CBOR (không phải X.509/DER) — đúng định dạng
-- webauthn4j dùng để dựng lại COSEKey khi kiểm tra chữ ký.
-- ============================================

CREATE TABLE IF NOT EXISTS webauthn_credentials (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Base64url của credential id do authenticator sinh ra.
    credential_id VARCHAR(255) NOT NULL UNIQUE,
    -- AAGUID 16 byte của authenticator (dạng hex, không gạch).
    aaguid VARCHAR(64) NOT NULL DEFAULT '00000000000000000000000000000000',
    -- COSE key (CBOR) của public key.
    public_key BYTEA NOT NULL,
    -- Loại key: EC2 / RSA / OKP — webauthn4j dùng để dựng lại COSEKey.
    cose_key_type VARCHAR(20) NOT NULL,
    -- Thuật toán COSE (ví dụ -7 = ES256).
    cose_algorithm INTEGER NOT NULL,
    -- Signature counter của authenticator.
    sign_count BIGINT NOT NULL DEFAULT 0,
    -- Danh sách transport, nối bằng dấu phẩy (internal, hybrid, usb, nfc, ble).
    transports VARCHAR(255),
    label VARCHAR(100),
    -- True khi credential được đồng bộ qua cloud (passkey synced) — lúc đó
    -- sign counter có thể luôn bằng 0 nên không dùng để phát hiện clone.
    backed_up BOOLEAN NOT NULL DEFAULT FALSE,
    last_used_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user_id ON webauthn_credentials(user_id);

COMMENT ON TABLE webauthn_credentials IS 'WebAuthn (passkey) credentials registered by users';
COMMENT ON COLUMN webauthn_credentials.public_key IS 'COSE key (CBOR) of the credential public key';
COMMENT ON COLUMN webauthn_credentials.backed_up IS 'True when the passkey is synced (cloud) and sign counter is unreliable';
