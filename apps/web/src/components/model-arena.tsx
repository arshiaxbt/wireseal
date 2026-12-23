'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  Shield,
  ShieldCheck,
  Square,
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
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { EASE_DRAWER, EASE_OUT, getWaveDelay, SPRING_CONTROL } from '@/lib/motion';
import { cn, formatProviderShort } from '@/lib/utils';

const SESSION_KEY_STORAGE = 'wireseal_arena_api_key';

const DEFAULT_PANE_MODELS = [
  'google/gemini-helium',
  'z-ai/glm-5.3:free',
  'openai/gpt-6.2-sol',
] as const;

const QUICK_LINEUPS: readonly {
  readonly id: string;
  readonly label: string;
  readonly models: readonly [string, string, string];
}[] = [
  {
    id: 'flagship',
    label: 'Helium · GLM-5.3 · GPT-6.2 Sol',
    models: ['google/gemini-helium', 'z-ai/glm-5.3:free', 'openai/gpt-6.2-sol'],
  },
  {
    id: 'reasoning',
    label: 'Inkling 2 · GPT-6.2 Sol · DeepSeek V4',
    models: [
      'thinkingmachines/inkling-2-small',
      'openai/gpt-6.2-sol',
      'deepseek/deepseek-v4.1-flash-1214',
    ],
  },
  {
    id: 'zdr',
    label: 'GLM-5.3 · Nemotron 550B · Charon 1.2 (ZDR)',
    models: [
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'merkium/charon-1.2',
    ],
  },
];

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

function createInitialPanes(): ArenaPaneState[] {
  return DEFAULT_PANE_MODELS.map((modelId, slotIndex) => ({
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

  const [prompt, setPrompt] = React.useState('');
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

  const abortControllersRef = React.useRef<AbortController[]>([]);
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

  // Abort active streams cleanly on unmount
  React.useEffect(() => {
    return () => {
      for (const ctrl of abortControllersRef.current) {
        ctrl.abort();
      }
    };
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

  const isRunning = panes.slice(0, paneCount).some((p) => p.status === 'streaming');
  const isUpstreamKeyPasted = looksLikeUpstreamProviderKey(apiKey);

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

  const handleStop = React.useCallback(() => {
    for (const ctrl of abortControllersRef.current) {
      ctrl.abort();
    }
    abortControllersRef.current = [];
    setPanes((prev) =>
      prev.map((p) => (p.status === 'streaming' ? { ...p, status: 'done' } : p)),
    );
  }, []);

  const handleApplyLineup = (models: readonly [string, string, string]) => {
    if (isRunning) return;
    setPanes((prev) =>
      prev.map((p, idx) => ({
        ...p,
        modelId: models[idx] ?? p.modelId,
      })),
    );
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

      // Strictly browser-direct to Cloud Free Gateway /v1/chat/completions (0% operator spend!)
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

  async function handleRunArena(event: React.FormEvent) {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    const cleanKey = apiKey.trim();
    if (!cleanPrompt || !cleanKey || isRunning) return;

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
  const canSubmitPrompt = Boolean(prompt.trim() && apiKey.trim());

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-6 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
            {t.arena.title}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">{t.arena.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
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
        </div>
      </header>

      {/* Flush API Key Bar & V4.1 Flagship Presets (Direct on Canvas — Zero Gray Box) */}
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

        {/* V4.1 Quick Cloud Lineups */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
          <span className="text-muted-foreground">Lineups:</span>
          {QUICK_LINEUPS.map((lineup) => {
            const active =
              panes[0]?.modelId === lineup.models[0] &&
              panes[1]?.modelId === lineup.models[1] &&
              (paneCount === 2 || panes[2]?.modelId === lineup.models[2]);
            return (
              <button
                key={lineup.id}
                type="button"
                disabled={isRunning}
                onClick={() => handleApplyLineup(lineup.models)}
                dir="ltr"
                className={cn(
                  'cursor-pointer font-mono transition-colors disabled:opacity-45',
                  active
                    ? 'font-semibold text-verified underline underline-offset-4'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {lineup.label}
              </button>
            );
          })}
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
                              disabled={isRunning}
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
            aria-label="Arena comparison prompt"
            placeholder={t.arena.promptPlaceholder}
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
              <span>{t.arena.runArena}</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
