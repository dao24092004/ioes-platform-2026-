package com.ioes.auth.interfaces.rest.dto;

import jakarta.validation.constraints.NotBlank;

import java.util.Set;

/**
 * Body cho {@code POST /webauthn/register}.
 *
 * <p>Mọi field byte đều là base64url không padding — khớp định dạng
 * {@code @simplewebauthn/browser} gửi lên.
 */
public record WebAuthnRegisterRequest(
        @NotBlank(message = "attestationObject is required") String attestationObject,
        @NotBlank(message = "clientDataJSON is required") String clientDataJson,
        Set<String> transports) {
}
