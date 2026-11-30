import React from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import i18n from 'i18next';

import viCommon from '@/locales/vi/common.json';
import enCommon from '@/locales/en/common.json';
import viQuestionBank from '@/locales/vi/questionBank.json';
import enQuestionBank from '@/locales/en/questionBank.json';

/**
 * `questionBank.json` đã nest sẵn dưới key `questionBank`, nên phải gộp vào
 * namespace `common` thay vì khai báo thành namespace riêng — nếu không,
 * `t('questionBank.title')` sẽ tìm `common.questionBank.questionBank.title`.
 *
 * Cách dùng trong component: `const { t } = useTranslation();` rồi
 * `t('questionBank.search.button')`.
 */
const resources = {
  vi: {
    common: { ...viCommon, questionBank: viQuestionBank.questionBank },
  },
  en: {
    common: { ...enCommon, questionBank: enQuestionBank.questionBank },
  },
};

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: 'vi',
    fallbackLng: 'en',
    supportedLngs: ['en', 'vi'],
    ns: ['common'],
    defaultNS: 'common',
    interpolation: {
      escapeValue: false,
    },
    react: {
      useSuspense: false,
    },
  });

interface I18nProviderProps {
  children: React.ReactNode;
}

/**
 * Instance i18n đã init sẵn ở module scope nên test có thể import trực tiếp
 * để assert chuỗi đã dịch (thay vì mock `react-i18next`).
 */
export { i18n, resources };

const I18nProvider: React.FC<I18nProviderProps> = ({ children }) => {
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
};

export default I18nProvider;
