import { Test, TestingModule } from '@nestjs/testing';
import { ExamController, AttemptController } from './exam.controller';
import { ExamService } from './exam.service';

describe('ExamController', () => {
  let controller: ExamController;
  let examService: jest.Mocked<ExamService>;

  const studentUser = { userId: 'student-1', role: 'STUDENT' } as any;
  const instructorUser = { userId: 'inst-1', role: 'INSTRUCTOR' } as any;
  const adminUser = { userId: 'admin-1', role: 'ADMIN' } as any;

  beforeEach(async () => {
    const serviceMock = {
      list: jest.fn().mockResolvedValue([]),
      adminOverview: jest.fn().mockResolvedValue([]),
      adminStats: jest.fn().mockResolvedValue({}),
      gradingQueue: jest.fn().mockResolvedValue([]),
      gradingStats: jest.fn().mockResolvedValue({}),
      getById: jest.fn().mockResolvedValue({}),
      startExam: jest.fn().mockResolvedValue({ attempt: {}, totalQuestions: 10 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ExamController],
      providers: [{ provide: ExamService, useValue: serviceMock }],
    }).compile();

    controller = module.get<ExamController>(ExamController);
    examService = module.get(ExamService) as jest.Mocked<ExamService>;
  });

  it('should_delegateToService_When_listingExams', async () => {
    await controller.list(studentUser);

    expect(examService.list).toHaveBeenCalledWith(
      'student-1',
      'STUDENT',
    );
  });

  it('should_delegateToService_When_adminOverviewRequested', async () => {
    await controller.adminOverview();

    expect(examService.adminOverview).toHaveBeenCalled();
  });

  it('should_delegateToService_When_adminStatsRequested', async () => {
    await controller.adminStats();

    expect(examService.adminStats).toHaveBeenCalled();
  });

  it('should_passRoleAndUserId_When_gradingQueueRequested', async () => {
    await controller.gradingQueue(instructorUser, 25);

    expect(examService.gradingQueue).toHaveBeenCalledWith(
      'INSTRUCTOR',
      'inst-1',
      25,
    );
  });

  it('should_passRoleAndUserId_When_gradingStatsRequested', async () => {
    await controller.gradingStats(adminUser);

    expect(examService.gradingStats).toHaveBeenCalledWith('ADMIN', 'admin-1');
  });

  it('should_delegateToService_When_gettingExamById', async () => {
    await controller.getById('exam-1');

    expect(examService.getById).toHaveBeenCalledWith('exam-1');
  });

  it('should_passUserId_When_startingExam', async () => {
    await controller.start('exam-1', studentUser);

    expect(examService.startExam).toHaveBeenCalledWith(
      'exam-1',
      'student-1',
      undefined,
    );
  });

  it('should_passCorrelationId_When_available', async () => {
    const userWithTrace = {
      userId: 'student-1',
      role: 'STUDENT',
      correlationId: 'trace-abc',
    } as any;

    await controller.start('exam-1', userWithTrace);

    expect(examService.startExam).toHaveBeenCalledWith(
      'exam-1',
      'student-1',
      'trace-abc',
    );
  });

  it('should_returnServiceResult_When_startingExam', async () => {
    examService.startExam.mockResolvedValue({
      success: true,
      message: 'Success',
      data: { attempt: { id: 'attempt-1' }, totalQuestions: 42 },
    } as any);

    const result = await controller.start('exam-1', studentUser);

    expect(result.data?.totalQuestions).toBe(42);
  });
});

describe('AttemptController', () => {
  let controller: AttemptController;
  let examService: jest.Mocked<ExamService>;

  const studentUser = { userId: 'student-1', role: 'STUDENT' } as any;

  beforeEach(async () => {
    const serviceMock = {
      listAttemptsByUser: jest.fn().mockResolvedValue([]),
      getAttemptForUser: jest.fn().mockResolvedValue({}),
      cancelAttempt: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AttemptController],
      providers: [{ provide: ExamService, useValue: serviceMock }],
    }).compile();

    controller = module.get<AttemptController>(AttemptController);
    examService = module.get(ExamService) as jest.Mocked<ExamService>;
  });

  it('should_listOwnAttempts_When_userIsStudent', async () => {
    await controller.list(studentUser);

    expect(examService.listAttemptsByUser).toHaveBeenCalledWith('student-1');
  });

  it('should_listOwnAttempts_When_userIsInstructor', async () => {
    await controller.list({ userId: 'inst-1', role: 'INSTRUCTOR' } as any);

    expect(examService.listAttemptsByUser).toHaveBeenCalledWith('inst-1');
  });

  it('should_passRole_When_gettingAttemptDetail', async () => {
    await controller.getById('attempt-1', studentUser);

    expect(examService.getAttemptForUser).toHaveBeenCalledWith(
      'attempt-1',
      'student-1',
      'STUDENT',
    );
  });

  it('should_passUserId_When_cancellingAttempt', async () => {
    await controller.cancel('attempt-1', studentUser);

    expect(examService.cancelAttempt).toHaveBeenCalledWith(
      'attempt-1',
      'student-1',
    );
  });
});
