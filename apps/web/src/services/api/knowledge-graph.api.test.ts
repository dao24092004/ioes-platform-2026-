import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  graphApi,
  flattenTopics,
  type RawPaginated,
  type RawQuestion,
  type RawTopic,
} from './knowledge-graph.api';

vi.mock('@/config/api.config', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  unwrap: vi.fn((promise) => promise.then((res: { data: { data: unknown } }) => res.data.data)),
  ApiEnvelope: {},
}));

const makeQuestion = (overrides: Partial<RawQuestion> = {}): RawQuestion => ({
  id: 'q-1',
  questionText: 'What is polymorphism?',
  questionType: 'MULTIPLE_CHOICE',
  difficulty: 'MEDIUM',
  points: 5,
  topicId: 'topic-1',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  ...overrides,
});

describe('knowledge-graph.api', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listTopics', () => {
    it('should build a readable path for nested topics', async () => {
      const raw: RawTopic[] = [
        {
          id: 't-1',
          name: 'Lập trình',
          slug: 'lap-trinh',
          subTopics: [
            {
              id: 't-2',
              name: 'OOP',
              slug: 'oop',
              subTopics: [{ id: 't-3', name: 'Tính đa hình', slug: 'da-hinh' }],
            },
          ],
        },
      ];
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: raw } } as never);

      const topics = await graphApi.listTopics();

      expect(topics[0].path).toBe('Lập trình');
      expect(topics[0].subTopics[0].path).toBe('Lập trình > OOP');
      expect(topics[0].subTopics[0].subTopics[0].path).toBe('Lập trình > OOP > Tính đa hình');
    });

    it('should default subTopics to an empty array when absent', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: [{ id: 't-1', name: 'Root', slug: 'root' }] },
      } as never);

      const topics = await graphApi.listTopics();

      expect(topics[0].subTopics).toEqual([]);
    });
  });

  describe('flattenTopics', () => {
    it('should flatten the tree into a depth-first list', () => {
      const flat = flattenTopics([
        {
          id: 't-1',
          name: 'A',
          slug: 'a',
          path: 'A',
          subTopics: [
            {
              id: 't-2',
              name: 'B',
              slug: 'b',
              path: 'A > B',
              subTopics: [
                { id: 't-3', name: 'C', slug: 'c', path: 'A > B > C', subTopics: [] },
              ],
            },
          ],
        },
      ]);

      expect(flat.map((t) => t.id)).toEqual(['t-1', 't-2', 't-3']);
    });
  });

  describe('searchQuestions', () => {
    it('should map PaginatedResponse items/meta into a flat result', async () => {
      const raw: RawPaginated<RawQuestion> = {
        items: [makeQuestion()],
        meta: { page: 1, limit: 20, total: 42, totalPages: 3 },
      };
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: raw } } as never);

      const result = await graphApi.searchQuestions({ q: 'polymorphism' });

      expect(result.questions).toHaveLength(1);
      expect(result.total).toBe(42);
      expect(result.totalPages).toBe(3);
      expect(result.hasMore).toBe(true);
    });

    it('should report hasMore false on the last page', async () => {
      const raw: RawPaginated<RawQuestion> = {
        items: [makeQuestion()],
        meta: { page: 3, limit: 20, total: 42, totalPages: 3 },
      };
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: raw } } as never);

      const result = await graphApi.searchQuestions({ page: 3 });

      expect(result.hasMore).toBe(false);
    });

    it('should send q and topicId as query params', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: { items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } } },
      } as never);

      await graphApi.searchQuestions({ q: 'graph', topicId: 't-9', limit: 20 });

      expect(apiClient.get).toHaveBeenCalledWith('/api/question-bank/questions/search', {
        params: { q: 'graph', topicId: 't-9', limit: 20 },
      });
    });
  });

  describe('getSimilarQuestions', () => {
    it('should return an empty array when the backend returns null', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: null } } as never);

      const result = await graphApi.getSimilarQuestions('q-1');

      expect(result).toEqual([]);
    });

    it('should call the similar endpoint with a limit', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [] } } as never);

      await graphApi.getSimilarQuestions('q-1', 6);

      expect(apiClient.get).toHaveBeenCalledWith('/api/question-bank/questions/q-1/similar', {
        params: { limit: 6 },
      });
    });
  });

  describe('getPracticePath', () => {
    it('should return null when the topic has no practice path', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({ data: { data: null } } as never);

      const result = await graphApi.getPracticePath('t-1');

      expect(result).toBeNull();
    });

    it('should default questions to an empty array when absent', async () => {
      const { apiClient } = await import('@/config/api.config');
      vi.mocked(apiClient.get).mockResolvedValue({
        data: { data: { topicId: 't-1', topicName: 'OOP' } },
      } as never);

      const result = await graphApi.getPracticePath('t-1');

      expect(result?.questions).toEqual([]);
    });
  });
});
