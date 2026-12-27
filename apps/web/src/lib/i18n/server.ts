// SPDX-License-Identifier: AGPL-3.0-only
import { ar } from './locales/ar';
import { de } from './locales/de';
import { en } from './locales/en';
import { es } from './locales/es';
import { fa } from './locales/fa';
import { fr } from './locales/fr';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { tr } from './locales/tr';
import { zh } from './locales/zh';
import type { Locale, Messages } from './types';

const SERVER_LOCALE_MESSAGES: Readonly<Record<Locale, Messages>> = {
  en,
  fa,
  zh,
  es,
  ja,
  ko,
  de,
  fr,
  pt,
  ru,
  ar,
  tr,
};

/**
 * Server-only synchronous message lookup so only the active locale is serialized into
 * the initial HTML/Flight payload and the other 11 locale bundles are never shipped to clients.
 */
export function getServerMessages(locale: Locale): Messages {
  return SERVER_LOCALE_MESSAGES[locale] ?? en;
}
