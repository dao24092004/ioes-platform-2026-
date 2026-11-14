package com.ioes.auth.domain.port.in;

import com.ioes.auth.domain.model.User;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Use case cho đăng ký và đăng nhập bằng passkey (WebAuthn).
 */
public interface WebAuthnUseCase {

    /** Bắt đầu ceremony đăng ký: sinh challenge và trả về options cho client. */
    RegistrationOptions beginRegistration(UUID userId);

    /** Hoàn tất ceremony đăng ký: verify attestation rồi lưu credential. */
    PasskeyCredential completeRegistration(UUID userId, RegistrationCommand command);

    /**
     * Bắt đầu ceremony đăng nhập.
     *
     * <p><b>Không nhận email.</b> Luồng dùng discoverable credential
     * (usernameless): danh tính người dùng do authenticator trả về trong
     * {@code userHandle} của assertion. Vì vậy endpoint này không có oracle
     * nào để liệt kê tài khoản và không trả về {@code credentialId} nào.
     *
     * @throws com.ioes.common.exception.ApiException 401 nếu challenge không
     *                                                  còn hạn
     */
    AuthenticationOptions beginAuthentication();

    /**
     * Hoàn tất ceremony đăng nhập: verify assertion rồi phát JWT.
     *
     * <p>Trả về đúng cấu trúc giống {@code POST /login} để frontend dùng chung
     * một đường điều hướng.
     */
    PasskeyLoginResult completeAuthentication(AuthenticationCommand command, String ipAddress);

    /** Danh sách passkey của user hiện tại. */
    List<PasskeyCredential> listCredentials(UUID userId);

    /** Gỡ bỏ một passkey của user hiện tại. */
    void deleteCredential(UUID userId, UUID credentialId);

    record RegistrationCommand(byte[] attestationObject,
                               byte[] clientDataJson,
                               Set<String> transports) {
    }

    record AuthenticationCommand(byte[] credentialId,
                                  byte[] userHandle,
                                  byte[] authenticatorData,
                                  byte[] clientDataJson,
                                  byte[] signature) {
    }

    /**
     * Options cho ceremony đăng ký — {@code payload} là JSON gửi thẳng cho
     * trình duyệt, {@code challenge} là bản base64url để server ghép lại khi
     * verify.
     */
    record RegistrationOptions(String challenge, Object payload) {
    }

    /**
     * Options cho ceremony đăng nhập.
     */
    record AuthenticationOptions(String challenge, Object payload) {
    }

    /**
     * Một passkey đã đăng ký.
     */
    record PasskeyCredential(UUID id,
                             String credentialId,
                             String label,
                             boolean backedUp,
                             Instant createdAt,
                             Instant lastUsedAt) {
    }

    /**
     * Phiên đăng nhập tạo bằng passkey — cùng hình dạng với
     * {@code AuthUseCase.LoginResult}.
     */
    record PasskeyLoginResult(User user,
                               String accessToken,
                               String refreshToken,
                               long expiresIn) {
    }
}
