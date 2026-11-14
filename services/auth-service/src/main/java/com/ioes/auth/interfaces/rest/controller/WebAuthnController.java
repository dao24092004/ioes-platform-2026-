package com.ioes.auth.interfaces.rest.controller;

import com.ioes.auth.domain.model.User;
import com.ioes.auth.domain.port.in.WebAuthnUseCase;
import com.ioes.auth.interfaces.rest.dto.AuthResponse;
import com.ioes.auth.interfaces.rest.dto.PasskeyCredentialResponse;
import com.ioes.auth.interfaces.rest.dto.PublicKeyCredentialCreationOptionsResponse;
import com.ioes.auth.interfaces.rest.dto.PublicKeyCredentialRequestOptionsResponse;
import com.ioes.auth.interfaces.rest.dto.UserResponse;
import com.ioes.auth.interfaces.rest.dto.WebAuthnLoginOptionsRequest;
import com.ioes.auth.interfaces.rest.dto.WebAuthnLoginRequest;
import com.ioes.auth.interfaces.rest.dto.WebAuthnRegisterRequest;
import com.ioes.auth.interfaces.rest.support.ClientIpResolver;
import com.ioes.common.dto.ApiResponse;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Endpoint đăng ký và đăng nhập bằng passkey.
 *
 * <p>Passkey là phương thức đăng nhập **thứ hai** — luồng {@code POST /login}
 * bằng mật khẩu không thay đổi.
 */
@Slf4j
@RestController
@RequestMapping("/webauthn")
@RequiredArgsConstructor
public class WebAuthnController {

    private final WebAuthnUseCase webAuthnUseCase;
    private final ClientIpResolver clientIpResolver;
    private final ObjectMapper objectMapper;

    // ---------------------------------------------------------------- registration

    @PostMapping("/register/options")
    public ResponseEntity<ApiResponse<PublicKeyCredentialCreationOptionsResponse>> registerOptions(
            @AuthenticationPrincipal UUID userId) {

        WebAuthnUseCase.RegistrationOptions options = webAuthnUseCase.beginRegistration(userId);

        return ResponseEntity.ok(ApiResponse.success(
                "Registration options generated",
                toCreationOptions(options.payload())));
    }

    @PostMapping("/register")
    public ResponseEntity<ApiResponse<PasskeyCredentialResponse>> register(
            @AuthenticationPrincipal UUID userId,
            @Valid @RequestBody WebAuthnRegisterRequest request) {

        WebAuthnUseCase.RegistrationCommand command = new WebAuthnUseCase.RegistrationCommand(
                decode(request.attestationObject()),
                decode(request.clientDataJson()),
                request.transports());

        WebAuthnUseCase.PasskeyCredential credential = webAuthnUseCase.completeRegistration(userId, command);

        return ResponseEntity.ok(ApiResponse.success(
                "Passkey registered successfully",
                toPasskeyResponse(credential)));
    }

    // ---------------------------------------------------------------- authentication

    @PostMapping("/login/options")
    public ResponseEntity<ApiResponse<PublicKeyCredentialRequestOptionsResponse>> loginOptions(
            @RequestBody(required = false) WebAuthnLoginOptionsRequest request) {

        // KHÔNG dùng `request` — endpoint này không cần email. Không tra cứu theo
        // email để tránh oracle liệt kê tài khoản. `allowCredentials` luôn rỗng
        // nên không có credentialId nào bị rò ra.
        WebAuthnUseCase.AuthenticationOptions options = webAuthnUseCase.beginAuthentication();

        return ResponseEntity.ok(ApiResponse.success(
                "Login options generated",
                toRequestOptions(options.payload())));
    }

    @PostMapping("/login")
    public ResponseEntity<ApiResponse<AuthResponse>> login(
            @Valid @RequestBody WebAuthnLoginRequest request,
            HttpServletRequest httpRequest) {

        WebAuthnUseCase.AuthenticationCommand command = new WebAuthnUseCase.AuthenticationCommand(
                decode(request.credentialId()),
                request.userHandle() == null ? null : decode(request.userHandle()),
                decode(request.authenticatorData()),
                decode(request.clientDataJson()),
                decode(request.signature()));

        WebAuthnUseCase.PasskeyLoginResult result =
                webAuthnUseCase.completeAuthentication(command, clientIpResolver.resolve(httpRequest));

        AuthResponse response = new AuthResponse(
                toUserResponse(result.user()),
                result.accessToken(),
                result.refreshToken(),
                "Bearer",
                result.expiresIn());

        return ResponseEntity.ok(ApiResponse.success("Login successful", response));
    }

    // ---------------------------------------------------------------- management

    @GetMapping("/credentials")
    public ResponseEntity<ApiResponse<List<PasskeyCredentialResponse>>> credentials(
            @AuthenticationPrincipal UUID userId) {

        List<PasskeyCredentialResponse> response = webAuthnUseCase.listCredentials(userId).stream()
                .map(this::toPasskeyResponse)
                .toList();

        return ResponseEntity.ok(ApiResponse.success("Passkeys retrieved", response));
    }

    @DeleteMapping("/credentials/{id}")
    public ResponseEntity<ApiResponse<Void>> deleteCredential(
            @AuthenticationPrincipal UUID userId,
            @PathVariable UUID id) {

        webAuthnUseCase.deleteCredential(userId, id);
        return ResponseEntity.ok(ApiResponse.success("Passkey removed", null));
    }

    // ---------------------------------------------------------------- mapping

    private PublicKeyCredentialCreationOptionsResponse toCreationOptions(Object payload) {
        return objectMapper.convertValue(payload, PublicKeyCredentialCreationOptionsResponse.class);
    }

    private PublicKeyCredentialRequestOptionsResponse toRequestOptions(Object payload) {
        return objectMapper.convertValue(payload, PublicKeyCredentialRequestOptionsResponse.class);
    }

    private PasskeyCredentialResponse toPasskeyResponse(WebAuthnUseCase.PasskeyCredential credential) {
        return new PasskeyCredentialResponse(
                credential.id(),
                credential.credentialId(),
                credential.label(),
                credential.backedUp(),
                credential.createdAt(),
                credential.lastUsedAt());
    }

    private UserResponse toUserResponse(User user) {
        return new UserResponse(
                user.getId(),
                user.getEmail(),
                user.getFullName(),
                user.getAvatarUrl(),
                user.getRole().name(),
                user.getStatus().name(),
                user.isEmailVerified(),
                user.getCreatedAt());
    }

    private static byte[] decode(String base64Url) {
        return Base64.getUrlDecoder().decode(base64Url);
    }
}
