package com.ioes.auth.interfaces.rest.dto;

import jakarta.validation.constraints.Email;

/**
 * Body cho {@code POST /webauthn/login/options}.
 *
 * <p><b>Không còn field bắt buộc.</b> Luồng passkey dùng discoverable
 * credential (usernameless): danh tính người dùng do authenticator trả về trong
 * {@code userHandle} của assertion, nên client không cần gửi email.
 *
 * <p>Field {@code email} còn lại như **optional** chỉ để tương thích ngược với
 * client cũ đã triển khai — server <b>bỏ qua</b> nó, không tra cứu theo email.
 * Nhờ vậy không hình thành oracle phân biệt "tài khoản tồn tại / đã có passkey"
 * với "không tồn tại / chưa có passkey".
 *
 * <p>Sẽ gỡ field này ở đợt deprecation sau.
 */
public record WebAuthnLoginOptionsRequest(
        @Email(message = "Email is not valid") String email) {
}
