import { TopicSyncConsumer } from './topic-sync.consumer';
import { DgraphClient } from './dgraph.client';
import { KafkaConsumer } from '@ioes/common-node';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ProcessedEvent } from '@ioes/common-node';
import { Repository } from 'typeorm';
import { KAFKA_TOPICS } from '@ioes/common-node';

describe('TopicSyncConsumer', () => {
  let consumer: TopicSyncConsumer;
  let dgraph: jest.Mocked<DgraphClient>;
  let kafkaConsumer: jest.Mocked<KafkaConsumer>;
  let processedRepo: jest.Mocked<Repository<ProcessedEvent>>;

  const baseEnvelope = {
    eventId: '00000000-0000-0000-0000-000000000001',
    eventType: 'TopicCreated',
    eventVersion: '1.0',
    occurredAt: new Date().toISOString(),
    aggregateId: '00000000-0000-0000-0000-000000000002',
    aggregateType: 'Topic',
    correlationId: 'corr-1',
    causationId: 'corr-1',
    source: 'content-service',
  };

  beforeEach(async () => {
    const dgraphMock = {
      // Mặc định trả object rỗng để các call kiểm tra existence không văng lỗi
      // "cannot read property of undefined".
      query: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<DgraphClient>;

    const kafkaMock = {
      subscribe: jest.fn(),
      start: jest.fn(),
    } as unknown as jest.Mocked<KafkaConsumer>;

    const repoMock = {
      createQueryBuilder: jest.fn(() => ({
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orIgnore: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ identifiers: [{ eventId: 'x' }] }),
      })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    } as unknown as jest.Mocked<Repository<ProcessedEvent>>;

    const module = await Test.createTestingModule({
      providers: [
        TopicSyncConsumer,
        { provide: DgraphClient, useValue: dgraphMock },
        { provide: KafkaConsumer, useValue: kafkaMock },
        { provide: getRepositoryToken(ProcessedEvent), useValue: repoMock },
        {
          provide: ConfigService,
          useValue: { get: () => 'test-group' },
        },
      ],
    }).compile();

    consumer = module.get(TopicSyncConsumer);
    dgraph = module.get(DgraphClient) as jest.Mocked<DgraphClient>;
    kafkaConsumer = module.get(KafkaConsumer) as jest.Mocked<KafkaConsumer>;
    processedRepo = module.get(getRepositoryToken(ProcessedEvent));
  });

  /** Định tuyến mock theo tên operation thay vì thứ tự gọi. */
  const routeDgraph = (routes: {
    exists?: () => Promise<unknown>;
    getTopic?: () => Promise<unknown>;
  }) => {
    (dgraph.query as jest.Mock).mockImplementation((q: string) => {
      if (q.includes('TopicExists')) return routes.exists?.() ?? Promise.resolve({});
      if (q.includes('GetTopicById')) return routes.getTopic?.() ?? Promise.resolve({});
      return Promise.resolve({});
    });
  };
  const callOf = (name: string) =>
    (dgraph.query as jest.Mock).mock.calls.find((c) => c[0].includes(name));
  const upsertHandler = () => (kafkaConsumer.subscribe as jest.Mock).mock.calls[0][1];

  it('should be defined', () => {
    expect(consumer).toBeDefined();
  });

  it('should subscribe to 3 topic-related Kafka topics', () => {
    expect(kafkaConsumer.subscribe).toHaveBeenCalledTimes(3);
    expect(kafkaConsumer.subscribe).toHaveBeenCalledWith(
      KAFKA_TOPICS.TOPIC_CREATED,
      expect.any(Function),
      expect.any(Object),
    );
    expect(kafkaConsumer.subscribe).toHaveBeenCalledWith(
      KAFKA_TOPICS.TOPIC_UPDATED,
      expect.any(Function),
      expect.any(Object),
    );
    expect(kafkaConsumer.subscribe).toHaveBeenCalledWith(
      KAFKA_TOPICS.TOPIC_DELETED,
      expect.any(Function),
      expect.any(Object),
    );
  });

  it('should upsert topic on TopicCreated event', async () => {
    const envelope = {
      ...baseEnvelope,
      payload: {
        id: '00000000-0000-0000-0000-000000000002',
        name: 'Java',
        slug: 'java',
        description: 'Java programming',
        level: 0,
      },
    };

    await upsertHandler()(envelope);

    expect(processedRepo.createQueryBuilder).toHaveBeenCalled();
    expect(dgraph.query).toHaveBeenCalledWith(
      expect.stringContaining('UpsertTopic'),
      expect.objectContaining({
        input: expect.objectContaining({
          id: '00000000-0000-0000-0000-000000000002',
          name: 'Java',
          slug: 'java',
          level: 0,
        }),
      }),
    );
  });

  it('should skip duplicate event via idempotency', async () => {
    (processedRepo.createQueryBuilder as jest.Mock).mockReturnValueOnce({
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ identifiers: [] }),
    });

    const envelope = {
      ...baseEnvelope,
      payload: {
        id: '00000000-0000-0000-0000-000000000002',
        name: 'Java',
        slug: 'java',
        level: 0,
      },
    };

    await upsertHandler()(envelope);

    expect(dgraph.query).not.toHaveBeenCalled();
  });

  it('should delete topic on TopicDeleted event', async () => {
    const envelope = {
      ...baseEnvelope,
      eventType: 'TopicDeleted',
      payload: {
        id: '00000000-0000-0000-0000-000000000002',
        reason: 'MANUAL',
      },
    };

    const subscribeCalls = (kafkaConsumer.subscribe as jest.Mock).mock.calls;
    const deleteHandler = subscribeCalls[2][1];

    await deleteHandler(envelope);

    expect(dgraph.query).toHaveBeenCalledWith(
      expect.stringContaining('DeleteTopic'),
      expect.objectContaining({ id: '00000000-0000-0000-0000-000000000002' }),
    );
  });

  it('should release claim on dgraph error', async () => {
    (dgraph.query as jest.Mock).mockRejectedValueOnce(new Error('Dgraph error'));

    const envelope = {
      ...baseEnvelope,
      payload: {
        id: '00000000-0000-0000-0000-000000000002',
        name: 'Java',
        slug: 'java',
        level: 0,
      },
    };

    await expect(upsertHandler()(envelope)).rejects.toThrow('Dgraph error');
    expect(processedRepo.delete).toHaveBeenCalledWith({
      eventId: envelope.eventId,
    });
  });

  describe('parentTopic resolution (Dgraph v25 nested-ref semantics)', () => {
    /**
     * Dgraph v25: nested `parentTopic: { id }` chỉ hợp lệ khi node CHA đã tồn
     * tại. Nếu chưa, Dgraph cố tạo implicit node ⇒ đòi `name`/`slug`/
     * `createdAt`/`updatedAt` ⇒ mutation reject ⇒ topic không sync được.
     */

    it('should_includeParentTopic_When_parentAlreadyInDgraph', async () => {
      routeDgraph({ exists: () => Promise.resolve({ queryTopic: [{ id: 'parent-1' }] }) });

      await upsertHandler()({
        ...baseEnvelope,
        payload: {
          id: 'child-1',
          name: 'Inheritance',
          slug: 'inheritance',
          parentTopicId: 'parent-1',
          level: 1,
        },
      });

      const upsertCall = callOf('UpsertTopic');
      expect(upsertCall[1].input.parentTopic).toEqual({ id: 'parent-1' });
      expect(upsertCall[1].input.parentTopicId).toBe('parent-1');
    });

    it('should_omitParentTopicButKeepParentTopicId_When_parentNotInDgraph', async () => {
      routeDgraph({ exists: () => Promise.resolve({ queryTopic: [] }) });

      await upsertHandler()({
        ...baseEnvelope,
        payload: {
          id: 'child-2',
          name: 'Polymorphism',
          slug: 'polymorphism',
          parentTopicId: 'parent-missing',
          level: 1,
        },
      });

      const upsertCall = callOf('UpsertTopic');
      expect(upsertCall[1].input.parentTopic).toBeUndefined();
      // Giữ id cha để khi cha sync xong thì gắn lại edge.
      expect(upsertCall[1].input.parentTopicId).toBe('parent-missing');
    });

    it('should_linkWaitingChildren_When_parentIsUpserted', async () => {
      routeDgraph({});

      await upsertHandler()({
        ...baseEnvelope,
        payload: { id: 'parent-missing', name: 'OOP', slug: 'oop', level: 0 },
      });

      const calls = (dgraph.query as jest.Mock).mock.calls.map((c) => c[0] as string);
      const upsertIdx = calls.findIndex((q) => q.includes('UpsertTopic'));
      const linkIdx = calls.findIndex((q) => q.includes('LinkChildTopics'));
      expect(upsertIdx).toBeGreaterThanOrEqual(0);
      expect(linkIdx).toBeGreaterThan(upsertIdx);
      expect(callOf('LinkChildTopics')[1]).toEqual({ id: 'parent-missing' });
    });

    it('should_failAndReleaseClaim_When_dgraphExistenceCheckFails', async () => {
      // Nuốt lỗi rồi bỏ parentTopic sẽ đánh dấu event xong ⇒ mất liên kết
      // cha–con vĩnh viễn. Phải throw để retry.
      routeDgraph({ exists: () => Promise.reject(new Error('Dgraph unavailable')) });

      const envelope = {
        ...baseEnvelope,
        payload: {
          id: 'child-3',
          name: 'Encapsulation',
          slug: 'encapsulation',
          parentTopicId: 'parent-1',
          level: 1,
        },
      };

      await expect(upsertHandler()(envelope)).rejects.toThrow('Dgraph unavailable');
      expect(callOf('UpsertTopic')).toBeUndefined();
      expect(processedRepo.delete).toHaveBeenCalledWith({ eventId: envelope.eventId });
    });
  });

  describe('timestamps', () => {
    const upsertInput = () => callOf('UpsertTopic')[1].input;

    it('should_keepExistingCreatedAt_When_TopicUpdated', async () => {
      routeDgraph({
        getTopic: () =>
          Promise.resolve({ getTopic: { createdAt: '2026-01-05T00:00:00.000Z' } }),
      });

      await upsertHandler()({
        ...baseEnvelope,
        eventType: 'TopicUpdated',
        occurredAt: '2026-11-20T00:00:00.000Z',
        payload: { id: 't-1', name: 'Renamed', slug: 'renamed', level: 0 },
      });

      expect(upsertInput().createdAt).toBe('2026-01-05T00:00:00.000Z');
      expect(upsertInput().updatedAt).toBe('2026-11-20T00:00:00.000Z');
    });

    it('should_useEventTime_When_TopicIsNew', async () => {
      routeDgraph({});

      await upsertHandler()({
        ...baseEnvelope,
        occurredAt: '2026-11-20T00:00:00.000Z',
        payload: { id: 't-new', name: 'New', slug: 'new', level: 0 },
      });

      expect(upsertInput().createdAt).toBe('2026-11-20T00:00:00.000Z');
      expect(upsertInput().updatedAt).toBe('2026-11-20T00:00:00.000Z');
    });
  });
});
