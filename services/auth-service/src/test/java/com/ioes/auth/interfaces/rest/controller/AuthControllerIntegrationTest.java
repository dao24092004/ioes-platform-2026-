package com.ioes.auth.interfaces.rest.controller;

import com.ioes.auth.AuthServiceApplication;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

@SpringBootTest(classes = AuthServiceApplication.class)
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:testdb",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.flyway.enabled=false",
        "spring.cloud.discovery.enabled=false",
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        // application.yml đọc JWT_SECRET từ biến môi trường và không có giá trị
        // mặc định (không muốn lộ secret qua source) — test cần một secret riêng.
        "jwt.secret=unit-test-only-secret-value-must-be-at-least-256-bits-long-0123456789",
        "jwt.access-token-expiration=900000",
        "jwt.refresh-token-expiration=604800000",
        "jwt.issuer=ioes-platform"
})
class AuthControllerIntegrationTest {

    @Test
    void contextLoads() {
    }
}