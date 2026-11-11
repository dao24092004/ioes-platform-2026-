import { Test, TestingModule } from '@nestjs/testing';
import { SessionCacheService, REDIS_CLIENT } from './session-cache.service';

describe('SessionCacheService', () => {
  let service: SessionCacheService;
  let redis: {
    hset: jest.Mock;
    hgetall: jest.Mock;
    del: jest.Mock;
    get: jest.Mock;
    set: jest.Mock;
    expire: jest.Mock;
    eval: jest.Mock;
    quit: jest.Mock;
  };

  beforeEach(async () => {
    redis = {
      hset: jest.fn().mockResolvedValue(1),
      hgetall: jest.fn().mockResolvedValue({}),
      del: jest.fn().mockResolvedValue(3),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      expire: jest.fn().mockResolvedValue(1),
      eval: jest.fn().mockResolvedValue(1),
      quit: jest.fn().mockResolvedValue('OK'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionCacheService,
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();

    service = module.get<SessionCacheService>(SessionCacheService);
  });

  describe('setSession()', () => {
    it('should_storeSessionState_WithHashFields', async () => {
      await service.setSession(
        {
          attemptId: 'attempt-1',
          userId: 'user-1',
          examId: 'exam-1',
          status: 'IN_PROGRESS',
          deadlineEpochMs: 1700000000000,
          screenRecordEnabled: true,
          proctoringRequired: false,
        },
        3600,
      );

      expect(redis.hset).toHaveBeenCalledWith(
        'ioes:exam:session:attempt:attempt-1',
        expect.objectContaining({
          attemptId: 'attempt-1',
          userId: 'user-1',
          examId: 'exam-1',
          status: 'IN_PROGRESS',
          deadlineEpochMs: '1700000000000',
          screenRecordEnabled: '1',
          proctoringRequired: '0',
          wsSessionId: '',
        }),
      );
    });

    it('should_applyTtl_When_storingSession', async () => {
      await service.setSession(
        {
          attemptId: 'attempt-1',
          userId: 'user-1',
          examId: 'exam-1',
          status: 'IN_PROGRESS',
          deadlineEpochMs: 1,
          screenRecordEnabled: false,
          proctoringRequired: false,
        },
        1800,
      );

      expect(redis.expire).toHaveBeenCalledWith(
        'ioes:exam:session:attempt:attempt-1',
        1800,
      );
    });

    it('should_storeWsSessionId_When_provided', async () => {
      await service.setSession(
        {
          attemptId: 'attempt-1',
          userId: 'user-1',
          examId: 'exam-1',
          status: 'IN_PROGRESS',
          deadlineEpochMs: 1,
          screenRecordEnabled: false,
          proctoringRequired: false,
          wsSessionId: 'ws-42',
        },
        60,
      );

      expect(redis.hset).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ wsSessionId: 'ws-42' }),
      );
    });
  });

  describe('getSession()', () => {
    it('should_returnNull_When_noSessionStored', async () => {
      redis.hgetall.mockResolvedValue({});

      await expect(service.getSession('attempt-1')).resolves.toBeNull();
    });

    it('should_mapHashToSessionState_When_sessionExists', async () => {
      redis.hgetall.mockResolvedValue({
        attemptId: 'attempt-1',
        userId: 'user-1',
        examId: 'exam-1',
        status: 'SUBMITTED',
        deadlineEpochMs: '1700000000000',
        screenRecordEnabled: '1',
        proctoringRequired: '0',
        wsSessionId: 'ws-42',
      });

      const result = await service.getSession('attempt-1');

      expect(result).toEqual({
        attemptId: 'attempt-1',
        userId: 'user-1',
        examId: 'exam-1',
        status: 'SUBMITTED',
        deadlineEpochMs: 1700000000000,
        screenRecordEnabled: true,
        proctoringRequired: false,
        wsSessionId: 'ws-42',
      });
    });

    it('should_returnUndefinedWsSessionId_When_emptyInRedis', async () => {
      redis.hgetall.mockResolvedValue({
        attemptId: 'attempt-1',
        userId: 'user-1',
        examId: 'exam-1',
        status: 'IN_PROGRESS',
        deadlineEpochMs: '1',
        screenRecordEnabled: '0',
        proctoringRequired: '0',
        wsSessionId: '',
      });

      const result = await service.getSession('attempt-1');

      expect(result?.wsSessionId).toBeUndefined();
    });
  });

  describe('updateStatus()', () => {
    it('should_updateOnlyStatusField', async () => {
      await service.updateStatus('attempt-1', 'GRADED');

      expect(redis.hset).toHaveBeenCalledWith(
        'ioes:exam:session:attempt:attempt-1',
        { status: 'GRADED' },
      );
    });
  });

  describe('deleteSession()', () => {
    it('should_deleteSessionTimerAndWsKeys', async () => {
      await service.deleteSession('attempt-1');

      expect(redis.del).toHaveBeenCalledWith(
        'ioes:exam:session:attempt:attempt-1',
        'ioes:exam:timer:attempt:attempt-1',
        'ioes:exam:ws:attempt:attempt-1:student',
      );
    });
  });

  describe('deadline (timer)', () => {
    it('should_setDeadline_WithTtl', async () => {
      await service.setDeadline('attempt-1', 1700000000000, 3600);

      expect(redis.set).toHaveBeenCalledWith(
        'ioes:exam:timer:attempt:attempt-1',
        '1700000000000',
        'EX',
        3600,
      );
    });

    it('should_returnDeadline_When_keyExists', async () => {
      redis.get.mockResolvedValue('1700000000000');

      await expect(service.getDeadline('attempt-1')).resolves.toBe(
        1700000000000,
      );
    });

    it('should_returnNull_When_keyMissing', async () => {
      redis.get.mockResolvedValue(null);

      await expect(service.getDeadline('attempt-1')).resolves.toBeNull();
    });
  });

  describe('WS session tracking', () => {
    it('should_setStudentWsSession_WithTtl', async () => {
      await service.setStudentWsSession('attempt-1', 'ws-42', 600);

      expect(redis.set).toHaveBeenCalledWith(
        'ioes:exam:ws:attempt:attempt-1:student',
        'ws-42',
        'EX',
        600,
      );
    });

    it('should_returnWsSessionId_When_keyExists', async () => {
      redis.get.mockResolvedValue('ws-42');

      await expect(service.getStudentWsSession('attempt-1')).resolves.toBe(
        'ws-42',
      );
    });

    it('should_returnNull_When_wsKeyMissing', async () => {
      redis.get.mockResolvedValue(null);

      await expect(service.getStudentWsSession('attempt-1')).resolves.toBeNull();
    });
  });

  describe('distributed submit lock', () => {
    it('should_returnTrue_When_lockAcquired', async () => {
      redis.set.mockResolvedValue('OK');

      await expect(
        service.acquireSubmitLock('attempt-1', 'token-1', 30),
      ).resolves.toBe(true);
    });

    it('should_returnFalse_When_lockAlreadyHeld', async () => {
      redis.set.mockResolvedValue(null);

      await expect(
        service.acquireSubmitLock('attempt-1', 'token-1', 30),
      ).resolves.toBe(false);
    });

    it('should_useNxFlag_When_acquiringLock', async () => {
      redis.set.mockResolvedValue('OK');

      await service.acquireSubmitLock('attempt-1', 'token-1', 45);

      expect(redis.set).toHaveBeenCalledWith(
        'ioes:exam:lock:attempt:attempt-1:submit',
        'token-1',
        'EX',
        45,
        'NX',
      );
    });

    it('should_useDefaultTtl_When_notProvided', async () => {
      redis.set.mockResolvedValue('OK');

      await service.acquireSubmitLock('attempt-1', 'token-1');

      expect(redis.set).toHaveBeenCalledWith(
        expect.any(String),
        'token-1',
        'EX',
        30,
        'NX',
      );
    });

    it('should_releaseLockAtomically_When_tokenMatches', async () => {
      await service.releaseSubmitLock('attempt-1', 'token-1');

      expect(redis.eval).toHaveBeenCalledWith(
        expect.stringContaining('redis.call("get", KEYS[1])'),
        1,
        'ioes:exam:lock:attempt:attempt-1:submit',
        'token-1',
      );
    });
  });

  describe('onModuleDestroy()', () => {
    it('should_quitRedis_When_destroyed', async () => {
      await service.onModuleDestroy();

      expect(redis.quit).toHaveBeenCalled();
    });

    it('should_notThrow_When_quitFails', async () => {
      redis.quit.mockRejectedValue(new Error('connection lost'));

      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    });
  });
});
