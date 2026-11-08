package com.ioes.auth.infrastructure.security.challenge;

/**
 * Redis không sẵn sàng hoặc lỗi khi đọc/ghi challenge.
 *
 * <p>Fail-closed: ceremony không thể hoàn tất nhưng luồng đăng nhập bằng mật
 * khẩu không bị ảnh hưởng.
 */
public class WebAuthnChallengeStoreException extends RuntimeException {

    public WebAuthnChallengeStoreException(String message, Throwable cause) {
        super(message, cause);
    }
}
