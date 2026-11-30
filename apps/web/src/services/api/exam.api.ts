import { apiClient, unwrap, type ApiEnvelope } from '@/config/api.config';

/**
 * Exam flow của exam-suite (NestJS, cổng 9005).
 *
 * Gateway khai `Path=/api/exams/**,/api/attempts/**` kèm `StripPrefix=1`, nên
 * chỉ đoạn `/api` bị cắt và service nhận đúng `/exams/...`, `/attempts/...`
 * như `@Controller('exams')` và `@Controller('attempts')` mong đợi.
 *
 * Lưu ý về phạm vi dữ liệu thật, xem `ExamService.list()`:
 * - INSTRUCTOR: trả về exam do chính họ tạo, truy vấn thật.
 * - STUDENT: trả về mọi exam có `exam_type = 'practice'` (`findPractice()`).
 *   Lọc theo lớp đã ghi danh qua content-service vẫn là TODO trong
 *   exam-suite, nên học viên tạm thời thấy hết bài luyện tập chứ chưa bị
 *   giới hạn theo khoá đã ghi danh; exam `graded`/`certification` không lộ
 *   ra qua nhánh này.
 */

const EXAMS = '/api/exams';
const ATTEMPTS = '/api/attempts';

/** Khớp enum `ExamType` phía NestJS. */
export type ExamType = 'practice' | 'graded' | 'certification';

/** Khớp enum `AttemptStatus` phía NestJS. */
export type AttemptStatus =
  | 'not_started'
  | 'in_progress'
  | 'submitted'
  | 'graded'
  | 'expired'
  | 'cancelled';

/**
 * Khớp entity `Exam`.
 *
 * Entity không có trường lịch thi, trạng thái, số người dự hay số bài chờ
 * chấm — giao diện nào cần mấy số đó thì backend phải bổ sung trước.
 */
export interface Exam {
  id: string;
  courseId: string | null;
  instructorId: string;
  title: string;
  description: string | null;
  examType: ExamType;
  timeLimitMinutes: number | null;
  /** Cột `decimal`, xem ghi chú chuẩn hoá bên dưới. */
  passingScore: number | null;
  maxAttempts: number | null;
  isRandomized: boolean;
  showResults: boolean;
  isProctored: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  version: number;
}

/** Khớp entity `ExamAttempt`. */
export interface ExamAttempt {
  id: string;
  examId: string;
  userId: string;
  status: AttemptStatus;
  startedAt: string | null;
  submittedAt: string | null;
  gradedAt: string | null;
  timeRemainingSeconds: number | null;
  score: number | null;
  maxScore: number | null;
  percentageScore: number | null;
  passed: boolean | null;
  questionIds: string[] | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** Khớp entity `Question`; chỉ khai các trường giao diện làm bài cần tới. */
export interface Question {
  id: string;
  questionText: string;
  questionType: string;
  difficulty: string;
  points: number;
  hint: string | null;
  explanation: string | null;
  estimatedTimeSeconds: number | null;
  topicId: string;
  /** Học viên xem lượt của mình thì backend xoá `isCorrect` khỏi phương án. */
  options?: Array<{ id: string; optionText: string; isCorrect?: boolean; sortOrder?: number }>;
}

export interface StartExamResult {
  attempt: ExamAttempt;
  totalQuestions: number;
  /**
   * True nếu lượt đã hết hạn và backend vừa auto-submit (nộp hộ).
   * Client nên chuyển thẳng sang màn kết quả thay vì vào làm bài.
   */
  expired?: boolean;
}

export interface AttemptDetail {
  attempt: ExamAttempt;
  questions: Question[];
  includeCorrectAnswers: boolean;
}

/**
 * Trình điều khiển `pg` trả cột `numeric`/`decimal` dưới dạng chuỗi để khỏi
 * mất chữ số, và TypeORM giữ nguyên như vậy. Nên `score`, `passingScore`...
 * tới đây có thể là `"7.50"` chứ không phải `7.5`. Ép về số ngay tại tầng
 * client để phía gọi khỏi phải nhớ chuyện này ở từng chỗ dùng.
 */
const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
};

const normalizeExam = (raw: Exam): Exam => ({
  ...raw,
  passingScore: toNumber(raw.passingScore),
});

const normalizeAttempt = (raw: ExamAttempt): ExamAttempt => ({
  ...raw,
  score: toNumber(raw.score),
  maxScore: toNumber(raw.maxScore),
  percentageScore: toNumber(raw.percentageScore),
});

/** `GET /exams` — danh sách exam nhìn thấy được, tuỳ vai trò trong token. */
export async function listExams(): Promise<Exam[]> {
  const exams = await unwrap(apiClient.get<ApiEnvelope<Exam[]>>(EXAMS));
  return exams.map(normalizeExam);
}

/** `GET /exams/:id` — chi tiết exam, không kèm đáp án đúng. */
export async function getExam(id: string): Promise<Exam> {
  return normalizeExam(await unwrap(apiClient.get<ApiEnvelope<Exam>>(`${EXAMS}/${id}`)));
}

/**
 * `POST /exams/:id/start` — bắt đầu làm bài (chỉ STUDENT).
 *
 * Gọi lại khi đang có lượt làm dở thì service trả về chính lượt đó chứ không
 * tạo lượt mới, nên phía gọi dùng được như thao tác "vào làm tiếp".
 */
export async function startExam(id: string): Promise<StartExamResult> {
  const result = await unwrap(
    apiClient.post<ApiEnvelope<StartExamResult>>(`${EXAMS}/${id}/start`, {}),
  );
  return { ...result, attempt: normalizeAttempt(result.attempt) };
}

/** `GET /attempts` — các lượt làm bài của người đang đăng nhập. */
export async function listAttempts(): Promise<ExamAttempt[]> {
  const attempts = await unwrap(apiClient.get<ApiEnvelope<ExamAttempt[]>>(ATTEMPTS));
  return attempts.map(normalizeAttempt);
}

/** `GET /attempts/:id` — chi tiết lượt làm kèm bộ câu hỏi đã chốt. */
export async function getAttempt(id: string): Promise<AttemptDetail> {
  const detail = await unwrap(apiClient.get<ApiEnvelope<AttemptDetail>>(`${ATTEMPTS}/${id}`));
  return { ...detail, attempt: normalizeAttempt(detail.attempt) };
}

/** `POST /attempts/:id/cancel` — huỷ lượt làm, chỉ trước khi nộp. */
export async function cancelAttempt(id: string): Promise<ExamAttempt> {
  return normalizeAttempt(
    await unwrap(apiClient.post<ApiEnvelope<ExamAttempt>>(`${ATTEMPTS}/${id}/cancel`, {})),
  );
}

/**
 * Hình dạng mà bảng danh sách bài thi của học viên thật sự đọc tới.
 *
 * Không phải bản sao của `StudentExam` cũ: những trường mock từng có mà API
 * không cung cấp (tên khoá học, hạn nộp, số câu hỏi) đã bỏ hẳn thay vì điền
 * giá trị giả.
 */
export interface StudentExamView {
  id: string;
  title: string;
  examType: ExamType;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  attempts: number;
  bestScore: number | null;
  status: 'available' | 'in_progress' | 'completed';
}

export interface ResultView {
  attemptId: string;
  examId: string;
  examTitle: string | null;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  percentageScore: number | null;
  passed: boolean | null;
  questionCount: number | null;
  timeLimitMinutes: number | null;
}

/**
 * `Exam` không mang trạng thái của người học, nên trạng thái và điểm cao nhất
 * phải suy từ danh sách lượt làm bài. Nhận cả danh sách rồi lọc tại đây để
 * phía gọi khỏi lặp lại phép lọc ở từng chỗ dùng.
 */
export function toStudentExamView(exam: Exam, attempts: ExamAttempt[]): StudentExamView {
  const mine = attempts.filter(a => a.examId === exam.id);
  // `cancelled` và `expired` không phải là đã hoàn thành — chỉ `submitted` và
  // `graded` mới tính. Nếu không, huỷ một lượt làm bài sẽ khoá exam ở trạng
  // thái "completed" vĩnh viễn (nút hành động đổi thành "Xem kết quả", exam
  // biến mất khỏi "Bài thi sắp tới") dù người học chưa từng nộp bài nào.
  const completed = mine.filter(a => a.status === 'submitted' || a.status === 'graded');
  const scored = completed.map(a => a.percentageScore).filter((s): s is number => s !== null);
  const status = mine.some(a => a.status === 'in_progress')
    ? 'in_progress'
    : completed.length > 0
      ? 'completed'
      : 'available';

  return {
    id: exam.id,
    title: exam.title,
    examType: exam.examType,
    timeLimitMinutes: exam.timeLimitMinutes,
    maxAttempts: exam.maxAttempts,
    attempts: completed.length,
    bestScore: scored.length > 0 ? Math.max(...scored) : null,
    status,
  };
}

/** `exam` là tuỳ chọn vì trang kết quả nạp tiêu đề bằng lời gọi riêng. */
export function toResultView(attempt: ExamAttempt, exam?: Exam): ResultView {
  return {
    attemptId: attempt.id,
    examId: attempt.examId,
    examTitle: exam?.title ?? null,
    submittedAt: attempt.submittedAt,
    score: attempt.score,
    maxScore: attempt.maxScore,
    percentageScore: attempt.percentageScore,
    passed: attempt.passed,
    questionCount: attempt.questionIds?.length ?? null,
    timeLimitMinutes: exam?.timeLimitMinutes ?? null,
  };
}

// ---------------------------------------------------------------------------
// Nộp bài và chấm bài — `SubmissionController` (`exams/:examId/submissions`)
// ---------------------------------------------------------------------------

/** Khớp `AnswerSubmissionDto`: câu trắc nghiệm gửi id phương án, câu tự luận gửi văn bản. */
export interface AnswerSubmission {
  questionId: string;
  answerText?: string;
  selectedOptionIds?: string[];
}

export interface SubmitExamResult {
  attemptId: string;
  submittedAt: string;
  autoSubmitted: boolean;
}

export interface GradeResult {
  score: number;
  maxScore: number;
  percentageScore: number;
  passed: boolean;
  autoGradedCount: number;
  manualGradedCount: number;
  finalGrading: boolean;
}

/**
 * `POST /exams/:examId/submissions` — nộp lượt đang làm của người đăng nhập.
 *
 * Lưu ý phía backend: `SubmissionController` không gắn `@UseGuards(JwtAuthGuard)`
 * như `ExamController`, nên `@UserId()` chỉ có giá trị khi có guard nào khác
 * gắn `request.user`. Nếu service trả "No active attempt ... user=undefined"
 * thì lỗi nằm ở controller đó, không phải ở payload này.
 */
export async function submitExam(
  examId: string,
  answers: AnswerSubmission[],
  isAutoSubmit = false,
): Promise<SubmitExamResult> {
  return unwrap(
    apiClient.post<ApiEnvelope<SubmitExamResult>>(`${EXAMS}/${examId}/submissions`, {
      answers,
      isAutoSubmit,
    }),
  );
}

/**
 * `POST /exams/:examId/submissions/:attemptId/grade` — chấm tự động phần trắc
 * nghiệm. Controller bỏ qua `manualScores` trong body (`void body`), nên chưa
 * có cách nhập điểm tay qua API này.
 */
export async function gradeAttempt(examId: string, attemptId: string): Promise<GradeResult> {
  const raw = await unwrap(
    apiClient.post<ApiEnvelope<GradeResult>>(
      `${EXAMS}/${examId}/submissions/${attemptId}/grade`,
      {},
    ),
  );
  return {
    ...raw,
    score: toNumber(raw.score) ?? 0,
    maxScore: toNumber(raw.maxScore) ?? 0,
    percentageScore: toNumber(raw.percentageScore) ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Giám sát của admin và hàng đợi chấm — nhánh `feature/exam-admin-oversight`
// ---------------------------------------------------------------------------

/** Khớp `AdminExamRow`. Chỉ có id khoá học / giảng viên, không có tên. */
export interface AdminExamRow {
  id: string;
  title: string;
  courseId: string | null;
  instructorId: string;
  examType: ExamType;
  timeLimitMinutes: number | null;
  passingScore: number | null;
  participants: number;
  gradedAttempts: number;
  /** Phần trăm, null khi chưa chấm xong bài nào. */
  avgScore: number | null;
  createdAt: string;
}

/**
 * Khớp `AdminExamStats`. Không có ô "đáng ngờ": vi phạm giám thị chỉ nằm
 * trong Redis theo từng phiên, backend không gộp được.
 */
export interface AdminExamStats {
  totalExams: number;
  totalAttempts: number;
  inProgress: number;
  awaitingGrading: number;
  graded: number;
  passed: number;
  passRate: number | null;
  avgScore: number | null;
}

/** Khớp `GradingQueueItem`. Chỉ có `userId`, không có tên học viên. */
export interface GradingQueueItem {
  attemptId: string;
  examId: string;
  userId: string;
  submittedAt: string | null;
  waitingSeconds: number | null;
  score: number | null;
  maxScore: number | null;
}

/** Khớp `GradingQueueStats`. */
export interface GradingQueueStats {
  pending: number;
  graded: number;
  oldestPendingSubmittedAt: string | null;
}

/** `GET /exams/admin/overview` — chỉ ADMIN. */
export async function getAdminOverview(): Promise<AdminExamRow[]> {
  const rows = await unwrap(apiClient.get<ApiEnvelope<AdminExamRow[]>>(`${EXAMS}/admin/overview`));
  return rows.map(row => ({
    ...row,
    passingScore: toNumber(row.passingScore),
    avgScore: toNumber(row.avgScore),
  }));
}

/** `GET /exams/admin/stats` — chỉ ADMIN. */
export async function getAdminStats(): Promise<AdminExamStats> {
  const stats = await unwrap(apiClient.get<ApiEnvelope<AdminExamStats>>(`${EXAMS}/admin/stats`));
  return { ...stats, passRate: toNumber(stats.passRate), avgScore: toNumber(stats.avgScore) };
}

/**
 * `GET /exams/grading/queue` — bài đã nộp còn chờ chấm, cũ nhất trước.
 * Giảng viên chỉ thấy bài của đề mình tạo; admin thấy toàn bộ.
 */
export async function getGradingQueue(limit = 50): Promise<GradingQueueItem[]> {
  const items = await unwrap(
    apiClient.get<ApiEnvelope<GradingQueueItem[]>>(`${EXAMS}/grading/queue`, { params: { limit } }),
  );
  return items.map(item => ({
    ...item,
    score: toNumber(item.score),
    maxScore: toNumber(item.maxScore),
  }));
}

/** `GET /exams/grading/stats`. */
export function getGradingStats(): Promise<GradingQueueStats> {
  return unwrap(apiClient.get<ApiEnvelope<GradingQueueStats>>(`${EXAMS}/grading/stats`));
}

/*
 * Không bọc `/api/v1/exam-attempts/**` (exam-session): controller đó chỉ gắn
 * `DevAuthBypassGuard`, guard này trả `false` khi `DEV_AUTH_BYPASS` khác
 * `'true'`, nên mọi request mang JWT thật đều bị 403. Lưu đáp án từng câu và
 * báo cáo giám thị chỉ dùng được sau khi controller đó đổi sang JwtAuthGuard.
 */

export const examApi = {
  listExams,
  getExam,
  startExam,
  listAttempts,
  getAttempt,
  cancelAttempt,
  submitExam,
  gradeAttempt,
  getAdminOverview,
  getAdminStats,
  getGradingQueue,
  getGradingStats,
  toStudentExamView,
  toResultView,
};
