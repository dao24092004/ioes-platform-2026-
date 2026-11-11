import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QuestionOwnerGuard } from './question-owner.guard';
import { Question } from '../entities/question.entity';

describe('QuestionOwnerGuard', () => {
  let guard: QuestionOwnerGuard;
  let repo: jest.Mocked<Repository<Question>>;

  beforeEach(async () => {
    const repoMock = {
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QuestionOwnerGuard,
        { provide: getRepositoryToken(Question), useValue: repoMock },
      ],
    }).compile();

    guard = module.get<QuestionOwnerGuard>(QuestionOwnerGuard);
    repo = module.get(getRepositoryToken(Question)) as jest.Mocked<
      Repository<Question>
    >;
  });

  it('should_allow_When_adminBypassesOwnershipCheck', async () => {
    const ctx = createContext({
      user: { sub: 'admin-1', role: 'ADMIN' },
      params: { id: 'question-1' },
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('should_throw_When_userNotAuthenticated', async () => {
    const ctx = createContext({ params: { id: 'question-1' } });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should_throw_When_userNotAuthenticated_With_NotAuthenticatedMessage', async () => {
    const ctx = createContext({ params: { id: 'question-1' } });

    await expect(guard.canActivate(ctx)).rejects.toThrow(
      'User not authenticated',
    );
  });

  it('should_returnFalse_When_idParamMissing', async () => {
    const ctx = createContext({
      user: { sub: 'user-1', role: 'INSTRUCTOR' },
      params: {},
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(false);
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('should_throw_When_questionNotFound', async () => {
    repo.findOne.mockResolvedValue(null as any);
    const ctx = createContext({
      user: { sub: 'user-1', role: 'INSTRUCTOR' },
      params: { id: 'missing' },
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow('Question not found');
  });

  it('should_allow_When_userOwnsTheQuestion', async () => {
    repo.findOne.mockResolvedValue({
      id: 'question-1',
      createdBy: 'user-1',
    } as any);
    const ctx = createContext({
      user: { sub: 'user-1', role: 'INSTRUCTOR' },
      params: { id: 'question-1' },
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('should_throw_When_userDoesNotOwnTheQuestion', async () => {
    repo.findOne.mockResolvedValue({
      id: 'question-1',
      createdBy: 'other-user',
    } as any);
    const ctx = createContext({
      user: { sub: 'user-1', role: 'INSTRUCTOR' },
      params: { id: 'question-1' },
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(
      'You do not own this question',
    );
  });

  it('should_queryWithIdAndCreatedBySelect_When_checkingOwnership', async () => {
    repo.findOne.mockResolvedValue({
      id: 'question-1',
      createdBy: 'user-1',
    } as any);
    const ctx = createContext({
      user: { sub: 'user-1', role: 'INSTRUCTOR' },
      params: { id: 'question-1' },
    });

    await guard.canActivate(ctx);

    expect(repo.findOne).toHaveBeenCalledWith({
      where: { id: 'question-1' },
      select: ['id', 'createdBy'],
    });
  });

  it('should_allow_When_superAdminOwnsTheQuestion', async () => {
    repo.findOne.mockResolvedValue({
      id: 'question-1',
      createdBy: 'admin-1',
    } as any);
    const ctx = createContext({
      user: { sub: 'admin-1', role: 'SUPER_ADMIN' },
      params: { id: 'question-1' },
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});

function createContext(req: any): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => jest.fn(),
    getClass: () => class {},
  } as any;
}
