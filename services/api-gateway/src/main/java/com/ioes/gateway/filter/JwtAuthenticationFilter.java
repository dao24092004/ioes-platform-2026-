package com.ioes.gateway.filter;

import com.ioes.common.dto.UserPrincipal;
import com.ioes.common.security.JwtTokenProvider;
import io.jsonwebtoken.Claims;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

import java.util.List;
import java.util.Set;

@Slf4j
@Component
@RequiredArgsConstructor
public class JwtAuthenticationFilter implements WebFilter {

    private final JwtTokenProvider jwtTokenProvider;

    private static final List<String> PUBLIC_PATHS = List.of(
            "/api/auth/login",
            "/api/auth/register",
            "/api/auth/refresh",
            "/api/auth/oauth2/",
            "/api/auth/verify-email",
            // Đăng nhập bằng passkey: người dùng chưa có token lúc bắt đầu
            // ceremony, nên `/login/options` và `/login` phải public.
            // `/register/*` và `/credentials/*` vẫn cần token.
            "/api/auth/webauthn/login",
            "/api/public/"
    );

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        ServerHttpRequest request = exchange.getRequest();
        String path = request.getURI().getPath();

        log.debug("JwtAuthenticationFilter processing path: {}", path);

        // Allow CORS preflight
        if (HttpMethod.OPTIONS.equals(request.getMethod())) {
            log.debug("Allowing OPTIONS request");
            return chain.filter(exchange);
        }

        // Allow public paths
        if (isPublicPath(path)) {
            log.debug("Allowing public path: {}", path);
            return chain.filter(exchange);
        }

        log.debug("Path {} requires authentication", path);

        // Get token from header
        String authHeader = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            log.warn("Missing or invalid Authorization header for path: {}", path);
            return onError(exchange, "Missing or invalid Authorization header");
        }

        String token = authHeader.substring(7);
        try {
            Claims claims = jwtTokenProvider.validateToken(token);
            UserPrincipal principal = UserPrincipal.builder()
                    .userId(java.util.UUID.fromString(claims.getSubject()))
                    .email(claims.get("email", String.class))
                    .role(claims.get("role", String.class))
                    .fullName(claims.get("name", String.class))
                    .build();

            // Inject headers for downstream services
            ServerHttpRequest mutatedRequest = request.mutate()
                    .header("X-User-Id", principal.getUserId().toString())
                    .header("X-User-Email", principal.getEmail() != null ? principal.getEmail() : "")
                    .header("X-User-Role", principal.getRole() != null ? principal.getRole() : "")
                    .header("X-User-Name", principal.getFullName() != null ? principal.getFullName() : "")
                    .build();

            return chain.filter(exchange.mutate().request(mutatedRequest).build());
        } catch (Exception ex) {
            log.warn("Token validation failed for path {}: {}", path, ex.getMessage());
            return onError(exchange, "Invalid or expired token");
        }
    }

    private boolean isPublicPath(String path) {
        // Exact match for specific paths, startsWith for paths ending with /
        for (String publicPath : PUBLIC_PATHS) {
            if (publicPath.endsWith("/")) {
                if (path.startsWith(publicPath)) return true;
            } else {
                if (path.equals(publicPath) || path.startsWith(publicPath + "/")) return true;
            }
        }
        return false;
    }

    private Mono<Void> onError(ServerWebExchange exchange, String message) {
        ServerHttpResponse response = exchange.getResponse();
        response.setStatusCode(HttpStatus.UNAUTHORIZED);
        response.getHeaders().add("Content-Type", "application/json");
        String body = "{\"success\":false,\"message\":\"" + message + "\"}";
        return response.writeWith(Mono.just(response.bufferFactory().wrap(body.getBytes())));
    }
}