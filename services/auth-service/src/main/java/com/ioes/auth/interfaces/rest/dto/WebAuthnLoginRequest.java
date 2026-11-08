package com.ioes.auth.interfaces.rest.dto;

import jakarta.validation.constraints.NotBlank;

/**
 * Body cho {@code POST /webauthn/login}.
 *
 * <p>{@code userHandle} có thể null — browser chỉ trả về user handle khi
 * passkey là discoverable credential.
 */
public record WebAuthnLoginRequest(
        @NotBlank(message = "credentialId is required") String credentialId,
        String userHandle,
        @NotBlank(message = "authenticatorData is required") String authenticatorData,
        @NotBlank(message = "clientDataJSON is required") String clientDataJson,
        @NotBlank(message = "signature is required") String signature) {
}
