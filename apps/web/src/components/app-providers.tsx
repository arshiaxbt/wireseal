'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { MotionConfig } from 'motion/react';
import {
  ALL_MODELS,
  ELITE_MODELS,
  OPTIONAL_BYOK_MODELS,
  PROVIDER_LIST,
  SEMANTIC_ALIASES,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  resolveMediaModelOrAlias,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { PassiveModelMetrics } from '@wireseal/shared';
import type { QuotaSource, WiresealReceipt } from '@wireseal/shared/headers';
import type {
  EnrichedModelEntry,
  SlimWiresealDirectoryPayload,
  WiresealDirectoryPayload,
} from '@/lib/wireseal-data';
import { DEFAULT_LOCALE, type Locale, type Messages } from '@/lib/i18n';
import { I18nProvider } from '@/lib/i18n/context';
import { getPublicApiBaseUrl } from '@/lib/utils';

const ELITE_MODEL_ID_SET = new Set(ELITE_MODELS.map((m) => m.id));
const OPTIONAL_BYOK_MODEL_ID_SET = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));
const ALIASES_BY_MODEL_ID = new Map<string, readonly string[]>();
for (const alias of SEMANTIC_ALIASES) {
  const existing = ALIASES_BY_MODEL_ID.get(alias.targetModelId);
  ALIASES_BY_MODEL_ID.set(
    alias.targetModelId,
    existing ? [...existing, alias.id] : [alias.id],
  );
}

function deriveClientQuotaInfo(
  model: WiresealModel,
  activeProviderOverride?: UpstreamProviderId,
): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOK';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider: UpstreamProviderId =
    activeProviderOverride ?? model.routes[0]?.provider ?? 'openrouter';
  if (model.accessMode === 'openrouter-free' || activeProvider === 'openrouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-openrouter' };
  }
  if (activeProvider === 'bazaarlink') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-bazaarlink' };
  }
  if (activeProvider === 'orcarouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-orcarouter' };
  }
  if (activeProvider === 'kilo-gateway') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-kilo' };
  }
  if (activeProvider === 'cloudflare-workers-ai') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'oauth-cloudflare' };
  }
  if (activeProvider === 'kado') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'oauth-kado' };
  }
  if (activeProvider === 'aihorde' || activeProvider === 'blockrun') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'zero-signup-cloud' };
  }
  return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'byok' };
}

const EMPTY_PASSIVE_METRICS: PassiveModelMetrics = {
  observedCalls24h: 0,
  successCount24h: 0,
  rateLimit429Count24h: 0,
  p50TtftMs: null,
  p50TokPerSec: null,
  modelMatchPct: null,
  toolSafetyPct: null,
  silentSwapCount24h: 0,
  toolBlockCount24h: 0,
  lastObservedAt: null,
};

function hydrateSlimDirectory(slim: SlimWiresealDirectoryPayload): WiresealDirectoryPayload {
  const stateById = new Map(slim.modelStates.map((s) => [s.id, s]));
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const state = stateById.get(model.id);
    const { activeProvider, quotaBadge, quotaSource } = deriveClientQuotaInfo(
      model,
      state?.activeProvider,
    );
    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: ALIASES_BY_MODEL_ID.get(model.id) ?? [],
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: state?.liveAvailable ?? true,
      verificationState: state?.verificationState ?? 'catalog-live',
      trustScore: state?.trustScore ?? null,
      passive: state?.passive ?? EMPTY_PASSIVE_METRICS,
      hourly24h: state?.hourly24h ?? [],
      quantization: state?.quantization ?? null,
      latestReceiptId: state?.latestReceiptId ?? null,
      latestReceiptAt: state?.latestReceiptAt ?? null,
      latestReceipt: state?.latestReceipt ?? null,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  return {
    source: slim.source,
    generatedAt: slim.generatedAt,
    keyId: slim.keyId,
    jwks: slim.jwks,
    checkpoint: slim.checkpoint,
    models,
    eliteModels: models.filter((e) => ELITE_MODEL_ID_SET.has(e.model.id)),
    optionalByokModels: models.filter((e) => OPTIONAL_BYOK_MODEL_ID_SET.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidents: slim.incidents,
    recentReceipts: [],
  };
}

export type ThemePreference = 'system' | 'dark' | 'light';
export type ThemeMode = 'dark' | 'light';

export interface ProofDrawerTarget {
  readonly modelEntry: EnrichedModelEntry;
  readonly overrideReceipt?: WiresealReceipt;
}

interface WiresealContextValue {
  readonly directory: WiresealDirectoryPayload;
  readonly apiBaseUrl: string;
  readonly githubRepoUrl: string;
  readonly turnstileSiteKey: string | null;
  readonly theme: ThemeMode;
  readonly themePreference: ThemePreference;
  readonly setThemePreference: (
    pref: ThemePreference,
    origin?: { readonly x: number; readonly y: number },
  ) => void;
  readonly cycleTheme: (origin?: { readonly x: number; readonly y: number }) => void;
  readonly toggleTheme: (origin?: { readonly x: number; readonly y: number }) => void;
  readonly zdrOnly: boolean;
  readonly setZdrOnly: React.Dispatch<React.SetStateAction<boolean>>;
  readonly activeModelId: string;
  readonly setActiveModelId: React.Dispatch<React.SetStateAction<string>>;
  readonly keyModalModel: EnrichedModelEntry | null;
  readonly openKeyModal: (modelId?: string) => void;
  readonly closeKeyModal: () => void;
  readonly proofTarget: ProofDrawerTarget | null;
  readonly openProofForModel: (modelId: string, overrideReceipt?: WiresealReceipt) => void;
  readonly closeProof: () => void;
  /** Updates in-memory model receipts immediately across `/verify`, `/status`, and `/models` after a live BYOK proof. */
  readonly onReceiptMinted: (modelId: string, receipt: WiresealReceipt) => void;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  readonly wizardOpen: boolean;
  readonly openWizard: () => void;
  readonly closeWizard: () => void;
  readonly calculatorOpen: boolean;
  readonly openCalculator: () => void;
  readonly closeCalculator: () => void;
  /** Strictly RAM-only plaintext key from the current session (NEVER stored in localStorage). */
  readonly lastMintedKey: string | null;
  readonly setLastMintedKey: (key: string | null) => void;
}

const WiresealContext = React.createContext<WiresealContextValue | null>(null);

function resolveThemeMode(pref: ThemePreference): ThemeMode {
  if (pref === 'dark' || pref === 'light') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

function applyThemeToDocument(pref: ThemePreference, resolved: ThemeMode, persist: boolean): void {
  document.documentElement.dataset.themePref = pref;
  document.documentElement.dataset.theme = resolved;
  if (persist) {
    try {
      localStorage.setItem('wireseal-theme', pref);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
}

function applyMintedReceiptToEntry(
  entry: EnrichedModelEntry,
  mintedByModel: Record<string, WiresealReceipt>,
): EnrichedModelEntry {
  const minted = mintedByModel[entry.model.id];
  if (!minted) return entry;

  const nextObservedCalls = Math.max(1, entry.passive.observedCalls24h);
  const nextVerificationState =
    entry.verificationState === 'challenge-verified'
      ? 'challenge-verified'
      : 'traffic-observed';

  return {
    ...entry,
    liveAvailable: true,
    verificationState: nextVerificationState,
    passive: {
      ...entry.passive,
      observedCalls24h: nextObservedCalls,
      lastObservedAt: minted.issuedAt,
      p50TtftMs: entry.passive.p50TtftMs ?? minted.ttftMs ?? null,
    },
    latestReceiptId: minted.receiptId,
    latestReceiptAt: minted.issuedAt,
    latestReceipt: minted,
  };
}

export function AppProviders({
  directory: initialDirectoryProp,
  slimDirectory,
  initialLocale = DEFAULT_LOCALE,
  initialMessages,
  apiBaseUrl: initialApiBaseUrl,
  githubRepoUrl = 'https://github.com/arshiaxbt/wireseal',
  turnstileSiteKey = null,
  children,
}: {
  readonly directory?: WiresealDirectoryPayload;
  readonly slimDirectory?: SlimWiresealDirectoryPayload;
  readonly initialLocale?: Locale;
  readonly initialMessages?: Messages;
  readonly apiBaseUrl?: string;
  readonly githubRepoUrl?: string;
  readonly turnstileSiteKey?: string | null;
  readonly children: React.ReactNode;
}) {
  const apiBaseUrl = initialApiBaseUrl ?? getPublicApiBaseUrl();
  const initialDirectory = React.useMemo<WiresealDirectoryPayload>(() => {
    if (initialDirectoryProp) return initialDirectoryProp;
    if (slimDirectory) return hydrateSlimDirectory(slimDirectory);
    throw new Error('AppProviders requires either directory or slimDirectory');
  }, [initialDirectoryProp, slimDirectory]);
  const defaultModelId =
    initialDirectory.models[0]?.model.id ?? initialDirectory.eliteModels[0]?.model.id ?? '';
  const [themePreference, setThemePreferenceState] = React.useState<ThemePreference>('system');
  const [theme, setTheme] = React.useState<ThemeMode>('dark');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [activeModelId, setActiveModelId] = React.useState<string>(defaultModelId);
  const [keyModalModel, setKeyModalModel] = React.useState<EnrichedModelEntry | null>(null);
  const [proofTarget, setProofTarget] = React.useState<ProofDrawerTarget | null>(null);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [calculatorOpen, setCalculatorOpen] = React.useState(false);
  const [lastMintedKey, setLastMintedKey] = React.useState<string | null>(null);
  const [mintedReceiptsByModel, setMintedReceiptsByModel] = React.useState<
    Record<string, WiresealReceipt>
  >({});

  const directory = React.useMemo<WiresealDirectoryPayload>(() => {
    const mintedEntries = Object.values(mintedReceiptsByModel);
    if (mintedEntries.length === 0) {
      return initialDirectory;
    }

    const models = initialDirectory.models.map((entry) =>
      applyMintedReceiptToEntry(entry, mintedReceiptsByModel),
    );
    const byId = new Map(models.map((m) => [m.model.id, m]));
    const mapSubset = (subset: readonly EnrichedModelEntry[]) =>
      subset.map((entry) => byId.get(entry.model.id) ?? entry);

    const existingIds = new Set(initialDirectory.recentReceipts.map((r) => r.receiptId));
    const newlyMinted = mintedEntries
      .filter((r) => !existingIds.has(r.receiptId))
      .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt));

    return {
      ...initialDirectory,
      models,
      eliteModels: mapSubset(initialDirectory.eliteModels),
      optionalByokModels: mapSubset(initialDirectory.optionalByokModels),
      recentReceipts: [...newlyMinted, ...initialDirectory.recentReceipts],
    };
  }, [initialDirectory, mintedReceiptsByModel]);

  React.useEffect(() => {
    const rawPref = document.documentElement.dataset.themePref;
    const pref: ThemePreference =
      rawPref === 'dark' || rawPref === 'light' || rawPref === 'system' ? rawPref : 'system';
    const rawTheme = document.documentElement.dataset.theme;
    const resolved: ThemeMode =
      rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : resolveThemeMode(pref);
    setThemePreferenceState(pref);
    setTheme(resolved);
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleOsThemeChange = (event: MediaQueryListEvent) => {
      if (themePreference !== 'system') return;
      const resolved: ThemeMode = event.matches ? 'dark' : 'light';
      applyThemeToDocument('system', resolved, false);
      setTheme(resolved);
    };
    mq.addEventListener('change', handleOsThemeChange);
    return () => mq.removeEventListener('change', handleOsThemeChange);
  }, [themePreference]);

  const setThemePreference = React.useCallback(
    (nextPref: ThemePreference, origin?: { readonly x: number; readonly y: number }) => {
      const resolved = resolveThemeMode(nextPref);
      const changed = resolved !== theme;
      const prefersReduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const docWithVt = document as Document & {
        startViewTransition?: (cb: () => void) => { readonly ready: Promise<void> };
      };

      const applyNow = () => {
        applyThemeToDocument(nextPref, resolved, true);
        setThemePreferenceState(nextPref);
        setTheme(resolved);
      };

      if (
        changed &&
        !prefersReduced &&
        origin &&
        typeof docWithVt.startViewTransition === 'function'
      ) {
        try {
          const transition = docWithVt.startViewTransition(applyNow);
          void transition.ready
            .then(() => {
              const x = origin.x;
              const y = origin.y;
              const maxRadius = Math.hypot(
                Math.max(x, window.innerWidth - x),
                Math.max(y, window.innerHeight - y),
              );
              document.documentElement.animate(
                {
                  clipPath: [
                    `circle(0px at ${x}px ${y}px)`,
                    `circle(${maxRadius}px at ${x}px ${y}px)`,
                  ],
                },
                {
                  duration: 440,
                  easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
                  pseudoElement: '::view-transition-new(root)',
                },
              );
            })
            .catch(() => {});
          return;
        } catch {
          // Graceful fallback if View Transition fails
        }
      }

      applyNow();
    },
    [theme],
  );

  const cycleTheme = React.useCallback(
    (origin?: { readonly x: number; readonly y: number }) => {
      const nextPref: ThemePreference =
        themePreference === 'system' ? 'dark' : themePreference === 'dark' ? 'light' : 'system';
      setThemePreference(nextPref, origin);
    },
    [themePreference, setThemePreference],
  );

  const toggleTheme = cycleTheme;

  const allModels = React.useMemo(
    () =>
      directory.models.length > 0
        ? directory.models
        : [...directory.eliteModels, ...directory.optionalByokModels],
    [directory.models, directory.eliteModels, directory.optionalByokModels],
  );

function adaptMediaModelToEntry(media: WiresealMediaModel): EnrichedModelEntry {
  const adaptedModel: WiresealModel = {
    id: media.id,
    name: media.name,
    family: media.family,
    bestFor: media.bestFor,
    category:
      media.modality === 'decision'
        ? 'reasoning'
        : media.isSubagent
          ? 'fast'
          : 'vision',
    scores: { reasoning: media.powerScore, coding: media.powerScore, speed: media.powerScore },
    typicalTokPerSec: 100,
    accessMode: media.accessMode,
    resetSchedule: media.resetSchedule,
    contextLength: 131_072,
    maxOutputTokens: 8192,
    license: media.license,
    releasedAt: media.releasedAt,
    popularityRank: 100 + media.popularityRank,
    isFeaturedTop: Boolean(media.isFlagship),
    isElite: media.accessMode === 'openrouter-free',
    isFlagship: Boolean(media.isFlagship),
    isSubagent: Boolean(media.isSubagent),
    supportsLogprobs: false,
    supportsTools: false,
    supportsVision: media.modality === 'image' || media.modality === 'ocr',
    inputModalities:
      media.modality === 'image' || media.modality === 'ocr'
        ? ['text', 'image']
        : media.modality.startsWith('audio')
          ? ['text', 'audio']
          : ['text'],
    privacyPolicy: media.privacyPolicy,
    ...(media.complianceGate ? { complianceGate: media.complianceGate } : {}),
    probeTrack: 'track-b-behavioral',
    routes: media.routes.map((r) => ({
      ...r,
      supportsLogprobs: false,
      probeTrack: 'track-b-behavioral' as const,
    })),
    description: media.description,
  };
  const { activeProvider, quotaBadge, quotaSource } = deriveClientQuotaInfo(adaptedModel);
  return {
    id: media.id,
    modelId: media.id,
    model: adaptedModel,
    aliasIds: [],
    activeProvider,
    quotaBadge,
    quotaSource,
    liveAvailable: true,
    verificationState: 'catalog-live',
    trustScore: null,
    passive: EMPTY_PASSIVE_METRICS,
    hourly24h: [],
    quantization: null,
    latestReceiptId: null,
    latestReceiptAt: null,
    latestReceipt: null,
  };
}

  const resolveEntry = React.useCallback(
    (modelId?: string): EnrichedModelEntry | undefined => {
      const targetId = modelId ?? activeModelId;
      const llm =
        allModels.find((m) => m.model.id === targetId) ??
        allModels.find((m) => m.aliasIds.includes(targetId));
      if (llm) return llm;
      const mediaMatch = resolveMediaModelOrAlias(targetId);
      if (mediaMatch) return adaptMediaModelToEntry(mediaMatch.model);
      return allModels[0];
    },
    [allModels, activeModelId],
  );

  const openKeyModal = React.useCallback(
    (modelId?: string) => {
      const found = resolveEntry(modelId);
      if (found) {
        setKeyModalModel(found);
      }
    },
    [resolveEntry],
  );

  const closeKeyModal = React.useCallback(() => {
    setKeyModalModel(null);
  }, []);

  const openProofForModel = React.useCallback(
    (modelId: string, overrideReceipt?: WiresealReceipt) => {
      const found = resolveEntry(modelId);
      if (!found) return;
      setProofTarget({
        modelEntry: found,
        ...(overrideReceipt ? { overrideReceipt } : {}),
      });
    },
    [resolveEntry],
  );

  const closeProof = React.useCallback(() => {
    setProofTarget(null);
  }, []);

  const openWizard = React.useCallback(() => {
    setWizardOpen(true);
  }, []);

  const closeWizard = React.useCallback(() => {
    setWizardOpen(false);
  }, []);

  const openCalculator = React.useCallback(() => {
    setCalculatorOpen(true);
  }, []);

  const closeCalculator = React.useCallback(() => {
    setCalculatorOpen(false);
  }, []);

  // Auto-open Quick Setup wizard via `?setup=1` or Quota Calculator modal via `?calc=`
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('setup') === '1') {
      setWizardOpen(true);
    } else if (
      params.has('calc') &&
      (window.location.pathname === '/' ||
        window.location.pathname === '/models' ||
        window.location.pathname === '/keys')
    ) {
      setCalculatorOpen(true);
    }
  }, []);

  const onReceiptMinted = React.useCallback((modelId: string, receipt: WiresealReceipt) => {
    const keysToUpdate = new Set<string>([modelId, receipt.modelServed]);
    setMintedReceiptsByModel((prev) => {
      const next = { ...prev };
      for (const key of keysToUpdate) {
        if (key) next[key] = receipt;
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
        } else if (wizardOpen) {
          setWizardOpen(false);
        } else if (calculatorOpen) {
          setCalculatorOpen(false);
        } else if (keyModalModel) {
          setKeyModalModel(null);
        } else if (proofTarget) {
          setProofTarget(null);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paletteOpen, wizardOpen, calculatorOpen, keyModalModel, proofTarget]);

  const value = React.useMemo<WiresealContextValue>(
    () => ({
      directory,
      apiBaseUrl,
      githubRepoUrl,
      turnstileSiteKey,
      theme,
      themePreference,
      setThemePreference,
      cycleTheme,
      toggleTheme,
      zdrOnly,
      setZdrOnly,
      activeModelId,
      setActiveModelId,
      keyModalModel,
      openKeyModal,
      closeKeyModal,
      proofTarget,
      openProofForModel,
      closeProof,
      onReceiptMinted,
      paletteOpen,
      setPaletteOpen,
      wizardOpen,
      openWizard,
      closeWizard,
      calculatorOpen,
      openCalculator,
      closeCalculator,
      lastMintedKey,
      setLastMintedKey,
    }),
    [
      directory,
      apiBaseUrl,
      githubRepoUrl,
      turnstileSiteKey,
      theme,
      themePreference,
      setThemePreference,
      cycleTheme,
      toggleTheme,
      zdrOnly,
      activeModelId,
      keyModalModel,
      openKeyModal,
      closeKeyModal,
      proofTarget,
      openProofForModel,
      closeProof,
      onReceiptMinted,
      paletteOpen,
      wizardOpen,
      openWizard,
      closeWizard,
      calculatorOpen,
      openCalculator,
      closeCalculator,
      lastMintedKey,
    ],
  );

  return (
    <I18nProvider initialLocale={initialLocale} initialMessages={initialMessages}>
      <WiresealContext.Provider value={value}>
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
      </WiresealContext.Provider>
    </I18nProvider>
  );
}

export function useWireseal(): WiresealContextValue {
  const ctx = React.useContext(WiresealContext);
  if (!ctx) {
    throw new Error('useWireseal must be used inside AppProviders');
  }
  return ctx;
}
