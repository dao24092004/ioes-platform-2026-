import { RolesGuard } from './roles.guard';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';

describe('RolesGuard - Multi-role support (BUG #110 fix)', () => {
  let guard: RolesGuard;
  let reflector: Reflector;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue([]) } as any;
    guard = new RolesGuard(reflector);
  });

  it('should_pass_When_noRequiredRoles', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(undefined);
    const ctx = createMockContext({ user: { role: 'STUDENT' } });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('should_pass_When_requiredRolesIsEmptyArray', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue([]);
    const ctx = createMockContext({ user: { role: 'STUDENT' } });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('should_throw_When_userMissing', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
    const ctx = createMockContext({ user: undefined });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('should_throw_When_userMissing_With_NotAuthenticatedMessage', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
    const ctx = createMockContext({ user: undefined });
    expect(() => guard.canActivate(ctx)).toThrow('User not authenticated');
  });

  it('should_pass_When_singleRoleMatches', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
    const ctx = createMockContext({ user: { role: 'INSTRUCTOR' } });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('should_throw_When_singleRoleMismatch', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
    const ctx = createMockContext({ user: { role: 'STUDENT' } });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('should_throw_When_roleMismatch_With_RequiredRolesInMessage', () => {
    reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN', 'INSTRUCTOR']);
    const ctx = createMockContext({ user: { role: 'STUDENT' } });
    expect(() => guard.canActivate(ctx)).toThrow(
      'Requires one of roles: ADMIN, INSTRUCTOR',
    );
  });

  describe('Multi-role', () => {
    it('should_pass_When_roleInRolesArray', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR', 'ADMIN']);
      const ctx = createMockContext({
        user: { role: 'STUDENT', roles: ['INSTRUCTOR'] },
      });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_primaryRoleMatches', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
      const ctx = createMockContext({
        user: { role: 'INSTRUCTOR', roles: ['STUDENT'] },
      });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_throw_When_noRoleMatches', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({
        user: { role: 'STUDENT', roles: ['INSTRUCTOR'] },
      });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('should_throw_When_userHasNoRole', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
      const ctx = createMockContext({ user: {} });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('should_throw_When_userHasNoRole_With_NoRoleAssignedMessage', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
      const ctx = createMockContext({ user: {} });
      expect(() => guard.canActivate(ctx)).toThrow('User has no role assigned');
    });

    it('should_throw_When_rolesIsNotAnArray', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({
        user: { role: 'STUDENT', roles: 'INSTRUCTOR' as any },
      });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });
  });

  describe('SUPER_ADMIN - role cao nhat, thuong huong moi quyen', () => {
    it('should_pass_When_superAdmin_RequiresAdmin', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({ user: { role: 'SUPER_ADMIN' } });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_superAdmin_RequiresInstructor', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['INSTRUCTOR']);
      const ctx = createMockContext({ user: { role: 'SUPER_ADMIN' } });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_superAdmin_RequiresStudent', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['STUDENT']);
      const ctx = createMockContext({ user: { role: 'SUPER_ADMIN' } });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_superAdmin_RequiresUnknownRole', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['SOME_UNKNOWN_ROLE']);
      const ctx = createMockContext({ user: { role: 'SUPER_ADMIN' } });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_superAdmin_InRolesArrayOnly', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({
        user: { role: 'STUDENT', roles: ['SUPER_ADMIN'] },
      });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_pass_When_superAdmin_MixedWithOtherRoles', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({
        user: { role: 'SUPER_ADMIN', roles: ['STUDENT'] },
      });
      expect(guard.canActivate(ctx)).toBe(true);
    });

    it('should_throw_When_nonSuperAdmin_RequiresSuperAdmin', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['SUPER_ADMIN']);
      const ctx = createMockContext({ user: { role: 'ADMIN' } });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('should_throw_When_guest_RequiresAdmin', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({ user: { role: 'GUEST' } });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('should_throw_When_student_RequiresAdmin', () => {
      reflector.getAllAndOverride = jest.fn().mockReturnValue(['ADMIN']);
      const ctx = createMockContext({ user: { role: 'STUDENT' } });
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });
  });
});

function createMockContext(req: any): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => jest.fn(),
    getClass: () => class {},
  } as any;
}
