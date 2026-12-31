'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { pageWidth } from '@/lib/page-layout';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  ChevronRight,
  Code2,
  FlaskConical,
  KeyRound,
  Layers,
  Linkedin,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import { useWiresealCore, type ThemePreference } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { useSession } from '@/lib/auth-client';
import { formatMessage, LOCALE_META, SUPPORTED_LOCALES } from '@/lib/i18n';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { useI18n } from '@/lib/i18n/context';
import { localizePath, stripLocalePrefix } from '@/lib/i18n/routing';
import { isSyntheticAccountEmail } from '@/lib/synthetic-email';
import { trackFunnelEvent } from '@/lib/analytics';
import { cn } from '@/lib/utils';

const PRIVATE_REFERRER_RE = /^\/(?:keys|chat|account|admin|oauth)(?:\/|$)|^\/verify\/rcpt_/i;

function isPrivateReferrerPath(pathname: string): boolean {
  return PRIVATE_REFERRER_RE.test(stripLocalePrefix(pathname));
}

function githubSourceForPath(pathname: string) {
  const clean = stripLocalePrefix(pathname);
  if (clean === '/') return 'landing' as const;
  if (clean.startsWith('/developers')) return 'developers' as const;
  if (clean.startsWith('/guides')) return 'guide' as const;
  if (clean.startsWith('/free/') || clean === '/free-ai-api') return 'free_hub' as const;
  if (clean.startsWith('/verify')) return 'verified_receipt' as const;
  if (clean.startsWith('/keys')) return 'keys_console' as const;
  if (clean.startsWith('/kyoto')) return 'kyoto' as const;
  return 'landing' as const;
}

const emptySubscribe = () => () => {};

function getClientShortcutHint(): string {
  return typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? '⌘K'
    : 'Ctrl+K';
}

function getClientSidebarExpanded(): boolean {
  try {
    return document.documentElement.dataset.sidebar === 'expanded';
  } catch {
    return false;
  }
}

export function AppShellFrame({
  pathname,
  children,
}: {
  readonly pathname: string;
  readonly children?: React.ReactNode;
}) {
  const { githubRepoUrl, themePreference, cycleTheme, setPaletteOpen } = useWiresealCore();
  const { locale, setLocale, t } = useI18n();
  const { data: authSession } = useSession();
  const accountCopy = React.useMemo(() => getAccountCopy(locale), [locale]);

  const [langMenuOpen, setLangMenuOpen] = React.useState(false);
  const [mobileLangOpen, setMobileLangOpen] = React.useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = React.useState(false);
  const [sidebarOverride, setSidebarOverride] = React.useState<boolean | null>(null);
  const hydratedSidebarExpanded = React.useSyncExternalStore(
    emptySubscribe,
    getClientSidebarExpanded,
    () => false,
  );
  const sidebarExpanded = sidebarOverride ?? hydratedSidebarExpanded;
  const shortcutHint = React.useSyncExternalStore(
    emptySubscribe,
    getClientShortcutHint,
    () => 'Ctrl+K',
  );
  const [prevPathname, setPrevPathname] = React.useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setMoreMenuOpen(false);
    setMobileMoreOpen(false);
    setLangMenuOpen(false);
    setMobileLangOpen(false);
  }
  const mainRef = React.useRef<HTMLElement | null>(null);
  const langMenuRef = React.useRef<HTMLDivElement | null>(null);
  const langTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const mobileLangRef = React.useRef<HTMLDivElement | null>(null);
  const mobileLangTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const langOptionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const moreMenuRef = React.useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const mobileMoreRef = React.useRef<HTMLDivElement | null>(null);
  const mobileMoreTriggerRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (mainRef.current && !window.location.hash) {
      mainRef.current.scrollTop = 0;
    }
  }, [pathname]);

  const toggleSidebarExpanded = React.useCallback(() => {
    const next = !sidebarExpanded;
    document.documentElement.dataset.sidebar = next ? 'expanded' : 'collapsed';
    setSidebarOverride(next);
    try {
      localStorage.setItem('wireseal-sidebar-expanded', next ? '1' : '0');
    } catch {
      // The in-memory preference still works when storage is disabled.
    }
  }, [sidebarExpanded]);

  React.useEffect(() => {
    if (!langMenuOpen && !mobileLangOpen) return;
    if (langMenuOpen) {
      const activeIdx = Math.max(0, SUPPORTED_LOCALES.indexOf(locale));
      langOptionRefs.current[activeIdx]?.focus();
    }

    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (langMenuOpen && langMenuRef.current && !langMenuRef.current.contains(target)) {
        setLangMenuOpen(false);
      }
      if (mobileLangOpen && mobileLangRef.current && !mobileLangRef.current.contains(target)) {
        setMobileLangOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (langMenuOpen) {
          setLangMenuOpen(false);
          langTriggerRef.current?.focus();
        }
        if (mobileLangOpen) {
          setMobileLangOpen(false);
          mobileLangTriggerRef.current?.focus();
        }
      }
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [langMenuOpen, mobileLangOpen, locale]);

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

  React.useEffect(() => {
    if (!moreMenuOpen && !mobileMoreOpen) return;

    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (mobileMoreOpen && mobileMoreRef.current && !mobileMoreRef.current.contains(target)) {
        setMobileMoreOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (moreMenuOpen) {
          setMoreMenuOpen(false);
          moreTriggerRef.current?.focus();
        }
        if (mobileMoreOpen) {
          setMobileMoreOpen(false);
          mobileMoreTriggerRef.current?.focus();
        }
      }
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen, mobileMoreOpen]);

  const navItems = React.useMemo(
    () =>
      [
        { href: '/models', label: t.nav.models, icon: Layers },
        { href: '/chat', label: t.nav.chat, icon: MessageSquare },
        { href: '/keys', label: t.nav.keys, icon: KeyRound },
        { href: '/verify', label: t.nav.verify, icon: ShieldCheck },
        { href: '/connect', label: t.nav.connect, icon: Code2 },
      ] as const,
    [t.nav],
  );

  const moreItems = React.useMemo(
    () =>
      [
        { href: '/sandbox', label: t.nav.sandbox, icon: FlaskConical },
        { href: '/free-ai-api', label: t.nav.freeApis, icon: Sparkles },
      ] as const,
    [t.nav],
  );

  const basePath = React.useMemo(() => stripLocalePrefix(pathname), [pathname]);

  const isMoreActive = React.useMemo(
    () =>
      moreItems.some((item) => basePath === item.href || basePath.startsWith(`${item.href}/`)) ||
      basePath.startsWith('/free/') ||
      basePath.startsWith('/free-'),
    [moreItems, basePath],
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
    return navItems.findIndex((item) => {
      if (item.href === '/verify') {
        return (
          basePath === '/verify' ||
          basePath.startsWith('/verify/') ||
          basePath === '/kyoto' ||
          basePath.startsWith('/kyoto/')
        );
      }
      return basePath === item.href || basePath.startsWith(`${item.href}/`);
    });
  }, [navItems, basePath]);

  const isStatusActive =
    basePath === '/status' ||
    basePath.startsWith('/status/') ||
    basePath === '/observatory' ||
    basePath.startsWith('/observatory/');
  const isAccountActive = basePath === '/account' || basePath.startsWith('/account/');
  const isChatRoute = basePath === '/chat' || basePath.startsWith('/chat/');

  const signedInUser = authSession?.user ?? null;
  const accountNeedsEmail = Boolean(
    signedInUser && isSyntheticAccountEmail(signedInUser.email),
  );
  const accountDisplayLabel = signedInUser
    ? accountNeedsEmail
      ? accountCopy.navVerifyPending
      : signedInUser.name?.trim() || signedInUser.email || accountCopy.navAccount
    : accountCopy.navSignIn;
  const accountInitials = signedInUser
    ? (signedInUser.name?.trim() || signedInUser.email || 'W').slice(0, 2).toUpperCase()
    : null;

  const handleThemeClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      cycleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
    [cycleTheme],
  );

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground md:flex-row">
      {/* Desktop S3 Precision Rail (64px ↔ 228px Edge-Handle Expandable Dock, instant workspace geometry) */}
      <aside
        aria-label="Primary navigation"
        data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}
        className="relative z-30 hidden h-full w-[var(--sidebar-width)] shrink-0 flex-col justify-between border-e border-border bg-rail px-2.5 py-4 md:flex"
      >
        {/* S3 Edge-Handle Pill Chevron on the vertical border seam */}
        <button
          type="button"
          data-sidebar-toggle="true"
          aria-expanded={sidebarExpanded}
          aria-label={sidebarExpanded ? t.nav.collapseSidebar : t.nav.expandSidebar}
          title={sidebarExpanded ? t.nav.collapseSidebar : t.nav.expandSidebar}
          onClick={toggleSidebarExpanded}
          className="absolute -end-3.5 top-1/2 z-40 flex h-[42px] w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-rail text-muted-foreground shadow-md transition-colors hover:border-verified hover:text-verified instrument-press"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
              sidebarExpanded ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180',
            )}
          />
        </button>

        <div className="flex flex-col gap-3.5">
          {/* Brand Logo + Wordmark */}
          <Link
            href={localizePath('/', locale)}
            prefetch={false}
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
                  'shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground transition-opacity duration-150',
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
                      className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified transition-opacity duration-150 motion-reduce:transition-none"
                    />
                  )}
                    <Link
                      href={localizePath(item.href, locale)}
                      prefetch={false}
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

              {/* More Menu (Sandbox, Free APIs) */}
              <div ref={moreMenuRef} className="rail-item relative flex items-center">
                {isMoreActive && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
                  />
                )}
                <button
                  ref={moreTriggerRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  aria-label={t.nav.more}
                  data-nav-more="true"
                  onClick={() => setMoreMenuOpen((prev) => !prev)}
                  className={cn(
                    'relative flex h-9 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] instrument-press',
                    isMoreActive || moreMenuOpen
                      ? 'bg-surface font-semibold text-foreground'
                      : 'font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                  )}
                >
                  <MoreHorizontal className="relative z-10 size-4 shrink-0" aria-hidden="true" />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-start transition-opacity duration-150',
                      sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                    )}
                  >
                    {t.nav.more}
                  </span>
                </button>
                {!moreMenuOpen && !sidebarExpanded && (
                  <span
                    aria-hidden="true"
                    className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
                  >
                    {t.nav.more}
                  </span>
                )}
                {moreMenuOpen && (
                  <div
                    role="menu"
                    aria-label={t.nav.more}
                    className="ws-popover-in absolute start-full top-0 z-50 ms-2 w-48 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl"
                  >
                    {moreItems.map((item) => {
                      const Icon = item.icon;
                      const active = basePath === item.href || basePath.startsWith(`${item.href}/`);
                      return (
                        <Link
                          key={item.href}
                          href={localizePath(item.href, locale)}
                          prefetch={false}
                          role="menuitem"
                          onClick={() => setMoreMenuOpen(false)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors',
                            active
                              ? 'bg-surface font-semibold text-verified'
                              : 'text-foreground hover:bg-surface-hover',
                          )}
                        >
                          <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </nav>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col gap-1 border-t border-border/70 pt-3">
          <div className="rail-item relative flex items-center">
            {isStatusActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -start-[10px] top-2 bottom-2 w-[2.5px] rounded-e-full bg-verified"
              />
            )}
            <Link
              href={localizePath('/status', locale)}
              prefetch={false}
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
                className="ws-popover-in absolute bottom-0 start-full z-50 ms-2 grid w-64 grid-cols-2 gap-1 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl"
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
                        'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-start text-xs transition-colors',
                        active
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : 'text-foreground hover:bg-surface-hover',
                      )}
                    >
                      <span className="truncate">{meta.nativeName}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-80">
                        {meta.shortLabel}
                      </span>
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

          {/* Account Entry (Fixed h-9 geometry for 0px hydration shift) */}
          <div className="rail-item relative mt-1 flex items-center border-t border-border/70 pt-2">
            {isAccountActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -start-[10px] top-4 bottom-2 w-[2.5px] rounded-e-full bg-verified"
              />
            )}
            <Link
              href={localizePath('/account', locale)}
              prefetch={false}
              data-nav-account="true"
              aria-current={isAccountActive ? 'page' : undefined}
              aria-label={accountDisplayLabel}
              className={cn(
                'relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-xl px-[13px] text-[12.5px] font-medium instrument-press',
                isAccountActive
                  ? 'bg-surface font-semibold text-foreground'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
                {accountInitials ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex size-5 items-center justify-center rounded-full border border-border-strong bg-surface font-mono text-[9.5px] font-semibold text-foreground"
                  >
                    {accountInitials}
                  </span>
                ) : (
                  <User className="size-4 shrink-0" aria-hidden="true" />
                )}
                {accountNeedsEmail && (
                  <span
                    aria-hidden="true"
                    className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-degraded ring-2 ring-rail"
                  />
                )}
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate transition-opacity duration-150',
                  sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              >
                {accountDisplayLabel}
              </span>
              {accountNeedsEmail && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full bg-degraded transition-opacity duration-150',
                    sidebarExpanded ? 'opacity-100' : 'pointer-events-none opacity-0',
                  )}
                />
              )}
            </Link>
            {!sidebarExpanded && (
              <span
                aria-hidden="true"
                className="rail-tip absolute start-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg"
              >
                {accountDisplayLabel}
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
          href={localizePath('/', locale)}
          prefetch={false}
          aria-label={t.nav.homeAriaLabel}
          className="flex min-w-0 items-center gap-1.5 text-foreground instrument-press"
        >
          <WiresealLogo size={22} />
          <span className="truncate text-xs font-semibold tracking-tight">Wireseal</span>
        </Link>

        <div className="grid min-h-9 shrink-0 grid-cols-[minmax(4.25rem,auto)_minmax(2.25rem,auto)_2.25rem_2.25rem] items-center gap-1.5">
          <div ref={mobileMoreRef} className="relative">
            <button
              ref={mobileMoreTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={mobileMoreOpen}
              aria-label={t.nav.more}
              data-mobile-nav-more="true"
              onClick={() => setMobileMoreOpen((prev) => !prev)}
              className={cn(
                'inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium whitespace-nowrap cursor-pointer instrument-press',
                isMoreActive || mobileMoreOpen
                  ? 'border-transparent bg-primary text-primary-foreground'
                  : 'border-border bg-surface text-muted-foreground hover:text-foreground',
              )}
            >
              <MoreHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t.nav.more}</span>
            </button>
            {mobileMoreOpen && (
              <div
                role="menu"
                aria-label={t.nav.more}
                className="ws-popover-in absolute end-0 top-full z-50 mt-1.5 w-48 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl"
              >
                <Link
                  href={localizePath('/account', locale)}
                  prefetch={false}
                  role="menuitem"
                  data-mobile-nav-account="true"
                  onClick={() => setMobileMoreOpen(false)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors',
                    isAccountActive
                      ? 'bg-surface font-semibold text-verified'
                      : 'text-foreground hover:bg-surface-hover',
                  )}
                >
                  <User className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{accountDisplayLabel}</span>
                  {accountNeedsEmail && (
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-degraded"
                    />
                  )}
                </Link>
                <div className="my-1 border-t border-border/70" />
                {moreItems.map((item) => {
                  const Icon = item.icon;
                  const active = basePath === item.href || basePath.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={localizePath(item.href, locale)}
                      prefetch={false}
                      role="menuitem"
                      onClick={() => setMobileMoreOpen(false)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors',
                        active
                          ? 'bg-surface font-semibold text-verified'
                          : 'text-foreground hover:bg-surface-hover',
                      )}
                    >
                      <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
                <div className="my-1 border-t border-border/70" />
                <Link
                  href={localizePath('/status', locale)}
                  prefetch={false}
                  role="menuitem"
                  onClick={() => setMobileMoreOpen(false)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors',
                    isStatusActive
                      ? 'bg-surface font-semibold text-verified'
                      : 'text-foreground hover:bg-surface-hover',
                  )}
                >
                  <Activity className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="truncate">{t.nav.status}</span>
                </Link>
              </div>
            )}
          </div>

          <div ref={mobileLangRef} className="relative">
            <button
              ref={mobileLangTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={mobileLangOpen}
              onClick={() => setMobileLangOpen((prev) => !prev)}
              aria-label={`${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`}
              className="inline-flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface px-2 font-mono text-[10.5px] font-semibold text-muted-foreground hover:text-foreground instrument-press"
            >
              {LOCALE_META[locale].shortLabel}
            </button>
            {mobileLangOpen && (
              <div
                role="menu"
                aria-label={t.nav.language}
                className="ws-popover-in absolute end-0 top-full z-50 mt-1.5 grid w-60 grid-cols-2 gap-1 overflow-hidden rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl"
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
                        setMobileLangOpen(false);
                        mobileLangTriggerRef.current?.focus();
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-start text-xs transition-colors',
                        active
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : 'text-foreground hover:bg-surface-hover',
                      )}
                    >
                      <span className="truncate">{meta.nativeName}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-80">
                        {meta.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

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
        ref={mainRef}
        className={cn(
          'relative z-10 min-h-0 min-w-0 flex-1',
          isChatRoute
            ? 'flex flex-col overflow-hidden pb-[var(--mobile-nav-height)] md:pb-0'
            : 'overflow-y-auto pb-[var(--mobile-nav-height)] md:pb-0',
        )}
      >
        <div
          key={pathname}
          className={
            isChatRoute
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'flex min-h-full flex-col'
          }
        >
          <div
            className={
              isChatRoute ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden' : 'min-h-0 flex-1'
            }
          >
            {children}
          </div>
          {!isChatRoute && (
            <footer
              aria-label="Legal and security links"
              className={cn(
                'mx-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-4 text-[11px] text-muted-foreground sm:px-8',
                pageWidth(basePath),
              )}
            >
              {/* Reserve the social links' height while the rest of the row streams in. */}
              <span className="font-mono text-[10.5px] sm:leading-7">Wireseal</span>
              <nav
                aria-label="Legal"
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 sm:w-auto"
              >
                <Link href="/guides" prefetch={false} className="hover:text-foreground">
                  {t.nav.guides}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link href="/providers" prefetch={false} className="hover:text-foreground">
                  {t.nav.providers}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link href="/compare" prefetch={false} className="hover:text-foreground">
                  {t.nav.compare}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link
                  href={localizePath('/pricing', locale)}
                  prefetch={false}
                  className="hover:text-foreground"
                >
                  {t.nav.pricing}
                </Link>
                <span aria-hidden="true" className="hidden h-3 w-px bg-border lg:inline" />
                <Link href="/developers" prefetch={false} className="hover:text-foreground">
                  {t.nav.docs}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link href="/privacy" prefetch={false} className="hover:text-foreground">
                  {t.common.privacy}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link href="/terms" prefetch={false} className="hover:text-foreground">
                  {t.common.terms}
                </Link>
                <span aria-hidden="true" className="hidden opacity-35 lg:inline">
                  ·
                </span>
                <Link
                  href={localizePath('/security', locale)}
                  prefetch={false}
                  className="hover:text-foreground"
                >
                  {t.common.security}
                </Link>
                <span className="inline-flex shrink-0 items-center gap-3">
                  <span aria-hidden="true" className="hidden h-3 w-px bg-border lg:inline" />
                  <a
                    href={WIRESEAL_X_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Wireseal on X"
                    title="X"
                    data-footer-x="true"
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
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
                    href={WIRESEAL_LINKEDIN_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Wireseal on LinkedIn"
                    title="LinkedIn"
                    data-footer-linkedin="true"
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
                  >
                    <Linkedin aria-hidden="true" className="size-4" />
                  </a>
                  <a
                    href={githubRepoUrl}
                    target="_blank"
                    rel={isPrivateReferrerPath(pathname) ? 'noopener noreferrer' : 'noopener'}
                    onClick={() => {
                      void trackFunnelEvent('wireseal_github_outbound', {
                        source: githubSourceForPath(pathname),
                      });
                    }}
                    aria-label="Wireseal on GitHub"
                    title="GitHub"
                    data-footer-github="true"
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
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
                </span>
              </nav>
            </footer>
          )}
        </div>
      </main>

      {/* Mobile Bottom Precision Bar (<md) — 5 equal-width labeled destinations */}
      <nav
        aria-label="Mobile navigation"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        className="fixed inset-x-0 bottom-0 z-30 grid h-[var(--mobile-nav-height)] grid-cols-5 items-stretch border-t border-border bg-rail/95 backdrop-blur-2xl md:hidden"
      >
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const isActive = idx === activeNavIndex;
          return (
            <Link
              key={item.href}
              href={localizePath(item.href, locale)}
              prefetch={false}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'relative flex min-h-[56px] w-full flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium leading-none whitespace-nowrap instrument-press',
                isActive ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-3 top-0 h-[2px] rounded-b-full bg-verified transition-opacity duration-150 motion-reduce:transition-none"
                />
              )}
              <Icon
                className={cn('size-[18px] shrink-0', isActive && 'text-verified')}
                aria-hidden="true"
              />
              <span className="max-w-full truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function ThemeIcon({ themePreference }: { readonly themePreference: ThemePreference }) {
  const Icon = themePreference === 'system' ? Monitor : themePreference === 'dark' ? Moon : Sun;
  return <Icon className="size-4" aria-hidden="true" />;
}
