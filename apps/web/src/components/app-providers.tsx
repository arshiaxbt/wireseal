'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { CLIPBOARD_EVENT, COPY_FEEDBACK_MS } from '@/hooks/use-clipboard-feedback';
import * as React from 'react';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { EnrichedModelEntry, WiresealDirectoryPayload } from '@/lib/wireseal-data';
import { DEFAULT_LOCALE, type Locale, type Messages } from '@/lib/i18n';
import { I18nProvider, useI18n } from '@/lib/i18n/context';
import { stripLocalePrefix } from '@/lib/i18n/routing';
import { getPublicApiBaseUrl } from '@/lib/public-env';
import {
  readRoutingPrefs,
  ROUTING_PREFS_CHANGE_EVENT,
  writeRoutingPrefs,
  type WiresealRoutingPreferences,
} from '@/lib/routing-prefs';

export type ThemePreference = 'system' | 'dark' | 'light';
export type ThemeMode = 'dark' | 'light';

export interface ProofDrawerTarget {
  readonly modelEntry: EnrichedModelEntry;
  readonly requireZdr?: boolean;
  readonly overrideReceipt?: WiresealReceipt;
  readonly expectedReceiptId?: string;
}

interface KeyModalOptions {
  readonly requireZdr?: boolean;
  /** Keep the actual inference slug separate from the catalog entry used for provider setup. */
  readonly requestedModelId?: string;
  readonly client?: import('@/lib/connect-target').ConnectTarget;
}

export interface KeyModalRequest extends KeyModalOptions {
  readonly modelId?: string;
}

export type KeyModalTarget = EnrichedModelEntry & KeyModalOptions;
type OpenKeyModal = (modelId?: string, options?: KeyModalOptions) => void;

export interface ProofTargetRequest {
  readonly modelId: string;
  readonly overrideReceipt?: WiresealReceipt;
  readonly expectedReceiptId?: string;
}

export interface ResolvedDirectorySlice {
  readonly directory: WiresealDirectoryPayload;
  readonly keyModalModel: KeyModalTarget | null;
  readonly proofTarget: ProofDrawerTarget | null;
  readonly liveModelsCount?: number;
}

const EMPTY_DIRECTORY: WiresealDirectoryPayload = {
  source: 'static-catalog',
  generatedAt: '',
  keyId: null,
  jwks: { keys: [] },
  checkpoint: null,
  models: [],
  eliteModels: [],
  optionalByokModels: [],
  providers: [],
  aliases: [],
  incidents: [],
  recentReceipts: [],
  offlineProviders: [],
};

interface WiresealConfigContextValue {
  readonly apiBaseUrl: string;
  readonly githubRepoUrl: string;
  readonly turnstileSiteKey: string | null;
  readonly modelCount: number;
  readonly providerCount: number;
}

export interface WiresealThemeContextValue {
  readonly theme: ThemeMode;
  readonly themePreference: ThemePreference;
  readonly setThemePreference: (
    pref: ThemePreference,
    origin?: { readonly x: number; readonly y: number },
  ) => void;
  readonly cycleTheme: (origin?: { readonly x: number; readonly y: number }) => void;
  readonly toggleTheme: (origin?: { readonly x: number; readonly y: number }) => void;
}

interface WiresealRoutingContextValue {
  readonly zdrOnly: boolean;
  readonly setZdrOnly: React.Dispatch<React.SetStateAction<boolean>>;
  readonly activeModelId: string;
  readonly setActiveModelId: React.Dispatch<React.SetStateAction<string>>;
}

type SetMintedKey = (...args: [key: null] | [key: string, owner: string | null]) => void;

interface WiresealOverlayActionsContextValue {
  readonly openKeyModal: OpenKeyModal;
  readonly closeKeyModal: () => void;
  readonly openProofForModel: (
    modelId: string,
    overrideReceipt?: WiresealReceipt,
    expectedReceiptId?: string,
  ) => void;
  readonly closeProof: () => void;
  readonly onReceiptMinted: (modelId: string, receipt: WiresealReceipt) => void;
  readonly setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  readonly openCalculator: () => void;
  readonly closeCalculator: () => void;
  readonly setLastMintedKey: SetMintedKey;
  readonly registerDirectorySlice: (slice: ResolvedDirectorySlice | null) => void;
}

interface WiresealOverlayStateContextValue {
  readonly keyModalRequest: KeyModalRequest | null;
  readonly proofTargetRequest: ProofTargetRequest | null;
  readonly mintedReceiptsByModel: Readonly<Record<string, WiresealReceipt>>;
  readonly paletteOpen: boolean;
  readonly calculatorOpen: boolean;
  readonly lastMintedKey: string | null;
  readonly registeredDirectorySlice: ResolvedDirectorySlice | null;
}

interface WiresealCoreContextValue
  extends WiresealConfigContextValue,
    WiresealThemeContextValue,
    WiresealRoutingContextValue,
    WiresealOverlayActionsContextValue,
    WiresealOverlayStateContextValue {}

export interface WiresealContextValue {
  readonly directory: WiresealDirectoryPayload;
  readonly modelCount: number;
  readonly providerCount: number;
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
  readonly keyModalModel: KeyModalTarget | null;
  readonly keyModalOpen: boolean;
  readonly openKeyModal: OpenKeyModal;
  readonly closeKeyModal: () => void;
  readonly proofTarget: ProofDrawerTarget | null;
  readonly proofTargetOpen: boolean;
  readonly openProofForModel: (
    modelId: string,
    overrideReceipt?: WiresealReceipt,
    expectedReceiptId?: string,
  ) => void;
  readonly closeProof: () => void;
  /** Updates in-memory model receipts immediately across `/verify`, `/status`, and `/models` after a live BYOK proof. */
  readonly onReceiptMinted: (modelId: string, receipt: WiresealReceipt) => void;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  readonly calculatorOpen: boolean;
  readonly openCalculator: () => void;
  readonly closeCalculator: () => void;
  /** Strictly RAM-only plaintext key from the current session (NEVER stored in localStorage). */
  readonly lastMintedKey: string | null;
  readonly setLastMintedKey: SetMintedKey;
}

const WiresealThemeContext = React.createContext<WiresealThemeContextValue | null>(null);
const WiresealCoreContext = React.createContext<WiresealCoreContextValue | null>(null);
export const DirectorySliceContext = React.createContext<ResolvedDirectorySlice | null>(null);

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

function ClipboardNotice() {
  const { t } = useI18n();
  const [status, setStatus] = React.useState<keyof typeof COPY_FEEDBACK_MS | null>(null);
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function announce(event: Event) {
      const next = (event as CustomEvent<keyof typeof COPY_FEEDBACK_MS>).detail;
      clearTimeout(timer);
      setStatus(next);
      timer = setTimeout(() => setStatus(null), COPY_FEEDBACK_MS[next]);
    }
    window.addEventListener(CLIPBOARD_EVENT, announce);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(CLIPBOARD_EVENT, announce);
    };
  }, []);
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--mobile-nav-height)+12px)] z-[120] mx-auto w-fit text-center text-xs md:bottom-6"
    >
      {status && (
        <span className="inline-flex rounded-xl border border-border-strong bg-surface-solid px-3 py-2 text-foreground shadow-xl">
          {status === 'copied' ? t.common.copied : t.workspace.copyError}
        </span>
      )}
    </div>
  );
}

const emptyProviderSubscribe = () => () => {};

function subscribeRoutingPrefs(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  window.addEventListener(ROUTING_PREFS_CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener(ROUTING_PREFS_CHANGE_EVENT, listener);
  };
}

function getClientZdrOnlySnapshot(): boolean {
  return readRoutingPrefs({ search: '' }).zdrOnly;
}

function getClientThemePrefSnapshot(): ThemePreference {
  const rawPref = document.documentElement.dataset.themePref;
  return rawPref === 'dark' || rawPref === 'light' || rawPref === 'system' ? rawPref : 'system';
}

function getClientThemeSnapshot(): ThemeMode {
  const rawTheme = document.documentElement.dataset.theme;
  return rawTheme === 'dark' || rawTheme === 'light'
    ? rawTheme
    : resolveThemeMode(getClientThemePrefSnapshot());
}

function getClientCalcParamSnapshot(): boolean {
  const params = new URLSearchParams(window.location.search);
  const basePath = stripLocalePrefix(window.location.pathname);
  return (
    params.has('calc') &&
    (basePath === '/' || basePath === '/models' || basePath === '/keys')
  );
}

export function AppProviders({
  initialLocale = DEFAULT_LOCALE,
  initialMessages,
  apiBaseUrl: initialApiBaseUrl,
  githubRepoUrl = 'https://github.com/arshiaxbt/wireseal',
  turnstileSiteKey = null,
  modelCount = 0,
  providerCount = 0,
  defaultModelId = 'google/gemini-helium',
  children,
}: {
  readonly initialLocale?: Locale;
  readonly initialMessages?: Messages;
  readonly apiBaseUrl?: string;
  readonly githubRepoUrl?: string;
  readonly turnstileSiteKey?: string | null;
  readonly modelCount?: number;
  readonly providerCount?: number;
  readonly defaultModelId?: string;
  readonly children?: React.ReactNode;
}) {
  const apiBaseUrl = initialApiBaseUrl ?? getPublicApiBaseUrl();
  const [themePrefOverride, setThemePrefOverride] = React.useState<ThemePreference | null>(null);
  const [themeOverride, setThemeOverride] = React.useState<ThemeMode | null>(null);
  const hydratedThemePref = React.useSyncExternalStore(
    emptyProviderSubscribe,
    getClientThemePrefSnapshot,
    () => 'system' as ThemePreference,
  );
  const hydratedTheme = React.useSyncExternalStore(
    emptyProviderSubscribe,
    getClientThemeSnapshot,
    () => 'dark' as ThemeMode,
  );
  const themePreference = themePrefOverride ?? hydratedThemePref;
  const theme = themeOverride ?? hydratedTheme;

  const setTheme = setThemeOverride;

  const zdrOnly = React.useSyncExternalStore(
    subscribeRoutingPrefs,
    getClientZdrOnlySnapshot,
    () => false,
  );

  // Honor explicit `?zdr=1|true` URL opt-in ONCE on mount without clobbering subsequent OFF clicks.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const search = window.location?.search ?? '';
    if (!search) return;
    try {
      const zdrParam = new URLSearchParams(search).get('zdr')?.trim().toLowerCase();
      if (zdrParam === '1' || zdrParam === 'true') {
        writeRoutingPrefs({ zdrOnly: true });
      }
    } catch {
      // Ignore malformed search strings
    }
  }, []);

  const setZdrOnly = React.useCallback<React.Dispatch<React.SetStateAction<boolean>>>((action) => {
    if (typeof window === 'undefined') return;
    const prev = readRoutingPrefs({ search: '' }).zdrOnly;
    const next = typeof action === 'function' ? action(prev) : action;
    if (!next) {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has('zdr')) {
          url.searchParams.delete('zdr');
          window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        }
      } catch {
        // Ignore history restrictions in constrained environments
      }
    }
    writeRoutingPrefs({ zdrOnly: next });
  }, []);
  const [activeModelId, setActiveModelId] = React.useState<string>(defaultModelId);
  const [keyModalRequest, setKeyModalRequest] = React.useState<KeyModalRequest | null>(null);
  const [proofTargetRequest, setProofTargetRequest] = React.useState<ProofTargetRequest | null>(
    null,
  );
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [calculatorOverride, setCalculatorOverride] = React.useState<boolean | null>(null);
  const urlWantsCalculator = React.useSyncExternalStore(
    emptyProviderSubscribe,
    getClientCalcParamSnapshot,
    () => false,
  );
  const calculatorOpen = calculatorOverride ?? urlWantsCalculator;
  const [mint, setMint] = React.useState<{ key: string; owner: string | null } | null>(null);
  const setLastMintedKey = React.useCallback<SetMintedKey>((...args) => {
    setMint(args[0] === null ? null : { key: args[0], owner: args[1] });
  }, []);
  const lastMintedKey = mint?.key ?? null;

  // Keep the Better Auth tab listener alive after leaving Keys, only while a
  // plaintext key exists. Public pages without a key never load the auth client.
  React.useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const clear = () => setMint(current => current === mint ? null : current);
    void import('@/lib/auth-client').then(({ authClient }) => {
      if (cancelled) return;
      unsubscribe = authClient.$store.atoms.session!.subscribe(({ data, isPending }) => {
        if (!isPending && (data?.user?.id ?? null) !== mint.owner) clear();
      });
    }).catch(clear);
    return () => { cancelled = true; unsubscribe?.(); };
  }, [mint]);
  const [mintedReceiptsByModel, setMintedReceiptsByModel] = React.useState<
    Record<string, WiresealReceipt>
  >({});
  const [registeredDirectorySlice, setRegisteredDirectorySlice] =
    React.useState<ResolvedDirectorySlice | null>(null);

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
  }, [themePreference, setTheme]);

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
        setThemePrefOverride(nextPref);
        setThemeOverride(resolved);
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

  const openKeyModal = React.useCallback<OpenKeyModal>((modelId, options) => {
    setKeyModalRequest({ ...options, ...(modelId ? { modelId } : {}) });
  }, []);

  const closeKeyModal = React.useCallback(() => {
    setKeyModalRequest(null);
  }, []);

  const openProofForModel = React.useCallback(
    (modelId: string, overrideReceipt?: WiresealReceipt, expectedReceiptId?: string) => {
      setProofTargetRequest({
        modelId,
        ...(overrideReceipt ? { overrideReceipt } : {}),
        ...(expectedReceiptId ? { expectedReceiptId } : {}),
      });
    },
    [],
  );

  const closeProof = React.useCallback(() => {
    setProofTargetRequest(null);
  }, []);

  const openCalculator = React.useCallback(() => {
    setCalculatorOverride(true);
  }, []);

  const closeCalculator = React.useCallback(() => {
    setCalculatorOverride(false);
  }, []);

  const onReceiptMinted = React.useCallback((_modelId: string, receipt: WiresealReceipt) => {
    const served = receipt.modelServed;
    const issued = Date.parse(receipt.issuedAt);
    if (!served || !Number.isFinite(issued) || receipt.quotaSource === 'sandbox' ||
        receipt.upstreamProvider === 'wireseal-sandbox') return;
    setMintedReceiptsByModel(prev => {
      const current = prev[served];
      if (current && Date.parse(current.issuedAt) >= issued) return prev;
      return { ...prev, [served]: receipt };
    });
  }, []);

  const modalStateRef = React.useRef({
    paletteOpen,
    calculatorOpen,
    keyModalRequest,
    proofTargetRequest,
  });
  React.useEffect(() => {
    modalStateRef.current = {
      paletteOpen,
      calculatorOpen,
      keyModalRequest,
      proofTargetRequest,
    };
  });

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        const current = modalStateRef.current;
        if (current.paletteOpen) {
          setPaletteOpen(false);
        } else if (current.calculatorOpen) {
          setCalculatorOverride(false);
        } else if (current.keyModalRequest) {
          setKeyModalRequest(null);
        } else if (current.proofTargetRequest) {
          setProofTargetRequest(null);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const configValue = React.useMemo<WiresealConfigContextValue>(
    () => ({
      apiBaseUrl,
      githubRepoUrl,
      turnstileSiteKey,
      modelCount,
      providerCount,
    }),
    [apiBaseUrl, githubRepoUrl, turnstileSiteKey, modelCount, providerCount],
  );

  const themeValue = React.useMemo<WiresealThemeContextValue>(
    () => ({
      theme,
      themePreference,
      setThemePreference,
      cycleTheme,
      toggleTheme: cycleTheme,
    }),
    [theme, themePreference, setThemePreference, cycleTheme],
  );

  const routingValue = React.useMemo<WiresealRoutingContextValue>(
    () => ({
      zdrOnly,
      setZdrOnly,
      activeModelId,
      setActiveModelId,
    }),
    [zdrOnly, setZdrOnly, activeModelId],
  );

  const overlayActionsValue = React.useMemo<WiresealOverlayActionsContextValue>(
    () => ({
      openKeyModal,
      closeKeyModal,
      openProofForModel,
      closeProof,
      onReceiptMinted,
      setPaletteOpen,
      openCalculator,
      closeCalculator,
      setLastMintedKey,
      registerDirectorySlice: setRegisteredDirectorySlice,
    }),
    [
      openKeyModal,
      closeKeyModal,
      openProofForModel,
      closeProof,
      onReceiptMinted,
      openCalculator,
      closeCalculator,
      setLastMintedKey,
    ],
  );

  const overlayStateValue = React.useMemo<WiresealOverlayStateContextValue>(
    () => ({
      keyModalRequest,
      proofTargetRequest,
      mintedReceiptsByModel,
      paletteOpen,
      calculatorOpen,
      lastMintedKey,
      registeredDirectorySlice,
    }),
    [
      keyModalRequest,
      proofTargetRequest,
      mintedReceiptsByModel,
      paletteOpen,
      calculatorOpen,
      lastMintedKey,
      registeredDirectorySlice,
    ],
  );

  const coreValue = React.useMemo<WiresealCoreContextValue>(
    () => ({
      ...configValue,
      ...themeValue,
      ...routingValue,
      ...overlayActionsValue,
      ...overlayStateValue,
    }),
    [configValue, themeValue, routingValue, overlayActionsValue, overlayStateValue],
  );

  return (
    <I18nProvider initialLocale={initialLocale} initialMessages={initialMessages}>
      <WiresealCoreContext.Provider value={coreValue}>
        <WiresealThemeContext.Provider value={themeValue}>
          {children}
          <ClipboardNotice />
        </WiresealThemeContext.Provider>
      </WiresealCoreContext.Provider>
    </I18nProvider>
  );
}

export function useWiresealTheme(): WiresealThemeContextValue {
  const ctx = React.useContext(WiresealThemeContext);
  if (!ctx) {
    throw new Error('useWiresealTheme must be used inside AppProviders');
  }
  return ctx;
}

export function useWiresealCore(): WiresealCoreContextValue {
  const ctx = React.useContext(WiresealCoreContext);
  if (!ctx) {
    throw new Error('useWiresealCore must be used inside AppProviders');
  }
  return ctx;
}

export function useWireseal(): WiresealContextValue {
  const core = useWiresealCore();
  const scopedSlice = React.useContext(DirectorySliceContext);
  const activeSlice = scopedSlice ?? core.registeredDirectorySlice;

  return React.useMemo<WiresealContextValue>(
    () => ({
      directory: activeSlice?.directory ?? EMPTY_DIRECTORY,
      modelCount: core.modelCount,
      providerCount: core.providerCount,
      apiBaseUrl: core.apiBaseUrl,
      githubRepoUrl: core.githubRepoUrl,
      turnstileSiteKey: core.turnstileSiteKey,
      theme: core.theme,
      themePreference: core.themePreference,
      setThemePreference: core.setThemePreference,
      cycleTheme: core.cycleTheme,
      toggleTheme: core.toggleTheme,
      zdrOnly: core.zdrOnly,
      setZdrOnly: core.setZdrOnly,
      activeModelId: core.activeModelId,
      setActiveModelId: core.setActiveModelId,
      keyModalModel: activeSlice?.keyModalModel ?? null,
      keyModalOpen: core.keyModalRequest !== null,
      openKeyModal: core.openKeyModal,
      closeKeyModal: core.closeKeyModal,
      proofTarget: activeSlice?.proofTarget ?? null,
      proofTargetOpen: core.proofTargetRequest !== null,
      openProofForModel: core.openProofForModel,
      closeProof: core.closeProof,
      onReceiptMinted: core.onReceiptMinted,
      paletteOpen: core.paletteOpen,
      setPaletteOpen: core.setPaletteOpen,
      calculatorOpen: core.calculatorOpen,
      openCalculator: core.openCalculator,
      closeCalculator: core.closeCalculator,
      lastMintedKey: core.lastMintedKey,
      setLastMintedKey: core.setLastMintedKey,
    }),
    [core, activeSlice],
  );
}
