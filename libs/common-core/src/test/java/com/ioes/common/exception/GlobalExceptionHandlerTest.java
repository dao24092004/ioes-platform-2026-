package com.ioes.common.exception;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * GlobalExceptionHandler phải trả đúng HTTP status.
 *
 * <p>Bug lịch sử: mọi exception không thuộc {@code ApiException} rơi vào
 * {@code Exception.class} và bị trả 500. Hậu quả là client không phân biệt
 * được "endpoint chết" với "request sai" — 405 Method Not Allowed và 400 Bad
 * Request đều báo 500. Phát hiện khi quét toàn bộ API bằng
 * {@code scripts/api-scan-all.sh}.
 */
@DisplayName("GlobalExceptionHandler")
class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    @DisplayName("should_Return400_When_BodyIsMalformed")
    void should_Return400_When_BodyIsMalformed() {
        var response = handler.handleUnreadableBody(
                new HttpMessageNotReadableException("bad json", (org.springframework.http.HttpInputMessage) null));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    @DisplayName("should_Return400_When_ValidationFails")
    void should_Return400_When_ValidationFails() {
        var bindingResult = new BeanPropertyBindingResult(new Object(), "target");

        var response = handler.handleServletValidationException(
                new MethodArgumentNotValidException(null, bindingResult));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    @DisplayName("should_ReturnClientErrorStatus_When_ExceptionCarries4xx")
    void should_ReturnClientErrorStatus_When_ExceptionCarries4xx() {
        var ex = new ResponseStatusException(HttpStatus.METHOD_NOT_ALLOWED, "POST không hợp lệ");

        var response = handler.handleGenericException(ex);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
    }

    @Test
    @DisplayName("should_Return400_When_ExceptionIsBadRequest")
    void should_Return400_When_ExceptionIsBadRequest() {
        var ex = new ResponseStatusException(HttpStatus.BAD_REQUEST, "thiếu tham số");

        var response = handler.handleGenericException(ex);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    @DisplayName("should_Return500_When_ExceptionIsNotClientError")
    void should_Return500_When_ExceptionIsNotClientError() {
        var response = handler.handleGenericException(new IllegalStateException("boom"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
    }

    @Test
    @DisplayName("should_ReturnStatus_When_ApiExceptionCarriesStatus")
    void should_ReturnStatus_When_ApiExceptionCarriesStatus() {
        var ex = new ApiException(HttpStatus.CONFLICT, "Conflict rồi");

        var response = handler.handleApiException(ex);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }
}
