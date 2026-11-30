package com.ioes.common.exception;

import com.ioes.common.dto.ApiResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.validation.FieldError;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.bind.support.WebExchangeBindException;

import java.util.stream.Collectors;

/**
 * Global REST exception handler for servlet-based services.
 * Reactive services (e.g. api-gateway) should define their own
 * {@code @RestControllerAdvice} that returns {@code Mono<ResponseEntity>}.
 */
@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ApiResponse<Object>> handleApiException(ApiException ex) {
        log.warn("API exception: {} - {}", ex.getErrorCode(), ex.getMessage());
        return ResponseEntity
                .status(ex.getStatus())
                .body(ApiResponse.error(ex.getMessage()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiResponse<Object>> handleServletValidationException(MethodArgumentNotValidException ex) {
        String errors = ex.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getDefaultMessage)
                .collect(Collectors.joining(", "));
        log.warn("Validation error: {}", errors);
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error("Validation failed: " + errors));
    }

    @ExceptionHandler(WebExchangeBindException.class)
    public ResponseEntity<ApiResponse<Object>> handleReactiveValidationException(WebExchangeBindException ex) {
        String errors = ex.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getDefaultMessage)
                .collect(Collectors.joining(", "));
        log.warn("Validation error: {}", errors);
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error("Validation failed: " + errors));
    }

    /**
     * Lỗi client (sai method / body sai format / thiếu param) phải trả
     * 4xx chứ không phải 500.
     *
     * <p>Trước đây các exception này rơi vào {@code Exception.class} và bị
     * trả về 500, khiến client không phân biệt được "endpoint chết" với
     * "request sai". Đã ghi nhận ở scripts/api-scan-all.sh: nhiều endpoint
     * trả 500 oan vì lý do này.
     *
     * <p>Không khai báo handler riêng cho {@code HttpRequestMethodNotSupportedException}
     * hay {@code MissingServletRequestParameterException} vì hai class đó kế
     * thừa {@code jakarta.servlet.ServletException}, mà
     * {@code jakarta.servlet-api} KHÔNG nằm trong classpath của
     * {@code common-core} → javac không resolve được supertype và báo
     * "cannot be converted to Class&lt;? extends Throwable&gt;".
     * Thay vào đó dùng {@link ErrorResponse} (thuộc spring-web, không phụ thuộc
     * servlet) để lấy status code chuẩn của exception.
     */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiResponse<Object>> handleUnreadableBody(HttpMessageNotReadableException ex) {
        log.warn("Unreadable request body: {}", ex.getMessage());
        return ResponseEntity
                .status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error("Malformed request body"));
    }

    @ExceptionHandler(HttpMessageNotWritableException.class)
    public ResponseEntity<ApiResponse<Object>> handleNotWritable(HttpMessageNotWritableException ex) {
        log.warn("Response not writable: {}", ex.getMessage());
        return ResponseEntity
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(ApiResponse.error("Internal server error"));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiResponse<Object>> handleGenericException(Exception ex) {
        // Spring đã gán sẵn HTTP status cho các exception thuộc ErrorResponse
        // (405 Method Not Allowed, 415 Unsupported Media Type, 400 Bad Request,
        // 404 Not Found...). Trả về đúng status đó thay vì 500 oan.
        if (ex instanceof ErrorResponse errorResponse) {
            HttpStatusCode status = errorResponse.getStatusCode();
            if (status.is4xxClientError()) {
                log.warn("Client error {}: {}", status.value(), ex.getMessage());
                return ResponseEntity
                        .status(status)
                        .body(ApiResponse.error(ex.getMessage()));
            }
        }

        log.error("Unexpected error", ex);
        return ResponseEntity
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(ApiResponse.error("Internal server error"));
    }
}