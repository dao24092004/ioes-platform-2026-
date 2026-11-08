package com.ioes.auth.domain.port.out;

import java.util.List;

/**
 * Cấu hình của Relying Party (RP) cho WebAuthn.
 *
 * <p>Domain không đọc file cấu hình hay biết Spring — nó hỏi qua port này.
 * Adapter thật nằm ở {@code infrastructure/security/webauthn/}, đọc
 * {@code application.yml} / biến môi trường.
 */
public interface WebAuthnConfigPort {

    /**
     * Thông tin RP: {@code rpId} và tên hiển thị.
     *
     * <p>{@code rpId} phải là domain của web app (hoặc domain cha của nó) —
     * browser sẽ từ chối credential nếu không khớp.
     */
    RelyingParty relyingParty();

    /**
     * Danh sách origin được phép. Origin của client phải nằm trong danh sách
     * này, nếu không ceremony bị từ chối.
     */
    List<String> allowedOrigins();

    /**
     * Tuổi thọ của challenge trong store (giây).
     */
    long challengeTtlSeconds();

    /**
     * Timeout client dùng cho {@code navigator.credentials} (mili giây).
     */
    long timeoutMillis();

    /**
     * Thông tin Relying Party.
     */
    record RelyingParty(String id, String name) {
    }
}
