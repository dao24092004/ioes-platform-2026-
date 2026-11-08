package com.ioes.auth.interfaces.rest.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;

/**
 * Body cho {@code POST /webauthn/login/options}.
 */
public record WebAuthnLoginOptionsRequest(
        @NotBlank(message = "Email is required")
        @Email(message = "Email is not valid")
        String email) {
}
