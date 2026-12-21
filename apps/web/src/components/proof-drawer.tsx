'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import type { Ed25519PublicJwk } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
  type BrowserMerkleVerifyResult,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { CopyButton } from './copy-button';
import { EASE_OUT } from '@/lib/motion';
import { useI18n } from '@/lib/i18n/context';
import {
  cn,
  formatProviderName,
  formatProviderShort,
  formatRelativeTime,
  getModelDirectOAuthStart,
  truncateMiddle,
} from '@/lib/utils';

type LocalVerifyState =
  | { status: 'idle' }
  | { status: 'verifying' }
  | {
      status: 'valid';
      durationMs: number;
      kid: string;
      merkle: BrowserMerkleVerifyResult;
    }
  | { status: 'invalid'; reason: string };

function formatVerificationStateLabel(state: string): string {
  switch (state) {
    case 'challenge-verified':
      return 'Challenge-Verified';
    case 'traffic-observed':
      return 'Traffic-Observed';
    case 'offline':
      return 'Upstream Offline';
    default:
      return 'Catalog Live';
  }
}

export function ProofDrawer() {
  const { proofTarget, closeProof, directory, onReceiptMinted } = useWireseal();
  const { isRtl } = useI18n();
  const reduceMotion = useReducedMotion();
  const drawerRef = React.useRef<HTMLElement | null>(null);

  useDialogFocusTrap(drawerRef, Boolean(proofTarget));

  const [activeReceipt, setActiveReceipt] = React.useState<WiresealReceipt | null>(null);
  const [activePublicJwk, setActivePublicJwk] = React.useState<Ed25519PublicJwk | undefined>(
    undefined,
  );
  const [verifyState, setVerifyState] = React.useState<LocalVerifyState>({ status: 'idle' });
  const [nonce, setNonce] = React.useState<string>(() => createClientNonce());
  const [customPrompt, setCustomPrompt] = React.useState<string>('');
  const [ephemeralProviderKey, setEphemeralProviderKey] = React.useState<string>('');
  const [runningLive, setRunningLive] = React.useState(false);
  const [liveError, setLiveError] = React.useState<string | null>(null);
  const [missingCredError, setMissingCredError] = React.useState(false);
  const [liveOutput, setLiveOutput] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!proofTarget) return;
    setActiveReceipt(proofTarget.overrideReceipt ?? proofTarget.modelEntry.latestReceipt);
    setActivePublicJwk(undefined);
    setVerifyState({ status: 'idle' });
    setLiveError(null);
    setMissingCredError(false);
    setLiveOutput(null);
    setEphemeralProviderKey('');
    const freshNonce = createClientNonce();
    setNonce(freshNonce);
    setCustomPrompt(
      `Return strict JSON {"verified":true,"nonce":"${freshNonce}"} for ${proofTarget.modelEntry.model.id}.`,
    );
  }, [proofTarget]);

  const runBrowserEd25519Verify = React.useCallback(
    async (receiptToVerify: WiresealReceipt, preferredJwk?: Ed25519PublicJwk) => {
      setVerifyState({ status: 'verifying' });
      const [sigResult, merkleResult] = await Promise.all([
        verifyReceiptInBrowser(receiptToVerify, directory.jwks, preferredJwk),
        verifyReceiptMerkleInclusionInBrowser(receiptToVerify, directory.jwks, preferredJwk),
      ]);
      if (sigResult.ok) {
        setVerifyState({
          status: 'valid',
          durationMs: sigResult.durationMs,
          kid: sigResult.kid,
          merkle: merkleResult,
        });
      } else {
        setVerifyState({ status: 'invalid', reason: sigResult.reason });
      }
    },
    [directory.jwks],
  );

  async function handleRunLiveProof() {
    if (!proofTarget) return;
    setRunningLive(true);
    setLiveError(null);
    setMissingCredError(false);
    try {
      const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      const trimmedKey = ephemeralProviderKey.trim();
      if (trimmedKey) {
        reqHeaders[WIRESEAL_HEADERS.PROVIDER_KEY] = trimmedKey;
      }

      const res = await fetch('/api/verify/live', {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          modelId: proofTarget.modelEntry.model.id,
          prompt: customPrompt.trim() || undefined,
          nonce,
        }),
      });

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (!res.ok || !data.receipt) {
        if (data.code === 'missing_user_credential') {
          setMissingCredError(true);
        }
        setLiveError(data.error ?? `Live proof challenge failed (HTTP ${res.status}).`);
        return;
      }

      setActiveReceipt(data.receipt);
      setActivePublicJwk(data.publicJwk);
      onReceiptMinted(proofTarget.modelEntry.model.id, data.receipt);
      setLiveOutput(data.outputPreview || JSON.stringify(data.telemetry ?? { passed: data.passed }, null, 2));
      await runBrowserEd25519Verify(data.receipt, data.publicJwk);
    } catch {
      setLiveError('Network error while contacting /api/verify/live.');
    } finally {
      setRunningLive(false);
    }
  }

  const entry = proofTarget?.modelEntry;
  const receipt = activeReceipt ?? entry?.latestReceipt ?? null;
  const cliCmd = receipt
    ? `npx wireseal-verify receipt ${receipt.receiptId}`
    : entry
      ? `npx wireseal-verify diff ${entry.model.id} --provider ${entry.activeProvider} --byok $OFFICIAL_KEY`
      : 'npx wireseal-verify log-verify';

  const activeRoute = entry?.model.routes.find(
    (r) => r.provider === (receipt?.upstreamProvider ?? entry.activeProvider),
  );
  const isLogprobTrack = activeRoute
    ? activeRoute.probeTrack === 'track-a-logprob' && activeRoute.supportsLogprobs
    : entry?.model.probeTrack === 'track-a-logprob' && entry?.model.supportsLogprobs;

  const directOAuth = entry ? getModelDirectOAuthStart(entry.model) : null;
  const primaryProvider = entry?.activeProvider ?? 'openrouter';
  const setupHref = entry
    ? `/keys?provider=${encodeURIComponent(primaryProvider)}&model=${encodeURIComponent(entry.model.id)}`
    : '/keys';

  return (
    <AnimatePresence>
      {proofTarget && entry && (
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
            ref={drawerRef}
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { transform: isRtl ? 'translateX(-100%)' : 'translateX(100%)' }
            }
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
                    transform: isRtl ? 'translateX(-100%)' : 'translateX(100%)',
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
                      !entry.liveAvailable || entry.verificationState === 'offline'
                        ? 'failed'
                        : entry.verificationState === 'challenge-verified'
                          ? 'verified'
                          : entry.verificationState === 'traffic-observed'
                            ? 'verified'
                            : 'neutral'
                    }
                  >
                    <span
                      className={cn(
                        'size-1.5 rounded-full',
                        !entry.liveAvailable || entry.verificationState === 'offline'
                          ? 'bg-failed'
                          : entry.verificationState === 'catalog-live'
                            ? 'bg-muted-foreground'
                            : 'bg-verified',
                      )}
                    />
                    {formatVerificationStateLabel(entry.verificationState)}
                  </Badge>

                  {entry.trustScore ? (
                    <Badge variant="neutral" className="font-mono tabular-nums">
                      {entry.trustScore.total} / 100 Trust Score
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="font-mono tabular-nums">
                      {entry.passive.observedCalls24h} calls (24h)
                    </Badge>
                  )}

                  {entry.model.routes.some((r) => r.privacyPolicy === 'zdr') ? (
                    <Badge variant="verified">ZDR Route</Badge>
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
                  {receipt ? receipt.modelServed : entry.model.id} ·{' '}
                  {formatProviderName(receipt?.upstreamProvider ?? entry.activeProvider)} ·{' '}
                  {receipt ? (
                    <>
                      Signed{' '}
                      <span suppressHydrationWarning>{formatRelativeTime(receipt.issuedAt)}</span>
                    </>
                  ) : (
                    <span>No persisted receipt yet</span>
                  )}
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
                {/* BLOCK 1: Honest V3.0 Scope */}
                <section className="rounded-xl border border-border bg-surface px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Honest Scope · Zero Synthetic Proofs
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      $0 Operator Spend
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Wireseal never fabricates receipts or scores. Every receipt below is signed by
                    the Gateway or Verifier from real upstream traffic or a caller-triggered BYOK
                    challenge, pinned to origin, checked for Anti-StealC tool safety, and compacted
                    into C2SP Merkle tiles every 15m. Run{' '}
                    <code className="rounded bg-inset px-1 py-0.5 text-[11px] text-foreground">
                      npx wireseal-verify diff {entry.model.id} --provider {entry.activeProvider}{' '}
                      --byok $KEY
                    </code>{' '}
                    from your own IP for independent A/B verification.
                  </p>
                </section>

                {/* BLOCK 2: Real Persisted Cryptographic Receipt + [Verify Local] */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Cryptographic Receipt (Digest-Only)
                    </h3>
                    {receipt && (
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
                    )}
                  </div>

                  {!receipt ? (
                    <div className="rounded-xl border border-dashed border-border bg-inset px-4 py-4 text-xs text-muted-foreground">
                      No persisted receipt exists yet for{' '}
                      <span className="font-mono text-foreground">{entry.model.id}</span>. Run a
                      real BYOK challenge below using your connected free provider (or one-time{' '}
                      <code className="text-foreground">X-Provider-Key</code>) to mint &amp; verify
                      a live Ed25519 receipt right now.
                    </div>
                  ) : (
                    <>
                      <AnimatePresence initial={false}>
                        {verifyState.status === 'valid' && (
                          <motion.div
                            key="verify-valid"
                            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            animate={
                              reduceMotion
                                ? { opacity: 1, transition: { duration: 0.1 } }
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transition: { duration: 0.2, ease: EASE_OUT },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.08 } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: { duration: 0.15, ease: EASE_OUT },
                                  }
                            }
                            className="overflow-hidden"
                          >
                            <div className="space-y-1.5 rounded-xl border border-verified-border bg-verified-bg px-3 py-2 text-xs text-verified">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 font-medium">
                                  <CheckCircle2 className="size-3.5 shrink-0" />
                                  Ed25519 signature valid via browser WebCrypto
                                </span>
                                <span className="font-mono text-[11px] tabular-nums">
                                  {verifyState.durationMs}ms · {verifyState.kid}
                                </span>
                              </div>
                              <div className="font-mono text-[10.5px] opacity-90">
                                {verifyState.merkle.status === 'verified'
                                  ? `RFC 6962 Tile Inclusion Verified · Leaf #${verifyState.merkle.merkleIndex}/${verifyState.merkle.treeSize} (depth ${verifyState.merkle.proofDepth})`
                                  : verifyState.merkle.reason}
                              </div>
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
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transition: { duration: 0.2, ease: EASE_OUT },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.08 } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: { duration: 0.15, ease: EASE_OUT },
                                  }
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
                          badge="Persisted"
                        />
                        {receipt.upstreamOrigin && (
                          <ReceiptRow
                            label="Pinned Origin"
                            value={receipt.upstreamOrigin}
                            mono
                            status="verified"
                            badge="Pinned"
                          />
                        )}
                        <ReceiptRow
                          label="Model Match"
                          value={`${receipt.upstreamModelRequested ?? receipt.modelRequested} → ${receipt.upstreamModelReturned ?? receipt.modelServed}`}
                          mono
                          status={
                            receipt.silentSwapDetected
                              ? 'failed'
                              : isValidReceiptModelMatch(receipt).ok
                                ? 'verified'
                                : 'degraded'
                          }
                          badge={
                            receipt.silentSwapDetected
                              ? 'Silent Swap'
                              : !isValidReceiptModelMatch(receipt).ok
                                ? 'Mismatch'
                                : receipt.modelRequested === receipt.modelServed
                                  ? 'Exact'
                                  : 'Matched'
                          }
                        />
                        {receipt.toolCallSafety && (
                          <ReceiptRow
                            label="Tool Safety"
                            value={receipt.toolCallSafety}
                            mono
                            status={
                              receipt.toolCallSafety === 'blocked-undeclared'
                                ? 'failed'
                                : receipt.toolCallSafety === 'malformed-json'
                                  ? 'degraded'
                                  : 'verified'
                            }
                            badge={
                              receipt.toolCallSafety === 'blocked-undeclared'
                                ? 'Blocked'
                                : receipt.toolCallSafety === 'malformed-json'
                                  ? 'Malformed'
                                  : 'Anti-StealC'
                            }
                          />
                        )}
                        <ReceiptRow
                          label="Privacy & Failover"
                          value={`${receipt.zdrEnforced ? 'ZDR-Only' : receipt.privacyPolicy ?? 'Standard'} · ${receipt.failoverCount ?? 0} failover${(receipt.failoverCount ?? 0) === 1 ? '' : 's'}${
                            receipt.attemptedProviders && receipt.attemptedProviders.length > 0
                              ? ` (${receipt.attemptedProviders.map(formatProviderShort).join(' → ')})`
                              : ''
                          }`}
                          status={receipt.zdrEnforced ? 'verified' : undefined}
                          badge={receipt.zdrEnforced ? 'ZDR' : receipt.quotaSource}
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
                          value={
                            receipt.merkleIndex !== null && receipt.merkleIndex !== undefined
                              ? `leaf #${receipt.merkleIndex} · ${truncateMiddle(receipt.merkleRoot ?? 'compacted', 12, 6)}`
                              : 'Pending 15m C2SP compaction'
                          }
                          mono
                          status={
                            verifyState.status === 'valid' && verifyState.merkle.status === 'verified'
                              ? 'verified'
                              : undefined
                          }
                          badge={
                            verifyState.status === 'valid' && verifyState.merkle.status === 'verified'
                              ? 'Tile Proven'
                              : receipt.merkleIndex !== null && receipt.merkleIndex !== undefined
                                ? 'Compacted'
                                : 'Queued'
                          }
                        />
                      </div>
                    </>
                  )}
                </section>

                {/* BLOCK 3: Real 24h Passive Telemetry & OpenRouter Quantization */}
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Observed 24h Telemetry &amp; Quantization
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {isLogprobTrack ? 'Track A · Logprob Capable' : 'Track B · Behavioral/Tool'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">24h Observed Calls</div>
                      <div dir="ltr" className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                          {entry.passive.observedCalls24h}
                        </span>
                        <span className="font-mono text-[11px] text-verified tabular-nums">
                          {entry.passive.modelMatchPct !== null
                            ? `${entry.passive.modelMatchPct}% match`
                            : '0 swaps'}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">
                        Observed p50 TTFT / Speed
                      </div>
                      <div
                        dir="ltr"
                        className="mt-1 flex items-baseline gap-2 font-mono text-sm font-semibold text-foreground tabular-nums"
                      >
                        <span>
                          {entry.passive.p50TtftMs !== null
                            ? `${Math.round(entry.passive.p50TtftMs)}ms`
                            : '—'}
                        </span>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          {entry.passive.p50TokPerSec !== null
                            ? `${Math.round(entry.passive.p50TokPerSec)} t/s`
                            : `~${entry.model.typicalTokPerSec} t/s ref`}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">Tool-Call Safety</div>
                      <div
                        dir="ltr"
                        className="mt-1 flex items-baseline gap-2 font-mono text-sm font-semibold text-foreground tabular-nums"
                      >
                        <span>
                          {entry.passive.toolSafetyPct !== null
                            ? `${entry.passive.toolSafetyPct}%`
                            : '—'}
                        </span>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          {entry.passive.toolBlockCount24h} blocked
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-surface p-3">
                      <div className="text-[11px] text-muted-foreground">
                        Endpoint Quantization
                      </div>
                      <div
                        dir="ltr"
                        className="mt-1 font-mono text-xs font-semibold text-foreground tabular-nums"
                      >
                        {entry.quantization
                          ? `FP8+ ${Math.round(entry.quantization.fp8PlusPct)}% · 4-bit ${Math.round(entry.quantization.fourBitPct)}%`
                          : 'Not reported'}
                      </div>
                    </div>
                  </div>
                </section>

                {/* BLOCK 4: Run Real BYOK Challenge + CLI Verification */}
                <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-foreground">
                        Run Real BYOK Challenge
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        Uses your connected free provider vault key automatically, or pass a
                        one-time RAM-only key below.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const fresh = createClientNonce();
                        setNonce(fresh);
                        setCustomPrompt(
                          `Return strict JSON {"verified":true,"nonce":"${fresh}"} for ${entry.model.id}.`,
                        );
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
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
                        className="h-8 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-muted-foreground">
                        Optional Ephemeral X-Provider-Key (RAM-only, never stored)
                      </span>
                      <input
                        type="password"
                        value={ephemeralProviderKey}
                        onChange={(e) => setEphemeralProviderKey(e.target.value)}
                        dir="ltr"
                        placeholder="Leave blank if connected in /keys · or paste free provider key"
                        className="h-8 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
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
                        className="rounded-lg border border-border bg-inset px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      Routes: {entry.model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')}
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleRunLiveProof()}
                      disabled={runningLive || !nonce.trim()}
                    >
                      {runningLive ? <Loader2 className="animate-spin" /> : <Zap />}
                      {runningLive ? 'Probing upstream...' : 'Run Real BYOK Challenge'}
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
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.2, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.15, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <div className="space-y-2 rounded-lg border border-failed-border bg-failed-bg px-3 py-2.5 text-xs text-failed">
                          <p>{liveError}</p>
                          {missingCredError && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {directOAuth ? (
                                <a
                                  href={directOAuth.startPath}
                                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                                >
                                  <Zap className="size-3" />
                                  Connect {directOAuth.providerName} Free (1-Click)
                                  <ArrowRight className="size-3 rtl:rotate-180" />
                                </a>
                              ) : (
                                <Link
                                  href={setupHref}
                                  onClick={closeProof}
                                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                                >
                                  <KeyRound className="size-3" />
                                  Connect Free {formatProviderName(primaryProvider)} Key
                                  <ArrowRight className="size-3 rtl:rotate-180" />
                                </Link>
                              )}
                            </div>
                          )}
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
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.22, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.16, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <div className="rounded-lg border border-verified-border bg-inset p-2.5">
                          <div className="mb-1 text-[11px] font-medium text-verified">
                            Real BYOK challenge receipt returned &amp; locally verified
                          </div>
                          <pre
                            dir="ltr"
                            tabIndex={0}
                            role="region"
                            aria-label="Live verification output"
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
  readonly status?: 'verified' | 'degraded' | 'failed';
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
              status === 'verified'
                ? 'verified'
                : status === 'failed'
                  ? 'failed'
                  : status === 'degraded'
                    ? 'degraded'
                    : 'neutral'
            }
          >
            {badge}
          </Badge>
        )}
      </div>
    </div>
  );
}
