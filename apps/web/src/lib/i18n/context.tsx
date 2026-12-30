'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  DEFAULT_LOCALE,
  getDefaultMessages,
  getLocaleDirection,
  isRtlLocale,
  isValidLocale,
  loadLocaleMessages,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  type Locale,
  type Messages,
} from './index';
import {
  localizePath,
  normalizeRoutePath,
  parseLocalizedPathname,
} from './routing';

interface I18nNavigator {
  readonly pathname: string;
  readonly push: (href: string) => void;
}

interface I18nContextValue {
  readonly locale: Locale;
  readonly dir: 'ltr' | 'rtl';
  readonly isRtl: boolean;
  readonly setLocale: (next: Locale) => void;
  readonly syncRouteLocale: (next: Locale, preloadedMessages?: Messages) => void;
  readonly syncNavigator: (nav: I18nNavigator) => void;
  readonly t: Messages;
}

const I18nContext = React.createContext<I18nContextValue | null>(null);

function persistLocaleToBrowser(next: Locale): void {
  if (typeof document === 'undefined') return;
  const dir = getLocaleDirection(next);
  document.documentElement.lang = next;
  document.documentElement.dir = dir;
  try {
    document.cookie = `${LOCALE_COOKIE_NAME}=${next}; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch {
    // Ignore cookie errors in restricted environments
  }
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function readLocaleCookieFromBrowser(): Locale | null {
  if (typeof document === 'undefined') return null;
  try {
    const match = document.cookie.match(
      new RegExp(
        `(?:^|;\\s*)${LOCALE_COOKIE_NAME}=(en|fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(?:;|$)`,
      ),
    );
    const val = match?.[1];
    return isValidLocale(val) ? val : null;
  } catch {
    return null;
  }
}

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  initialMessages,
  children,
}: {
  readonly initialLocale?: Locale;
  readonly initialMessages?: Messages;
  readonly children?: React.ReactNode;
}) {
  const safeInitialLocale = isValidLocale(initialLocale) ? initialLocale : DEFAULT_LOCALE;
  const [locale, setLocaleState] = React.useState<Locale>(safeInitialLocale);
  const [messagesByLocale, setMessagesByLocale] = React.useState<Partial<Record<Locale, Messages>>>(
    () => ({
      [safeInitialLocale]: initialMessages ?? getDefaultMessages(),
    }),
  );
  const switchSeqRef = React.useRef(0);
  const navigatorRef = React.useRef<I18nNavigator | null>(null);
  const [routePathname, setRoutePathname] = React.useState<string | null>(null);

  const applyLocale = React.useCallback(
    (next: Locale, persist: boolean, preloadedMessages?: Messages) => {
      if (!isValidLocale(next)) return;
      const dir = getLocaleDirection(next);
      if (typeof document !== 'undefined') {
        document.documentElement.lang = next;
        document.documentElement.dir = dir;
        if (persist) {
          persistLocaleToBrowser(next);
        }
      }
      if (preloadedMessages) {
        switchSeqRef.current += 1;
        setMessagesByLocale((prev) =>
          prev[next] === preloadedMessages ? prev : { ...prev, [next]: preloadedMessages },
        );
        setLocaleState(next);
        return;
      }
      const seq = ++switchSeqRef.current;
      void loadLocaleMessages(next).then((loaded) => {
        if (switchSeqRef.current !== seq) return;
        setMessagesByLocale((prev) =>
          prev[next] === loaded ? prev : { ...prev, [next]: loaded },
        );
        setLocaleState(next);
      });
    },
    [],
  );

  const syncRouteLocale = React.useCallback(
    (next: Locale, preloadedMessages?: Messages) => {
      applyLocale(next, true, preloadedMessages);
    },
    [applyLocale],
  );

  const syncNavigator = React.useCallback((nav: I18nNavigator) => {
    navigatorRef.current = nav;
    setRoutePathname((prev) => (prev === nav.pathname ? prev : nav.pathname));
  }, []);

  // Sync URL locale on localized routes, or fall back to cookie/localStorage on English-only routes
  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (routePathname !== null) {
        const parsed = parseLocalizedPathname(routePathname);
        if (parsed.hasPrefix && !parsed.hasEnglishPrefix && parsed.isLocalizedRoute) {
          if (parsed.locale !== locale) {
            applyLocale(parsed.locale, true);
          } else {
            persistLocaleToBrowser(parsed.locale);
          }
          return;
        }
        if (!parsed.hasPrefix && parsed.isLocalizedRoute) {
          if (locale !== DEFAULT_LOCALE) {
            applyLocale(DEFAULT_LOCALE, false);
          } else if (typeof document !== 'undefined') {
            document.documentElement.lang = DEFAULT_LOCALE;
            document.documentElement.dir = 'ltr';
          }
          return;
        }
      }

      const cookieLocale = readLocaleCookieFromBrowser();
      if (cookieLocale && cookieLocale !== locale) {
        applyLocale(cookieLocale, false);
        return;
      }
      if (typeof document !== 'undefined') {
        const htmlLang = document.documentElement.lang;
        if (isValidLocale(htmlLang) && htmlLang !== locale) {
          applyLocale(htmlLang, false);
          return;
        }
      }
      if (!cookieLocale) {
        try {
          const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
          if (isValidLocale(stored) && stored !== locale) {
            applyLocale(stored, true);
          }
        } catch {
          // Ignore storage access errors
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [routePathname, locale, applyLocale]);

  const setLocale = React.useCallback(
    (next: Locale) => {
      applyLocale(next, true);

      const nav = navigatorRef.current;
      if (!nav) return;

      const parsed = parseLocalizedPathname(nav.pathname);
      if (!parsed.isLocalizedRoute) return;

      const targetPath = localizePath(parsed.basePath, next);
      if (targetPath === normalizeRoutePath(nav.pathname)) return;

      const search = typeof window !== 'undefined' ? window.location.search : '';
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      nav.push(`${targetPath}${search}${hash}`);
    },
    [applyLocale],
  );

  const activeMessages =
    messagesByLocale[locale] ?? initialMessages ?? getDefaultMessages();

  const value = React.useMemo<I18nContextValue>(
    () => ({
      locale,
      dir: getLocaleDirection(locale),
      isRtl: isRtlLocale(locale),
      setLocale,
      syncRouteLocale,
      syncNavigator,
      t: activeMessages,
    }),
    [locale, setLocale, syncRouteLocale, syncNavigator, activeMessages],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Mounted inside `app/[locale]/layout.tsx` so non-default localized URLs
 * (`/fa/...`, `/zh/...`, `/es/...`) SSR-render real translated HTML immediately
 * without bundling non-English dictionaries into the root English layout, while
 * syncing the preloaded dictionary up to global overlays on hydration.
 */
export function LocaleRouteProvider({
  locale,
  initialMessages,
  children,
}: {
  readonly locale: Locale;
  readonly initialMessages: Messages;
  readonly children?: React.ReactNode;
}) {
  const parent = React.useContext(I18nContext);
  const parentSyncRouteLocale = parent?.syncRouteLocale;
  const parentSetLocale = parent?.setLocale;
  const parentSyncNavigator = parent?.syncNavigator;

  React.useEffect(() => {
    parentSyncRouteLocale?.(locale, initialMessages);
  }, [parentSyncRouteLocale, locale, initialMessages]);

  const value = React.useMemo<I18nContextValue>(
    () => ({
      locale,
      dir: getLocaleDirection(locale),
      isRtl: isRtlLocale(locale),
      setLocale: parentSetLocale ?? (() => {}),
      syncRouteLocale: parentSyncRouteLocale ?? (() => {}),
      syncNavigator: parentSyncNavigator ?? (() => {}),
      t: initialMessages,
    }),
    [locale, initialMessages, parentSetLocale, parentSyncRouteLocale, parentSyncNavigator],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = React.useContext(I18nContext);
  if (!ctx) {
    return {
      locale: DEFAULT_LOCALE,
      dir: 'ltr',
      isRtl: false,
      setLocale: () => {},
      syncRouteLocale: () => {},
      syncNavigator: () => {},
      t: getDefaultMessages(),
    };
  }
  return ctx;
}
