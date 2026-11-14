import { describe, it, expect, vi, beforeEach } from 'vitest';

// vi.mock được kéo lên đầu file, nên biến dùng trong factory phải khai báo bằng
// vi.hoisted, không thì gặp "Cannot access 'post' before initialization".
const { post, get, del } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), del: vi.fn() }));

vi.mock('@/config/api.config', async () => {
  const actual = await vi.importActual<typeof import('@/config/api.config')>('@/config/api.config');
  return { ...actual, apiClient: { post, get, delete: del } };
});

import {
  login,
  loginOptions,
  listCredentials,
  register,
  registerOptions,
  removeCredential,
} from './webauthn.api';
import { ApiError } from '@/config/api.config';

const ok = <T>(data: T) => ({
  data: { success: true, message: 'ok', timestamp: '2026-11-08T00:00:00.000Z', data },
});

const credential = {
  id: 'c-1',
  credentialId: 'Y3JlZC1pZA',
  label: 'Passkey (thiết bị này)',
  backedUp: false,
  createdAt: '2026-11-08T00:00:00.000Z',
  lastUsedAt: null,
};

const creationOptions = {
  rp: { id: 'localhost', name: 'IOES' },
  user: { id: 'dXNlcg', name: 'nam.nh@fpt.edu.vn', displayName: 'Nam Nguyen' },
  challenge: 'Y2hhbGxlbmdl',
  pubKeyCredParams: [{ type: 'public-key' as const, alg: -7 }],
};

const requestOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
  // Discoverable credential: không có `allowCredentials` ⇒ không rò credentialId.
  allowCredentials: [] as { type: 'public-key'; id: string }[],
};

beforeEach(() => {
  post.mockReset();
  get.mockReset();
  del.mockReset();
});

describe('webauthn.api', () => {
  it('lấy options đăng ký từ đúng đường dẫn', async () => {
    post.mockResolvedValue(ok(creationOptions));
    await expect(registerOptions()).resolves.toMatchObject({ challenge: 'Y2hhbGxlbmdl' });
    expect(post).toHaveBeenCalledWith('/api/auth/webauthn/register/options');
  });

  it('gửi payload đăng ký đúng shape', async () => {
    post.mockResolvedValue(ok(credential));
    const payload = {
      attestationObject: 'YXR0',
      clientDataJson: 'Y2xp',
      transports: ['internal'],
    };

    await expect(register(payload)).resolves.toMatchObject({ id: 'c-1' });
    expect(post).toHaveBeenCalledWith('/api/auth/webauthn/register', payload);
  });

  it('lấy options đăng nhập mà không gửi email', async () => {
    post.mockResolvedValue(ok(requestOptions));
    await expect(loginOptions()).resolves.toMatchObject({ rpId: 'localhost' });
    // Không gửi body: server dùng discoverable credential nên không cần email,
    // và không được lộ `allowCredentials` (chống enumeration + rò credentialId).
    expect(post).toHaveBeenCalledWith('/api/auth/webauthn/login/options');
  });

  it('gửi assertion đăng nhập đúng đường dẫn', async () => {
    const session = {
      user: {
        id: 'u-1',
        email: 'nam.nh@fpt.edu.vn',
        fullName: 'Nam Nguyen',
        avatarUrl: null,
        role: 'student',
        status: 'active',
        emailVerified: true,
        createdAt: '2026-11-08T00:00:00.000Z',
      },
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      tokenType: 'Bearer',
      expiresIn: 900,
    };
    post.mockResolvedValue(ok(session));

    const payload = {
      credentialId: 'Y3JlZC1pZA',
      authenticatorData: 'YXV0aA',
      clientDataJson: 'Y2xp',
      signature: 'c2ln',
    };

    await expect(login(payload)).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(post).toHaveBeenCalledWith('/api/auth/webauthn/login', payload);
  });

  it('liệt kê passkey của người dùng hiện tại', async () => {
    get.mockResolvedValue(ok([credential]));
    await expect(listCredentials()).resolves.toHaveLength(1);
    expect(get).toHaveBeenCalledWith('/api/auth/webauthn/credentials');
  });

  it('xoá passkey theo id', async () => {
    del.mockResolvedValue({ data: { success: true, message: 'ok', timestamp: '', data: null } });
    await expect(removeCredential('c-1')).resolves.toBeUndefined();
    expect(del).toHaveBeenCalledWith('/api/auth/webauthn/credentials/c-1');
  });

  it('ném ApiError khi backend từ chối đăng nhập bằng passkey', async () => {
    post.mockResolvedValue({
      data: { success: false, message: 'Invalid email or passkey', timestamp: '' },
    });
    await expect(loginOptions()).rejects.toBeInstanceOf(ApiError);
  });

  it('ném ApiError khi đăng ký passkey thất bại', async () => {
    post.mockResolvedValue({
      data: { success: false, message: 'Invalid passkey registration', timestamp: '' },
    });
    await expect(
      register({ attestationObject: 'YXR0', clientDataJson: 'Y2xp', transports: [] }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
