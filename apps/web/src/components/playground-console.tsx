'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Loader2,
  Send,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { WIRESEAL_HEADERS, type WiresealReceipt } from '@wireseal/shared';
import { useWireseal } from './app-providers';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { TrustPill } from './trust-pill';
import { TurnstileWidget } from './turnstile-widget';
import { cn } from '@/lib/utils';

type ProtocolMode = 'openai' | 'anthropic';

interface PresetChip {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly nonce?: string;
}

const PRESETS: readonly PresetChip[] = [
  {
    id: 'coding',
    label: 'Coding',
    prompt:
      'Write a concise TypeScript function that verifies a Wireseal Ed25519 receipt using WebCrypto crypto.subtle.verify.',
  },
  {
    id: 'reasoning',
    label: 'Reasoning',
    prompt:
      'Explain why Zero-Silent-Fallback and digest-only Ed25519 receipts stop shadow-API model spoofing without logging user prompts.',
  },
  {
    id: 'live-proof',
    label: 'Live Proof Challenge',
    prompt:
      'Live proof challenge: echo nonce wsl_pg_9a4f2c inside strict JSON and state your exact canonical model ID.',
    nonce: 'wsl_pg_9a4f2c',
  },
];

interface StreamRunState {
  readonly status: 'idle' | 'streaming' | 'done' | 'error';
  readonly output: string;
  readonly ttftMs: number | null;
  readonly tokensPerSec: number | null;
  readonly tokenCount: number;
  readonly headers: Record<string, string>;
  readonly receiptId: string | null;
  readonly error: string | null;
}

const EMPTY_RUN: StreamRunState = {
  status: 'idle',
  output: '',
  ttftMs: null,
  tokensPerSec: null,
  tokenCount: 0,
  headers: {},
  receiptId: null,
  error: null,
};

export function PlaygroundConsole() {
  const searchParams = useSearchParams();
  const { directory, openProofForModel } = useWireseal();
  const reduceMotion = useReducedMotion();

  const initialModel = searchParams.get('model') || directory.eliteModels[0]?.model.id || 'openai/gpt-oss-120b';
  const [modelA, setModelA] = React.useState(initialModel);
  const [modelB, setModelB] = React.useState(
    directory.eliteModels[3]?.model.id ?? 'openai/gpt-oss-20b',
  );
  const [compareMode, setCompareMode] = React.useState(false);
  const [protocol, setProtocol] = React.useState<ProtocolMode>('openai');
  const [prompt, setPrompt] = React.useState(PRESETS[0]!.prompt);
  const [activeNonce, setActiveNonce] = React.useState<string | undefined>(undefined);
  const [turnstileToken, setTurnstileToken] = React.useState('dev-local-turnstile-pass');

  const [runA, setRunA] = React.useState<StreamRunState>(EMPTY_RUN);
  const [runB, setRunB] = React.useState<StreamRunState>(EMPTY_RUN);

  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    const paramModel = searchParams.get('model');
    if (paramModel && directory.eliteModels.some((e) => e.model.id === paramModel)) {
      setModelA(paramModel);
    }
  }, [searchParams, directory.eliteModels]);

  async function streamSingleModel(
    modelId: string,
    setter: React.Dispatch<React.SetStateAction<StreamRunState>>,
    signal: AbortSignal,
  ) {
    const startedAt = performance.now();
    setter({ ...EMPTY_RUN, status: 'streaming' });

    try {
      const response = await fetch('/api/playground/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelId,
          protocol,
          prompt,
          nonce: activeNonce,
          turnstileToken,
        }),
        signal,
      });

      if (!response.ok || !response.body) {
        const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
        setter({
          ...EMPTY_RUN,
          status: 'error',
          error: errPayload.error ?? `Request failed with HTTP ${response.status}.`,
        });
        return;
      }

      const wiresealHeaders: Record<string, string> = {};
      for (const name of Object.values(WIRESEAL_HEADERS)) {
        const val = response.headers.get(name);
        if (val) wiresealHeaders[name] = val;
      }
      const receiptId = response.headers.get(WIRESEAL_HEADERS.RECEIPT_ID);

      setter((prev) => ({ ...prev, headers: wiresealHeaders, receiptId }));

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let firstTokenAt: number | null = null;
      let tokenCount = 0;
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr || payloadStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payloadStr) as Record<string, unknown>;
            let deltaText = '';

            if (protocol === 'anthropic') {
              const delta = parsed.delta as { text?: string } | undefined;
              if (parsed.type === 'content_block_delta' && typeof delta?.text === 'string') {
                deltaText = delta.text;
              }
            } else {
              const choices = parsed.choices as
                | Array<{ delta?: { content?: string } }>
                | undefined;
              const chunkText = choices?.[0]?.delta?.content;
              if (typeof chunkText === 'string') {
                deltaText = chunkText;
              }
            }

            if (deltaText) {
              const now = performance.now();
              if (firstTokenAt === null) {
                firstTokenAt = now;
              }
              tokenCount += 1;
              accumulated += deltaText;
              const elapsedSec = Math.max(0.05, (now - firstTokenAt) / 1000);
              const tps = Math.round(tokenCount / elapsedSec);
              const ttft = Math.round(firstTokenAt - startedAt);

              setter((prev) => ({
                ...prev,
                output: accumulated,
                ttftMs: ttft,
                tokenCount,
                tokensPerSec: tps,
              }));
            }
          } catch {
            // Ignore malformed SSE comment/control frames
          }
        }
      }

      setter((prev) => ({ ...prev, status: 'done' }));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setter((prev) => ({ ...prev, status: 'done' }));
        return;
      }
      setter((prev) => ({
        ...prev,
        status: 'error',
        error: err instanceof Error ? err.message : 'Streaming connection interrupted.',
      }));
    }
  }

  async function handleRun(event?: React.FormEvent) {
    event?.preventDefault();
    if (!prompt.trim()) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (compareMode) {
      await Promise.all([
        streamSingleModel(modelA, setRunA, controller.signal),
        streamSingleModel(modelB, setRunB, controller.signal),
      ]);
    } else {
      await streamSingleModel(modelA, setRunA, controller.signal);
    }
  }

  function handleStop() {
    abortRef.current?.abort();
  }

  async function handleInspectReceipt(modelId: string, receiptId: string | null) {
    if (!receiptId) {
      openProofForModel(modelId);
      return;
    }
    try {
      const res = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}`);
      if (res.ok) {
        const receipt = (await res.json()) as WiresealReceipt;
        openProofForModel(modelId, receipt);
        return;
      }
    } catch {
      // Fallback to model's latest receipt
    }
    openProofForModel(modelId);
  }

  const isRunning = runA.status === 'streaming' || (compareMode && runB.status === 'streaming');

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Protocol Controls */}
      <section className="flex flex-col gap-4 border-b border-border pb-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
              Live Playground & Verification
            </h1>
            <p className="text-xs text-muted-foreground">
              Zero-signup Turnstile-protected streaming across the Elite 8 with real{' '}
              <code className="font-mono text-foreground">X-Wireseal-*</code> headers and Ed25519 receipts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Protocol Switcher */}
            <div
              role="radiogroup"
              aria-label="API protocol"
              className="inline-flex items-center gap-1 rounded-md border border-border bg-inset p-1"
            >
              {(
                [
                  { id: 'openai', label: 'OpenAI /v1/chat/completions' },
                  { id: 'anthropic', label: 'Anthropic /v1/messages' },
                ] as const
              ).map((item) => {
                const active = protocol === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setProtocol(item.id)}
                    className={cn(
                      'relative cursor-pointer rounded-[4px] px-2.5 py-1 font-mono text-[11px] font-medium transition-colors',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="protocol-switch-pill"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
                        }
                        className="absolute inset-0 rounded-[4px] border border-border bg-surface"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <Button
              variant={compareMode ? 'surface' : 'outline'}
              size="sm"
              onClick={() => setCompareMode((prev) => !prev)}
            >
              <Columns2 />
              {compareMode ? 'Side-by-Side On' : 'Compare Side-by-Side'}
            </Button>
          </div>
        </div>
      </section>

      {/* Prompt Composer & Preset Chips */}
      <form onSubmit={handleRun} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground me-1">Presets:</span>
            {PRESETS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setPrompt(chip.prompt);
                  setActiveNonce(chip.nonce);
                }}
                className="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-secondary-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                {chip.label}
              </button>
            ))}
          </div>

          <TurnstileWidget onToken={setTurnstileToken} />
        </div>

        <div className="overflow-hidden rounded-md border border-border bg-inset focus-within:border-border-strong">
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Enter a prompt to stream and cryptographically verify..."
            className="w-full resize-y bg-transparent px-3.5 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span className="font-mono">
                POST {protocol === 'anthropic' ? '/v1/messages' : '/v1/chat/completions'}
              </span>
              <span>·</span>
              <span>stream: true</span>
              <span>·</span>
              <span>X-Wireseal-Persist-Receipt: true</span>
            </div>

            <div className="flex items-center gap-2">
              {isRunning ? (
                <Button variant="destructive" size="sm" onClick={handleStop}>
                  <Square />
                  Stop
                </Button>
              ) : (
                <Button variant="primary" size="sm" type="submit" disabled={!prompt.trim()}>
                  <Send />
                  {compareMode ? 'Stream Both' : 'Run Stream'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </form>

      {/* Output Panes (Single or Side-by-Side) */}
      <div className={cn('grid gap-4', compareMode ? 'lg:grid-cols-2' : 'grid-cols-1')}>
        <OutputPane
          label={compareMode ? 'Model A' : 'Model'}
          selectedModelId={modelA}
          onChangeModel={setModelA}
          protocol={protocol}
          run={runA}
          onInspect={() => handleInspectReceipt(modelA, runA.receiptId)}
        />
        {compareMode && (
          <OutputPane
            label="Model B"
            selectedModelId={modelB}
            onChangeModel={setModelB}
            protocol={protocol}
            run={runB}
            onInspect={() => handleInspectReceipt(modelB, runB.receiptId)}
          />
        )}
      </div>
    </div>
  );
}

function OutputPane({
  label,
  selectedModelId,
  onChangeModel,
  protocol,
  run,
  onInspect,
}: {
  readonly label: string;
  readonly selectedModelId: string;
  readonly onChangeModel: (id: string) => void;
  readonly protocol: ProtocolMode;
  readonly run: StreamRunState;
  readonly onInspect: () => void;
}) {
  const { directory, openProofForModel } = useWireseal();
  const [headersExpanded, setHeadersExpanded] = React.useState(false);

  const entry =
    directory.eliteModels.find((m) => m.model.id === selectedModelId) ??
    directory.eliteModels[0]!;

  const headerEntries = Object.entries(run.headers);

  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-border bg-surface">
      {/* Pane Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">{label}</span>
          <select
            aria-label={`Select ${label}`}
            value={selectedModelId}
            onChange={(e) => onChangeModel(e.target.value)}
            className="h-7 rounded-md border border-border bg-inset px-2 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
          >
            {directory.eliteModels.map((item) => (
              <option key={item.model.id} value={item.model.id}>
                {item.model.name} ({item.model.id})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <TrustPill
            status={entry.snapshot.status}
            proofTier={entry.snapshot.proofTier}
            score={entry.snapshot.trustScore.total}
            onClick={() => openProofForModel(entry.model.id)}
          />
        </div>
      </div>

      {/* Live Telemetry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-inset px-3.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span className="text-muted-foreground">
            TTFT:{' '}
            <span className="text-foreground">
              {run.ttftMs !== null ? `${run.ttftMs} ms` : '—'}
            </span>
          </span>
          <span className="text-muted-foreground">
            Speed:{' '}
            <span className="text-foreground">
              {run.tokensPerSec !== null ? `${run.tokensPerSec} tok/s` : '—'}
            </span>
          </span>
          <span className="text-muted-foreground">
            SSE:{' '}
            <span className="text-secondary-foreground">
              {protocol === 'anthropic' ? 'content_block_delta' : 'chat.completion.chunk'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {run.status === 'streaming' && (
            <Badge variant="neutral" className="gap-1">
              <Loader2 className="size-3 animate-spin" />
              Streaming
            </Badge>
          )}
          {run.receiptId && (
            <Button variant="primary" size="xs" onClick={onInspect}>
              <ShieldCheck />
              Inspect Proof
            </Button>
          )}
        </div>
      </div>

      {/* Stream Output Area */}
      <div className="min-h-56 flex-1 bg-background px-4 py-3.5">
        {run.status === 'error' ? (
          <div className="rounded-md border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed">
            {run.error}
          </div>
        ) : run.output ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
            {run.output}
          </pre>
        ) : (
          <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
            Click Run Stream to test live inference and generate a signed Ed25519 receipt.
          </div>
        )}
      </div>

      {/* Collapsible X-Wireseal-* Response Headers */}
      <div className="border-t border-border bg-surface">
        <button
          type="button"
          onClick={() => setHeadersExpanded((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          <span className="inline-flex items-center gap-1.5 font-mono">
            {headersExpanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            X-Wireseal-* Response Headers ({headerEntries.length})
          </span>
          {run.receiptId && (
            <span className="font-mono text-verified tabular-nums">{run.receiptId}</span>
          )}
        </button>

        {headersExpanded && (
          <div className="border-t border-border bg-inset px-3.5 py-2.5">
            {headerEntries.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Run a request to inspect signed response headers.
              </p>
            ) : (
              <dl className="flex flex-col gap-1.5 font-mono text-[11px]">
                {headerEntries.map(([name, value]) => (
                  <div key={name} className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd dir="ltr" className="text-foreground break-all">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
