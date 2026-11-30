import { GradingService } from './grading.service';
import { Question, QuestionOption } from '../question-bank/entities/question.entity';
import { QuestionType, Difficulty } from '@ioes/common-node';

/**
 * Helper tạo Question với options cho test.
 */
function makeQuestion(
  type: QuestionType,
  options: Array<{ id: string; isCorrect: boolean; optionText?: string }>,
  extra: Partial<Question> = {},
): Question {
  const q = new Question();
  q.id = 'q1';
  q.questionType = type;
  q.questionText = 'Test question';
  q.difficulty = Difficulty.MEDIUM;
  q.points = 10;
  q.explanation = undefined;
  q.options = options.map(
    (o) =>
      Object.assign(new QuestionOption(), {
        id: o.id,
        questionId: 'q1',
        isCorrect: o.isCorrect,
        optionText: o.optionText ?? `Option ${o.id}`,
        sortOrder: 0,
      }),
  );
  Object.assign(q, extra);
  return q;
}

describe('GradingService - Auto-grade', () => {
  let service: GradingService;

  beforeEach(() => {
    service = new GradingService();
  });

  describe('MCQ (MULTIPLE_CHOICE)', () => {
    it('should_gradeCorrect_When_correctOptionSelected', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'opt1', isCorrect: false },
        { id: 'opt2', isCorrect: true },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['opt2'] });

      expect(result.isCorrect).toBe(true);
      expect(result.pointsEarned).toBe(10);
      expect(result.requiresManual).toBe(false);
    });

    it('should_gradeIncorrect_When_wrongOptionSelected', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'opt1', isCorrect: false },
        { id: 'opt2', isCorrect: true },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['opt1'] });

      expect(result.isCorrect).toBe(false);
      expect(result.pointsEarned).toBe(0);
    });

    it('should_gradeIncorrect_When_noSelection', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'opt1', isCorrect: false },
        { id: 'opt2', isCorrect: true },
      ]);

      const result = service.autoGrade(q, {});

      expect(result.isCorrect).toBe(false);
      expect(result.pointsEarned).toBe(0);
    });
  });

  describe('MultiSelect (MULTIPLE_SELECT)', () => {
    it('should_gradeCorrect_When_allCorrectOptionsSelected', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: true },
        { id: 'b', isCorrect: true },
        { id: 'c', isCorrect: false },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['a', 'b'] });

      expect(result.isCorrect).toBe(true);
      expect(result.pointsEarned).toBe(10);
    });

    it('should_gradeIncorrect_When_missingOne', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: true },
        { id: 'b', isCorrect: true },
        { id: 'c', isCorrect: false },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['a'] });

      expect(result.isCorrect).toBe(false);
    });

    it('should_gradeIncorrect_When_extraSelected', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: true },
        { id: 'c', isCorrect: false },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['a', 'c'] });

      expect(result.isCorrect).toBe(false);
    });

    it('should_gradeCorrect_When_orderDiffers', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: true },
        { id: 'b', isCorrect: true },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['b', 'a'] });

      expect(result.isCorrect).toBe(true);
    });

    // SPEC 2026-11-18 §2 B-1: câu hỏi không có đáp án đúng là CẤU HÌNH SAI.
    // Trước đây tập rỗng == tập rỗng ⇒ isCorrect=true ⇒ học viên không
    // chọn gì cũng nhận điểm đầy cho câu đó.
    it('should_requireManual_When_noCorrectOptionConfigured', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: false },
        { id: 'b', isCorrect: false },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: [] });

      expect(result.requiresManual).toBe(true);
      expect(result.isCorrect).toBe(null);
      expect(result.pointsEarned).toBe(null);
    });

    it('should_requireManual_When_noCorrectOptionAndNoAnswer', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_SELECT, [
        { id: 'a', isCorrect: false },
      ]);

      const result = service.autoGrade(q, {});

      expect(result.requiresManual).toBe(true);
      expect(result.pointsEarned).toBe(null);
    });
  });

  describe('MCQ fallback sang multi-select (B-1)', () => {
    it('should_requireManual_When_mcqHasNoCorrectOption', () => {
      // MCQ cấu hình thiếu đáp án đúng ⇒ fallback sang gradeMultipleSelect
      // ⇒ không được coi là "đúng".
      const q = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'a', isCorrect: false },
        { id: 'b', isCorrect: false },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: [] });

      expect(result.requiresManual).toBe(true);
      expect(result.pointsEarned).toBe(null);
    });

    it('should_gradeAsMultiSelect_When_mcqHasTwoCorrectOptions', () => {
      const q = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'a', isCorrect: true },
        { id: 'b', isCorrect: true },
      ]);

      const result = service.autoGrade(q, { selectedOptionIds: ['a', 'b'] });

      expect(result.isCorrect).toBe(true);
      expect(result.pointsEarned).toBe(10);
    });
  });

  describe('True/False', () => {
    it('should_gradeCorrect_When_answerTrue', () => {
      const q = makeQuestion(QuestionType.TRUE_FALSE, [
        { id: 't', isCorrect: true, optionText: 'True' },
        { id: 'f', isCorrect: false, optionText: 'False' },
      ]);

      const result = service.autoGrade(q, { answerText: 'true' });

      expect(result.isCorrect).toBe(true);
    });

    it('should_gradeCorrect_When_viAnswer', () => {
      const q = makeQuestion(QuestionType.TRUE_FALSE, [
        { id: 'd', isCorrect: true, optionText: 'Đúng' },
        { id: 's', isCorrect: false, optionText: 'Sai' },
      ]);

      const result = service.autoGrade(q, { answerText: 'Đúng' });

      expect(result.isCorrect).toBe(true);
    });

    it('should_gradeIncorrect_When_wrongValue', () => {
      const q = makeQuestion(QuestionType.TRUE_FALSE, [
        { id: 't', isCorrect: true, optionText: 'True' },
        { id: 'f', isCorrect: false, optionText: 'False' },
      ]);

      const result = service.autoGrade(q, { answerText: 'false' });

      expect(result.isCorrect).toBe(false);
    });
  });

  describe('ShortAnswer', () => {
    it('should_gradeCorrect_When_matchesAcceptedAnswer', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: JSON.stringify({ correctAnswers: ['Paris', 'paris'] }),
      });

      const result = service.autoGrade(q, { answerText: 'PARIS' });

      expect(result.isCorrect).toBe(true);
    });

    it('should_gradeIncorrect_When_noMatch', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: JSON.stringify({ correctAnswers: ['Paris'] }),
      });

      const result = service.autoGrade(q, { answerText: 'London' });

      expect(result.isCorrect).toBe(false);
    });

    it('should_requireManual_When_noAcceptedAnswers', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: undefined,
      });

      const result = service.autoGrade(q, { answerText: 'Paris' });

      expect(result.requiresManual).toBe(true);
    });

    // SPEC 2026-11-18 §2 B-2: `explanation` là TEXT dùng để hiển thị cho
    // học viên. Nếu nội dung tình cờ là JSON hợp lệ ("42", "true", "[1,2]")
    // thì JSON.parse KHÔNG ném lỗi ⇒ accepted = [] ⇒ câu treo chờ chấm tay.
    it('should_gradeCorrect_When_explanationIsNumericText', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: '42',
      });

      const result = service.autoGrade(q, { answerText: '42' });

      expect(result.requiresManual).toBe(false);
      expect(result.isCorrect).toBe(true);
      expect(result.pointsEarned).toBe(10);
    });

    it('should_gradeCorrect_When_explanationIsBooleanText', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: 'true',
      });

      const result = service.autoGrade(q, { answerText: 'true' });

      expect(result.requiresManual).toBe(false);
      expect(result.isCorrect).toBe(true);
    });

    it('should_gradeCorrect_When_explanationIsArrayJson', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: '[1,2]',
      });

      const result = service.autoGrade(q, { answerText: '[1,2]' });

      expect(result.requiresManual).toBe(false);
      expect(result.isCorrect).toBe(true);
    });

    it('should_gradeCorrect_When_explanationIsPlainText', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: 'Hà Nội',
      });

      const result = service.autoGrade(q, { answerText: 'hà nội' });

      expect(result.requiresManual).toBe(false);
      expect(result.isCorrect).toBe(true);
    });

    // SPEC 2026-11-18 R-1: không có đáp án đúng ⇒ chấm tay (luồng chấm tay
    // đã có từ B-3 nên câu không bị treo). Coi chuỗi JSON metadata là đáp án
    // sẽ chấm sai 0 điểm mọi học sinh.
    it.each([
      ['correctAnswers rỗng', JSON.stringify({ correctAnswers: [] })],
      ['thiếu correctAnswers', JSON.stringify({ note: 'see rubric' })],
      ['correctAnswers toàn chuỗi rỗng', JSON.stringify({ correctAnswers: ['', '  '] })],
      ['correctAnswers không phải mảng', JSON.stringify({ correctAnswers: 'Paris' })],
    ])('should_requireManual_When_metadataObjectHasNoAnswers (%s)', (_label, explanation) => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], { explanation });

      const result = service.autoGrade(q, { answerText: 'Paris' });

      expect(result.requiresManual).toBe(true);
      expect(result.pointsEarned).toBeNull();
    });

    it('should_useCorrectAnswersList_When_explanationIsMetadataObject', () => {
      const q = makeQuestion(QuestionType.SHORT_ANSWER, [], {
        explanation: JSON.stringify({ correctAnswers: ['Paris', 'London'] }),
      });

      const result = service.autoGrade(q, { answerText: 'London' });

      expect(result.requiresManual).toBe(false);
      expect(result.isCorrect).toBe(true);
    });
  });

  describe('Manual grading', () => {
    it('should_requireManual_When_essay', () => {
      const q = makeQuestion(QuestionType.ESSAY, []);

      const result = service.autoGrade(q, { answerText: 'Long essay...' });

      expect(result.requiresManual).toBe(true);
      expect(result.isCorrect).toBe(null);
    });

    it('should_requireManual_When_coding', () => {
      const q = makeQuestion(QuestionType.CODING, []);

      const result = service.autoGrade(q, { answerText: 'console.log()' });

      expect(result.requiresManual).toBe(true);
    });
  });

  describe('summarize()', () => {
    it('should_calculateCorrectTotals_When_mixAutoAndManual', () => {
      const mcq = makeQuestion(QuestionType.MULTIPLE_CHOICE, [
        { id: 'a', isCorrect: true },
      ]);
      const essay = makeQuestion(QuestionType.ESSAY, []);

      const grades = [
        { question: mcq, result: service.autoGrade(mcq, { selectedOptionIds: ['a'] }) },
        { question: essay, result: service.autoGrade(essay, { answerText: 'x' }) },
      ];

      const summary = service.summarize(grades);

      expect(summary.autoGradedCount).toBe(1);
      expect(summary.manualGradedCount).toBe(1);
      expect(summary.autoGradedScore).toBe(10);
      expect(summary.maxScore).toBe(20);
    });
  });
});
