// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from './types';

// Recovery must work even when the current language bundle cannot be downloaded.
export const RELOAD_PAGE: Record<Locale, string> = {
  en: 'Reload page',
  ar: 'إعادة تحميل الصفحة',
  de: 'Seite neu laden',
  es: 'Recargar página',
  fa: 'بارگذاری دوبارهٔ صفحه',
  fr: 'Recharger la page',
  ja: 'ページを再読み込み',
  ko: '페이지 새로고침',
  pt: 'Recarregar página',
  ru: 'Обновить страницу',
  tr: 'Sayfayı yenile',
  zh: '重新加载页面',
};
