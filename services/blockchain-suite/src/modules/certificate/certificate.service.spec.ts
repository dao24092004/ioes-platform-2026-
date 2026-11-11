import { Test, TestingModule } from '@nestjs/testing';
import { CertificateService } from './certificate.service';

describe('CertificateService', () => {
  let service: CertificateService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CertificateService],
    }).compile();

    service = module.get<CertificateService>(CertificateService);
  });

  describe('issue()', () => {
    it('should_returnIssuedStatus_When_certificateRequested', async () => {
      const result = await service.issue('user-1', 'course-1');

      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        userId: 'user-1',
        courseId: 'course-1',
        status: 'issued',
      });
    });

    it('should_preserveUserAndCourseIds_When_issued', async () => {
      const result = await service.issue('user-42', 'course-99');

      expect(result.data?.userId).toBe('user-42');
      expect(result.data?.courseId).toBe('course-99');
    });
  });

  describe('verify()', () => {
    it('should_returnVerifiedStatus_When_tokenVerified', async () => {
      const result = await service.verify('token-abc');

      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        tokenId: 'token-abc',
        status: 'verified',
      });
    });

    it('should_echoTokenId_When_verified', async () => {
      const result = await service.verify('0xdeadbeef');

      expect(result.data?.tokenId).toBe('0xdeadbeef');
    });
  });
});
