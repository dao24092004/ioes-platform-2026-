import '@testing-library/jest-dom/vitest';
import { i18n } from '@/app/providers/I18nProvider';

/**
 * jsdom không có `matchMedia`, mà theme provider gọi nó lúc khởi tạo.
 */
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/**
 * i18n phải được init trước khi component nào gọi `useTranslation()`.
 * Dùng `lng: 'en'` cho test để assert chuỗi tiếng Anh ổn định.
 */
await i18n.changeLanguage('en');
