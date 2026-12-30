'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { OverlayPresence, type OverlayProps } from './animated-panels';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Calculator,
  Code2,
  Copy,
  Globe,
  KeyRound,
  MessageSquare,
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
import { localizePath, stripLocalePrefix } from '@/lib/i18n/routing';
import { EASE_OUT, fadeMotion } from '@/lib/motion';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn, formatModelMaker } from '@/lib/utils';
import { formatProviderName, formatProviderShort } from '@/lib/catalog-utils';

interface PaletteAction {
  readonly id: string;
  readonly group: 'Navigate' | 'Models' | 'Quick Actions';
  readonly label: string;
  readonly hint?: string;
  readonly keywords: string;
  readonly icon: React.ComponentType<{ className?: string }>;
  readonly searchOnly?: boolean;
  readonly run: () => void;
}

export function CommandPalette({ onPresenceChange }: OverlayProps = {}) {
  const router = useRouter();
  const {
    directory,
    apiBaseUrl,
    paletteOpen,
    setPaletteOpen,
    openKeyModal,
    openCalculator,
    setActiveModelId,
    themePreference,
    setThemePreference,
  } = useWireseal();
  const { locale, setLocale, t } = useI18n();
  const reduceMotion = useReducedMotion();
  const { copy } = useClipboardFeedback();

  const [query, setQuery] = React.useState('');
  const deferredQuery = React.useDeferredValue(query);
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const listboxId = 'wireseal-command-listbox';

  useDialogFocusTrap(dialogRef, paletteOpen, { initialFocusRef: inputRef });

  const [prevPaletteOpen, setPrevPaletteOpen] = React.useState(paletteOpen);
  if (prevPaletteOpen !== paletteOpen) {
    setPrevPaletteOpen(paletteOpen);
    if (paletteOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }

  React.useEffect(() => {
    if (!paletteOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [paletteOpen, selectedIndex]);

  const liveModels = React.useMemo(
    () =>
      directory.models
        .filter((entry) => entry.liveAvailable !== false)
        .filter((entry) => entry.healthState !== 'pruned'),
    [directory.models],
  );
  const offlineProviderSet = React.useMemo(
    () => new Set(directory.offlineProviders ?? []),
    [directory.offlineProviders],
  );
  const liveMediaModels = React.useMemo(
    () =>
      offlineProviderSet.size === 0
        ? MEDIA_MODELS
        : MEDIA_MODELS.filter(
            (media) =>
              media.routes.length === 0 ||
              media.routes.some((r) => !offlineProviderSet.has(r.provider)),
          ),
    [offlineProviderSet],
  );

  const totalModelsCount = liveModels.length + liveMediaModels.length;

  const actions = React.useMemo<PaletteAction[]>(() => {
    const baseUrl = `${apiBaseUrl}/v1`;
    const list: PaletteAction[] = [
      {
        id: 'nav-models',
        group: 'Navigate',
        label: t.nav.models,
        hint: localizePath('/models', locale),
        keywords: `directory models catalog compare beam split free ${totalModelsCount} frontier flagship decision image audio 3d rag`,
        icon: ArrowRight,
        run: () => router.push(localizePath('/models', locale)),
      },
      {
        id: 'nav-chat',
        group: 'Navigate',
        label: t.nav.chat,
        hint: localizePath('/chat', locale),
        keywords: 'chat workspace streaming playground vision ocr imagine ed25519 local indexeddb',
        icon: MessageSquare,
        run: () => router.push(localizePath('/chat', locale)),
      },
      {
        id: 'nav-home',
        group: 'Navigate',
        label: t.extras.commandPalette.homeLabel,
        hint: localizePath('/', locale),
        keywords: 'home landing l5 harness overview wireseal start',
        icon: ArrowRight,
        run: () => router.push(localizePath('/', locale)),
      },
      {
        id: 'nav-keys',
        group: 'Navigate',
        label: t.nav.keys,
        hint: localizePath('/keys', locale),
        keywords:
          'api keys wsl_live auth github magic link oauth pkce byok openrouter nim google groq kilo cloudflare requesty cohere vaaya clod freeinference harvard orcarouter bazaarlink nous amd rocm modelscope elevenlabs cartesia inworld fish-audio coarena gpt-6 kado aihorde blockrun munito tokenrouter dl-new kitani tokenharbor zro waterfall llmtr gonka runcrate routeway merkium charon neptune opentyphoon typhoon plugsky malibu synap402 moondream mimo',
        icon: KeyRound,
        run: () => router.push(localizePath('/keys', locale)),
      },
      {
        id: 'nav-verify',
        group: 'Navigate',
        label: t.nav.verify,
        hint: localizePath('/verify', locale),
        keywords: 'verify merkle audit jwks ed25519 receipt lookup cli',
        icon: ShieldCheck,
        run: () => router.push(localizePath('/verify', locale)),
      },
      {
        id: 'nav-kyoto',
        group: 'Navigate',
        label: 'The Kyoto Test',
        hint: '/kyoto',
        keywords: 'kyoto sse utf-8 utf8 streaming tool calls decoder fixture 京都 zürich zurich',
        icon: Terminal,
        run: () => router.push('/kyoto'),
      },
      {
        id: 'nav-connect',
        group: 'Navigate',
        label: t.nav.connect,
        hint: localizePath('/connect', locale),
        keywords:
          'connect setup python javascript cursor claude code cline kilo openwebui n8n anthropic curl test key init',
        icon: Code2,
        run: () => router.push(localizePath('/connect', locale)),
      },
      {
        id: 'nav-status',
        group: 'Navigate',
        label: t.nav.status,
        hint: localizePath('/status', locale),
        keywords:
          'status registry live uptime quantization zdr limits reset schedule table sparkline',
        icon: Activity,
        run: () => router.push(localizePath('/status', locale)),
      },
      {
        id: 'nav-developers',
        group: 'Navigate',
        label: t.extras.commandPalette.developersLabel,
        hint: '/developers',
        keywords: 'developers docs openapi llms.txt mcp sdk python typescript cli reference',
        icon: Code2,
        run: () => router.push('/developers'),
      },
      {
        id: 'nav-providers',
        group: 'Navigate',
        label: t.extras.commandPalette.providersLabel,
        hint: '/providers',
        keywords: 'providers oauth byok openrouter groq google nvidia kilo cloudflare kado',
        icon: ArrowRight,
        run: () => router.push('/providers'),
      },
      {
        id: 'nav-guides',
        group: 'Navigate',
        label: t.extras.commandPalette.guidesLabel,
        hint: '/guides',
        keywords:
          'guides claude code cursor cline opencode aider codex windsurf continue openwebui',
        icon: ArrowRight,
        run: () => router.push('/guides'),
      },
      {
        id: 'nav-compare',
        group: 'Navigate',
        label: t.extras.commandPalette.compareLabel,
        hint: '/compare',
        keywords: 'compare openrouter litellm cloudflare vercel portkey helicone bifrost requesty',
        icon: ArrowRight,
        run: () => router.push('/compare'),
      },
      {
        id: 'action-calculator',
        group: 'Quick Actions',
        label: t.calculator.title,
        hint: 'Calc',
        keywords: 'quota calculator capacity daily requests tokens zdr agent sessions',
        icon: Calculator,
        run: () => openCalculator(),
      },
      ...SUPPORTED_LOCALES.map((code) => ({
        id: `action-lang-${code}`,
        group: 'Quick Actions' as const,
        label: `${t.nav.language}: ${LOCALE_META[code].nativeName} (${LOCALE_META[code].shortLabel})`,
        hint: locale === code ? '✓' : code.toUpperCase(),
        keywords: `lang language locale i18n ${code} ${LOCALE_META[code].nativeName} rtl persian farsi chinese spanish english`,
        icon: Globe,
        searchOnly: true,
        run: () => setLocale(code),
      })),
      {
        id: 'action-copy-base',
        group: 'Quick Actions',
        label: `${t.common.copy} Base URL (${baseUrl})`,
        hint: 'API',
        keywords: 'copy endpoint url base openai',
        icon: Copy,
        run: () => {
          void copy(baseUrl, 'base', true);
        },
      },
      {
        id: 'action-theme-system',
        group: 'Quick Actions',
        label: `${t.nav.theme}: ${t.nav.themeSystem}`,
        hint: themePreference === 'system' ? '✓' : 'Auto',
        keywords: 'theme system os auto follow appearance dark light',
        icon: Monitor,
        searchOnly: true,
        run: () => setThemePreference('system'),
      },
      {
        id: 'action-theme-dark',
        group: 'Quick Actions',
        label: `${t.nav.theme}: ${t.nav.themeDark}`,
        hint: themePreference === 'dark' ? '✓' : 'Dark',
        keywords: 'theme dark night mode appearance',
        icon: Moon,
        searchOnly: true,
        run: () => setThemePreference('dark'),
      },
      {
        id: 'action-theme-light',
        group: 'Quick Actions',
        label: `${t.nav.theme}: ${t.nav.themeLight}`,
        hint: themePreference === 'light' ? '✓' : 'Light',
        keywords: 'theme light day mode appearance',
        icon: Sun,
        searchOnly: true,
        run: () => setThemePreference('light'),
      },
      {
        id: 'action-copy-cli',
        group: 'Quick Actions',
        label: `${t.common.copy} CLI (npx wireseal-verify doctor)`,
        hint: 'CLI',
        keywords: 'cli terminal verify receipt offline doctor',
        icon: Terminal,
        run: () => {
          void copy('npx wireseal-verify doctor', 'cli', true);
        },
      },
    ];

    for (const entry of liveModels) {
      const maker = formatModelMaker(entry.model);
      const providersText = entry.model.routes
        .map(
          (r) =>
            `${r.provider} ${formatProviderShort(r.provider)} ${formatProviderName(r.provider)}`,
        )
        .join(' ');
      const flagshipWord = entry.model.isFlagship ? 'flagship' : '';

      list.push({
        id: `model-${entry.model.id}`,
        group: 'Models',
        label: entry.model.name,
        hint: `${entry.model.bestFor} · ${formatProviderShort(entry.activeProvider)}`,
        keywords: `${entry.model.id} ${entry.model.name} ${maker} ${entry.model.bestFor} ${entry.model.category} ${entry.model.accessMode} ${providersText} ${flagshipWord} key proof`,
        icon: KeyRound,
        run: () => {
          setActiveModelId(entry.model.id);
          openKeyModal(entry.model.id);
        },
      });
    }

    for (const media of liveMediaModels) {
      const providersText = media.routes
        .map(
          (r) =>
            `${r.provider} ${formatProviderShort(r.provider)} ${formatProviderName(r.provider)}`,
        )
        .join(' ');
      const primaryProvider = media.routes[0]?.provider ?? 'openrouter';

      list.push({
        id: `media-${media.id}`,
        group: 'Models',
        label: `${media.name} (${media.modality})`,
        hint: `${media.specLabel} · ${formatProviderShort(primaryProvider)}`,
        keywords: `${media.id} ${media.name} ${media.family} ${media.bestFor} ${media.modality} ${media.tabGroup} ${media.endpoint} ${providersText} decision multimodal media key`,
        icon: ArrowRight,
        run: () => {
          const targetUrl = localizePath(
            `/models?tab=${encodeURIComponent(media.tabGroup)}&model=${encodeURIComponent(media.id)}`,
            locale,
          );
          if (
            typeof window !== 'undefined' &&
            stripLocalePrefix(window.location.pathname) === '/models'
          ) {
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
    }

    return list;
  }, [
    apiBaseUrl,
    copy,
    liveModels,
    liveMediaModels,
    totalModelsCount,
    openKeyModal,
    openCalculator,
    locale,
    setLocale,
    router,
    setActiveModelId,
    themePreference,
    setThemePreference,
    t,
  ]);

  const { filtered, totalMatches } = React.useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) {
      const navItems = actions.filter((a) => a.group === 'Navigate' && !a.searchOnly);
      const quickItems = actions.filter((a) => a.group === 'Quick Actions' && !a.searchOnly);
      const featuredModels = actions
        .filter((a) => a.group === 'Models' && !a.searchOnly)
        .slice(0, 6);
      const curated = [...navItems, ...featuredModels, ...quickItems];
      return { filtered: curated, totalMatches: actions.length };
    }
    const matches = actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false),
    );
    return { filtered: matches.slice(0, 48), totalMatches: matches.length };
  }, [actions, deferredQuery]);

  const safeSelectedIndex =
    filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);
  const activeItem = filtered[safeSelectedIndex];
  const activeOptionId = activeItem ? `cmd-opt-${activeItem.id}` : undefined;

  const groupedFiltered = React.useMemo(() => {
    const groups: Array<{
      readonly group: PaletteAction['group'];
      readonly items: Array<{ readonly item: PaletteAction; readonly flatIdx: number }>;
    }> = [];
    const map = new Map<
      PaletteAction['group'],
      Array<{ readonly item: PaletteAction; readonly flatIdx: number }>
    >();
    filtered.forEach((item, flatIdx) => {
      let bucket = map.get(item.group);
      if (!bucket) {
        bucket = [];
        map.set(item.group, bucket);
        groups.push({ group: item.group, items: bucket });
      }
      bucket.push({ item, flatIdx });
    });
    return groups;
  }, [filtered]);

  const [prevDeferredQuery, setPrevDeferredQuery] = React.useState(deferredQuery);
  if (prevDeferredQuery !== deferredQuery) {
    setPrevDeferredQuery(deferredQuery);
    setSelectedIndex(0);
  }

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
      executeItem(filtered[safeSelectedIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setPaletteOpen(false);
    }
  }

  return (
    <OverlayPresence onPresenceChange={onPresenceChange}>
      {paletteOpen && (
        <div
          key="command-palette-dialog"
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[min(14dvh,6rem)]"
          role="dialog"
          aria-modal="true"
          aria-label="Wireseal Command Palette"
        >
          <motion.div
            {...fadeMotion(reduceMotion, 0.16, 0.11)}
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
                    transition: { duration: 0.2, ease: EASE_OUT },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.06, ease: EASE_OUT } }
                : {
                    opacity: 0,
                    transform: 'translateY(-8px) scale(0.98)',
                    transition: { duration: 0.14, ease: EASE_OUT },
                  }
            }
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border-strong bg-surface-solid shadow-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-foreground/50">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={t.nav.search}
                placeholder={t.extras.commandPalette.searchPlaceholder}
                className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <kbd className="rounded-md border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                ESC
              </kbd>
            </div>

            <div
              id={listboxId}
              ref={listRef}
              role="listbox"
              aria-label={t.nav.search}
              className="max-h-[min(20rem,55dvh)] overflow-y-auto py-1.5"
            >
              {filtered.length === 0 ? (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.12 }}
                  className="px-4 py-8 text-center text-xs text-muted-foreground"
                >
                  {t.extras.commandPalette.noMatches}
                </motion.div>
              ) : (
                groupedFiltered.map((section) => {
                  const groupLabel =
                    section.group === 'Navigate'
                      ? t.extras.commandPalette.groupNavigate
                      : section.group === 'Models'
                        ? t.extras.commandPalette.groupModels
                        : t.extras.commandPalette.groupQuickActions;
                  return (
                    <div key={section.group} role="group" aria-label={groupLabel}>
                      <div
                        aria-hidden="true"
                        className="px-4 pb-1 pt-2 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
                      >
                        {groupLabel}
                      </div>
                      {section.items.map(({ item, flatIdx }) => {
                        const Icon = item.icon;
                        const isSelected = flatIdx === safeSelectedIndex;
                        return (
                          <button
                            key={item.id}
                            id={`cmd-opt-${item.id}`}
                            type="button"
                            tabIndex={-1}
                            role="option"
                            aria-selected={isSelected}
                            data-cmd-index={flatIdx}
                            onMouseEnter={() => setSelectedIndex(flatIdx)}
                            onClick={() => executeItem(item)}
                            className={cn(
                              'flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-start text-xs',
                              isSelected
                                ? 'bg-surface-hover text-foreground'
                                : 'text-secondary-foreground',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                              <span className="truncate font-medium">{item.label}</span>
                            </span>
                            {item.hint && (
                              <span
                                dir="ltr"
                                className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
                              >
                                {item.hint}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border bg-inset px-4 py-2 text-[11px] text-muted-foreground">
              <span className="truncate">
                {activeItem
                  ? `↵ ${
                      activeItem.group === 'Models'
                        ? activeItem.id.startsWith('media-')
                          ? 'Open model'
                          : 'Get API key'
                        : activeItem.id === 'action-copy-base'
                          ? 'Copy base URL'
                          : activeItem.id === 'action-copy-cli'
                            ? 'Copy CLI command'
                            : activeItem.label
                    }`
                  : `↑↓ · ↵ · ${filtered.length}`}
              </span>
              <span className="shrink-0 font-mono text-[10.5px]">
                {deferredQuery.trim()
                  ? `${filtered.length}${totalMatches > filtered.length ? ` / ${totalMatches}` : ''}`
                  : t.extras.commandPalette.title}
              </span>
            </div>
          </motion.div>
        </div>
      )}
    </OverlayPresence>
  );
}
