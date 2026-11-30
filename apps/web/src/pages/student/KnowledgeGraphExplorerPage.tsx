import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  graphApi,
  flattenTopics,
  type GraphQuestion,
  type GraphTopic,
  type DgraphDifficulty,
  type DgraphQuestionType,
} from '@/services/api/knowledge-graph.api';
import { useAuthStore } from '@/app/store/authStore';

/**
 * Knowledge Graph Explorer — màn hình thể hiện trực quan giá trị của Dgraph.
 *
 * Bên trái: cây chủ đề (topic hierarchy).
 * Bên phải: vùng hiển thị câu hỏi — tìm kiếm, lọc theo chủ đề, và khi chọn
 * một câu hỏi sẽ mở 3 khối quan hệ:
 *   1. Câu hỏi liên quan   → `GET /questions/:id/similar`   (traversal S6)
 *   2. Lộ trình ôn tập    → `GET /topics/:topicId/practice` (traversal S5)
 *   3. Câu hỏi cùng chủ đề → `GET /questions/search?topicId=`
 *
 * Trang dùng chung cho student / instructor / admin — khác biệt chỉ nằm ở
 * chỗ hiển thị (instructor thấy thêm nút sửa / xoá). Backend cũng đã mở
 * sẵn cả 3 role cho các endpoint read (`@Roles('STUDENT','INSTRUCTOR','ADMIN')`).
 */

const DIFFICULTIES: DgraphDifficulty[] = [
  'VERY_EASY',
  'EASY',
  'MEDIUM',
  'HARD',
  'VERY_HARD',
];

const QUESTION_TYPES: DgraphQuestionType[] = [
  'MULTIPLE_CHOICE',
  'MULTIPLE_SELECT',
  'TRUE_FALSE',
  'SHORT_ANSWER',
  'ESSAY',
  'CODING',
];

const DIFFICULTY_LABELS: Record<DgraphDifficulty, string> = {
  VERY_EASY: 'Rất dễ',
  EASY: 'Dễ',
  MEDIUM: 'Trung bình',
  HARD: 'Khó',
  VERY_HARD: 'Rất khó',
};

const DIFFICULTY_COLORS: Record<DgraphDifficulty, string> = {
  VERY_EASY: 'bg-green-100 text-green-800',
  EASY: 'bg-blue-100 text-blue-800',
  MEDIUM: 'bg-yellow-100 text-yellow-800',
  HARD: 'bg-orange-100 text-orange-800',
  VERY_HARD: 'bg-red-100 text-red-800',
};

const TYPE_LABELS: Record<DgraphQuestionType, string> = {
  MULTIPLE_CHOICE: 'Trắc nghiệm',
  MULTIPLE_SELECT: 'Nhiều đáp án',
  TRUE_FALSE: 'Đúng/Sai',
  SHORT_ANSWER: 'Trả lời ngắn',
  ESSAY: 'Tự luận',
  CODING: 'Lập trình',
};

/** Người dùng được quyền sửa/xoá câu hỏi. */
function canManage(role: string | undefined): boolean {
  return role === 'instructor' || role === 'admin' || role === 'super_admin';
}

// ========================================================================
// Sub-components
// ========================================================================

const TopicTree: React.FC<{
  topics: GraphTopic[];
  selectedId: string | undefined;
  onSelect: (topic: GraphTopic) => void;
}> = ({ topics, selectedId, onSelect }) => {
  const renderNode = (topic: GraphTopic, depth: number): React.ReactNode => {
    const isSelected = topic.id === selectedId;
    return (
      <li key={topic.id}>
        <button
          type="button"
          onClick={() => onSelect(topic)}
          style={{ paddingLeft: `${depth * 14 + 10}px` }}
          className={`w-full text-left py-1.5 pr-2 rounded text-sm transition-colors ${
            isSelected
              ? 'bg-sky-600 text-white font-medium'
              : 'text-slate-300 hover:bg-slate-700'
          }`}
        >
          <span className="inline-block w-4 text-slate-500">
            {isSelected ? '▾' : '•'}
          </span>
          {topic.name}
        </button>
        {topic.subTopics.length > 0 && (
          <ul className="mt-0.5">{topic.subTopics.map((sub) => renderNode(sub, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return <ul className="space-y-0.5">{topics.map((t) => renderNode(t, 0))}</ul>;
};

const QuestionList: React.FC<{
  questions: GraphQuestion[];
  activeId: string | undefined;
  onSelect: (q: GraphQuestion) => void;
}> = ({ questions, activeId, onSelect }) => {
  if (questions.length === 0) {
    return (
      <p className="text-sm text-slate-500 py-6 text-center">
        Chưa có câu hỏi nào khớp bộ lọc.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {questions.map((q) => (
        <li key={q.id}>
          <button
            type="button"
            onClick={() => onSelect(q)}
            className={`w-full text-left p-3 rounded-lg border transition-colors ${
              q.id === activeId
                ? 'border-sky-500 bg-sky-900/40'
                : 'border-slate-700 bg-slate-800 hover:border-slate-500'
            }`}
          >
            <p className="text-sm text-slate-100 mb-1.5 line-clamp-2">{q.questionText}</p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`px-2 py-0.5 rounded ${DIFFICULTY_COLORS[q.difficulty]}`}
              >
                {DIFFICULTY_LABELS[q.difficulty]}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-700 text-slate-300">
                {TYPE_LABELS[q.questionType]}
              </span>
              <span className="text-slate-500">{q.points} điểm</span>
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
};

/** Khối quan hệ — hiển thị 1 nhóm node quan hệ của câu hỏi đang chọn. */
const RelationBlock: React.FC<{
  title: string;
  badge?: string;
  isLoading?: boolean;
  isEmpty?: boolean;
  emptyText?: string;
  children: React.ReactNode;
}> = ({ title, badge, isLoading, isEmpty, emptyText, children }) => (
  <section className="bg-slate-800 border border-slate-700 rounded-lg p-4">
    <header className="flex items-center justify-between mb-3">
      <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
      {badge && <span className="text-xs text-slate-400">{badge}</span>}
    </header>
    {isLoading ? (
      <div className="flex items-center gap-2 text-sm text-slate-400 py-2">
        <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-sky-500 border-t-transparent" />
        Đang tải quan hệ...
      </div>
    ) : isEmpty ? (
      <p className="text-sm text-slate-500 py-2">{emptyText ?? 'Không có dữ liệu.'}</p>
    ) : (
      children
    )}
  </section>
);

// ========================================================================
// Page
// ========================================================================

export const KnowledgeGraphExplorerPage: React.FC = () => {
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);
  const isManager = canManage(role);

  const [selectedTopicId, setSelectedTopicId] = useState<string | undefined>();
  const [activeQuestionId, setActiveQuestionId] = useState<string | undefined>();
  const [searchText, setSearchText] = useState('');
  const [difficulty, setDifficulty] = useState<DgraphDifficulty | ''>('');
  const [questionType, setQuestionType] = useState<DgraphQuestionType | ''>('');
  const [page, setPage] = useState(1);

  const topicsQuery = useQuery({
    queryKey: ['kg', 'topics'],
    queryFn: () => graphApi.listTopics(),
    staleTime: 5 * 60 * 1000,
  });

  const flatTopics = useMemo(
    () => flattenTopics(topicsQuery.data ?? []),
    [topicsQuery.data]
  );

  const searchQuery = useQuery({
    queryKey: ['kg', 'search', selectedTopicId, difficulty, questionType, page, searchText],
    queryFn: () =>
      graphApi.searchQuestions({
        q: searchText.trim() || undefined,
        topicId: selectedTopicId,
        difficulty: difficulty || undefined,
        questionType: questionType || undefined,
        page,
        limit: 20,
      }),
    enabled: true,
    staleTime: 30 * 1000,
  });

  const activeQuestion = useMemo(
    () => searchQuery.data?.questions.find((q) => q.id === activeQuestionId) ?? null,
    [searchQuery.data, activeQuestionId]
  );

  // S6 — traversal câu hỏi liên quan. Chỉ chạy khi đang chọn 1 câu hỏi.
  const similarQuery = useQuery({
    queryKey: ['kg', 'similar', activeQuestionId],
    queryFn: () => graphApi.getSimilarQuestions(activeQuestionId!, 6),
    enabled: !!activeQuestionId,
    staleTime: 60 * 1000,
  });

  // S5 — lộ trình ôn tập. Gắn với CHỦ ĐỀ: ưu tiên chủ đề của câu hỏi đang
  // chọn, không có thì dùng chủ đề đang lọc ở cột trái.
  const practiceTopicId = activeQuestion?.topicId ?? selectedTopicId;

  const practiceQuery = useQuery({
    queryKey: ['kg', 'practice', practiceTopicId],
    queryFn: () => graphApi.getPracticePath(practiceTopicId!),
    enabled: !!practiceTopicId,
    staleTime: 60 * 1000,
  });

  const handleSelectTopic = (topic: GraphTopic) => {
    setSelectedTopicId((prev) => (prev === topic.id ? undefined : topic.id));
    setActiveQuestionId(undefined);
    setPage(1);
  };

  const handleSelectQuestion = (q: GraphQuestion) => {
    setActiveQuestionId(q.id);
  };

  const handleResetFilters = () => {
    setSearchText('');
    setDifficulty('');
    setQuestionType('');
    setSelectedTopicId(undefined);
    setActiveQuestionId(undefined);
    setPage(1);
  };

  const totalPages = searchQuery.data?.totalPages ?? 0;

  return (
    <div className="min-h-screen bg-slate-900 p-6">
      <div className="max-w-[1600px] mx-auto">
        {/* Header */}
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-100">Knowledge Graph Explorer</h1>
            <p className="text-slate-400 text-sm mt-1">
              Duyệt cây chủ đề, xem câu hỏi liên quan và lộ trình ôn tập theo đồ thị
              tri thức (Dgraph GraphQL).
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetFilters}
            className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-sm transition-colors"
          >
            Xoá bộ lọc
          </button>
        </header>

        {topicsQuery.isError && (
          <div className="mb-6 p-4 rounded-lg bg-red-900/50 border border-red-700 text-red-200 text-sm">
            Không tải được cây chủ đề. Kiểm tra kết nối tới exam-suite.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
          {/* ============ Cột trái: cây chủ đề ============ */}
          <aside className="bg-slate-800 border border-slate-700 rounded-lg p-4 h-fit">
            <h2 className="text-sm font-semibold text-slate-100 mb-3">Chủ đề</h2>
            {topicsQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-400 py-4">
                <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-sky-500 border-t-transparent" />
                Đang tải...
              </div>
            ) : (
              <TopicTree
                topics={topicsQuery.data ?? []}
                selectedId={selectedTopicId}
                onSelect={handleSelectTopic}
              />
            )}
            {flatTopics.length > 0 && selectedTopicId && (
              <p className="mt-4 pt-3 border-t border-slate-700 text-xs text-slate-500">
                Đang lọc:{' '}
                <span className="text-sky-400">
                  {flatTopics.find((t) => t.id === selectedTopicId)?.path ?? selectedTopicId}
                </span>
              </p>
            )}
          </aside>

          {/* ============ Cột phải ============ */}
          <main className="space-y-6">
            {/* Bộ lọc */}
            <div className="bg-slate-800 border border-slate-700 rounded-lg p-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => {
                    setSearchText(e.target.value);
                    setPage(1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setPage(1);
                  }}
                  placeholder="Tìm theo nội dung câu hỏi..."
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
                <select
                  value={difficulty}
                  onChange={(e) => {
                    setDifficulty(e.target.value as DgraphDifficulty | '');
                    setPage(1);
                  }}
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <option value="">Mọi độ khó</option>
                  {DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {DIFFICULTY_LABELS[d]}
                    </option>
                  ))}
                </select>
                <select
                  value={questionType}
                  onChange={(e) => {
                    setQuestionType(e.target.value as DgraphQuestionType | '');
                    setPage(1);
                  }}
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <option value="">Mọi loại câu hỏi</option>
                  {QUESTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Danh sách câu hỏi */}
            <section className="bg-slate-800 border border-slate-700 rounded-lg p-4">
              <header className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-100">
                  Câu hỏi
                  {searchQuery.data && (
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      {searchQuery.data.total} kết quả
                    </span>
                  )}
                </h2>
                {totalPages > 1 && (
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page <= 1}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-40 rounded text-slate-200"
                    >
                      ‹ Trước
                    </button>
                    <span>
                      Trang {page}/{totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                      className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-40 rounded text-slate-200"
                    >
                      Sau ›
                    </button>
                  </div>
                )}
              </header>

              {searchQuery.isLoading ? (
                <div className="flex items-center gap-2 text-sm text-slate-400 py-6 justify-center">
                  <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-sky-500 border-t-transparent" />
                  Đang tải câu hỏi...
                </div>
              ) : searchQuery.isError ? (
                <p className="text-sm text-red-300 py-6 text-center">
                  Không tải được danh sách câu hỏi.
                </p>
              ) : (
                <QuestionList
                  questions={searchQuery.data?.questions ?? []}
                  activeId={activeQuestionId}
                  onSelect={handleSelectQuestion}
                />
              )}
            </section>

            {/* ============ Quan hệ đồ thị ============ */}
            <section className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-100">
                Quan hệ tri thức
                {activeQuestion && (
                  <span className="ml-2 text-xs font-normal text-slate-400">
                    theo câu hỏi đang chọn
                  </span>
                )}
              </h2>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* S6 — câu hỏi liên quan (gắn với CÂU HỎI) */}
                {activeQuestion ? (
                  <RelationBlock
                    title="Câu hỏi liên quan"
                    badge="Dgraph traversal"
                    isLoading={similarQuery.isLoading}
                    isEmpty={(similarQuery.data?.length ?? 0) === 0}
                    emptyText="Không tìm thấy câu hỏi liên quan."
                  >
                    <ul className="space-y-2">
                      {(similarQuery.data ?? []).map((q) => (
                        <li key={q.id}>
                          <button
                            type="button"
                            onClick={() => setActiveQuestionId(q.id)}
                            className="w-full text-left p-2.5 rounded border border-slate-700 bg-slate-900/50 hover:border-sky-600 text-sm text-slate-200 transition-colors"
                          >
                            {q.questionText}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </RelationBlock>
                ) : (
                  <div className="bg-slate-800 border border-slate-700 rounded-lg p-8 text-center">
                    <p className="text-slate-400 text-sm">
                      Chọn một câu hỏi ở danh sách trên để xem các câu hỏi liên
                      quan.
                    </p>
                  </div>
                )}

                {/* S5 — lộ trình ôn tập (gắn với CHỦ ĐỀ) */}
                <RelationBlock
                  title="Lộ trình ôn tập"
                  badge={
                    practiceQuery.data
                      ? `${practiceQuery.data.questions.length} câu`
                      : undefined
                  }
                  isLoading={practiceQuery.isLoading}
                  isEmpty={(practiceQuery.data?.questions.length ?? 0) === 0}
                  emptyText={
                    practiceTopicId
                      ? 'Chủ đề này chưa có câu hỏi trong lộ trình ôn tập.'
                      : 'Chọn một chủ đề ở cột trái để xem lộ trình ôn tập.'
                  }
                >
                  {practiceQuery.data && (
                    <>
                      <p className="text-xs text-slate-400 mb-2">
                        Chủ đề: {practiceQuery.data.topicName}
                      </p>
                      <ol className="space-y-1.5">
                        {practiceQuery.data.questions.map((q) => (
                          <li key={q.id} className="flex items-start gap-2 text-sm">
                            <span className="mt-0.5 px-1.5 py-0.5 rounded bg-slate-700 text-slate-300 text-xs shrink-0">
                              {q.order}
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveQuestionId(q.id)}
                              className="text-left text-slate-200 hover:text-sky-300 transition-colors"
                            >
                              {q.questionText}
                            </button>
                            <span
                              className={`ml-auto px-1.5 py-0.5 rounded text-xs shrink-0 ${DIFFICULTY_COLORS[q.difficulty]}`}
                            >
                              {DIFFICULTY_LABELS[q.difficulty]}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </RelationBlock>
              </div>
            </section>

            {/* Hành động quản trị (chỉ instructor/admin) */}
            {isManager && activeQuestion && (
              <section className="bg-slate-800 border border-slate-700 rounded-lg p-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate(`/instructor/question-bank?q=${encodeURIComponent(activeQuestion.questionText)}`)}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-sm transition-colors"
                >
                  Mở trong quản lý ngân hàng câu hỏi
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/student/practice/${activeQuestion.topicId}`)}
                  className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-sm transition-colors"
                >
                  Luyện tập theo chủ đề này
                </button>
              </section>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};

export default KnowledgeGraphExplorerPage;
