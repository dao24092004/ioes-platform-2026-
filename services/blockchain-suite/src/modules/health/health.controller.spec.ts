import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';

describe('HealthController (blockchain-suite)', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('should_returnOkStatus_When_serviceIsRunning', () => {
    const result = controller.check();

    expect(result.success).toBe(true);
    expect(result.data?.status).toBe('ok');
  });
});
