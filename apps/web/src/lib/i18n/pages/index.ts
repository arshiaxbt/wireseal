// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from '../types';
import type { LocalizedPagesCopy } from '../pages-types';
import { arPages } from './ar';
import { dePages } from './de';
import { enPages } from './en';
import { esPages } from './es';
import { faPages } from './fa';
import { frPages } from './fr';
import { jaPages } from './ja';
import { koPages } from './ko';
import { ptPages } from './pt';
import { ruPages } from './ru';
import { trPages } from './tr';
import { zhPages } from './zh';

const SERVER_PAGES_COPY: Readonly<Record<Locale, LocalizedPagesCopy>> = {
  en: enPages,
  fa: faPages,
  zh: zhPages,
  es: esPages,
  ja: jaPages,
  ko: koPages,
  de: dePages,
  fr: frPages,
  pt: ptPages,
  ru: ruPages,
  ar: arPages,
  tr: trPages,
};

/**
 * Server-only lookup for localized route SEO metadata and static page copy.
 * Never imported by client components so zero bytes leak into browser JS bundles.
 */
export function getServerPagesCopy(locale: Locale): LocalizedPagesCopy {
  return SERVER_PAGES_COPY[locale] ?? enPages;
}
