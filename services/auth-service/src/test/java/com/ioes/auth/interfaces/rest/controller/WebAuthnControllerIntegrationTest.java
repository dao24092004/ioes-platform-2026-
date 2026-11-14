package com.ioes.auth.interfaces.rest.controller;

import com.ioes.auth.config.JwtAuthenticationFilter;
import com.ioes.auth.config.SecurityConfig;
import com.ioes.auth.domain.port.in.WebAuthnUseCase;
import com.ioes.auth.infrastructure.security.ratelimit.WebAuthnRateLimitFilter;
import com.ioes.auth.infrastructure.security.ratelimit.WebAuthnRateLimiter;
import com.ioes.auth.interfaces.rest.support.ClientIpResolver;
import com.ioes.common.dto.UserPrincipal;
import com.ioes.common.exception.ApiException;
import com.ioes.common.exception.GlobalExceptionHandler;
import com.ioes.common.security.JwtTokenProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Chạy qua chuỗi HTTP thật: {@link SecurityConfig} + {@link JwtAuthenticationFilter}
 * được load, request mang Bearer token hợp lệ nên {@code @AuthenticationPrincipal}
 * nhận được user id thật.
 */
@ExtendWith(SpringExtension.class)
@WebMvcTest(controllers = WebAuthnController.class)
@Import({
        SecurityConfig.class,
        JwtAuthenticationFilter.class,
        JwtTokenProvider.class,
        ClientIpResolver.class,
        GlobalExceptionHandler.class,
        WebAuthnRateLimitFilter.class
})
@TestPropertySource(properties = {
        "jwt.secret=unit-test-only-secret-value-must-be-at-least-256-bits-long-0123456789",
        "jwt.access-token-expiration=900000",
        "jwt.refresh-token-expiration=604800000",
        "jwt.issuer=ioes-platform"
})
class WebAuthnControllerIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @MockBean
    private WebAuthnUseCase webAuthnUseCase;

    /**
     * Rate limiter bị mock vì {@code @WebMvcTest} không dựng Redis. Hành vi
     * rate limit được kiểm tra riêng ở {@code WebAuthnRateLimiterTest}.
     */
    @MockBean
    private WebAuthnRateLimiter webAuthnRateLimiter;

    @BeforeEach
    void allowAllRequests() {
        when(webAuthnRateLimiter.tryAcquire(anyString(), anyString(), anyInt(), any(Duration.class)))
                .thenReturn(WebAuthnRateLimiter.RateLimitResult.allowed(20));
    }

    private String accessToken(UUID userId) {
        UserPrincipal principal = UserPrincipal.builder()
                .userId(userId)
                .email("nam.nh@fpt.edu.vn")
                .role("student")
                .fullName("Nam Nguyen")
                .build();
        return jwtTokenProvider.generateAccessToken(principal);
    }

    @Test
    void should_Return403_When_RegisterOptions_WithoutToken() throws Exception {
        mockMvc.perform(post("/webauthn/register/options"))
                .andExpect(status().isForbidden());

        verifyNoInteractions(webAuthnUseCase);
    }

    @Test
    void should_Return403_When_ListCredentials_WithoutToken() throws Exception {
        mockMvc.perform(get("/webauthn/credentials"))
                .andExpect(status().isForbidden());
    }

    @Test
    void should_Return200_When_LoginOptions_WithoutEmail() throws Exception {
        when(webAuthnUseCase.beginAuthentication())
                .thenReturn(new WebAuthnUseCase.AuthenticationOptions(
                        "Y2hhbGxlbmdl",
                        Map.of("challenge", "Y2hhbGxlbmdl", "rpId", "localhost")));

        mockMvc.perform(post("/webauthn/login/options")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.challenge").value("Y2hhbGxlbmdl"))
                .andExpect(jsonPath("$.data.rpId").value("localhost"));
    }

    /**
     * R-1: endpoint không được phân biệt được tài khoản nào tồn tại / đã có
     * passkey. Client cũ vẫn gửi email — server phải bỏ qua và vẫn trả 200.
     */
    @Test
    void should_Return200_When_LoginOptions_IgnoresEmailForCompatibility() throws Exception {
        when(webAuthnUseCase.beginAuthentication())
                .thenReturn(new WebAuthnUseCase.AuthenticationOptions(
                        "Y2hhbGxlbmdl",
                        Map.of("challenge", "Y2hhbGxlbmdl", "rpId", "localhost")));

        mockMvc.perform(post("/webauthn/login/options")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"nam.nh@fpt.edu.vn\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));

        // Không được tra cứu theo email.
        verify(webAuthnUseCase).beginAuthentication();
    }

    /**
     * R-2: response không được chứa credentialId thô của bất kỳ ai.
     */
    @Test
    void should_ReturnEmptyAllowCredentials_When_LoginOptions() throws Exception {
        when(webAuthnUseCase.beginAuthentication())
                .thenReturn(new WebAuthnUseCase.AuthenticationOptions(
                        "Y2hhbGxlbmdl",
                        Map.of("challenge", "Y2hhbGxlbmdl", "rpId", "localhost",
                                "allowCredentials", List.of())));

        mockMvc.perform(post("/webauthn/login/options")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.allowCredentials").isEmpty());
    }

    @Test
    void should_Return200_When_ListCredentials() throws Exception {
        UUID userId = UUID.randomUUID();
        when(webAuthnUseCase.listCredentials(userId)).thenReturn(List.of(
                new WebAuthnUseCase.PasskeyCredential(
                        UUID.randomUUID(), "Y3JlZC1pZA", "Passkey (thiết bị này)", false,
                        Instant.parse("2026-11-08T10:00:00Z"), null)));

        mockMvc.perform(get("/webauthn/credentials")
                        .header("Authorization", "Bearer " + accessToken(userId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data[0].label").value("Passkey (thiết bị này)"))
                .andExpect(jsonPath("$.data[0].backedUp").value(false));
    }

    @Test
    void should_Return200_When_DeleteOwnCredential() throws Exception {
        UUID userId = UUID.randomUUID();

        mockMvc.perform(delete("/webauthn/credentials/{id}", UUID.randomUUID())
                        .header("Authorization", "Bearer " + accessToken(userId)))
                .andExpect(status().isOk());

        verify(webAuthnUseCase).deleteCredential(any(UUID.class), any(UUID.class));
    }

    @Test
    void should_Return404_When_DeleteCredential_OfAnotherUser() throws Exception {
        Mockito.doThrow(new ApiException(HttpStatus.NOT_FOUND, "Passkey not found"))
                .when(webAuthnUseCase).deleteCredential(any(UUID.class), any(UUID.class));

        mockMvc.perform(delete("/webauthn/credentials/{id}", UUID.randomUUID())
                        .header("Authorization", "Bearer " + accessToken(UUID.randomUUID())))
                .andExpect(status().isNotFound());
    }
}
