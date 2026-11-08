import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { webauthnApi } from '@/services/webauthn/webauthn.api';
import {
  createPasskey,
  getPasskeyAssertion,
  PasskeyError,
  passkeysSupported,
  webauthnSupported,
} from '@/services/webauthn/webauthn.client';
import { useAuthStore } from '@/app/store/authStore';
import { ApiError } from '@/config/api.config';
import { logger } from '@/utils/logger';
import type { User } from '@/types/db';

/**
 * Hook cho luồng passkey (WebAuthn).
 *
 * Hai việc khác nhau nên tách hai hook:
 *  - `usePasskeyList` / `useRegisterPasskey` / `useDeletePasskey` dùng trong trang
 *    hồ sơ (người dùng đã đăng nhập).
 *  - `useLoginWithPasskey` dùng ở trang đăng nhập — tự điều hướng sau khi
 *    thành công.
 *
 * Mọi lỗi được chuẩn hoá về thông điệp tiếng Việt trước khi trả ra, để UI
 * không phải tự phân loại lỗi của trình duyệt.
 */

/** Key của React Query cho danh sách passkey. */
export const PASSKEY_LIST_KEY = ['webauthn', 'credentials'] as const;

const homeForRole = (role: User['role']): string => {
  switch (role) {
    case 'admin':
    case 'super_admin':
      return '/admin';
    case 'instructor':
      return '/instructor';
    case 'student':
      return '/student';
    default:
      return '/';
  }
};

/** Bản dịch lỗi sang thông điệp tiếng Việt. */
export function toPasskeyErrorMessage(err: unknown): string {
  if (err instanceof PasskeyError) {
    if (err.isCancelled) {
      return '';
    }
    return err.message;
  }
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Không thể hoàn tất thao tác passkey.';
}

/**
 * Trạng thái hỗ trợ passkey của trình duyệt.
 *
 * `webauthnSupported()` chỉ đọc `globalThis.PublicKeyCredential` nên đồng bộ và
 * rẻ — dùng để ẩn/hiện nút ngay từ render đầu tiên, không nháy UI.
 *
 * `passkeysSupported()` phải hỏi `getClientCapabilities()` nên bất đồng bộ; nó
 * cho biết thiết bị có authenticator đồng bộ hay không — dùng để gợi ý người
 * dùng, không dùng để quyết định ẩn nút.
 */
export function usePasskeySupport() {
  const [syncedPasskeys, setSyncedPasskeys] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void passkeysSupported().then((value) => {
      if (!cancelled) setSyncedPasskeys(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { supported: webauthnSupported(), syncedPasskeys };
}

/** Danh sách passkey của người dùng hiện tại. */
export function usePasskeyList() {
  return useQuery({
    queryKey: PASSKEY_LIST_KEY,
    queryFn: () => webauthnApi.listCredentials(),
    // Danh sách passkey thay đổi hiếm — cache lâu hơn mặc định một chút để không
    // gọi lại server mỗi lần mở tab hồ sơ.
    staleTime: 60_000,
    retry: false,
  });
}

/** Đăng ký passkey mới: lấy options → hỏi trình duyệt → gửi lên server. */
export function useRegisterPasskey() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const options = await webauthnApi.registerOptions();
      const payload = await createPasskey(options);
      return webauthnApi.register(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PASSKEY_LIST_KEY });
    },
  });
}

/** Gỡ bỏ một passkey. */
export function useDeletePasskey() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (credentialId: string) => webauthnApi.removeCredential(credentialId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PASSKEY_LIST_KEY });
    },
  });
}

/**
 * Đăng nhập bằng passkey.
 *
 * Trả về `login` để trang đăng nhập tự quyết định khi nào điều hướng — hook
 * này không tự `navigate` để giữ quyền kiểm soát với luồng đăng nhập bằng mật
 * khẩu đang có sẵn.
 */
export function useLoginWithPasskey() {
  const login = useAuthStore((s) => s.login);
  const [error, setError] = useState<string | null>(null);

  const signInWithPasskey = useCallback(
    async (email: string) => {
      setError(null);

      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail) {
        setError('Nhập email trước khi đăng nhập bằng passkey.');
        return null;
      }

      try {
        const options = await webauthnApi.loginOptions(normalizedEmail);
        const assertion = await getPasskeyAssertion(options);
        const session = await webauthnApi.login(assertion);

        const user: User = {
          id: session.user.id,
          email: session.user.email,
          full_name: session.user.fullName,
          role: session.user.role,
          avatar_url: session.user.avatarUrl,
        } as User;

        login(user, session.accessToken);
        return user;
      } catch (err) {
        const message = toPasskeyErrorMessage(err);
        if (!message) {
          // Người dùng huỷ — không báo lỗi.
          return null;
        }
        logger.warn('usePasskeys', 'Đăng nhập bằng passkey thất bại', {
          reason: message,
        });
        setError(message);
        return null;
      }
    },
    [login],
  );

  return { signInWithPasskey, error, setError };
}

/** Hook gộp cho trang đăng nhập: đăng nhậh bằng passkey + điều hướng. */
export function usePasskeyLoginFlow() {
  const navigate = useNavigate();
  const { signInWithPasskey, error, setError } = useLoginWithPasskey();

  const start = useCallback(
    async (email: string) => {
      const user = await signInWithPasskey(email);
      if (user) {
        navigate(homeForRole(user.role));
      }
    },
    [navigate, signInWithPasskey],
  );

  return { start, error, setError };
}
