-- ============================================
-- IOES - Exam Service Database Schema
-- Version: 5.0.0
-- Adds: questions.section_id — liên kết câu hỏi với exam_sections
-- ============================================
--
-- V1__init_schema.sql định nghĩa `questions.section_id UUID REFERENCES
-- exam_sections(id)`, nhưng V2__add_questions.sql định nghĩa lại bảng
-- `questions` theo hình mới (`topic_id`, `created_by`, `status`, ...) và bỏ
-- mất `section_id`. Vì hai bảng cùng tên, bảng nào thắng phụ thuộc thứ tự
-- chạy:
--
--   - Nếu V1 chạy trước → bảng giữ hình V1 (không có topic_id/status), V2
--     bị skip.
--   - Nếu V2 chạy trước → bảng giữ hình V2, V1 bị skip. Hình này là hình
--     đang chạy ở database dev hiện tại (thiếu cả `section_id` lẫn
--     `course_id`/`instructor_id`).
--
-- Hệ quả: `ExamRepository.findQuestionsByExamIdInTx` join
-- `exam_sections s ON s.id = q.sectionId` nên `POST /exams/:id/start` chết
-- với `column q.sectionid does not exist`. Đề thi không lấy được câu hỏi nào.
--
-- Migration này thêm lại `section_id` (nullable, có FK về exam_sections) để
-- khớp với entity `Question` và với V1. Dùng ADD COLUMN IF NOT EXISTS để
-- chạy lại được trên database đã có cột rồi (hình V1).
--
-- Ghi chú: `section_id` KHÔNG phải FK bắt buộc — câu hỏi trong ngân hàng
-- (question bank) thuộc về topic, không thuộc về đề thi. Chỉ những câu hỏi
-- được gán vào một đề thi mới có `section_id`.
--
-- Xem docs/04-operations/known-issues/exam-service-migration-drift.md

ALTER TABLE questions
    ADD COLUMN IF NOT EXISTS section_id UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'questions_section_id_fkey'
    ) THEN
        ALTER TABLE questions
            ADD CONSTRAINT questions_section_id_fkey
            FOREIGN KEY (section_id) REFERENCES exam_sections(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_questions_section
    ON questions(section_id) WHERE deleted_at IS NULL;
