package com.ioes.auth.domain.service;

import com.ioes.auth.domain.model.User;
import com.ioes.auth.domain.model.WebAuthnCredential;
import com.ioes.auth.domain.port.in.WebAuthnUseCase;
import com.ioes.auth.domain.port.out.UserRepositoryPort;
import com.ioes.auth.domain.port.out.WebAuthnChallengeStorePort;
import com.ioes.auth.domain.port.out.WebAuthnConfigPort;
import com.ioes.auth.domain.port.out.WebAuthnCredentialRepositoryPort;
import com.ioes.auth.domain.port.out.WebAuthnCryptoPort;
import com.ioes.auth.domain.port.out.WebAuthnVerificationException;
import com.ioes.common.dto.UserPrincipal;
import com.ioes.common.exception.ApiException;
import com.ioes.common.security.JwtTokenProvider;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Business logic cho đăng ký / đăng nhập bằng passkey.
 *
 * <p>Tầng domain không biết WebAuthn4J, Redis hay JPA — nó chỉ nói chuyện với
 * các port. Toàn bộ chi tiết về định dạng WebAuthn nằm ở
 * {@code infrastructure/security/webauthn/}.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WebAuthnService implements WebAuthnUseCase {

    private static final String PURPOSE_REGISTRATION = "registration";
    private static final String PURPOSE_AUTHENTICATION = "authentication";

    /** Số passkey tối đa mỗi user — chặn spam credential. */
    private static final int MAX_CREDENTIALS_PER_USER = 10;

    /** Thông điệp chung cho mọi lỗi đăng nhập bằng passkey — không tiết lộ chi tiết. */
    private static final String INVALID_PASSKEY_MESSAGE = "Invalid email or passkey";

    /** Thông điệp khi challenge không còn hợp lệ. */
    private static final String INVALID_CHALLENGE_MESSAGE = "Challenge expired or already used";

    private final UserRepositoryPort userRepositoryPort;
    private final WebAuthnCredentialRepositoryPort credentialRepositoryPort;
    private final WebAuthnChallengeStorePort challengeStorePort;
    private final WebAuthnCryptoPort cryptoPort;
    private final WebAuthnConfigPort configPort;
    private final JwtTokenProvider jwtTokenProvider;

    // ---------------------------------------------------------------- registration

    @Override
    public RegistrationOptions beginRegistration(UUID userId) {
        User user = requireUser(userId);

        List<WebAuthnCredential> existing = credentialRepositoryPort.findByUserId(userId);
        List<byte[]> excludeIds = existing.stream()
                .map(WebAuthnCredential::getCredentialId)
                .toList();

        byte[] challenge = cryptoPort.generateChallenge();
        WebAuthnCryptoPort.RegistrationOptions options = cryptoPort.createRegistrationOptions(
                configPort.relyingParty().id(),
                configPort.relyingParty().name(),
                toUserHandle(userId),
                user.getEmail(),
                displayNameOf(user),
                challenge,
                excludeIds,
                configPort.timeoutMillis());

        challengeStorePort.save(
                challengeKey(PURPOSE_REGISTRATION, challenge),
                new WebAuthnChallengeStorePort.ChallengePayload(userId, excludeIds, PURPOSE_REGISTRATION),
                Duration.ofSeconds(configPort.challengeTtlSeconds()));

        return new RegistrationOptions(encode(challenge), options.payload());
    }

    @Override
    public PasskeyCredential completeRegistration(UUID userId, RegistrationCommand command) {
        // Challenge phải tồn tại và còn hạn — consume xoá nó luôn nên không dùng
        // lại được. Challenge lưu kèm userId nên đúng người đăng ký phải là
        // người mở ceremony.
        byte[] challenge = readChallenge(PURPOSE_REGISTRATION, userId, command.clientDataJson());

        WebAuthnCryptoPort.VerifiedRegistration verified;
        try {
            verified = cryptoPort.verifyRegistration(
                    command.attestationObject(),
                    command.clientDataJson(),
                    command.transports(),
                    challenge,
                    configPort.relyingParty().id(),
                    configPort.allowedOrigins());
        } catch (WebAuthnVerificationException ex) {
            throw ApiException.badRequest("Invalid passkey registration");
        }

        if (credentialRepositoryPort.existsByCredentialId(verified.credentialId())) {
            throw ApiException.conflict("Passkey already registered");
        }
        if (credentialRepositoryPort.countByUserId(userId) >= MAX_CREDENTIALS_PER_USER) {
            throw ApiException.conflict("Too many passkeys registered for this account");
        }

        Instant now = Instant.now();
        WebAuthnCredential credential = WebAuthnCredential.builder()
                .id(UUID.randomUUID())
                .userId(userId)
                .credentialId(verified.credentialId())
                .aaguid(verified.aaguid())
                .publicKey(verified.coseKeyBytes())
                .coseKeyType(verified.coseKeyType())
                .coseAlgorithm(verified.coseAlgorithm())
                .signCount(verified.signCount())
                .transports(verified.transports())
                .label(describeDevice(command.transports()))
                .backedUp(verified.backedUp())
                .lastUsedAt(null)
                .createdAt(now)
                .updatedAt(now)
                .build();

        WebAuthnCredential saved = credentialRepositoryPort.save(credential);
        log.info("Passkey registered for user {}", userId);

        return toPasskeyCredential(saved);
    }

    // ---------------------------------------------------------------- authentication

    @Override
    public AuthenticationOptions beginAuthentication(String email) {
        // Cùng thông điệp cho "email không tồn tại" và "chưa có passkey" — không
        // tiết lộ tài khoản nào tồn tại.
        User user = userRepositoryPort.findByEmail(email.toLowerCase().trim())
                .orElseThrow(() -> ApiException.unauthorized(INVALID_PASSKEY_MESSAGE));

        List<WebAuthnCredential> credentials = credentialRepositoryPort.findByUserId(user.getId());
        if (credentials.isEmpty()) {
            throw ApiException.unauthorized(INVALID_PASSKEY_MESSAGE);
        }

        List<byte[]> allowIds = credentials.stream()
                .map(WebAuthnCredential::getCredentialId)
                .toList();
        Set<String> transports = credentials.stream()
                .map(WebAuthnCredential::getTransports)
                .filter(Objects::nonNull)
                .flatMap(Set::stream)
                .collect(Collectors.toSet());

        byte[] challenge = cryptoPort.generateChallenge();
        WebAuthnCryptoPort.AuthenticationOptions options = cryptoPort.createAuthenticationOptions(
                configPort.relyingParty().id(), challenge, allowIds, transports, configPort.timeoutMillis());

        challengeStorePort.save(
                challengeKey(PURPOSE_AUTHENTICATION, challenge),
                new WebAuthnChallengeStorePort.ChallengePayload(user.getId(), allowIds, PURPOSE_AUTHENTICATION),
                Duration.ofSeconds(configPort.challengeTtlSeconds()));

        return new AuthenticationOptions(encode(challenge), options.payload());
    }

    @Override
    public PasskeyLoginResult completeAuthentication(AuthenticationCommand command, String ipAddress) {
        byte[] challenge = readChallenge(PURPOSE_AUTHENTICATION, null, command.clientDataJson());

        WebAuthnCredential credential = credentialRepositoryPort.findByCredentialId(command.credentialId())
                .orElseThrow(() -> ApiException.unauthorized(INVALID_PASSKEY_MESSAGE));

        User user = userRepositoryPort.findById(credential.getUserId())
                .orElseThrow(() -> ApiException.unauthorized(INVALID_PASSKEY_MESSAGE));

        // Kiểm tra user còn dùng được không — cùng luật với luồng mật khẩu.
        if (!user.isActive()) {
            throw ApiException.forbidden("Account is not active");
        }
        if (user.isLocked()) {
            throw ApiException.forbidden("Account is temporarily locked");
        }

        WebAuthnCryptoPort.VerifiedAuthentication verified;
        try {
            verified = cryptoPort.verifyAuthentication(
                    command.credentialId(),
                    command.userHandle(),
                    command.authenticatorData(),
                    command.clientDataJson(),
                    command.signature(),
                    credential.getPublicKey(),
                    credential.getAaguid(),
                    challenge,
                    configPort.relyingParty().id(),
                    configPort.allowedOrigins());
        } catch (WebAuthnVerificationException ex) {
            throw ApiException.unauthorized(INVALID_PASSKEY_MESSAGE);
        }

        // Sign counter lùi là dấu hiệu credential bị clone. Passkey đồng bộ qua
        // cloud luôn trả counter = 0 nên bỏ qua kiểm tra cho trường hợp đó.
        if (!credential.isBackedUp() && !verified.backedUp()
                && verified.signCount() > 0 && credential.getSignCount() > 0
                && verified.signCount() <= credential.getSignCount()) {
            log.warn("Sign count went backwards for credential of user {} — possible cloned authenticator",
                    credential.getUserId());
            throw ApiException.unauthorized(INVALID_PASSKEY_MESSAGE);
        }

        credential.setSignCount(verified.signCount());
        credential.setBackedUp(verified.backedUp());
        credential.setLastUsedAt(Instant.now());
        credential.setUpdatedAt(Instant.now());
        credentialRepositoryPort.save(credential);

        // NFR-6: đăng nhập bằng passkey không tăng failedLoginAttempts — lỗi
        // người dùng ở bước xác nhận trên thiết bị không phải sai mật khẩu.
        user.recordSuccessfulLogin(ipAddress);
        userRepositoryPort.save(user);

        UserPrincipal principal = UserPrincipal.builder()
                .userId(user.getId())
                .email(user.getEmail())
                .role(user.getRole().name())
                .fullName(user.getFullName())
                .build();

        String accessToken = jwtTokenProvider.generateAccessToken(principal);
        String refreshToken = jwtTokenProvider.generateRefreshToken(user.getId());

        log.info("User logged in with passkey: {}", user.getId());

        return new PasskeyLoginResult(user, accessToken, refreshToken, 900L);
    }

    // ---------------------------------------------------------------- management

    @Override
    public List<PasskeyCredential> listCredentials(UUID userId) {
        return credentialRepositoryPort.findByUserId(userId).stream()
                .map(this::toPasskeyCredential)
                .toList();
    }

    @Override
    public void deleteCredential(UUID userId, UUID credentialId) {
        if (!credentialRepositoryPort.deleteByIdAndUserId(credentialId, userId)) {
            throw ApiException.notFound("Passkey not found");
        }
        log.info("Passkey {} deleted for user {}", credentialId, userId);
    }

    // ---------------------------------------------------------------- helpers

    /**
     * Đọc challenge từ store và đảm bảo nó thuộc đúng ceremony đang chạy.
     *
     * <p>Challenge lấy từ {@code clientDataJSON} — client không gửi challenge
     * riêng. Nhờ vậy client không thể tự chế ra challenge hợp lệ.
     *
     * <p>Với ceremony đăng ký, challenge còn gắn {@code userId} — đúng người đã
     * đăng nhập phải là người mở ceremony.
     */
    private byte[] readChallenge(String purpose, UUID expectedUserId, byte[] clientDataJson) {
        byte[] claimedChallenge;
        try {
            claimedChallenge = cryptoPort.extractChallenge(clientDataJson);
        } catch (WebAuthnVerificationException ex) {
            throw ApiException.badRequest(INVALID_CHALLENGE_MESSAGE);
        }

        WebAuthnChallengeStorePort.ChallengePayload payload = challengeStorePort
                .consume(challengeKey(purpose, claimedChallenge))
                .orElseThrow(() -> ApiException.badRequest(INVALID_CHALLENGE_MESSAGE));

        if (!Objects.equals(payload.purpose(), purpose)) {
            throw ApiException.badRequest(INVALID_CHALLENGE_MESSAGE);
        }
        if (expectedUserId != null && !Objects.equals(payload.userId(), expectedUserId)) {
            throw ApiException.badRequest(INVALID_CHALLENGE_MESSAGE);
        }
        return claimedChallenge;
    }

    private User requireUser(UUID userId) {
        return userRepositoryPort.findById(userId)
                .orElseThrow(() -> ApiException.notFound("User not found"));
    }

    private String challengeKey(String purpose, byte[] challenge) {
        return purpose + ":" + encode(challenge);
    }

    /**
     * User handle = UUID của user dạng byte — ổn định, không chứa PII.
     */
    private byte[] toUserHandle(UUID userId) {
        byte[] bytes = new byte[16];
        long msb = userId.getMostSignificantBits();
        long lsb = userId.getLeastSignificantBits();
        for (int i = 0; i < 8; i++) {
            bytes[i] = (byte) (msb >>> (8 * (7 - i)));
            bytes[8 + i] = (byte) (lsb >>> (8 * (7 - i)));
        }
        return bytes;
    }

    /**
     * Tên hiển thị suy ra từ transport — người dùng đổi được sau này.
     */
    private String describeDevice(Set<String> transports) {
        if (transports == null || transports.isEmpty()) {
            return "Passkey";
        }
        if (transports.contains("hybrid")) {
            return "Passkey (thiết bị khác)";
        }
        if (transports.contains("internal")) {
            return "Passkey (thiết bị này)";
        }
        return "Passkey (" + String.join(", ", transports) + ")";
    }

    private String displayNameOf(User user) {
        return user.getFullName() == null || user.getFullName().isBlank()
                ? user.getEmail()
                : user.getFullName();
    }

    private PasskeyCredential toPasskeyCredential(WebAuthnCredential credential) {
        return new PasskeyCredential(
                credential.getId(),
                encode(credential.getCredentialId()),
                credential.getLabel(),
                credential.isBackedUp(),
                credential.getCreatedAt(),
                credential.getLastUsedAt());
    }

    private static String encode(byte[] value) {
        return value == null ? null : Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }
}
