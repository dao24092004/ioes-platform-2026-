package com.ioes.auth.interfaces.rest.dto;

import java.util.List;

/**
 * Options cho ceremony đăng nhập, đúng shape chuẩn W3C
 * ({@code PublicKeyCredentialRequestOptionsJSON}).
 */
public record PublicKeyCredentialRequestOptionsResponse(
        String challenge,
        Long timeout,
        String rpId,
        List<CredentialDescriptor> allowCredentials,
        String userVerification) {

    public record CredentialDescriptor(String type, String id, List<String> transports) {
    }
}
