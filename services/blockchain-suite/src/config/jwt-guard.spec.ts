import { JwtAuthGuard } from '@ioes/common-node';
import * as jwt from 'jsonwebtoken';
import { configureJwtGuard } from './jwt-guard';

describe('configureJwtGuard', () => {
  afterEach(() => {
    // Reset static config của guard để test không ảnh hưởng test khác.
    (JwtAuthGuard as any).config = undefined;
  });

  it('should_configureGuard_When_called', () => {
    configureJwtGuard();

    expect((JwtAuthGuard as any).config).toBeDefined();
    expect((JwtAuthGuard as any).config.secret.length).toBeGreaterThanOrEqual(32);
  });

  it('should_acceptHs256Token_When_secretSignedWithHs256', () => {
    configureJwtGuard();
    const secret = (JwtAuthGuard as any).config.secret;

    const token = jwt.sign(
      { sub: 'user-1', role: 'ADMIN', type: 'access' },
      secret,
      { algorithm: 'HS256' },
    );

    expect(verifyWithGuard(token)).toBe(true);
  });

  it('should_acceptHs384Token_When_secretSignedWithHs384', () => {
    // auth-service ký bằng jjwt `Keys.hmacShaKeyFor(...)` — với secret 54 bytes
    // thuật toán là HS384, nên guard phải verify được cả HS384.
    configureJwtGuard();
    const secret = (JwtAuthGuard as any).config.secret;

    const token = jwt.sign(
      { sub: 'user-1', role: 'ADMIN', type: 'access' },
      secret,
      { algorithm: 'HS384' },
    );

    expect(verifyWithGuard(token)).toBe(true);
  });

  it('should_acceptHs512Token_When_secretSignedWithHs512', () => {
    configureJwtGuard();
    const secret = (JwtAuthGuard as any).config.secret;

    const token = jwt.sign(
      { sub: 'user-1', role: 'ADMIN', type: 'access' },
      secret,
      { algorithm: 'HS512' },
    );

    expect(verifyWithGuard(token)).toBe(true);
  });

  it('should_rejectToken_When_signedWithDifferentSecret', () => {
    configureJwtGuard();

    const token = jwt.sign(
      { sub: 'user-1', role: 'ADMIN', type: 'access' },
      'another-secret-that-is-at-least-32-characters-long',
      { algorithm: 'HS256' },
    );

    expect(() => verifyWithGuard(token)).toThrow();
  });
});

/** Chạy guard thật với request giả để xác nhận token được verify. */
function verifyWithGuard(token: string): boolean {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as any;
  const guard = new JwtAuthGuard(reflector);

  const request: any = { headers: { authorization: `Bearer ${token}` } };
  const context: any = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  };

  return guard.canActivate(context);
}
