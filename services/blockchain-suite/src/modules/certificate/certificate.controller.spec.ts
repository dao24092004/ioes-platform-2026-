import { Test, TestingModule } from '@nestjs/testing';
import { CertificateController } from './certificate.controller';
import { CertificateService } from './certificate.service';

describe('CertificateController', () => {
  let controller: CertificateController;
  let certificateService: jest.Mocked<CertificateService>;

  beforeEach(async () => {
    const serviceMock = {
      issue: jest.fn().mockResolvedValue({ success: true, data: {} }),
      verify: jest.fn().mockResolvedValue({ success: true, data: {} }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CertificateController],
      providers: [{ provide: CertificateService, useValue: serviceMock }],
    }).compile();

    controller = module.get<CertificateController>(CertificateController);
    certificateService = module.get(
      CertificateService,
    ) as jest.Mocked<CertificateService>;
  });

  it('should_passUserIdAndCourseId_When_issuingCertificate', async () => {
    await controller.issue({ userId: 'user-1', courseId: 'course-1' });

    expect(certificateService.issue).toHaveBeenCalledWith('user-1', 'course-1');
  });

  it('should_passTokenId_When_verifyingCertificate', async () => {
    await controller.verify('token-abc');

    expect(certificateService.verify).toHaveBeenCalledWith('token-abc');
  });
});
