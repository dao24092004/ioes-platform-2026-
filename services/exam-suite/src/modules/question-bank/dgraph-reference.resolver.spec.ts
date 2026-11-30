import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Question } from './entities/question.entity';
import { ContentServiceClient } from './content-service.client';
import { DgraphClient } from './dgraph.client';
import { DgraphReferenceResolver } from './dgraph-reference.resolver';

/**
 * Nested reference resolver cho Dgraph v25.
 *
 * Bối cảnh: Dgraph v25 `upsert: true` với nested ref chỉ `{ id }` sẽ reject
 * nếu node đích chưa tồn tại ⇒ cần gửi nested ref ĐẦY ĐỦ field bắt buộc.
 * Xem `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`.
 */
describe('DgraphReferenceResolver', () => {
  let resolver: DgraphReferenceResolver;
  let questionRepo: jest.Mocked<Repository<Question>>;
  let contentServiceClient: jest.Mocked<ContentServiceClient>;
  let mockDgraph: jest.Mocked<DgraphClient>;

  const now = new Date('2026-01-01T00:00:00.000Z');

  beforeEach(async () => {
    questionRepo = {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<Repository<Question>>;

    contentServiceClient = {
      getTopic: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<ContentServiceClient>;

    mockDgraph = {
      query: jest.fn().mockResolvedValue({}),
    } as unknown as jest.Mocked<DgraphClient>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DgraphReferenceResolver,
        { provide: getRepositoryToken(Question), useValue: questionRepo },
        { provide: ContentServiceClient, useValue: contentServiceClient },
        { provide: DgraphClient, useValue: mockDgraph },
      ],
    }).compile();

    resolver = module.get(DgraphReferenceResolver);
  });

  describe('resolveTopic()', () => {
    it('should_ReturnFullTopicRef_When_ContentServiceResolvesTopic', async () => {
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue({
        id: 'topic-1',
        name: 'OOP',
        slug: 'oop',
        description: 'Object Oriented Programming',
        level: 0,
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      });

      const ref = await resolver.resolveTopic('topic-1');

      expect(ref).toEqual({
        id: 'topic-1',
        name: 'OOP',
        slug: 'oop',
        description: 'Object Oriented Programming',
        level: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      });
    });

    it('should_ReturnPlaceholderRef_When_ContentServiceUnavailable', async () => {
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue(null);

      const ref = await resolver.resolveTopic('topic-missing');

      // Placeholder vẫn đủ field bắt buộc để Dgraph tạo được node Topic.
      expect(ref.id).toBe('topic-missing');
      expect(ref.name).toBe('topic-missing');
      expect(ref.slug).toBe('topic-missing');
      expect(ref.createdAt).toEqual(expect.any(String));
      expect(ref.updatedAt).toEqual(expect.any(String));
    });

    it('should_ReturnPlaceholderRef_When_ContentServiceThrows', async () => {
      (contentServiceClient.getTopic as jest.Mock).mockRejectedValue(
        new Error('Network error'),
      );

      const ref = await resolver.resolveTopic('topic-boom');

      expect(ref.id).toBe('topic-boom');
      expect(ref.name).toBe('topic-boom');
    });

    it('should_ReturnTopicRef_When_ContentServiceUnavailable_ButTopicInDgraph', async () => {
      // content-service trả 403 (endpoint topics yêu cầu JWT) nhưng topic
      // đã được TopicSyncConsumer sync vào Dgraph trước đó.
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue(null);
      (mockDgraph.query as jest.Mock).mockResolvedValue({
        getTopic: {
          id: 'topic-cached',
          name: 'Cached Topic',
          slug: 'cached-topic',
          description: 'From Dgraph',
          level: 2,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      });

      const ref = await resolver.resolveTopic('topic-cached');

      expect(ref).toEqual({
        id: 'topic-cached',
        name: 'Cached Topic',
        slug: 'cached-topic',
        description: 'From Dgraph',
        level: 2,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      });
    });

    it('should_PreserveTopicTimestamps_When_ResolvedFromDgraphCache', async () => {
      // `upsert: true` ghi đè field của node Topic đã có. Nếu resolver gán
      // `now` mỗi lần sync câu hỏi, `createdAt` của topic sẽ bị trôi theo
      // thời gian sync ⇒ phải giữ timestamp gốc của node trong Dgraph.
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue(null);
      (mockDgraph.query as jest.Mock).mockResolvedValue({
        getTopic: {
          id: 'topic-cached',
          name: 'Cached Topic',
          slug: 'cached-topic',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      });

      const ref = await resolver.resolveTopic('topic-cached');

      expect(ref.createdAt).toBe('2026-01-01T00:00:00.000Z');
      expect(ref.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    });

    it('should_ReturnPlaceholderRef_When_NeitherContentServiceNorDgraphHasTopic', async () => {
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue(null);
      (mockDgraph.query as jest.Mock).mockResolvedValue({});

      const ref = await resolver.resolveTopic('topic-unknown');

      expect(ref.id).toBe('topic-unknown');
      expect(ref.name).toBe('topic-unknown');
    });

    it('should_Throw_When_ContentServiceAndDgraphLookupBothFail', async () => {
      // Không biết node có tồn tại hay không ⇒ placeholder có thể ghi đè
      // tên/slug/createdAt của topic thật ⇒ phải throw để consumer retry.
      (contentServiceClient.getTopic as jest.Mock).mockRejectedValue(
        new Error('403'),
      );
      (mockDgraph.query as jest.Mock).mockRejectedValue(new Error('timeout'));

      await expect(resolver.resolveTopic('topic-oop')).rejects.toThrow('timeout');
    });
  });

  describe('resolvePrerequisites()', () => {
    const topicRef = {
      id: 'topic-1',
      name: 'OOP',
      slug: 'oop',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    it('should_ReturnEmptyList_When_NoPrerequisites', async () => {
      const refs = await resolver.resolvePrerequisites(undefined, topicRef);
      expect(refs).toEqual([]);
      expect(questionRepo.find).not.toHaveBeenCalled();
    });

    it('should_BuildFullQuestionRef_When_PrerequisiteFound', async () => {
      (questionRepo.find as jest.Mock).mockResolvedValue([
        {
          id: 'prereq-1',
          questionText: 'What is a class?',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          createdBy: 'user-1',
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const refs = await resolver.resolvePrerequisites(['prereq-1'], topicRef);

      expect(refs).toHaveLength(1);
      expect(refs[0]).toEqual({
        id: 'prereq-1',
        questionText: 'What is a class?',
        questionType: 'MULTIPLE_CHOICE',
        difficulty: 'EASY',
        points: 1,
        createdBy: 'user-1',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        topic: topicRef,
      });
    });

    it('should_SkipPrerequisite_When_NotFoundInPostgres', async () => {
      (questionRepo.find as jest.Mock).mockResolvedValue([]);

      const refs = await resolver.resolvePrerequisites(
        ['prereq-missing'],
        topicRef,
      );

      // Prerequisite không tồn tại ⇒ bỏ edge thay vì làm hỏng cả mutation.
      expect(refs).toEqual([]);
    });

    it('should_SkipOnlyMissingPrerequisites_When_SomeFound', async () => {
      (questionRepo.find as jest.Mock).mockResolvedValue([
        {
          id: 'prereq-ok',
          questionText: 'Existing',
          questionType: 'true_false',
          difficulty: 'medium',
          points: 2,
          createdBy: 'user-1',
          createdAt: now,
          updatedAt: now,
        },
      ]);

      const refs = await resolver.resolvePrerequisites(
        ['prereq-ok', 'prereq-missing'],
        topicRef,
      );

      expect(refs).toHaveLength(1);
      expect(refs[0].id).toBe('prereq-ok');
    });

    it('should_UsePrerequisiteOwnTopic_When_ItBelongsToAnotherTopic', async () => {
      (questionRepo.find as jest.Mock).mockResolvedValue([
        {
          id: 'prereq-a',
          questionText: 'In topic A',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          createdBy: 'user-1',
          topicId: 'topic-a',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'prereq-same',
          questionText: 'Same topic',
          questionType: 'multiple_choice',
          difficulty: 'easy',
          points: 1,
          createdBy: 'user-1',
          topicId: 'topic-1',
          createdAt: now,
          updatedAt: now,
        },
      ]);
      (contentServiceClient.getTopic as jest.Mock).mockResolvedValue({
        id: 'topic-a',
        name: 'Topic A',
        slug: 'topic-a',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      });

      const refs = await resolver.resolvePrerequisites(
        ['prereq-a', 'prereq-same'],
        topicRef,
      );

      expect(refs[0].topic.id).toBe('topic-a');
      expect(refs[0].topic.name).toBe('Topic A');
      // Cùng topic với câu hỏi đang sync ⇒ tái dùng, không gọi content-service.
      expect(refs[1].topic).toBe(topicRef);
      expect(contentServiceClient.getTopic).toHaveBeenCalledTimes(1);
      expect(contentServiceClient.getTopic).toHaveBeenCalledWith('topic-a');
    });
  });
});
