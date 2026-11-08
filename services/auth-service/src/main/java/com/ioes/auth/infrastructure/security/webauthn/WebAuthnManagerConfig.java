package com.ioes.auth.infrastructure.security.webauthn;

import com.webauthn4j.WebAuthnManager;
import com.webauthn4j.converter.util.ObjectConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Cấu hình bean cho WebAuthn4J.
 *
 * <p>Chỉ dùng {@code webauthn4j-core} — không dùng {@code webauthn4j-spring-security}
 * vì repo xác thực bằng JWT filter riêng, không đi qua {@code AuthenticationManager}
 * của Spring Security.
 */
@Configuration
public class WebAuthnManagerConfig {

    /**
     * ObjectConverter lo cả JSON lẫn CBOR (COSE key, attestation object).
     *
     * <p>Không dùng ObjectMapper của Spring vì nó không có các module
     * serialize/deserialize riêng của WebAuthn.
     */
    @Bean
    public ObjectConverter webAuthnObjectConverter() {
        return new ObjectConverter();
    }

    /**
     * Manager không strict — bỏ qua kiểm tra trust chain của CA, phù hợp với
     * quyết định {@code attestation: none} (DEC-06 trong spec).
     */
    @Bean
    public WebAuthnManager webAuthnManager(ObjectConverter objectConverter) {
        WebAuthnManager manager = WebAuthnManager.createNonStrictWebAuthnManager(objectConverter);

        // Counter lùi là dấu hiệu credential bị clone, nhưng passkey đồng bộ qua
        // cloud luôn trả counter = 0 nên webauthn4j sẽ báo "malicious counter"
        // oan. Tầng domain tự kiểm tra counter và có thể bỏ qua khi credential
        // đã được đồng bộ (backedUp = true).
        manager.getAuthenticationDataVerifier().setMaliciousCounterValueHandler(
                authenticationObject -> {
                    // no-op — domain layer quyết định
                });

        return manager;
    }
}
