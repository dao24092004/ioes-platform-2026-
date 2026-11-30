import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, EntityManager } from 'typeorm';
import { SubmissionService } from './submission.service';
import { AttemptRepository } from '../exam/repositories/attempt.repository';
import { ExamRepository } from '../exam/repositories/exam.repository';
import { GradingService } from '../exam/grading.service';
import { ExamEventsPublisher } from '../exam-events/exam-events.publisher';
import { ExamAttempt, AttemptStatus } from '../exam/entities/exam-attempt.entity';
import { Answer } from '../exam/entities/answer.entity';
import { AnswerSnapshot } from '../exam/entities/answer-snapshot.entity';
import { Question } from '../question-bank/entities/question.entity';
import { QuestionType, Difficulty } from '@ioes/common-node';
import { InvalidManualScoreError } from '../exam/errors/exam.errors';

/**
 * Test SubmissionService — luồng submit + grade.
 *
 * Mock toàn bộ persistence layer; chỉ test orchestration + business rules.
 */
describe('SubmissionService', () => {
  let service: SubmissionService;
  let attemptRepo: jest.Mocked<AttemptRepository>;
  let examRepo: jest.Mocked<ExamRepository>;
  let gradingService: jest.Mocked<GradingService>;
  let eventsPublisher: jest.Mocked<ExamEventsPublisher>;
  let dataSource: jest.Mocked<DataSource>;
  let em: any;

  const activeAttempt = {
    id: 'att-1',
    examId: 'exam-1',
    userId: 'user-1',
    status: AttemptStatus.IN_PROGRESS,
    questionIds: ['q1', 'q2'],
    startedAt: new Date(Date.now() - 60_000),
    isActive: () => true,
  } as unknown as ExamAttempt;

  const sampleExam = {
    id: 'exam-1',
    instructorId: 'instr-1',
    timeLimitMinutes: 60,
    passingScore: 50,
  } as any;

  beforeEach(async () => {
    em = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_e: any, data: any) => data),
      save: jest.fn(async (_e: any, data: any) => data),
      createQueryBuilder: jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };

    attemptRepo = {
      findActiveByUserAndExamForUpdate: jest.fn(),
      findByIdForUpdate: jest.fn(),
    } as any;

    examRepo = {
      findByIdInTx: jest.fn(),
    } as any;

    gradingService = {
      autoGrade: jest.fn(),
      summarize: jest.fn(),
    } as any;

    eventsPublisher = {
      publishSubmittedInTx: jest.fn(),
      publishGradedInTx: jest.fn(),
    } as any;

    dataSource = {
      transaction: jest.fn(async (cb: any) => cb(em)),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubmissionService,
        { provide: DataSource, useValue: dataSource },
        { provide: AttemptRepository, useValue: attemptRepo },
        { provide: ExamRepository, useValue: examRepo },
        { provide: GradingService, useValue: gradingService },
        { provide: ExamEventsPublisher, useValue: eventsPublisher },
      ],
    }).compile();

    service = module.get<SubmissionService>(SubmissionService);
  });

  describe('submit()', () => {
    it('should_throw_When_noActiveAttempt', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(null);

      await expect(
        service.submit('exam-1', 'user-1', { answers: [] } as any),
      ).rejects.toThrow(/No active attempt/);
    });

    it('should_throw_When_userNotOwner', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue({
        ...activeAttempt,
        userId: 'other-user',
      } as ExamAttempt);

      await expect(
        service.submit('exam-1', 'user-1', { answers: [] } as any),
      ).rejects.toThrow();
    });

    it('should_throw_When_attemptNotActive', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue({
        ...activeAttempt,
        status: AttemptStatus.SUBMITTED,
        isActive: () => false,
      } as ExamAttempt);

      await expect(
        service.submit('exam-1', 'user-1', { answers: [] } as any),
      ).rejects.toThrow();
    });

    it('should_markSubmitted_When_submitSucceeds', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      const result = await service.submit('exam-1', 'user-1', {
        answers: [{ questionId: 'q1', answerText: 'A' }],
      } as any);

      expect(result.data?.attemptId).toBe('att-1');
      expect(result.data?.autoSubmitted).toBe(false);
    });

    it('should_publishSubmittedEvent_When_submitSucceeds', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      await service.submit('exam-1', 'user-1', {
        answers: [{ questionId: 'q1', answerText: 'A' }],
      } as any);

      expect(eventsPublisher.publishSubmittedInTx).toHaveBeenCalled();
    });

    it('should_ignoreAnswers_When_questionNotInAttempt', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      await service.submit('exam-1', 'user-1', {
        answers: [{ questionId: 'not-in-attempt', answerText: 'X' }],
      } as any);

      // Không có answer nào được persist (em.find không được gọi vì
      // questionIds rỗng sau khi filter)
      expect(em.find).not.toHaveBeenCalled();
    });

    it('should_markExpired_When_timeLimitExceeded', async () => {
      const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue({
        ...activeAttempt,
        startedAt: longAgo,
      } as ExamAttempt);
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      const result = await service.submit('exam-1', 'user-1', {
        answers: [{ questionId: 'q1', answerText: 'A' }],
      } as any);

      expect(result.data?.autoSubmitted).toBe(true);
    });

    it('should_markExpired_When_isAutoSubmitFlagSet', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      const result = await service.submit('exam-1', 'user-1', {
        answers: [],
        isAutoSubmit: true,
      } as any);

      expect(result.data?.autoSubmitted).toBe(true);
    });

    it('should_saveSnapshot_When_submitSucceeds', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      await service.submit('exam-1', 'user-1', {
        answers: [{ questionId: 'q1', answerText: 'A' }],
      } as any);

      expect(em.create).toHaveBeenCalledWith(
        AnswerSnapshot,
        expect.objectContaining({ attemptId: 'att-1' }),
      );
    });

    it('should_supportRawAnswersMap_When_answersArrayAbsent', async () => {
      attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(
        activeAttempt,
      );
      examRepo.findByIdInTx.mockResolvedValue(sampleExam);

      await service.submit('exam-1', 'user-1', {
        rawAnswers: { q1: 'A', q2: ['opt1', 'opt2'] },
      } as any);

      expect(em.find).toHaveBeenCalledWith(
        Answer,
        expect.objectContaining({
          where: expect.objectContaining({ attemptId: 'att-1' }),
        }),
      );
    });
  });

  describe('gradeAttempt()', () => {
    // Factory: em.save() mutate chính object attempt → nếu dùng const dùng
    // chung, status đổi sang GRADED ở test trước làm test sau fail.
    const makeGradedAttempt = (): ExamAttempt =>
      ({
        id: 'att-1',
        examId: 'exam-1',
        userId: 'user-1',
        status: AttemptStatus.SUBMITTED,
        questionIds: ['q1'],
        exam: sampleExam,
      } as unknown as ExamAttempt);

    beforeEach(() => {
      attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
    });

    it('should_throw_When_attemptNotFound', async () => {
      em.findOne.mockResolvedValue(null);

      await expect(
        service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR'),
      ).rejects.toThrow();
    });

    it('should_throwForbidden_When_callerNotAdminNorInstructor', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());

      await expect(
        service.gradeAttempt('att-1', 'student-1', 'STUDENT'),
      ).rejects.toThrow(/Forbidden/);
    });

    it('should_throwForbidden_When_instructorOfDifferentExam', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());

      await expect(
        service.gradeAttempt('att-1', 'other-instructor', 'INSTRUCTOR'),
      ).rejects.toThrow(/not the instructor/);
    });

    it('should_throw_When_alreadyGraded', async () => {
      em.findOne.mockResolvedValue({
        ...makeGradedAttempt(),
        status: AttemptStatus.GRADED,
      } as unknown as ExamAttempt);

      await expect(
        service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR'),
      ).rejects.toThrow();
    });

    it('should_throw_When_noQuestionsToGrade', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue({
        ...makeGradedAttempt(),
        questionIds: [],
      } as unknown as ExamAttempt);

      await expect(
        service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR'),
      ).rejects.toThrow(/No questions to grade/);
    });

    it('should_allowAdmin_When_callerIsAdmin', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue({
        ...makeGradedAttempt(),
        questionIds: [],
      } as unknown as ExamAttempt);

      await expect(
        service.gradeAttempt('att-1', 'admin-1', 'ADMIN'),
      ).rejects.toThrow(/No questions to grade/);
    });

    it('should_computeScore_When_allAutoGraded', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
      em.createQueryBuilder = jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeQuestion('q1', QuestionType.MULTIPLE_CHOICE, 10),
        ]),
      }));
      em.find.mockResolvedValue([
        { questionId: 'q1', answerText: 'A', selectedOptionIds: ['opt1'] },
      ]);
      gradingService.autoGrade.mockReturnValue({
        isCorrect: true,
        pointsEarned: 10,
        requiresManual: false,
      });

      const result = await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

      expect(result.data?.score).toBe(10);
      expect(result.data?.maxScore).toBe(10);
      expect(result.data?.percentageScore).toBe(100);
      expect(result.data?.passed).toBe(true);
      expect(result.data?.autoGradedCount).toBe(1);
      expect(result.data?.finalGrading).toBe(true);
    });

    it('should_notBeFinal_When_manualGradingPending', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
      em.createQueryBuilder = jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeQuestion('q1', QuestionType.ESSAY, 10),
        ]),
      }));
      em.find.mockResolvedValue([
        { questionId: 'q1', answerText: 'long essay', selectedOptionIds: [] },
      ]);
      gradingService.autoGrade.mockReturnValue({
        isCorrect: null,
        pointsEarned: null,
        requiresManual: true,
      });

      const result = await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

      expect(result.data?.manualGradedCount).toBe(1);
      expect(result.data?.finalGrading).toBe(false);
    });

    it('should_publishGradedEvent_When_gradingCompletes', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
      em.createQueryBuilder = jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeQuestion('q1', QuestionType.MULTIPLE_CHOICE, 10),
        ]),
      }));
      em.find.mockResolvedValue([
        { questionId: 'q1', answerText: 'A', selectedOptionIds: ['opt1'] },
      ]);
      gradingService.autoGrade.mockReturnValue({
        isCorrect: true,
        pointsEarned: 10,
        requiresManual: false,
      });

      await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

      expect(eventsPublisher.publishGradedInTx).toHaveBeenCalled();
    });

    it('should_fail_When_scoreBelowPassingScore', async () => {
      em.findOne.mockResolvedValue(makeGradedAttempt());
      attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
      em.createQueryBuilder = jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeQuestion('q1', QuestionType.MULTIPLE_CHOICE, 10),
        ]),
      }));
      em.find.mockResolvedValue([
        { questionId: 'q1', answerText: 'B', selectedOptionIds: ['opt2'] },
      ]);
      gradingService.autoGrade.mockReturnValue({
        isCorrect: false,
        pointsEarned: 0,
        requiresManual: false,
      });

      const result = await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

      expect(result.data?.passed).toBe(false);
      expect(result.data?.score).toBe(0);
    });

    // ============ SPEC 2026-11-18 §2 B-3: luồng chấm tay ============
    // Trước đây `manualScores` bị controller `void body` ném đi ⇒ đề có
    // essay/coding kẹt ở status SUBMITTED vĩnh viễn, học viên không bao
    // giờ nhận được điểm.
    describe('manual grading (B-3)', () => {
      const setupEssayAttempt = (answer: any) => {
        em.findOne.mockResolvedValue(makeGradedAttempt());
        attemptRepo.findByIdForUpdate.mockResolvedValue(makeGradedAttempt());
        em.createQueryBuilder = jest.fn(() => ({
          leftJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([
            makeQuestion('q1', QuestionType.ESSAY, 10),
          ]),
        }));
        em.find.mockResolvedValue([answer]);
        gradingService.autoGrade.mockReturnValue({
          isCorrect: null,
          pointsEarned: null,
          requiresManual: true,
        });
      };

      it('should_gradeManually_When_manualScoresProvided', async () => {
        setupEssayAttempt({
          questionId: 'q1',
          answerText: 'long essay',
          selectedOptionIds: [],
          gradedAt: undefined,
          pointsEarned: undefined,
        });

        const result = await service.gradeAttempt(
          'att-1',
          'instr-1',
          'INSTRUCTOR',
          { q1: { score: 7, feedback: 'Có căn cứ' } },
        );

        expect(result.data?.score).toBe(7);
        expect(result.data?.maxScore).toBe(10);
        expect(result.data?.percentageScore).toBe(70);
        expect(result.data?.manualGradedCount).toBe(1);
        expect(result.data?.finalGrading).toBe(true);
      });

      it('should_markGraded_When_manualGradingCompletes', async () => {
        setupEssayAttempt({
          questionId: 'q1',
          answerText: 'long essay',
          selectedOptionIds: [],
          gradedAt: undefined,
          pointsEarned: undefined,
        });

        const result = await service.gradeAttempt(
          'att-1',
          'instr-1',
          'INSTRUCTOR',
          { q1: { score: 10 } },
        );

        expect(result.data?.finalGrading).toBe(true);
        // Attempt phải chuyển sang GRADED, không kẹt SUBMITTED.
        const savedAttempt = em.save.mock.calls
          .map((c: any[]) => c[1])
          .find((a: any) => a?.id === 'att-1' && a?.status);
        expect(savedAttempt?.status).toBe(AttemptStatus.GRADED);
      });

      it('should_clampManualScore_When_scoreExceedsQuestionPoints', async () => {
        setupEssayAttempt({
          questionId: 'q1',
          answerText: 'long essay',
          selectedOptionIds: [],
          gradedAt: undefined,
          pointsEarned: undefined,
        });

        const result = await service.gradeAttempt(
          'att-1',
          'instr-1',
          'INSTRUCTOR',
          { q1: { score: 999 } },
        );

        expect(result.data?.score).toBe(10);
        expect(result.data?.percentageScore).toBe(100);
      });

      it.each([['abc'], [NaN], [Infinity], [undefined]])(
        'should_rejectAndNotSave_When_manualScoreIsNotFinite (%p)',
        async (score) => {
          setupEssayAttempt({
            questionId: 'q1',
            answerText: 'long essay',
            selectedOptionIds: [],
            gradedAt: undefined,
            pointsEarned: undefined,
          });

          await expect(
            service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR', {
              q1: { score: score as unknown as number },
            }),
          ).rejects.toBeInstanceOf(InvalidManualScoreError);

          // Không được lưu attempt với điểm NaN.
          const savedAttempt = em.save.mock.calls
            .map((c: any[]) => c[1])
            .find((a: any) => a?.id === 'att-1' && a?.status);
          expect(savedAttempt).toBeUndefined();
        },
      );

      it('should_allowRegrade_When_attemptAlreadyGradedAndManualScoresProvided', async () => {
        em.findOne.mockResolvedValue({
          ...makeGradedAttempt(),
          status: AttemptStatus.GRADED,
        } as unknown as ExamAttempt);
        attemptRepo.findByIdForUpdate.mockResolvedValue({
          ...makeGradedAttempt(),
          status: AttemptStatus.GRADED,
        } as unknown as ExamAttempt);
        em.createQueryBuilder = jest.fn(() => ({
          leftJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([
            makeQuestion('q1', QuestionType.ESSAY, 10),
          ]),
        }));
        em.find.mockResolvedValue([
          {
            questionId: 'q1',
            answerText: 'long essay',
            selectedOptionIds: [],
            gradedAt: new Date(),
            pointsEarned: 4,
            maxPoints: 10,
          },
        ]);
        gradingService.autoGrade.mockReturnValue({
          isCorrect: null,
          pointsEarned: null,
          requiresManual: true,
        });

        const result = await service.gradeAttempt(
          'att-1',
          'instr-1',
          'INSTRUCTOR',
          { q1: { score: 8 } },
        );

        expect(result.data?.score).toBe(8);
      });

      it('should_keepPending_When_manualScoresMissing', async () => {
        setupEssayAttempt({
          questionId: 'q1',
          answerText: 'long essay',
          selectedOptionIds: [],
          gradedAt: undefined,
          pointsEarned: undefined,
        });

        const result = await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

        expect(result.data?.finalGrading).toBe(false);
        expect(result.data?.score).toBe(0);
      });
    });

    // ============ SPEC 2026-11-18 §2 B-5: maxScore phải là tổng điểm đề ============
    // maxScore tính từ `questions.points` (toàn bộ câu trong đề), KHÔNG phải
    // từ SUM(answers.max_points) — nếu tính từ answers thì câu bị bỏ trống
    // không có trong mẫu số ⇒ phần trăm điểm bị thổi phồng.
    it('should_useTotalQuestionPoints_When_someQuestionsUnanswered', async () => {
      em.findOne.mockResolvedValue({
        ...makeGradedAttempt(),
        questionIds: ['q1', 'q2', 'q3'],
      } as unknown as ExamAttempt);
      attemptRepo.findByIdForUpdate.mockResolvedValue({
        ...makeGradedAttempt(),
        questionIds: ['q1', 'q2', 'q3'],
      } as unknown as ExamAttempt);
      em.createQueryBuilder = jest.fn(() => ({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          makeQuestion('q1', QuestionType.MULTIPLE_CHOICE, 40),
          makeQuestion('q2', QuestionType.MULTIPLE_CHOICE, 40),
          makeQuestion('q3', QuestionType.MULTIPLE_CHOICE, 20),
        ]),
      }));
      // Học viên chỉ trả lời q1 (đúng) và q2 (sai), bỏ trống q3 (20 điểm).
      em.find.mockResolvedValue([
        { questionId: 'q1', answerText: 'A', selectedOptionIds: ['opt1'] },
        { questionId: 'q2', answerText: 'B', selectedOptionIds: ['opt2'] },
      ]);
      gradingService.autoGrade.mockImplementation((q: any) =>
        q.id === 'q1'
          ? { isCorrect: true, pointsEarned: 40, requiresManual: false }
          : { isCorrect: false, pointsEarned: 0, requiresManual: false },
      );

      const result = await service.gradeAttempt('att-1', 'instr-1', 'INSTRUCTOR');

      // maxScore = 40 + 40 + 20 = 100 (KHÔNG phải 80 = chỉ 2 câu đã trả lời)
      expect(result.data?.maxScore).toBe(100);
      // 40/100 = 40%, KHÔNG phải 40/80 = 50%
      expect(result.data?.percentageScore).toBe(40);
    });
  });
});

function makeQuestion(
  id: string,
  type: QuestionType,
  points: number,
): Question {
  const q = new Question();
  q.id = id;
  q.questionType = type;
  q.questionText = 'Question ' + id;
  q.difficulty = Difficulty.MEDIUM;
  q.points = points;
  q.options = [];
  return q;
}
