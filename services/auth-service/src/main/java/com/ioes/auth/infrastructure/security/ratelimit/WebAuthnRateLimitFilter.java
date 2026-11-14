package com.ioes.auth.infrastructure.security.ratelimit;

import com.ioes.auth.interfaces.rest.support.ClientIpResolver;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Duration;

/**
 * Chặn request vượt quá hạn mức gọi cho các endpoint public của WebAuthn.
 *
 * <p>Chỉ áp cho {@code POST /webauthn/login/options} và {@code POST /webauthn/login}.
 * Các endpoint {@code /webauthn/register/**} và {@code /webauthn/credentials/**}
 * đã yêu cầu Bearer token nên không cần lớp bảo vệ này.
 *
 * <p>Đặt trước {@code JwtAuthenticationFilter} vì các endpoint này là public —
 * không cần token, nên rate limit phải chạy độc lập với xác thực.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class WebAuthnRateLimitFilter extends OncePerRequestFilter {

    private static final String PURPOSE_OPTIONS = "login-options";
    private static final String PURPOSE_LOGIN = "login";

    private final WebAuthnRateLimiter rateLimiter;
    private final ClientIpResolver clientIpResolver;

    @Value("${webauthn.rate-limit.max-requests:20}")
    private int maxRequests;

    @Value("${webauthn.rate-limit.window-seconds:60}")
    private long windowSeconds;

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                     HttpServletResponse response,
                                     FilterChain filterChain) throws ServletException, IOException {

        String purpose = purposeOf(request);
        if (purpose == null) {
            filterChain.doFilter(request, response);
            return;
        }

        String clientId = clientIpResolver.resolve(request);
        WebAuthnRateLimiter.RateLimitResult result = rateLimiter.tryAcquire(
                purpose, clientId, maxRequests, Duration.ofSeconds(windowSeconds));

        if (!result.allowed()) {
            log.warn("Blocking WebAuthn '{}' request from {} (limit={}/{}s)",
                    purpose, clientId, maxRequests, windowSeconds);
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader(HttpHeaders.RETRY_AFTER, String.valueOf(result.retryAfter()));
            response.setContentType("application/json");
            response.getWriter().write(
                    "{\"success\":false,\"message\":\"Too many requests. Please try again later.\"}");
            return;
        }

        filterChain.doFilter(request, response);
    }

    /**
     * Xác định nhóm rate limit theo path — trả về {@code null} nếu path không
     * thuộc endpoint public của WebAuthn.
     */
    private String purposeOf(HttpServletRequest request) {
        if (!"POST".equalsIgnoreCase(request.getMethod())) {
            return null;
        }
        String path = request.getRequestURI();
        // Bỏ qua context path nếu có.
        String contextPath = request.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && path.startsWith(contextPath)) {
            path = path.substring(contextPath.length());
        }

        if (path.endsWith("/webauthn/login/options")) {
            return PURPOSE_OPTIONS;
        }
        if (path.endsWith("/webauthn/login")) {
            return PURPOSE_LOGIN;
        }
        return null;
    }
}
