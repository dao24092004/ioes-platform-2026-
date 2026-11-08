package com.ioes.auth.config;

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

    @Bean
    public BCryptPasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
            .csrf(AbstractHttpConfigurer::disable)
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
            .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }
}