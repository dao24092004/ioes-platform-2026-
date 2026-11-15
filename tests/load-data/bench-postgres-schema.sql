/**
 * DDL cho database benchmark `ioes_bench` — mô phỏng PostgreSQL là source-of-truth.
 *
 * ## Vì sao tạo database riêng
 *
 * Benchmark phải nạp hàng chục nghìn câu hỏi. Nếu nạp vào `ioes_exam` thì:
 *   - làm nhiễu dữ liệu dev đang chạy (`exam-suite` đang đọc DB này),
 *   - và mỗi lần chạy lại benchmark sẽ cộng dồn dữ liệu.
 * ⇒ Tách hoàn toàn vào database `ioes_bench`, **không** đụng `ioes_exam`.
 *
 * ## Index được dựng CÙNG CẤP với Dgraph
 *
 * Dgraph có `@search(by: [fulltext])` / `@search(by: [hash])` / `@search(by: [term])`
 * ⇒ PostgreSQL phải có index tương đương thì phép so sánh mới công bằng, nếu
 * không Dgraph sẽ thắng do PostgreSQL quét tuần tự (full table scan).
 *
 * | Dgraph                    | PostgreSQL tương đương              |
 * |---------------------------|------------------------------------|
 * | `@search(by: [fulltext])` | GIN (tsvector)                      |
 * | `@search(by: [hash])`     | B-tree (equality)                   |
 * | `@search(by: [term])`     | GIN (array) / B-tree                |
 * | `@search` (enum)          | B-tree (enum)                       |
 */

-- ===========================================================================
-- Topics (mirror `ioes_content.topics`)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS bench_topics (
    id              uuid PRIMARY KEY,
    name            text NOT NULL,
    slug            text NOT NULL,
    description     text,
    parent_topic_id uuid REFERENCES bench_topics(id) ON DELETE SET NULL,
    level           int NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_bench_topics_parent ON bench_topics(parent_topic_id);
CREATE INDEX IF NOT EXISTS idx_bench_topics_level   ON bench_topics(level);
-- Dgraph: `name: String! @search(by: [term, fulltext])`
CREATE INDEX IF NOT EXISTS idx_bench_topics_name_fts ON bench_topics
    USING gin (to_tsvector('simple', name));

-- ===========================================================================
-- Skills (hiện chưa có bảng thật trong platform — xem SPEC OQ-1)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS bench_skills (
    id          uuid PRIMARY KEY,
    name        text NOT NULL,
    slug        text NOT NULL,
    description text
);

CREATE INDEX IF NOT EXISTS idx_bench_skills_name_fts ON bench_skills
    USING gin (to_tsvector('simple', name));

-- ===========================================================================
-- Questions (mirror `ioes_exam.questions`)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS bench_questions (
    id                     uuid PRIMARY KEY,
    question_text          text NOT NULL,
    explanation            text,
    hint                   text,
    question_type          text NOT NULL,
    difficulty             text NOT NULL,
    language               text,
    points                 int NOT NULL DEFAULT 1,
    estimated_time_seconds int,
    tags                   text[],
    topic_id               uuid NOT NULL REFERENCES bench_topics(id) ON DELETE CASCADE,
    skill_ids              uuid[],
    prerequisites           uuid[],
    similar_to              uuid[],
    created_by             text NOT NULL,
    updated_by             text,
    published_at           timestamptz,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    deleted_at             timestamptz
);

-- Dgraph: `questionText: String! @search(by: [fulltext])`
CREATE INDEX IF NOT EXISTS idx_bench_questions_text_fts ON bench_questions
    USING gin (to_tsvector('simple', question_text));

-- Dgraph: `explanation`/`hint` cũng có @search(by: [fulltext])
CREATE INDEX IF NOT EXISTS idx_bench_questions_expl_fts ON bench_questions
    USING gin (to_tsvector('simple', coalesce(explanation, '')));
CREATE INDEX IF NOT EXISTS idx_bench_questions_hint_fts ON bench_questions
    USING gin (to_tsvector('simple', coalesce(hint, '')));

-- Dgraph: `questionType: QuestionType! @search` / `difficulty: Difficulty! @search`
CREATE INDEX IF NOT EXISTS idx_bench_questions_type       ON bench_questions(question_type);
CREATE INDEX IF NOT EXISTS idx_bench_questions_difficulty ON bench_questions(difficulty);

-- Dgraph: `language: String @search(by: [term])`
CREATE INDEX IF NOT EXISTS idx_bench_questions_language ON bench_questions(language);

-- Dgraph: `tags: [String!] @search(by: [term])`
CREATE INDEX IF NOT EXISTS idx_bench_questions_tags ON bench_questions USING gin(tags);

-- Dgraph: `topicId: String @search(by: [hash])` (denormalized read-model key)
CREATE INDEX IF NOT EXISTS idx_bench_questions_topic ON bench_questions(topic_id);

-- Dgraph: `createdAt: DateTime! @search(by: [day])` — hỗ trợ ORDER BY
CREATE INDEX IF NOT EXISTS idx_bench_questions_created   ON bench_questions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bench_questions_published ON bench_questions(published_at);

-- Index phụ trợ cho traversal cạnh (prerequisites / similar_to)
CREATE INDEX IF NOT EXISTS idx_bench_questions_prereq  ON bench_questions USING gin(prerequisites);
CREATE INDEX IF NOT EXISTS idx_bench_questions_similar ON bench_questions USING gin(similar_to);
CREATE INDEX IF NOT EXISTS idx_bench_questions_skills  ON bench_questions USING gin(skill_ids);

-- Bảng nối many-to-many với Skill (tương đương `requiresSkills` edge của Dgraph)
CREATE TABLE IF NOT EXISTS bench_question_skills (
    question_id uuid NOT NULL REFERENCES bench_questions(id) ON DELETE CASCADE,
    skill_id    uuid NOT NULL REFERENCES bench_skills(id) ON DELETE CASCADE,
    PRIMARY KEY (question_id, skill_id)
);

CREATE INDEX IF NOT EXISTS idx_bench_question_skills_skill ON bench_question_skills(skill_id);
