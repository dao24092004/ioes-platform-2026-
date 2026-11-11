import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { KafkaProducer, OutboxEvent } from '@ioes/common-node';
import { OutboxWorker } from './outbox.worker';

describe('OutboxWorker', () => {
  let worker: OutboxWorker;
  let mockOutboxRepo: any;
  let mockDataSource: any;
  let mockProducer: any;
  let managerUpdate: jest.Mock;

  const sampleEvent: Partial<OutboxEvent> = {
    id: 'outbox-1',
    eventId: 'evt-1',
    eventType: 'QuestionCreated',
    eventVersion: '1.0',
    topic: 'question-bank.question.created',
    aggregateId: 'q-1',
    aggregateType: 'Question',
    source: 'exam-suite',
    correlationId: 'corr-1',
    payload: { id: 'q-1' },
    status: 'PENDING',
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  /**
   * Mock chuỗi query builder của fetchAndLockPending:
   * createQueryBuilder -> setLock -> setOnLocked -> where -> orderBy -> limit
   * -> getMany
   *
   * managerUpdate phải là SHARED mock giữa các transaction — mỗi poll cycle
   * mở 2 transaction (lock + publish status) và ta cần assert trên cả hai.
   */
  function buildManager(events: any[]) {
    return {
      createQueryBuilder: () => ({
        setLock: () => ({
          setOnLocked: () => ({
            where: () => ({
              orderBy: () => ({
                limit: () => ({
                  getMany: jest.fn().mockResolvedValue(events),
                }),
              }),
            }),
          }),
        }),
      }),
      update: managerUpdate,
    };
  }

  beforeEach(async () => {
    managerUpdate = jest.fn().mockResolvedValue({ affected: 1 });

    mockOutboxRepo = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockDataSource = {
      transaction: jest.fn(async (cb) => cb(buildManager([sampleEvent]))),
    };

    mockProducer = {
      sendEvent: jest.fn().mockResolvedValue([{ topicName: 'test', partition: 0 }]),
      send: jest.fn().mockResolvedValue([{ topicName: 'dlq', partition: 0 }]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxWorker,
        { provide: DataSource, useValue: mockDataSource },
        { provide: KafkaProducer, useValue: mockProducer },
        { provide: getRepositoryToken(OutboxEvent), useValue: mockOutboxRepo },
      ],
    }).compile();

    worker = module.get<OutboxWorker>(OutboxWorker);
    // onModuleInit tự start worker + schedule poll; test cần worker ở trạng
    // thái "đang chạy" nhưng không muốn timer tự bắn.
    (worker as any).stop();
    (worker as any).running = true;
  });

  afterEach(() => {
    // pollOnce() luôn scheduleNextPoll() ở finally → phải dừng worker sau mỗi
    // test để timer không giữ process sống (jest không tự exit).
    (worker as any).stop();
    (worker as any).running = false;
  });

  it('should_publishEvent_When_sendSucceeds', async () => {
    const processed = await worker.pollOnce();

    expect(mockProducer.sendEvent).toHaveBeenCalledWith(
      sampleEvent.topic,
      expect.objectContaining({
        eventId: sampleEvent.eventId,
        eventType: sampleEvent.eventType,
      }),
      expect.any(Object),
    );
    expect(processed).toBeGreaterThan(0);
  });

  it('should_markPublished_When_publishSucceeds', async () => {
    await worker.pollOnce();

    expect(managerUpdate).toHaveBeenCalledWith(
      OutboxEvent,
      sampleEvent.id,
      expect.objectContaining({ status: 'PUBLISHED' }),
    );
  });

  it('should_incrementAttempts_When_publishSucceeds', async () => {
    await worker.pollOnce();

    expect(managerUpdate).toHaveBeenCalledWith(
      OutboxEvent,
      sampleEvent.id,
      expect.objectContaining({ attempts: 1 }),
    );
  });

  it('should_markProcessing_When_lockingPendingEvents', async () => {
    await worker.pollOnce();

    // Lock dùng manager.update(OutboxEvent, { id: In([...]) }, { status: 'PROCESSING' })
    const lockingCall = managerUpdate.mock.calls.find(
      (call: any[]) => call[2]?.status === 'PROCESSING',
    );
    expect(lockingCall).toBeDefined();
    expect(lockingCall?.[0]).toBe(OutboxEvent);
  });

  it('should_updateViaEntityManager_When_lockingPendingEvents', async () => {
    await worker.pollOnce();

    // manager.update() được gọi với (Entity, criteria, partial) — không phải
    // (id, partial) như một số test cũ giả định.
    const lockingCall = managerUpdate.mock.calls.find(
      (call: any[]) => call[2]?.status === 'PROCESSING',
    );
    expect(lockingCall).toBeDefined();
    expect(lockingCall?.[0]).toBe(OutboxEvent);
  });

  it('should_returnZero_When_noPendingEvents', async () => {
    mockDataSource.transaction = jest.fn(async (cb) => cb(buildManager([])));

    const processed = await worker.pollOnce();

    expect(processed).toBe(0);
    expect(mockProducer.sendEvent).not.toHaveBeenCalled();
  });

  it('should_markFailed_When_maxAttemptsReached', async () => {
    mockProducer.sendEvent.mockRejectedValue(new Error('Kafka down'));
    const failingEvent = { ...sampleEvent, attempts: 4 }; // next attempt = 5 = max
    mockDataSource.transaction = jest.fn(async (cb) =>
      cb(buildManager([failingEvent])),
    );

    await worker.pollOnce();

    expect(managerUpdate).toHaveBeenCalledWith(
      OutboxEvent,
      failingEvent.id,
      expect.objectContaining({
        status: 'FAILED',
        attempts: 5,
      }),
    );
  });

  it('should_keepPending_When_attemptsBelowMax', async () => {
    mockProducer.sendEvent.mockRejectedValue(new Error('Kafka down'));
    const failingEvent = { ...sampleEvent, attempts: 0 };
    mockDataSource.transaction = jest.fn(async (cb) =>
      cb(buildManager([failingEvent])),
    );

    await worker.pollOnce();

    expect(managerUpdate).toHaveBeenCalledWith(
      OutboxEvent,
      failingEvent.id,
      expect.objectContaining({
        status: 'PENDING',
        attempts: 1,
      }),
    );
  });

  it('should_recordLastError_When_publishFails', async () => {
    mockProducer.sendEvent.mockRejectedValue(new Error('Kafka down'));
    mockDataSource.transaction = jest.fn(async (cb) =>
      cb(buildManager([{ ...sampleEvent, attempts: 0 }])),
    );

    await worker.pollOnce();

    expect(managerUpdate).toHaveBeenCalledWith(
      OutboxEvent,
      sampleEvent.id,
      expect.objectContaining({ lastError: 'Kafka down' }),
    );
  });

  it('should_sendToDlq_When_publishFailsFinal', async () => {
    mockProducer.sendEvent.mockRejectedValue(new Error('Kafka down'));
    mockProducer.send.mockResolvedValue([{ topicName: 'dlq', partition: 0 }]);
    const failingEvent = { ...sampleEvent, attempts: 4 };
    mockDataSource.transaction = jest.fn(async (cb) =>
      cb(buildManager([failingEvent])),
    );

    await worker.pollOnce();

    expect(mockProducer.send).toHaveBeenCalledWith(
      expect.stringContaining('.dlq'),
      failingEvent.eventId,
      expect.objectContaining({
        failure: expect.objectContaining({
          error: 'Kafka down',
        }),
      }),
      expect.any(Object),
    );
  });

  it('should_computeExponentialBackoff_When_retrying', () => {
    const backoff1 = (worker as any).computeBackoff(1);
    const backoff3 = (worker as any).computeBackoff(3);

    const delay1 = backoff1.getTime() - Date.now();
    const delay3 = backoff3.getTime() - Date.now();

    // delay3 should be roughly 4x delay1 (2^(3-1) = 4)
    expect(delay3).toBeGreaterThan(delay1 * 3);
  });

  it('should_skipPoll_When_alreadyPolling', async () => {
    (worker as any).polling = true;

    const result = await worker.pollOnce();

    expect(result).toBe(0);
    expect(mockProducer.sendEvent).not.toHaveBeenCalled();
  });

  it('should_clearTimer_When_workerStopped', async () => {
    await worker.pollOnce();
    expect((worker as any).timer).not.toBeNull();

    (worker as any).stop();

    expect((worker as any).timer).toBeNull();
  });
});
