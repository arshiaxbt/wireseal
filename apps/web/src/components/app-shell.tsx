'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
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
import { useWireseal } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { SilkWireCanvas } from './silk-wire-canvas';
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

  const ThemeIcon =
    themePreference === 'system' ? Monitor : themePreference === 'dark' ? Moon : Sun;
  const themeLabel =
    themePreference === 'system' ? 'System' : themePreference === 'dark' ? 'Dark' : 'Light';
  const nextThemeLabel =
    themePreference === 'system' ? 'Dark' : themePreference === 'dark' ? 'Light' : 'System';

  const activeNavIndex = React.useMemo(() => {
    const idx = NAV_ITEMS.findIndex((item) =>
      item.href === '/'
        ? pathname === '/'
        : pathname === item.href || pathname.startsWith(`${item.href}/`),
    );
    return idx >= 0 ? idx : 0;
  }, [pathname]);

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

          <nav aria-label="Main routes" className="relative flex flex-col items-center gap-2">
            {/* Spring-animated vertical active edge marker */}
            <span
              aria-hidden="true"
              className="rail-marker-spring pointer-events-none absolute -left-[14px] top-0 h-6 w-1 rounded-r-full bg-foreground"
              style={{ transform: `translateY(${activeNavIndex * 48 + 8}px)` }}
            />

            {NAV_ITEMS.map((item, idx) => {
              const Icon = item.icon;
              const isActive = idx === activeNavIndex;
              return (
                <div key={item.href} className="rail-item relative flex items-center">
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={item.label}
                    className={cn(
                      'flex size-10 items-center justify-center rounded-xl instrument-press',
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                  </Link>
                  <span className="rail-tip absolute left-12 z-40 whitespace-nowrap rounded-lg border border-border-strong bg-tooltip px-2.5 py-1 text-[11px] font-medium text-foreground shadow-lg">
                    {item.label}
                  </span>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col items-center gap-2">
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
              <ThemeIcon className="size-4" />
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
        {children}
      </main>

      {/* Mobile Bottom Precision Bar (<md) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-border bg-rail px-2 backdrop-blur-2xl md:hidden"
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
                'flex flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1.5 text-[10px] font-medium instrument-press',
                isActive ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              <Icon className={cn('size-4', isActive && 'text-verified')} />
              <span>{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={cycleTheme}
          aria-label={`Theme: ${themeLabel}. Switch to ${nextThemeLabel}`}
          className="flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium text-muted-foreground instrument-press"
        >
          <ThemeIcon className="size-4" />
          <span>{themeLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => openKeyModal()}
          aria-label="Get Free API Key"
          className="flex size-9 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground instrument-press"
        >
          <Plus className="size-4" />
        </button>
      </nav>
    </div>
  );
}
