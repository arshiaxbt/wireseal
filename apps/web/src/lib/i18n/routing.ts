// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { DEFAULT_LOCALE, type Locale } from './types';

export const NON_DEFAULT_LOCALES = ['fa', 'zh', 'es'] as const;

export type NonDefaultLocale = (typeof NON_DEFAULT_LOCALES)[number];

/**
 * The 7 interactive app routes that ship full EN/FA/ZH/ES UI translations.
 * English lives unprefixed (`/`, `/models`, ...); non-default locales live at
 * `/(fa|zh|es)` and `/(fa|zh|es)/<route>`.
 */
export const LOCALIZED_ROUTES = [
  '/',
  '/models',
  '/chat',
  '/keys',
  '/verify',
  '/connect',
  '/status',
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
] as const;

export const LOCALE_OG_CODES: Readonly<Record<Locale, string>> = {
  en: 'en_US',
  fa: 'fa_IR',
  zh: 'zh_CN',
  es: 'es_ES',
} as const;

const LOCALIZED_ROUTE_SET: ReadonlySet<string> = new Set<string>(LOCALIZED_ROUTES);
const LOCALE_PREFIX_RE = /^\/(en|fa|zh|es)(?:\/(.*))?$/;

export function isNonDefaultLocale(raw: unknown): raw is NonDefaultLocale {
  return (
    typeof raw === 'string' && (NON_DEFAULT_LOCALES as readonly string[]).includes(raw)
  );
}

export function normalizeRoutePath(pathname: string | null | undefined): string {
  if (!pathname || pathname === '/') return '/';
  const withLeadingSlash = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const trimmed =
    withLeadingSlash.length > 1 && withLeadingSlash.endsWith('/')
      ? withLeadingSlash.replace(/\/+$/, '') || '/'
      : withLeadingSlash;
  return trimmed;
}

export function isLocalizedBaseRoute(pathname: string): pathname is LocalizedRoute {
  return LOCALIZED_ROUTE_SET.has(normalizeRoutePath(pathname));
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
      isLocalizedRoute: LOCALIZED_ROUTE_SET.has(normalized),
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
    isLocalizedRoute: LOCALIZED_ROUTE_SET.has(basePath),
  };
}

export function stripLocalePrefix(pathname: string | null | undefined): string {
  return parseLocalizedPathname(pathname).basePath;
}

/**
 * Formats an internal href for a given locale while preserving query strings and hashes.
 * Non-localized routes (guides, compare, providers, model details, etc.) stay unprefixed
 * so there are zero 404s or duplicate English-only SEO pages under `/fa/`, `/zh/`, `/es/`.
 */
export function localizePath(href: string, locale: Locale): string {
  if (!href || !href.startsWith('/')) return href;

  const suffixIdx = href.search(/[?#]/);
  const pathPart = suffixIdx >= 0 ? href.slice(0, suffixIdx) : href;
  const suffix = suffixIdx >= 0 ? href.slice(suffixIdx) : '';

  const basePath = stripLocalePrefix(pathPart);
  if (!isLocalizedBaseRoute(basePath) || locale === DEFAULT_LOCALE) {
    return `${basePath}${suffix}`;
  }

  const localizedBase = basePath === '/' ? `/${locale}` : `/${locale}${basePath}`;
  return `${localizedBase}${suffix}`;
}

export function buildLocalizedAlternates(
  route: LocalizedRoute,
  locale: Locale,
): NonNullable<Metadata['alternates']> {
  return {
    canonical: localizePath(route, locale),
    languages: {
      en: localizePath(route, 'en'),
      fa: localizePath(route, 'fa'),
      zh: localizePath(route, 'zh'),
      es: localizePath(route, 'es'),
      'x-default': localizePath(route, 'en'),
    },
  };
}

export function buildSitemapLanguages(
  route: LocalizedRoute,
  rawAppUrl: string,
): Record<string, string> {
  const base = rawAppUrl.replace(/\/+$/, '');
  const toAbs = (path: string) => (path === '/' ? base : `${base}${path}`);
  return {
    en: toAbs(localizePath(route, 'en')),
    fa: toAbs(localizePath(route, 'fa')),
    zh: toAbs(localizePath(route, 'zh')),
    es: toAbs(localizePath(route, 'es')),
    'x-default': toAbs(localizePath(route, 'en')),
  };
}
