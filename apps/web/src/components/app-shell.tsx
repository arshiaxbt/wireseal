'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  ChevronRight,
  Code2,
  Columns2,
  Compass,
  Globe,
  KeyRound,
  Layers,
  Monitor,
  Moon,
  Plus,
  Search,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { useWireseal, type ThemePreference } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { formatMessage, LOCALE_META, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/' || pathname === '/oauth/authorize') {
    return <>{children}</>;
  }
  return <AppShellFrame pathname={pathname}>{children}</AppShellFrame>;
}

function AppShellFrame({
  pathname,
  children,
}: {
  readonly pathname: string;
  readonly children: React.ReactNode;
}) {
  const {
    directory,
    githubRepoUrl,
    themePreference,
    cycleTheme,
    setPaletteOpen,
    openKeyModal,
    openWizard,
  } = useWireseal();
  const { locale, setLocale, t } = useI18n();
  const reduceMotion = useReducedMotion();

  const [langMenuOpen, setLangMenuOpen] = React.useState(false);
  const [sidebarExpanded, setSidebarExpanded] = React.useState(false);
  const [shortcutHint, setShortcutHint] = React.useState('Ctrl+K');
  const langMenuRef = React.useRef<HTMLDivElement | null>(null);
  const hasMountedRef = React.useRef(false);

  React.useEffect(() => {
    hasMountedRef.current = true;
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
    function onDocClick(e: MouseEvent) {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setLangMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onEsc);
    };
  }, [langMenuOpen]);

  const totalModelsCount = directory.models.length + MEDIA_MODELS.length;
  const totalProvidersCount = directory.providers.length;

  const navItems = React.useMemo(
    () =>
      [
        { href: '/models', label: t.nav.models, icon: Layers, count: totalModelsCount },
        { href: '/keys', label: t.nav.keys, icon: KeyRound, count: totalProvidersCount },
        { href: '/playground', label: t.nav.arena, icon: Columns2, count: null },
        { href: '/verify', label: t.nav.verify, icon: ShieldCheck, count: null },
        { href: '/connect', label: t.nav.connect, icon: Code2, count: null },
      ] as const,
    [t.nav, totalModelsCount, totalProvidersCount],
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
      {/* Desktop S3 Precision Rail (64px ↔ 228px Edge-Handle Expandable Dock, zero gray boxes) */}
      <aside
        aria-label="Primary navigation"
        data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}
        className={cn(
          'relative z-30 hidden h-full shrink-0 flex-col justify-between border-e border-border bg-rail px-2.5 py-4 md:flex',
          reduceMotion
            ? ''
            : 'transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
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

        <LayoutGroup id="app-shell-rail">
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

          {/* Universal Magnifying-Glass Search Trigger (morphs into Search · Ctrl+K bar when expanded) */}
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
              <Search className="size-4 shrink-0" />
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
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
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
                    <motion.span
                      layoutId="rail-active-edge"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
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
                    <Icon className="relative z-10 size-4 shrink-0" />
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
                    <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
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
            <button
              type="button"
              onClick={openWizard}
              aria-label={t.nav.quickSetup}
              className="flex h-9 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium text-muted-foreground hover:bg-surface-hover hover:text-verified instrument-press"
            >
              <Compass className="size-4 shrink-0" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-start transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {t.nav.quickSetup}
              </span>
            </button>
            {!sidebarExpanded && (
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                {t.nav.quickSetup}
              </span>
            )}
          </div>

          <div className="rail-item relative flex items-center">
            {isStatusActive && (
              <motion.span
                layoutId="rail-active-edge"
                aria-hidden="true"
                transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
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
              <Activity className="size-4 shrink-0" />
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
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                {t.nav.status}
              </span>
            )}
          </div>

          {/* Language Switcher (EN · فا · 中文 · ES) */}
          <div ref={langMenuRef} className="rail-item relative flex items-center">
            <button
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
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                {t.nav.language}: {LOCALE_META[locale].nativeName}
              </span>
            )}
            <AnimatePresence>
              {langMenuOpen && (
                <motion.div
                  key="lang-menu"
                  role="menu"
                  aria-label={t.nav.language}
                  initial={
                    reduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, transform: 'translateY(-4px)' }
                  }
                  animate={
                    reduceMotion
                      ? { opacity: 1, transition: { duration: 0.08, ease: EASE_OUT } }
                      : {
                          opacity: 1,
                          transform: 'translateY(0px)',
                          transition: { duration: 0.15, ease: EASE_OUT },
                        }
                  }
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.06, ease: EASE_OUT } }
                      : {
                          opacity: 0,
                          transform: 'translateY(-4px)',
                          transition: { duration: 0.11, ease: EASE_OUT },
                        }
                  }
                  className="absolute bottom-0 start-full z-50 ms-2 w-36 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1 shadow-2xl"
                >
                  {SUPPORTED_LOCALES.map((code) => {
                    const meta = LOCALE_META[code];
                    const active = code === locale;
                    return (
                      <button
                        key={code}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          setLocale(code);
                          setLangMenuOpen(false);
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
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={handleThemeClick}
              aria-label={themeAriaLabel}
              className="flex h-9 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <span className="shrink-0">
                <ThemeMorphIcon themePreference={themePreference} reduceMotion={reduceMotion} />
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
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                {t.nav.theme}: {themeLabel}
              </span>
            )}
          </div>
        </div>
        </LayoutGroup>
      </aside>

      {/* Mobile Compact Top Utility Bar (<md): ensures Live Status, Quick Setup & ⌘K Search are 100% reachable on 375px */}
      <header
        aria-label="Mobile utilities"
        className="relative z-30 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-rail/90 px-3 backdrop-blur-xl md:hidden"
      >
        <Link
          href="/"
          aria-label="Wireseal Home"
          className="flex min-w-0 items-center gap-1.5 text-foreground instrument-press"
        >
          <WiresealLogo size={22} />
          <span className="hidden truncate text-xs font-semibold tracking-tight min-[360px]:inline">
            Wireseal
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/status"
            aria-current={isStatusActive ? 'page' : undefined}
            aria-label={t.nav.status}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[10.5px] font-medium whitespace-nowrap instrument-press',
              isStatusActive
                ? 'border-transparent bg-primary text-primary-foreground'
                : 'border-border bg-surface text-muted-foreground hover:text-foreground',
            )}
          >
            <Activity className="size-3 shrink-0" />
            <span>{t.nav.status}</span>
          </Link>

          <button
            type="button"
            onClick={openWizard}
            aria-label={t.nav.quickSetup}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-verified-border bg-verified-bg px-2 text-[10.5px] font-medium text-verified whitespace-nowrap instrument-press"
          >
            <Compass className="size-3 shrink-0" />
            <span>{t.nav.quickSetup}</span>
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={`${t.nav.search} (${shortcutHint})`}
            className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:text-foreground instrument-press"
          >
            <Search className="size-3.5 shrink-0" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="main-content"
        className="relative z-10 min-h-0 min-w-0 flex-1 overflow-y-auto pb-16 md:pb-0"
      >
        <motion.div
          key={pathname}
          initial={
            !hasMountedRef.current
              ? false
              : reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'translateY(5px)' }
          }
          animate={
            reduceMotion
              ? {
                  opacity: 1,
                  transition: { duration: 0.1, ease: EASE_OUT },
                }
              : {
                  opacity: 1,
                  transform: 'translateY(0px)',
                  transition: {
                    duration: 0.19,
                    ease: EASE_OUT,
                  },
                  transitionEnd: {
                    transform: 'none',
                  },
                }
          }
          className="flex min-h-full flex-col"
        >
          <div className="min-h-0 flex-1">{children}</div>
          <footer
            aria-label="Legal and security links"
            className={cn(
              'mx-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-border/60 px-5 py-4 text-[11px] text-muted-foreground sm:px-8 lg:px-10',
              pathname === '/privacy' || pathname === '/terms' || pathname === '/security'
                ? 'max-w-3xl'
                : 'max-w-[1360px]',
            )}
          >
              <span className="font-mono text-[10.5px]">Wireseal</span>
              <nav aria-label="Legal" className="flex items-center gap-3">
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
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    className="size-3.5"
                  >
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
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    className="size-4"
                  >
                    <path d="M12 0.296C5.37 0.296 0 5.67 0 12.297c0 5.302 3.438 9.8 8.205 11.387.6.111.82-.261.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.51 11.51 0 0 1 12 6.1c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222 0 1.606-.014 2.898-.014 3.293 0 .319.216.694.825.576C20.565 22.092 24 17.592 24 12.297 24 5.67 18.627 0.296 12 0.296Z" />
                  </svg>
                </a>
              </nav>
            </footer>
        </motion.div>
      </main>

      {/* Mobile Bottom Precision Bar (<md) */}
      <LayoutGroup id="app-shell-mobile-nav">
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
                  'relative flex h-full flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-medium whitespace-nowrap instrument-press',
                  isActive ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    aria-hidden="true"
                    transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                    className="pointer-events-none absolute inset-x-1 top-0 h-[2px] rounded-b-full bg-verified"
                  />
                )}
                <Icon className={cn('size-4', isActive && 'text-verified')} />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={cycleLocale}
            aria-label={`${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`}
            className="flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium text-muted-foreground whitespace-nowrap instrument-press"
          >
            <Globe className="size-4" />
            <span className="font-mono">{LOCALE_META[locale].shortLabel}</span>
          </button>

          <button
            type="button"
            onClick={handleThemeClick}
            aria-label={`${t.nav.theme}: ${themeLabel}. Switch to ${nextThemeLabel}`}
            className="flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium text-muted-foreground whitespace-nowrap instrument-press"
          >
            <ThemeMorphIcon themePreference={themePreference} reduceMotion={reduceMotion} />
            <span>{themeLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => openKeyModal()}
            aria-label={t.nav.getFreeKey}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground instrument-press"
          >
            <Plus className="size-4" />
          </button>
        </nav>
      </LayoutGroup>
    </div>
  );
}

function ThemeMorphIcon({
  themePreference,
  reduceMotion,
}: {
  readonly themePreference: ThemePreference;
  readonly reduceMotion: boolean | null;
}) {
  const Icon =
    themePreference === 'system' ? Monitor : themePreference === 'dark' ? Moon : Sun;

  return (
    <span className="relative inline-flex size-4 items-center justify-center">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={themePreference}
          initial={
            reduceMotion
              ? { opacity: 0 }
              : {
                  opacity: 0,
                  transform: 'rotate(-28deg) scale(0.8)',
                  filter: 'blur(1.5px)',
                }
          }
          animate={{
            opacity: 1,
            transform: 'rotate(0deg) scale(1)',
            filter: 'blur(0px)',
            transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
          }}
          exit={
            reduceMotion
              ? { opacity: 0, transition: { duration: 0.06 } }
              : {
                  opacity: 0,
                  transform: 'rotate(24deg) scale(0.82)',
                  filter: 'blur(1.5px)',
                  transition: { duration: 0.13, ease: EASE_OUT },
                }
          }
          className="inline-flex items-center justify-center"
        >
          <Icon className="size-4" />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
