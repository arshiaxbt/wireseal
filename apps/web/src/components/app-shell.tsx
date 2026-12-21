'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  Code2,
  Columns2,
  Command,
  Compass,
  Globe,
  KeyRound,
  Layers,
  Monitor,
  Moon,
  Plus,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useWireseal, type ThemePreference } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { SilkWireCanvas } from './silk-wire-canvas';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { LOCALE_META, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  const { themePreference, cycleTheme, setPaletteOpen, openKeyModal, openWizard } = useWireseal();
  const { locale, setLocale, t } = useI18n();
  const reduceMotion = useReducedMotion();

  const [langMenuOpen, setLangMenuOpen] = React.useState(false);
  const langMenuRef = React.useRef<HTMLDivElement | null>(null);
  const hasMountedRef = React.useRef(false);

  React.useEffect(() => {
    hasMountedRef.current = true;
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

  const navItems = React.useMemo(
    () =>
      [
        { href: '/', label: t.nav.models, icon: Layers },
        { href: '/keys', label: t.nav.keys, icon: KeyRound },
        { href: '/playground', label: t.nav.arena, icon: Columns2 },
        { href: '/verify', label: t.nav.verify, icon: ShieldCheck },
        { href: '/connect', label: t.nav.connect, icon: Code2 },
      ] as const,
    [t.nav],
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

  const activeNavIndex = React.useMemo(() => {
    return navItems.findIndex((item) =>
      item.href === '/'
        ? pathname === '/'
        : pathname === item.href || pathname.startsWith(`${item.href}/`),
    );
  }, [navItems, pathname]);

  const isStatusActive = pathname === '/status' || pathname.startsWith('/status/');

  const cycleLocale = React.useCallback(() => {
    const idx = SUPPORTED_LOCALES.indexOf(locale);
    const next: Locale = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? 'en';
    setLocale(next);
  }, [locale, setLocale]);

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground md:flex-row">
      {/* Persistent 60fps Mouse-Reactive Silk-Wire Constellation (zero reset across routes) */}
      <SilkWireCanvas />

      {/* Desktop Ultra-Slim Precision Start Rail (68px, RTL-safe logical border & edges) */}
      <aside
        aria-label="Primary navigation"
        className="relative z-30 hidden h-full w-[68px] shrink-0 flex-col items-center justify-between border-e border-border bg-rail py-4 backdrop-blur-2xl md:flex"
      >
        <div className="flex flex-col items-center gap-5">
          <Link
            href="/"
            aria-label="Wireseal Home"
            className="flex size-10 items-center justify-center rounded-xl text-foreground instrument-press"
          >
            <WiresealLogo size={32} />
          </Link>

          <LayoutGroup id="app-shell-rail">
            <nav aria-label="Main routes" className="relative flex flex-col items-center gap-1.5">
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
                        className="pointer-events-none absolute -start-[14px] top-2 bottom-2 w-1 rounded-e-full bg-foreground"
                      />
                    )}
                    <Link
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      aria-label={item.label}
                      className={cn(
                        'relative flex size-10 items-center justify-center rounded-xl instrument-press',
                        isActive
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                      )}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="rail-active-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-0 rounded-xl bg-primary shadow-sm"
                        />
                      )}
                      <Icon className="relative z-10 size-4 shrink-0" />
                    </Link>
                    <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                      {item.label}
                    </span>
                  </div>
                );
              })}
            </nav>
          </LayoutGroup>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={openWizard}
              aria-label={t.nav.quickSetup}
              className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-verified hover:bg-verified-bg instrument-press"
            >
              <Compass className="size-4" />
            </button>
            <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              {t.nav.quickSetup}
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <Link
              href="/status"
              aria-current={isStatusActive ? 'page' : undefined}
              aria-label={t.nav.status}
              className={cn(
                'flex size-9 items-center justify-center rounded-xl instrument-press',
                isStatusActive
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Activity className="size-4" />
            </Link>
            <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              {t.nav.status}
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={t.nav.search}
              className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <Command className="size-4" />
            </button>
            <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 font-mono text-[11px] font-medium text-foreground shadow-lg">
              {t.nav.search}
            </span>
          </div>

          {/* Language Switcher (EN · فا · 中文 · ES) */}
          <div ref={langMenuRef} className="rail-item relative flex items-center">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={langMenuOpen}
              aria-label={`${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              className="flex size-9 cursor-pointer items-center justify-center rounded-xl font-mono text-[10.5px] font-semibold text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              {LOCALE_META[locale].shortLabel}
            </button>
            {!langMenuOpen && (
              <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                {t.nav.language}: {LOCALE_META[locale].nativeName}
              </span>
            )}
            {langMenuOpen && (
              <div
                role="menu"
                aria-label={t.nav.language}
                className="absolute bottom-0 start-12 z-50 w-36 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1 shadow-2xl"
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
              </div>
            )}
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`${t.nav.theme}: ${themeLabel}. Switch to ${nextThemeLabel}`}
              className="flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <ThemeMorphIcon themePreference={themePreference} reduceMotion={reduceMotion} />
            </button>
            <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              {t.nav.theme}: {themeLabel}
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={() => openKeyModal()}
              aria-label={t.nav.getFreeKey}
              className="flex size-9 cursor-pointer items-center justify-center rounded-xl border border-border-strong bg-surface-hover text-foreground hover:bg-primary hover:text-primary-foreground instrument-press"
            >
              <Plus className="size-4" />
            </button>
            <span className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              {t.nav.getFreeKey}
            </span>
          </div>
        </div>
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
            aria-label={t.nav.search}
            className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:text-foreground instrument-press"
          >
            <Command className="size-3.5 shrink-0" />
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
          {pathname !== '/' && (
            <footer
              aria-label="Legal and security links"
              className={cn(
                'mx-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-border/60 px-5 py-4 text-[11px] text-muted-foreground sm:px-8',
                pathname === '/status' || pathname === '/playground'
                  ? 'max-w-7xl'
                  : pathname === '/privacy' || pathname === '/terms' || pathname === '/security'
                    ? 'max-w-3xl'
                    : 'max-w-4xl',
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
              </nav>
            </footer>
          )}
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
            onClick={cycleTheme}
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
