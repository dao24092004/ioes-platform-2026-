package com.ioes.content.infrastructure.storage;

import io.minio.MinioClient;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Cấu hình MinIO client.
 *
 * <p>Việc tự động tạo bucket nằm ở {@link MinioBucketInitializer} — tách riêng
 * để tránh bean cycle (xem javadoc ở class đó).
 */
@Slf4j
@Configuration
public class MinioConfig {

    @Value("${minio.endpoint:http://localhost:9000}")
    private String endpoint;

    @Value("${minio.access-key:minio}")
    private String accessKey;

    @Value("${minio.secret-key:minio123}")
    private String secretKey;

    @Bean
    public MinioClient minioClient() {
        return MinioClient.builder()
                .endpoint(endpoint)
                .credentials(accessKey, secretKey)
                .build();
    }
}
