package com.ioes.auth.interfaces.rest.dto;

import java.util.List;

/**
 * Options cho ceremony đăng ký, đúng shape chuẩn W3C
 * ({@code PublicKeyCredentialCreationOptionsJSON}).
 *
 * <p>Mọi giá trị byte đều là base64url không padding.
 */
public record PublicKeyCredentialCreationOptionsResponse(
        Rp rp,
        User user,
        String challenge,
        List<PubKeyCredParam> pubKeyCredParams,
        Long timeout,
        List<CredentialDescriptor> excludeCredentials,
        AuthenticatorSelection authenticatorSelection,
        String attestation) {

    public record Rp(String id, String name) {
    }

    public record User(String id, String name, String displayName) {
    }

    public record PubKeyCredParam(String type, int alg) {
    }

    public record CredentialDescriptor(String type, String id) {
    }

    public record AuthenticatorSelection(String residentKey,
                                         boolean requireResidentKey,
                                         String userVerification) {
    }
}
