import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Contract test cho Dgraph GraphQL schema của Question Bank.
 *
 * Mục đích: chặt trạng thái "ADR nói đã làm nhưng file chưa hề được sửa" —
 * ADR-011 §Migration plan đánh dấu ✅ Done cho bước thêm `publishedAt` vào
 * schema, nhưng file thực tế không có field đó ⇒ mọi mutation bị reject với
 * "unknown field: publishedAt" ⇒ 99 event rơi vào DLQ.
 *
 * Xem `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`.
 */
describe('Dgraph question-bank schema contract', () => {
  const repoRoot = join(__dirname, '../../../../..');
  const schemaPaths = [
    join(repoRoot, 'database/schemas/dgraph/question-bank-schema.graphql'),
    join(repoRoot, 'infrastructure/dgraph-init/question-bank-schema.graphql'),
  ];

  const schemas = schemaPaths.map((p) => ({
    path: p,
    content: readFileSync(p, 'utf-8'),
  }));

  describe('two schema files stay in sync', () => {
    it('should_HaveIdenticalContent_When_ComparingBothFiles', () => {
      expect(schemas[0].content).toBe(schemas[1].content);
    });
  });

  describe('Question type required fields', () => {
    const questionBlock = (content: string): string => {
      const start = content.indexOf('type Question {');
      expect(start).toBeGreaterThan(-1);
      const end = content.indexOf('\n}', start);
      return content.slice(start, end);
    };

    it.each(schemas.map((s) => [s.path, s.content] as const))(
      'should_DeclarePublishedAt_When_ReadingSchema_%s',
      (_path, content) => {
        // ADR-011: consumer gửi `publishedAt` → schema phải có, nếu không
        // Dgraph reject với "unknown field: publishedAt".
        expect(questionBlock(content)).toMatch(/publishedAt:\s*DateTime/);
      },
    );

    it.each(schemas.map((s) => [s.path, s.content] as const))(
      'should_DeclareUpdatedBy_When_ReadingSchema_%s',
      (_path, content) => {
        // Consumer gửi `updatedBy` (đối xứng `createdBy`).
        expect(questionBlock(content)).toMatch(/updatedBy:\s*String/);
      },
    );

    it.each(schemas.map((s) => [s.path, s.content] as const))(
      'should_DeclareTopicIdAsHashIndexed_When_ReadingSchema_%s',
      (_path, content) => {
        // `QuestionFilter` của Dgraph v25 chỉ nhận scalar field. Topic là
        // quan hệ đồ thị nên không filter được ⇒ cần `topicId` denormalized
        // (index hash) để filter theo topic mà vẫn giữ `aggregateQuestion`.
        expect(questionBlock(content)).toMatch(
          /topicId:\s*String\s*@search\(by:\s*\[hash\]\)/,
        );
      },
    );
  });
});
