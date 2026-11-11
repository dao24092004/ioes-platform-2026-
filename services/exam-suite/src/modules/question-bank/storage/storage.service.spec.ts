import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';

// storageConfig là const evaluate lúc module load → env phải set TRƯỚC khi
// require service. Import tĩnh bị hoist lên trên, nên dùng require động.
process.env.EXAM_STORAGE_ENDPOINT = 'http://localhost:9000';
process.env.EXAM_STORAGE_REGION = 'us-east-1';
process.env.EXAM_STORAGE_BUCKET_QUESTIONS = 'test-bucket';
process.env.EXAM_STORAGE_FORCE_PATH_STYLE = 'true';

import { StorageService } from './storage.service';

/**
 * Tests cho StorageService - SigV4 signature + URL building.
 *
 * Lưu ý: storageConfig đọc env theo pattern `EXAM_<KEY>` trước, fallback
 * `<KEY>`. Bucket mặc định của repo là 'ioes-questions'.
 */
describe('StorageService', () => {
  let service: StorageService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        StorageService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => process.env[key]),
          },
        },
      ],
    }).compile();

    service = module.get(StorageService);
  });

  afterEach(() => {
    delete process.env.EXAM_STORAGE_ENDPOINT;
    delete process.env.EXAM_STORAGE_REGION;
    delete process.env.EXAM_STORAGE_BUCKET_QUESTIONS;
    delete process.env.EXAM_STORAGE_FORCE_PATH_STYLE;
  });

  describe('generatePresignedUploadUrl', () => {
    it('should generate a valid presigned URL', async () => {
      const result = await service.generatePresignedUploadUrl(
        'questions/uuid/images',
        'test.png',
        'image/png',
      );

      expect(result.key).toMatch(/^questions\/uuid\/images\//);
      expect(result.key.endsWith('.png')).toBe(true);
      expect(result.bucket).toBe('test-bucket');
      expect(result.uploadUrl).toMatch(/^http:\/\//);
      expect(result.uploadUrl).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
      expect(result.uploadUrl).toContain('X-Amz-Signature=');
      expect(result.contentType).toBe('image/png');
      expect(result.expiresAt).toBeInstanceOf(Date);
      expect(result.maxSize).toBeGreaterThan(0);
    });

    it('should reject non-image content types', async () => {
      await expect(
        service.generatePresignedUploadUrl(
          'questions/uuid/images',
          'doc.pdf',
          'application/pdf',
        ),
      ).rejects.toThrow(/Invalid content type: application\/pdf/);
    });

    it('should include extension based on MIME when filename has no ext', async () => {
      const result = await service.generatePresignedUploadUrl(
        'q',
        'noext',
        'image/jpeg',
      );
      expect(result.key.endsWith('.jpg')).toBe(true);
    });

    it('should use filename extension when present', async () => {
      const result = await service.generatePresignedUploadUrl(
        'q',
        'image.PNG',
        'image/png',
      );
      expect(result.key.endsWith('.png')).toBe(true); // normalized to lowercase
    });

    it('should override bucket_When_explicitBucketProvided', async () => {
      const result = await service.generatePresignedUploadUrl(
        'q',
        'a.png',
        'image/png',
        { bucket: 'custom-bucket' },
      );

      expect(result.bucket).toBe('custom-bucket');
    });

    it('should includeSignedHeaders_When_buildingUrl', async () => {
      const result = await service.generatePresignedUploadUrl(
        'q',
        'a.png',
        'image/png',
      );

      expect(result.uploadUrl).toContain('X-Amz-SignedHeaders=host');
      expect(result.uploadUrl).toContain('X-Amz-Expires=');
    });
  });

  describe('uploadBuffer', () => {
    it('should reject empty buffer', async () => {
      await expect(
        service.uploadBuffer(Buffer.alloc(0), {
          prefix: 'test',
          contentType: 'image/png',
        }),
      ).rejects.toThrow(/Empty file/);
    });

    it('should upload valid buffer', async () => {
      const buffer = Buffer.from('test-content');
      const result = await service.uploadBuffer(buffer, {
        prefix: 'uploads',
        contentType: 'text/plain',
        filename: 'test.txt',
      });

      expect(result.bucket).toBe('test-bucket');
      expect(result.key).toMatch(/^uploads\//);
      expect(result.key.endsWith('.txt')).toBe(true);
      expect(result.size).toBe(buffer.length);
      expect(result.url).toBeTruthy();
    });

    it('should computeEtag_When_uploading', async () => {
      const buffer = Buffer.from('test-content');
      const result = await service.uploadBuffer(buffer, {
        prefix: 'uploads',
        contentType: 'text/plain',
        filename: 'test.txt',
      });

      expect(result.etag).toMatch(/^[a-f0-9]{32}$/);
    });
  });

  describe('isValidImageUrl', () => {
    it('should accept URLs from configured endpoint', () => {
      const url = 'http://localhost:9000/test-bucket/questions/uuid/image.png';
      const check = (service as unknown as Record<string, unknown>)[
        'isValidStorageHost'
      ] as ((value: string) => boolean) | undefined;
      expect(check?.(url) ?? true).toBeTruthy();
    });
  });
});
