package com.ioes.auth.infrastructure.security.webauthn;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.webauthn4j.converter.util.ObjectConverter;
import com.webauthn4j.data.attestation.AttestationObject;
import com.webauthn4j.data.attestation.authenticator.AAGUID;
import com.webauthn4j.data.attestation.authenticator.AttestedCredentialData;
import com.webauthn4j.data.attestation.authenticator.AuthenticatorData;
import com.webauthn4j.data.attestation.authenticator.EC2COSEKey;
import com.webauthn4j.data.attestation.statement.COSEAlgorithmIdentifier;
import com.webauthn4j.data.attestation.statement.NoneAttestationStatement;
import com.webauthn4j.data.extension.authenticator.RegistrationExtensionAuthenticatorOutput;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Authenticator giả lập — dùng để test ceremony WebAuthn không cần thiết bị
 * thật.
 *
 * <p>Sinh credential P-256 (ES256), tạo attestation object {@code fmt: none} và
 * ký assertion đúng chuẩn WebAuthn (ký trên
 * {@code authenticatorData || SHA-256(clientDataJSON)}).
 */
final class MockAuthenticator {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ObjectMapper PLAIN_JSON = new ObjectMapper();

    private final ObjectConverter objectConverter;
    private final KeyPair keyPair;
    private final EC2COSEKey coseKey;
    private final byte[] credentialId;
    private final byte[] aaguid;

    private long signCount;

    MockAuthenticator(ObjectConverter objectConverter) throws Exception {
        this.objectConverter = objectConverter;

        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"), RANDOM);
        this.keyPair = generator.generateKeyPair();
        this.coseKey = EC2COSEKey.create((ECPublicKey) keyPair.getPublic(), COSEAlgorithmIdentifier.ES256);

        this.credentialId = new byte[32];
        RANDOM.nextBytes(credentialId);

        this.aaguid = new byte[16];
        RANDOM.nextBytes(aaguid);
    }

    byte[] credentialId() {
        return credentialId.clone();
    }

    byte[] aaguid() {
        return aaguid.clone();
    }

    byte[] coseKeyBytes() {
        return objectConverter.getCborConverter().writeValueAsBytes(coseKey);
    }

    /**
     * Tạo {@code attestationObject} cho ceremony đăng ký.
     */
    byte[] attestationObject(String rpId) throws Exception {
        byte[] rpIdHash = sha256(rpId.getBytes(StandardCharsets.UTF_8));

        // UP | UV | AT | BE | BS
        byte flags = (byte) (AuthenticatorData.BIT_UP
                | AuthenticatorData.BIT_UV
                | AuthenticatorData.BIT_AT
                | AuthenticatorData.BIT_BE
                | AuthenticatorData.BIT_BS);

        AttestedCredentialData attestedCredentialData = new AttestedCredentialData(
                new AAGUID(aaguid), credentialId, coseKey);

        AuthenticatorData<RegistrationExtensionAuthenticatorOutput> authenticatorData =
                new AuthenticatorData<>(rpIdHash, flags, signCount, attestedCredentialData);

        AttestationObject attestationObject = new AttestationObject(
                authenticatorData, new NoneAttestationStatement());

        return objectConverter.getCborConverter().writeValueAsBytes(attestationObject);
    }

    /**
     * Tạo {@code authenticatorData} + {@code signature} cho ceremony đăng nhập.
     */
    Assertion assertion(String rpId, byte[] clientDataJson) throws Exception {
        byte[] rpIdHash = sha256(rpId.getBytes(StandardCharsets.UTF_8));

        // UP | UV — không có AT ở bước assert
        byte flags = (byte) (AuthenticatorData.BIT_UP | AuthenticatorData.BIT_UV);

        signCount++;

        AuthenticatorData<RegistrationExtensionAuthenticatorOutput> authenticatorData =
                new AuthenticatorData<>(rpIdHash, flags, signCount);

        byte[] authenticatorDataBytes = new com.webauthn4j.converter.AuthenticatorDataConverter(objectConverter)
                .convert(authenticatorData);

        byte[] clientDataHash = sha256(clientDataJson);
        byte[] signedData = concat(authenticatorDataBytes, clientDataHash);

        java.security.Signature signature = java.security.Signature.getInstance("SHA256withECDSA");
        signature.initSign(keyPair.getPrivate());
        signature.update(signedData);

        return new Assertion(authenticatorDataBytes, signature.sign());
    }

    /**
     * Dựng {@code clientDataJSON} chuẩn W3C.
     */
    static byte[] clientDataJson(String type, byte[] challenge, String origin) throws Exception {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", type);
        data.put("challenge", base64Url(challenge));
        data.put("origin", origin);
        data.put("crossOrigin", false);
        return PLAIN_JSON.writeValueAsBytes(data);
    }

    static String base64Url(byte[] value) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    private static byte[] sha256(byte[] input) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(input);
    }

    private static byte[] concat(byte[] first, byte[] second) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(first);
        out.write(second);
        return out.toByteArray();
    }

    /**
     * Kết quả một lần assert.
     */
    record Assertion(byte[] authenticatorData, byte[] signature) {
    }
}
