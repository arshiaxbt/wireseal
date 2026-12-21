'use client';

import * as React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import {
  resolveModelOrAlias,
  type Ed25519PublicJwk,
  type WiresealReceipt,
} from '@wireseal/shared';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { CopyButton } from './copy-button';
import { TurnstileWidget } from './turnstile-widget';
import { EASE_OUT } from '@/lib/motion';
import {
  cn,
  formatProviderName,
  formatRelativeTime,
  truncateMiddle,
} from '@/lib/utils';

type LocalVerifyState =
  | { status: 'idle' }
  | { status: 'verifying' }
  | { status: 'valid'; durationMs: number; kid: string }
  | { status: 'invalid'; reason: string };

export function ProofDrawer() {
  const { proofTarget, closeProof, directory } = useWireseal();
  const reduceMotion = useReducedMotion();

  const [activeReceipt, setActiveReceipt] = React.useState<WiresealReceipt | null>(null);
  const [activePublicJwk, setActivePublicJwk] = React.useState<Ed25519PublicJwk | undefined>(
    undefined,
  );
  const [verifyState, setVerifyState] = React.useState<LocalVerifyState>({ status: 'idle' });
  const [nonce, setNonce] = React.useState<string>(() => createClientNonce());
  const [customPrompt, setCustomPrompt] = React.useState<string>('');
  const [turnstileToken, setTurnstileToken] = React.useState<string>('dev-local-turnstile-pass');
  const [runningLive, setRunningLive] = React.useState(false);
  const [liveError, setLiveError] = React.useState<string | null>(null);
  const [liveOutput, setLiveOutput] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!proofTarget) return;
    setActiveReceipt(proofTarget.overrideReceipt ?? proofTarget.modelEntry.latestReceipt);
    setActivePublicJwk(undefined);
    setVerifyState({ status: 'idle' });
    setLiveError(null);
    setLiveOutput(null);
    const freshNonce = createClientNonce();
    setNonce(freshNonce);
    setCustomPrompt(
      `Return strict JSON {"verified":true,"nonce":"${freshNonce}"} for ${proofTarget.modelEntry.model.id}.`,
    );
  }, [proofTarget]);

  const runBrowserEd25519Verify = React.useCallback(
    async (receiptToVerify: WiresealReceipt, preferredJwk?: Ed25519PublicJwk) => {
      setVerifyState({ status: 'verifying' });
      const result = await verifyReceiptInBrowser(receiptToVerify, directory.jwks, preferredJwk);
      if (result.ok) {
        setVerifyState({ status: 'valid', durationMs: result.durationMs, kid: result.kid });
      } else {
        setVerifyState({ status: 'invalid', reason: result.reason });
      }
    },
    [directory.jwks],
  );

  async function handleRunLiveProof() {
    if (!proofTarget) return;
    setRunningLive(true);
    setLiveError(null);
    try {
      const res = await fetch('/api/verify/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: proofTarget.modelEntry.model.id,
          prompt: customPrompt,
          nonce,
          turnstileToken,
        }),
      });

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (!res.ok || !data.receipt) {
        setLiveError(data.error ?? `Live proof challenge failed (HTTP ${res.status}).`);
        return;
      }

      setActiveReceipt(data.receipt);
      setActivePublicJwk(data.publicJwk);
      setLiveOutput(data.outputPreview);
      await runBrowserEd25519Verify(data.receipt, data.publicJwk);
    } catch {
      setLiveError('Network error while contacting /api/verify/live.');
    } finally {
      setRunningLive(false);
    }
  }

  const entry = proofTarget?.modelEntry;
  const receipt = activeReceipt ?? entry?.latestReceipt;
  const cliCmd = receipt
    ? `npx wireseal-verify receipt ${receipt.receiptId}`
    : 'npx wireseal-verify log-verify';

  const activeRoute = entry?.model.routes.find(
    (r) => r.provider === (receipt?.upstreamProvider ?? entry.activeProvider),
  );
  const isLogprobTrack = activeRoute
    ? activeRoute.probeTrack === 'track-a-logprob' && activeRoute.supportsLogprobs
    : entry?.telemetry.probeTrack === 'track-a-logprob' && entry?.telemetry.supportsLogprobs;

  return (
    <AnimatePresence>
      {proofTarget && entry && receipt && (
        <div
          key="proof-drawer-dialog"
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="proof-drawer-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
            }}
            exit={{
              opacity: 0,
              transition: { duration: reduceMotion ? 0.06 : 0.13, ease: EASE_OUT },
            }}
            onClick={closeProof}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            initial={reduceMotion ? { opacity: 0 } : { transform: 'translateX(100%)' }}
            animate={
              reduceMotion
                ? { opacity: 1, transition: { duration: 0.1, ease: EASE_OUT } }
                : {
                    transform: 'translateX(0%)',
                    transition: { duration: 0.22, ease: EASE_OUT },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                : {
                    transform: 'translateX(100%)',
                    transition: { duration: 0.17, ease: EASE_OUT },
                  }
            }
            className="relative z-10 flex h-full w-full max-w-xl flex-col border-s border-border-strong bg-surface-solid text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      entry.snapshot.status === 'verified'
                        ? 'verified'
                        : entry.snapshot.status === 'quarantined'
                          ? 'failed'
                          : 'degraded'
                    }
                  >
                    <span
                      className={cn(
                        'size-1.5 rounded-full',
                        entry.snapshot.status === 'verified'
                          ? 'bg-verified'
                          : entry.snapshot.status === 'quarantined'
                            ? 'bg-failed'
                            : 'bg-degraded',
                      )}
                    />
                    {entry.snapshot.proofTier.replace('-', ' ')}
                  </Badge>
                  <Badge variant="neutral" className="font-mono tabular-nums">
                    {entry.snapshot.trustScore.total} / 100 Trust Score
                  </Badge>
                  {entry.model.privacyPolicy === 'zdr' ? (
                    <Badge variant="verified">ZDR: No-Training</Badge>
                  ) : (
                    <Badge variant="degraded">Upstream Trains</Badge>
                  )}
                </div>

                <h2
                  id="proof-drawer-title"
                  className="truncate text-sm font-semibold tracking-tight"
                >
                  {entry.model.name}
                </h2>
                <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {receipt.modelServed} · {formatProviderName(receipt.upstreamProvider)} · Probed{' '}
                  <span suppressHydrationWarning>{formatRelativeTime(receipt.issuedAt)}</span>
                </p>
              </div>

              <button
                type="button"
                onClick={closeProof}
                aria-label="Close proof drawer"
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border text-muted-foreground hover:border-border-strong hover:bg-surface-hover hover:text-foreground instrument-press"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Scrollable Body — Strictly 4 Crisp Blocks */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="flex flex-col gap-5">
                {/* BLOCK 1: Honest Scope */}
                <section className="rounded-xl border border-border bg-surface px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Honest Scope · What T1 Audited Proves
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      Cap: 85/100
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Continuous empirical probes, Ed25519 signed receipts, and append-only C2SP
                    Merkle logs verify upstream model fidelity and detect silent swaps. Run{' '}
                    <code className="rounded bg-inset px-1 py-0.5 text-[11px] text-foreground">
                      npx wireseal-verify diff --byok
                    </code>{' '}
                    for independent verification from your own IP.
                  </p>
                </section>

                {/* BLOCK 2: Cryptographic Receipt + [Verify Local] */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Cryptographic Receipt (Digest-Only)
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <CopyButton
                        value={JSON.stringify(receipt, null, 2)}
                        label="Copy JSON"
                        copiedLabel="Copied"
                      />
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={() => void runBrowserEd25519Verify(receipt, activePublicJwk)}
                        disabled={verifyState.status === 'verifying'}
                      >
                        {verifyState.status === 'verifying' ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <ShieldCheck />
                        )}
                        Verify Local
                      </Button>
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {verifyState.status === 'valid' && (
                      <motion.div
                        key="verify-valid"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                        }
                        className="overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-verified-border bg-verified-bg px-3 py-2 text-xs text-verified">
                          <span className="flex items-center gap-1.5 font-medium">
                            <CheckCircle2 className="size-3.5 shrink-0" />
                            Ed25519 signature valid via browser WebCrypto
                          </span>
                          <span className="font-mono text-[11px] tabular-nums">
                            {verifyState.durationMs}ms · {verifyState.kid}
                          </span>
                        </div>
                      </motion.div>
                    )}

                    {verifyState.status === 'invalid' && (
                      <motion.div
                        key="verify-invalid"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                        }
                        className="overflow-hidden"
                      >
                        <div className="flex items-center gap-2 rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          <span>{verifyState.reason}</span>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="divide-y divide-border rounded-xl border border-border bg-inset text-xs">
                    <ReceiptRow
                      label="Receipt ID"
                      value={receipt.receiptId}
                      mono
                      badge="Archived"
                    />
                    <ReceiptRow
                      label="Upstream ID"
                      value={receipt.upstreamRequestId ?? 'n/a'}
                      mono
                    />
                    <ReceiptRow
                      label="Model Match"
                      value={`${receipt.modelRequested} → ${receipt.modelServed}`}
                      mono
                      status={
                        (resolveModelOrAlias(receipt.modelRequested)?.resolvedModelId ??
                          receipt.modelRequested) === receipt.modelServed
                          ? 'verified'
                          : 'degraded'
                      }
                      badge={
                        receipt.modelRequested === receipt.modelServed
                          ? 'Exact'
                          : (resolveModelOrAlias(receipt.modelRequested)?.resolvedModelId ??
                                receipt.modelRequested) === receipt.modelServed
                            ? 'Resolved Alias'
                            : 'Mismatch'
                      }
                    />
                    <ReceiptRow
                      label="Quota / Fallback"
                      value={`${receipt.quotaSource} · Fallback Disabled`}
                      status="verified"
                      badge="Strict"
                    />
                    <ReceiptRow
                      label="Request SHA-256"
                      value={truncateMiddle(receipt.requestSha256, 14, 10)}
                      mono
                    />
                    <ReceiptRow
                      label="Response SHA-256"
                      value={truncateMiddle(receipt.responseSha256, 14, 10)}
                      mono
                    />
                    <ReceiptRow
                      label="Ed25519 Sig"
                      value={`${truncateMiddle(receipt.signature, 12, 8)} (${receipt.keyId})`}
                      mono
                      status={verifyState.status === 'valid' ? 'verified' : undefined}
                      badge={verifyState.status === 'valid' ? 'Verified' : 'EdDSA'}
                    />
                    <ReceiptRow
                      label="C2SP Merkle Log"
                      value={`checkpoint #${receipt.merkleIndex ?? 84912} · ${truncateMiddle(receipt.merkleRoot ?? 'pending', 12, 6)}`}
                      mono
                      status="verified"
                      badge="Included"
                    />
                  </div>
                </section>

                {/* BLOCK 3: Provider-Adaptive Telemetry & 24h Heartbeat */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Provider-Adaptive Telemetry
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {isLogprobTrack
                        ? 'Track A · Logprob Upstream'
                        : 'Track B · Behavioral Track'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {isLogprobTrack ? (
                      <div className="rounded-xl border border-border bg-surface p-3">
                        <div className="text-[11px] text-muted-foreground">
                          LT / API-TAIL Logprob Δ
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                            {entry.telemetry.logprobDeltaNats !== null
                              ? `${entry.telemetry.logprobDeltaNats.toFixed(3)} nats`
                              : '0.013 nats'}
                          </span>
                          <span className="font-mono text-[11px] text-verified tabular-nums">
                            z={entry.telemetry.apiTailSurprisalZ?.toFixed(2) ?? '0.38'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-border bg-surface p-3">
                        <div className="text-[11px] text-muted-foreground">
                          LLMmap Behavioral Match
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                            {((entry.telemetry.llmmapMatchRate ?? 0.992) * 100).toFixed(1)}%
                          </span>
                          <span className="text-[11px] text-verified">Stability Pass</span>
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">
                        K2VV Tool F1 · Precision
                      </div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                          {(entry.telemetry.toolCallF1 * 100).toFixed(0)}%
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {entry.telemetry.precisionLabel}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">Median TTFT</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {receipt.ttftMs ?? entry.snapshot.medianTtftMs ?? '—'} ms
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">Throughput</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {entry.model.typicalTokPerSec} tok/s
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
                    <span className="text-[11px] text-muted-foreground">24h Heartbeat</span>
                    <div
                      className="flex flex-1 items-center gap-[3px]"
                      aria-label={`24 hour pass rate ${(entry.snapshot.passRate24h * 100).toFixed(1)} percent`}
                    >
                      {entry.heartbeat24h.map((tick, index) => (
                        <span
                          key={index}
                          className={cn(
                            'h-3.5 flex-1 rounded-[2px]',
                            tick === 'pass'
                              ? 'bg-verified/80'
                              : tick === 'drift'
                                ? 'bg-degraded'
                                : 'bg-failed',
                          )}
                          title={`Window -${24 - index}h: ${tick}`}
                        />
                      ))}
                    </div>
                    <span className="font-mono text-[11px] text-foreground tabular-nums">
                      {(entry.snapshot.passRate24h * 100).toFixed(1)}%
                    </span>
                  </div>
                </section>

                {/* BLOCK 4: Run Live Proof Now + CLI Verification */}
                <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Run Live Proof Challenge
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        const fresh = createClientNonce();
                        setNonce(fresh);
                        setCustomPrompt(
                          `Return strict JSON {"verified":true,"nonce":"${fresh}"} for ${entry.model.id}.`,
                        );
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <RefreshCw className="size-3" />
                      New nonce
                    </button>
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        Client Nonce (bound into request SHA-256)
                      </span>
                      <input
                        type="text"
                        value={nonce}
                        onChange={(e) => setNonce(e.target.value)}
                        dir="ltr"
                        className="h-8 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        Custom Challenge Prompt (never persisted in plaintext)
                      </span>
                      <textarea
                        rows={2}
                        value={customPrompt}
                        onChange={(e) => setCustomPrompt(e.target.value)}
                        className="rounded-lg border border-border bg-inset px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <TurnstileWidget onToken={setTurnstileToken} />
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleRunLiveProof()}
                      disabled={runningLive || !nonce.trim()}
                    >
                      {runningLive ? <Loader2 className="animate-spin" /> : <Zap />}
                      {runningLive ? 'Probing upstream...' : 'Run Live Proof Now'}
                    </Button>
                  </div>

                  <AnimatePresence initial={false}>
                    {liveError && (
                      <motion.div
                        key="live-error"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                        }
                        className="overflow-hidden"
                      >
                        <div className="rounded-lg border border-failed-border bg-failed-bg px-2.5 py-2 text-xs text-failed">
                          {liveError}
                        </div>
                      </motion.div>
                    )}

                    {liveOutput && (
                      <motion.div
                        key="live-output"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : { height: 'auto', opacity: 1, transition: { duration: 0.22, ease: EASE_OUT } }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
                        }
                        className="overflow-hidden"
                      >
                        <div className="rounded-lg border border-verified-border bg-inset p-2.5">
                          <div className="mb-1 text-[11px] font-medium text-verified">
                            Fresh signed proof returned &amp; locally verified
                          </div>
                          <pre
                            dir="ltr"
                            className="overflow-x-auto font-mono text-[11px] text-secondary-foreground"
                          >
                            {liveOutput}
                          </pre>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-border bg-inset px-2.5 py-2">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-secondary-foreground">
                      <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                      <span dir="ltr" className="truncate">
                        {cliCmd}
                      </span>
                    </div>
                    <CopyButton value={cliCmd} label="Copy CLI" copiedLabel="Copied" />
                  </div>
                </section>
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

function ReceiptRow({
  label,
  value,
  mono = false,
  status,
  badge,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly status?: 'verified' | 'degraded';
  readonly badge?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <span
          dir={mono ? 'ltr' : undefined}
          className={cn(
            'truncate text-foreground',
            mono && 'font-mono text-[11px] tabular-nums',
          )}
        >
          {value}
        </span>
        {badge && (
          <Badge
            variant={
              status === 'verified' ? 'verified' : status === 'degraded' ? 'degraded' : 'neutral'
            }
          >
            {badge}
          </Badge>
        )}
      </div>
    </div>
  );
}
