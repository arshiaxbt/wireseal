'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  DEFAULT_LOCALE,
  getLocaleDirection,
  getMessages,
  isRtlLocale,
  isValidLocale,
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

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  readonly initialLocale?: Locale;
  readonly children: React.ReactNode;
}) {
  const [locale, setLocaleState] = React.useState<Locale>(
    isValidLocale(initialLocale) ? initialLocale : DEFAULT_LOCALE,
  );

  // Sync cookie/localStorage only if document was rendered with default and localStorage had an explicit preference
  // without causing an SSR hydration mismatch (runs in effect).
  React.useEffect(() => {
    const htmlLang = document.documentElement.lang;
    if (isValidLocale(htmlLang) && htmlLang !== locale) {
      setLocaleState(htmlLang);
      return;
    }
    try {
      const hasCookie = document.cookie
        .split(';')
        .some((c) => c.trim().startsWith(`${LOCALE_COOKIE_NAME}=`));
      if (!hasCookie) {
        const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
        if (isValidLocale(stored) && stored !== locale) {
          persistLocaleToBrowser(stored);
          setLocaleState(stored);
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, [locale]);

  const setLocale = React.useCallback((next: Locale) => {
    if (!isValidLocale(next)) return;
    persistLocaleToBrowser(next);
    setLocaleState(next);
  }, []);

  const value = React.useMemo<I18nContextValue>(
    () => ({
      locale,
      dir: getLocaleDirection(locale),
      isRtl: isRtlLocale(locale),
      setLocale,
      t: getMessages(locale),
    }),
    [locale, setLocale],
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
      t: getMessages(DEFAULT_LOCALE),
    };
  }
  return ctx;
}
