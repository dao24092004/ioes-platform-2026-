package com.ioes.auth.domain.service;

import com.ioes.auth.domain.model.User;
import com.ioes.auth.domain.model.UserRole;
import com.ioes.auth.domain.model.UserStatus;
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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class WebAuthnServiceTest {

    @Mock
    private UserRepositoryPort userRepositoryPort;

    @Mock
    private WebAuthnCredentialRepositoryPort credentialRepositoryPort;

    @Mock
    private WebAuthnChallengeStorePort challengeStorePort;

    @Mock
    private WebAuthnCryptoPort cryptoPort;

    @Mock
    private WebAuthnConfigPort configPort;

    @Mock
    private JwtTokenProvider jwtTokenProvider;

    private WebAuthnService service;

    private UUID userId;
    private User user;
    private byte[] challenge;
    private byte[] credentialId;

    @BeforeEach
    void setUp() {
        service = new WebAuthnService(
                userRepositoryPort,
                credentialRepositoryPort,
                challengeStorePort,
                cryptoPort,
                configPort,
                jwtTokenProvider);

        userId = UUID.randomUUID();
        user = User.builder()
                .id(userId)
                .email("nam.nh@fpt.edu.vn")
                .fullName("Nam Nguyen")
                .role(UserRole.student)
                .status(UserStatus.active)
                .emailVerified(true)
                .failedLoginAttempts(0)
                .createdAt(Instant.now())
                .updatedAt(Instant.now())
                .build();

        challenge = new byte[]{1, 2, 3, 4};
        credentialId = new byte[]{9, 8, 7, 6};

        lenient().when(configPort.relyingParty()).thenReturn(new WebAuthnConfigPort.RelyingParty("localhost", "IOES"));
        lenient().when(configPort.allowedOrigins()).thenReturn(List.of("http://localhost:8080"));
        lenient().when(configPort.challengeTtlSeconds()).thenReturn(300L);
        lenient().when(configPort.timeoutMillis()).thenReturn(60000L);
    }

    private WebAuthnCredential credential(long signCount, boolean backedUp) {
        return WebAuthnCredential.builder()
                .id(UUID.randomUUID())
                .userId(userId)
                .credentialId(credentialId)
                .aaguid(new byte[16])
                .publicKey(new byte[]{1, 2, 3})
                .coseKeyType("EC2")
                .coseAlgorithm(-7)
                .signCount(signCount)
                .transports(Set.of("internal"))
                .label("Passkey (thiết bị này)")
                .backedUp(backedUp)
                .createdAt(Instant.now())
                .updatedAt(Instant.now())
                .build();
    }

    private void stubChallengeStoreFor(String purpose, UUID owner) {
        when(challengeStorePort.consume(anyString()))
                .thenReturn(Optional.of(new WebAuthnChallengeStorePort.ChallengePayload(
                        owner, List.of(credentialId), purpose)));
    }

    /**
     * Dựng user handle 16 byte từ UUID — mirror đúng {@code WebAuthnService.toUserHandle()}.
     */
    private byte[] userHandleOf(UUID id) {
        byte[] bytes = new byte[16];
        long msb = id.getMostSignificantBits();
        long lsb = id.getLeastSignificantBits();
        for (int i = 0; i < 8; i++) {
            bytes[i] = (byte) (msb >>> (8 * (7 - i)));
            bytes[8 + i] = (byte) (lsb >>> (8 * (7 - i)));
        }
        return bytes;
    }

    // ---------------------------------------------------------------- registration

    @Nested
    @DisplayName("beginRegistration")
    class BeginRegistration {

        @Test
        @DisplayName("sinh challenge và lưu vào store với TTL")
        void storesChallenge() {
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(credentialRepositoryPort.findByUserId(userId)).thenReturn(List.of());
            when(cryptoPort.generateChallenge()).thenReturn(challenge);
            when(cryptoPort.createRegistrationOptions(anyString(), anyString(), any(), anyString(),
                    anyString(), any(), anyList(), anyLong()))
                    .thenReturn(new WebAuthnCryptoPort.RegistrationOptions(challenge, java.util.Map.of()));

            service.beginRegistration(userId);

            ArgumentCaptor<Duration> ttl = ArgumentCaptor.forClass(Duration.class);
            verify(challengeStorePort).save(anyString(), any(), ttl.capture());
            assertThat(ttl.getValue()).isEqualTo(Duration.ofSeconds(300));
        }

        @Test
        @DisplayName("user không tồn tại thì báo 404")
        void unknownUser() {
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.empty());

            assertThatThrownBy(() -> service.beginRegistration(userId))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("User not found");
        }
    }

    @Nested
    @DisplayName("completeRegistration")
    class CompleteRegistration {

        @Test
        @DisplayName("lưu credential khi ceremony thành công")
        void savesCredential() {
            stubChallengeStoreFor("registration", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(cryptoPort.verifyRegistration(any(), any(), any(), any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedRegistration(
                            credentialId, new byte[16], new byte[]{1, 2, 3}, "EC2", -7, 0L, false,
                            Set.of("internal")));
            when(credentialRepositoryPort.existsByCredentialId(credentialId)).thenReturn(false);
            when(credentialRepositoryPort.countByUserId(userId)).thenReturn(0L);
            when(credentialRepositoryPort.save(any(WebAuthnCredential.class)))
                    .thenAnswer(call -> call.getArgument(0));

            WebAuthnUseCase.PasskeyCredential result = service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of("internal")));

            assertThat(result.credentialId()).isNotBlank();
            verify(credentialRepositoryPort).save(any(WebAuthnCredential.class));
        }

        @Test
        @DisplayName("credential đã tồn tại thì báo 409")
        void duplicateCredential() {
            stubChallengeStoreFor("registration", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(cryptoPort.verifyRegistration(any(), any(), any(), any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedRegistration(
                            credentialId, new byte[16], new byte[]{1}, "EC2", -7, 0L, false, Set.of()));
            when(credentialRepositoryPort.existsByCredentialId(credentialId)).thenReturn(true);

            assertThatThrownBy(() -> service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of())))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("already registered");
        }

        @Test
        @DisplayName("challenge hết hạn thì báo 400")
        void expiredChallenge() {
            when(challengeStorePort.consume(anyString())).thenReturn(Optional.empty());
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);

            assertThatThrownBy(() -> service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of())))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("Challenge expired");
        }

        @Test
        @DisplayName("challenge của user khác bị từ chối")
        void challengeOfAnotherUser() {
            UUID otherUser = UUID.randomUUID();
            when(challengeStorePort.consume(anyString()))
                    .thenReturn(Optional.of(new WebAuthnChallengeStorePort.ChallengePayload(
                            otherUser, List.of(credentialId), "registration")));
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);

            assertThatThrownBy(() -> service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of())))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("Challenge expired");
        }

        @Test
        @DisplayName("attestation sai bị từ chối với 400")
        void invalidAttestation() {
            stubChallengeStoreFor("registration", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(cryptoPort.verifyRegistration(any(), any(), any(), any(), any(), any()))
                    .thenThrow(new WebAuthnVerificationException("bad signature"));

            assertThatThrownBy(() -> service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of())))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("Invalid passkey registration");
        }

        @Test
        @DisplayName("vượt quá giới hạn 10 passkey thì báo 409")
        void tooManyCredentials() {
            stubChallengeStoreFor("registration", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(cryptoPort.verifyRegistration(any(), any(), any(), any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedRegistration(
                            credentialId, new byte[16], new byte[]{1}, "EC2", -7, 0L, false, Set.of()));
            when(credentialRepositoryPort.existsByCredentialId(credentialId)).thenReturn(false);
            when(credentialRepositoryPort.countByUserId(userId)).thenReturn(10L);

            assertThatThrownBy(() -> service.completeRegistration(userId,
                    new WebAuthnUseCase.RegistrationCommand(
                            new byte[]{1}, new byte[]{2}, Set.of())))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("Too many passkeys");
        }
    }

    // ---------------------------------------------------------------- authentication

    @Nested
    @DisplayName("beginAuthentication")
    class BeginAuthentication {

        @Test
        @DisplayName("không tra cứu user theo email — không có oracle liệt kê tài khoản")
        void doesNotLookUpUserByEmail() {
            when(cryptoPort.generateChallenge()).thenReturn(challenge);
            when(cryptoPort.createAuthenticationOptions(anyString(), any(), anyList(), any(), anyLong()))
                    .thenReturn(new WebAuthnCryptoPort.AuthenticationOptions(challenge, java.util.Map.of()));

            service.beginAuthentication();

            verify(userRepositoryPort, never()).findByEmail(anyString());
        }

        @Test
        @DisplayName("allowCredentials luôn rỗng — không rò credentialId nào")
        void returnsEmptyAllowCredentials() {
            when(cryptoPort.generateChallenge()).thenReturn(challenge);
            when(cryptoPort.createAuthenticationOptions(anyString(), any(), anyList(), any(), anyLong()))
                    .thenReturn(new WebAuthnCryptoPort.AuthenticationOptions(challenge, java.util.Map.of()));

            service.beginAuthentication();

            ArgumentCaptor<List<byte[]>> allowIds = ArgumentCaptor.forClass(List.class);
            verify(cryptoPort).createAuthenticationOptions(anyString(), any(), allowIds.capture(), any(), anyLong());
            assertThat(allowIds.getValue()).isEmpty();
        }

        @Test
        @DisplayName("challenge được lưu nhưng không gắn userId")
        void storesChallengeWithoutUserId() {
            when(cryptoPort.generateChallenge()).thenReturn(challenge);
            when(cryptoPort.createAuthenticationOptions(anyString(), any(), anyList(), any(), anyLong()))
                    .thenReturn(new WebAuthnCryptoPort.AuthenticationOptions(challenge, java.util.Map.of()));

            service.beginAuthentication();

            ArgumentCaptor<WebAuthnChallengeStorePort.ChallengePayload> payload =
                    ArgumentCaptor.forClass(WebAuthnChallengeStorePort.ChallengePayload.class);
            verify(challengeStorePort).save(anyString(), payload.capture(), any());
            assertThat(payload.getValue().userId()).isNull();
        }
    }

    @Nested
    @DisplayName("completeAuthentication")
    class CompleteAuthentication {

        @Test
        @DisplayName("phát JWT khi assertion hợp lệ")
        void issuesTokens() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(1L, false));
            when(jwtTokenProvider.generateAccessToken(any(UserPrincipal.class))).thenReturn("access-token");
            when(jwtTokenProvider.generateRefreshToken(any(UUID.class))).thenReturn("refresh-token");

            WebAuthnUseCase.PasskeyLoginResult result = service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1");

            assertThat(result.accessToken()).isEqualTo("access-token");
            assertThat(result.refreshToken()).isEqualTo("refresh-token");
            assertThat(result.user().getId()).isEqualTo(userId);
        }

        @Test
        @DisplayName("không tăng failedLoginAttempts khi đăng nhập bằng passkey")
        void doesNotIncrementFailedLoginAttempts() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(1L, false));

            service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1");

            assertThat(user.getFailedLoginAttempts()).isZero();
        }

        @Test
        @DisplayName("sign counter lùi bị từ chối")
        void rejectsSignCountGoingBackwards() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(10, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(5L, false));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessage("Invalid email or passkey");
        }

        @Test
        @DisplayName("counter về 0 trên khoá phần cứng (đã lưu > 0) bị từ chối")
        void rejectsZeroSignCountWhenStoredCountIsPositive() {
            WebAuthnCredential stored = credential(42, false);
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId)).thenReturn(Optional.of(stored));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(0L, false));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class);
            assertThat(stored.getSignCount()).isEqualTo(42);
            verify(credentialRepositoryPort, never()).save(any());
        }

        @Test
        @DisplayName("assertion tự khai BS=1 không tắt được kiểm tra counter của khoá phần cứng")
        void rejectsBackedUpFlagFromAssertionOnHardwareKey() {
            WebAuthnCredential stored = credential(42, false);
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId)).thenReturn(Optional.of(stored));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(0L, true));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class);
            assertThat(stored.isBackedUp()).isFalse();
        }

        @Test
        @DisplayName("đăng nhập hợp lệ không đổi backedUp và không hạ counter")
        void keepsBackedUpAndNeverLowersCounter() {
            WebAuthnCredential stored = credential(5, false);
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId)).thenReturn(Optional.of(stored));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(6L, true));

            service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1");

            assertThat(stored.getSignCount()).isEqualTo(6);
            assertThat(stored.isBackedUp()).isFalse();
        }

        @Test
        @DisplayName("passkey đồng bộ (backedUp) thì bỏ qua kiểm tra sign counter")
        void acceptsZeroSignCountWhenBackedUp() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(10, true)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(0L, true));

            WebAuthnUseCase.PasskeyLoginResult result = service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1");

            assertThat(result.user().getId()).isEqualTo(userId);
        }

        @Test
        @DisplayName("user không active thì bị từ chối")
        void rejectsInactiveUser() {
            user.setStatus(UserStatus.pending);
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("not active");
        }

        @Test
        @DisplayName("user bị khoá thì bị từ chối")
        void rejectsLockedUser() {
            user.setLockedUntil(Instant.now().plusSeconds(600));
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("temporarily locked");
        }

        @Test
        @DisplayName("credential không tồn tại thì báo 401 chung")
        void unknownCredential() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId)).thenReturn(Optional.empty());

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, null, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessage("Invalid email or passkey");
        }

        @Test
        @DisplayName("userHandle khớp chủ sở hữu credential thì đăng nhập được")
        void acceptsMatchingUserHandle() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));
            when(cryptoPort.verifyAuthentication(any(), any(), any(), any(), any(), any(), any(),
                    any(), any(), any()))
                    .thenReturn(new WebAuthnCryptoPort.VerifiedAuthentication(1L, false));
            when(jwtTokenProvider.generateAccessToken(any(UserPrincipal.class))).thenReturn("access-token");
            when(jwtTokenProvider.generateRefreshToken(any(UUID.class))).thenReturn("refresh-token");

            WebAuthnUseCase.PasskeyLoginResult result = service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, userHandleOf(userId), new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1");

            assertThat(result.user().getId()).isEqualTo(userId);
        }

        @Test
        @DisplayName("userHandle của user khác thì bị từ chối — chống dùng credential của người khác")
        void rejectsUserHandleOfAnotherUser() {
            UUID otherUser = UUID.randomUUID();
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, userHandleOf(otherUser), new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessage("Invalid email or passkey");
        }

        @Test
        @DisplayName("userHandle dài sai chuẩn thì bị từ chối")
        void rejectsMalformedUserHandle() {
            stubChallengeStoreFor("authentication", userId);
            when(cryptoPort.extractChallenge(any())).thenReturn(challenge);
            when(credentialRepositoryPort.findByCredentialId(credentialId))
                    .thenReturn(Optional.of(credential(0, false)));
            when(userRepositoryPort.findById(userId)).thenReturn(Optional.of(user));

            assertThatThrownBy(() -> service.completeAuthentication(
                    new WebAuthnUseCase.AuthenticationCommand(
                            credentialId, new byte[]{1, 2, 3}, new byte[]{1}, new byte[]{2}, new byte[]{3}),
                    "127.0.0.1"))
                    .isInstanceOf(ApiException.class)
                    .hasMessage("Invalid email or passkey");
        }
    }

    // ---------------------------------------------------------------- management

    @Nested
    @DisplayName("credential management")
    class Management {

        @Test
        @DisplayName("xoá credential thuộc user hiện tại")
        void deletesOwnCredential() {
            when(credentialRepositoryPort.deleteByIdAndUserId(any(UUID.class), any(UUID.class)))
                    .thenReturn(true);

            service.deleteCredential(userId, UUID.randomUUID());

            verify(credentialRepositoryPort).deleteByIdAndUserId(any(UUID.class), any(UUID.class));
        }

        @Test
        @DisplayName("credential của user khác trả 404")
        void credentialOfAnotherUser() {
            when(credentialRepositoryPort.deleteByIdAndUserId(any(UUID.class), any(UUID.class)))
                    .thenReturn(false);

            assertThatThrownBy(() -> service.deleteCredential(userId, UUID.randomUUID()))
                    .isInstanceOf(ApiException.class)
                    .hasMessageContaining("Passkey not found");
        }

        @Test
        @DisplayName("liệt kê passkey của user")
        void listsCredentials() {
            when(credentialRepositoryPort.findByUserId(userId)).thenReturn(List.of(credential(0, false)));

            List<WebAuthnUseCase.PasskeyCredential> result = service.listCredentials(userId);

            assertThat(result).hasSize(1);
            assertThat(result.get(0).credentialId()).isNotBlank();
        }
    }
}
