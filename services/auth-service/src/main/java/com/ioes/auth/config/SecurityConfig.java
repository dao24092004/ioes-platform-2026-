package com.ioes.auth.config;

import com.ioes.auth.infrastructure.security.ratelimit.WebAuthnRateLimitFilter;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
@EnableWebSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthenticationFilter;
    private final WebAuthnRateLimitFilter webAuthnRateLimitFilter;

    @Bean
    public BCryptPasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .csrf(AbstractHttpConfigurer::disable)
            // Tắt LogoutFilter mặc định của Spring Security.
            //
            // Filter này match POST /logout và redirect (302) tới /login?logout
            // — nó chạy TRƯỚC controller, nên `AuthController.logout()` không bao
            // giờ được gọi và client nhận 302 thay vì 200 + ApiResponse. Logout ở
            // đây là API call (frontend gọi /api/auth/logout rồi xoá token ở
            // client), không phải form submit của Spring Security.
            .logout(AbstractHttpConfigurer::disable)
            .authorizeHttpRequests(auth -> auth
                .requestMatchers("/login", "/register", "/refresh", "/error").permitAll()
                // WebAuthn đăng nhập là luồng public — người dùng chưa có token
                // khi bắt đầu ceremony. Endpoint đăng ký / quản lý passkey vẫn
                // yêu cầu Bearer token (không nằm trong danh sách permitAll).
                .requestMatchers("/webauthn/login/options", "/webauthn/login").permitAll()
                // The admin directory is role-gated, not merely authenticated. The
                // authorities JwtAuthenticationFilter grants are the raw role claim
                // ("admin", "super_admin"), with no ROLE_ prefix, so this matches on
                // authority rather than hasRole().
                .requestMatchers("/users/**").hasAnyAuthority("admin", "super_admin")
                .anyRequest().authenticated()
            )
            // Rate limit đăng ký TRƯỚC xác thực vì các endpoint WebAuthn public
            // không có token nên không thể dựa vào principal để giới hạn.
            //
            // `addFilterBefore(..., JwtAuthenticationFilter.class)` không dùng
            // được: JwtAuthenticationFilter không phải filter có sẵn trong
            // FilterComparator của Spring Security nên chưa có "registered
            // order" để neo. Thay vào đó rate limit được neo trước
            // UsernamePasswordAuthenticationFilter, rồi filter xác thực được neo
            // sau rate limit — thứ tự được định nghĩa tường minh.
            .addFilterBefore(webAuthnRateLimitFilter, UsernamePasswordAuthenticationFilter.class)
            .addFilterAfter(jwtAuthenticationFilter, WebAuthnRateLimitFilter.class);
        return http.build();
    }
}