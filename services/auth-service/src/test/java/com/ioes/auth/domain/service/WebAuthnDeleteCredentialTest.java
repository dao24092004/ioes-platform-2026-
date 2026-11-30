package com.ioes.auth.domain.service;

import com.ioes.auth.domain.port.out.UserRepositoryPort;
import com.ioes.auth.domain.port.out.WebAuthnChallengeStorePort;
import com.ioes.auth.domain.port.out.WebAuthnConfigPort;
import com.ioes.auth.domain.port.out.WebAuthnCryptoPort;
import com.ioes.auth.domain.port.out.WebAuthnCredentialRepositoryPort;
import com.ioes.auth.infrastructure.persistence.adapter.WebAuthnCredentialRepositoryAdapter;
import com.ioes.auth.infrastructure.persistence.repository.WebAuthnJpaRepository;
import com.ioes.common.exception.ApiException;
import com.ioes.common.security.JwtTokenProvider;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * Fix-round finding: {@code DELETE /api/auth/webauthn/credentials/{id}} trả 500
 * với {@code InvalidDataAccessApiUsageException: Executing an update/delete
 * query} vì {@code WebAuthnService.deleteCredential} thiếu {@code @Transactional}.
 *
 * <p>Không thể chứng minh lỗi này bằng unit test có mock port — mock không
 * có transaction manager nên {@code @Modifying} query vẫn chạy được. Test này
 * dùng JPA thật ({@code @DataJpaTest}) + Postgres thật để tái hiện đúng điều
 * kiện gây lỗi.
 *
 * <p>Điểm mấu chốt: {@code @Modifying} query của Spring Data chỉ chạy được khi
 * CÓ transaction đang active — nếu không, nó ném
 * {@code InvalidDataAccessApiUsageException}. Ở production, controller gọi
 * service method không có transaction bao quanh nên đây chính là điều kiện
 * gây lỗi. Vì vậy test method chạy với
 * {@code propagation = NOT_SUPPORTED} (không có transaction bao quanh) và dữ
 * liệu được seed bằng {@link JdbcTemplate} ở chế độ auto-commit — giống hệt
 * tình huống thật.
 *
 * <p>Test chạy trên DB dev {@code ioes_auth} (cùng instance service dùng lúc
 * runtime) vì repo không có H2/testcontainers cho schema Postgres. Dữ liệu seed
 * được dọn trong {@code @AfterEach} nên không để lại rác.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({WebAuthnCredentialRepositoryAdapter.class, WebAuthnDeleteCredentialTest.TestConfig.class})
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:postgresql://${POSTGRES_HOST}:${POSTGRES_PORT}/${AUTH_DB_NAME}",
        "spring.datasource.username=${POSTGRES_USER}",
        "spring.datasource.password=${POSTGRES_PASSWORD}",
        "spring.datasource.driver-class-name=org.postgresql.Driver",
        "spring.jpa.hibernate.ddl-auto=none",
        "spring.flyway.enabled=false"
})
class WebAuthnDeleteCredentialTest {

    private static String env(String key) {
        String value = System.getenv(key);
        return (value != null && !value.isBlank()) ? value : null;
    }

    private static final String POSTGRES_HOST = env("POSTGRES_HOST");
    private static final String POSTGRES_PORT = env("POSTGRES_PORT");
    private static final String AUTH_DB_NAME = env("AUTH_DB_NAME");
    private static final String JDBC_USERNAME = env("POSTGRES_USER");
    private static final String JDBC_PASSWORD = env("POSTGRES_PASSWORD");
    private static final String JDBC_URL =
            (POSTGRES_HOST != null && POSTGRES_PORT != null && AUTH_DB_NAME != null)
                    ? "jdbc:postgresql://" + POSTGRES_HOST + ":" + POSTGRES_PORT + "/" + AUTH_DB_NAME
                    : null;

    @BeforeAll
    static void assumeDatabaseIsReachable() {
        Assumptions.assumeTrue(JDBC_URL != null && JDBC_USERNAME != null && JDBC_PASSWORD != null,
                "Skipping WebAuthnDeleteCredentialTest: one or more of POSTGRES_HOST, POSTGRES_PORT, "
                        + "AUTH_DB_NAME, POSTGRES_USER, POSTGRES_PASSWORD is not set.");
        try (Connection ignored = DriverManager.getConnection(JDBC_URL, JDBC_USERNAME, JDBC_PASSWORD)) {
            // reachable: proceed
        } catch (SQLException e) {
            Assumptions.assumeTrue(false,
                    "Skipping WebAuthnDeleteCredentialTest: Postgres not reachable at " + JDBC_URL
                            + " (" + e.getMessage() + ").");
        }
    }

    @TestConfiguration
    static class TestConfig {
        @Bean
        UserRepositoryPort userRepositoryPort() {
            return mock(UserRepositoryPort.class);
        }

        @Bean
        WebAuthnChallengeStorePort challengeStorePort() {
            return mock(WebAuthnChallengeStorePort.class);
        }

        @Bean
        WebAuthnCryptoPort cryptoPort() {
            return mock(WebAuthnCryptoPort.class);
        }

        @Bean
        WebAuthnConfigPort configPort() {
            return mock(WebAuthnConfigPort.class);
        }

        @Bean
        JwtTokenProvider jwtTokenProvider() {
            return mock(JwtTokenProvider.class);
        }

        /**
         * Service phải được Spring quản lý (proxy) thì {@code @Transactional}
         * trên method mới có hiệu lực. Nếu khởi tạo bằng {@code new}, proxy
         * không tồn tại và test sẽ luôn đỏ — không phản ánh hành vi thật.
         */
        @Bean
        WebAuthnService webAuthnService(
                UserRepositoryPort userRepositoryPort,
                WebAuthnCredentialRepositoryPort credentialRepositoryPort,
                WebAuthnChallengeStorePort challengeStorePort,
                WebAuthnCryptoPort cryptoPort,
                WebAuthnConfigPort configPort,
                JwtTokenProvider jwtTokenProvider) {
            return new WebAuthnService(
                    userRepositoryPort,
                    credentialRepositoryPort,
                    challengeStorePort,
                    cryptoPort,
                    configPort,
                    jwtTokenProvider);
        }
    }

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private WebAuthnJpaRepository credentialRepository;

    @Autowired
    private WebAuthnCredentialRepositoryPort credentialRepositoryPort;

    @Autowired
    private UserRepositoryPort userRepositoryPort;

    @Autowired
    private WebAuthnChallengeStorePort challengeStorePort;

    @Autowired
    private WebAuthnCryptoPort cryptoPort;

    @Autowired
    private WebAuthnConfigPort configPort;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @Autowired
    private WebAuthnService webAuthnService;

    private UUID seededUserId;
    private UUID seededCredentialId;

    @AfterEach
    void cleanUp() {
        if (seededCredentialId != null) {
            jdbcTemplate.update("delete from webauthn_credentials where id = ?", seededCredentialId);
        }
        if (seededUserId != null) {
            jdbcTemplate.update("delete from users where id = ?", seededUserId);
        }
    }

    /** Seed bằng JDBC auto-commit — không phụ thuộc transaction của test. */
    private UUID seedUser() {
        UUID userId = UUID.randomUUID();
        jdbcTemplate.update(
                "insert into users (id, email, password_hash, full_name, status, role, "
                        + "email_verified, mfa_enabled, failed_login_attempts, created_at, updated_at) "
                        + "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                userId,
                "webauthn-delete-test-" + userId + "@fpt.edu.vn",
                "x",
                "WebAuthn Delete Test",
                "active",
                "student",
                true,
                false,
                0,
                Timestamp.from(Instant.now()),
                Timestamp.from(Instant.now()));
        seededUserId = userId;
        return userId;
    }

    private UUID seedCredential(UUID userId) {
        UUID credentialId = UUID.randomUUID();
        jdbcTemplate.update(
                "insert into webauthn_credentials (id, user_id, credential_id, aaguid, public_key, "
                        + "cose_key_type, cose_algorithm, sign_count, backed_up, created_at, updated_at) "
                        + "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                credentialId,
                userId,
                "cred-" + credentialId,
                "00000000000000000000000000000000",
                new byte[]{1, 2, 3},
                "EC2",
                -7,
                0L,
                false,
                Timestamp.from(Instant.now()),
                Timestamp.from(Instant.now()));
        seededCredentialId = credentialId;
        return credentialId;
    }

    /**
     * Lỗi gốc: query {@code @Modifying} cần transaction bao quanh. Test này gọi
     * service method (có {@code @Transactional}) để chứng minh nó chạy được.
     * Nếu bỏ {@code @Transactional} khỏi {@code deleteCredential}, Spring ném
     * {@code InvalidDataAccessApiUsageException} — test đỏ.
     */
    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void should_DeleteCredential_When_OwnCredentialIsRemoved() {
        UUID userId = seedUser();
        UUID credentialId = seedCredential(userId);

        webAuthnService.deleteCredential(userId, credentialId);

        assertThat(credentialRepository.findById(credentialId)).isEmpty();
    }

    /** Credential của user khác không bị xoá, và service trả lỗi 404. */
    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void should_ThrowNotFound_When_DeletingCredentialOfAnotherUser() {
        UUID ownerId = seedUser();
        UUID otherUserId = seedUser();
        UUID credentialId = seedCredential(ownerId);

        assertThatThrownBy(() -> webAuthnService.deleteCredential(otherUserId, credentialId))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Passkey not found");

        assertThat(credentialRepository.findById(credentialId)).isPresent();
    }
}
