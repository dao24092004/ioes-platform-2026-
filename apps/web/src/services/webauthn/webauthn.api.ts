import { apiClient, unwrap, unwrapVoid, type ApiEnvelope } from '@/config/api.config';
import type { AuthSession } from '@/services/api/auth.api';
import type {
  PasskeyCredential,
  PasskeyLoginPayload,
  PasskeyRegistrationPayload,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@/services/webauthn/webauthn.types';

/**
 * API client của luồng passkey.
 *
 * Gateway khai `Path=/api/auth/**` kèm `StripPrefix=2`, nên `/api/auth/webauthn/*`
 * tới auth-service thành `/webauthn/*`.
 *
 * Hai endpoint đăng nhập (`/login/options`, `/login`) là public — người dùng chưa
 * có token khi bắt đầu ceremony. Còn lại (`/register/*`, `/credentials/*`) cần
 * Bearer token; `apiClient` tự gắn token từ store.
 */
const BASE = '/api/auth/webauthn';

/** Options đăng ký passkey — trả về payload đúng shape W3C cho trình duyệt. */
export function registerOptions(): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return unwrap(
    apiClient.post<ApiEnvelope<PublicKeyCredentialCreationOptionsJSON>>(`${BASE}/register/options`),
  );
}

/** Gửi kết quả ceremony đăng ký lên server để lưu credential. */
export function register(payload: PasskeyRegistrationPayload): Promise<PasskeyCredential> {
  return unwrap(
    apiClient.post<ApiEnvelope<PasskeyCredential>>(`${BASE}/register`, payload),
  );
}

/**
 * Options đăng nhập bằng passkey.
 *
 * KHÔNG gửi email: luồng dùng discoverable credential (usernameless) — danh tính
 * người dùng do authenticator trả về trong `userHandle` của assertion. Nhờ vậy
 * server không có oracle để liệt kê tài khoản, và không cần `allowCredentials`
 * (⇒ không rò `credentialId` nào).
 */
export function loginOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return unwrap(
    apiClient.post<ApiEnvelope<PublicKeyCredentialRequestOptionsJSON>>(`${BASE}/login/options`),
  );
}

/** Gửi assertion lên server — trả về phiên đăng nhập giống `POST /login`. */
export function login(payload: PasskeyLoginPayload): Promise<AuthSession> {
  return unwrap(apiClient.post<ApiEnvelope<AuthSession>>(`${BASE}/login`, payload));
}

/** Danh sách passkey của người dùng hiện tại. */
export function listCredentials(): Promise<PasskeyCredential[]> {
  return unwrap(apiClient.get<ApiEnvelope<PasskeyCredential[]>>(`${BASE}/credentials`));
}

/** Gỡ bỏ một passkey. */
export function removeCredential(id: string): Promise<void> {
  return unwrapVoid(apiClient.delete<ApiEnvelope<void>>(`${BASE}/credentials/${id}`));
}

export const webauthnApi = {
  registerOptions,
  register,
  loginOptions,
  login,
  listCredentials,
  removeCredential,
};
