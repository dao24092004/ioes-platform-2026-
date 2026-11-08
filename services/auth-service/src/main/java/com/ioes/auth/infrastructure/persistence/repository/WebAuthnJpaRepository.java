package com.ioes.auth.infrastructure.persistence.repository;

import com.ioes.auth.infrastructure.persistence.entity.WebAuthnCredentialEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface WebAuthnJpaRepository extends JpaRepository<WebAuthnCredentialEntity, UUID> {

    Optional<WebAuthnCredentialEntity> findByCredentialId(String credentialId);

    List<WebAuthnCredentialEntity> findByUserId(UUID userId);

    boolean existsByCredentialId(String credentialId);

    long countByUserId(UUID userId);

    /**
     * Xoá đúng credential thuộc {@code userId} — trả về số dòng bị xoá.
     *
     * <p>Credential của user khác không bị xoá (và không lộ ra sự tồn tại của
     * nó), nên adapter có thể trả về 404 cho cả hai trường hợp.
     */
    @Modifying
    @Query("delete from WebAuthnCredentialEntity c where c.id = :id and c.userId = :userId")
    int deleteByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);
}
