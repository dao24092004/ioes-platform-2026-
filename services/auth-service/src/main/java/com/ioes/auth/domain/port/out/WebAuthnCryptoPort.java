package com.ioes.auth.domain.port.out;

import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Cổng đặt tên cho các thao tác WebAuthn đòi hỏi kiến thức mật mã
 * (sinh challenge, kiểm tra chữ ký).
 *
 * <p>Toàn bộ triển khai dùng WebAuthn4J nằm ở
 * {@code infrastructure/security/webauthn/WebAuthnCryptoAdapter}. Tầng
 * {@code domain} chỉ làm việc với các kiểu dữ liệu đơn giản ở đây — không
 * thấy WebAuthn4J, không thấy Jackson, không thấy Spring.
 *
 * <p>Options trả về là payload JSON đã sẵn sàng để gửi thẳng cho trình duyệt
 * (đúng shape {@code PublicKeyCredentialCreationOptionsJSON} /
 * {@code PublicKeyCredentialRequestOptionsJSON}). Tầng domain không cần hiểu
 * shape đó — nó chỉ chuyển tiếp payload, nên chi tiết giao thức nằm hẳn ở
 * tầng infrastructure.
 */
public interface WebAuthnCryptoPort {

    /**
     * Tạo challenge ngẫu nhiên cho một ceremony.
     *
     * @return 32 byte ngẫu nhiên
     */
    byte[] generateChallenge();

    /**
     * Lấy challenge mà client khai báo trong {@code clientDataJSON}.
     *
     * <p>Client không gửi challenge riêng — nó nằm trong {@code clientDataJSON}.
     * Server dùng giá trị này để tra challenge đã lưu ở store. Nhờ vậy client
     * không thể tự chế ra challenge hợp lệ.
     *
     * @throws WebAuthnVerificationException khi clientDataJSON không hợp lệ
     */
    byte[] extractChallenge(byte[] clientDataJson);

    /**
     * Dựng options cho ceremony đăng ký (attestation).
     *
     * @param excludeCredentialIds các credential đã có, để authenticator từ chối
     *                              tạo trùng
     */
    RegistrationOptions createRegistrationOptions(String rpId,
                                                  String rpName,
                                                  byte[] userId,
                                                  String userName,
                                                  String displayName,
                                                  byte[] challenge,
                                                  List<byte[]> excludeCredentialIds,
                                                  long timeoutMillis);

    /**
     * Dựng options cho ceremony đăng nhập (assertion).
     */
    AuthenticationOptions createAuthenticationOptions(String rpId,
                                                      byte[] challenge,
                                                      List<byte[]> allowCredentialIds,
                                                      Set<String> transports,
                                                      long timeoutMillis);

    /**
     * Kiểm tra chữ ký attestation của ceremony đăng ký.
     *
     * @throws WebAuthnVerificationException khi challenge, origin, rpId hoặc
     *                                        chữ ký không hợp lệ
     */
    VerifiedRegistration verifyRegistration(byte[] attestationObject,
                                            byte[] clientDataJson,
                                            Set<String> transports,
                                            byte[] expectedChallenge,
                                            String expectedRpId,
                                            List<String> expectedOrigins);

    /**
     * Kiểm tra chữ ký assertion của ceremony đăng nhập.
     *
     * @param storedCoseKeyBytes COSE key (CBOR) đã lưu trong DB
     * @param storedAaguidBytes  AAGUID 16 byte đã lưu trong DB
     * @throws WebAuthnVerificationException khi chữ ký không hợp lệ
     */
    VerifiedAuthentication verifyAuthentication(byte[] credentialId,
                                                byte[] userHandle,
                                                byte[] authenticatorData,
                                                byte[] clientDataJson,
                                                byte[] signature,
                                                byte[] storedCoseKeyBytes,
                                                byte[] storedAaguidBytes,
                                                byte[] expectedChallenge,
                                                String expectedRpId,
                                                List<String> expectedOrigins);

    /**
     * Options đăng ký đã dựng, kèm payload JSON cho trình duyệt.
     */
    record RegistrationOptions(byte[] challenge, Map<String, Object> payload) {
    }

    /**
     * Options đăng nhập đã dựng, kèm payload JSON cho trình duyệt.
     */
    record AuthenticationOptions(byte[] challenge, Map<String, Object> payload) {
    }

    /**
     * Kết quả verify ceremony đăng ký.
     *
     * @param coseKeyBytes COSE key dạng CBOR — định dạng webauthn4j dùng để dựng
     *                     lại authenticator khi verify assertion
     */
    record VerifiedRegistration(byte[] credentialId,
                                byte[] aaguid,
                                byte[] coseKeyBytes,
                                String coseKeyType,
                                int coseAlgorithm,
                                long signCount,
                                boolean backedUp,
                                Set<String> transports) {
    }

    /**
     * Kết quả verify ceremony đăng nhập.
     */
    record VerifiedAuthentication(long signCount, boolean backedUp) {
    }
}
