# Known issue — Trigger `calculate_attempt_score()` hỏng SQL, làm hỏng toàn bộ transaction chấm điểm

- **Ngày phát hiện:** 2026-11-18
- **Mức độ:** 🔴 Blocker
- **Dịch vụ:** `exam-suite`
- **Đã sửa:** `database/migrations/exam-service/V6__drop_broken_attempt_score_trigger.sql`
- **Spec:** `docs/03-development/specs/2026-11-18-exam-grading-business-logic-fixes-spec.md` §2 B-0 / §4 D-1
- **Plan:** `docs/03-development/plans/2026-11-18-exam-grading-business-logic-fixes.md` T-1

---

## Triệu chứng

Trigger `calculate_score_trigger` (`AFTER UPDATE OF points_earned ON answers`)
ném lỗi SQL khi attempt có **từ 2 câu đã chấm trở lên** — tức là **mọi đề
thi thực tế**.

```
ERROR:  more than one row returned by a subquery used as an expression
CONTEXT:  SQL statement "UPDATE exam_attempts SET ..."
PL/pgSQL function calculate_attempt_score() line 3 at SQL statement
```

## Nguyên nhân

`database/migrations/exam-service/V1__init_schema.sql:230-253`:

```sql
passed = (SELECT percentage_score >= (SELECT passing_score FROM exams WHERE id = (...))
           FROM answers WHERE attempt_id = NEW.attempt_id)
```

Subquery ngoài cùng có `FROM answers WHERE attempt_id = ...` ⇒ trả **một dòng
cho mỗi answer** của attempt. PostgreSQL yêu cầu subquery dùng như biểu
thức phải trả **đúng 1 dòng**.

## Hậu quả

`SubmissionService.gradeAttempt()` chạy trong transaction:

```typescript
await em.save(Answer, answersToUpdate);   // ← UPDATE answers ⇒ trigger bắn ⇒ LỖI
...
await em.save(ExamAttempt, lockedAttempt); // ← không bao giờ chạy được
```

⇒ Lỗi SQL **rollback toàn bộ transaction** ⇒ attempt **không bao giờ** có
`score`/`passed` và **không bao giờ** chuyển sang `status = GRADED`.

⇒ Học viên nộp bài xong không bao giờ thấy điểm.

## Đã kiểm chứng

Trên PostgreSQL 15.19 (container `postgres:15-alpine`), copy nguyên văn
function từ V1:

| Case | Kết quả |
|---|---|
| attempt có **1** answer | ✅ chạy được (`score=40, max_score=40, percentage=100`) |
| attempt có **2** answers | ❌ `ERROR: more than one row returned...` ⇒ transaction aborted, attempt vẫn `score=NULL` |

Sau khi apply V6: `UPDATE points_earned` trên 2 answers chạy thành công
(`UPDATE 1` / `UPDATE 1`), attempt giữ `score = NULL` — đúng, vì **service**
mới là nguồn sự thật.

## Vì sao lỗi này lọt qua test

Đề thi có **1 câu** thì trigger chạy được. Test/fixture với dữ liệu nhỏ
không bắt được. Nó chỉ lộ ra khi đề có **≥ 2 câu đã chấm**.

## Lỗi nghiệp vụ thứ hai trong cùng trigger

```sql
max_score = (SELECT COALESCE(SUM(max_points), 0) FROM answers WHERE attempt_id = ...)
```

`answers` chỉ có dòng cho câu **học viên đã trả lời** ⇒ câu bị bỏ trống không
được cộng vào mẫu số ⇒ **phần trăm điểm bị thổi phồng**.

Ví dụ: đề 100đ (40 + 40 + 20), học viên đúng câu 1 (40đ) và bỏ trống câu 3
⇒ `SUM(max_points)` = 80 ⇒ `40/80 = 50%` thay vì `40/100 = 40%`.

Ngoài ra `passed` đọc `percentage_score` của attempt **đang được UPDATE** ⇒
đọc giá trị **cũ** ⇒ so sánh sai.

## Cách sửa

Xoá trigger + function. `SubmissionService.gradeAttempt()` đã tính đúng
`maxScore` từ `questions.points` (tổng điểm của **toàn bộ câu hỏi trong đề**)
và `score`/`percentageScore`/`passed` ⇒ **service là nguồn sự thật duy nhất**.

```sql
-- V6__drop_broken_attempt_score_trigger.sql
DROP TRIGGER IF EXISTS calculate_score_trigger ON answers;
DROP FUNCTION IF EXISTS calculate_attempt_score();
```

Trigger **không thể** tính đúng `max_score` vì nó chỉ nhìn `answers`, không biết
đề có bao nhiêu câu.

## ⚠️ Lưu ý khi deploy

Trigger được tạo trong **V1** đã chạy ở môi trường dev/staging ⇒ không sửa V1
(theo quy tắc "không sửa migration đã chạy"), tạo V6 mới.

**V6 sẽ KHÔNG chạy trên database trống** vì chuỗi migration `exam-service`
đang dừng ở V2:

```
--- V1 ---  (OK)
--- V2 ---  ERROR:  column "topic_id" does not exist
--- V3 ---  (không chạy tới)
```

Nguyên nhân: V1 và V2 cùng định nghĩa bảng `questions` với 2 bộ cột khác nhau.
Chi tiết: `docs/04-operations/known-issues/exam-service-migration-drift.md`.

⇒ **Khi deploy, apply V6 trực tiếp** (`psql -f V6__drop_broken_attempt_score_trigger.sql`)
hoặc dọn V2 trước. Nếu không, trigger hỏng vẫn còn trong DB.

## Lịch sử

Trigger hỏng từ commit đầu tiên `ecd8a1e` ("setup enviroment", 2026-08-18).
`git log --follow database/migrations/exam-service/V1__init_schema.sql` xác nhận
file chỉ có **1 commit**, chưa từng được sửa.
