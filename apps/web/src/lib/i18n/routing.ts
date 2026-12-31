// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from './types';

export const NON_DEFAULT_LOCALES = [
  'fa',
  'zh',
  'es',
  'ja',
  'ko',
  'de',
  'fr',
  'pt',
  'ru',
  'ar',
  'tr',
] as const;

export type NonDefaultLocale = (typeof NON_DEFAULT_LOCALES)[number];

/**
 * The 14 core routes that ship complete 12-language native translations.
 * English lives unprefixed (`/`, `/models`, ...); non-default locales live at
 * `/(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)` and `/<locale>/<route>`.
 */
export const LOCALIZED_ROUTES = [
  '/',
  '/models',
  '/chat',
  '/keys',
  '/verify',
  '/connect',
  '/status',
  '/observatory',
  '/pricing',
  '/free-ai-api',
  '/sandbox',
  '/about',
  '/contact',
  '/security',
] as const;

export type LocalizedRoute = (typeof LOCALIZED_ROUTES)[number];

/**
 * Public indexable subset of `LOCALIZED_ROUTES` emitted in `sitemap.xml`
 * (`/keys` is auth-interactive and intentionally excluded from the sitemap).
 */
export const SITEMAP_LOCALIZED_ROUTES = [
  '/',
  '/models',
  '/chat',
  '/verify',
  '/connect',
  '/status',
  '/observatory',
  '/pricing',
  '/free-ai-api',
  '/sandbox',
  '/about',
  '/contact',
  '/security',
] as const;

export const LOCALE_OG_CODES: Readonly<Record<Locale, string>> = {
  en: 'en_US',
  fa: 'fa_IR',
  zh: 'zh_CN',
  es: 'es_ES',
  ja: 'ja_JP',
  ko: 'ko_KR',
  de: 'de_DE',
  fr: 'fr_FR',
  pt: 'pt_BR',
  ru: 'ru_RU',
  ar: 'ar_SA',
  tr: 'tr_TR',
} as const;

const LOCALIZED_ROUTE_SET: ReadonlySet<string> = new Set<string>(LOCALIZED_ROUTES);
const PRIVATE_LOCALIZED_ROUTES: ReadonlySet<string> = new Set<string>(['/account']);
const LOCALE_PREFIX_RE = /^\/(en|fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(?:\/(.*))?$/;
export const LOCALIZED_RECEIPT_PERMALINK_RE = /^\/verify\/rcpt_[A-Za-z0-9_-]{8,64}$/;

export function isNonDefaultLocale(raw: unknown): raw is NonDefaultLocale {
  return (
    typeof raw === 'string' && (NON_DEFAULT_LOCALES as readonly string[]).includes(raw)
  );
}

export function normalizeRoutePath(pathname: string | null | undefined): string {
  if (!pathname || pathname === '/') return '/';
  const withLeadingSlash = pathname.startsWith('/') ? pathname : `/${pathname}`;
  if (withLeadingSlash.length <= 1 || !withLeadingSlash.endsWith('/')) {
    return withLeadingSlash;
  }
  let end = withLeadingSlash.length;
  while (end > 1 && withLeadingSlash.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return withLeadingSlash.slice(0, end);
}

export function isLocalizedBaseRoute(pathname: string): pathname is LocalizedRoute {
  return LOCALIZED_ROUTE_SET.has(normalizeRoutePath(pathname));
}

export function isLocalizedRoutePath(pathname: string): boolean {
  const normalized = normalizeRoutePath(pathname);
  return (
    LOCALIZED_ROUTE_SET.has(normalized) ||
    PRIVATE_LOCALIZED_ROUTES.has(normalized) ||
    LOCALIZED_RECEIPT_PERMALINK_RE.test(normalized)
  );
}

export interface ParsedLocalizedPath {
  readonly locale: Locale;
  readonly hasPrefix: boolean;
  readonly hasEnglishPrefix: boolean;
  readonly basePath: string;
  readonly isLocalizedRoute: boolean;
}

export function parseLocalizedPathname(
  pathname: string | null | undefined,
): ParsedLocalizedPath {
  const normalized = normalizeRoutePath(pathname);
  const match = LOCALE_PREFIX_RE.exec(normalized);
  if (!match) {
    return {
      locale: DEFAULT_LOCALE,
      hasPrefix: false,
      hasEnglishPrefix: false,
      basePath: normalized,
      isLocalizedRoute: isLocalizedRoutePath(normalized),
    };
  }

  const rawLocale = match[1] as Locale;
  const rest = match[2] ? `/${match[2]}` : '/';
  const basePath = normalizeRoutePath(rest);

  return {
    locale: rawLocale,
    hasPrefix: true,
    hasEnglishPrefix: rawLocale === DEFAULT_LOCALE,
    basePath,
    isLocalizedRoute: isLocalizedRoutePath(basePath),
  };
}

export function stripLocalePrefix(pathname: string | null | undefined): string {
  return parseLocalizedPathname(pathname).basePath;
}

/**
 * Formats an internal href for a given locale while preserving query strings and hashes.
 * Non-localized deep detail routes (guides, compare, providers, model details, etc.) stay
 * unprefixed so there are zero 404s or duplicate English-only SEO pages under `/<locale>/`.
 */
export function localizePath(href: string, locale: Locale): string {
  if (!href || !href.startsWith('/')) return href;

  const suffixIdx = href.search(/[?#]/);
  const pathPart = suffixIdx >= 0 ? href.slice(0, suffixIdx) : href;
  const suffix = suffixIdx >= 0 ? href.slice(suffixIdx) : '';

  const basePath = stripLocalePrefix(pathPart);
  if (!isLocalizedRoutePath(basePath) || locale === DEFAULT_LOCALE) {
    return `${basePath}${suffix}`;
  }

  const localizedBase = basePath === '/' ? `/${locale}` : `/${locale}${basePath}`;
  return `${localizedBase}${suffix}`;
}

export function buildLocalizedAlternates(
  route: LocalizedRoute,
  locale: Locale,
): NonNullable<Metadata['alternates']> {
  const languages: Record<string, string> = {};
  for (const loc of SUPPORTED_LOCALES) {
    languages[loc] = localizePath(route, loc);
  }
  languages['x-default'] = localizePath(route, DEFAULT_LOCALE);

  return {
    canonical: localizePath(route, locale),
    languages,
  };
}

export function buildSitemapLanguages(
  route: LocalizedRoute,
  rawAppUrl: string,
): Record<string, string> {
  const base = rawAppUrl.replace(/\/+$/, '');
  const toAbs = (path: string) => (path === '/' ? base : `${base}${path}`);
  const languages: Record<string, string> = {};
  for (const loc of SUPPORTED_LOCALES) {
    languages[loc] = toAbs(localizePath(route, loc));
  }
  languages['x-default'] = toAbs(localizePath(route, DEFAULT_LOCALE));
  return languages;
}
