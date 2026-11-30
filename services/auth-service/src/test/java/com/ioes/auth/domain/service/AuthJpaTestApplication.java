package com.ioes.auth.domain.service;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.domain.EntityScan;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;

/**
 * Cấu hình Spring Boot tối thiểu cho các slice test JPA trong gói này.
 *
 * <p>{@code @DataJpaTest} cần {@code @SpringBootConfiguration} gần nhất để biết
 * package quét base cho Spring Data. Nếu không có class nào trong gói, nó sẽ
 * dùng {@code AuthServiceApplication} — class đó bật {@code @EnableJpaAuditing}
 * và {@code @EnableDiscoveryClient} nên kéo theo JPA/Eureka.
 *
 * <p>Class này nằm trong {@code com.ioes.auth.domain.service} nên mặc định chỉ
 * quét đúng package đó — repository và entity nằm ở
 * {@code com.ioes.auth.infrastructure.persistence.*} phải được khai báo tường
 * minh bằng {@link EnableJpaRepositories} và {@link EntityScan}.
 */
@SpringBootApplication
@EntityScan(basePackages = "com.ioes.auth.infrastructure.persistence.entity")
@EnableJpaRepositories(basePackages = "com.ioes.auth.infrastructure.persistence.repository")
class AuthJpaTestApplication {
}
