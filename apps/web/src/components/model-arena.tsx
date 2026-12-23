'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Loader2,
  Play,
  RefreshCw,
  Shield,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Trophy,
} from 'lucide-react';
import {
  COMBO_MODEL_PREFIX,
  detectProviderFromKeyPrefix,
  type UserRoutingPreset,
} from '@wireseal/shared/models';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { BrandIcon } from './brand-icon';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { EASE_DRAWER, EASE_OUT, getWaveDelay, SPRING_CONTROL } from '@/lib/motion';
import { cn, formatProviderShort } from '@/lib/utils';

const SESSION_KEY_STORAGE = 'wireseal_arena_api_key';

type ArenaMode = 'cloud' | 'local';
type LocalEngine = 'chrome-ai' | 'local-server';
type LocalServerPreset = 'ollama' | 'lmstudio';
type ChromeAiStatus = 'checking' | 'available' | 'downloadable' | 'downloading' | 'unavailable';

const LOCAL_SERVER_PRESETS: Readonly<
  Record<
    LocalServerPreset,
    {
      readonly id: LocalServerPreset;
      readonly label: string;
      readonly baseUrl: string;
      readonly defaultPort: string;
      readonly corsCommand: string;
      readonly corsIsCommand: boolean;
    }
  >
> = {
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultPort: '11434',
    corsCommand: 'OLLAMA_ORIGINS="https://wireseal.dev" ollama serve',
    corsIsCommand: true,
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultPort: '1234',
    corsCommand: 'Enable CORS in LM Studio → Developer → Server Settings',
    corsIsCommand: false,
  },
};

const CHROME_AI_FLAG_URL = 'chrome://flags/#prompt-api-for-gemini-nano';

const DEFAULT_CLOUD_PANE_MODELS = [
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemini-helium',
] as const;

interface ChromeLanguageModelDownloadEvent extends Event {
  readonly loaded?: number;
  readonly total?: number;
}

interface ChromeLanguageModelSession {
  promptStreaming: (
    input: string,
    options?: { readonly signal?: AbortSignal },
  ) => ReadableStream<string> | AsyncIterable<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelNamespace {
  availability?: (options?: Record<string, unknown>) => Promise<string>;
  capabilities?: () => Promise<{ readonly available?: string }>;
  create: (options?: {
    readonly signal?: AbortSignal;
    readonly monitor?: (monitor: EventTarget) => void;
  }) => Promise<ChromeLanguageModelSession>;
}

interface WindowWithBuiltInAi extends Window {
  readonly LanguageModel?: ChromeLanguageModelNamespace;
  readonly ai?: {
    readonly languageModel?: ChromeLanguageModelNamespace;
  };
}

interface LocalUrlValidationResult {
  readonly ok: boolean;
  readonly normalizedUrl?: string;
  readonly hostLabel?: string;
  readonly port?: string;
  readonly error?: string;
}

const STRICT_LOCALHOST_URL_REGEX =
  /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})(\/[a-zA-Z0-9._/-]*)?$/i;

/**
 * Strictly validates that a browser-direct local server URL targets ONLY
 * `http://127.0.0.1:<port>` or `http://localhost:<port>` so Local Mode can
 * never be pointed at arbitrary remote or LAN hosts.
 */
function validateLocalBaseUrl(raw: string): LocalUrlValidationResult {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return {
      ok: false,
      error: 'Enter a localhost URL (http://127.0.0.1:<port>/v1 or http://localhost:<port>/v1).',
    };
  }
  if (trimmed.includes('..')) {
    return {
      ok: false,
      error: 'Path traversal segments are not allowed in local server URLs.',
    };
  }

  const regexMatch = STRICT_LOCALHOST_URL_REGEX.exec(trimmed);
  if (!regexMatch) {
    return {
      ok: false,
      error: 'Only http://127.0.0.1:<port> or http://localhost:<port> URLs are allowed in Local Mode.',
    };
  }

  const rawHost = regexMatch[1]!.toLowerCase();
  const rawPort = regexMatch[2]!;
  const portNum = Number(rawPort);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return {
      ok: false,
      error: 'Port must be between 1 and 65535.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Invalid URL. Use http://127.0.0.1:<port>/v1 or http://localhost:<port>/v1.',
    };
  }

  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname.toLowerCase() !== rawHost ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    return {
      ok: false,
      error: 'Only http://127.0.0.1:<port> or http://localhost:<port> URLs are allowed in Local Mode.',
    };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    normalizedUrl: `http://${rawHost}:${portNum}${normalizedPath}`,
    hostLabel: `${rawHost}:${portNum}`,
    port: String(portNum),
  };
}

function getChromeAiNamespace(): {
  readonly api: ChromeLanguageModelNamespace;
  readonly isLegacy: boolean;
} | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithBuiltInAi;
  if (
    'LanguageModel' in window &&
    win.LanguageModel &&
    typeof win.LanguageModel.create === 'function'
  ) {
    return { api: win.LanguageModel, isLegacy: false };
  }
  if (win.ai?.languageModel && typeof win.ai.languageModel.create === 'function') {
    return { api: win.ai.languageModel, isLegacy: true };
  }
  return null;
}

async function queryChromeAiAvailability(): Promise<ChromeAiStatus> {
  const ns = getChromeAiNamespace();
  if (!ns) return 'unavailable';
  try {
    if (typeof ns.api.availability === 'function') {
      const state = String(await ns.api.availability()).toLowerCase();
      if (state === 'available' || state === 'readily') return 'available';
      if (state === 'downloadable' || state === 'after-download') return 'downloadable';
      if (state === 'downloading') return 'downloading';
      return 'unavailable';
    }
    if (typeof ns.api.capabilities === 'function') {
      const caps = await ns.api.capabilities();
      const state = String(caps?.available ?? '').toLowerCase();
      if (state === 'readily' || state === 'available') return 'available';
      if (state === 'after-download' || state === 'downloadable') return 'downloadable';
      return 'unavailable';
    }
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

function toStringAsyncIterable(
  stream: ReadableStream<string> | AsyncIterable<string>,
  signal: AbortSignal,
): AsyncIterable<string> {
  if (typeof (stream as ReadableStream<string>).getReader === 'function') {
    const reader = (stream as ReadableStream<string>).getReader();
    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    return {
      async *[Symbol.asyncIterator]() {
        try {
          for (;;) {
            if (signal.aborted) break;
            const { done, value } = await reader.read();
            if (done) break;
            if (typeof value === 'string') yield value;
          }
        } finally {
          signal.removeEventListener('abort', onAbort);
          try {
            reader.releaseLock();
          } catch {
            // Reader already released
          }
        }
      },
    };
  }
  return stream as AsyncIterable<string>;
}

interface PaneTelemetry {
  readonly ttftMs: number | null;
  readonly queuedMs: number | null;
  readonly tokPerSec: number | null;
  readonly tokens: number;
  readonly routeTier: string | null;
  readonly provider: string | null;
  readonly modelServed: string | null;
  readonly receiptId: string | null;
  readonly receipt: WiresealReceipt | null;
  readonly receiptVerified: boolean;
  readonly receiptVerifyMs: number | null;
}

interface StreamReceiptTrailer {
  readonly id?: string;
  readonly receiptId?: string;
  readonly kid?: string;
  readonly sig?: string;
  readonly sha256?: string;
  readonly toolCallSafety?: string;
}

function looksLikeUpstreamProviderKey(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('wsl_live_')) return false;
  return detectProviderFromKeyPrefix(trimmed) !== null || trimmed.startsWith('sk_');
}

function isFullWiresealReceipt(candidate: unknown): candidate is WiresealReceipt {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.receiptId === 'string' &&
    obj.receiptId.length > 0 &&
    typeof obj.modelServed === 'string' &&
    obj.modelServed.length > 0 &&
    typeof obj.signature === 'string' &&
    obj.signature.length > 0
  );
}

interface ArenaPaneState {
  readonly slotIndex: number;
  readonly modelId: string;
  readonly status: 'idle' | 'streaming' | 'done' | 'error';
  readonly output: string;
  readonly error: string | null;
  readonly telemetry: PaneTelemetry;
}

interface LocalPaneState {
  readonly status: 'idle' | 'streaming' | 'done' | 'error';
  readonly output: string;
  readonly error: string | null;
  readonly corsHint: boolean;
  readonly ttftMs: number | null;
  readonly tokPerSec: number | null;
  readonly tokens: number;
  readonly engineLabel: string | null;
  readonly modelLabel: string | null;
}

function emptyTelemetry(): PaneTelemetry {
  return {
    ttftMs: null,
    queuedMs: null,
    tokPerSec: null,
    tokens: 0,
    routeTier: null,
    provider: null,
    modelServed: null,
    receiptId: null,
    receipt: null,
    receiptVerified: false,
    receiptVerifyMs: null,
  };
}

function emptyLocalPane(): LocalPaneState {
  return {
    status: 'idle',
    output: '',
    error: null,
    corsHint: false,
    ttftMs: null,
    tokPerSec: null,
    tokens: 0,
    engineLabel: null,
    modelLabel: null,
  };
}

function createInitialPanes(): ArenaPaneState[] {
  return DEFAULT_CLOUD_PANE_MODELS.map((modelId, slotIndex) => ({
    slotIndex,
    modelId,
    status: 'idle',
    output: '',
    error: null,
    telemetry: emptyTelemetry(),
  }));
}

const SAMPLE_PROMPTS = [
  'Write a zero-dependency TypeScript LRU cache with O(1) get/set and unit test edge cases.',
  'Compare Ed25519 vs ECDSA P-256 for cryptographic API receipts in 5 crisp bullet points.',
  'Refactor a nested callback retry loop into clean async/await with AbortSignal and exponential backoff.',
] as const;

export function ModelArena() {
  const { directory, apiBaseUrl, lastMintedKey, openKeyModal, openProofForModel } = useWireseal();
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const apiBase = apiBaseUrl;

  // Shared mode + prompt state
  const [arenaMode, setArenaMode] = React.useState<ArenaMode>('cloud');
  const [prompt, setPrompt] = React.useState('');

  // Cloud Free ($0 Gateway) state
  const [apiKey, setApiKey] = React.useState<string>(lastMintedKey ?? '');
  const [rememberInSession, setRememberInSession] = React.useState(false);
  const [paneCount, setPaneCount] = React.useState<2 | 3>(2);
  const [blindMode, setBlindMode] = React.useState(false);
  const [blindRevealed, setBlindRevealed] = React.useState(false);
  const [winnerSlot, setWinnerSlot] = React.useState<number | null>(null);
  const [displayOrder, setDisplayOrder] = React.useState<number[]>([0, 1, 2]);
  const [modZdr, setModZdr] = React.useState(false);
  const [modFast, setModFast] = React.useState(false);
  const [modFallback, setModFallback] = React.useState(false);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const [panes, setPanes] = React.useState<ArenaPaneState[]>(createInitialPanes);
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);

  // Local ($0 · Zero Key) state
  const [localEngine, setLocalEngine] = React.useState<LocalEngine>('chrome-ai');
  const [chromeAiStatus, setChromeAiStatus] = React.useState<ChromeAiStatus>('checking');
  const [chromeDownloadPct, setChromeDownloadPct] = React.useState<number | null>(null);
  const [localPreset, setLocalPreset] = React.useState<LocalServerPreset>('ollama');
  const [localBaseUrl, setLocalBaseUrl] = React.useState<string>(LOCAL_SERVER_PRESETS.ollama.baseUrl);
  const [detectedLocalModels, setDetectedLocalModels] = React.useState<string[]>([]);
  const [localModelId, setLocalModelId] = React.useState<string>('llama3.2');
  const [useManualLocalModel, setUseManualLocalModel] = React.useState(false);
  const [detectingModels, setDetectingModels] = React.useState(false);
  const [detectModelsError, setDetectModelsError] = React.useState<string | null>(null);
  const [detectCorsHint, setDetectCorsHint] = React.useState(false);
  const [localPanes, setLocalPanes] = React.useState<Record<LocalEngine, LocalPaneState>>(() => ({
    'chrome-ai': emptyLocalPane(),
    'local-server': emptyLocalPane(),
  }));
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const localPane = localPanes[localEngine];
  const updateLocalPane = React.useCallback(
    (
      engine: LocalEngine,
      updater: LocalPaneState | ((prev: LocalPaneState) => LocalPaneState),
    ) => {
      setLocalPanes((prev) => ({
        ...prev,
        [engine]: typeof updater === 'function' ? updater(prev[engine]) : updater,
      }));
    },
    [],
  );

  const abortControllersRef = React.useRef<AbortController[]>([]);
  const localAbortControllerRef = React.useRef<AbortController | null>(null);
  const detectAbortControllerRef = React.useRef<AbortController | null>(null);
  const localChromeSessionRef = React.useRef<ChromeLanguageModelSession | null>(null);
  const copyTimerRef = React.useRef<number | null>(null);
  const syncedMintedKeyRef = React.useRef<string | null>(lastMintedKey ?? null);

  // Restore opt-in sessionStorage key once on mount
  React.useEffect(() => {
    if (lastMintedKey) return;
    try {
      const saved = sessionStorage.getItem(SESSION_KEY_STORAGE);
      if (saved) {
        setApiKey((prev) => prev || saved);
        setRememberInSession(true);
      }
    } catch {
      // Ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Only prefill when a brand-new RAM-only key is minted (never snap back after user clears input)
  React.useEffect(() => {
    if (lastMintedKey && lastMintedKey !== syncedMintedKeyRef.current) {
      syncedMintedKeyRef.current = lastMintedKey;
      setApiKey(lastMintedKey);
    } else if (!lastMintedKey) {
      syncedMintedKeyRef.current = null;
    }
  }, [lastMintedKey]);

  // Quietly load authenticated user's custom combos for the model selector (gated behind 200 session check so unauth visitors emit 0 console 401s)
  React.useEffect(() => {
    let cancelled = false;
    void fetch('/api/auth/get-session', { credentials: 'same-origin' })
      .then(async (sessionRes) => {
        if (cancelled || !sessionRes.ok) return;
        const sessionData = (await sessionRes.json().catch(() => null)) as {
          user?: { id?: string } | null;
        } | null;
        if (cancelled || !sessionData?.user?.id) return;
        const res = await fetch('/api/combos', { credentials: 'same-origin' });
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { combos?: UserRoutingPreset[] };
        if (Array.isArray(data.combos)) {
          setUserCombos(data.combos);
        }
      })
      .catch(() => {
        // Optional enrichment for signed-in users
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshChromeAiStatus = React.useCallback(async () => {
    setChromeAiStatus('checking');
    const next = await queryChromeAiAvailability();
    setChromeAiStatus(next);
  }, []);

  // Feature-detect Chrome Built-in AI on mount (client-only for zero SSR hydration mismatch)
  React.useEffect(() => {
    let cancelled = false;
    void queryChromeAiAvailability().then((status) => {
      if (!cancelled) {
        setChromeAiStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Abort active streams & destroy local Chrome AI session cleanly on unmount
  React.useEffect(() => {
    return () => {
      for (const ctrl of abortControllersRef.current) {
        ctrl.abort();
      }
      localAbortControllerRef.current?.abort();
      detectAbortControllerRef.current?.abort();
      try {
        localChromeSessionRef.current?.destroy?.();
      } catch {
        // Ignore teardown errors
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyText = React.useCallback((id: string, value: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedId(id);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedId((curr) => (curr === id ? null : curr));
        }, 1800);
      })
      .catch(() => {
        // Ignore clipboard permission errors
      });
  }, []);

  const handleKeyChange = (val: string) => {
    setApiKey(val);
    if (rememberInSession) {
      try {
        if (val.trim()) sessionStorage.setItem(SESSION_KEY_STORAGE, val.trim());
        else sessionStorage.removeItem(SESSION_KEY_STORAGE);
      } catch {
        // Ignore storage errors
      }
    }
  };

  const handleToggleRemember = (checked: boolean) => {
    setRememberInSession(checked);
    try {
      if (checked && apiKey.trim()) {
        sessionStorage.setItem(SESSION_KEY_STORAGE, apiKey.trim());
      } else {
        sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleClearKey = () => {
    setApiKey('');
    setRememberInSession(false);
    try {
      sessionStorage.removeItem(SESSION_KEY_STORAGE);
    } catch {
      // Ignore storage errors
    }
  };

  const isCloudRunning = panes.slice(0, paneCount).some((p) => p.status === 'streaming');
  const isLocalRunning =
    localPanes['chrome-ai'].status === 'streaming' ||
    localPanes['local-server'].status === 'streaming';
  const isRunning = arenaMode === 'cloud' ? isCloudRunning : isLocalRunning;
  const isUpstreamKeyPasted = looksLikeUpstreamProviderKey(apiKey);

  const localUrlValidation = React.useMemo(
    () => validateLocalBaseUrl(localBaseUrl),
    [localBaseUrl],
  );

  const activeCorsHelper = React.useMemo(() => {
    const inferredLmStudio =
      localPreset === 'lmstudio' || localUrlValidation.port === LOCAL_SERVER_PRESETS.lmstudio.defaultPort;
    return inferredLmStudio ? LOCAL_SERVER_PRESETS.lmstudio : LOCAL_SERVER_PRESETS.ollama;
  }, [localPreset, localUrlValidation.port]);

  const applyModifiers = React.useCallback(
    (baseModel: string): string => {
      let out = baseModel;
      if (modZdr && !out.includes(':zdr')) out += ':zdr';
      if (modFast && !out.includes(':fast')) out += ':fast';
      if (modFallback && !out.includes(':fallback')) out += ':fallback';
      return out;
    },
    [modZdr, modFast, modFallback],
  );

  const handleStopCloud = React.useCallback(() => {
    for (const ctrl of abortControllersRef.current) {
      ctrl.abort();
    }
    abortControllersRef.current = [];
    setPanes((prev) =>
      prev.map((p) => (p.status === 'streaming' ? { ...p, status: 'done' } : p)),
    );
  }, []);

  const handleStopLocal = React.useCallback(() => {
    localAbortControllerRef.current?.abort();
    localAbortControllerRef.current = null;
    try {
      localChromeSessionRef.current?.destroy?.();
    } catch {
      // Ignore teardown errors
    }
    localChromeSessionRef.current = null;
    setChromeDownloadPct(null);
    setLocalPanes((prev) => ({
      'chrome-ai':
        prev['chrome-ai'].status === 'streaming'
          ? { ...prev['chrome-ai'], status: 'done' }
          : prev['chrome-ai'],
      'local-server':
        prev['local-server'].status === 'streaming'
          ? { ...prev['local-server'], status: 'done' }
          : prev['local-server'],
    }));
  }, []);

  const handleStop = () => {
    if (arenaMode === 'cloud') {
      handleStopCloud();
    } else {
      handleStopLocal();
    }
  };

  const handleSwitchArenaMode = (nextMode: ArenaMode) => {
    if (nextMode === arenaMode) return;
    if (isCloudRunning) handleStopCloud();
    if (isLocalRunning) handleStopLocal();
    setArenaMode(nextMode);
  };

  const handleSelectLocalPreset = (presetId: LocalServerPreset) => {
    const preset = LOCAL_SERVER_PRESETS[presetId];
    setLocalPreset(presetId);
    setLocalBaseUrl(preset.baseUrl);
    setDetectModelsError(null);
    setDetectCorsHint(false);
    setDetectedLocalModels([]);
    setUseManualLocalModel(false);
  };

  const handleDetectLocalModels = async () => {
    const check = validateLocalBaseUrl(localBaseUrl);
    if (!check.ok || !check.normalizedUrl) {
      setDetectModelsError(check.error ?? 'Invalid local base URL.');
      setDetectCorsHint(false);
      return;
    }

    detectAbortControllerRef.current?.abort();
    const ctrl = new AbortController();
    detectAbortControllerRef.current = ctrl;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 6000);

    setDetectingModels(true);
    setDetectModelsError(null);
    setDetectCorsHint(false);

    try {
      const res = await fetch(`${check.normalizedUrl}/models`, {
        method: 'GET',
        mode: 'cors',
        signal: ctrl.signal,
      });

      if (detectAbortControllerRef.current !== ctrl) return;

      if (!res.ok) {
        if (res.status === 403) {
          setDetectCorsHint(true);
          setDetectModelsError('Local server blocked this browser origin (HTTP 403).');
        } else {
          setDetectModelsError(`Local server returned HTTP ${res.status} from /models.`);
        }
        return;
      }

      const payload = (await res.json().catch(() => null)) as {
        readonly data?: ReadonlyArray<{ readonly id?: string }>;
        readonly models?: ReadonlyArray<{ readonly id?: string; readonly name?: string }>;
      } | null;

      if (detectAbortControllerRef.current !== ctrl) return;

      const rawIds: string[] = [];
      if (Array.isArray(payload?.data)) {
        for (const item of payload.data) {
          if (typeof item?.id === 'string' && item.id.trim()) {
            rawIds.push(item.id.trim());
          }
        }
      } else if (Array.isArray(payload?.models)) {
        for (const item of payload.models) {
          const candidate =
            (typeof item?.id === 'string' && item.id.trim()) ||
            (typeof item?.name === 'string' && item.name.trim()) ||
            '';
          if (candidate) rawIds.push(candidate);
        }
      }

      const uniqueSorted = Array.from(new Set(rawIds)).sort((a, b) => a.localeCompare(b));
      setDetectedLocalModels(uniqueSorted);

      if (uniqueSorted.length === 0) {
        setDetectModelsError(
          'Connected, but no loaded models were returned. Pull or load a model, or enter a model ID manually.',
        );
      } else {
        setUseManualLocalModel(false);
        setLocalModelId((curr) => (uniqueSorted.includes(curr) ? curr : uniqueSorted[0]!));
      }
    } catch (err) {
      if (detectAbortControllerRef.current !== ctrl) return;
      if (ctrl.signal.aborted && !timedOut) return;
      if (timedOut) {
        setDetectModelsError(
          `Timed out reaching ${check.hostLabel}. Ensure ${activeCorsHelper.label} is running with CORS enabled.`,
        );
        setDetectCorsHint(true);
      } else {
        setDetectModelsError(
          err instanceof Error && err.message && err.message !== 'Failed to fetch'
            ? err.message
            : `Cannot reach ${check.hostLabel} from browser (server stopped or CORS blocked).`,
        );
        setDetectCorsHint(true);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (detectAbortControllerRef.current === ctrl) {
        detectAbortControllerRef.current = null;
        setDetectingModels(false);
      }
    }
  };

  async function streamSinglePane(
    slotIndex: number,
    effectiveModel: string,
    userPrompt: string,
    bearerKey: string,
    signal: AbortSignal,
  ) {
    const startedAt = performance.now();
    let firstTokenAt: number | null = null;
    let accumulated = '';
    let reasoningChars = 0;
    let approxTokens = 0;
    let completionTokensFromUsage: number | null = null;
    let trailerReceiptId: string | null = null;
    let streamErrorMessage: string | null = null;

    try {
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerKey}`,
        [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
      };
      if (modZdr) {
        reqHeaders[WIRESEAL_HEADERS.ZDR_ONLY] = 'true';
      }

      // Strictly browser-direct to Gateway /v1/chat/completions (0% operator spend!)
      const res = await fetch(`${apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          model: effectiveModel,
          messages: [{ role: 'user', content: userPrompt }],
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal,
      });

      const headerProvider = res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER);
      const headerRouteTier = res.headers.get(WIRESEAL_HEADERS.ROUTE_TIER);
      const headerModelServed = res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED);
      const headerReceiptId = res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);
      const rawQueuedHeader = res.headers.get(WIRESEAL_HEADERS.QUEUED_MS);
      const parsedQueuedMs =
        rawQueuedHeader !== null &&
        rawQueuedHeader.trim() !== '' &&
        Number.isFinite(Number(rawQueuedHeader))
          ? Math.max(0, Math.round(Number(rawQueuedHeader)))
          : null;

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string } | string;
        };
        const msg =
          typeof errBody.error === 'string'
            ? errBody.error
            : errBody.error?.message ?? `Gateway returned HTTP ${res.status}.`;
        setPanes((prev) =>
          prev.map((p) =>
            p.slotIndex === slotIndex
              ? {
                  ...p,
                  status: 'error',
                  error: msg,
                  telemetry: {
                    ...p.telemetry,
                    queuedMs: parsedQueuedMs,
                    provider: headerProvider,
                    routeTier: headerRouteTier,
                    modelServed: headerModelServed,
                    receiptId: headerReceiptId,
                  },
                }
              : p,
          ),
        );
        return;
      }

      setPanes((prev) =>
        prev.map((p) =>
          p.slotIndex === slotIndex
            ? {
                ...p,
                telemetry: {
                  ...p.telemetry,
                  queuedMs: parsedQueuedMs,
                  provider: headerProvider,
                  routeTier: headerRouteTier,
                  modelServed: headerModelServed,
                  receiptId: headerReceiptId,
                },
              }
            : p,
        ),
      );

      if (!res.body) {
        throw new Error('Streaming response body unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const computeTtftMs = (): number | null => {
        if (firstTokenAt === null) return null;
        return Math.max(0, Math.round(firstTokenAt - startedAt) - (parsedQueuedMs ?? 0));
      };

      const flushUpdate = () => {
        const now = performance.now();
        const ttftMs = computeTtftMs();
        const streamSec =
          firstTokenAt !== null ? Math.max(0.05, (now - firstTokenAt) / 1000) : 0;
        const tokenCount = completionTokensFromUsage ?? approxTokens;
        const tokPerSec =
          streamSec > 0 && tokenCount > 0 ? Math.round(tokenCount / streamSec) : null;

        setPanes((prev) =>
          prev.map((p) =>
            p.slotIndex === slotIndex
              ? {
                  ...p,
                  output: accumulated,
                  telemetry: {
                    ...p.telemetry,
                    ttftMs,
                    queuedMs: parsedQueuedMs,
                    tokPerSec,
                    tokens: tokenCount,
                  },
                }
              : p,
          ),
        );
      };

      const processSseLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;

        // Parse SSE `: wireseal-receipt <json>` summary trailer (NEVER cast summary directly to WiresealReceipt!)
        if (trimmed.startsWith(': wireseal-receipt')) {
          const rawPayload = trimmed.slice(': wireseal-receipt'.length).trim();
          if (rawPayload.startsWith('{')) {
            try {
              const parsedTrailer = JSON.parse(rawPayload) as StreamReceiptTrailer;
              const extractedId =
                (typeof parsedTrailer.id === 'string' && parsedTrailer.id.trim()) ||
                (typeof parsedTrailer.receiptId === 'string' && parsedTrailer.receiptId.trim()) ||
                null;
              if (extractedId) {
                trailerReceiptId = extractedId;
              }
            } catch {
              // Ignore malformed receipt trailer
            }
          }
          return;
        }

        if (!trimmed.startsWith('data:')) return;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') return;

        try {
          const chunk = JSON.parse(dataStr) as {
            choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
            usage?: { completion_tokens?: number };
            error?: { message?: string } | string;
          };

          // Detect mid-stream SSE error frames explicitly
          if (chunk.error) {
            const errMsg =
              typeof chunk.error === 'string'
                ? chunk.error
                : chunk.error.message || 'Upstream provider returned a mid-stream error.';
            streamErrorMessage = errMsg;
            return;
          }

          const deltaContent = chunk.choices?.[0]?.delta?.content ?? '';
          const deltaReasoning = chunk.choices?.[0]?.delta?.reasoning_content ?? '';
          if ((deltaContent || deltaReasoning) && firstTokenAt === null) {
            firstTokenAt = performance.now();
          }
          if (deltaContent) {
            accumulated += deltaContent;
            approxTokens = Math.max(1, Math.round((accumulated.length + reasoningChars) / 4));
          } else if (deltaReasoning) {
            reasoningChars += deltaReasoning.length;
            approxTokens = Math.max(1, Math.round((accumulated.length + reasoningChars) / 4));
          }

          if (
            typeof chunk.usage?.completion_tokens === 'number' &&
            chunk.usage.completion_tokens > 0
          ) {
            completionTokensFromUsage = chunk.usage.completion_tokens;
          }
        } catch {
          // Skip non-JSON SSE keepalive chunks
        }
      };

      let lastFlush = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const trailingLine of buffer.split(/\r?\n/)) {
              processSseLine(trailingLine);
            }
          }
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          processSseLine(line);
        }

        const now = performance.now();
        if (now - lastFlush > 60) {
          lastFlush = now;
          flushUpdate();
        }
      }

      // Capture true stream end timestamp BEFORE receipt & JWKS HTTP round-trips so Speed (t/s) is accurate
      const streamEndedAt = performance.now();

      // If mid-stream SSE error occurred, surface the exact error message instead of "(empty completion)"
      if (streamErrorMessage) {
        if (signal.aborted) return;
        setPanes((prev) =>
          prev.map((p) =>
            p.slotIndex === slotIndex
              ? {
                  ...p,
                  status: 'error',
                  error: streamErrorMessage,
                  output: accumulated,
                  telemetry: {
                    ...p.telemetry,
                    ttftMs: computeTtftMs(),
                    queuedMs: parsedQueuedMs,
                    provider: headerProvider,
                    modelServed: headerModelServed,
                    routeTier: headerRouteTier,
                    receiptId: trailerReceiptId ?? headerReceiptId,
                  },
                }
              : p,
          ),
        );
        return;
      }

      // Final flush + fetch full signed WiresealReceipt from Gateway (fallback to /api/receipts) for WebCrypto Ed25519 verification
      if (signal.aborted) return;
      flushUpdate();

      const effectiveReceiptId = trailerReceiptId ?? headerReceiptId;
      let fullReceipt: WiresealReceipt | null = null;
      if (effectiveReceiptId && !signal.aborted) {
        try {
          const encodedId = encodeURIComponent(effectiveReceiptId);
          const gwRes = await fetch(`${apiBase}/v1/receipts/${encodedId}`, { signal }).catch(
            () => null,
          );
          if (gwRes?.ok && !signal.aborted) {
            const candidate = (await gwRes.json().catch(() => null)) as unknown;
            if (isFullWiresealReceipt(candidate)) {
              fullReceipt = candidate;
            }
          }
          if (!fullReceipt && !signal.aborted) {
            const localRes = await fetch(`/api/receipts/${encodedId}`, { signal }).catch(
              () => null,
            );
            if (localRes?.ok && !signal.aborted) {
              const candidate = (await localRes.json().catch(() => null)) as unknown;
              if (isFullWiresealReceipt(candidate)) {
                fullReceipt = candidate;
              }
            }
          }
        } catch {
          // Optional receipt lookup failure
        }
      }

      if (signal.aborted) return;

      let verifiedOk = false;
      let verifyMs: number | null = null;
      if (fullReceipt) {
        const check = await verifyReceiptInBrowser(fullReceipt, directory.jwks);
        if (signal.aborted) return;
        if (check.ok) {
          verifiedOk = true;
          verifyMs = check.durationMs;
        }
      }

      if (signal.aborted) return;

      const finalTtft = computeTtftMs();
      const finalTokens =
        fullReceipt?.completionTokens ?? completionTokensFromUsage ?? approxTokens;
      const finalStreamSec =
        firstTokenAt !== null ? Math.max(0.05, (streamEndedAt - firstTokenAt) / 1000) : 0;
      const finalTps =
        finalStreamSec > 0 && finalTokens > 0 ? Math.round(finalTokens / finalStreamSec) : null;

      setPanes((prev) =>
        prev.map((p) =>
          p.slotIndex === slotIndex
            ? {
                ...p,
                status: 'done',
                output: accumulated || '(empty completion)',
                telemetry: {
                  ...p.telemetry,
                  ttftMs: finalTtft,
                  queuedMs: parsedQueuedMs,
                  tokPerSec: finalTps,
                  tokens: finalTokens,
                  provider: fullReceipt?.upstreamProvider ?? headerProvider,
                  modelServed: fullReceipt?.modelServed ?? headerModelServed,
                  routeTier: fullReceipt?.routeTier ?? headerRouteTier,
                  receiptId: fullReceipt?.receiptId ?? effectiveReceiptId,
                  receipt: fullReceipt,
                  receiptVerified: verifiedOk,
                  receiptVerifyMs: verifyMs,
                },
              }
            : p,
        ),
      );
    } catch (err) {
      if (signal.aborted) {
        setPanes((prev) =>
          prev.map((p) => (p.slotIndex === slotIndex ? { ...p, status: 'done' } : p)),
        );
        return;
      }
      setPanes((prev) =>
        prev.map((p) =>
          p.slotIndex === slotIndex
            ? {
                ...p,
                status: 'error',
                error:
                  err instanceof Error
                    ? err.message
                    : `Unable to reach ${apiBase}/v1/chat/completions from browser.`,
              }
            : p,
        ),
      );
    }
  }

  async function streamChromeBuiltInAi(userPrompt: string, signal: AbortSignal) {
    const ns = getChromeAiNamespace();
    if (!ns) {
      setChromeAiStatus('unavailable');
      updateLocalPane('chrome-ai', {
        ...emptyLocalPane(),
        status: 'error',
        error: 'Chrome Built-in AI (LanguageModel) is unavailable in this browser.',
        engineLabel: 'Chrome Built-in AI',
        modelLabel: 'Gemini Nano',
      });
      return;
    }

    const startedAt = performance.now();
    let firstTokenAt: number | null = null;
    let accumulated = '';
    let approxTokens = 0;
    let session: ChromeLanguageModelSession | null = null;

    updateLocalPane('chrome-ai', {
      status: 'streaming',
      output: '',
      error: null,
      corsHint: false,
      ttftMs: null,
      tokPerSec: null,
      tokens: 0,
      engineLabel: 'Chrome Built-in AI',
      modelLabel: 'Gemini Nano',
    });

    try {
      const availability = await queryChromeAiAvailability();
      if (signal.aborted) return;
      setChromeAiStatus(availability);

      if (availability === 'unavailable') {
        updateLocalPane('chrome-ai', (prev) => ({
          ...prev,
          status: 'error',
          error: 'Gemini Nano is unavailable on this browser profile.',
        }));
        return;
      }

      session = await ns.api.create({
        signal,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (event) => {
            const dlEvent = event as ChromeLanguageModelDownloadEvent;
            if (typeof dlEvent.loaded === 'number') {
              const ratio =
                typeof dlEvent.total === 'number' && dlEvent.total > 0
                  ? dlEvent.loaded / dlEvent.total
                  : dlEvent.loaded <= 1
                    ? dlEvent.loaded
                    : 1;
              const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
              setChromeAiStatus('downloading');
              setChromeDownloadPct(pct);
            }
          });
        },
      });

      if (signal.aborted) {
        session.destroy?.();
        return;
      }

      localChromeSessionRef.current = session;
      setChromeDownloadPct(null);
      setChromeAiStatus('available');

      const rawStream = session.promptStreaming(userPrompt, { signal });
      const iterable = toStringAsyncIterable(rawStream, signal);

      let lastFlush = 0;
      const flushLocal = () => {
        const now = performance.now();
        const ttftMs =
          firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : null;
        const streamSec =
          firstTokenAt !== null ? Math.max(0.05, (now - firstTokenAt) / 1000) : 0;
        const tokPerSec =
          streamSec > 0 && approxTokens > 0 ? Math.round(approxTokens / streamSec) : null;
        updateLocalPane('chrome-ai', (prev) => ({
          ...prev,
          output: accumulated,
          ttftMs,
          tokPerSec,
          tokens: approxTokens,
        }));
      };

      for await (const chunk of iterable) {
        if (signal.aborted) break;
        if (!chunk) continue;
        if (firstTokenAt === null) {
          firstTokenAt = performance.now();
        }
        // Legacy window.ai.languageModel emitted cumulative snapshots; modern LanguageModel emits deltas
        if (ns.isLegacy && chunk.startsWith(accumulated)) {
          accumulated = chunk;
        } else {
          accumulated += chunk;
        }
        approxTokens = Math.max(1, Math.round(accumulated.length / 4));

        const now = performance.now();
        if (now - lastFlush > 60) {
          lastFlush = now;
          flushLocal();
        }
      }

      const streamEndedAt = performance.now();
      const finalTtft =
        firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : null;
      const finalStreamSec =
        firstTokenAt !== null ? Math.max(0.05, (streamEndedAt - firstTokenAt) / 1000) : 0;
      const finalTps =
        finalStreamSec > 0 && approxTokens > 0 ? Math.round(approxTokens / finalStreamSec) : null;

      updateLocalPane('chrome-ai', (prev) => ({
        ...prev,
        status: 'done',
        output: accumulated || (signal.aborted ? '' : '(empty completion)'),
        ttftMs: finalTtft,
        tokPerSec: finalTps,
        tokens: approxTokens,
      }));
    } catch (err) {
      if (signal.aborted) {
        updateLocalPane('chrome-ai', (prev) => ({ ...prev, status: 'done' }));
        return;
      }
      updateLocalPane('chrome-ai', (prev) => ({
        ...prev,
        status: 'error',
        error:
          err instanceof Error
            ? err.message
            : 'Failed to stream from Chrome Built-in AI (Gemini Nano).',
      }));
    } finally {
      setChromeDownloadPct(null);
      if (session) {
        try {
          session.destroy?.();
        } catch {
          // Ignore session cleanup errors
        }
      }
      if (localChromeSessionRef.current === session) {
        localChromeSessionRef.current = null;
      }
    }
  }

  async function streamLocalServer(userPrompt: string, signal: AbortSignal) {
    const check = validateLocalBaseUrl(localBaseUrl);
    const cleanModel = localModelId.trim();
    if (!check.ok || !check.normalizedUrl || !cleanModel) {
      updateLocalPane('local-server', {
        ...emptyLocalPane(),
        status: 'error',
        error: check.error ?? 'Select or enter a local model ID first.',
        engineLabel: activeCorsHelper.label,
        modelLabel: cleanModel || null,
      });
      return;
    }

    const startedAt = performance.now();
    let firstTokenAt: number | null = null;
    let accumulated = '';
    let reasoningChars = 0;
    let approxTokens = 0;
    let completionTokensFromUsage: number | null = null;
    let streamErrorMessage: string | null = null;

    updateLocalPane('local-server', {
      status: 'streaming',
      output: '',
      error: null,
      corsHint: false,
      ttftMs: null,
      tokPerSec: null,
      tokens: 0,
      engineLabel: `${activeCorsHelper.label} · ${check.hostLabel}`,
      modelLabel: cleanModel,
    });

    try {
      const res = await fetch(`${check.normalizedUrl}/chat/completions`, {
        method: 'POST',
        mode: 'cors',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: cleanModel,
          messages: [{ role: 'user', content: userPrompt }],
          stream: true,
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string } | string;
        };
        const msg =
          typeof errBody.error === 'string'
            ? errBody.error
            : errBody.error?.message ?? `Local server returned HTTP ${res.status}.`;
        updateLocalPane('local-server', (prev) => ({
          ...prev,
          status: 'error',
          error: msg,
          corsHint: res.status === 403,
        }));
        return;
      }

      const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
      if (contentType.includes('application/json')) {
        const jsonPayload = (await res.json().catch(() => null)) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { completion_tokens?: number };
        } | null;
        const text = jsonPayload?.choices?.[0]?.message?.content ?? '';
        const finishedAt = performance.now();
        const ttftMs = Math.max(0, Math.round(finishedAt - startedAt));
        const tokens =
          typeof jsonPayload?.usage?.completion_tokens === 'number' &&
          jsonPayload.usage.completion_tokens > 0
            ? jsonPayload.usage.completion_tokens
            : Math.max(1, Math.round(text.length / 4));
        updateLocalPane('local-server', (prev) => ({
          ...prev,
          status: 'done',
          output: text || '(empty completion)',
          ttftMs,
          tokPerSec: ttftMs > 0 ? Math.round(tokens / Math.max(0.05, ttftMs / 1000)) : null,
          tokens,
        }));
        return;
      }

      if (!res.body) {
        throw new Error('Local server did not return a readable stream.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const flushLocal = () => {
        const now = performance.now();
        const ttftMs =
          firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : null;
        const streamSec =
          firstTokenAt !== null ? Math.max(0.05, (now - firstTokenAt) / 1000) : 0;
        const tokenCount = completionTokensFromUsage ?? approxTokens;
        const tokPerSec =
          streamSec > 0 && tokenCount > 0 ? Math.round(tokenCount / streamSec) : null;

        updateLocalPane('local-server', (prev) => ({
          ...prev,
          output: accumulated,
          ttftMs,
          tokPerSec,
          tokens: tokenCount,
        }));
      };

      const processLocalSseLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed || !trimmed.startsWith('data:')) return;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') return;

        try {
          const chunk = JSON.parse(dataStr) as {
            choices?: Array<{
              delta?: { content?: string; reasoning_content?: string; reasoning?: string };
            }>;
            usage?: { completion_tokens?: number };
            error?: { message?: string } | string;
          };

          if (chunk.error) {
            streamErrorMessage =
              typeof chunk.error === 'string'
                ? chunk.error
                : chunk.error.message || 'Local server returned a mid-stream error.';
            return;
          }

          const deltaContent = chunk.choices?.[0]?.delta?.content ?? '';
          const deltaReasoning =
            chunk.choices?.[0]?.delta?.reasoning_content ??
            chunk.choices?.[0]?.delta?.reasoning ??
            '';
          if ((deltaContent || deltaReasoning) && firstTokenAt === null) {
            firstTokenAt = performance.now();
          }
          if (deltaContent) {
            accumulated += deltaContent;
            approxTokens = Math.max(1, Math.round((accumulated.length + reasoningChars) / 4));
          } else if (deltaReasoning) {
            reasoningChars += deltaReasoning.length;
            approxTokens = Math.max(1, Math.round((accumulated.length + reasoningChars) / 4));
          }

          if (
            typeof chunk.usage?.completion_tokens === 'number' &&
            chunk.usage.completion_tokens > 0
          ) {
            completionTokensFromUsage = chunk.usage.completion_tokens;
          }
        } catch {
          // Ignore non-JSON SSE keepalive lines
        }
      };

      let lastFlush = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const trailingLine of buffer.split(/\r?\n/)) {
              processLocalSseLine(trailingLine);
            }
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          processLocalSseLine(line);
        }

        const now = performance.now();
        if (now - lastFlush > 60) {
          lastFlush = now;
          flushLocal();
        }
      }

      const streamEndedAt = performance.now();
      if (signal.aborted) return;

      if (streamErrorMessage) {
        updateLocalPane('local-server', (prev) => ({
          ...prev,
          status: 'error',
          error: streamErrorMessage,
          output: accumulated,
          ttftMs: firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : null,
        }));
        return;
      }

      const finalTtft =
        firstTokenAt !== null ? Math.max(0, Math.round(firstTokenAt - startedAt)) : null;
      const finalTokens = completionTokensFromUsage ?? approxTokens;
      const finalStreamSec =
        firstTokenAt !== null ? Math.max(0.05, (streamEndedAt - firstTokenAt) / 1000) : 0;
      const finalTps =
        finalStreamSec > 0 && finalTokens > 0 ? Math.round(finalTokens / finalStreamSec) : null;

      updateLocalPane('local-server', (prev) => ({
        ...prev,
        status: 'done',
        output: accumulated || '(empty completion)',
        ttftMs: finalTtft,
        tokPerSec: finalTps,
        tokens: finalTokens,
      }));
    } catch (err) {
      if (signal.aborted) {
        updateLocalPane('local-server', (prev) => ({ ...prev, status: 'done' }));
        return;
      }
      updateLocalPane('local-server', (prev) => ({
        ...prev,
        status: 'error',
        corsHint: true,
        error:
          err instanceof Error && err.message && err.message !== 'Failed to fetch'
            ? err.message
            : `Unable to reach ${check.hostLabel}/chat/completions directly from browser (server stopped or CORS blocked).`,
      }));
    }
  }

  async function handleRunArena(event: React.FormEvent) {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || isRunning) return;

    if (arenaMode === 'local') {
      localAbortControllerRef.current?.abort();
      const ctrl = new AbortController();
      localAbortControllerRef.current = ctrl;

      if (localEngine === 'chrome-ai') {
        if (chromeAiStatus !== 'available' && chromeAiStatus !== 'downloadable') return;
        await streamChromeBuiltInAi(cleanPrompt, ctrl.signal);
      } else {
        if (!localUrlValidation.ok || !localModelId.trim()) return;
        await streamLocalServer(cleanPrompt, ctrl.signal);
      }
      return;
    }

    const cleanKey = apiKey.trim();
    if (!cleanKey) return;

    // Shuffle display order when Blind A/B mode is active so positions are unbiased
    const activeIndices = Array.from({ length: paneCount }, (_, i) => i);
    if (blindMode) {
      const shuffled = [...activeIndices];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = shuffled[i]!;
        shuffled[i] = shuffled[j]!;
        shuffled[j] = tmp;
      }
      setDisplayOrder([...shuffled, ...(paneCount === 2 ? [2] : [])]);
      setBlindRevealed(false);
      setWinnerSlot(null);
    } else {
      setDisplayOrder([0, 1, 2]);
      setWinnerSlot(null);
    }

    const controllers = activeIndices.map(() => new AbortController());
    abortControllersRef.current = controllers;

    setPanes((prev) =>
      prev.map((p) =>
        p.slotIndex < paneCount
          ? {
              ...p,
              status: 'streaming',
              output: '',
              error: null,
              telemetry: emptyTelemetry(),
            }
          : p,
      ),
    );

    await Promise.all(
      activeIndices.map((slotIdx, i) => {
        const targetModel = applyModifiers(panes[slotIdx]!.modelId);
        return streamSinglePane(
          slotIdx,
          targetModel,
          cleanPrompt,
          cleanKey,
          controllers[i]!.signal,
        );
      }),
    );
  }

  const orderedVisibleSlots = displayOrder.filter((idx) => idx < paneCount);
  const hideIdentities = blindMode && !blindRevealed;
  const hasActiveModifiers = modZdr || modFast || modFallback;

  const canSubmitPrompt = React.useMemo(() => {
    if (!prompt.trim()) return false;
    if (arenaMode === 'cloud') {
      return Boolean(apiKey.trim());
    }
    if (localEngine === 'chrome-ai') {
      return chromeAiStatus === 'available' || chromeAiStatus === 'downloadable';
    }
    return localUrlValidation.ok && Boolean(localModelId.trim());
  }, [
    prompt,
    arenaMode,
    apiKey,
    localEngine,
    chromeAiStatus,
    localUrlValidation.ok,
    localModelId,
  ]);

  const submitLabel = React.useMemo(() => {
    if (arenaMode === 'cloud') return t.arena.runArena;
    if (localEngine === 'chrome-ai' && chromeAiStatus === 'downloadable') {
      return 'Download & Run';
    }
    return 'Run Locally';
  }, [arenaMode, localEngine, chromeAiStatus, t.arena.runArena]);

  const promptPlaceholder = React.useMemo(() => {
    if (arenaMode === 'cloud') return t.arena.promptPlaceholder;
    if (localEngine === 'chrome-ai') {
      return 'Ask Gemini Nano on your device. Zero API key, zero network...';
    }
    return `Stream directly from ${activeCorsHelper.label} on localhost. Zero API key...`;
  }, [arenaMode, localEngine, activeCorsHelper.label, t.arena.promptPlaceholder]);

  const chromeStatusBadge = React.useMemo(() => {
    switch (chromeAiStatus) {
      case 'available':
        return {
          dotClass: 'bg-verified',
          textClass: 'text-verified',
          label: 'Available · Ready on-device',
        };
      case 'downloadable':
        return {
          dotClass: 'bg-degraded',
          textClass: 'text-degraded',
          label: 'Downloadable · Downloads on first run',
        };
      case 'downloading':
        return {
          dotClass: 'bg-degraded',
          textClass: 'text-degraded',
          label:
            chromeDownloadPct !== null
              ? `Downloading Gemini Nano (${chromeDownloadPct}%)`
              : 'Downloading Gemini Nano…',
        };
      case 'checking':
        return {
          dotClass: 'bg-muted-foreground',
          textClass: 'text-muted-foreground',
          label: 'Checking browser support…',
        };
      default:
        return {
          dotClass: 'bg-muted-foreground/50',
          textClass: 'text-muted-foreground',
          label: 'Unavailable in this browser',
        };
    }
  }, [chromeAiStatus, chromeDownloadPct]);

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-6 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
            {t.arena.title}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {arenaMode === 'cloud'
              ? t.arena.subtitle
              : 'Run $0.00 AI directly in your browser or on localhost. Zero API key, zero server proxy.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs sm:gap-4">
          {/* Cloud Free ($0 Gateway) vs Local ($0 · Zero Key) Mode Switcher */}
          <LayoutGroup id="arena-mode-switcher">
            <div
              role="group"
              aria-label="Playground inference mode"
              className="inline-flex items-center rounded-full border border-border bg-surface p-0.5"
            >
              {(
                [
                  { id: 'cloud', label: 'Cloud Free ($0 Gateway)', Icon: Cloud },
                  { id: 'local', label: 'Local ($0 · Zero Key)', Icon: Laptop },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = arenaMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSwitchArenaMode(id)}
                    className={cn(
                      'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-medium transition-colors duration-150',
                      active
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="arena-mode-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-0 rounded-full border border-border-strong bg-surface-solid"
                      />
                    )}
                    <Icon
                      className={cn(
                        'relative z-10 size-3.5 shrink-0',
                        active && id === 'local' ? 'text-verified' : '',
                      )}
                    />
                    <span className="relative z-10 whitespace-nowrap">{label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          {arenaMode === 'cloud' ? (
            <>
              {/* Clean Inline 2 vs 3 Models Switcher */}
              <LayoutGroup id="arena-pane-count">
                <div className="inline-flex items-center gap-3">
                  {([2, 3] as const).map((count) => {
                    const active = paneCount === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPaneCount(count)}
                        className={cn(
                          'relative cursor-pointer pb-1 font-medium transition-colors duration-150',
                          active
                            ? 'text-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span>{count === 2 ? t.arena.panes2 : t.arena.panes3}</span>
                        {active && (
                          <motion.span
                            layoutId="arena-pane-underline"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.55)]"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>

              {/* Blind A/B Toggle */}
              <button
                type="button"
                aria-pressed={blindMode}
                onClick={() => {
                  setBlindMode((prev) => !prev);
                  setBlindRevealed(false);
                  setWinnerSlot(null);
                }}
                title={t.arena.blindModeHint}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 font-medium transition-colors instrument-press',
                  blindMode ? 'text-verified' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {blindMode ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                <span>{t.arena.blindMode}</span>
              </button>

              <button
                type="button"
                onClick={() => openKeyModal()}
                className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                <KeyRound className="size-3.5" />
                <span>{t.common.getFreeKey}</span>
              </button>
            </>
          ) : (
            <span
              dir="ltr"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-3 font-mono text-[11px] font-medium text-verified"
            >
              <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
              <span>$0.00 local · Zero key</span>
            </span>
          )}
        </div>
      </header>

      <AnimatePresence mode="wait" initial={false}>
        {arenaMode === 'cloud' ? (
          <motion.div
            key="arena-cloud-view"
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(4px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : {
                    opacity: 0,
                    transform: 'translateY(3px)',
                    transition: { duration: 0.12, ease: EASE_OUT },
                  }
            }
            className="space-y-6"
          >
            {/* Flush API Key Bar (Direct on Canvas — Zero Gray Box) */}
            <section className="space-y-3 border-b border-border pb-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex h-9 min-w-56 flex-1 items-center gap-2 border-b border-border px-1 focus-within:border-foreground">
                  <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => handleKeyChange(e.target.value)}
                    dir="ltr"
                    aria-label={t.arena.keyLabel}
                    placeholder={t.arena.keyPlaceholder}
                    className="h-full w-full bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  {apiKey && (
                    <button
                      type="button"
                      onClick={handleClearKey}
                      aria-label={t.arena.clearKey}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-muted-foreground hover:text-failed"
                    >
                      <Trash2 className="size-3" />
                      <span>{t.arena.clearKey}</span>
                    </button>
                  )}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={rememberInSession}
                    onChange={(e) => handleToggleRemember(e.target.checked)}
                    className="size-3.5 accent-emerald-500"
                  />
                  <span>{t.arena.rememberSession}</span>
                </label>

                <button
                  type="button"
                  onClick={() => setOptionsOpen((v) => !v)}
                  className={cn(
                    'cursor-pointer text-xs font-medium transition-colors',
                    optionsOpen || hasActiveModifiers
                      ? 'text-verified'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {hasActiveModifiers
                    ? `Options (${[modZdr && ':zdr', modFast && ':fast', modFallback && ':fallback'].filter(Boolean).join(' ')})`
                    : optionsOpen
                      ? 'Hide options'
                      : 'Routing options'}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {isUpstreamKeyPasted && (
                  <motion.div
                    key="arena-upstream-key-warning"
                    initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    animate={
                      reduceMotion
                        ? { opacity: 1, transition: { duration: 0.01 } }
                        : {
                            height: 'auto',
                            opacity: 1,
                            transition: { duration: 0.18, ease: EASE_OUT },
                          }
                    }
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.01 } }
                        : {
                            height: 0,
                            opacity: 0,
                            transition: { duration: 0.13, ease: EASE_OUT },
                          }
                    }
                    className="overflow-hidden"
                  >
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-degraded ps-3 text-xs text-degraded"
                    >
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="size-3.5 shrink-0" />
                        <span>{t.arena.providerKeyWarning}</span>
                      </span>
                      <Link
                        href="/keys"
                        className="shrink-0 font-semibold text-foreground underline underline-offset-4 hover:opacity-85"
                      >
                        /keys
                      </Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {(optionsOpen || hasActiveModifiers) && (
                  <motion.div
                    key="arena-routing-options"
                    initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    animate={
                      reduceMotion
                        ? { opacity: 1, transition: { duration: 0.01 } }
                        : {
                            height: 'auto',
                            opacity: 1,
                            transition: { duration: 0.19, ease: EASE_DRAWER },
                          }
                    }
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.01 } }
                        : {
                            height: 0,
                            opacity: 0,
                            transition: { duration: 0.13, ease: EASE_OUT },
                          }
                    }
                    className="overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
                        <button
                          type="button"
                          dir="ltr"
                          aria-pressed={modZdr}
                          onClick={() => setModZdr((v) => !v)}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1 transition-colors',
                            modZdr
                              ? 'font-semibold text-verified underline underline-offset-4'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <Shield className="size-3" />
                          <span>:zdr</span>
                        </button>
                        <button
                          type="button"
                          dir="ltr"
                          aria-pressed={modFast}
                          onClick={() => setModFast((v) => !v)}
                          className={cn(
                            'cursor-pointer transition-colors',
                            modFast
                              ? 'font-semibold text-verified underline underline-offset-4'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          :fast
                        </button>
                        <button
                          type="button"
                          dir="ltr"
                          aria-pressed={modFallback}
                          onClick={() => setModFallback((v) => !v)}
                          className={cn(
                            'cursor-pointer transition-colors',
                            modFallback
                              ? 'font-semibold text-verified underline underline-offset-4'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          :fallback
                        </button>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {t.arena.directStreamNote}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>

            {/* Split-Pane Hairline Comparison Columns (Direct on Canvas — Zero Gray Glass Boxes) */}
            <section
              className={cn(
                'grid divide-y divide-border border-b border-border lg:divide-x lg:divide-y-0',
                paneCount === 2 ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 lg:grid-cols-3',
              )}
            >
              <AnimatePresence initial={false}>
                {orderedVisibleSlots.map((slotIdx, visualIdx) => {
                  const pane = panes[slotIdx]!;
                  const blindLabel = `${t.arena.hiddenModel} ${String.fromCharCode(65 + visualIdx)}`;
                  const isWinner = winnerSlot === slotIdx;

                  return (
                    <motion.div
                      key={slotIdx}
                      initial={
                        reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, transform: 'translateY(6px)' }
                      }
                      animate={{
                        opacity: 1,
                        transform: 'translateY(0px)',
                        transition: {
                          duration: reduceMotion ? 0.01 : 0.2,
                          delay: getWaveDelay(visualIdx, reduceMotion),
                          ease: EASE_OUT,
                        },
                      }}
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : {
                              opacity: 0,
                              transform: 'translateY(4px)',
                              transition: { duration: 0.12, ease: EASE_OUT },
                            }
                      }
                      className={cn(
                        'flex min-h-[340px] flex-col transition-colors',
                        visualIdx > 0 ? 'lg:ps-6' : '',
                        visualIdx < orderedVisibleSlots.length - 1 ? 'lg:pe-6' : '',
                        isWinner && 'border-t-2 border-verified pt-2 lg:border-t-0',
                      )}
                    >
                      {/* Pane Model Selector + Live Metrics */}
                      <div className="space-y-2 border-b border-dashed border-border py-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <AnimatePresence mode="wait" initial={false}>
                              {hideIdentities ? (
                                <motion.div
                                  key="pane-header-blind"
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(4px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.16,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(3px)',
                                          transition: { duration: 0.1, ease: EASE_OUT },
                                        }
                                  }
                                  className="flex h-8 items-center gap-2 text-xs"
                                >
                                  <span className="font-mono font-semibold text-foreground">
                                    {blindLabel}
                                  </span>
                                  <span className="text-muted-foreground">
                                    {t.arena.identityHidden}
                                  </span>
                                </motion.div>
                              ) : (
                                <motion.div
                                  key="pane-header-selector"
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(4px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.16,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(3px)',
                                          transition: { duration: 0.1, ease: EASE_OUT },
                                        }
                                  }
                                >
                                  <select
                                    dir="ltr"
                                    aria-label={`Model for pane ${visualIdx + 1}`}
                                    value={pane.modelId}
                                    disabled={isCloudRunning}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPanes((prev) =>
                                        prev.map((p) =>
                                          p.slotIndex === slotIdx ? { ...p, modelId: val } : p,
                                        ),
                                      );
                                    }}
                                    className="h-8 w-full min-w-0 bg-background text-sm font-semibold text-foreground focus:outline-none disabled:opacity-60"
                                  >
                                    <optgroup label={t.arena.semanticRouters}>
                                      {directory.aliases.map((alias) => (
                                        <option key={alias.id} value={alias.id}>
                                          {alias.id} (→ {alias.targetModelId})
                                        </option>
                                      ))}
                                    </optgroup>
                                    {userCombos.length > 0 && (
                                      <optgroup label={t.arena.yourCustomCombos}>
                                        {userCombos.map((c) => (
                                          <option
                                            key={c.id}
                                            value={`${COMBO_MODEL_PREFIX}${c.slug}`}
                                          >
                                            {COMBO_MODEL_PREFIX}
                                            {c.slug} ({c.name})
                                          </option>
                                        ))}
                                      </optgroup>
                                    )}
                                    <optgroup
                                      label={`${t.arena.curatedFreeModels} (${directory.models.length})`}
                                    >
                                      {directory.models.map((entry) => (
                                        <option key={entry.model.id} value={entry.model.id}>
                                          {entry.model.name}
                                        </option>
                                      ))}
                                    </optgroup>
                                  </select>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>

                          {pane.status === 'streaming' && (
                            <Loader2 className="size-3.5 shrink-0 animate-spin text-verified" />
                          )}
                        </div>

                        {/* Live Telemetry Metrics Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                          <div dir="ltr" className="flex flex-wrap items-center gap-3">
                            <span>
                              TTFT{' '}
                              <strong className="text-foreground">
                                {pane.telemetry.ttftMs !== null
                                  ? `${pane.telemetry.ttftMs}ms`
                                  : '—'}
                              </strong>
                            </span>
                            <AnimatePresence initial={false}>
                              {pane.telemetry.queuedMs !== null && pane.telemetry.queuedMs > 0 && (
                                <motion.span
                                  key={`queued-${slotIdx}`}
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(3px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.16,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(2px)',
                                          transition: { duration: 0.1, ease: EASE_OUT },
                                        }
                                  }
                                >
                                  {t.arena.queuedLabel}{' '}
                                  <strong className="text-degraded">
                                    {pane.telemetry.queuedMs}ms
                                  </strong>
                                </motion.span>
                              )}
                            </AnimatePresence>
                            <span>
                              Speed{' '}
                              <strong className="text-foreground">
                                {pane.telemetry.tokPerSec !== null
                                  ? `${pane.telemetry.tokPerSec} t/s`
                                  : '—'}
                              </strong>
                            </span>
                            <span>
                              Tokens{' '}
                              <strong className="text-foreground">
                                {pane.telemetry.tokens > 0 ? pane.telemetry.tokens : '—'}
                              </strong>
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <AnimatePresence initial={false}>
                              {!hideIdentities && pane.telemetry.provider && (
                                <motion.span
                                  key={`provider-${slotIdx}-${pane.telemetry.provider}`}
                                  dir="ltr"
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(3px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.16,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(2px)',
                                          transition: { duration: 0.1, ease: EASE_OUT },
                                        }
                                  }
                                  className="text-secondary-foreground"
                                >
                                  {formatProviderShort(pane.telemetry.provider)}
                                </motion.span>
                              )}
                            </AnimatePresence>

                            <AnimatePresence initial={false}>
                              {!hideIdentities && pane.telemetry.receipt?.modelServed && (
                                <motion.button
                                  key={`receipt-${slotIdx}-${pane.telemetry.receiptId ?? 'ok'}`}
                                  type="button"
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(3px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.18,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(2px)',
                                          transition: { duration: 0.11, ease: EASE_OUT },
                                        }
                                  }
                                  onClick={() => {
                                    const receipt = pane.telemetry.receipt;
                                    if (receipt && receipt.modelServed) {
                                      openProofForModel(receipt.modelServed, receipt);
                                    }
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-verified hover:underline underline-offset-4 instrument-press"
                                >
                                  <ShieldCheck className="size-3" />
                                  <span>
                                    {pane.telemetry.receiptVerified
                                      ? `${t.arena.verifiedReceipt}${
                                          pane.telemetry.receiptVerifyMs !== null
                                            ? ` (${pane.telemetry.receiptVerifyMs}ms)`
                                            : ''
                                        }`
                                      : t.arena.inspectReceipt}
                                  </span>
                                </motion.button>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>
                      </div>

                      {/* Streamed Response Output */}
                      <div className="flex-1 overflow-y-auto py-5">
                        {pane.status === 'error' ? (
                          <motion.div
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(4px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: {
                                duration: reduceMotion ? 0.01 : 0.16,
                                ease: EASE_OUT,
                              },
                            }}
                            className="flex items-start gap-2 border-s-2 border-failed ps-3 text-xs text-failed"
                          >
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                            <span>{pane.error}</span>
                          </motion.div>
                        ) : pane.output ? (
                          <div className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
                            {pane.output}
                          </div>
                        ) : (
                          <div className="flex h-full min-h-[200px] items-center justify-center text-center text-xs text-muted-foreground">
                            {t.arena.awaitingPrompt}
                          </div>
                        )}
                      </div>

                      {/* Blind A/B Vote Bar */}
                      <AnimatePresence initial={false}>
                        {blindMode && pane.status === 'done' && (
                          <motion.div
                            key={`vote-bar-${slotIdx}`}
                            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            animate={
                              reduceMotion
                                ? { opacity: 1, transition: { duration: 0.01 } }
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transition: { duration: 0.18, ease: EASE_OUT },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.01 } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: { duration: 0.12, ease: EASE_OUT },
                                  }
                            }
                            className="overflow-hidden"
                          >
                            <div className="flex items-center justify-between gap-2 border-t border-dashed border-border py-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setWinnerSlot(slotIdx);
                                  setBlindRevealed(true);
                                }}
                                className={cn(
                                  'inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium instrument-press',
                                  isWinner
                                    ? 'text-verified'
                                    : 'text-foreground hover:underline underline-offset-4',
                                )}
                              >
                                <Trophy className="size-3.5" />
                                <span>
                                  {isWinner ? t.arena.winnerSelected : t.arena.voteWinner}
                                </span>
                              </button>

                              {hideIdentities && (
                                <button
                                  type="button"
                                  onClick={() => setBlindRevealed(true)}
                                  className="cursor-pointer text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                                >
                                  {t.arena.revealModels}
                                </button>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </section>
          </motion.div>
        ) : (
          <motion.div
            key="arena-local-view"
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(4px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : {
                    opacity: 0,
                    transform: 'translateY(3px)',
                    transition: { duration: 0.12, ease: EASE_OUT },
                  }
            }
            className="space-y-6"
          >
            {/* Flush Local Engine Bar (Direct on Canvas — Zero Heavy Boxes) */}
            <section className="space-y-4 border-b border-border pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <LayoutGroup id="local-engine-tabs">
                  <div
                    role="group"
                    aria-label="Local AI engine"
                    className="inline-flex flex-wrap items-center gap-5 text-xs"
                  >
                    <button
                      type="button"
                      aria-pressed={localEngine === 'chrome-ai'}
                      onClick={() => {
                        if (isLocalRunning) handleStopLocal();
                        setLocalEngine('chrome-ai');
                      }}
                      className={cn(
                        'relative inline-flex cursor-pointer items-center gap-1.5 pb-1.5 font-medium transition-colors duration-150',
                        localEngine === 'chrome-ai'
                          ? 'text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <BrandIcon brandKey="google" size={13} />
                      <span>Chrome Built-in AI</span>
                      <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                        Gemini Nano
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          chromeAiStatus === 'available'
                            ? 'bg-verified'
                            : chromeAiStatus === 'downloadable' || chromeAiStatus === 'downloading'
                              ? 'bg-degraded'
                              : 'bg-muted-foreground/45',
                        )}
                      />
                      {localEngine === 'chrome-ai' && (
                        <motion.span
                          layoutId="local-engine-underline"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.55)]"
                        />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-pressed={localEngine === 'local-server'}
                      onClick={() => {
                        if (isLocalRunning) handleStopLocal();
                        setLocalEngine('local-server');
                      }}
                      className={cn(
                        'relative inline-flex cursor-pointer items-center gap-1.5 pb-1.5 font-medium transition-colors duration-150',
                        localEngine === 'local-server'
                          ? 'text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Terminal className="size-3.5 shrink-0" />
                      <span>Ollama / LM Studio</span>
                      {detectedLocalModels.length > 0 && (
                        <span
                          dir="ltr"
                          className="rounded-full border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] text-verified"
                        >
                          {detectedLocalModels.length}
                        </span>
                      )}
                      {localEngine === 'local-server' && (
                        <motion.span
                          layoutId="local-engine-underline"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.55)]"
                        />
                      )}
                    </button>
                  </div>
                </LayoutGroup>

                <span className="font-mono text-[11px] text-muted-foreground">
                  Browser-direct · Zero API key · Zero server proxy
                </span>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {localEngine === 'chrome-ai' ? (
                  <motion.div
                    key="local-controls-chrome"
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(3px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.01 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(2px)',
                            transition: { duration: 0.1, ease: EASE_OUT },
                          }
                    }
                    className="space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 font-mono text-[11px] font-medium',
                            chromeStatusBadge.textClass,
                          )}
                        >
                          {chromeAiStatus === 'checking' || chromeAiStatus === 'downloading' ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <span
                              aria-hidden="true"
                              className={cn('size-1.5 rounded-full', chromeStatusBadge.dotClass)}
                            />
                          )}
                          <span>{chromeStatusBadge.label}</span>
                        </span>

                        <button
                          type="button"
                          onClick={() => void refreshChromeAiStatus()}
                          disabled={chromeAiStatus === 'checking' || isLocalRunning}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                        >
                          <RefreshCw
                            className={cn(
                              'size-3',
                              chromeAiStatus === 'checking' && 'animate-spin',
                            )}
                          />
                          <span>Re-check</span>
                        </button>
                      </div>

                      <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                        window.LanguageModel · on-device
                      </span>
                    </div>

                    {chromeAiStatus === 'unavailable' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-degraded ps-3 text-xs text-secondary-foreground">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span>Use Chrome 138+ and enable</span>
                          <button
                            type="button"
                            dir="ltr"
                            onClick={() => handleCopyText('chrome-flag', CHROME_AI_FLAG_URL)}
                            title="Copy Chrome flag URL"
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-foreground transition-colors hover:border-border-strong"
                          >
                            <span>{CHROME_AI_FLAG_URL}</span>
                            {copiedId === 'chrome-flag' ? (
                              <Check className="size-3 text-verified" />
                            ) : (
                              <Copy className="size-3 text-muted-foreground" />
                            )}
                          </button>
                          <span className="text-muted-foreground">or run local weights now.</span>
                        </span>

                        <button
                          type="button"
                          onClick={() => setLocalEngine('local-server')}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-verified hover:underline underline-offset-4 instrument-press"
                        >
                          <span>Switch to Ollama / LM Studio</span>
                          <ArrowRight className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="local-controls-server"
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(3px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.01 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(2px)',
                            transition: { duration: 0.1, ease: EASE_OUT },
                          }
                    }
                    className="space-y-3"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      {/* Preset Chips: Ollama & LM Studio */}
                      <div
                        role="group"
                        aria-label="Local server presets"
                        className="inline-flex items-center gap-1.5"
                      >
                        {(['ollama', 'lmstudio'] as const).map((presetKey) => {
                          const preset = LOCAL_SERVER_PRESETS[presetKey];
                          const active =
                            localPreset === presetKey &&
                            localBaseUrl.trim().replace(/\/+$/, '') === preset.baseUrl;
                          return (
                            <button
                              key={presetKey}
                              type="button"
                              aria-pressed={active}
                              disabled={isLocalRunning}
                              onClick={() => handleSelectLocalPreset(presetKey)}
                              className={cn(
                                'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-[11px] font-medium transition-colors instrument-press disabled:opacity-50',
                                active
                                  ? 'border-verified-border bg-verified-bg text-verified'
                                  : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Strictly Localhost-Validated Editable Base URL */}
                      <div
                        className={cn(
                          'flex h-8 min-w-56 flex-1 items-center gap-2 border-b px-1 transition-colors',
                          localUrlValidation.ok
                            ? 'border-border focus-within:border-foreground'
                            : 'border-failed focus-within:border-failed',
                        )}
                      >
                        <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                        <input
                          type="url"
                          dir="ltr"
                          value={localBaseUrl}
                          disabled={isLocalRunning}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setLocalBaseUrl(nextVal);
                            setDetectModelsError(null);
                            setDetectCorsHint(false);
                            if (nextVal.includes(':1234')) {
                              setLocalPreset('lmstudio');
                            } else if (nextVal.includes(':11434')) {
                              setLocalPreset('ollama');
                            }
                          }}
                          aria-label="Local OpenAI-compatible base URL"
                          placeholder="http://127.0.0.1:11434/v1"
                          className="h-full w-full bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
                        />
                      </div>

                      {/* One-Click Detect Models */}
                      <button
                        type="button"
                        onClick={() => void handleDetectLocalModels()}
                        disabled={!localUrlValidation.ok || detectingModels || isLocalRunning}
                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3.5 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                      >
                        <RefreshCw
                          className={cn('size-3', detectingModels && 'animate-spin text-verified')}
                        />
                        <span>{detectingModels ? 'Detecting…' : 'Detect Models'}</span>
                      </button>

                      {/* Detected Local Model Dropdown OR Manual Fallback Input */}
                      <div className="flex h-8 min-w-48 items-center gap-2 border-b border-border px-1 focus-within:border-foreground">
                        {detectedLocalModels.length > 0 && !useManualLocalModel ? (
                          <>
                            <select
                              dir="ltr"
                              aria-label="Detected local model"
                              value={localModelId}
                              disabled={isLocalRunning}
                              onChange={(e) => setLocalModelId(e.target.value)}
                              className="h-full min-w-0 flex-1 bg-background font-mono text-xs font-medium text-foreground focus:outline-none disabled:opacity-60"
                            >
                              {detectedLocalModels.map((id) => (
                                <option key={id} value={id}>
                                  {id}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setUseManualLocalModel(true)}
                              className="shrink-0 cursor-pointer text-[10px] text-muted-foreground hover:text-foreground"
                            >
                              Manual
                            </button>
                          </>
                        ) : (
                          <>
                            <input
                              type="text"
                              dir="ltr"
                              value={localModelId}
                              disabled={isLocalRunning}
                              onChange={(e) => setLocalModelId(e.target.value)}
                              aria-label="Local model ID"
                              placeholder="Model ID (e.g. llama3.2)"
                              className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
                            />
                            {detectedLocalModels.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUseManualLocalModel(false);
                                  if (!detectedLocalModels.includes(localModelId)) {
                                    setLocalModelId(detectedLocalModels[0]!);
                                  }
                                }}
                                className="shrink-0 cursor-pointer text-[10px] text-verified hover:underline underline-offset-4"
                              >
                                List ({detectedLocalModels.length})
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Strict Localhost Validation Alert */}
                    {!localUrlValidation.ok && (
                      <div
                        role="alert"
                        className="flex items-center gap-2 border-s-2 border-failed ps-3 text-xs text-failed"
                      >
                        <AlertTriangle className="size-3.5 shrink-0" />
                        <span>{localUrlValidation.error}</span>
                      </div>
                    )}

                    {/* Detect Models Error + Copyable 1-Line CORS Helper */}
                    <AnimatePresence initial={false}>
                      {(detectModelsError || detectCorsHint) && (
                        <motion.div
                          key="local-detect-alert"
                          initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          animate={
                            reduceMotion
                              ? { opacity: 1, transition: { duration: 0.01 } }
                              : {
                                  height: 'auto',
                                  opacity: 1,
                                  transition: { duration: 0.16, ease: EASE_OUT },
                                }
                          }
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : {
                                  height: 0,
                                  opacity: 0,
                                  transition: { duration: 0.12, ease: EASE_OUT },
                                }
                          }
                          className="overflow-hidden"
                        >
                          <div
                            role="alert"
                            className="space-y-1.5 border-s-2 border-degraded ps-3 text-xs"
                          >
                            {detectModelsError && (
                              <p className="text-degraded">{detectModelsError}</p>
                            )}
                            {detectCorsHint && (
                              <div className="flex flex-wrap items-center gap-2 text-secondary-foreground">
                                <code
                                  dir="ltr"
                                  className="rounded border border-border bg-inset px-2 py-0.5 font-mono text-[11px] text-foreground"
                                >
                                  {activeCorsHelper.corsCommand}
                                </code>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText('cors-detect', activeCorsHelper.corsCommand)
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-foreground hover:text-verified"
                                >
                                  {copiedId === 'cors-detect' ? (
                                    <>
                                      <Check className="size-3 text-verified" />
                                      <span className="text-verified">{t.common.copied}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="size-3" />
                                      <span>{t.common.copy}</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>

            {/* Local Stream Output Column */}
            <section className="flex min-h-[340px] flex-col border-b border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed border-border py-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {localEngine === 'chrome-ai' ? (
                    <BrandIcon brandKey="google" size={14} />
                  ) : (
                    <Terminal className="size-3.5 text-muted-foreground" />
                  )}
                  <span dir="ltr" className="text-sm font-semibold text-foreground">
                    {localEngine === 'chrome-ai'
                      ? 'Gemini Nano (Chrome Built-in AI)'
                      : localModelId.trim() || `${activeCorsHelper.label} (no model selected)`}
                  </span>
                  <span
                    dir="ltr"
                    className="inline-flex items-center rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10px] font-medium text-verified"
                  >
                    $0.00 local
                  </span>
                  {localEngine === 'local-server' && localUrlValidation.hostLabel && (
                    <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                      {activeCorsHelper.label} · {localUrlValidation.hostLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-muted-foreground tabular-nums">
                  <div dir="ltr" className="flex flex-wrap items-center gap-3">
                    <span>
                      TTFT{' '}
                      <strong className="text-foreground">
                        {localPane.ttftMs !== null ? `${localPane.ttftMs}ms` : '—'}
                      </strong>
                    </span>
                    <span>
                      Speed{' '}
                      <strong className="text-foreground">
                        {localPane.tokPerSec !== null ? `${localPane.tokPerSec} t/s` : '—'}
                      </strong>
                    </span>
                    <span>
                      Tokens{' '}
                      <strong className="text-foreground">
                        {localPane.tokens > 0 ? localPane.tokens : '—'}
                      </strong>
                    </span>
                  </div>

                  {localPane.status === 'streaming' ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-verified" />
                  ) : localPane.output ? (
                    <button
                      type="button"
                      onClick={() => handleCopyText('local-output', localPane.output)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {copiedId === 'local-output' ? (
                        <>
                          <Check className="size-3 text-verified" />
                          <span className="text-verified">{t.common.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          <span>{t.common.copy}</span>
                        </>
                      )}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto py-5">
                {localPane.status === 'error' ? (
                  <motion.div
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(4px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                    }}
                    className="space-y-2.5 border-s-2 border-failed ps-3 text-xs"
                  >
                    <div className="flex items-start gap-2 text-failed">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <span>{localPane.error}</span>
                    </div>

                    {localPane.corsHint && (
                      <div className="flex flex-wrap items-center gap-2 text-secondary-foreground">
                        <code
                          dir="ltr"
                          className="rounded border border-border bg-inset px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          {activeCorsHelper.corsCommand}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText('cors-stream', activeCorsHelper.corsCommand)
                          }
                          className="inline-flex cursor-pointer items-center gap-1 font-medium text-foreground hover:text-verified"
                        >
                          {copiedId === 'cors-stream' ? (
                            <>
                              <Check className="size-3 text-verified" />
                              <span className="text-verified">{t.common.copied}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" />
                              <span>{t.common.copy}</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </motion.div>
                ) : localPane.output ? (
                  <div className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
                    {localPane.output}
                  </div>
                ) : (
                  <div className="flex h-full min-h-[200px] items-center justify-center text-center text-xs text-muted-foreground">
                    {localEngine === 'chrome-ai'
                      ? chromeAiStatus === 'unavailable'
                        ? 'Enable Chrome Built-in AI or switch to Ollama / LM Studio to stream locally with zero API key.'
                        : 'Send a prompt to stream from Gemini Nano directly in your browser.'
                      : 'Click Detect Models or enter a local model ID, then send a prompt.'}
                  </div>
                )}
              </div>
            </section>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Prompt Composer — Direct on Canvas (Zero Gray Box) */}
      <form onSubmit={handleRunArena} className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
          <span className="text-muted-foreground">Try:</span>
          {SAMPLE_PROMPTS.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setPrompt(sample)}
              className="max-w-full cursor-pointer truncate text-secondary-foreground hover:text-foreground hover:underline underline-offset-4"
            >
              {idx === 0
                ? 'TypeScript LRU cache'
                : idx === 1
                  ? 'Ed25519 vs ECDSA'
                  : 'Async retry refactor'}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleRunArena(e);
              }
            }}
            aria-label={
              arenaMode === 'cloud' ? 'Arena comparison prompt' : 'Local zero-key prompt'
            }
            placeholder={promptPlaceholder}
            className="min-h-[60px] flex-1 resize-y rounded-xl border border-border bg-inset px-3.5 py-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
          />

          {isRunning ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-failed-border bg-failed-bg px-5 text-xs font-semibold text-failed hover:opacity-90 instrument-press"
            >
              <Square className="size-3.5" />
              <span>{t.arena.stopArena}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSubmitPrompt}
              className="cta-glint inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-6 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
            >
              <Play className="size-3.5" />
              <span>{submitLabel}</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
