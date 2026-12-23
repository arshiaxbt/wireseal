'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Calculator,
  Code2,
  Columns2,
  Compass,
  Copy,
  Globe,
  KeyRound,
  Monitor,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { useWireseal } from './app-providers';
import { LOCALE_META, SUPPORTED_LOCALES } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { EASE_OUT } from '@/lib/motion';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import {
  cn,
  formatModelMaker,
  formatProviderName,
  formatProviderShort,
} from '@/lib/utils';

interface PaletteAction {
  readonly id: string;
  readonly group: 'Navigate' | 'Get Key' | 'Inspect Proof' | 'Quick Actions';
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
    apiBaseUrl,
    paletteOpen,
    setPaletteOpen,
    openKeyModal,
    openProofForModel,
    openWizard,
    openCalculator,
    setActiveModelId,
    themePreference,
    setThemePreference,
  } = useWireseal();
  const { locale, setLocale } = useI18n();
  const reduceMotion = useReducedMotion();

  const [query, setQuery] = React.useState('');
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, paletteOpen, { initialFocusRef: inputRef });

  React.useEffect(() => {
    if (paletteOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [paletteOpen]);

  React.useEffect(() => {
    if (!paletteOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [paletteOpen, selectedIndex]);

  const totalModelsCount = directory.models.length + MEDIA_MODELS.length;

  const actions = React.useMemo<PaletteAction[]>(() => {
    const baseUrl = `${apiBaseUrl}/v1`;
    const list: PaletteAction[] = [
      {
        id: 'nav-models',
        group: 'Navigate',
        label: `Models (${totalModelsCount} Free Models)`,
        hint: '/models',
        keywords: `directory models catalog compare beam split free ${totalModelsCount} frontier flagship decision image audio 3d rag`,
        icon: ArrowRight,
        run: () => router.push('/models'),
      },
      {
        id: 'nav-home',
        group: 'Navigate',
        label: 'Wireseal Home',
        hint: '/',
        keywords: 'home landing l5 harness overview wireseal start',
        icon: ArrowRight,
        run: () => router.push('/'),
      },
      {
        id: 'nav-keys',
        group: 'Navigate',
        label: `API Keys & Free Providers`,
        hint: '/keys',
        keywords:
          'api keys wsl_live auth github magic link oauth pkce byok openrouter nim google groq kilo cloudflare requesty cohere vaaya clod freeinference harvard orcarouter bazaarlink nous amd rocm modelscope elevenlabs cartesia inworld fish-audio coarena gpt-6 kado aihorde blockrun munito tokenrouter dl-new kitani tokenharbor zro waterfall llmtr gonka runcrate routeway merkium charon neptune opentyphoon typhoon plugsky malibu synap402 moondream mimo',
        icon: KeyRound,
        run: () => router.push('/keys'),
      },
      {
        id: 'nav-verify',
        group: 'Navigate',
        label: 'Verify Authenticity & Receipts',
        hint: '/verify',
        keywords: 'verify merkle audit jwks ed25519 receipt lookup cli',
        icon: ShieldCheck,
        run: () => router.push('/verify'),
      },
      {
        id: 'nav-connect',
        group: 'Navigate',
        label: 'Connect (Python, JS, Cursor, Claude Code, cURL)',
        hint: '/connect',
        keywords:
          'connect setup python javascript cursor claude code cline kilo openwebui n8n anthropic curl test key init',
        icon: Code2,
        run: () => router.push('/connect'),
      },
      {
        id: 'nav-arena',
        group: 'Navigate',
        label: 'Compare Models Side by Side',
        hint: '/playground',
        keywords: 'arena playground compare side by side stream blind ab ttft receipts',
        icon: Columns2,
        run: () => router.push('/playground'),
      },
      {
        id: 'nav-status',
        group: 'Navigate',
        label: `Live Status (${directory.models.length} LLMs · ${totalModelsCount} Catalog)`,
        hint: '/status',
        keywords:
          'status registry live uptime quantization zdr limits reset schedule table sparkline',
        icon: Activity,
        run: () => router.push('/status'),
      },
      {
        id: 'action-wizard',
        group: 'Quick Actions',
        label: 'Quick Setup Guide',
        hint: 'Setup',
        keywords: 'onboarding wizard quick setup cursor claude code cline mcp handshake',
        icon: Compass,
        run: () => openWizard(),
      },
      {
        id: 'action-calculator',
        group: 'Quick Actions',
        label: 'Free Quota Calculator',
        hint: 'Calc',
        keywords: 'quota calculator capacity daily requests tokens zdr agent sessions',
        icon: Calculator,
        run: () => openCalculator(),
      },
      ...SUPPORTED_LOCALES.map((code) => ({
        id: `action-lang-${code}`,
        group: 'Quick Actions' as const,
        label: `Language: ${LOCALE_META[code].nativeName} (${LOCALE_META[code].shortLabel})`,
        hint: locale === code ? 'Active' : code.toUpperCase(),
        keywords: `language locale i18n ${code} ${LOCALE_META[code].nativeName} rtl persian farsi chinese spanish english`,
        icon: Globe,
        run: () => setLocale(code),
      })),
      {
        id: 'action-copy-base',
        group: 'Quick Actions',
        label: `Copy Base URL (${baseUrl})`,
        hint: 'Clipboard',
        keywords: 'copy endpoint url base openai',
        icon: Copy,
        run: () => {
          void navigator.clipboard?.writeText(baseUrl);
        },
      },
      {
        id: 'action-theme-system',
        group: 'Quick Actions',
        label: 'Theme: System (Follow OS)',
        hint: themePreference === 'system' ? 'Active' : 'Auto',
        keywords: 'theme system os auto follow appearance dark light',
        icon: Monitor,
        run: () => setThemePreference('system'),
      },
      {
        id: 'action-theme-dark',
        group: 'Quick Actions',
        label: 'Theme: Dark Mode',
        hint: themePreference === 'dark' ? 'Active' : 'Dark',
        keywords: 'theme dark night mode appearance',
        icon: Moon,
        run: () => setThemePreference('dark'),
      },
      {
        id: 'action-theme-light',
        group: 'Quick Actions',
        label: 'Theme: Light Mode',
        hint: themePreference === 'light' ? 'Active' : 'Light',
        keywords: 'theme light day mode appearance',
        icon: Sun,
        run: () => setThemePreference('light'),
      },
      {
        id: 'action-copy-cli',
        group: 'Quick Actions',
        label: 'Copy Verifier CLI (npx wireseal-verify log-verify)',
        hint: 'CLI',
        keywords: 'cli terminal verify receipt offline',
        icon: Terminal,
        run: () => {
          void navigator.clipboard?.writeText('npx wireseal-verify log-verify');
        },
      },
    ];

    for (const entry of directory.models) {
      const maker = formatModelMaker(entry.model);
      const providersText = entry.model.routes
        .map((r) => `${r.provider} ${formatProviderShort(r.provider)} ${formatProviderName(r.provider)}`)
        .join(' ');
      const flagshipWord = entry.model.isFlagship ? 'flagship' : '';

      list.push({
        id: `key-${entry.model.id}`,
        group: 'Get Key',
        label: `Get Key — ${entry.model.name}`,
        hint: `${entry.model.bestFor} · ${formatProviderShort(entry.activeProvider)}`,
        keywords: `${entry.model.id} ${entry.model.name} ${maker} ${entry.model.bestFor} ${entry.model.category} ${entry.model.accessMode} ${providersText} ${flagshipWord} key`,
        icon: KeyRound,
        run: () => {
          setActiveModelId(entry.model.id);
          openKeyModal(entry.model.id);
        },
      });
    }

    for (const entry of directory.models) {
      const maker = formatModelMaker(entry.model);
      const providersText = entry.model.routes
        .map((r) => `${r.provider} ${formatProviderShort(r.provider)}`)
        .join(' ');

      list.push({
        id: `proof-${entry.model.id}`,
        group: 'Inspect Proof',
        label: `Inspect Proof — ${entry.model.name}`,
        hint: !entry.liveAvailable
          ? 'OFFLINE'
          : entry.trustScore
            ? `${entry.trustScore.total}/100`
            : entry.passive.observedCalls24h > 0
              ? `${entry.passive.observedCalls24h} calls`
              : 'LIVE',
        keywords: `${entry.model.id} ${entry.model.name} ${maker} ${providersText} proof receipt ed25519`,
        icon: ShieldCheck,
        run: () => openProofForModel(entry.model.id),
      });
    }

    for (const media of MEDIA_MODELS) {
      const providersText = media.routes
        .map((r) => `${r.provider} ${formatProviderShort(r.provider)} ${formatProviderName(r.provider)}`)
        .join(' ');
      const primaryProvider = media.routes[0]?.provider ?? 'openrouter';

      list.push({
        id: `media-open-${media.id}`,
        group: 'Navigate',
        label: `${media.name} (${media.modality})`,
        hint: `${media.specLabel} · ${formatProviderShort(primaryProvider)}`,
        keywords: `${media.id} ${media.name} ${media.family} ${media.bestFor} ${media.modality} ${media.tabGroup} ${media.endpoint} ${providersText} decision multimodal media`,
        icon: ArrowRight,
        run: () => {
          const targetUrl = `/models?tab=${encodeURIComponent(media.tabGroup)}&model=${encodeURIComponent(media.id)}`;
          if (typeof window !== 'undefined' && window.location.pathname === '/models') {
            window.dispatchEvent(
              new CustomEvent('wireseal:select-model', {
                detail: { modelId: media.id, tabGroup: media.tabGroup },
              }),
            );
          } else {
            router.push(targetUrl);
          }
        },
      });

      list.push({
        id: `media-key-${media.id}`,
        group: 'Get Key',
        label: `Get Key — ${media.name}`,
        hint: `${media.modality} · ${formatProviderShort(primaryProvider)}`,
        keywords: `${media.id} ${media.name} ${media.family} ${media.bestFor} ${media.modality} ${media.tabGroup} ${media.endpoint} ${providersText} key`,
        icon: KeyRound,
        run: () => {
          setActiveModelId(media.id);
          openKeyModal(media.id);
        },
      });
    }

    return list;
  }, [
    apiBaseUrl,
    directory.models,
    directory.providers.length,
    totalModelsCount,
    openKeyModal,
    openProofForModel,
    openWizard,
    openCalculator,
    locale,
    setLocale,
    router,
    setActiveModelId,
    themePreference,
    setThemePreference,
  ]);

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

  return (
    <AnimatePresence>
      {paletteOpen && (
        <div
          key="command-palette-dialog"
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]"
          role="dialog"
          aria-modal="true"
          aria-label="Wireseal Command Palette"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: reduceMotion ? 0.08 : 0.14, ease: EASE_OUT },
            }}
            exit={{
              opacity: 0,
              transition: { duration: reduceMotion ? 0.06 : 0.11, ease: EASE_OUT },
            }}
            onClick={() => setPaletteOpen(false)}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.div
            ref={dialogRef}
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'translateY(-8px) scale(0.98)' }
            }
            animate={
              reduceMotion
                ? { opacity: 1, transition: { duration: 0.08, ease: EASE_OUT } }
                : {
                    opacity: 1,
                    transform: 'translateY(0px) scale(1)',
                    transition: { duration: 0.18, ease: EASE_OUT },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.06, ease: EASE_OUT } }
                : {
                    opacity: 0,
                    transform: 'translateY(-8px) scale(0.98)',
                    transition: { duration: 0.12, ease: EASE_OUT },
                  }
            }
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border-strong bg-surface-solid shadow-2xl"
          >
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-foreground/50">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Search models, providers, or routes"
            placeholder={`Search ${totalModelsCount} verified free models, providers, or routes...`}
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="rounded-md border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto py-1.5">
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
                  data-cmd-index={idx}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-start text-xs',
                    isSelected ? 'bg-surface-hover text-foreground' : 'text-secondary-foreground',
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

            <div className="flex items-center justify-between border-t border-border bg-inset px-4 py-2 text-[11px] text-muted-foreground">
              <span>↑↓ Navigate · ↵ Select · {filtered.length} matches</span>
              <span className="font-mono">Wireseal Command</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
