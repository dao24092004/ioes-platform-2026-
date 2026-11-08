import type {
  AttestationConveyancePreference,
  PublicKeyCredentialCreationOptionsJSON as SimpleWebAuthnCreationOptions,
  PublicKeyCredentialDescriptorJSON,
  PublicKeyCredentialParameters,
  PublicKeyCredentialRequestOptionsJSON as SimpleWebAuthnRequestOptions,
  PublicKeyCredentialRpEntity,
  PublicKeyCredentialUserEntityJSON,
  ResidentKeyRequirement,
  UserVerificationRequirement,
} from '@simplewebauthn/browser';

/**
 * Kiểu dữ liệu cho luồng WebAuthn (passkey).
 *
 * Các kiểu của ceremony lấy thẳng từ `@simplewebauthn/browser` — đây là
 * import **kiểu**, không kéo code trình duyệt vào gói build, và bảo đảm shape
 * luôn khớp với thứ mà `navigator.credentials` chấp nhận.
 *
 * Mọi giá trị byte đều là base64url không padding — đúng định dạng mà browser
 * và WebAuthn4J dùng.
 */

/** Một credential đã đăng ký, ánh xạ 1-1 với `PasskeyCredentialResponse`. */
export interface PasskeyCredential {
  id: string;
  /** Credential id base64url — dùng làm `allowCredentials[].id`. */
  credentialId: string;
  label: string;
  /** True khi passkey được đồng bộ qua cloud (đa thiết bị). */
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export type { PublicKeyCredentialRpEntity };
export type { PublicKeyCredentialUserEntityJSON };
export type { PublicKeyCredentialParameters };
export type { PublicKeyCredentialDescriptorJSON };
export type { AttestationConveyancePreference };
export type { ResidentKeyRequirement };
export type { UserVerificationRequirement };

/** `PublicKeyCredentialCreationOptionsJSON` — đúng shape W3C. */
export type PublicKeyCredentialCreationOptionsJSON = SimpleWebAuthnCreationOptions;

/** `PublicKeyCredentialRequestOptionsJSON` — đúng shape W3C. */
export type PublicKeyCredentialRequestOptionsJSON = SimpleWebAuthnRequestOptions;

/** Body gửi lên `POST /webauthn/register`. */
export interface PasskeyRegistrationPayload {
  /** `attestationObject` base64url. */
  attestationObject: string;
  /** `clientDataJSON` base64url. */
  clientDataJson: string;
  /** Transport mà authenticator báo (internal, hybrid, usb...). */
  transports: string[];
}

/** Body gửi lên `POST /webauthn/login`. */
export interface PasskeyLoginPayload {
  /** `credentialId` base64url. */
  credentialId: string;
  /** `userHandle` base64url — chỉ có khi passkey là discoverable credential. */
  userHandle?: string;
  /** `authenticatorData` base64url. */
  authenticatorData: string;
  /** `clientDataJSON` base64url. */
  clientDataJson: string;
  /** `signature` base64url. */
  signature: string;
}
