// SPDX-License-Identifier: AGPL-3.0-only
import { en } from './locales/en';
import { es } from './locales/es';
import { fa } from './locales/fa';
import { zh } from './locales/zh';
import type { Locale, Messages } from './types';

const SERVER_LOCALE_MESSAGES: Readonly<Record<Locale, Messages>> = {
  en,
  fa,
  zh,
  es,
};

/**
 * Server-only synchronous message lookup so only the active locale is serialized into
 * the initial HTML/Flight payload and the other 3 locale bundles are never shipped to clients.
 */
export function getServerMessages(locale: Locale): Messages {
  return SERVER_LOCALE_MESSAGES[locale] ?? en;
}
