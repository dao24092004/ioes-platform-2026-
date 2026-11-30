# PLAN — Sửa lỗi logic nghiệp vụ luồng thi & chấm điểm (exam-suite)

- **Ngày:** 2026-11-18
- **Spec:** `docs/03-development/specs/2026-11-18-exam-grading-business-logic-fixes-spec.md`
- **Nhánh:** `feature/PROJ-webauthn-passkey-login`
- **Quy mô:** L

---

## Traceability

| Requirement | Task | File sẽ sửa | Test chứng minh |
|---|---|---|---|
| R-0 (B-0) | T-1 | `database/migrations/exam-service/V6__drop_broken_attempt_score_trigger.sql` (mới) | Verify bằng Postgres thật (không có unit test cho SQL) |
| R-1 (B-1) | T-2 | `services/exam-suite/src/modules/exam/grading.service.ts` | `grading.service.spec.ts` → `should_requireManual_When_noCorrectOptionConfigured` |
| R-2 (B-2) | T-3 | `services/exam-suite/src/modules/exam/grading.service.ts` | `grading.service.spec.ts` → `should_gradeCorrect_When_explanationIsNumericText` (+3) |
| R-3 (B-3) | T-4 | `submission.service.ts`, `submission.controller.ts`, `grade-exam.dto.ts` | `submission.service.spec.ts` → `should_gradeManually_When_manualScoresProvided` (+4) |
| R-4 (B-4) | T-5 | `exam.service.ts`, `apps/web/.../ExamTakingPage.tsx`, `exam.api.ts` | `exam.service.spec.ts` → `should_autoSubmit_When_resumeExpired` (+1) |
| R-5 (B-5) | T-6 | `submission.service.ts` | `submission.service.spec.ts` → `should_useTotalQuestionPoints_When_someQuestionsUnanswered` |
| R-6 (B-6) | T-1 | (cùng V6) | Verify Postgres: attempt score không bị trigger ghi đè |
| R-7 | T-7 | (tất cả spec) | `npx jest` exam-suite + `npx vitest run` apps/web |
| R-8 | T-8 | (báo cáo) | Output thật trong báo cáo cuối |

---

## Task list

### T-1 — Drop trigger `calculate_attempt_score` (R-0, R-6)

**Requirement:** R-0, R-6 · **Spec:** §2 B-0/B-5/B-6, §4 D-1

- [x] Tạo `database/migrations/exam-service/V6__drop_broken_attempt_score_trigger.sql`
  - `DROP TRIGGER IF EXISTS calculate_score_trigger ON answers;`
  - `DROP FUNCTION IF EXISTS calculate_attempt_score();`
  - Comment giải thích lý do + bằng chứng kiểm chứng
- [x] Verify trên Postgres 15.19: apply V1 → trigger tồn tại; apply V6 → trigger
      biến mất, function biến mất, còn lại `update_answers_updated_at`
- [x] Verify hành vi: `UPDATE answers SET points_earned` trên **2 answers**
  - V1-only ⇒ `ERROR: more than one row returned by a subquery used as an expression`
  - V1+V6 ⇒ `UPDATE 1` / `UPDATE 1`, không lỗi

> ⚠️ **Vận đề triển khai (B-8):** trên DB trống, V2 lỗi `column "topic_id" does not
> exist` ⇒ Flyway dừng ở V2 ⇒ V6 **không được apply**. Đã document ở
> `docs/04-operations/known-issues/exam-service-migration-drift.md`. Cần người
> sở hữu migration dọn V2 hoặc apply V6 tay trước khi deploy.

### T-2 — Câu hỏi không có đáp án đúng phải chờ chấm tay (R-1)

**Requirement:** R-1 · **Spec:** §2 B-1, §4 D-1

- [x] `grading.service.ts` → `gradeMultipleSelect()`: nếu `correctOptions.size === 0`
      ⇒ `logger.warn` + `return this.requiresManual()`
- [x] Kiểm tra nhánh fallback của `gradeMultipleChoice()` (MCQ có 0 hoặc 2 đáp án
      đúng ⇒ chạy `gradeMultipleSelect`) — nay tự động an toàn
- [x] Test: `should_requireManual_When_noCorrectOptionConfigured`,
      `should_requireManual_When_noCorrectOptionAndNoAnswer`,
      `should_requireManual_When_mcqHasNoCorrectOption`,
      `should_gradeAsMultiSelect_When_mcqHasTwoCorrectOptions`

### T-3 — Parse `explanation` an toàn cho short-answer (R-2)

**Requirement:** R-2 · **Spec:** §2 B-2, §4 D-2

- [x] Tách phần parse ra method `extractAcceptedAnswers(explanation): string[]`
  - Chỉ coi là metadata khi parse ra **plain object** có `correctAnswers` là
    **mảng string khác rỗng**
  - Mọi trường hợp khác ⇒ `explanation` nguyên chuỗi là **một** đáp án đúng
- [x] Test: `should_gradeCorrect_When_explanationIsNumericText`,
      `should_gradeCorrect_When_explanationIsBooleanText`,
      `should_gradeCorrect_When_explanationIsArrayJson`,
      `should_gradeCorrect_When_explanationIsPlainText`,
      `should_gradeCorrect_When_explanationJsonHasEmptyCorrectAnswers`,
      `should_useCorrectAnswersList_When_explanationIsMetadataObject`

### T-4 — Luồng chấm tay (R-3)

**Requirement:** R-3 · **Spec:** §2 B-3, §4 D-3

- [x] `submission.service.ts`:
  - Thêm type `ManualScoresInput = Record<string, { score: number; feedback?: string }>`
  - `gradeAttempt(attemptId, callerUserId, callerRole, manualScores?, correlationId?)`
  - Vòng lặp chấm: nhánh auto-grading (không manual) → nhánh manual
    (lấy điểm từ `manualScores` hoặc từ `answer.pointsEarned` đã lưu)
  - `manualPendingCount` = số câu còn chờ ⇒ `finalGrading = manualPendingCount === 0`
  - `totalScore = autoGradedScore + manualGradedScore`
  - `breakdown.manualGradedScore` truyền giá trị thật (trước hardcode `0`)
- [x] Method `resolveManualScore()` — clamp điểm về `[0, question.points]`
- [x] Re-grade: cho phép chấm lại attempt đã `GRADED` **khi có** `manualScores`;
      không có ⇒ vẫn throw `AttemptNotInGradedStateError`
- [x] `submission.controller.ts`: truyền `body?.manualScores` (bỏ `void body`)
- [x] `grade-exam.dto.ts`: sửa comment đơn vị điểm (0..`question.points`)
- [x] Test: `should_gradeManually_When_manualScoresProvided`,
      `should_markGraded_When_manualGradingCompletes`,
      `should_clampManualScore_When_scoreExceedsQuestionPoints`,
      `should_allowRegrade_When_attemptAlreadyGradedAndManualScoresProvided`,
      `should_keepPending_When_manualScoresMissing`

### T-5 — Auto-submit khi attempt hết hạn (R-4)

**Requirement:** R-4 · **Spec:** §2 B-4, §4 D-4

- [x] `exam.service.ts`:
  - `startExam()` trả về thêm cờ `expired?: boolean`
  - Thay `throw HttpException(410)` bằng `autoSubmitExpiredAttempt()`
  - Method mới `autoSubmitExpiredAttempt()`: lock attempt (FOR UPDATE) → nếu
    không còn active (đã có người nộp) ⇒ trả về, không chốt 2 lần → set
    `EXPIRED` + `submittedAt` + `timeRemainingSeconds = 0` → publish
    `ExamSubmitted` (`autoSubmitted: true`)
  - **Không** gọi `SubmissionService.submit()` để tránh circular dependency
    (`SubmissionModule` đã import `ExamModule`)
- [x] `apps/web/src/services/api/exam.api.ts`: `StartExamResult` có `expired?: boolean`
- [x] `apps/web/src/pages/student/ExamTakingPage.tsx`: hook `useEffect` (đặt **trước**
  mọi early return để không vi phạm rules-of-hooks) chuyển hướng sang
  `/student/exams/:examId/result` khi `expired`
- [x] Test: `should_autoSubmit_When_resumeExpired`,
      `should_notDoubleSubmit_When_manualSubmitRacedWithAutoSubmit`
- [x] Xoá test cũ `should_throwGone_When_resumeExpired` (hành vi đã đổi có chủ đích)

### T-6 — `maxScore` = tổng điểm toàn bộ đề (R-5)

**Requirement:** R-5 · **Spec:** §2 B-5

- [x] `submission.service.ts`: comment + đảm bảo `maxScore` tính từ
      `orderedQuestions.reduce((sum, q) => sum + q.points, 0)` — **không** từ
      `SUM(answers.max_points)`
- [x] Test: `should_useTotalQuestionPoints_When_someQuestionsUnanswered`
      (đề 40+40+20=100, bỏ trống câu 20đ, đúng 40 ⇒ `maxScore=100`,
      `percentage=40%` — trước đây là 80/50%)

### T-7 — Verify (R-7)

- [x] `cd services/exam-suite && npx jest --silent` ⇒ **418 passed / 40 suites**
- [x] `cd services/exam-suite && npx tsc --noEmit` ⇒ **exit 0**
- [x] `cd apps/web && npx vitest run` ⇒ **136 passed / 20 files**
- [x] `cd apps/web && npx tsc --noEmit` ⇒ **28 dòng lỗi, y hệt trước khi sửa**
      (17 lỗi pre-existing đã ghi nhận trong `.cursor/rules/10-ai-agent-discipline.mdc`;
      stash file đã sửa đi để đối chiếu ⇒ không có lỗi mới)
- [ ] `npx eslint` — **không chạy được**: exam-suite chưa có file `.eslintrc*`;
      `apps/web` có config nhưng crash do conflict eslint 8/9 trong `node_modules`
      (lỗi hạ tầng pre-existing, không liên quan thay đổi này)

### T-8 — Báo cáo (R-8)

- [x] Liệt kê file đã đổi, lệnh đã chạy, output thật, tồn đọng (B-7, B-8)

---

## Tồn đọng (không làm trong batch này)

| ID | Vấn đề | Vì sao chưa làm |
|---|---|---|
| **B-7** | Module `exam-session` dùng 3 bảng không tồn tại (`exam_attempt`, `submission`, `answer_draft`) | Xoá module đã chạy / tạo migration cho 3 bảng = thay đổi kiến trúc, cần ADR. Đề xuất: xoá module + gateway + scheduler, hoặc hợp nhất về `exam_attempts` |
| **B-8** | Chuỗi migration exam-service không chạy sạch trên DB rỗng (V2 lỗi `topic_id`) | Đã có known-issue doc; cần người sở hữu lịch sử migration gộp 2 schema `questions` + `flyway repair` |
| **B-2 (phụ)** | `explanation` dùng chung cho metadata chấm + text hiển thị cho học viên | Cần thêm cột `accepted_answers TEXT[]` (migration + đổi DTO FE) — ảnh hưởng contract, để batch sau |
| **D-5** | `passed` khi `passingScore` null hiện luôn `true` | Cần kiểm tra FE `toResultView` xử lý `passed = null` thế nào trước khi đổi hành vi hiển thị |
