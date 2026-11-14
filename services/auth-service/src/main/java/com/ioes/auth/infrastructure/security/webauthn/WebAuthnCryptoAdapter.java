package com.ioes.auth.infrastructure.security.webauthn;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ioes.auth.domain.port.out.WebAuthnCryptoPort;
import com.ioes.auth.domain.port.out.WebAuthnVerificationException;
import com.webauthn4j.WebAuthnManager;
import com.webauthn4j.converter.exception.DataConversionException;
import com.webauthn4j.converter.util.ObjectConverter;
import com.webauthn4j.credential.CredentialRecord;
import com.webauthn4j.credential.CredentialRecordImpl;
import com.webauthn4j.data.AuthenticationData;
import com.webauthn4j.data.AuthenticationParameters;
import com.webauthn4j.data.AuthenticationRequest;
import com.webauthn4j.data.AuthenticatorTransport;
import com.webauthn4j.data.PublicKeyCredentialCreationOptions;
import com.webauthn4j.data.PublicKeyCredentialDescriptor;
import com.webauthn4j.data.PublicKeyCredentialParameters;
import com.webauthn4j.data.PublicKeyCredentialRequestOptions;
import com.webauthn4j.data.PublicKeyCredentialRpEntity;
import com.webauthn4j.data.PublicKeyCredentialType;
import com.webauthn4j.data.PublicKeyCredentialUserEntity;
import com.webauthn4j.data.RegistrationData;
import com.webauthn4j.data.RegistrationParameters;
import com.webauthn4j.data.RegistrationRequest;
import com.webauthn4j.data.attestation.authenticator.AttestedCredentialData;
import com.webauthn4j.data.attestation.authenticator.COSEKey;
import com.webauthn4j.data.attestation.statement.COSEAlgorithmIdentifier;
import com.webauthn4j.data.attestation.statement.COSEKeyType;
import com.webauthn4j.data.attestation.statement.NoneAttestationStatement;
import com.webauthn4j.data.client.Origin;
import com.webauthn4j.data.client.challenge.Challenge;
import com.webauthn4j.data.client.challenge.DefaultChallenge;
import com.webauthn4j.server.ServerProperty;
import com.webauthn4j.verifier.exception.VerificationException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Adapter duy nhất biết về WebAuthn4J.
 *
 * <p>Ở đây mới là chỗ hiểu các chi tiết giao thức: định dạng W3C JSON, COSE key
 * CBOR, cách dựng lại credential record từ dữ liệu trong DB. Tầng domain chỉ
 * làm việc với byte[] và {@link Map}.
 */
@Slf4j
@Component
public class WebAuthnCryptoAdapter implements WebAuthnCryptoPort {

    private static final int CHALLENGE_LENGTH = 32;

    /** Thuật toán COSE được phép — browser tự chọn cái nó hỗ trợ. */
    private static final List<COSEAlgorithmIdentifier> ALLOWED_ALGORITHMS = List.of(
            COSEAlgorithmIdentifier.ES256,
            COSEAlgorithmIdentifier.RS256,
            COSEAlgorithmIdentifier.EdDSA);

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final WebAuthnManager webAuthnManager;
    private final ObjectConverter objectConverter;
    private final ObjectMapper plainObjectMapper = new ObjectMapper();

    public WebAuthnCryptoAdapter(WebAuthnManager webAuthnManager, ObjectConverter objectConverter) {
        this.webAuthnManager = webAuthnManager;
        this.objectConverter = objectConverter;
    }

    // ---------------------------------------------------------------- challenge

    @Override
    public byte[] generateChallenge() {
        byte[] challenge = new byte[CHALLENGE_LENGTH];
        SECURE_RANDOM.nextBytes(challenge);
        return challenge;
    }

    @Override
    public byte[] extractChallenge(byte[] clientDataJson) {
        if (clientDataJson == null || clientDataJson.length == 0) {
            throw new WebAuthnVerificationException("clientDataJSON is required");
        }
        try {
            Map<String, Object> parsed = plainObjectMapper.readValue(
                    clientDataJson, new TypeReference<>() {
                    });
            Object challenge = parsed.get("challenge");
            if (!(challenge instanceof String) || ((String) challenge).isBlank()) {
                throw new WebAuthnVerificationException("clientDataJSON does not contain a challenge");
            }
            return java.util.Base64.getUrlDecoder().decode((String) challenge);
        } catch (WebAuthnVerificationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new WebAuthnVerificationException("clientDataJSON is not a valid JSON document", ex);
        }
    }

    // ---------------------------------------------------------------- options

    @Override
    public RegistrationOptions createRegistrationOptions(String rpId,
                                                        String rpName,
                                                        byte[] userId,
                                                        String userName,
                                                        String displayName,
                                                        byte[] challenge,
                                                        List<byte[]> excludeCredentialIds,
                                                        long timeoutMillis) {
        List<PublicKeyCredentialDescriptor> excludeCredentials = excludeCredentialIds.stream()
                .map(id -> new PublicKeyCredentialDescriptor(PublicKeyCredentialType.PUBLIC_KEY, id, null))
                .toList();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("rp", Map.of("id", rpId, "name", rpName));
        payload.put("user", Map.of(
                "id", encode(userId),
                "name", userName,
                "displayName", displayName));
        payload.put("challenge", encode(challenge));
        payload.put("pubKeyCredParams", ALLOWED_ALGORITHMS.stream()
                .map(alg -> Map.of("type", "public-key", "alg", alg.getValue()))
                .toList());
        payload.put("timeout", timeoutMillis);
        payload.put("excludeCredentials", excludeCredentials.stream()
                .map(descriptor -> Map.of(
                        "type", descriptor.getType().getValue(),
                        "id", encode(descriptor.getId())))
                .toList());
        // `residentKey: required` — bắt buộc credential phải là discoverable.
        //
        // Đây là điều kiện để luồng đăng nhập không cần email: chỉ discoverable
        // credential mới trả `userHandle` trong assertion (spec WebAuthn §5.1.3).
        // Với `residentKey: preferred`, authenticator có thể lưu credential ở
        // dạng non-resident ⇒ không trả userHandle ⇒ server không xác định
        // được user.
        //
        // `userVerification: preferred` vẫn giữ nguyên: nhiều thiết bị không
        // hỗ trợ UV bắt buộc, và passkey đồng bộ thường dùng PIN/pattern.
        payload.put("authenticatorSelection", Map.of(
                "residentKey", "required",
                "requireResidentKey", true,
                "userVerification", "preferred"));
        payload.put("attestation", "none");

        return new RegistrationOptions(challenge, payload);
    }

    @Override
    public AuthenticationOptions createAuthenticationOptions(String rpId,
                                                             byte[] challenge,
                                                             List<byte[]> allowCredentialIds,
                                                             Set<String> transports,
                                                             long timeoutMillis) {
        Set<AuthenticatorTransport> transportSet = toTransports(transports);

        List<Map<String, Object>> allowCredentials = allowCredentialIds.stream()
                .map(id -> {
                    Map<String, Object> descriptor = new LinkedHashMap<>();
                    descriptor.put("type", "public-key");
                    descriptor.put("id", encode(id));
                    if (!transportSet.isEmpty()) {
                        descriptor.put("transports", transportSet.stream()
                                .map(AuthenticatorTransport::getValue)
                                .toList());
                    }
                    return descriptor;
                })
                .toList();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("challenge", encode(challenge));
        payload.put("timeout", timeoutMillis);
        payload.put("rpId", rpId);
        payload.put("allowCredentials", allowCredentials);
        payload.put("userVerification", "preferred");

        return new AuthenticationOptions(challenge, payload);
    }

    // ---------------------------------------------------------------- verify

    @Override
    public VerifiedRegistration verifyRegistration(byte[] attestationObject,
                                                   byte[] clientDataJson,
                                                   Set<String> transports,
                                                   byte[] expectedChallenge,
                                                   String expectedRpId,
                                                   List<String> expectedOrigins) {
        RegistrationRequest request = new RegistrationRequest(
                attestationObject, clientDataJson, null, transports);

        RegistrationParameters parameters = new RegistrationParameters(
                serverProperty(expectedOrigins, expectedRpId, expectedChallenge),
                ALLOWED_ALGORITHMS.stream()
                        .map(alg -> new PublicKeyCredentialParameters(PublicKeyCredentialType.PUBLIC_KEY, alg))
                        .toList(),
                false,
                true);

        RegistrationData data;
        try {
            data = webAuthnManager.verify(request, parameters);
        } catch (VerificationException | DataConversionException ex) {
            throw new WebAuthnVerificationException("Invalid passkey registration", ex);
        }

        AttestedCredentialData attestedCredentialData = data.getAttestationObject()
                .getAuthenticatorData()
                .getAttestedCredentialData();
        if (attestedCredentialData == null) {
            throw new WebAuthnVerificationException("Attested credential data is missing");
        }

        COSEKey coseKey = attestedCredentialData.getCOSEKey();
        byte[] coseKeyBytes = objectConverter.getCborConverter().writeValueAsBytes(coseKey);

        boolean backedUp = data.getAttestationObject().getAuthenticatorData().isFlagBS();

        return new VerifiedRegistration(
                attestedCredentialData.getCredentialId(),
                attestedCredentialData.getAaguid().getBytes(),
                coseKeyBytes,
                coseKeyTypeOf(coseKey),
                coseAlgorithmOf(coseKey),
                data.getAttestationObject().getAuthenticatorData().getSignCount(),
                backedUp,
                transports == null ? Set.of() : transports);
    }

    @Override
    public VerifiedAuthentication verifyAuthentication(byte[] credentialId,
                                                       byte[] userHandle,
                                                       byte[] authenticatorData,
                                                       byte[] clientDataJson,
                                                       byte[] signature,
                                                       byte[] storedCoseKeyBytes,
                                                       byte[] storedAaguidBytes,
                                                       byte[] expectedChallenge,
                                                       String expectedRpId,
                                                       List<String> expectedOrigins) {
        AttestedCredentialData attestedCredentialData = rebuildAttestedCredentialData(
                credentialId, storedCoseKeyBytes, storedAaguidBytes);

        // Credential record dựng lại từ DB — webauthn4j cần attestedCredentialData
        // để lấy COSE key kiểm tra chữ ký assertion.
        //
        // BE (backup eligible) và BS (backed up) để null — DB không lưu cờ BE, và
        // webauthn4j coi null là "không có dữ liệu" nên bỏ qua kiểm tra nhất quán
        // giữa lúc đăng ký và lúc assert. Cờ BS thực tế vẫn được đọc trực tiếp từ
        // authenticatorData khi verify.
        CredentialRecord credentialRecord = new CredentialRecordImpl(
                new NoneAttestationStatement(),
                null,
                null,
                null,
                0L,
                attestedCredentialData,
                null,
                null,
                null,
                Set.of());

        AuthenticationParameters parameters = new AuthenticationParameters(
                serverProperty(expectedOrigins, expectedRpId, expectedChallenge),
                credentialRecord,
                List.of(credentialId),
                false,
                true);

        AuthenticationRequest request = new AuthenticationRequest(
                credentialId, userHandle, authenticatorData, clientDataJson, signature);

        AuthenticationData data;
        try {
            data = webAuthnManager.verify(request, parameters);
        } catch (VerificationException | DataConversionException ex) {
            throw new WebAuthnVerificationException("Invalid passkey signature", ex);
        }

        long signCount = data.getAuthenticatorData().getSignCount();
        boolean backedUp = data.getAuthenticatorData().isFlagBS();

        return new VerifiedAuthentication(signCount, backedUp);
    }

    // ---------------------------------------------------------------- helpers

    /**
     * Dựng lại {@link AttestedCredentialData} từ dữ liệu trong DB.
     *
     * <p>COSE key được đọc lại từ CBOR nên phải giữ đúng định dạng đã lưu.
     */
    private AttestedCredentialData rebuildAttestedCredentialData(byte[] credentialId,
                                                                 byte[] storedCoseKeyBytes,
                                                                 byte[] storedAaguidBytes) {
        try {
            COSEKey coseKey = objectConverter.getCborConverter().readValue(storedCoseKeyBytes, COSEKey.class);
            if (coseKey == null) {
                throw new WebAuthnVerificationException("Stored public key cannot be read");
            }
            byte[] aaguid = storedAaguidBytes == null ? new byte[16] : storedAaguidBytes;
            return new AttestedCredentialData(new com.webauthn4j.data.attestation.authenticator.AAGUID(aaguid),
                    credentialId, coseKey);
        } catch (WebAuthnVerificationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new WebAuthnVerificationException("Stored public key cannot be read", ex);
        }
    }

    private ServerProperty serverProperty(List<String> origins, String rpId, byte[] challenge) {
        Set<Origin> originSet = new LinkedHashSet<>();
        for (String origin : origins) {
            originSet.add(Origin.create(origin));
        }
        return new ServerProperty(originSet, rpId, new DefaultChallenge(challenge));
    }

    private Set<AuthenticatorTransport> toTransports(Set<String> transports) {
        if (transports == null || transports.isEmpty()) {
            return Set.of();
        }
        Set<AuthenticatorTransport> result = new LinkedHashSet<>();
        for (String transport : transports) {
            try {
                result.add(AuthenticatorTransport.create(transport));
            } catch (IllegalArgumentException ex) {
                log.debug("Ignoring unknown authenticator transport: {}", transport);
            }
        }
        return result;
    }

    private String coseKeyTypeOf(COSEKey coseKey) {
        COSEKeyType keyType = coseKey.getKeyType();
        return keyType == null ? COSEKeyType.EC2.name() : keyType.name();
    }

    private int coseAlgorithmOf(COSEKey coseKey) {
        COSEAlgorithmIdentifier algorithm = coseKey.getAlgorithm();
        return algorithm == null
                ? (int) COSEAlgorithmIdentifier.ES256.getValue()
                : (int) algorithm.getValue();
    }

    private static String encode(byte[] value) {
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }
}
