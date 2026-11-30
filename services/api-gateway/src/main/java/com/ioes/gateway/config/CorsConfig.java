package com.ioes.gateway.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.reactive.CorsWebFilter;
import org.springframework.web.cors.reactive.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.List;

/**
 * CORS cho api-gateway — nơi duy nhất web app gọi vào.
 *
 * <p>Danh sách origin đọc từ biến môi trường {@code CORS_ALLOWED_ORIGINS}
 * (phân tách bằng dấu phẩy). Biến này đã có sẵn trong {@code .env} gốc nhưng
 * trước đây {@code CorsConfig} hard-code danh sách nên bị bỏ qua.
 *
 * <p>Vì sao cần đọc từ env: web app có thể được mở bằng nhiều origin khác
 * nhau — {@code localhost} khi dev trên máy, hoặc IP LAN (ví dụ
 * {@code http://192.168.0.103:3000}) khi mở trên điện thoại cùng Wi-Fi. Nếu
 * origin không nằm trong danh sách, trình duyệt chặn response và axios báo
 * "Network Error" — nhìn như mạng hỏng nhưng thực ra chỉ là CORS.
 */
@Configuration
public class CorsConfig {

    private static final Logger log = LoggerFactory.getLogger(CorsConfig.class);

    @Value("${CORS_ALLOWED_ORIGINS:http://localhost:3000,http://localhost:3001,http://localhost:5173}")
    private String allowedOrigins;

    @Value("${CORS_ALLOWED_METHODS:GET,POST,PUT,PATCH,DELETE,OPTIONS}")
    private String allowedMethods;

    @Value("${CORS_MAX_AGE:3600}")
    private long maxAge;

    @Bean
    public CorsWebFilter corsWebFilter() {
        List<String> origins = Arrays.stream(allowedOrigins.split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList();

        log.info("CORS allowed origins: {}", origins);

        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(Arrays.stream(allowedMethods.split(","))
                .map(String::trim)
                .filter(method -> !method.isEmpty())
                .toList());
        config.setAllowedHeaders(List.of("*"));
        config.setExposedHeaders(List.of(
                "Authorization",
                "X-Trace-Id",
                "X-Request-Id"
        ));
        config.setAllowCredentials(true);
        config.setMaxAge(maxAge);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);

        return new CorsWebFilter(source);
    }
}
