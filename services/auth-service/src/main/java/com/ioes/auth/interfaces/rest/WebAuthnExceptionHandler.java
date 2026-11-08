package com.ioes.auth.interfaces.rest;

import com.ioes.auth.domain.port.out.WebAuthnVerificationException;
import com.ioes.common.dto.ApiResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * Ánh xạ lỗi WebAuthn sang mã HTTP.
 *
 * <p>Đặt {@code HIGHEST_PRECEDENCE} để được xét trước {@code GlobalExceptionHandler}
 * của common-core — nếu không, mọi lỗi WebAuthn sẽ rơi vào nhánh
 * {@code Exception.class} và trả 500.
 */
@Slf4j
@RestControllerAdvice
@Order(Ordered.HIGHEST_PRECEDENCE)
public class WebAuthnExceptionHandler {

    /**
     * Lỗi ceremony: challenge sai/hết hạn, origin không khớp, chữ ký sai.
     *
     * <p>Trả 400 — client cần thử lại ceremony mới. Thông điệp được giữ chung
     * để không tiết lộ chi tiết kỹ thuật.
     */
    @ExceptionHandler(WebAuthnVerificationException.class)
    public ResponseEntity<ApiResponse<Object>> handleVerificationException(WebAuthnVerificationException ex) {
        log.warn("WebAuthn verification failed: {}", ex.getMessage());
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error("Invalid WebAuthn ceremony"));
    }
}
