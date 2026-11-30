import { apiClient, unwrap, type ApiEnvelope } from '@/config/api.config';

/**
 * Knowledge Graph Explorer — API client cho read-side Dgraph.
 *
 * ⚠️ Contract thật của backend (`services/exam-suite/src/modules/question-bank/`):
 * - Identifier là **`id`** (Dgraph node id, cũng chính là UUID của Postgres vì
 *   `dgraph-sync.consumer.ts` upsert với `id: p.id`). KHÔNG phải `uid`.
 * - Search trả về `PaginatedResponse<QuestionDto>` → `{ items, meta }`,
 *   KHÔNG phải `{ questions, total, hasMore }`.
 * - `questionType` / `difficulty` trả về **UPPERCASE** (enum Dgraph).
 * - `PracticePathDto.questions[]` là `{ id, questionText, difficulty, order }` —
 *   phẳng, không có `prerequisites`/`nextQuestions` lồng nhau.
 *
 * Mọi mapping nằm ở đây để phần UI chỉ làm việc với 1 shape duy nhất.
 */

/** Enum Dgraph trả về UPPERCASE. */
export type DgraphQuestionType =
  | 'MULTIPLE_CHOICE'
  | 'MULTIPLE_SELECT'
  | 'TRUE_FALSE'
  | 'SHORT_ANSWER'
  | 'ESSAY'
  | 'CODING';

export type DgraphDifficulty =
  | 'VERY_EASY'
  | 'EASY'
  | 'MEDIUM'
  | 'HARD'
  | 'VERY_HARD';

/** Shape thô theo `QuestionDto` của backend. */
export interface RawQuestion {
  id: string;
  questionText: string;
  explanation?: string;
  hint?: string;
  questionType: DgraphQuestionType;
  difficulty: DgraphDifficulty;
  language?: string;
  points: number;
  tags?: string[];
  topicId: string;
  skillIds?: string[];
  prerequisites?: string[];
  createdAt: string;
  updatedAt: string;
}

/** Shape thô theo `TopicDto` của backend. */
export interface RawTopic {
  id: string;
  name: string;
  slug: string;
  description?: string;
  parentTopicId?: string;
  subTopics?: RawTopic[];
}

/** Shape thô theo `PracticePathQuestionDto` của backend. */
export interface RawPracticeQuestion {
  id: string;
  questionText: string;
  difficulty: DgraphDifficulty;
  order: number;
  rationale?: string;
}

export interface RawPracticePath {
  topicId: string;
  topicName: string;
  questions: RawPracticeQuestion[];
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** Shape thô theo `PaginatedResponse<T>` của backend. */
export interface RawPaginated<T> {
  items: T[];
  meta: PaginationMeta;
}

// ========================================================================
// Shape đã chuẩn hoá cho UI
// ========================================================================

export interface GraphQuestion {
  id: string;
  questionText: string;
  explanation?: string;
  hint?: string;
  /** UPPERCASE, khớp enum Dgraph. */
  questionType: DgraphQuestionType;
  difficulty: DgraphDifficulty;
  language?: string;
  points: number;
  tags?: string[];
  topicId: string;
  skillIds?: string[];
  prerequisites?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface GraphTopic {
  id: string;
  name: string;
  slug: string;
  description?: string;
  parentTopicId?: string;
  subTopics: GraphTopic[];
  /** Đường dẫn hiển thị, ví dụ `Lập trình > OOP > Tính đa hình`. */
  path: string;
}

export interface GraphPracticePath {
  topicId: string;
  topicName: string;
  questions: RawPracticeQuestion[];
}

export interface GraphSearchResult {
  questions: GraphQuestion[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasMore: boolean;
}

// ========================================================================
// Mapping
// ========================================================================

function toGraphTopic(raw: RawTopic, parentPath = ''): GraphTopic {
  const path = parentPath ? `${parentPath} > ${raw.name}` : raw.name;
  return {
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    description: raw.description,
    parentTopicId: raw.parentTopicId,
    path,
    subTopics: (raw.subTopics ?? []).map((sub) => toGraphTopic(sub, path)),
  };
}

/** Làm phẳng cây chủ đề thành danh sách, giữ `path` để hiển thị phân cấp. */
export function flattenTopics(topics: GraphTopic[]): GraphTopic[] {
  const out: GraphTopic[] = [];
  const walk = (list: GraphTopic[]) => {
    for (const t of list) {
      out.push(t);
      if (t.subTopics.length > 0) walk(t.subTopics);
    }
  };
  walk(topics);
  return out;
}

function toGraphSearchResult(raw: RawPaginated<RawQuestion>): GraphSearchResult {
  const total = raw.meta?.total ?? raw.items.length;
  const page = raw.meta?.page ?? 1;
  const limit = raw.meta?.limit ?? raw.items.length;
  const totalPages = raw.meta?.totalPages ?? (limit > 0 ? Math.ceil(total / limit) : 0);
  return {
    questions: (raw.items ?? []).map((q) => ({ ...q })),
    total,
    page,
    limit,
    totalPages,
    hasMore: page < totalPages,
  };
}

// ========================================================================
// API calls
// ========================================================================

const BASE = '/api/question-bank';

/**
 * Cây chủ đề (gốc + 2 cấp con) — nguồn cho cột trái của Explorer.
 */
export async function listTopics(): Promise<GraphTopic[]> {
  const raw = await unwrap(apiClient.get<ApiEnvelope<RawTopic[]>>(`${BASE}/topics`));
  return (raw ?? []).map((t) => toGraphTopic(t));
}

/**
 * Tìm kiếm câu hỏi. Backend nhận `q` (không phải `query`), `page`, `limit`,
 * `topicId`, `difficulty`, `questionType`, `language`, `minDifficulty`,
 * `maxDifficulty`.
 */
export async function searchQuestions(params: {
  q?: string;
  topicId?: string;
  difficulty?: DgraphDifficulty;
  questionType?: DgraphQuestionType;
  language?: string;
  minDifficulty?: number;
  maxDifficulty?: number;
  page?: number;
  limit?: number;
}): Promise<GraphSearchResult> {
  const raw = await unwrap(
    apiClient.get<ApiEnvelope<RawPaginated<RawQuestion>>>(`${BASE}/questions/search`, {
      params,
    })
  );
  return toGraphSearchResult(raw);
}

/**
 * Câu hỏi liên quan — **đây là traversal mà Dgraph thắng PostgreSQL
 * 3.68x** ở 50k câu (xem `docs/05-research/experiments/2026-11-15-dgraph-vs-postgres-benchmark.md`).
 */
export async function getSimilarQuestions(id: string, limit = 5): Promise<GraphQuestion[]> {
  const raw = await unwrap(
    apiClient.get<ApiEnvelope<RawQuestion[]>>(`${BASE}/questions/${id}/similar`, {
      params: { limit },
    })
  );
  return (raw ?? []).map((q) => ({ ...q }));
}

/**
 * Lộ trình ôn tập của một chủ đề — traversal 2 hop
 * (`topic -> questions -> prerequisites`).
 */
export async function getPracticePath(topicId: string): Promise<GraphPracticePath | null> {
  const raw = await unwrap(
    apiClient.get<ApiEnvelope<RawPracticePath | null>>(`${BASE}/topics/${topicId}/practice`)
  );
  if (!raw) return null;
  return { ...raw, questions: raw.questions ?? [] };
}

/**
 * Chi tiết một câu hỏi.
 */
export async function getQuestion(id: string): Promise<GraphQuestion | null> {
  const raw = await unwrap(apiClient.get<ApiEnvelope<RawQuestion | null>>(`${BASE}/questions/${id}`));
  return raw ? { ...raw } : null;
}

export const graphApi = {
  listTopics,
  searchQuestions,
  getSimilarQuestions,
  getPracticePath,
  getQuestion,
};
