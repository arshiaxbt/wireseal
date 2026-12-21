'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  Code2,
  Command,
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
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/', label: 'Models', icon: Layers },
  { href: '/keys', label: 'API Keys', icon: KeyRound },
  { href: '/verify', label: 'Verify', icon: ShieldCheck },
  { href: '/connect', label: 'Connect', icon: Code2 },
] as const;

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  const { themePreference, cycleTheme, setPaletteOpen, openKeyModal } = useWireseal();
  const reduceMotion = useReducedMotion();

  const hasMountedRef = React.useRef(false);
  React.useEffect(() => {
    hasMountedRef.current = true;
  }, []);

  const themeLabel =
    themePreference === 'system' ? 'System' : themePreference === 'dark' ? 'Dark' : 'Light';
  const nextThemeLabel =
    themePreference === 'system' ? 'Dark' : themePreference === 'dark' ? 'Light' : 'System';

  const activeNavIndex = React.useMemo(() => {
    return NAV_ITEMS.findIndex((item) =>
      item.href === '/'
        ? pathname === '/'
        : pathname === item.href || pathname.startsWith(`${item.href}/`),
    );
  }, [pathname]);

  const isStatusActive = pathname === '/status' || pathname.startsWith('/status/');

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground md:flex-row">
      {/* Persistent 60fps Mouse-Reactive Silk-Wire Constellation (zero reset across routes) */}
      <SilkWireCanvas />

      {/* Desktop Ultra-Slim Precision Left Rail (68px) */}
      <aside
        aria-label="Primary navigation"
        className="relative z-30 hidden h-full w-[68px] shrink-0 flex-col items-center justify-between border-r border-border bg-rail py-4 backdrop-blur-2xl md:flex"
      >
        <div className="flex flex-col items-center gap-6">
          <Link
            href="/"
            aria-label="Wireseal Home"
            className="flex size-10 items-center justify-center rounded-xl text-foreground instrument-press"
          >
            <WiresealLogo size={32} />
          </Link>

          <LayoutGroup id="app-shell-rail">
            <nav aria-label="Main routes" className="relative flex flex-col items-center gap-2">
              {NAV_ITEMS.map((item, idx) => {
                const Icon = item.icon;
                const isActive = idx === activeNavIndex;
                return (
                  <div key={item.href} className="rail-item relative flex items-center">
                    {isActive && (
                      <motion.span
                        layoutId="rail-active-edge"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute -left-[14px] top-2 bottom-2 w-1 rounded-r-full bg-foreground"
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
                    <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                      {item.label}
                    </span>
                  </div>
                );
              })}
            </nav>
          </LayoutGroup>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col items-center gap-2">
          <div className="rail-item relative flex items-center">
            <Link
              href="/status"
              aria-current={isStatusActive ? 'page' : undefined}
              aria-label="Live Status"
              className={cn(
                'flex size-10 items-center justify-center rounded-xl instrument-press',
                isStatusActive
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Activity className="size-4" />
            </Link>
            <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              Live Status
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Command palette"
              className="flex size-10 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <Command className="size-4" />
            </button>
            <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 font-mono text-[11px] font-medium text-foreground shadow-lg">
              ⌘K Search
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${themeLabel}. Switch to ${nextThemeLabel}`}
              className="flex size-10 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
            >
              <ThemeMorphIcon themePreference={themePreference} reduceMotion={reduceMotion} />
            </button>
            <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              Theme: {themeLabel}
            </span>
          </div>

          <div className="rail-item relative flex items-center">
            <button
              type="button"
              onClick={() => openKeyModal()}
              aria-label="Get Free API Key"
              className="flex size-10 cursor-pointer items-center justify-center rounded-xl border border-border-strong bg-surface-hover text-foreground hover:bg-primary hover:text-primary-foreground instrument-press"
            >
              <Plus className="size-4" />
            </button>
            <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
              Get Free Key
            </span>
          </div>
        </div>
      </aside>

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
          className="min-h-full"
        >
          {children}
        </motion.div>
      </main>

      {/* Mobile Bottom Precision Bar (<md) */}
      <LayoutGroup id="app-shell-mobile-nav">
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-border bg-rail px-1.5 backdrop-blur-2xl md:hidden"
        >
          {NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const isActive = idx === activeNavIndex;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex h-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[10px] font-medium whitespace-nowrap instrument-press',
                  isActive ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    aria-hidden="true"
                    transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                    className="pointer-events-none absolute inset-x-1.5 top-0 h-[2px] rounded-b-full bg-verified"
                  />
                )}
                <Icon className={cn('size-4', isActive && 'text-verified')} />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <Link
            href="/status"
            aria-current={isStatusActive ? 'page' : undefined}
            className={cn(
              'relative flex h-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[10px] font-medium whitespace-nowrap instrument-press',
              isStatusActive ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {isStatusActive && (
              <motion.span
                layoutId="mobile-nav-indicator"
                aria-hidden="true"
                transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                className="pointer-events-none absolute inset-x-1.5 top-0 h-[2px] rounded-b-full bg-verified"
              />
            )}
            <Activity className={cn('size-4', isStatusActive && 'text-verified')} />
            <span>Status</span>
          </Link>

          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Theme: ${themeLabel}. Switch to ${nextThemeLabel}`}
            className="flex flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[10px] font-medium text-muted-foreground whitespace-nowrap instrument-press"
          >
            <ThemeMorphIcon themePreference={themePreference} reduceMotion={reduceMotion} />
            <span>{themeLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => openKeyModal()}
            aria-label="Get Free API Key"
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground instrument-press"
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
