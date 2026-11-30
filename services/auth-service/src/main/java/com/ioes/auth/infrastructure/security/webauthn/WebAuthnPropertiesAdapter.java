package com.ioes.auth.infrastructure.security.webauthn;

import com.ioes.auth.domain.port.out.WebAuthnConfigPort;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.List;

/**
 * Đọc cấu hình WebAuthn từ {@code application.yml} / biến môi trường.
 *
 * <p>Giá trị mặc định chỉ phù hợp cho môi trường dev — production phải set
 * {@code WEBAUTHN_RP_ID} và {@code WEBAUTHN_ORIGINS}.
 */
@Component
public class WebAuthnPropertiesAdapter implements WebAuthnConfigPort {

    private final String rpId;
    private final String rpName;
    private final String origins;
    private final long challengeTtlSeconds;
    private final long timeoutMillis;

    public WebAuthnPropertiesAdapter(
            @Value("${webauthn.rp.id:localhost}") String rpId,
            @Value("${webauthn.rp.name:IOES}") String rpName,
            @Value("${webauthn.origins:http://localhost:3000,http://localhost:4173}") String origins,
            @Value("${webauthn.challenge-ttl-seconds:300}") long challengeTtlSeconds,
            @Value("${webauthn.timeout-ms:60000}") long timeoutMillis) {
        this.rpId = rpId;
        this.rpName = rpName;
        this.origins = origins;
        this.challengeTtlSeconds = challengeTtlSeconds;
        this.timeoutMillis = timeoutMillis;
    }

    @Override
    public RelyingParty relyingParty() {
        return new RelyingParty(rpId, rpName);
    }

    @Override
    public List<String> allowedOrigins() {
        return Arrays.stream(origins.split(","))
                .map(String::trim)
                .filter(origin -> !origin.isEmpty())
                .toList();
    }

    @Override
    public long challengeTtlSeconds() {
        return challengeTtlSeconds;
    }

    @Override
    public long timeoutMillis() {
        return timeoutMillis;
    }
}
