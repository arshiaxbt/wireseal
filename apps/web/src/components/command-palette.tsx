'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Copy,
  KeyRound,
  Moon,
  Play,
  Search,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import { useWireseal } from './app-providers';
import { cn, getPublicApiBaseUrl } from '@/lib/utils';

interface PaletteAction {
  readonly id: string;
  readonly group: 'Navigate' | 'Inspect Proof' | 'Quick Actions';
  readonly label: string;
  readonly hint?: string;
  readonly keywords: string;
  readonly icon: React.ComponentType<{ className?: string }>;
  readonly run: () => void;
}

export function CommandPalette() {
  const router = useRouter();
  const {
    directory,
    paletteOpen,
    setPaletteOpen,
    openProofForModel,
    theme,
    toggleTheme,
    zdrOnly,
    setZdrOnly,
  } = useWireseal();

  const [query, setQuery] = React.useState('');
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (paletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [paletteOpen]);

  const actions = React.useMemo<PaletteAction[]>(() => {
    const baseUrl = `${getPublicApiBaseUrl()}/v1`;
    const list: PaletteAction[] = [
      {
        id: 'nav-models',
        group: 'Navigate',
        label: 'Models Directory (Elite 8)',
        hint: '/',
        keywords: 'home directory models table elite',
        icon: ArrowRight,
        run: () => router.push('/'),
      },
      {
        id: 'nav-playground',
        group: 'Navigate',
        label: 'Live Playground & Side-by-Side',
        hint: '/playground',
        keywords: 'playground test stream openai anthropic compare',
        icon: Play,
        run: () => router.push('/playground'),
      },
      {
        id: 'nav-keys',
        group: 'Navigate',
        label: 'API Keys, OpenRouter PKCE & BYOK',
        hint: '/keys',
        keywords: 'api keys wsl_live auth github magic link byok openrouter',
        icon: KeyRound,
        run: () => router.push('/keys'),
      },
      {
        id: 'nav-verify',
        group: 'Navigate',
        label: 'Public Audit Ledger & Methodology',
        hint: '/verify',
        keywords: 'verify merkle audit jwks trust score cli',
        icon: ShieldCheck,
        run: () => router.push('/verify'),
      },
      {
        id: 'action-copy-base',
        group: 'Quick Actions',
        label: `Copy API Base URL (${baseUrl})`,
        hint: 'Clipboard',
        keywords: 'copy endpoint url base openai',
        icon: Copy,
        run: () => {
          void navigator.clipboard?.writeText(baseUrl);
        },
      },
      {
        id: 'action-toggle-zdr',
        group: 'Quick Actions',
        label: zdrOnly ? 'Disable No-Training Only (ZDR) Filter' : 'Enable No-Training Only (ZDR) Filter',
        hint: zdrOnly ? 'Active' : 'Off',
        keywords: 'privacy zdr no training filter toggle',
        icon: ShieldCheck,
        run: () => {
          setZdrOnly((prev) => !prev);
          router.push('/');
        },
      },
      {
        id: 'action-toggle-theme',
        group: 'Quick Actions',
        label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        hint: theme === 'dark' ? 'Dark → Light' : 'Light → Dark',
        keywords: 'theme dark light appearance color',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: 'action-copy-cli',
        group: 'Quick Actions',
        label: 'Copy Independent Verifier CLI (npx wireseal-verify)',
        hint: 'CLI',
        keywords: 'cli terminal verify receipt offline',
        icon: Terminal,
        run: () => {
          void navigator.clipboard?.writeText('npx wireseal-verify log-verify');
        },
      },
    ];

    for (const entry of directory.eliteModels) {
      list.push({
        id: `proof-${entry.model.id}`,
        group: 'Inspect Proof',
        label: `Inspect Proof — ${entry.model.name}`,
        hint: `${entry.snapshot.trustScore.total}/100`,
        keywords: `${entry.model.id} ${entry.model.name} ${entry.aliasIds.join(' ')} ${entry.activeProvider} proof receipt`,
        icon: ShieldCheck,
        run: () => openProofForModel(entry.model.id),
      });
    }

    return list;
  }, [directory.eliteModels, openProofForModel, router, setZdrOnly, theme, toggleTheme, zdrOnly]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [actions, query]);

  React.useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!paletteOpen) return null;

  function executeItem(item: PaletteAction | undefined) {
    if (!item) return;
    setPaletteOpen(false);
    item.run();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      executeItem(filtered[selectedIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setPaletteOpen(false);
    }
  }

  // Zero open/close animation by design (instant keyboard-initiated response)
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[14vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Wireseal Command Palette"
      onClick={() => setPaletteOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-border-strong bg-background"
      >
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Jump to view, inspect model proof, copy ID, or toggle ZDR..."
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground">
              No matching commands or models.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-start text-xs',
                    isSelected ? 'bg-surface text-foreground' : 'text-secondary-foreground',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  {item.hint && (
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {item.hint}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface px-3.5 py-1.5 text-[11px] text-muted-foreground">
          <span>↑↓ Navigate · ↵ Select</span>
          <span className="font-mono">Wireseal Command</span>
        </div>
      </div>
    </div>
  );
}
