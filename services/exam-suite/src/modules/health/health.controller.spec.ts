import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { DgraphClient } from '../question-bank/dgraph.client';

describe('HealthController', () => {
  let controller: HealthController;
  let dgraph: jest.Mocked<DgraphClient>;

  beforeEach(async () => {
    const dgraphMock = {
      isHealthy: jest.fn().mockResolvedValue(true),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: DgraphClient, useValue: dgraphMock }],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    dgraph = module.get(DgraphClient) as jest.Mocked<DgraphClient>;
  });

  describe('live()', () => {
    it('should_returnAlive_When_processIsRunning', () => {
      const result = controller.live();

      expect(result.data?.status).toBe('alive');
    });

    it('should_notCheckDependencies_When_livenessProbe', () => {
      controller.live();

      expect(dgraph.isHealthy).not.toHaveBeenCalled();
    });
  });

  describe('check()', () => {
    it('should_returnOk_When_allDependenciesHealthy', async () => {
      const result = await controller.check();

      expect(result.data?.status).toBe('ok');
      expect(result.data?.service).toBe('exam-suite');
    });

    it('should_reportDgraphConnected_When_healthy', async () => {
      const result = await controller.check();

      expect(result.data?.dependencies.dgraph).toEqual({
        healthy: true,
        message: 'connected',
      });
    });

    it('should_reportDgraphDisconnected_When_unhealthy', async () => {
      dgraph.isHealthy.mockResolvedValue(false);

      const result = await controller.check();

      expect(result.data?.dependencies.dgraph.healthy).toBe(false);
      expect(result.data?.dependencies.dgraph.message).toBe('disconnected');
    });

    it('should_returnDegraded_When_dgraphUnhealthy', async () => {
      dgraph.isHealthy.mockResolvedValue(false);

      const result = await controller.check();

      expect(result.data?.status).toBe('degraded');
    });

    it('should_notThrow_When_dgraphCheckThrows', async () => {
      dgraph.isHealthy.mockRejectedValue(new Error('connection refused'));

      const result = await controller.check();

      expect(result.data?.dependencies.dgraph.healthy).toBe(false);
      expect(result.data?.dependencies.dgraph.message).toBe(
        'connection refused',
      );
    });

    it('should_includeUptimeAndTimestamp_When_returningHealth', async () => {
      const result = await controller.check();

      expect(typeof result.data?.uptime).toBe('number');
      expect(result.data?.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe('ready()', () => {
    it('should_respond200_When_allDependenciesHealthy', async () => {
      const res = mockResponse();

      await controller.ready(res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true }),
      );
    });

    it('should_respond503_When_dgraphUnhealthy', async () => {
      dgraph.isHealthy.mockResolvedValue(false);
      const res = mockResponse();

      await controller.ready(res);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false }),
      );
    });

    it('should_reportNotReadyStatus_When_dependencyFails', async () => {
      dgraph.isHealthy.mockResolvedValue(false);
      const res = mockResponse();

      await controller.ready(res);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'not-ready' }),
        }),
      );
    });
  });
});

function mockResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  } as any;
}
