package com.ioes.auth.domain.port.out;

/**
 * Lỗi khi WebAuthn ceremony không hợp lệ: challenge sai hoặc hết hạn, origin
 * không khớp, rpId không khớp, chữ ký sai.
 *
 * <p>Khác với {@code ApiException} (lỗi nghiệp vụ đã biết trước), lỗi này đến
 * từ phía client hoặc từ dữ liệu bị can thiệp — cả hai đều trả về 400.
 */
public class WebAuthnVerificationException extends RuntimeException {

    public WebAuthnVerificationException(String message) {
        super(message);
    }

    public WebAuthnVerificationException(String message, Throwable cause) {
        super(message, cause);
    }
}
