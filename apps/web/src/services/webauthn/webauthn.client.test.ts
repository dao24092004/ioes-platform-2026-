import { describe, it, expect, vi, beforeEach } from 'vitest';

const { startRegistration, startAuthentication, browserSupportsWebAuthn } = vi.hoisted(() => ({
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
  browserSupportsWebAuthn: vi.fn(),
}));

vi.mock('@simplewebauthn/browser', () => ({
  startRegistration,
  startAuthentication,
  browserSupportsWebAuthn,
  browserSupportsPasskeys: vi.fn(() => Promise.resolve(true)),
  WebAuthnError: class WebAuthnError extends Error {
    constructor(
      message: string,
      readonly code: string,
      readonly cause?: Error,
    ) {
      super(message);
    }
  },
}));

import {
  createPasskey,
  getPasskeyAssertion,
  PasskeyError,
  passkeysSupported,
  webauthnSupported,
} from './webauthn.client';

const creationOptions = {
  rp: { id: 'localhost', name: 'IOES' },
  user: { id: 'dXNlcg', name: 'nam.nh@fpt.edu.vn', displayName: 'Nam Nguyen' },
  challenge: 'Y2hhbGxlbmdl',
  pubKeyCredParams: [{ type: 'public-key' as const, alg: -7 }],
};

const requestOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rpId: 'localhost',
};

/** Dựng lỗi DOM mà trình duyệt ném ra khi người dùng huỷ. */
function domError(name: string, message = 'The operation either timed out or was not allowed.') {
  const err = new Error(message);
  err.name = name;
  return err;
}

beforeEach(() => {
  startRegistration.mockReset();
  startAuthentication.mockReset();
  browserSupportsWebAuthn.mockReset();
  browserSupportsWebAuthn.mockReturnValue(true);
});

describe('webauthn.client — hỗ trợ trình duyệt', () => {
  it('báo không hỗ trợ khi trình duyệt thiếu PublicKeyCredential', () => {
    browserSupportsWebAuthn.mockReturnValue(false);
    expect(webauthnSupported()).toBe(false);
  });

  it('không ném lỗi khi hỏi khả năng passkey đồng bộ', async () => {
    await expect(passkeysSupported()).resolves.toBe(true);
  });
});

describe('webauthn.client — đăng ký', () => {
  it('map kết quả ceremony về payload gửi server', async () => {
    startRegistration.mockResolvedValue({
      id: 'cred-1',
      rawId: 'cred-1',
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        attestationObject: 'YXR0',
        clientDataJSON: 'Y2xp',
        transports: ['internal'],
      },
    });

    await expect(createPasskey(creationOptions)).resolves.toEqual({
      attestationObject: 'YXR0',
      clientDataJson: 'Y2xp',
      transports: ['internal'],
    });
  });

  it('coi NotAllowedError là người dùng huỷ chứ không phải lỗi', async () => {
    startRegistration.mockRejectedValue(domError('NotAllowedError'));

    const err = await createPasskey(creationOptions).catch((e) => e);
    expect(err).toBeInstanceOf(PasskeyError);
    expect(err.code).toBe('cancelled');
    expect(err.isCancelled).toBe(true);
  });

  it('báo lỗi riêng khi thiết bị đã có passkey cho tài khoản', async () => {
    startRegistration.mockRejectedValue(domError('InvalidStateError'));

    const err = await createPasskey(creationOptions).catch((e) => e);
    expect(err.code).toBe('invalid_state');
  });

  it('báo thiết bị không hỗ trợ khi gặp NotSupportedError', async () => {
    startRegistration.mockRejectedValue(domError('NotSupportedError'));

    const err = await createPasskey(creationOptions).catch((e) => e);
    expect(err.code).toBe('unsupported');
  });
});

describe('webauthn.client — đăng nhập', () => {
  it('map assertion về payload gửi server', async () => {
    startAuthentication.mockResolvedValue({
      id: 'Y3JlZC1pZA',
      rawId: 'Y3JlZC1pZA',
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: 'YXV0aA',
        clientDataJSON: 'Y2xp',
        signature: 'c2ln',
      },
    });

    await expect(getPasskeyAssertion(requestOptions)).resolves.toEqual({
      credentialId: 'Y3JlZC1pZA',
      authenticatorData: 'YXV0aA',
      clientDataJson: 'Y2xp',
      signature: 'c2ln',
    });
  });

  it('giữ userHandle khi passkey là discoverable credential', async () => {
    startAuthentication.mockResolvedValue({
      id: 'Y3JlZC1pZA',
      rawId: 'Y3JlZC1pZA',
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: 'YXV0aA',
        clientDataJSON: 'Y2xp',
        signature: 'c2ln',
        userHandle: 'dXNlcg',
      },
    });

    await expect(getPasskeyAssertion(requestOptions)).resolves.toMatchObject({
      userHandle: 'dXNlcg',
    });
  });

  it('bỏ userHandle khi trình duyệt không trả về', async () => {
    startAuthentication.mockResolvedValue({
      id: 'Y3JlZC1pZA',
      rawId: 'Y3JlZC1pZA',
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: 'YXV0aA',
        clientDataJSON: 'Y2xp',
        signature: 'c2ln',
      },
    });

    const payload = await getPasskeyAssertion(requestOptions);
    expect('userHandle' in payload).toBe(false);
  });
});
