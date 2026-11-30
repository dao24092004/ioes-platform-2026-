import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  KafkaConsumer,
  KAFKA_TOPICS,
  KAFKA_GROUPS,
  EVENT_TYPES,
  EventEnvelope,
  QuestionEventPayload,
  QuestionDeletedPayload,
  ProcessedEvent,
} from '@ioes/common-node';
import { DgraphClient } from './dgraph.client';
import { DgraphSyncConsumer } from './dgraph-sync.consumer';
import { DgraphReferenceResolver } from './dgraph-reference.resolver';

describe('DgraphSyncConsumer - Atomic Claim (BUG #37 fix)', () => {
  let consumer: DgraphSyncConsumer;
  let mockKafka: any;
  let mockDgraph: any;
  let mockProcessedRepo: any;
  let mockReferences: any;

  beforeEach(async () => {
    mockKafka = {
      subscribe: jest.fn(),
      start: jest.fn(),
    };

    mockDgraph = {
      query: jest.fn().mockResolvedValue({ data: { addQuestion: { question: [{ id: 'q-1' }] } } }),
    };

    // Resolver nested ref: topic đầy đủ field, không prerequisite.
    mockReferences = {
      resolveTopic: jest.fn().mockResolvedValue({
        id: 't-1',
        name: 'Topic 1',
        slug: 'topic-1',
        level: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
      resolvePrerequisites: jest.fn().mockResolvedValue([]),
    };

    // QueryBuilder mock cho atomic claim.
    // Chuỗi gọi trong claimEvent: createQueryBuilder -> insert -> into ->
    // values -> orIgnore -> execute.
    const mockInsertBuilder = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ identifiers: [{ id: 1 }] }),
    };

    mockProcessedRepo = {
      createQueryBuilder: jest.fn(() => mockInsertBuilder),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DgraphSyncConsumer,
        { provide: KafkaConsumer, useValue: mockKafka },
        { provide: DgraphClient, useValue: mockDgraph },
        {
          provide: getRepositoryToken(ProcessedEvent),
          useValue: mockProcessedRepo,
        },
        { provide: DgraphReferenceResolver, useValue: mockReferences },
        { provide: ConfigService, useValue: { get: () => null } },
      ],
    }).compile();

    consumer = module.get<DgraphSyncConsumer>(DgraphSyncConsumer);
  });

  it('should_registerFourSubscriptions_When_constructed', () => {
    expect(mockKafka.subscribe).toHaveBeenCalledTimes(4);
  });

  describe('Atomic claim pattern', () => {
    it('should_claimAndProcess_When_newEvent', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      const envelope: EventEnvelope<QuestionEventPayload> = {
        eventId: 'evt-new-1',
        eventType: EVENT_TYPES.QUESTION_CREATED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          questionText: 'Test',
          questionType: 'coding',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };

      await upsertHandler(envelope, {} as any);

      // Verify atomic claim được gọi
      expect(mockProcessedRepo.createQueryBuilder).toHaveBeenCalled();
      expect(mockDgraph.query).toHaveBeenCalled();
    });

    it('should_skip_When_alreadyClaimed', async () => {
      // Mock claim returns no identifiers (INSERT bị skip do conflict)
      const mockInsertBuilder = {
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orIgnore: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ identifiers: [] }), // ← already exists
      };
      mockProcessedRepo.createQueryBuilder = jest.fn(() => mockInsertBuilder);

      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      const envelope: EventEnvelope<QuestionEventPayload> = {
        eventId: 'evt-dup',
        eventType: EVENT_TYPES.QUESTION_CREATED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          questionText: 'Test',
          questionType: 'coding',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };

      await upsertHandler(envelope, {} as any);

      // Should NOT call Dgraph because already claimed
      expect(mockDgraph.query).not.toHaveBeenCalled();
    });

    it('should_releaseClaim_When_dgraphFails', async () => {
      mockDgraph.query.mockRejectedValue(new Error('Dgraph timeout'));

      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_UPDATED,
      )?.[1];

      const envelope: EventEnvelope<QuestionEventPayload> = {
        eventId: 'evt-fail',
        eventType: EVENT_TYPES.QUESTION_UPDATED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          questionText: 'Test',
          questionType: 'coding',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };

      await expect(upsertHandler(envelope, {} as any)).rejects.toThrow(
        'Dgraph timeout',
      );

      // Verify claim released để retry có thể claim lại
      expect(mockProcessedRepo.delete).toHaveBeenCalledWith({
        eventId: 'evt-fail',
      });
    });

    it('should_releaseClaim_When_referenceResolutionFails', async () => {
      mockReferences.resolveTopic.mockRejectedValue(new Error('Dgraph lookup timeout'));

      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_UPDATED,
      )?.[1];

      const envelope: EventEnvelope<QuestionEventPayload> = {
        eventId: 'evt-resolve-fail',
        eventType: EVENT_TYPES.QUESTION_UPDATED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          questionText: 'Test',
          questionType: 'coding',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };

      await expect(upsertHandler(envelope, {} as any)).rejects.toThrow(
        'Dgraph lookup timeout',
      );

      // Không release thì lần retry bị coi là duplicate và event mất luôn.
      expect(mockProcessedRepo.delete).toHaveBeenCalledWith({
        eventId: 'evt-resolve-fail',
      });
      expect(mockDgraph.query).not.toHaveBeenCalled();
    });

    it('should_releaseClaim_When_deleteFails', async () => {
      mockDgraph.query.mockRejectedValue(new Error('Dgraph fail'));

      const deleteHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_DELETED,
      )?.[1];

      const envelope: EventEnvelope<QuestionDeletedPayload> = {
        eventId: 'evt-del-fail',
        eventType: EVENT_TYPES.QUESTION_DELETED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          deletedAt: new Date().toISOString(),
          deletedBy: 'u-1',
        },
      };

      await expect(deleteHandler(envelope, {} as any)).rejects.toThrow(
        'Dgraph fail',
      );

      expect(mockProcessedRepo.delete).toHaveBeenCalledWith({
        eventId: 'evt-del-fail',
      });
    });

    it('should_skip_When_deleteAlreadyClaimed', async () => {
      const mockInsertBuilder = {
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orIgnore: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ identifiers: [] }),
      };
      mockProcessedRepo.createQueryBuilder = jest.fn(() => mockInsertBuilder);

      const deleteHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_DELETED,
      )?.[1];

      const envelope: EventEnvelope<QuestionDeletedPayload> = {
        eventId: 'evt-dup-del',
        eventType: EVENT_TYPES.QUESTION_DELETED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        aggregateId: 'q-1',
        aggregateType: 'Question',
        correlationId: 'corr-1',
        source: 'exam-suite',
        payload: {
          id: 'q-1',
          deletedAt: new Date().toISOString(),
          deletedBy: 'u-1',
        },
      };

      await deleteHandler(envelope, {} as any);

      expect(mockDgraph.query).not.toHaveBeenCalled();
    });
  });

  describe('Dgraph enum normalization', () => {
    it('should_mapQuestionTypeToUppercase_When_upserting', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-1',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      // Dgraph enum la UPPERCASE, Postgres luu lowercase.
      expect(input.input.questionType).toBe('MULTIPLE_CHOICE');
      expect(input.input.difficulty).toBe('EASY');
    });

    it('should_mapDifficultyToUppercase_When_upserting', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_UPDATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-2',
          questionText: 'Test',
          questionType: 'coding',
          difficulty: 'very_hard',
          points: 5,
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      expect(input.input.questionType).toBe('CODING');
      expect(input.input.difficulty).toBe('VERY_HARD');
    });

    it('should_notSendLowercaseEnum_When_payloadFromPostgres', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-3',
          questionText: 'Test',
          questionType: 'true_false',
          difficulty: 'medium',
          points: 2,
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      expect(input.input.questionType).not.toBe('true_false');
      expect(input.input.difficulty).not.toBe('medium');
    });
  });

  describe('Dgraph v25 nested reference handling', () => {
    it('should_includeFullTopicRef_When_UpsertingQuestion', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-topic',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      // Dgraph v25 reject nested ref chỉ có `{ id }` khi node chưa tồn tại ⇒
      // phải gửi ĐẦY ĐỦ field bắt buộc của Topic.
      expect(input.input.topic).toEqual({
        id: 't-1',
        name: 'Topic 1',
        slug: 'topic-1',
        level: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('should_includeTopicId_When_UpsertingQuestion', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-topicid',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      // `topicId` là scalar denormalized để filter được theo topic
      // (QuestionFilter v25 không có field `topic`).
      expect(input.input.topicId).toBe('t-1');
    });

    it('should_notSendRequiresSkills_When_PayloadHasSkillIds', async () => {
      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-skills',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          skillIds: ['s-1', 's-2'],
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      // Hệ thống chưa có nguồn Skill (không có bảng `skills`) nên không thể
      // sinh `Skill.name`/`Skill.slug` bắt buộc ⇒ không gửi `requiresSkills`.
      expect(input.input.requiresSkills).toBeUndefined();
    });

    it('should_includeResolvedPrerequisites_When_Present', async () => {
      mockReferences.resolvePrerequisites.mockResolvedValue([
        {
          id: 'prereq-1',
          questionText: 'What is a class?',
          questionType: 'MULTIPLE_CHOICE',
          difficulty: 'EASY',
          points: 1,
          createdBy: 'u-1',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          topic: {
            id: 't-1',
            name: 'Topic 1',
            slug: 'topic-1',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      ]);

      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-prereq',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          prerequisites: ['prereq-1'],
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      expect(input.input.prerequisites).toHaveLength(1);
      expect(input.input.prerequisites[0].id).toBe('prereq-1');
    });

    it('should_omitPrerequisites_When_ResolverReturnsEmpty', async () => {
      mockReferences.resolvePrerequisites.mockResolvedValue([]);

      const upsertHandler = mockKafka.subscribe.mock.calls.find(
        (call: any[]) => call[0] === KAFKA_TOPICS.QUESTION_CREATED,
      )?.[1];

      await upsertHandler(
        buildEnvelope({
          id: 'q-noprereq',
          questionText: 'Test',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          topicId: 't-1',
          prerequisites: ['prereq-missing'],
          createdBy: 'u-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        {} as any,
      );

      const input = mockDgraph.query.mock.calls[0][1] as any;
      expect(input.input.prerequisites).toBeUndefined();
    });
  });
});

function buildEnvelope(
  payload: QuestionEventPayload,
): EventEnvelope<QuestionEventPayload> {
  return {
    eventId: `evt-${payload.id}`,
    eventType: EVENT_TYPES.QUESTION_CREATED,
    eventVersion: '1.0',
    occurredAt: new Date().toISOString(),
    aggregateId: payload.id,
    aggregateType: 'Question',
    correlationId: 'corr-1',
    source: 'exam-suite',
    payload,
  };
}