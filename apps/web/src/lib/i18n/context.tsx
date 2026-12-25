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

interface I18nContextValue {
  readonly locale: Locale;
  readonly dir: 'ltr' | 'rtl';
  readonly isRtl: boolean;
  readonly setLocale: (next: Locale) => void;
  readonly t: Messages;
}

const I18nContext = React.createContext<I18nContextValue | null>(null);

function persistLocaleToBrowser(next: Locale): void {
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
  try {
    const match = document.cookie.match(
      new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE_NAME}=(en|fa|zh|es)(?:;|$)`),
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
  readonly children: React.ReactNode;
}) {
  const safeInitialLocale = isValidLocale(initialLocale) ? initialLocale : DEFAULT_LOCALE;
  const [locale, setLocaleState] = React.useState<Locale>(safeInitialLocale);
  const [messagesByLocale, setMessagesByLocale] = React.useState<Partial<Record<Locale, Messages>>>(
    () => ({
      [safeInitialLocale]: initialMessages ?? getDefaultMessages(),
    }),
  );
  const switchSeqRef = React.useRef(0);

  const applyLocale = React.useCallback((next: Locale, persist: boolean) => {
    if (!isValidLocale(next)) return;
    const dir = getLocaleDirection(next);
    document.documentElement.lang = next;
    document.documentElement.dir = dir;
    if (persist) {
      persistLocaleToBrowser(next);
    }
    const seq = ++switchSeqRef.current;
    void loadLocaleMessages(next).then((loaded) => {
      if (switchSeqRef.current !== seq) return;
      setMessagesByLocale((prev) =>
        prev[next] === loaded ? prev : { ...prev, [next]: loaded },
      );
      setLocaleState(next);
    });
  }, []);

  // Sync cookie/html/localStorage preference on mount (after static shell hydration)
  React.useEffect(() => {
    const cookieLocale = readLocaleCookieFromBrowser();
    if (cookieLocale && cookieLocale !== locale) {
      applyLocale(cookieLocale, false);
      return;
    }
    const htmlLang = document.documentElement.lang;
    if (isValidLocale(htmlLang) && htmlLang !== locale) {
      applyLocale(htmlLang, false);
      return;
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
  }, [locale, applyLocale]);

  const setLocale = React.useCallback(
    (next: Locale) => {
      applyLocale(next, true);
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
      t: activeMessages,
    }),
    [locale, setLocale, activeMessages],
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
      t: getDefaultMessages(),
    };
  }
  return ctx;
}
