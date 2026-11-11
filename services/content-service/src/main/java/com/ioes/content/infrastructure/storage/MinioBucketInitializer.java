package com.ioes.content.infrastructure.storage;

import io.minio.BucketExistsArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import jakarta.annotation.PostConstruct;
import java.util.List;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Tự động tạo bucket MinIO khi khởi động nếu chưa có.
 *
 * <p>Tách khỏi {@link MinioConfig} vì bean {@code minioClient} được khai báo
 * trong chính class đó: gọi {@code minioClient()} từ {@code @PostConstruct}
 * của class cấu hình tạo vòng phụ thuộc (bean cycle) và Spring từ chối khởi
 * động. Ở đây client được inject qua constructor nên không còn cycle.
 */
@Slf4j
@Component
public class MinioBucketInitializer {

    private final MinioClient client;

    /** Các bucket ứng dụng dùng. Tạo tự động nếu chưa có. */
    @Value("${minio.buckets:ioes-media}")
    private String bucketsConfig;

    public MinioBucketInitializer(MinioClient client) {
        this.client = client;
    }

    @PostConstruct
    void ensureBuckets() {
        List<String> buckets = List.of(bucketsConfig.split(","));
        for (String bucket : buckets) {
            bucket = bucket.trim();
            try {
                if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
                    client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
                    log.info("Đã tạo bucket '{}'", bucket);
                }
            } catch (Exception e) {
                log.warn("Không tạo được bucket '{}': {}", bucket, e.getMessage());
            }
        }
    }
}
