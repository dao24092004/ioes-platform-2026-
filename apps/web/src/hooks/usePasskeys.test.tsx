import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const {
  loginOptions,
  login,
  listCredentials,
  registerOptions,
  register,
  removeCredential,
  createPasskey,
  getPasskeyAssertion,
} = vi.hoisted(() => ({
  loginOptions: vi.fn(),
  login: vi.fn(),
  listCredentials: vi.fn(),
  registerOptions: vi.fn(),
  register: vi.fn(),
  removeCredential: vi.fn(),
  createPasskey: vi.fn(),
  getPasskeyAssertion: vi.fn(),
}));

vi.mock('@/services/webauthn/webauthn.api', () => ({
  webauthnApi: { loginOptions, login, listCredentials, registerOptions, register, removeCredential },
}));

vi.mock('@/services/webauthn/webauthn.client', () => ({
  createPasskey,
  getPasskeyAssertion,
  webauthnSupported: () => true,
  passkeysSupported: () => Promise.resolve(true),
  PasskeyError: class PasskeyError extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
    get isCancelled() {
      return this.code === 'cancelled';
    }
  },
}));

import {
  useDeletePasskey,
  useLoginWithPasskey,
  usePasskeyList,
  useRegisterPasskey,
} from './usePasskeys';
import { useAuthStore } from '@/app/store/authStore';

let queryClient: QueryClient;

function makeWrapper() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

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

beforeEach(() => {
  loginOptions.mockReset();
  login.mockReset();
  listCredentials.mockReset();
  registerOptions.mockReset();
  register.mockReset();
  removeCredential.mockReset();
  createPasskey.mockReset();
  getPasskeyAssertion.mockReset();

  useAuthStore.setState({
    user: null,
    accessToken: null,
    isAuthenticated: false,
    isLoading: false,
  });
});

describe('useLoginWithPasskey', () => {
  it('chạy đủ ceremony rồi lưu phiên vào store', async () => {
    loginOptions.mockResolvedValue({ challenge: 'Y2hhbGxlbmdl', rpId: 'localhost' });
    getPasskeyAssertion.mockResolvedValue({
      credentialId: 'Y3JlZC1pZA',
      authenticatorData: 'YXV0aA',
      clientDataJson: 'Y2xp',
      signature: 'c2ln',
    });
    login.mockResolvedValue(session);

    const { result } = renderHook(() => useLoginWithPasskey(), { wrapper: makeWrapper() });

    let user: unknown = null;
    await act(async () => {
      user = await result.current.signInWithPasskey('nam.nh@fpt.edu.vn');
    });

    expect(loginOptions).toHaveBeenCalledWith('nam.nh@fpt.edu.vn');
    expect(getPasskeyAssertion).toHaveBeenCalledWith({ challenge: 'Y2hhbGxlbmdl', rpId: 'localhost' });
    expect(login).toHaveBeenCalled();
    expect(user).toMatchObject({ id: 'u-1', role: 'student' });
    expect(useAuthStore.getState().accessToken).toBe('access-token');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('không gọi backend khi email trống', async () => {
    const { result } = renderHook(() => useLoginWithPasskey(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.signInWithPasskey('   ');
    });

    expect(loginOptions).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });

  it('không báo lỗi khi người dùng huỷ thao tác xác nhận', async () => {
    const { PasskeyError } = await import('@/services/webauthn/webauthn.client');
    loginOptions.mockResolvedValue({ challenge: 'Y2hhbGxlbmdl' });
    getPasskeyAssertion.mockRejectedValue(new PasskeyError('Đã huỷ', 'cancelled'));

    const { result } = renderHook(() => useLoginWithPasskey(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.signInWithPasskey('nam.nh@fpt.edu.vn');
    });

    // Huỷ không phải lỗi — UI im lặng, không đỏ báo.
    expect(result.current.error).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('báo lỗi khi backend từ chối', async () => {
    loginOptions.mockResolvedValue({ challenge: 'Y2hhbGxlbmdl' });
    getPasskeyAssertion.mockResolvedValue({
      credentialId: 'Y3JlZC1pZA',
      authenticatorData: 'YXV0aA',
      clientDataJson: 'Y2xp',
      signature: 'c2ln',
    });
    login.mockRejectedValue(new Error('Invalid email or passkey'));

    const { result } = renderHook(() => useLoginWithPasskey(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.signInWithPasskey('nam.nh@fpt.edu.vn');
    });

    expect(result.current.error).toBe('Invalid email or passkey');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});

describe('usePasskeyList', () => {
  it('trả về danh sách passkey của người dùng', async () => {
    listCredentials.mockResolvedValue([
      {
        id: 'c-1',
        credentialId: 'Y3JlZC1pZA',
        label: 'Passkey (thiết bị này)',
        backedUp: false,
        createdAt: '2026-11-08T00:00:00.000Z',
        lastUsedAt: null,
      },
    ]);

    const { result } = renderHook(() => usePasskeyList(), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(1);
  });
});

describe('useRegisterPasskey', () => {
  it('lấy options, hỏi trình duyệt rồi gửi lên server', async () => {
    registerOptions.mockResolvedValue({ challenge: 'Y2hhbGxlbmdl' });
    createPasskey.mockResolvedValue({
      attestationObject: 'YXR0',
      clientDataJson: 'Y2xp',
      transports: ['internal'],
    });
    register.mockResolvedValue({
      id: 'c-1',
      credentialId: 'Y3JlZC1pZA',
      label: 'Passkey (thiết bị này)',
      backedUp: false,
      createdAt: '2026-11-08T00:00:00.000Z',
      lastUsedAt: null,
    });

    const { result } = renderHook(() => useRegisterPasskey(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(registerOptions).toHaveBeenCalled();
    expect(createPasskey).toHaveBeenCalledWith({ challenge: 'Y2hhbGxlbmdl' });
    expect(register).toHaveBeenCalledWith({
      attestationObject: 'YXR0',
      clientDataJson: 'Y2xp',
      transports: ['internal'],
    });
  });
});

describe('useDeletePasskey', () => {
  it('xoá passkey theo id', async () => {
    removeCredential.mockResolvedValue(undefined);

    const { result } = renderHook(() => useDeletePasskey(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.mutateAsync('c-1');
    });

    expect(removeCredential).toHaveBeenCalledWith('c-1');
  });
});
