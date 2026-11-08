package com.ioes.auth.infrastructure.security.webauthn;

import com.ioes.auth.domain.port.out.WebAuthnCryptoPort;
import com.ioes.auth.domain.port.out.WebAuthnVerificationException;
import com.webauthn4j.WebAuthnManager;
import com.webauthn4j.converter.util.ObjectConverter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Round-trip đầy đủ của hai ceremony WebAuthn với authenticator giả lập.
 *
 * <p>Đây là bằng chứng quan trọng nhất cho tính năng: nó chứng minh chữ ký
 * thật được tạo và kiểm tra đúng, và rằng COSE key lưu trong DB đủ để dựng
 * lại authenticator ở bước assert.
 */
class WebAuthnCeremonyRoundTripTest {

    private static final String RP_ID = "localhost";
    private static final String ORIGIN = "http://localhost:8080";
    private static final List<String> ORIGINS = List.of(ORIGIN);

    private WebAuthnCryptoAdapter adapter;
    private MockAuthenticator authenticator;

    @BeforeEach
    void setUp() throws Exception {
        ObjectConverter objectConverter = new ObjectConverter();
        WebAuthnManager manager = WebAuthnManager.createNonStrictWebAuthnManager(objectConverter);
        adapter = new WebAuthnCryptoAdapter(manager, objectConverter);
        authenticator = new MockAuthenticator(objectConverter);
    }

    @Nested
    @DisplayName("registration")
    class Registration {

        @Test
        @DisplayName("attestation hợp lệ được chấp nhận và trả về COSE key")
        void acceptsValidAttestation() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] attestationObject = authenticator.attestationObject(RP_ID);
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.create", challenge, ORIGIN);

            WebAuthnCryptoPort.VerifiedRegistration verified = adapter.verifyRegistration(
                    attestationObject,
                    clientDataJson,
                    Set.of("internal"),
                    challenge,
                    RP_ID,
                    ORIGINS);

            assertThat(verified.credentialId()).isEqualTo(authenticator.credentialId());
            assertThat(verified.coseKeyBytes()).isNotEmpty();
            assertThat(verified.coseKeyType()).isEqualTo("EC2");
            assertThat(verified.coseAlgorithm()).isEqualTo(-7);
            assertThat(verified.backedUp()).isTrue();
        }

        @Test
        @DisplayName("challenge không khớp bị từ chối")
        void rejectsMismatchedChallenge() throws Exception {
            byte[] serverChallenge = adapter.generateChallenge();
            byte[] otherChallenge = adapter.generateChallenge();
            byte[] attestationObject = authenticator.attestationObject(RP_ID);
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.create", otherChallenge, ORIGIN);

            assertThatThrownBy(() -> adapter.verifyRegistration(
                    attestationObject, clientDataJson, Set.of("internal"),
                    serverChallenge, RP_ID, ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("origin không khớp bị từ chối")
        void rejectsMismatchedOrigin() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] attestationObject = authenticator.attestationObject(RP_ID);
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.create", challenge, "https://evil.example");

            assertThatThrownBy(() -> adapter.verifyRegistration(
                    attestationObject, clientDataJson, Set.of("internal"),
                    challenge, RP_ID, ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("rpId không khớp bị từ chối")
        void rejectsMismatchedRpId() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] attestationObject = authenticator.attestationObject("evil.example");
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.create", challenge, ORIGIN);

            assertThatThrownBy(() -> adapter.verifyRegistration(
                    attestationObject, clientDataJson, Set.of("internal"),
                    challenge, RP_ID, ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }
    }

    @Nested
    @DisplayName("authentication")
    class Authentication {

        @Test
        @DisplayName("assertion hợp lệ được chấp nhận dùng COSE key lấy từ DB")
        void acceptsValidAssertion() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, ORIGIN);
            MockAuthenticator.Assertion assertion = authenticator.assertion(RP_ID, clientDataJson);

            WebAuthnCryptoPort.VerifiedAuthentication verified = adapter.verifyAuthentication(
                    authenticator.credentialId(),
                    null,
                    assertion.authenticatorData(),
                    clientDataJson,
                    assertion.signature(),
                    authenticator.coseKeyBytes(),
                    authenticator.aaguid(),
                    challenge,
                    RP_ID,
                    ORIGINS);

            assertThat(verified.signCount()).isEqualTo(1L);
        }

        @Test
        @DisplayName("chữ ký bị sửa đổi bị từ chối")
        void rejectsTamperedSignature() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, ORIGIN);
            MockAuthenticator.Assertion assertion = authenticator.assertion(RP_ID, clientDataJson);

            byte[] tampered = assertion.signature().clone();
            tampered[tampered.length - 1] ^= 0x01;

            assertThatThrownBy(() -> adapter.verifyAuthentication(
                    authenticator.credentialId(),
                    null,
                    assertion.authenticatorData(),
                    clientDataJson,
                    tampered,
                    authenticator.coseKeyBytes(),
                    authenticator.aaguid(),
                    challenge,
                    RP_ID,
                    ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("authenticatorData bị sửa đổi bị từ chối")
        void rejectsTamperedAuthenticatorData() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, ORIGIN);
            MockAuthenticator.Assertion assertion = authenticator.assertion(RP_ID, clientDataJson);

            byte[] tampered = assertion.authenticatorData().clone();
            // Đổi byte sign count — chữ ký không còn khớp.
            tampered[tampered.length - 1] ^= 0x01;

            assertThatThrownBy(() -> adapter.verifyAuthentication(
                    authenticator.credentialId(),
                    null,
                    tampered,
                    clientDataJson,
                    assertion.signature(),
                    authenticator.coseKeyBytes(),
                    authenticator.aaguid(),
                    challenge,
                    RP_ID,
                    ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("origin không khớp bị từ chối")
        void rejectsMismatchedOrigin() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, "https://evil.example");
            MockAuthenticator.Assertion assertion = authenticator.assertion(RP_ID, clientDataJson);

            assertThatThrownBy(() -> adapter.verifyAuthentication(
                    authenticator.credentialId(),
                    null,
                    assertion.authenticatorData(),
                    clientDataJson,
                    assertion.signature(),
                    authenticator.coseKeyBytes(),
                    authenticator.aaguid(),
                    challenge,
                    RP_ID,
                    ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("public key trong DB bị thay đổi thì chữ ký không còn hợp lệ")
        void rejectsDifferentStoredPublicKey() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, ORIGIN);
            MockAuthenticator.Assertion assertion = authenticator.assertion(RP_ID, clientDataJson);

            MockAuthenticator other = new MockAuthenticator(new ObjectConverter());

            assertThatThrownBy(() -> adapter.verifyAuthentication(
                    authenticator.credentialId(),
                    null,
                    assertion.authenticatorData(),
                    clientDataJson,
                    assertion.signature(),
                    other.coseKeyBytes(),
                    authenticator.aaguid(),
                    challenge,
                    RP_ID,
                    ORIGINS))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }
    }

    @Nested
    @DisplayName("challenge")
    class Challenge {

        @Test
        @DisplayName("lấy được challenge từ clientDataJSON")
        void extractsChallenge() throws Exception {
            byte[] challenge = adapter.generateChallenge();
            byte[] clientDataJson = MockAuthenticator.clientDataJson(
                    "webauthn.get", challenge, ORIGIN);

            assertThat(adapter.extractChallenge(clientDataJson)).isEqualTo(challenge);
        }

        @Test
        @DisplayName("clientDataJSON hỏng bị từ chối")
        void rejectsMalformedClientData() {
            assertThatThrownBy(() -> adapter.extractChallenge("not json".getBytes()))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }

        @Test
        @DisplayName("clientDataJSON thiếu challenge bị từ chối")
        void rejectsMissingChallenge() {
            assertThatThrownBy(() -> adapter.extractChallenge("{\"type\":\"webauthn.get\"}".getBytes()))
                    .isInstanceOf(WebAuthnVerificationException.class);
        }
    }
}
