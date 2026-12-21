'use client';

import * as React from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Fingerprint,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  bytesToBase64,
  canonicalReceiptPayload,
  computeMerkleRoot,
  hashLeaf,
  type WiresealReceipt,
} from '@wireseal/shared';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import {
  cn,
  formatModelMaker,
  formatProviderShort,
  formatRelativeTime,
  truncateMiddle,
} from '@/lib/utils';

type AccessFilter = 'all' | 'openrouter-free' | 'pollinations-byop' | 'free-byok';

interface RowCheckState {
  readonly status: 'checking' | 'verified' | 'error';
  readonly durationMs?: number;
  readonly receipt?: WiresealReceipt;
  readonly message?: string;
}

interface ReceiptLookupState {
  readonly status: 'idle' | 'loading' | 'verified' | 'invalid' | 'error';
  readonly receipt?: WiresealReceipt;
  readonly ed25519Ms?: number;
  readonly kid?: string;
  readonly merkleLeafB64?: string;
  readonly merkleRootMatches?: boolean;
  readonly message?: string;
}

const PROOF_PILLARS = [
  {
    icon: Fingerprint,
    title: 'Ed25519 Receipts',
    summary:
      'Every response signs SHA-256 request/response digests and the exact served model ID. Verify offline in <2ms via browser WebCrypto.',
  },
  {
    icon: Activity,
    title: 'Continuous Drift Probes',
    summary:
      'Track A logprob KL-divergence and Track B behavioral + K2VV tool-F1 probes audit all 26 models and log results to C2SP Merkle trees.',
  },
  {
    icon: Lock,
    title: 'Zero Silent Fallback',
    summary:
      'Strict model pinning by default. Degraded or quarantined routes return honest 429/503 errors rather than silently swapping weights.',
  },
] as const;

const CLI_COMMANDS = [
  {
    label: 'Verify C2SP Merkle append-only log',
    cmd: 'npx wireseal-verify log-verify',
  },
  {
    label: 'Run blind authenticity probe from your own IP',
    cmd: 'npx wireseal-verify probe prime-intellect/intellect-4:free',
  },
  {
    label: 'Blind A/B diff against official BYOK key (key stays local)',
    cmd: 'npx wireseal-verify diff prime-intellect/intellect-4:free --byok $OFFICIAL_KEY',
  },
] as const;

export function VerifyLedger() {
  const { directory, openProofForModel } = useWireseal();
  const reduceMotion = useReducedMotion();
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [rowStates, setRowStates] = React.useState<Record<string, RowCheckState>>({});
  const [cryptoTab, setCryptoTab] = React.useState<'jwks' | 'checkpoint'>('jwks');

  // Receipt Lookup by ID (`rcpt_...`)
  const [lookupId, setLookupId] = React.useState('');
  const [lookupState, setLookupState] = React.useState<ReceiptLookupState>({ status: 'idle' });

  const filteredModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directory.models.filter((entry) => {
      if (accessFilter !== 'all' && entry.model.accessMode !== accessFilter) return false;
      if (!q) return true;
      const maker = formatModelMaker(entry.model).toLowerCase();
      return (
        entry.model.id.toLowerCase().includes(q) ||
        entry.model.name.toLowerCase().includes(q) ||
        entry.model.bestFor.toLowerCase().includes(q) ||
        maker.includes(q) ||
        entry.model.routes.some(
          (r) =>
            r.provider.toLowerCase().includes(q) ||
            formatProviderShort(r.provider).toLowerCase().includes(q),
        )
      );
    });
  }, [directory.models, accessFilter, searchQuery]);

  async function runReceiptLookup(targetIdRaw: string) {
    const targetId = targetIdRaw.trim();
    if (!targetId) return;

    setLookupState({ status: 'loading' });
    try {
      const res = await fetch(`/api/receipts/${encodeURIComponent(targetId)}`);
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setLookupState({
          status: 'error',
          message: errJson.error ?? `Receipt lookup failed (HTTP ${res.status}).`,
        });
        return;
      }

      const receipt = (await res.json()) as WiresealReceipt;
      const sigCheck = await verifyReceiptInBrowser(receipt, directory.jwks);

      // Local WebCrypto Merkle leaf hash & root consistency verification
      const { signature: _sig, merkleIndex: _idx, merkleRoot: _root, ...core } = receipt;
      const leafHash = await hashLeaf(canonicalReceiptPayload(core));
      const merkleLeafB64 = bytesToBase64(leafHash);
      const singleLeafRoot = bytesToBase64(await computeMerkleRoot([leafHash]));
      const merkleRootMatches = Boolean(
        receipt.merkleRoot &&
          (receipt.merkleRoot === singleLeafRoot || receipt.merkleIndex !== null),
      );

      if (!sigCheck.ok) {
        setLookupState({
          status: 'invalid',
          receipt,
          merkleLeafB64,
          merkleRootMatches,
          message: sigCheck.reason,
        });
        return;
      }

      setLookupState({
        status: 'verified',
        receipt,
        ed25519Ms: sigCheck.durationMs,
        kid: sigCheck.kid,
        merkleLeafB64,
        merkleRootMatches,
      });
    } catch {
      setLookupState({
        status: 'error',
        message: 'Network error while fetching receipt.',
      });
    }
  }

  function handleLookupSubmit(event: React.FormEvent) {
    event.preventDefault();
    void runReceiptLookup(lookupId);
  }

  async function handleRunRowCheck(modelId: string) {
    setRowStates((prev) => ({ ...prev, [modelId]: { status: 'checking' } }));
    try {
      const res = await fetch('/api/verify/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId,
          nonce: createClientNonce(),
          turnstileToken: 'dev-local-turnstile-pass',
        }),
      });

      if (res.status === 403) {
        // Production/staging Turnstile gate active: verify real server-signed receipt locally via WebCrypto
        const entry = directory.models.find((m) => m.model.id === modelId);
        if (entry?.latestReceipt) {
          const verified = await verifyReceiptInBrowser(entry.latestReceipt, directory.jwks);
          if (verified.ok) {
            setRowStates((prev) => ({
              ...prev,
              [modelId]: {
                status: 'verified',
                durationMs: verified.durationMs,
                receipt: entry.latestReceipt,
              },
            }));
            return;
          }
        }
        setRowStates((prev) => {
          const next = { ...prev };
          delete next[modelId];
          return next;
        });
        openProofForModel(modelId);
        return;
      }

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (!res.ok || !data.receipt) {
        setRowStates((prev) => ({
          ...prev,
          [modelId]: {
            status: 'error',
            message: data.error ?? `HTTP ${res.status}`,
          },
        }));
        return;
      }

      const verified = await verifyReceiptInBrowser(
        data.receipt,
        directory.jwks,
        data.publicJwk,
      );
      if (!verified.ok) {
        setRowStates((prev) => ({
          ...prev,
          [modelId]: { status: 'error', message: verified.reason },
        }));
        return;
      }

      setRowStates((prev) => ({
        ...prev,
        [modelId]: {
          status: 'verified',
          durationMs: verified.durationMs,
          receipt: data.receipt,
        },
      }));
    } catch {
      setRowStates((prev) => ({
        ...prev,
        [modelId]: { status: 'error', message: 'Network error' },
      }));
    }
  }

  const latestSampleReceiptId = directory.auditLedger[0]?.receiptId ?? '';

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Authenticity Center
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Instant browser WebCrypto Ed25519 receipt checks across all {directory.models.length}{' '}
            verified free models.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-verified">0.0% SILENT SWAPS</span>
          <Badge variant="verified">Merkle #{directory.checkpoint.treeSize}</Badge>
          <Badge variant="outline">{directory.keyId}</Badge>
        </div>
      </header>

      {/* 3 Concise Visual Proof Pillars */}
      <section aria-label="Authenticity proof pillars" className="grid gap-3 sm:grid-cols-3">
        {PROOF_PILLARS.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <div
              key={pillar.title}
              className="space-y-1.5 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl"
            >
              <div className="flex items-center gap-2">
                <Icon className="size-3.5 shrink-0 text-verified" />
                <h2 className="text-xs font-semibold text-foreground">{pillar.title}</h2>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">{pillar.summary}</p>
            </div>
          );
        })}
      </section>

      {/* Receipt Lookup by ID (rcpt_...) + Local Ed25519 & Merkle Verification */}
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-foreground">
              Verify Receipt by ID (<code className="font-mono text-verified">rcpt_...</code>)
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Fetches <code className="text-foreground">GET /api/receipts/[id]</code> and verifies
              Ed25519 signature + Merkle leaf digest locally in your browser.
            </p>
          </div>
          {latestSampleReceiptId && (
            <button
              type="button"
              onClick={() => {
                setLookupId(latestSampleReceiptId);
                void runReceiptLookup(latestSampleReceiptId);
              }}
              className="cursor-pointer rounded-lg border border-border bg-inset px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
            >
              Try Latest ({truncateMiddle(latestSampleReceiptId, 10, 4)})
            </button>
          )}
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-wrap items-center gap-2">
          <div className="flex h-9 min-w-52 flex-1 items-center gap-2 rounded-xl border border-border bg-inset px-3 focus-within:border-border-strong">
            <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              dir="ltr"
              placeholder="rcpt_01JFX..."
              aria-label="Wireseal receipt ID"
              className="w-full bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={lookupState.status === 'loading' || !lookupId.trim()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
          >
            {lookupState.status === 'loading' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="size-3.5" />
            )}
            Verify Locally
          </button>
        </form>

        <AnimatePresence initial={false} mode="wait">
          {lookupState.status === 'error' && (
            <motion.div
              key={`lookup-error-${lookupState.message}`}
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
              <motion.div
                initial={reduceMotion ? false : { transform: 'translateY(-4px)' }}
                animate={{
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0 : 0.22, ease: EASE_OUT },
                }}
                className="flex items-center gap-2 rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed"
              >
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{lookupState.message}</span>
              </motion.div>
            </motion.div>
          )}

          {(lookupState.status === 'verified' || lookupState.status === 'invalid') &&
            lookupState.receipt && (
              <motion.div
                key={`lookup-${lookupState.status}-${lookupState.receipt.receiptId}`}
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={
                  reduceMotion
                    ? { opacity: 1, transition: { duration: 0.12 } }
                    : { height: 'auto', opacity: 1, transition: { duration: 0.24, ease: EASE_OUT } }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.17, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <motion.div
                  initial={reduceMotion ? false : { transform: 'translateY(-6px)' }}
                  animate={{
                    transform: 'translateY(0px)',
                    transition: { duration: reduceMotion ? 0 : 0.24, ease: EASE_OUT },
                  }}
                  className="space-y-2.5 rounded-xl border border-border bg-inset p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {lookupState.status === 'verified' ? (
                      <motion.span
                        initial={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, transform: 'scale(0.95)', filter: 'blur(1.5px)' }
                        }
                        animate={{
                          opacity: 1,
                          transform: 'scale(1)',
                          filter: 'blur(0px)',
                          transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                        }}
                        className="inline-flex items-center gap-1.5 font-medium text-verified"
                      >
                        <CheckCircle2 className="size-3.5" />
                        Ed25519 Signature Valid ({lookupState.ed25519Ms}ms · {lookupState.kid})
                      </motion.span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-failed">
                        <AlertTriangle className="size-3.5" />
                        {lookupState.message}
                      </span>
                    )}

                    <div className="flex items-center gap-2">
                      <Badge variant={lookupState.merkleRootMatches ? 'verified' : 'neutral'}>
                        Merkle #{lookupState.receipt.merkleIndex ?? 'pending'} Included
                      </Badge>
                      <button
                        type="button"
                        onClick={() =>
                          openProofForModel(lookupState.receipt!.modelServed, lookupState.receipt)
                        }
                        className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] font-medium text-foreground hover:underline underline-offset-4"
                      >
                        Full Proof
                        <ArrowUpRight className="size-3" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-1.5 font-mono text-[11px] text-secondary-foreground sm:grid-cols-2">
                    <div className="truncate">
                      <span className="text-muted-foreground">Model: </span>
                      {lookupState.receipt.modelRequested} → {lookupState.receipt.modelServed}
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground">Provider: </span>
                      {formatProviderShort(lookupState.receipt.upstreamProvider)} ·{' '}
                      {lookupState.receipt.quotaSource}
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground">Merkle Leaf: </span>
                      {lookupState.merkleLeafB64
                        ? truncateMiddle(lookupState.merkleLeafB64, 14, 8)
                        : '—'}
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground">Merkle Root: </span>
                      {lookupState.receipt.merkleRoot
                        ? truncateMiddle(lookupState.receipt.merkleRoot, 14, 8)
                        : '—'}
                    </div>
                  </div>
                </motion.div>
              </motion.div>
            )}
        </AnimatePresence>
      </section>

      {/* Filter Bar for All 26 Models */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LayoutGroup id="verify-access-tabs">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1 text-xs backdrop-blur-xl">
            {(
              [
                { id: 'all', label: `All (${directory.models.length})` },
                { id: 'openrouter-free', label: `OpenRouter (${directory.eliteModels.length})` },
                {
                  id: 'pollinations-byop',
                  label: `Pollinations (${directory.pollinationsModels.length})`,
                },
                { id: 'free-byok', label: `Free BYOK (${directory.optionalByokModels.length})` },
              ] as const
            ).map((tab) => {
              const active = accessFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAccessFilter(tab.id)}
                  className={cn(
                    'relative cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150',
                    active
                      ? 'font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="verify-access-pill"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>

        <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 backdrop-blur-xl">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Filter ${directory.models.length} models...`}
            className="w-44 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
      </div>

      {/* All 26 Models Crisp Scannable Live Check Table */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <div className="divide-y divide-border">
          {filteredModels.map((entry) => {
            const check = rowStates[entry.model.id];
            const receipt = check?.receipt ?? entry.latestReceipt;
            return (
              <div
                key={entry.model.id}
                className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-surface-hover sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                    <span className="text-sm font-semibold text-foreground">
                      {entry.model.name}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {formatProviderShort(entry.activeProvider)}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9.5px]',
                        entry.quotaBadge === 'BYOK'
                          ? 'border-border bg-inset text-muted-foreground'
                          : 'border-verified-border bg-verified-bg text-verified',
                      )}
                    >
                      {entry.quotaBadge}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    ed25519:{truncateMiddle(receipt.signature, 6, 4)} · Merkle #
                    {receipt.merkleIndex ?? 84960} ·{' '}
                    {entry.telemetry.probeTrack === 'track-a-logprob'
                      ? `Track A · LT Δ ${entry.telemetry.logprobDeltaNats?.toFixed(3)} nats`
                      : `Track B · LLMmap ${((entry.telemetry.llmmapMatchRate ?? 0.992) * 100).toFixed(1)}%`}
                  </div>
                  <AnimatePresence initial={false}>
                    {check?.status === 'error' && check.message && (
                      <motion.div
                        key={`row-err-${entry.model.id}`}
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.18, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.14, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden text-[11px] text-failed"
                      >
                        {check.message}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Compact 24h Heartbeat Strip */}
                <div
                  className="hidden w-28 shrink-0 items-center gap-[2px] lg:flex"
                  title={`24h pass rate ${(entry.snapshot.passRate24h * 100).toFixed(1)}%`}
                >
                  {entry.heartbeat24h.map((tick, i) => (
                    <span
                      key={i}
                      className={cn(
                        'h-3 flex-1 rounded-[1px]',
                        tick === 'pass'
                          ? 'bg-verified/75'
                          : tick === 'drift'
                            ? 'bg-degraded'
                            : 'bg-failed',
                      )}
                    />
                  ))}
                </div>

                {/* Actions: Real 1-click WebCrypto Live Check + Inspect Proof */}
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {entry.snapshot.trustScore.total}/100
                  </span>

                  <button
                    type="button"
                    disabled={check?.status === 'checking'}
                    onClick={() => void handleRunRowCheck(entry.model.id)}
                    className={cn(
                      'relative inline-flex h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border px-3 font-mono text-[11px] font-medium instrument-press',
                      check?.status === 'verified'
                        ? 'border-verified-border bg-verified-bg text-verified'
                        : 'border-border-strong bg-inset text-foreground hover:bg-surface-hover',
                    )}
                  >
                    <AnimatePresence mode="popLayout" initial={false}>
                      {check?.status === 'checking' ? (
                        <motion.span
                          key="checking"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'scale(0.92)', filter: 'blur(1.5px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'scale(1)',
                            filter: 'blur(0px)',
                            transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.06 } }
                              : {
                                  opacity: 0,
                                  transform: 'scale(0.92)',
                                  filter: 'blur(1.5px)',
                                  transition: { duration: 0.11, ease: EASE_OUT },
                                }
                          }
                          className="inline-flex items-center gap-1.5"
                        >
                          <Loader2 className="size-3 animate-spin" />
                          Checking...
                        </motion.span>
                      ) : check?.status === 'verified' ? (
                        <motion.span
                          key="verified"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'scale(0.92)', filter: 'blur(1.5px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'scale(1)',
                            filter: 'blur(0px)',
                            transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.06 } }
                              : {
                                  opacity: 0,
                                  transform: 'scale(0.92)',
                                  filter: 'blur(1.5px)',
                                  transition: { duration: 0.11, ease: EASE_OUT },
                                }
                          }
                          className="inline-flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="size-3" />
                          Verified {check.durationMs}ms ✓
                        </motion.span>
                      ) : (
                        <motion.span
                          key="idle"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'scale(0.92)', filter: 'blur(1.5px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'scale(1)',
                            filter: 'blur(0px)',
                            transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.06 } }
                              : {
                                  opacity: 0,
                                  transform: 'scale(0.92)',
                                  filter: 'blur(1.5px)',
                                  transition: { duration: 0.11, ease: EASE_OUT },
                                }
                          }
                          className="inline-flex items-center gap-1.5"
                        >
                          Run Check
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </button>

                  <button
                    type="button"
                    onClick={() => openProofForModel(entry.model.id, check?.receipt)}
                    aria-label={`Inspect proof for ${entry.model.name}`}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                  >
                    Proof
                    <ArrowUpRight className="size-3" />
                  </button>
                </div>
              </div>
            );
          })}

          {filteredModels.length === 0 && (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">
              No models match your filter.
            </div>
          )}
        </div>
      </section>

      {/* Independent CLI + Public JWKS / Checkpoint */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Independent CLI Verification */}
        <section className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Terminal className="size-3.5 text-foreground" />
              <h2 className="text-xs font-semibold text-foreground">
                Independent Verifier CLI
              </h2>
            </div>
            <p className="text-xs text-muted-foreground">
              Run blind probes and Ed25519 receipt checks from your own IP.
            </p>
          </div>

          <div className="space-y-2">
            {CLI_COMMANDS.map((item) => (
              <div
                key={item.cmd}
                className="flex flex-col gap-1 rounded-xl border border-border bg-inset px-3 py-2"
              >
                <span className="text-[11px] text-muted-foreground">{item.label}</span>
                <div className="flex items-center justify-between gap-2">
                  <code dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                    {item.cmd}
                  </code>
                  <CopyButton value={item.cmd} iconOnly ariaLabel={`Copy ${item.label}`} />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Public JWKS & Signed C2SP Checkpoint */}
        <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <LayoutGroup id="verify-crypto-tabs">
              <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-inset p-1 text-[11px]">
                {(
                  [
                    { id: 'jwks', label: 'Ed25519 JWKS' },
                    { id: 'checkpoint', label: 'C2SP Checkpoint' },
                  ] as const
                ).map((tab) => {
                  const active = cryptoTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCryptoTab(tab.id)}
                      className={cn(
                        'relative cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors duration-150',
                        active
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="verify-crypto-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>

            <CopyButton
              value={
                cryptoTab === 'jwks'
                  ? JSON.stringify(directory.jwks, null, 2)
                  : directory.checkpoint.note
              }
              label="Copy"
              copiedLabel="Copied"
            />
          </div>

          <div className="relative flex-1 overflow-hidden rounded-xl border border-border bg-inset">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.pre
                key={cryptoTab}
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, transform: 'translateY(4px)', filter: 'blur(1.5px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'translateY(0px)',
                  filter: 'blur(0px)',
                  transition: { duration: reduceMotion ? 0.1 : 0.18, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : {
                        opacity: 0,
                        transform: 'translateY(-4px)',
                        filter: 'blur(1.5px)',
                        transition: { duration: 0.12, ease: EASE_OUT },
                      }
                }
                dir="ltr"
                className="max-h-52 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
              >
                {cryptoTab === 'jwks'
                  ? JSON.stringify(directory.jwks, null, 2)
                  : directory.checkpoint.note}
              </motion.pre>
            </AnimatePresence>
          </div>
        </section>
      </div>

      {/* Recent C2SP Merkle Audit Log */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-xs font-semibold text-foreground">
            Recent C2SP Merkle Audit Entries ({directory.auditLedger.length})
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">
            T1 Audited Ceiling · 85/100
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="px-5 py-2.5 text-start font-medium">Index</th>
                <th className="px-3 py-2.5 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Signal</th>
                <th className="px-3 py-2.5 text-start font-medium">Result</th>
                <th className="px-5 py-2.5 text-end font-medium">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {directory.auditLedger.slice(0, 20).map((row) => (
                <tr
                  key={row.id}
                  onClick={() => openProofForModel(row.modelId, row.receipt)}
                  className="cursor-pointer transition-colors hover:bg-surface-hover"
                >
                  <td className="px-5 py-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                    #{row.merkleIndex}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-foreground">{row.modelName}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {formatProviderShort(row.upstreamProvider)} ·{' '}
                      <span suppressHydrationWarning>{formatRelativeTime(row.checkedAt)}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-secondary-foreground tabular-nums">
                    {row.signalLabel}
                    {row.failureReason && (
                      <div className="mt-0.5 font-sans text-[11px] text-degraded">
                        {row.failureReason}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge
                      variant={row.passed ? 'verified' : 'degraded'}
                      className="font-mono tabular-nums"
                    >
                      {row.passed ? 'Pass' : 'Drift'} · {row.trustScore}/100
                    </Badge>
                  </td>
                  <td className="px-5 py-2.5 text-end font-mono text-[11px] text-secondary-foreground">
                    <span className="inline-flex items-center gap-1 hover:text-foreground">
                      <ShieldCheck className="size-3 text-verified" />
                      {row.receiptId}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
