package com.ioes.auth.interfaces.rest.controller;

import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Cấu hình Spring Boot tối thiểu cho lớp test trong gói này.
 *
 * <p>{@code @WebMvcTest} tìm {@code @SpringBootConfiguration} gần nhất bắt đầu từ
 * gói của lớp test. Nếu không có class nào ở đây, nó sẽ dùng
 * {@code AuthServiceApplication} — class đó bật {@code @EnableJpaAuditing} nên kéo
 * theo JPA và làm {@code @WebMvcTest} không load được context.
 *
 * <p>Class này không bật JPA, không bật discovery → context của test chỉ còn
 * phần web, đúng những gì {@code @WebMvcTest} cần.
 */
@SpringBootApplication
class WebAuthnTestApplication {
}
