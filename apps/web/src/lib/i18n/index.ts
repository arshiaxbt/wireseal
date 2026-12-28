// SPDX-License-Identifier: AGPL-3.0-only
import { en } from './locales/en';
import {
  DEFAULT_LOCALE,
  getLocaleDirection,
  isRtlLocale,
  isValidLocale,
  LOCALE_COOKIE_NAME,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  type Locale,
  type LocaleMeta,
  type Messages,
} from './types';

const loadedLocaleCache = new Map<Locale, Messages>([['en', en]]);

/**
 * Client-safe fallback returning English synchronously when no SSR `initialMessages` were supplied.
 * Non-English locales are loaded on demand via `loadLocaleMessages()` so fa/zh/es (~50 KB)
 * are completely excluded from the root client JS bundle.
 */
export function getDefaultMessages(): Messages {
  return en;
}

export async function loadLocaleMessages(locale: Locale): Promise<Messages> {
  const cached = loadedLocaleCache.get(locale);
  if (cached) return cached;

  let mod: Messages;
  switch (locale) {
    case 'fa':
      mod = (await import('./locales/fa')).fa;
      break;
    case 'zh':
      mod = (await import('./locales/zh')).zh;
      break;
    case 'es':
      mod = (await import('./locales/es')).es;
      break;
    case 'ja':
      mod = (await import('./locales/ja')).ja;
      break;
    case 'ko':
      mod = (await import('./locales/ko')).ko;
      break;
    case 'de':
      mod = (await import('./locales/de')).de;
      break;
    case 'fr':
      mod = (await import('./locales/fr')).fr;
      break;
    case 'pt':
      mod = (await import('./locales/pt')).pt;
      break;
    case 'ru':
      mod = (await import('./locales/ru')).ru;
      break;
    case 'ar':
      mod = (await import('./locales/ar')).ar;
      break;
    case 'tr':
      mod = (await import('./locales/tr')).tr;
      break;
    case 'en':
    default:
      mod = en;
      break;
  }

  loadedLocaleCache.set(locale, mod);
  return mod;
}

export function formatMessage(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  let out = template;
  for (const [k, v] of Object.entries(values)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}

export {
  DEFAULT_LOCALE,
  getLocaleDirection,
  isRtlLocale,
  isValidLocale,
  LOCALE_COOKIE_NAME,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  type Locale,
  type LocaleMeta,
  type Messages,
};

export function formatChatSubtitle(template: string, models: number, locale: string) {
  return formatMessage(template, { models: new Intl.NumberFormat(locale).format(models) });
}
