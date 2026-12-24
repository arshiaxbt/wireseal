'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  BookOpen,
  ChevronRight,
  Code2,
  Columns2,
  Gauge,
  KeyRound,
  Layers,
  Monitor,
  Moon,
  Plus,
  Search,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useWireseal, type ThemePreference } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { formatMessage, LOCALE_META, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';

export function AppShellFrame({
  pathname,
  children,
}: {
  readonly pathname: string;
  readonly children: React.ReactNode;
}) {
  const {
    modelCount,
    providerCount,
    githubRepoUrl,
    themePreference,
    cycleTheme,
    setPaletteOpen,
    openKeyModal,
  } = useWireseal();
  const { locale, setLocale, t } = useI18n();

  const [langMenuOpen, setLangMenuOpen] = React.useState(false);
  const [sidebarExpanded, setSidebarExpanded] = React.useState(false);
  const [shortcutHint, setShortcutHint] = React.useState('Ctrl+K');
  const langMenuRef = React.useRef<HTMLDivElement | null>(null);
  const langTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const langOptionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  React.useEffect(() => {
    if (
      typeof navigator !== 'undefined' &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ) {
      setShortcutHint('⌘K');
    }
    try {
      if (localStorage.getItem('wireseal-sidebar-expanded') === '1') {
        setSidebarExpanded(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const toggleSidebarExpanded = React.useCallback(() => {
    setSidebarExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('wireseal-sidebar-expanded', next ? '1' : '0');
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (!langMenuOpen) return;
    const activeIdx = Math.max(0, SUPPORTED_LOCALES.indexOf(locale));
    langOptionRefs.current[activeIdx]?.focus();

    function onDocClick(e: MouseEvent) {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLangMenuOpen(false);
        langTriggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [langMenuOpen, locale]);

  const handleLangOptionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = SUPPORTED_LOCALES.length;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      langOptionRefs.current[(idx + 1) % count]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      langOptionRefs.current[(idx - 1 + count) % count]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      langOptionRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      langOptionRefs.current[count - 1]?.focus();
    }
  };

  const navItems = React.useMemo(
    () =>
      [
        { href: '/models', label: t.nav.models, icon: Layers, count: modelCount },
        { href: '/keys', label: t.nav.keys, icon: KeyRound, count: providerCount },
        { href: '/playground', label: t.nav.arena, icon: Columns2, count: null },
        { href: '/verify', label: t.nav.verify, icon: ShieldCheck, count: null },
        { href: '/connect', label: t.nav.connect, icon: Code2, count: null },
      ] as const,
    [t.nav, modelCount, providerCount],
  );

  const themeLabel =
    themePreference === 'system'
      ? t.nav.themeSystem
      : themePreference === 'dark'
        ? t.nav.themeDark
        : t.nav.themeLight;
  const nextThemeLabel =
    themePreference === 'system'
      ? t.nav.themeDark
      : themePreference === 'dark'
        ? t.nav.themeLight
        : t.nav.themeSystem;

  const themeAriaLabel = formatMessage(t.nav.themeSwitchTemplate, {
    theme: t.nav.theme,
    current: themeLabel,
    next: nextThemeLabel,
  });

  const activeNavIndex = React.useMemo(() => {
    return navItems.findIndex(
      (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
    );
  }, [navItems, pathname]);

  const isStatusActive = pathname === '/status' || pathname.startsWith('/status/');
  const isObservatoryActive = pathname === '/observatory' || pathname.startsWith('/observatory/');
  const isDevelopersActive = pathname === '/developers' || pathname.startsWith('/developers/');

  const handleThemeClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      cycleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
    [cycleTheme],
  );

  const cycleLocale = React.useCallback(() => {
    const idx = SUPPORTED_LOCALES.indexOf(locale);
    const next: Locale = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? 'en';
    setLocale(next);
  }, [locale, setLocale]);

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground md:flex-row">
      {/* Desktop S3 Precision Rail (64px ↔ 228px Edge-Handle Expandable Dock, zero gray boxes, zero motion/react) */}
      <aside
        aria-label="Primary navigation"
        data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}
        className={cn(
          'relative z-30 hidden h-full shrink-0 flex-col justify-between border-e border-border bg-rail px-2.5 py-4 transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:flex',
          sidebarExpanded ? 'w-[228px]' : 'w-[64px]',
        )}
      >
        {/* S3 Edge-Handle Pill Chevron on the vertical border seam */}
        <button
          type="button"
          data-sidebar-toggle="true"
          aria-expanded={sidebarExpanded}
          aria-label={sidebarExpanded ? t.nav.collapseSidebar : t.nav.expandSidebar}
          title={sidebarExpanded ? t.nav.collapseSidebar : t.nav.expandSidebar}
          onClick={toggleSidebarExpanded}
          className="absolute -end-[11px] top-1/2 z-40 flex h-[42px] w-[22px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-rail text-muted-foreground shadow-md transition-colors hover:border-verified hover:text-verified instrument-press"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
              sidebarExpanded && 'rotate-180',
            )}
          />
        </button>

        <div className="flex flex-col gap-3.5">
          {/* Brand Logo + Wordmark */}
          <Link
            href="/"
            aria-label={t.nav.homeAriaLabel}
            className="flex h-10 w-full items-center gap-2.5 overflow-hidden rounded-xl px-2 text-foreground instrument-press"
          >
            <WiresealLogo size={28} />
            <span
              className={cn(
                'truncate text-[14.5px] font-semibold tracking-[-0.025em] transition-opacity duration-150',
                sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
              )}
            >
              Wireseal
            </span>
          </Link>

          {/* Universal Magnifying-Glass Search Trigger */}
          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={`${t.nav.search} (${shortcutHint})`}
              className={cn(
                'flex h-9 w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-xl px-[13px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground instrument-press',
                sidebarExpanded
                  ? 'border border-border bg-surface hover:border-border-strong'
                  : 'border border-transparent',
              )}
            >
              <Search className="size-4 shrink-0" aria-hidden="true" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-start text-xs transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.search}
              </span>
              <span
                dir="ltr"
                className={cn(
                  'shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {shortcutHint}
              </span>
            </button>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.search}{' '}
                <span className="ms-1 font-mono text-[10px] text-muted-foreground">
                  {shortcutHint}
                </span>
              </span>
            )}
          </div>

          <nav aria-label="Main routes" className="relative flex flex-col gap-1">
            {navItems.map((item, idx) => {
              const Icon = item.icon;
              const isActive = idx === activeNavIndex;
              return (
                <div key={item.href} className="rail-item relative flex items-center">
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
                    />
                  )}
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={item.label}
                    className={cn(
                      'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] instrument-press',
                      isActive
                        ? 'bg-surface font-semibold text-foreground'
                        : 'font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                    )}
                  >
                    <Icon className="relative z-10 size-4 shrink-0" aria-hidden="true" />
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate transition-opacity duration-150',
                        sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                      )}
                    >
                      {item.label}
                    </span>
                    {item.count !== null && (
                      <span
                        dir="ltr"
                        className={cn(
                          'shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums transition-opacity duration-150',
                          sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                        )}
                      >
                        {item.count}
                      </span>
                    )}
                  </Link>
                  {!sidebarExpanded && (
                    <span
                      aria-hidden="true"
                      className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
                    >
                      {item.label}
                    </span>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col gap-1 border-t border-border/70 pt-3">
          <div className="rail-item relative flex items-center">
            {isObservatoryActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
              />
            )}
            <Link
              href="/observatory"
              aria-current={isObservatoryActive ? 'page' : undefined}
              aria-label={t.nav.observatory}
              className={cn(
                'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium instrument-press',
                isObservatoryActive
                  ? 'bg-surface font-semibold text-verified'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Gauge className="size-4 shrink-0" aria-hidden="true" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.observatory}
              </span>
            </Link>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.observatory}
              </span>
            )}
          </div>

          <div className="rail-item relative flex items-center">
            {isDevelopersActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
              />
            )}
            <Link
              href="/developers"
              aria-current={isDevelopersActive ? 'page' : undefined}
              aria-label={t.nav.docs}
              className={cn(
                'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium instrument-press',
                isDevelopersActive
                  ? 'bg-surface font-semibold text-verified'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <BookOpen className="size-4 shrink-0" aria-hidden="true" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.docs}
              </span>
            </Link>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.docs}
              </span>
            )}
          </div>

          <div className="rail-item relative flex items-center">
            {isStatusActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
              />
            )}
            <Link
              href="/status"
              aria-current={isStatusActive ? 'page' : undefined}
              aria-label={t.nav.status}
              className={cn(
                'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium instrument-press',
                isStatusActive
                  ? 'bg-surface font-semibold text-verified'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Activity className="size-4 shrink-0" aria-hidden="true" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.status}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.85)] transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              />
            </Link>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.status}
              </span>
            )}
          </div>

          {/* Language Switcher (EN · فا · 中文 · ES) */}
          <div ref={langMenuRef} className="rail-item relative flex items-center">
            <button
              ref={langTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={langMenuOpen}
              aria-label={`${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              className="flex h-9 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <span className="inline-flex w-4 shrink-0 items-center justify-center font-mono text-[10.5px] font-semibold">
                {LOCALE_META[locale].shortLabel}
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-start transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.language}
              </span>
              <span
                className={cn(
                  'shrink-0 font-mono text-[10px] text-muted-foreground transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {LOCALE_META[locale].nativeName}
              </span>
            </button>
            {!langMenuOpen && !sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.language}: {LOCALE_META[locale].nativeName}
              </span>
            )}
            {langMenuOpen && (
              <div
                role="menu"
                aria-label={t.nav.language}
                className="panel-enter absolute bottom-0 start-full z-50 ms-2 w-36 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1 shadow-2xl"
              >
                {SUPPORTED_LOCALES.map((code, idx) => {
                  const meta = LOCALE_META[code];
                  const active = code === locale;
                  return (
                    <button
                      key={code}
                      ref={(el) => {
                        langOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onKeyDown={(e) => handleLangOptionKeyDown(e, idx)}
                      onClick={() => {
                        setLocale(code);
                        setLangMenuOpen(false);
                        langTriggerRef.current?.focus();
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition-colors',
                        active
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : 'text-foreground hover:bg-surface-hover',
                      )}
                    >
                      <span>{meta.nativeName}</span>
                      <span className="font-mono text-[10px] opacity-80">{meta.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={handleThemeClick}
              aria-label={themeAriaLabel}
              className="flex h-9 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <span className="shrink-0" aria-hidden="true">
                <ThemeIcon themePreference={themePreference} />
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-start transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.theme}: {themeLabel}
              </span>
            </button>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {t.nav.theme}: {themeLabel}
              </span>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Compact Top Utility Bar (<md): generous 36px touch targets */}
      <header
        aria-label="Mobile utilities"
        className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-rail/90 px-3 backdrop-blur-xl md:hidden"
      >
        <Link
          href="/"
          aria-label="Wireseal Home"
          className="flex min-w-0 items-center gap-1.5 text-foreground instrument-press"
        >
          <WiresealLogo size={22} />
          <span className="truncate text-xs font-semibold tracking-tight">Wireseal</span>
        </Link>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/status"
            aria-current={isStatusActive ? 'page' : undefined}
            aria-label={t.nav.status}
            className={cn(
              'inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium whitespace-nowrap instrument-press',
              isStatusActive
                ? 'border-transparent bg-primary text-primary-foreground'
                : 'border-border bg-surface text-muted-foreground hover:text-foreground',
            )}
          >
            <Activity className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t.nav.status}</span>
          </Link>

          <button
            type="button"
            onClick={cycleLocale}
            aria-label={`${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`}
            className="inline-flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface px-2 font-mono text-[10.5px] font-semibold text-muted-foreground hover:text-foreground instrument-press"
          >
            {LOCALE_META[locale].shortLabel}
          </button>

          <button
            type="button"
            onClick={handleThemeClick}
            aria-label={themeAriaLabel}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:text-foreground instrument-press"
          >
            <ThemeIcon themePreference={themePreference} />
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={`${t.nav.search} (${shortcutHint})`}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:text-foreground instrument-press"
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="main-content"
        className="relative z-10 min-h-0 min-w-0 flex-1 overflow-y-auto pb-16 md:pb-0"
      >
        <div key={pathname} className="flex min-h-full flex-col">
          <div className="min-h-0 flex-1">{children}</div>
          <footer
            aria-label="Legal and security links"
            className={cn(
              'mx-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-border/60 px-5 py-4 text-[11px] text-muted-foreground sm:px-8 lg:px-10',
              pathname === '/privacy' ||
              pathname === '/terms' ||
              pathname === '/security' ||
              pathname === '/about' ||
              pathname === '/contact'
                ? 'max-w-4xl'
                : 'max-w-[1360px]',
            )}
          >
            <span className="font-mono text-[10.5px]">Wireseal</span>
            <nav aria-label="Legal" className="flex flex-wrap items-center gap-3">
              <Link href="/observatory" className="hover:text-foreground md:hidden">
                {t.nav.observatory}
              </Link>
              <span aria-hidden="true" className="opacity-35 md:hidden">
                ·
              </span>
              <Link href="/developers" className="hover:text-foreground md:hidden">
                {t.nav.docs}
              </Link>
              <span aria-hidden="true" className="opacity-35 md:hidden">
                ·
              </span>
              <Link href="/privacy" className="hover:text-foreground">
                {t.common.privacy}
              </Link>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
              <Link href="/terms" className="hover:text-foreground">
                {t.common.terms}
              </Link>
              <span aria-hidden="true" className="opacity-35">
                ·
              </span>
              <Link href="/security" className="hover:text-foreground">
                {t.common.security}
              </Link>
              <span aria-hidden="true" className="h-3 w-px bg-border" />
              <a
                href="https://x.com/Wireseal"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Wireseal on X"
                title="X"
                data-footer-x="true"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-3.5">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </a>
              <a
                href={githubRepoUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Wireseal on GitHub"
                title="GitHub"
                data-footer-github="true"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-4">
                  <path d="M12 0.296C5.37 0.296 0 5.67 0 12.297c0 5.302 3.438 9.8 8.205 11.387.6.111.82-.261.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.51 11.51 0 0 1 12 6.1c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222 0 1.606-.014 2.898-.014 3.293 0 .319.216.694.825.576C20.565 22.092 24 17.592 24 12.297 24 5.67 18.627 0.296 12 0.296Z" />
                </svg>
              </a>
            </nav>
          </footer>
        </div>
      </main>

      {/* Mobile Bottom Precision Bar (<md) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-border bg-rail px-1 backdrop-blur-2xl md:hidden"
      >
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const isActive = idx === activeNavIndex;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'relative flex h-full min-w-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-medium whitespace-nowrap instrument-press',
                isActive ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 top-0 h-[2px] rounded-b-full bg-verified"
                />
              )}
              <Icon className={cn('size-4', isActive && 'text-verified')} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => openKeyModal()}
          aria-label={t.nav.getFreeKey}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground instrument-press"
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
}

function ThemeIcon({ themePreference }: { readonly themePreference: ThemePreference }) {
  const Icon = themePreference === 'system' ? Monitor : themePreference === 'dark' ? Moon : Sun;
  return <Icon className="size-4" aria-hidden="true" />;
}
