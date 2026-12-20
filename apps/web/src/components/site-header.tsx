'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import { KeyRound, Moon, Search, Sun } from 'lucide-react';
import { useWireseal } from './app-providers';
import { useSession } from '@/lib/auth-client';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/', label: 'Models' },
  { href: '/playground', label: 'Playground' },
  { href: '/keys', label: 'API Keys' },
  { href: '/verify', label: 'Verify' },
] as const;

function WiresealMark({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('size-5 shrink-0', className)}
    >
      <path
        d="M12 2.5L20 7.1V16.9L12 21.5L4 16.9V7.1L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 9.5L10 15L12 10.7L14 15L16.5 9.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const { theme, toggleTheme, setPaletteOpen } = useWireseal();
  const { data: session } = useSession();
  const reduceMotion = useReducedMotion();

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-xs">
      <div className="mx-auto flex h-13 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold tracking-[-0.02em] text-foreground"
          >
            <WiresealMark className="text-foreground" />
            <span>Wireseal</span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === '/'
                  ? pathname === '/'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'relative rounded-md px-2.5 py-1.5 text-xs font-medium tracking-[-0.01em] transition-colors',
                    isActive
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="header-nav-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
                      }
                      className="absolute inset-0 -z-10 rounded-md border border-border bg-surface"
                    />
                  )}
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden sm:inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-xs text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
            aria-label="Open command palette"
          >
            <Search className="size-3.5" />
            <span>Search</span>
            <kbd className="rounded border border-border bg-background px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="inline-flex sm:hidden size-8 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-muted-foreground hover:text-foreground instrument-press"
            aria-label="Open command palette"
          >
            <Search className="size-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-border bg-transparent text-muted-foreground hover:border-border-strong hover:bg-surface hover:text-foreground instrument-press"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </button>

          <Link
            href="/keys"
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium instrument-press',
              session?.user
                ? 'border border-border bg-surface text-foreground hover:border-border-strong'
                : 'bg-primary text-primary-foreground hover:opacity-90',
            )}
          >
            <KeyRound className="size-3.5" />
            <span className="max-w-28 truncate">
              {session?.user ? session.user.name || session.user.email : 'Get Free Key'}
            </span>
          </Link>
        </div>
      </div>
    </header>
  );
}
