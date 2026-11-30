import { isAdmin, hasAtLeastRole, normalizeRole } from './role-hierarchy';

describe('role-hierarchy', () => {
  describe('normalizeRole', () => {
    it('should_ReturnUppercase_When_RoleIsLowercase', () => {
      expect(normalizeRole('super_admin')).toBe('SUPER_ADMIN');
    });

    it('should_ReturnUppercase_When_RoleIsUppercase', () => {
      expect(normalizeRole('ADMIN')).toBe('ADMIN');
    });

    it('should_ReturnEmpty_When_RoleIsNullish', () => {
      expect(normalizeRole(undefined)).toBe('');
      expect(normalizeRole(null)).toBe('');
    });
  });

  describe('isAdmin', () => {
    it('should_ReturnTrue_When_RoleIsAdmin', () => {
      expect(isAdmin('ADMIN')).toBe(true);
    });

    it('should_ReturnTrue_When_RoleIsSuperAdmin', () => {
      expect(isAdmin('SUPER_ADMIN')).toBe(true);
    });

    it('should_ReturnTrue_When_RoleIsLowercaseSuperAdmin', () => {
      expect(isAdmin('super_admin')).toBe(true);
    });

    it('should_ReturnFalse_When_RoleIsInstructor', () => {
      expect(isAdmin('INSTRUCTOR')).toBe(false);
    });

    it('should_ReturnFalse_When_RoleIsStudent', () => {
      expect(isAdmin('STUDENT')).toBe(false);
    });

    it('should_ReturnFalse_When_RoleIsUnknown', () => {
      expect(isAdmin('wizard')).toBe(false);
    });
  });

  describe('hasAtLeastRole', () => {
    it('should_ReturnTrue_When_RoleRankIsHigher', () => {
      expect(hasAtLeastRole('SUPER_ADMIN', 'INSTRUCTOR')).toBe(true);
    });

    it('should_ReturnTrue_When_RoleRankIsEqual', () => {
      expect(hasAtLeastRole('INSTRUCTOR', 'INSTRUCTOR')).toBe(true);
    });

    it('should_ReturnFalse_When_RoleRankIsLower', () => {
      expect(hasAtLeastRole('STUDENT', 'INSTRUCTOR')).toBe(false);
    });

    it('should_ReturnFalse_When_RequiredRoleIsUnknown', () => {
      expect(hasAtLeastRole('ADMIN', 'wizard')).toBe(false);
    });
  });
});
