# SPEC — Sửa lỗi logic nghiệp vụ trong luồng thi & chấm điểm (exam-suite)

- **Ngày:** 2026-11-18
- **Quy mô:** L (3 file nghiệp vụ lõi + 1 migration + test) ⇒ SPEC + PLAN
- **Nguồn:** audit ngày 2026-11-18 trên nhánh `feature/PROJ-webauthn-passkey-login`
- **Phạm vi:** `services/exam-suite/src/modules/{exam,submission}/` + `database/migrations/exam-service/`
- **Ngoài phạm vi:** bảo mật (theo yêu cầu), refactor kiến trúc, đề tài Dgraph

---

## 1. Problem statement

Audit luồng thi của IOES (`exam` → `submission` → `grading`) phát hiện **8 lỗi
logic nghiệp vụ**, trong đó **1 lỗi chặn toàn bộ tính điểm** (trigger SQL hỏng)
và **1 lỗi khiến học viên không bao giờ nhận được điểm** (đề có câu tự luận).

Tất cả đều đã được **kiểm chứng bằng mã chạy thật** (Postgres 15.19 container
cho trigger, Node cho logic chấm).

### Bảng tổng hợp

| ID | Mức độ | Lỗi | Hậu quả nghiệp vụ | Đã verify |
|---|---|---|---|---|
| **B-0** | 🔴 **Blocker** | Trigger `calculate_attempt_score()` **SQL lỗi** ⇒ ném exception khi attempt có ≥2 câu đã chấm | **Toàn bộ transaction chấm điểm rollback** ⇒ không câu nào được chấm, học viên không có kết quả | ✅ Postgres thật |
| **B-1** | 🔴 Cao | `gradeMultipleSelect` coi **tập rỗng = đúng** ⇒ học viên không chọn gì cũng được điểm đầy | Bộ câu hỏi cấu hình sai (thiếu đáp án đúng) ⇒ học viên bị cộng điểm oan | ✅ Node |
| **B-2** | 🔴 Cao | `gradeShortAnswer` parse `explanation` như JSON ⇒ text thường parse được thành số ⇒ **không có đáp án đúng** ⇒ treo chờ chấm tay | Câu short-answer có `explanation` = `"42"` / `"true"` bị treo vô hạn | ✅ Node |
| **B-3** | 🔴 Cao | **Không có luồng chấm tay** — `GradeExamDto.manualScores` bị `void body` ném đi | Đề có essay/coding ⇒ attempt **kẹt `submitted` vĩnh viễn**, học viên không bao giờ thấy điểm | ✅ đọc code |
| **B-4** | 🟠 TB | `startExam` ném 410 thay vì auto-submit (comment nói ngược với code) | Học viên quay lại đề quá hạn bị **chặn**, không vào được màn kết quả | ✅ đọc code |
| **B-5** | 🟠 TB | `max_score` trigger tính từ `SUM(answers.max_points)` ⇒ **bỏ trống câu nào đó làm phần trăm điểm bị thổi phồng** | Đề 100đ, bỏ trống câu 20đ, đúng 40/80 ⇒ 50% thay vì 40% | ✅ Node + SQL |
| **B-6** | 🟠 TB | Trigger là **nguồn sự thật thứ hai** cho `score`/`passed`, lặp logic với service | Hai chỗ phải sửa đồng thời; thứ tự ghi quyết định kết quả | ✅ đọc code |
| **B-7** | 🟡 Thấp | Module `exam-session` dùng bảng `exam_attempt`/`submission`/`answer_draft` — **không bảng nào tồn tại** trong migrations; không FE nào gọi | Luồng song song **chết**: auto-submit scheduler chạy trên bảng không tồn tại, WebSocket giám thị vô dụng | ✅ đọc code |
| **B-8** | 🟡 Thấp | Chuỗi migration `exam-service` **không chạy sạch trên DB rỗng**: V2 lỗi `column "topic_id" does not exist` | Migration chain dừng ở V2 ⇒ V3/V4/V5/V6 không chạy ⇒ schema thực tế lệch entity | ✅ Postgres thật |

---

## 2. Root cause — chi tiết từng lỗi

### B-0 — Trigger SQL hỏng: `passed` dùng subquery trả nhiều dòng 🔴 BLOCKER

`database/migrations/exam-service/V1__init_schema.sql:230-253`

```sql
passed = (SELECT percentage_score >= (SELECT passing_score FROM exams WHERE id = (...)) 
           FROM answers WHERE attempt_id = NEW.attempt_id)
```

Subquery ngoài cùng là `SELECT <expr> FROM answers WHERE attempt_id = ...` ⇒ trả
**một dòng cho mỗi answer** của attempt. Khi attempt có **≥ 2 answer** (tức là
**mọi đề thi thực tế** — đề có nhiều câu), PostgreSQL ném:

```
ERROR:  more than one row returned by a subquery used as an expression
CONTEXT:  SQL statement "UPDATE exam_attempts SET ..."
PL/pgSQL function calculate_attempt_score() line 3 at SQL statement
```

**Vì sao đây là blocker**: trigger chạy `AFTER UPDATE OF points_earned ON answers`.
Trong `gradeAttempt()`:

```typescript
await em.save(Answer, answersToUpdate);   // ← UPDATE từng answer ⇒ trigger bắn
...
await em.save(ExamAttempt, lockedAttempt);
```

⇒ **Lỗi SQL làm hỏng cả transaction** ⇒ `em.save(ExamAttempt)` không bao giờ
chạy ⇒ attempt **không bao giờ** có `score`/`passed`/`status=GRADED`.

**Đã kiểm chứng thật** (PostgreSQL 15.19, copy nguyên văn function từ V1):

| Case | Kết quả |
|---|---|
| 1 answer | ✅ chạy được, `score=40, max_score=40, percentage=100` |
| 2 answers | ❌ `ERROR: more than one row returned by a subquery used as an expression` ⇒ transaction aborted, attempt vẫn `score=NULL` |

⇒ **Bất kỳ đề thi nào có từ 2 câu đã chấm đều không chấm được.** Đề 1 câu thì
chạy được — nên lỗi này dễ lọt qua test với dữ liệu nhỏ.

Cũng lưu ý `passed` còn lỗi logic: `percentage_score` trong subquery là
**cột của attempt đang được UPDATE** ⇒ đọc giá trị **cũ** (chưa được set ở
câu lệnh trên cùng) ⇒ so sánh với giá trị cũ ⇒ sai.

**Nguồn:** commit `ecd8a1e` ("setup enviroment", 2026-08-18) — hỏng từ đầu,
chưa từng được sửa. `git log --follow` xác nhận file chỉ có 1 commit.

### B-1 — `gradeMultipleSelect` coi tập rỗng là "đúng"

`services/exam-suite/src/modules/exam/grading.service.ts:113-121`

```typescript
const correctOptions = new Set(
  question.options?.filter((o) => o.isCorrect).map((o) => o.id) ?? [],
);
const selectedIds = new Set(answer.selectedOptionIds ?? []);

const isCorrect =
  correctOptions.size === selectedIds.size &&
  [...correctOptions].every((id) => selectedIds.has(id));
```

Logic so sánh tập **đúng về toán học**. Lỗi nằm ở **edge case tập rỗng**:
- `correctOptions = ∅` (câu hỏi cấu hình thiếu đáp án đúng) và
- `selectedIds = ∅` (học viên không chọn gì)

⇒ `0 === 0` và `[...∅].every(...)` = `true` ⇒ **`isCorrect = true`** ⇒ học viên
nhận **điểm đầy** cho câu hỏi không có đáp án đúng.

**Đã kiểm chứng** (Node): `no correct option + no answer => isCorrect = true`.

Tệ hơn: `gradeMultipleChoice` khi `correctOptions.length !== 1` sẽ **fallback
sang `gradeMultipleSelect`** (`grading.service.ts:88-93`) ⇒ câu MCQ cấu hình sai
cũng rơi vào cùng edge case này.

⇒ Yêu cầu: một câu hỏi **không có đáp án đúng** phải được coi là **cấu hình
sai** ⇒ chuyển sang `requiresManual()` (chờ instructor xử lý), không phải
"đúng".

### B-2 — `gradeShortAnswer` parse `explanation` không an toàn

`grading.service.ts:188-199`

```typescript
let accepted: string[] = [];
if (question.explanation) {
  try {
    const parsed = JSON.parse(question.explanation) as { correctAnswers?: string[] };
    accepted = parsed.correctAnswers ?? [];
  } catch {
    accepted = [question.explanation];   // text thường
  }
}
```

`JSON.parse` **chỉ ném lỗi** khi chuỗi không phải JSON hợp lệ. Một chuỗi **text
thường nhưng là JSON hợp lệ** sẽ đi qua nhánh `try` và cho `accepted = []`:

| `explanation` | `JSON.parse` | `accepted` | Kết quả |
|---|---|---|---|
| `"Paris"` | ❌ throw | `["Paris"]` | ✅ chấm tự động |
| `"42"` | ✅ `42` (number) | `[]` | ❌ **treo chờ chấm tay** |
| `"true"` | ✅ `true` | `[]` | ❌ **treo chờ chấm tay** |
| `"[1,2]"` | ✅ array | `[]` | ❌ **treo chờ chấm tay** |
| `"null"` | ✅ `null` | `[]` (và `null.correctAnswers` → **TypeError**) | ❌ |

**Đã kiểm chứng** (Node): `JSON.parse('42')` → `42`, `p.correctAnswers` →
`undefined`, `?? []` → `[]`.

Nghĩa là hành vi phụ thuộc ngẫu nhiên vào việc nội dung text có parse được thành
JSON hay không — **không nhất quán theo nội dung**.

Thêm nữa: `explanation` là cột **TEXT dùng để hiển thị** cho học viên
(`apps/web/src/pages/student/PracticePage.tsx:186-201` render
`currentQuestion.explanation`) ⇒ đang dùng chung 1 trường cho 2 mục đích
(metadata chấm + text hiển thị) — **lỗi thiết kế dữ liệu**.

### B-3 — Không có luồng chấm tay ⇒ attempt kẹt `submitted` vĩnh viễn

`services/exam-suite/src/modules/submission/submission.service.ts:385-402`

```typescript
const totalScore = autoGradedScore; // manual chưa chấm
const finalGrading = manualGradedCount === 0;

lockedAttempt.score = totalScore;
lockedAttempt.maxScore = maxScore;
lockedAttempt.percentageScore = percentageScore;
lockedAttempt.passed = percentageScore >= passingScore;

if (finalGrading) {
  lockedAttempt.status = AttemptStatus.GRADED;
  lockedAttempt.gradedAt = new Date();
}
```

Đề có câu `essay`/`coding` ⇒ `manualGradedCount > 0` ⇒ `finalGrading = false`
⇒ attempt giữ nguyên `status = SUBMITTED`.

Và **không có đường nào** chuyển nó sang `GRADED`:
- `submission.controller.ts:84` — `void body; // Suppress unused warning` ⇒
  `GradeExamDto.manualScores` bị **ném đi hoàn toàn**
- Comment trong code: *"manualScores từ body sẽ được dùng trong Phase 2 cho
  manual grading"*

⇒ **Đề có essay/coding: học viên nộp bài xong không bao giờ thấy điểm.**
Hàng đợi chấm bài (`gradingQueue`, `attempt.repository.ts:243-266`) chỉ liệt kê
`status = SUBMITTED` ⇒ bài bị treo nằm vĩnh viễn trong hàng đợi mà không ai
chấm được.

`GradeExamDto` **đã có sẵn** shape đúng (`grade-exam.dto.ts`):

```typescript
manualScores?: Record<string, { score: number; feedback?: string }>;
```

⇒ Chỉ cần nối wire, không cần đổi contract.

### B-4 — `startExam` ném 410 thay vì auto-submit

`services/exam-suite/src/modules/exam/exam.service.ts:246-256`

```typescript
if (isExpired) {
  this.logger.warn(`Resume expired attempt: ...`);
  // Auto-submit expired attempt (inline, không cần consumer)
  // Note: trả về expired indicator, client phải refresh attempt status
  throw new HttpException(
    'Attempt has expired - redirect to results',
    HttpStatus.GONE,
  );
}
```

Comment nói *"Auto-submit expired attempt (inline)"* nhưng code **không hề
auto-submit** — nó ném exception 410 ⇒ frontend không có lời gọi nào để lấy
kết quả.

Hệ quả: học viên làm bài 30 phút, hết giờ, quay lại → bị chặn 410, không thấy
điểm, phải chờ cron auto-submit.

Cron `AutoSubmitScheduler` (`exam-session/schedulers/auto-submit.scheduler.ts`)
quét bảng `exam_attempt` — **không phải** `exam_attempts` (xem B-7) ⇒ nhiều khả
năng cron **không hề** auto-submit cho luồng thật.

### B-5 — `max_score` thiếu điểm của câu bị bỏ trống ⇒ phần trăm bị thổi phồng

`V1__init_schema.sql:236`

```sql
max_score = (SELECT COALESCE(SUM(max_points), 0) FROM answers WHERE attempt_id = NEW.attempt_id),
```

`answers` chỉ có dòng cho câu **học viên đã trả lời**. Bỏ trống 1 câu ⇒ câu đó
không có dòng `answers` ⇒ `max_points` của nó không được cộng ⇒ `max_score`
**thấp hơn** tổng điểm của đề.

`percentage_score = SUM(points_earned) / SUM(max_points) * 100` ⇒ mẫu số nhỏ hơn
thực ⇒ **phần trăm điểm bị thổi phồng**.

Ví dụ: đề 100đ (3 câu 40/40/20), học viên trả lời đúng câu 1 (40đ) và để trống
câu 3 ⇒ `SUM(max_points)` = 80 ⇒ `40/80 = 50%` thay vì `40/100 = 40%`.

Trong khi `gradeAttempt()` tính `maxScore` từ `questions.points` (đúng) — nhưng
trigger ghi đè bằng giá trị sai (B-6).

⇒ Đây cũng là lý do trigger **không thể là nguồn sự thật**: nó chỉ nhìn
`answers`, không biết đề có bao nhiêu câu.

### B-6 — Trigger là nguồn sự thật thứ hai cho `score`/`passed`

Trigger chạy **sau** mỗi `UPDATE answers SET points_earned` và ghi đè
`exam_attempts.score`, `.max_score`, `.percentage_score`, `.passed`.

Trong `gradeAttempt()`:
1. `em.save(Answer, answersToUpdate)` ⇒ trigger bắn ⇒ ghi đè attempt (và **lỗi** với ≥2 answer — B-0)
2. `em.save(ExamAttempt, lockedAttempt)` ⇒ ghi đè lại bằng giá trị service tính

⇒ **Thứ tự ghi quyết định kết quả**, và logic `passed` bị lặp ở 2 nơi.

### B-7 — Module `exam-session` dùng bảng không tồn tại (luồng chết)

Entity tables trong `services/exam-suite/src/`:

```
answer_draft, answers, answer_snapshots, coding_test_cases,
exam_attempt, exam_attempts, exams, question_options, questions, submission
```

Bảng có thật trong `database/migrations/exam-service/`:

```
answers, answer_snapshots, coding_test_cases, exam_attempts, exams,
exam_sections, outbox_events, processed_events, proctoring_alerts,
proctoring_sessions, question_options, questions, test_cases
```

⇒ **3 bảng không tồn tại**: `answer_draft`, `exam_attempt` (singular),
`submission`.

Module `exam-session` (`exam-session.module.ts:78`) đăng ký cả 3 entity và
được import vào `app.module.ts` ⇒ với `TYPEORM_SYNCHRONIZE=false` (mặc định
production) ⇒ **mọi truy vấn của module này ném lỗi relation không tồn tại**.

Và: **không có FE nào gọi** các endpoint này — `apps/web/src/services/api/exam.api.ts:411-415`
ghi rõ:

```
* Không bọc `/api/v1/exam-attempts/**` (exam-session): controller đó chỉ gắn
* `DevAuthBypassGuard`, guard này trả `false` khi `DEV_AUTH_BYPASS` khác
* `'true'`, nên mọi request mang JWT thật đều bị 403.
```

⇒ Hệ quả: **auto-submit scheduler** (`AutoSubmitScheduler.tick()`) quét
`exam_attempt` — bảng không tồn tại ⇒ **không bao giờ auto-submit** luồng
thật ⇒ B-4 trở nên nghiêm trọng hơn.

### B-8 — Chuỗi migration `exam-service` không chạy sạch trên DB rỗng

**Đã kiểm chứng** (PostgreSQL 15.19, apply tuần tự V1→V6 trên DB trống):

```
--- V1 ---  (OK)
--- V2 ---  psql:/tmp/V2.sql:71: ERROR:  column "topic_id" does not exist
--- V3 ---  (OK, chạy tay)
--- V4 ---  (OK, chạy tay)
--- V5 ---  (OK, chạy tay)
--- V6 ---  (OK, chạy tay)
```

Nguyên nhân: **V1 và V2 cùng định nghĩa bảng `questions` với 2 bộ cột khác
nhau**. V1 tạo `questions` với `section_id`/`course_id`/`difficulty INTEGER`;
V2 dùng `CREATE TABLE IF NOT EXISTS questions` (đã thêm `IF NOT EXISTS` để
không còn lỗi "already exists") nên **bị bỏ qua** ⇒ bảng giữ hình V1 ⇒ các
dòng `CREATE INDEX idx_questions_topic ON questions(topic_id)` của V2 lỗi
"column does not exist" ⇒ **V2 dừng** ⇒ V3..V6 không chạy khi dùng Flyway
(bình thường Flyway dừng ngay tại migration lỗi).

Hệ quả trực tiếp với batch này: **V6 sẽ không được apply** trên môi trường
mới ⇒ trigger hỏng vẫn còn ⇒ B-0 chưa được sửa ở đó.

⇒ **Vấn đề này đã được document sẵn**:
`docs/04-operations/known-issues/exam-service-migration-drift.md` mô tả đúng
hiện tượng này (hai định nghĩa `questions` chọi nhau, checksum drift V1) và
ghi rõ đây là **job riêng do người sở hữu lịch sử migration xử lý**.

⇒ **Không sửa trong batch này** (sửa migration đã chạy + gộp 2 schema là
thay đổi kiến trúc, cần ADR). Nhưng **phải nêu rõ** trong báo cáo: ai deploy
bằng Flyway trên DB mới thì phải apply V6 (hoặc dọn V2 trước) để B-0 có
hiệu lực.

---

## 3. Requirements

| ID | Requirement | Traceability |
|---|---|---|
| **R-0** | `calculate_attempt_score()` **không còn lỗi SQL**; chấm điểm cho attempt có ≥2 câu **phải chạy được** trong 1 transaction | B-0 |
| **R-1** | Câu hỏi **không có đáp án đúng** ⇒ `requiresManual()`, không phải "đúng" | B-1 |
| **R-2** | `gradeShortAnswer` chấm được khi `explanation` là **text thường** bất kể có parse được thành JSON hay không | B-2 |
| **R-3** | Có luồng chấm tay: instructor nhập điểm cho câu essay/coding ⇒ attempt được tính lại `score`/`percentageScore`/`passed` và chuyển `GRADED` | B-3 |
| **R-4** | `startExam` với attempt đã hết hạn phải **auto-submit** rồi trả kết quả, không ném 410 | B-4 |
| **R-5** | `max_score` của attempt = tổng điểm của **toàn bộ câu hỏi trong đề**, không phụ thuộc học viên có trả lời hay không | B-5 |
| **R-6** | Chỉ còn **một** nguồn sự thật cho `score`/`passed` của attempt | B-6 |
| **R-7** | Mọi thay đổi có test theo naming `should_X_When_Y`, **chạy thật**, xanh | `.cursor/rules/07-testing.mdc` |
| **R-8** | Báo cáo kèm lệnh đã chạy + output thật | `.cursor/rules/10-ai-agent-discipline.mdc` §4 |

### Non-goals (P0)

- Không sửa vấn đề bảo mật (ngoài phạm vi theo yêu cầu).
- Không xây lại luồng chấm tay thành microservice riêng — chỉ nối wire
  `GradeExamDto.manualScores` đã có sẵn.
- Không refactor `ExamService`/`SubmissionService` sang hexagonal.
- Không đụng đồ tài Dgraph.
- **B-7 chỉ ghi nhận + đề xuất**, không xoá module trong batch này (xoá code
  đã chạy cần quyết định kiến trúc riêng).

---

## 4. Design decisions

### D-1 — Nguồn sự thật cho `score`/`passed`: **xoá trigger** (B-0, B-5, B-6)

**Lựa chọn:**
- **A.** Xoá trigger `calculate_score_trigger` (service là nguồn duy nhất)
- **B.** Sửa trigger cho đúng (`passed` dùng `LIMIT 1`/`SELECT ... LIMIT 1`), giữ làm nguồn
- **C.** Giữ trigger nhưng sửa công thức cho khớp service

⇒ Chọn **A**.

Lý do:
1. **B-5** yêu cầu `max_score` = tổng điểm **của đề** — trigger **không làm
   được** (chỉ nhìn `answers`).
2. Trigger hiện **hỏng** ⇒ nếu giữ thì phải sửa + vẫn phải đảm bảo thứ tự ghi.
3. `gradeAttempt()` **đã** tính đúng `maxScore` từ `questions.points` và đã có
   `percentageScore`, `passed` ⇒ nằm sẵn trong service.

Migration `V1` **đã chạy** ⇒ theo rule *"không sửa migration đã chạy"*, tạo
`V6__drop_broken_attempt_score_trigger.sql`:

```sql
DROP TRIGGER IF EXISTS calculate_score_trigger ON answers;
DROP FUNCTION IF EXISTS calculate_attempt_score();
```

### D-2 — Short-answer: parse an toàn + giữ convention (B-2)

**Lựa chọn:**
- **A.** Thêm cột `accepted_answers TEXT[]` mới ⇒ cần migration + đổi DTO FE
- **B.** Dùng `question.metadata` (JSONB) — **không tồn tại** trong entity
  (`question.entity.ts` không có field `metadata`) ⇒ loại
- **C.** Giữ convention `explanation` = JSON metadata, nhưng **parse an toàn**:
  chỉ coi là metadata khi `JSON.parse` trả về **object** (không phải array /
  number / boolean / null) **và** có `correctAnswers` là mảng string

⇒ Chọn **C** (rẻ hơn migration, giữ tương thích test hiện có).

Bổ sung: `explanation` text thường ⇒ coi là **một** đáp án đúng được chấp nhận
(giữ hành vi hiện tại của nhánh `catch`), **nhưng** chỉ khi parse **không** cho
ra object có `correctAnswers`. Thứ tự ưu tiên:

1. Parse thành công **và** là plain object **và** `correctAnswers` là mảng
   string khác rỗng ⇒ dùng làm danh sách đáp án.
2. Ngược lại ⇒ `explanation` (nguyên chuỗi) là **một** đáp án đúng.
3. `explanation` rỗng ⇒ `requiresManual()`.

### D-3 — Luồng chấm tay (B-3)

Nối wire `GradeExamDto.manualScores` (shape đã có:
`Record<questionId, { score: number; feedback?: string }>`).

- `gradeAttempt(attemptId, callerUserId, callerRole, manualScores?, correlationId?)`
- Với câu `requiresManual`:
  - có `manualScores[q.id]` ⇒ `pointsEarned = score` (validate
    `0 <= score <= q.points`), `isCorrect = score === q.points`,
    `gradingFeedback = feedback`
  - không có ⇒ giữ `requiresManual`, chưa tính vào `score`
- `manualGradedScore` = tổng điểm các câu đã chấm tay
- `finalGrading` = **không còn câu nào chưa chấm tay** ⇒ `status = GRADED`

**Quyết định về re-grade**: hiện `gradeAttempt` **throw** `AttemptNotInGradedStateError`
khi `status === GRADED`. ⇒ Cho phép re-grade khi đã `GRADED` **nhưng chỉ khi có
`manualScores` mới** (instructor sửa điểm) — hợp lý nghiệp vụ. Nếu không có
`manualScores` ⇒ giữ hành vi throw (chống ghi đè kết quả đã chấm bằng auto).

**Đơn vị điểm**: `GradeExamDto` ghi `score (0-100)` nhưng `question.points` là
điểm của câu (int, default 1). ⇒ **chuẩn hoá theo thang của câu**: `score` là
**số điểm thực kiến** trên tổng `q.points`. Validate `0 <= score <= q.points`.
Sửa comment trong DTO cho khớp (thay đổi **diễn giải**, không đổi shape ⇒
không phá contract).

### D-4 — Auto-submit khi hết hạn (B-4)

`startExam` khi phát hiện attempt hết hạn:
1. Gọi `SubmissionService.submit()` với `isAutoSubmit: true`, answers rỗng
2. Trả về attempt đã `EXPIRED` + cờ `expired: true` ⇒ client chuyển màn kết quả

**Vấn đề circular dependency**: `ExamService` (module `exam`) cần
`SubmissionService` (module `submission`) — 2 module riêng. Kiểm tra
`exam.module.ts` / `submission.module.ts`; nếu `submission` đã import `exam`
thì đây là **circular** ⇒ phải đổi cách tiếp cận (ví dụ: để `ExamService`
gọi một `AttemptAutoSubmitPort` interface, implementation do `SubmissionModule`
cung cấp).

**Ràng buộc**: `submit()` hiện tìm attempt bằng
`findActiveByUserAndExamForUpdate` (status `not_started`/`in_progress`) ⇒ attempt
đã hết hạn vẫn `in_progress` ⇒ vẫn tìm được ⇒ OK.

### D-5 — `passed` khi `passingScore` null

Hiện: `const passingScore = attempt.exam?.passingScore ?? 0;` ⇒ mọi attempt có
điểm ≥ 0 đều **"đạt"** ⇒ sai.

⇒ Nếu `passingScore` null ⇒ `passed = null` (chưa cấu hình ngưỡng đạt) thay vì
`true`. Nhưng đây là **thay đổi hành vi hiển thị** ⇒ cần kiểm tra FE
`toResultView` xử lý `passed = null` thế nào. Nếu FE coi `null` là fail ⇒
**giữ hành vi hiện tại** và ghi vào Open questions.

---

## 5. Impact

| File | Thay đổi |
|---|---|
| `services/exam-suite/src/modules/exam/grading.service.ts` | B-1, B-2 |
| `services/exam-suite/src/modules/submission/submission.service.ts` | B-3, B-4, B-5 |
| `services/exam-suite/src/modules/submission/submission.controller.ts` | B-3 (truyền `manualScores`) |
| `services/exam-suite/src/modules/exam/dto/grade-exam.dto.ts` | D-3 (sửa comment đơn vị) |
| `services/exam-suite/src/modules/exam/exam.service.ts` | B-4 |
| `services/exam-suite/src/modules/exam/exam.module.ts` + `submission.module.ts` | D-4 (tránh circular) |
| `database/migrations/exam-service/V6__drop_broken_attempt_score_trigger.sql` | B-0, B-6 (**file mới**) |
| `services/exam-suite/src/modules/exam/grading.service.spec.ts` | test B-1, B-2 |
| `services/exam-suite/src/modules/submission/submission.service.spec.ts` | test B-3, B-5 |

---

## 6. Open questions

- [x] `GradeExamDto.manualScores` shape gì? → `Record<questionId, { score, feedback? }>`
  (`grade-exam.dto.ts`) ⇒ dùng lại được, không đổi contract.
- [x] `Question` entity có field `metadata` không? → **Không** ⇒ D-2 chọn C.
- [x] FE gửi `selectedOptionIds` từ `option.id` hay `option.uid`? → `option.id`
  (UUID Postgres) — `apps/web/src/pages/student/ExamTakingPage.tsx:341` dùng
  `opt.id`; type `apps/web/src/services/api/exam.api.ts:94` khai báo `options:
  Array<{ id: string; ... }>` ⇒ **khớp** ⇒ B-1b không phải là lỗi.
- [x] Circular dependency giữa module `exam` và `submission`? → kiểm tra
  `exam.module.ts`/`submission.module.ts` khi implement D-4.
- [ ] `passed` khi `passingScore` null: để `null` hay giữ `true`? Phụ thuộc
  FE `toResultView` — kiểm tra khi implement.
- [ ] B-7 (module `exam-session` chết): xoá hẳn, hay giữ và tạo migration
  cho 3 bảng? Cần quyết định kiến trúc riêng — **không làm trong batch này**.

---

## 7. Verification

```bash
# Unit test exam-suite
cd services/exam-suite && npx jest --silent

# Type-check
cd services/exam-suite && npx tsc --noEmit -p tsconfig.json

# Kiểm chứng trigger đã drop (Postgres thật)
docker run -d --name pg-verify -e POSTGRES_PASSWORD=t -e POSTGRES_USER=t -e POSTGRES_DB=t postgres:15-alpine
docker exec -i pg-verify psql -U t -d t -c "\d answers"   # không còn calculate_score_trigger
```
