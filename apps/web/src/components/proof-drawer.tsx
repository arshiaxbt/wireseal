'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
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
import { evaluateRouteHealth, toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { CopyButton } from './copy-button';
import { EASE_DRAWER, EASE_OUT } from '@/lib/motion';
import type { Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatPrivacyPolicyBadge, formatRelativeTime, truncateMiddle } from '@/lib/utils';
import { formatProviderName, formatProviderShort, getModelDirectOAuthStart } from '@/lib/catalog-utils';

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

function formatVerificationStateLabel(state: string): string | null {
  switch (state) {
    case 'challenge-verified':
      return 'Challenge-Verified';
    case 'traffic-observed':
      return 'Traffic-Observed';
    case 'offline':
      return 'Upstream Offline';
    default:
      return null;
  }
}

const PROOF_DRAWER_RECEIPT_COPY: Readonly<
  Record<
    Locale,
    {
      readonly noSavedSubtitle: string;
      readonly noSavedBody: string;
      readonly savedBadge: string;
      readonly modelMatchedBadge: string;
      readonly zeroSilentSwapNote: string;
    }
  >
> = {
  en: {
    noSavedSubtitle: 'No saved receipt yet',
    noSavedBody:
      'Every API response is Ed25519-signed. Run a live check below to generate and verify a receipt.',
    savedBadge: 'Saved receipt',
    modelMatchedBadge: 'Model matched',
    zeroSilentSwapNote: 'Zero-Silent-Swap',
  },
  es: {
    noSavedSubtitle: 'Aún sin recibo guardado',
    noSavedBody:
      'Cada respuesta de la API está firmada con Ed25519. Ejecuta una prueba abajo para generar y verificar un recibo.',
    savedBadge: 'Recibo guardado',
    modelMatchedBadge: 'Modelo verificado',
    zeroSilentSwapNote: 'Zero-Silent-Swap',
  },
  zh: {
    noSavedSubtitle: '暂无已保存回执',
    noSavedBody:
      '所有 API 响应均带有 Ed25519 签名。请在下方运行实时检测以生成并验证回执。',
    savedBadge: '已保存回执',
    modelMatchedBadge: '模型一致',
    zeroSilentSwapNote: 'Zero-Silent-Swap',
  },
  fa: {
    noSavedSubtitle: 'هنوز رسید ذخیره‌شده‌ای نیست',
    noSavedBody:
      'هر پاسخ API با Ed25519 امضا می‌شود. برای تولید و بررسی رسید، یک آزمایش زنده در پایین اجرا کنید.',
    savedBadge: 'رسید ذخیره‌شده',
    modelMatchedBadge: 'مدل منطبق',
    zeroSilentSwapNote: 'بدون جایگزینی پنهان',
  },
};

export function ProofDrawer() {
  const { proofTarget, closeProof, directory, apiBaseUrl, onReceiptMinted } = useWireseal();
  const { isRtl, locale } = useI18n();
  const receiptCopy = PROOF_DRAWER_RECEIPT_COPY[locale];
  const reduceMotion = useReducedMotion();
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const liveAbortRef = React.useRef<AbortController | null>(null);
  const verifySeqRef = React.useRef(0);
  const liveSeqRef = React.useRef(0);

  useDialogFocusTrap(drawerRef, Boolean(proofTarget));

  const [activeReceipt, setActiveReceipt] = React.useState<WiresealReceipt | null>(null);
  const [activePublicJwk, setActivePublicJwk] = React.useState<Ed25519PublicJwk | undefined>(
    undefined,
  );
  const [verifyState, setVerifyState] = React.useState<LocalVerifyState>({ status: 'idle' });
  const [nonce, setNonce] = React.useState<string>(() => createClientNonce());
  const [customPrompt, setCustomPrompt] = React.useState<string>('');
  const [ephemeralProviderKey, setEphemeralProviderKey] = React.useState<string>('');
  const [showAdvancedChallenge, setShowAdvancedChallenge] = React.useState(false);
  const [runningLive, setRunningLive] = React.useState(false);
  const [liveError, setLiveError] = React.useState<string | null>(null);
  const [missingCredError, setMissingCredError] = React.useState(false);
  const [liveOutput, setLiveOutput] = React.useState<string | null>(null);

  React.useEffect(() => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    verifySeqRef.current += 1;
    liveSeqRef.current += 1;
    setRunningLive(false);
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
    return () => {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
    };
  }, [proofTarget]);

  const runBrowserEd25519Verify = React.useCallback(
    async (receiptToVerify: WiresealReceipt, preferredJwk?: Ed25519PublicJwk) => {
      const seq = ++verifySeqRef.current;
      setVerifyState({ status: 'verifying' });
      try {
        const [sigResult, merkleResult] = await Promise.all([
          verifyReceiptInBrowser(receiptToVerify, directory.jwks, preferredJwk),
          verifyReceiptMerkleInclusionInBrowser(
            receiptToVerify,
            directory.jwks,
            preferredJwk,
            apiBaseUrl,
          ),
        ]);
        if (verifySeqRef.current !== seq) return;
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
      } catch (err) {
        if (verifySeqRef.current !== seq) return;
        setVerifyState({
          status: 'invalid',
          reason:
            err instanceof Error ? err.message : 'Browser Ed25519 verification failed.',
        });
      }
    },
    [directory.jwks, apiBaseUrl],
  );

  async function handleRunLiveProof() {
    if (!proofTarget) return;
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;
    const seq = ++liveSeqRef.current;
    const targetModelId = proofTarget.modelEntry.model.id;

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
        signal: controller.signal,
        body: JSON.stringify({
          modelId: targetModelId,
          prompt: customPrompt.trim() || undefined,
          nonce,
        }),
      });

      if (controller.signal.aborted || liveSeqRef.current !== seq) return;

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (controller.signal.aborted || liveSeqRef.current !== seq) return;

      if (!res.ok || !data.receipt) {
        if (data.code === 'missing_user_credential') {
          setMissingCredError(true);
        }
        setLiveError(data.error ?? `Live proof challenge failed (HTTP ${res.status}).`);
        return;
      }

      setActiveReceipt(data.receipt);
      setActivePublicJwk(data.publicJwk);
      onReceiptMinted(targetModelId, data.receipt);
      setLiveOutput(data.outputPreview || JSON.stringify(data.telemetry ?? { passed: data.passed }, null, 2));
      await runBrowserEd25519Verify(data.receipt, data.publicJwk);
    } catch {
      if (controller.signal.aborted || liveSeqRef.current !== seq) return;
      setLiveError('Network error while contacting /api/verify/live.');
    } finally {
      if (liveSeqRef.current === seq) {
        setRunningLive(false);
      }
    }
  }

  const entry = proofTarget?.modelEntry;
  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );
  const receipt = activeReceipt ?? entry?.latestReceipt ?? null;
  const cliCmd = receipt
    ? `npx wireseal-verify receipt ${receipt.receiptId}`
    : entry
      ? `npx wireseal-verify diff ${entry.model.id} --provider ${entry.activeProvider} --byok $OFFICIAL_KEY`
      : 'npx wireseal-verify log-verify';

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
                    transition: { duration: 0.28, ease: EASE_DRAWER },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                : {
                    transform: isRtl ? 'translateX(-100%)' : 'translateX(100%)',
                    transition: { duration: 0.2, ease: EASE_DRAWER },
                  }
            }
            className="relative z-10 flex h-full w-full max-w-xl flex-col border-s border-border-strong bg-background text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  {(() => {
                    const isOffline =
                      !entry.liveAvailable ||
                      entry.healthState === 'pruned' ||
                      entry.verificationState === 'offline';
                    const stateLabel = isOffline
                      ? 'Upstream Offline'
                      : formatVerificationStateLabel(entry.verificationState);
                    if (!stateLabel) return null;
                    return (
                      <>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 font-medium',
                            isOffline ? 'text-failed' : 'text-verified',
                          )}
                        >
                          <span
                            className={cn(
                              'size-1.5 rounded-full',
                              isOffline ? 'bg-failed' : 'bg-verified',
                            )}
                          />
                          {stateLabel}
                        </span>
                        <span className="text-border-strong">·</span>
                      </>
                    );
                  })()}

                  {entry.trustScore ? (
                    <span className="text-secondary-foreground tabular-nums">
                      {entry.trustScore.total}/100 Trust
                    </span>
                  ) : (
                    <span className="text-muted-foreground tabular-nums">
                      {entry.passive.observedCalls24h} calls (24h)
                    </span>
                  )}

                  {!(
                    !entry.liveAvailable ||
                    entry.healthState === 'pruned' ||
                    entry.verificationState === 'offline'
                  ) &&
                    entry.model.routes.some(
                      (r) =>
                        r.privacyPolicy === 'zdr' &&
                        evaluateRouteHealth(r, { offlineProviders: offlineProviderSet }).live,
                    ) && (
                      <>
                        <span className="text-border-strong">·</span>
                        <span className="text-verified">ZDR</span>
                      </>
                    )}
                </div>

                <h2
                  id="proof-drawer-title"
                  className="truncate text-base font-semibold tracking-tight"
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
                    <span>{receiptCopy.noSavedSubtitle}</span>
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={closeProof}
                aria-label="Close proof drawer"
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Scrollable Body — Unified 3C Inline Ledger */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="flex flex-col divide-y divide-border">
                {/* BLOCK 1: Real Persisted Cryptographic Receipt + [Verify Local] */}
                <section className="flex flex-col gap-3 pb-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Ed25519 Receipt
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
                    <p
                      data-receipt-lifecycle="true"
                      className="text-xs leading-relaxed text-muted-foreground"
                    >
                      {receiptCopy.noSavedBody}
                    </p>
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
                            <div className="space-y-1 border-s-2 border-verified ps-3 py-1 text-xs text-verified">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 font-medium">
                                  <svg
                                    viewBox="0 0 16 16"
                                    fill="none"
                                    aria-hidden="true"
                                    className="size-3.5 shrink-0"
                                  >
                                    <path
                                      d="M3 8.5L6.5 12L13 4.5"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="check-draw"
                                    />
                                  </svg>
                                  Ed25519 signature valid (WebCrypto)
                                </span>
                                <span className="font-mono text-[11px] tabular-nums">
                                  {verifyState.durationMs}ms · {verifyState.kid}
                                </span>
                              </div>
                              <div className="font-mono text-[10.5px] opacity-85">
                                {verifyState.merkle.status === 'verified'
                                  ? `RFC 6962 Tile Verified · Leaf #${verifyState.merkle.merkleIndex}/${verifyState.merkle.treeSize}`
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
                            <div className="flex items-center gap-2 border-s-2 border-failed ps-3 py-1 text-xs text-failed">
                              <AlertTriangle className="size-3.5 shrink-0" />
                              <span>{verifyState.reason}</span>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div className="divide-y divide-border/70 border-t border-border/70 text-xs">
                        <ReceiptRow
                          label="Receipt ID"
                          value={receipt.receiptId}
                          mono
                          status={
                            receipt.signature === 'sample_ed25519_sig_preview_only'
                              ? 'degraded'
                              : undefined
                          }
                          badge={
                            receipt.signature === 'sample_ed25519_sig_preview_only'
                              ? 'Demo sample'
                              : receiptCopy.savedBadge
                          }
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
                                : receiptCopy.modelMatchedBadge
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
                                  : receipt.toolCallSafety === 'no-tools'
                                    ? undefined
                                    : 'verified'
                            }
                            badge={
                              receipt.toolCallSafety === 'blocked-undeclared'
                                ? 'Blocked'
                                : receipt.toolCallSafety === 'malformed-json'
                                  ? 'Malformed'
                                  : receipt.toolCallSafety === 'no-tools'
                                    ? 'No tools'
                                    : 'Valid schema'
                            }
                          />
                        )}
                        <ReceiptRow
                          label="Privacy & Failover"
                          value={`${receipt.zdrEnforced ? 'ZDR-Only' : receipt.privacyPolicy ? formatPrivacyPolicyBadge(receipt.privacyPolicy).label : 'Standard'} · ${receipt.failoverCount ?? 0} failover${(receipt.failoverCount ?? 0) === 1 ? '' : 's'}${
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

                {/* BLOCK 3: Real 24h Passive Telemetry & Quantization (Hairline Grid) */}
                <section className="flex flex-col gap-3 py-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      24h Telemetry &amp; Quantization
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 gap-px border-y border-border/70 bg-border/70 sm:grid-cols-4">
                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">24h Calls</div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span
                          dir="ltr"
                          className="font-mono text-sm font-semibold text-foreground tabular-nums"
                        >
                          {entry.passive.observedCalls24h}
                        </span>
                        {entry.passive.modelMatchPct !== null ? (
                          <span
                            dir="ltr"
                            className="font-mono text-[10.5px] text-verified tabular-nums"
                          >
                            {entry.passive.modelMatchPct}%
                          </span>
                        ) : entry.passive.observedCalls24h === 0 ? (
                          <span
                            dir="ltr"
                            className="font-mono text-[10.5px] text-muted-foreground tabular-nums"
                          >
                            —
                          </span>
                        ) : (
                          <span dir="auto" className="text-[10.5px] text-verified">
                            {receiptCopy.zeroSilentSwapNote}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">p50 TTFT / Speed</div>
                      <div
                        dir="ltr"
                        className="mt-1 flex items-baseline gap-1.5 font-mono text-sm font-semibold text-foreground tabular-nums"
                      >
                        <span>
                          {entry.passive.p50TtftMs !== null
                            ? `${Math.round(entry.passive.p50TtftMs)}ms`
                            : '—'}
                        </span>
                        <span className="text-[10.5px] font-normal text-muted-foreground">
                          {entry.passive.p50TokPerSec !== null
                            ? `${Math.round(entry.passive.p50TokPerSec)} t/s`
                            : `~${entry.model.typicalTokPerSec} t/s`}
                        </span>
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">Tool Safety</div>
                      <div
                        dir="ltr"
                        className="mt-1 flex items-baseline gap-1.5 font-mono text-sm font-semibold text-foreground tabular-nums"
                      >
                        <span>
                          {entry.passive.toolSafetyPct !== null
                            ? `${entry.passive.toolSafetyPct}%`
                            : '—'}
                        </span>
                        <span className="text-[10.5px] font-normal text-muted-foreground">
                          {entry.passive.toolBlockCount24h} blocked
                        </span>
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">Quantization</div>
                      <div
                        dir="ltr"
                        className="mt-1 font-mono text-xs font-semibold text-foreground tabular-nums"
                      >
                        {entry.quantization
                          ? `FP8+ ${Math.round(entry.quantization.fp8PlusPct)}%`
                          : 'Unreported'}
                      </div>
                    </div>
                  </div>
                </section>

                {/* BLOCK 4: Run Real BYOK Challenge + CLI Verification */}
                <section className="flex flex-col gap-3 pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-foreground">
                        Run Live Check
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        Uses your saved key in /keys or a one-time RAM key.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedChallenge((prev) => !prev)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <span>{showAdvancedChallenge ? 'Hide options' : 'Customize'}</span>
                    </button>
                  </div>

                  {showAdvancedChallenge && (
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-end gap-2">
                        <label className="flex flex-1 flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">Client Nonce</span>
                          <input
                            type="text"
                            value={nonce}
                            onChange={(e) => setNonce(e.target.value)}
                            dir="ltr"
                            className="h-9 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const fresh = createClientNonce();
                            setNonce(fresh);
                            setCustomPrompt(
                              `Return strict JSON {"verified":true,"nonce":"${fresh}"} for ${entry.model.id}.`,
                            );
                          }}
                          title="New nonce"
                          aria-label="New nonce"
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 font-mono text-[11px] text-muted-foreground hover:border-border-strong hover:text-foreground"
                        >
                          <RefreshCw className="size-3" />
                        </button>
                      </div>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          One-time X-Provider-Key (optional)
                        </span>
                        <input
                          type="password"
                          value={ephemeralProviderKey}
                          onChange={(e) => setEphemeralProviderKey(e.target.value)}
                          dir="ltr"
                          placeholder="Leave blank to use saved /keys vault"
                          className="h-9 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          Challenge Prompt
                        </span>
                        <textarea
                          rows={2}
                          value={customPrompt}
                          onChange={(e) => setCustomPrompt(e.target.value)}
                          className="min-h-[56px] resize-y rounded-lg border border-border bg-inset px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        />
                      </label>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      Routes: {entry.model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRunLiveProof()}
                      disabled={runningLive || !nonce.trim()}
                      className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                    >
                      {runningLive ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Zap className="size-3.5" />
                      )}
                      <span>{runningLive ? 'Probing upstream...' : 'Run Live Check'}</span>
                    </button>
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
    <div className="flex items-center justify-between gap-3 py-2.5">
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
