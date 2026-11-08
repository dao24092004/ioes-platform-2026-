import {
  browserSupportsPasskeys,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import type { PasskeyLoginPayload, PasskeyRegistrationPayload } from './webauthn.types';

/**
 * Vỏ mỏng quanh `@simplewebauthn/browser`.
 *
 * Chỉ tầng này chạm vào `navigator.credentials` — nhờ vậy phần còn lại của ứng
 * dụng không phụ thuộc trực tiếp vào API trình duyệt và dễ test.
 *
 * Lỗi WebAuthn được chuẩn hoá về `PasskeyError` với `code` để tầng UI quyết
 * định có nên hiện thông báo lỗi hay coi như người dùng chủ động huỷ.
 */

/** Mã lỗi chuẩn hoá của luồng passkey. */
export type PasskeyErrorCode =
  | 'cancelled'
  | 'unsupported'
  | 'invalid_state'
  | 'not_allowed'
  | 'security'
  | 'unknown';

/** Lỗi đã chuẩn hoá — `code` cho phép UI phân biệt huỷ với lỗi thật. */
export class PasskeyError extends Error {
  constructor(
    message: string,
    readonly code: PasskeyErrorCode,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'PasskeyError';
  }

  /** Người dùng đã đóng hộp thoại xác nhận — không phải lỗi, chỉ im lặng. */
  get isCancelled(): boolean {
    return this.code === 'cancelled';
  }
}

/** Trình duyệt có hỗ trợ WebAuthn không. */
export function webauthnSupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

/**
 * Trình duyệt có hỗ trợ passkey đồng bộ (discoverable credential) không.
 *
 * Hàm này bất đồng bộ vì nó gọi `getClientCapabilities()` — chỉ trình duyệt
 * mới biết thiết bị có authenticator đồng bộ hay không.
 */
export async function passkeysSupported(): Promise<boolean> {
  try {
    if (!webauthnSupported()) return false;
    return await browserSupportsPasskeys();
  } catch {
    return false;
  }
}

/**
 * Chạy ceremony đăng ký — trình duyệt hỏi người dùng xác nhận rồi sinh
 * credential mới.
 */
export async function createPasskey(
  optionsJSON: PublicKeyCredentialCreationOptionsJSON,
): Promise<PasskeyRegistrationPayload> {
  try {
    const response = await startRegistration({ optionsJSON });
    return toRegistrationPayload(response);
  } catch (err) {
    throw normalizeError(err);
  }
}

/**
 * Chạy ceremony đăng nhập — trình duyệt hỏi người dùng xác nhận rồi trả về
 * assertion.
 */
export async function getPasskeyAssertion(
  optionsJSON: PublicKeyCredentialRequestOptionsJSON,
): Promise<PasskeyLoginPayload> {
  try {
    const response = await startAuthentication({ optionsJSON });
    return toLoginPayload(response);
  } catch (err) {
    throw normalizeError(err);
  }
}

// ---------------------------------------------------------------- mapping

function toRegistrationPayload(response: RegistrationResponseJSON): PasskeyRegistrationPayload {
  return {
    attestationObject: response.response.attestationObject,
    clientDataJson: response.response.clientDataJSON,
    transports: response.response.transports ?? [],
  };
}

function toLoginPayload(response: AuthenticationResponseJSON): PasskeyLoginPayload {
  const payload: PasskeyLoginPayload = {
    credentialId: response.id,
    authenticatorData: response.response.authenticatorData,
    clientDataJson: response.response.clientDataJSON,
    signature: response.response.signature,
  };
  // userHandle chỉ có mặt khi passkey là discoverable credential — gửi `undefined`
  // để server hiểu là "không có", khác với chuỗi rỗng.
  if (response.response.userHandle) {
    payload.userHandle = response.response.userHandle;
  }
  return payload;
}

// ---------------------------------------------------------------- errors

/**
 * Chuẩn hoá lỗi của trình duyệt về `PasskeyError`.
 *
 * `WebAuthnError` của thư viện báo mã riêng (vd `ERROR_CEREMONY_ABORTED`), còn
 * lỗi DOM gốc nằm ở `cause.name` — đó mới là nơi đáng tin về nguyên nhân thật
 * (`NotAllowedError`, `InvalidStateError`...). Vì vậy phân loại dựa trên
 * `cause.name`, chỉ fallback sang mã của thư viện khi không có `cause`.
 *
 * `NotAllowedError` xuất hiện cả khi người dùng bấm huỷ lẫn khi hộp thoại bị
 * trình duyệt chặn (timeout, chính sách quản lý). Cả hai đều không phải lỗi hệ
 * thống nên đều được coi là `cancelled` — UI im lặng, không báo đỏ.
 */
function normalizeError(err: unknown): PasskeyError {
  if (err instanceof PasskeyError) {
    return err;
  }

  // Lỗi DOM gốc có thể đến trực tiếp (không qua WebAuthnError) — ví dụ khi
  // trình duyệt không hỗ trợ WebAuthn, thư viện ném `Error` thuần.
  const domName = domErrorName(err);

  switch (domName) {
    case 'NotAllowedError':
      return new PasskeyError('Người dùng đã huỷ thao tác xác nhận.', 'cancelled', err);
    case 'InvalidStateError':
      return new PasskeyError(
        'Thiết bị này đã có passkey cho tài khoản này rồi.',
        'invalid_state',
        err,
      );
    case 'NotSupportedError':
      return new PasskeyError('Thiết bị không hỗ trợ passkey.', 'unsupported', err);
    case 'SecurityError':
      return new PasskeyError('Trình duyệt chặn thao tác vì không đúng nguồn.', 'security', err);
    case 'ConstraintError':
      return new PasskeyError('Yêu cầu không đáp ứng điều kiện của thiết bị.', 'not_allowed', err);
    default:
      break;
  }

  if (err instanceof WebAuthnError) {
    switch (err.code) {
      case 'ERROR_CEREMONY_ABORTED':
        return new PasskeyError('Người dùng đã huỷ thao tác xác nhận.', 'cancelled', err);
      case 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED':
        return new PasskeyError(
          'Thiết bị này đã có passkey cho tài khoản này rồi.',
          'invalid_state',
          err,
        );
      case 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG':
      case 'ERROR_MALFORMED_PUBKEYCREDPARAMS':
        return new PasskeyError('Thiết bị không hỗ trợ passkey.', 'unsupported', err);
      case 'ERROR_INVALID_DOMAIN':
      case 'ERROR_INVALID_RP_ID':
        return new PasskeyError('Trình duyệt chặn thao tác vì không đúng nguồn.', 'security', err);
      case 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY':
        return new PasskeyError(
          err.message || 'Không thể hoàn tất thao tác passkey.',
          'not_allowed',
          err,
        );
      default:
        return new PasskeyError(
          err.message || 'Không thể hoàn tất thao tác passkey.',
          'unknown',
          err,
        );
    }
  }

  return new PasskeyError(
    err instanceof Error ? err.message : 'Không thể hoàn tất thao tác passkey.',
    'unknown',
    err,
  );
}

/**
 * Lấy `name` của lỗi DOM.
 *
 * Kiểu khai báo của `WebAuthnError` không liệt kê `cause` là property, nhưng
 * runtime vẫn giữ nó (đặt qua `super(message, { cause })`) — nên phải ép kiểu.
 */
function domErrorName(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;

  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object' && 'name' in cause) {
    return (cause as { name?: string }).name;
  }
  if ('name' in err) {
    return (err as { name?: string }).name;
  }
  return undefined;
}
