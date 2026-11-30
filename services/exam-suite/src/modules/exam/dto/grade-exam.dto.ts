import { IsObject, IsOptional } from 'class-validator';
import { IsManualScores } from './validators/manual-scores.validator';

/**
 * DTO cho manual grading payload (chỉ dùng cho essay/coding cần instructor chấm).
 * - `manualScores`: map questionId (UUID) → điểm instructor nhập
 *
 * Đơn vị điểm (SPEC 2026-11-18 §4 D-3): `score` là **số điểm thực kiến**
 * trên thang của câu đó, tức nằm trong khoảng `[0, question.points]`.
 * (Trước đây comment ghi "0-100" — sai với `question.points` là điểm của
 * câu; service clamp về khoảng hợp lệ nên payload sai không làm hỏng dữ liệu.)
 */
export class GradeExamDto {
  /**
   * Manual scores cho các câu essay/coding.
   * Key: questionId (UUID)
   * Value: { score: number (điểm trên tổng điểm của câu), feedback?: string }
   */
  @IsOptional()
  @IsObject()
  @IsManualScores()
  manualScores?: Record<string, { score: number; feedback?: string }>;
}
