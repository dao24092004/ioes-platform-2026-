import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AttemptRepository } from './attempt.repository';
import { ExamAttempt } from '../entities/exam-attempt.entity';
import { Answer } from '../entities/answer.entity';

/**
 * Regression test cho lỗi `GET /exams/grading/queue` trả 500.
 *
 * <p>Root cause: `findGradingQueue` gọi `.orderBy('a.submitted_at', 'ASC')` —
 * đó là TÊN CỘT trong DB, nhưng TypeORM tra metadata theo TÊN PROPERTY.
 * Khi không resolve được, `createOrderByCombinedWithSelectExpression` ném
 * `TypeError: Cannot read properties of undefined (reading 'databaseName')`.
 *
 * <p>Naming strategy (`SnakeCaseNamingStrategy`) tự đổi property
 * `submittedAt` → cột `submitted_at` khi sinh SQL, nên query builder phải
 * dùng tên property.
 */
describe('AttemptRepository.findGradingQueue', () => {
  let repository: AttemptRepository;
  let qb: {
    where: jest.Mock;
    orderBy: jest.Mock;
    take: jest.Mock;
    innerJoin: jest.Mock;
    andWhere: jest.Mock;
    getMany: jest.Mock;
  };

  beforeEach(async () => {
    qb = {
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };

    const repo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };

    const module = await Test.createTestingModule({
      providers: [
        AttemptRepository,
        { provide: getRepositoryToken(ExamAttempt), useValue: repo },
        { provide: getRepositoryToken(Answer), useValue: {} },
      ],
    }).compile();

    repository = module.get(AttemptRepository);
  });

  it('should_OrderByPropertyName_When_BuildingQueueQuery', async () => {
    await repository.findGradingQueue(50);

    // Phải dùng TÊN PROPERTY, không phải tên cột.
    expect(qb.orderBy).toHaveBeenCalledWith('a.submittedAt', 'ASC');
    expect(qb.orderBy).not.toHaveBeenCalledWith('a.submitted_at', 'ASC');
  });

  it('should_JoinExams_When_InstructorScopeProvided', async () => {
    await repository.findGradingQueue(50, 'instructor-1');

    expect(qb.innerJoin).toHaveBeenCalledWith(
      'exams',
      'e',
      'e.id = a.exam_id',
    );
  });

  it('should_NotJoinExams_When_AdminScopeIsUnlimited', async () => {
    await repository.findGradingQueue(50, undefined);

    expect(qb.innerJoin).not.toHaveBeenCalled();
  });
});
