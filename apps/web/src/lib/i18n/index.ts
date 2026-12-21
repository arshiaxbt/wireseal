// SPDX-License-Identifier: AGPL-3.0-only
import { en } from './locales/en';
import { es } from './locales/es';
import { fa } from './locales/fa';
import { zh } from './locales/zh';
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

const LOCALE_MESSAGES: Readonly<Record<Locale, Messages>> = {
  en,
  fa,
  zh,
  es,
};

export function getMessages(locale: Locale): Messages {
  return LOCALE_MESSAGES[locale] ?? en;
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
