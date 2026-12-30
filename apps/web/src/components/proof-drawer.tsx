'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { Accordion, OverlayPresence, type OverlayProps } from './animated-panels';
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
  type BrowserVerifyResult,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { getLiveModelRoutes, toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { trackFunnelEvent } from '@/lib/analytics';
import { CopyButton } from './copy-button';

const BADGE_BASE =
  'inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap';
const BADGE_VARIANTS = {
  neutral: 'border-border bg-surface text-secondary-foreground',
  verified: 'border-verified-border bg-verified-bg text-verified',
  degraded: 'border-degraded-border bg-degraded-bg text-degraded',
  failed: 'border-failed-border bg-failed-bg text-failed',
} as const;
import { EASE_OUT, drawerMotion, fadeMotion } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn, formatRelativeTime, truncateMiddle } from '@/lib/utils';
import { formatProviderShort, getModelDirectOAuthStart } from '@/lib/catalog-utils';

type LocalVerifyState =
  | { status: 'idle' }
  | { status: 'verifying' }
  | {
      status: 'valid';
      durationMs: number;
      kid: string;
      merkle: BrowserMerkleVerifyResult;
    }
  | {
      status: 'invalid';
      code: Extract<BrowserVerifyResult, { ok: false }>['code'];
      signatureValid?: boolean;
      durationMs?: number;
      kid?: string;
    };

export function ProofDrawer({ onPresenceChange }: OverlayProps = {}) {
  const { proofTarget, closeProof, directory, apiBaseUrl, onReceiptMinted, zdrOnly: preferredZdr } =
    useWireseal();
  const zdrOnly = Boolean(preferredZdr || proofTarget?.requireZdr);
  const { isRtl, locale, dir, t } = useI18n();
  const copy = t.proofDrawer;
  const privacyLabels = {
    zdr: copy.zdr,
    'upstream-logs-no-train': copy.logs,
    'upstream-trains': copy.trains,
  };
  const reduceMotion = useReducedMotion();
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const liveAbortRef = React.useRef<AbortController | null>(null);
  const proofAbortRef = React.useRef<AbortController | null>(null);
  const verifySeqRef = React.useRef(0);
  const liveSeqRef = React.useRef(0);

  useDialogFocusTrap(drawerRef, Boolean(proofTarget));

  const [activeReceipt, setActiveReceipt] = React.useState<WiresealReceipt | null>(null);
  const [activePublicJwk, setActivePublicJwk] = React.useState<Ed25519PublicJwk | undefined>(
    undefined,
  );
  const [activeMerkleBundle, setActiveMerkleBundle] = React.useState<{
    readonly merkleProof?: LiveVerifyApiResponse['merkleProof'];
    readonly merkleCheckpoint?: LiveVerifyApiResponse['merkleCheckpoint'];
  } | null>(null);
  const [liveSelectedMeta, setLiveSelectedMeta] = React.useState<{
    readonly provider: string;
    readonly zdrEnforced: boolean;
    readonly passed: boolean | null;
  } | null>(null);
  const [verifyState, setVerifyState] = React.useState<LocalVerifyState>({ status: 'idle' });
  const [nonce, setNonce] = React.useState<string>(() => createClientNonce());
  const [customPrompt, setCustomPrompt] = React.useState('');
  const [ephemeralProviderKey, setEphemeralProviderKey] = React.useState<string>('');
  const [showAdvancedChallenge, setShowAdvancedChallenge] = React.useState(false);
  const [runningLive, setRunningLive] = React.useState(false);
  const [liveError, setLiveError] = React.useState<
    'missingKey' | 'rateLimit' | 'networkError' | 'invalidReceipt' | number | null
  >(null);
  const [liveOutput, setLiveOutput] = React.useState<string | null>(null);

  const selectedModelId = proofTarget?.modelEntry.model.id;
  const overrideId = proofTarget?.overrideReceipt?.receiptId;
  const expectedReceiptId = proofTarget?.expectedReceiptId;
  const targetResetKey = `${selectedModelId ?? ''}|${overrideId ?? ''}|${expectedReceiptId ?? ''}|${zdrOnly}`;
  const [prevTargetResetKey, setPrevTargetResetKey] = React.useState(targetResetKey);
  if (prevTargetResetKey !== targetResetKey) {
    setPrevTargetResetKey(targetResetKey);
    setRunningLive(false);
    setActiveReceipt(null);
    setActivePublicJwk(undefined);
    setActiveMerkleBundle(null);
    setLiveSelectedMeta(null);
    setVerifyState({ status: 'idle' });
    setLiveError(null);
    setLiveOutput(null);
    setEphemeralProviderKey('');
    if (selectedModelId) setNonce(createClientNonce());
    setCustomPrompt('');
    setShowAdvancedChallenge(false);
  }
  // Directory hydration and publishing our own receipt rebuild proofTarget.
  // Only a different selection or closing the drawer ends this challenge.
  React.useEffect(() => {
    const verifySeq = verifySeqRef;
    const liveSeq = liveSeqRef;
    return () => {
      verifySeq.current++;
      liveSeq.current++;
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
      proofAbortRef.current?.abort();
      proofAbortRef.current = null;
    };
  }, [selectedModelId, overrideId, expectedReceiptId, zdrOnly]);

  const runBrowserEd25519Verify = React.useCallback(
    async (
      receiptToVerify: WiresealReceipt,
      preferredJwk?: Ed25519PublicJwk,
      supplied?: {
        readonly merkleProof?: LiveVerifyApiResponse['merkleProof'];
        readonly merkleCheckpoint?: LiveVerifyApiResponse['merkleCheckpoint'];
      } | null,
    ) => {
      const seq = ++verifySeqRef.current;
      proofAbortRef.current?.abort();
      const controller = new AbortController();
      proofAbortRef.current = controller;
      setActiveReceipt(receiptToVerify);
      setVerifyState({ status: 'verifying' });
      try {
        const [sigResult, merkleResult] = await Promise.all([
          verifyReceiptInBrowser(receiptToVerify, directory.jwks, preferredJwk),
          verifyReceiptMerkleInclusionInBrowser(
            receiptToVerify,
            directory.jwks,
            preferredJwk,
            apiBaseUrl,
            supplied ?? undefined,
            controller.signal,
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
          void trackFunnelEvent('wireseal_receipt_verified', {
            source: 'proof-drawer',
            signatureValid: true,
            merkleStatus: merkleResult.status,
            merkleVerified: merkleResult.status === 'verified',
            zdrEnforced: Boolean(receiptToVerify.zdrEnforced),
          });
          return true;
        } else {
          setVerifyState({
            status: 'invalid',
            code: sigResult.code,
            signatureValid: sigResult.signatureValid,
            durationMs: sigResult.durationMs,
            kid: sigResult.kid,
          });
        }
      } catch {
        if (verifySeqRef.current !== seq) return;
        setVerifyState({ status: 'invalid', code: 'invalidSignature' });
      } finally {
        if (proofAbortRef.current === controller) proofAbortRef.current = null;
      }
      return false;
    },
    [directory.jwks, apiBaseUrl],
  );

  function clearChallengeResult() {
    setLiveError(null);
    setLiveSelectedMeta(null);
    setLiveOutput(null);
  }

  const validNonce = /^[A-Za-z0-9._:-]{8,128}$/.test(nonce.trim());

  async function handleRunLiveProof() {
    if (!proofTarget || liveAbortRef.current || !validNonce || !routes.length) return;
    const controller = new AbortController();
    liveAbortRef.current = controller;
    const seq = ++liveSeqRef.current;
    const targetModelId = proofTarget.modelEntry.model.id;

    setRunningLive(true);
    clearChallengeResult();
    const timer = setTimeout(() => {
      if (liveSeqRef.current !== seq) return;
      controller.abort();
      liveAbortRef.current = null;
      setLiveError('networkError');
      setRunningLive(false);
    }, 30_000);
    const clearTimer = () => clearTimeout(timer);
    controller.signal.addEventListener('abort', clearTimer, { once: true });
    try {
      const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      const trimmedKey = ephemeralProviderKey.trim();
      if (trimmedKey) {
        reqHeaders[WIRESEAL_HEADERS.PROVIDER_KEY] = trimmedKey;
        setEphemeralProviderKey('');
      }

      const res = await fetch('/api/verify/live', {
        method: 'POST',
        redirect: 'manual',
        headers: reqHeaders,
        signal: controller.signal,
        body: JSON.stringify({
          modelId: targetModelId,
          prompt: customPrompt.trim() || undefined,
          nonce: nonce.trim(),
          zdrOnly,
        }),
      });

      if (controller.signal.aborted || liveSeqRef.current !== seq) return;

      const data = (await res.json()) as LiveVerifyApiResponse;
      clearTimer();
      if (controller.signal.aborted || liveSeqRef.current !== seq) return;

      if (!res.ok) {
        if (data.code === 'missing_user_credential' || data.code === 'zdr_credential_missing') setLiveError('missingKey');
        else if (res.status === 429) setLiveError('rateLimit');
        else setLiveError(res.status);
        return;
      }

      const requested = targetModelId + (zdrOnly ? ':zdr' : '');
      if (data.ok !== true || data.nonce !== nonce.trim() || typeof data.passed !== 'boolean' ||
          data.receipt?.modelRequested !== requested ||
          !proofTarget.modelEntry.model.routes.some(r => r.provider === data.receipt?.upstreamProvider &&
            (!zdrOnly || r.privacyPolicy === 'zdr')) ||
          (zdrOnly && (!data.receipt.zdrEnforced || data.receipt.privacyPolicy !== 'zdr'))) {
        setLiveError('invalidReceipt');
        return;
      }

      const merkleBundle =
        data.merkleProof || data.merkleCheckpoint
          ? { merkleProof: data.merkleProof, merkleCheckpoint: data.merkleCheckpoint }
          : null;
      setActivePublicJwk(data.publicJwk);
      setActiveMerkleBundle(merkleBundle);
      setLiveSelectedMeta({
        provider: data.receipt.upstreamProvider,
        zdrEnforced: Boolean(data.receipt.zdrEnforced),
        passed: customPrompt.trim() ? null : data.passed,
      });
      setLiveOutput(
        data.outputPreview || JSON.stringify(data.telemetry ?? { passed: data.passed }, null, 2),
      );
      const verified = await runBrowserEd25519Verify(data.receipt, data.publicJwk, merkleBundle);
      if (verified && data.passed && !controller.signal.aborted && liveSeqRef.current === seq) {
        onReceiptMinted(targetModelId, data.receipt);
      }
    } catch {
      if (controller.signal.aborted || liveSeqRef.current !== seq) return;
      setLiveError('networkError');
    } finally {
      clearTimer();
      controller.signal.removeEventListener('abort', clearTimer);
      if (liveSeqRef.current === seq) {
        liveAbortRef.current = null;
        setRunningLive(false);
      }
    }
  }

  const entry = proofTarget?.modelEntry;
  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );
  const hasMissingExpectedReceipt = Boolean(
    expectedReceiptId && !activeReceipt && !proofTarget?.overrideReceipt,
  );
  const receipt = hasMissingExpectedReceipt
    ? null
    : (activeReceipt ?? proofTarget?.overrideReceipt ?? entry?.latestReceipt ?? null);
  const failovers = receipt?.failoverCount ?? 0;
  const cliCmd = receipt
    ? `npx wireseal-verify receipt ${receipt.receiptId}`
    : expectedReceiptId
      ? `npx wireseal-verify receipt ${expectedReceiptId}`
      : entry
        ? `npx wireseal-verify diff ${entry.model.id} --provider ${entry.activeProvider} --byok $OFFICIAL_KEY`
        : 'npx wireseal-verify log-verify';

  const routes = entry ? getLiveModelRoutes(entry, offlineProviderSet, zdrOnly) : [];
  const directOAuth = entry ? getModelDirectOAuthStart({ ...entry.model, routes }) : null;
  const primaryProvider = routes.find(r => r.provider === entry?.activeProvider)?.provider ?? routes[0]?.provider;
  const setupHref = entry
    ? `${localizePath('/keys', locale)}?model=${encodeURIComponent(entry.model.id)}` +
      (primaryProvider ? `&provider=${encodeURIComponent(primaryProvider)}` : '') + (zdrOnly ? '&zdr=1' : '')
    : localizePath('/keys', locale);

  return (
    <OverlayPresence onPresenceChange={onPresenceChange}>
      {proofTarget && entry && (
        <div
          key="proof-drawer-dialog"
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          dir={dir}
          aria-modal="true"
          aria-labelledby="proof-drawer-title"
        >
          <motion.div
            {...fadeMotion(reduceMotion, 0.16, 0.11)}
            onClick={closeProof}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            ref={drawerRef}
            {...drawerMotion(reduceMotion, isRtl)}
            className="relative z-10 flex h-full w-full max-w-xl flex-col border-s border-border-strong bg-surface-solid text-foreground shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  {(() => {
                    const isOffline =
                      !entry.liveAvailable ||
                      entry.healthState === 'pruned' ||
                      entry.verificationState === 'offline';
                    const stateLabel = isOffline
                      ? t.home.upstreamOffline
                      : entry.verificationState === 'challenge-verified'
                        ? t.status.challengeVerified
                        : entry.verificationState === 'traffic-observed'
                          ? t.status.trafficObserved
                          : null;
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
                      {formatMessage(copy.trust, { score: entry.trustScore.total })}
                    </span>
                  ) : (
                    <span className="text-muted-foreground tabular-nums">
                      {entry.passive.observedCalls24h === 1
                        ? copy.oneCall
                        : formatMessage(copy.calls, { count: entry.passive.observedCalls24h })}
                    </span>
                  )}

                  {routes.some((r) => r.privacyPolicy === 'zdr') && (
                    <>
                      <span className="text-border-strong">·</span>
                      <span className="text-verified">ZDR</span>
                    </>
                  )}
                </div>

                <h2
                  id="proof-drawer-title"
                  dir="ltr"
                  className="truncate text-base font-semibold tracking-tight rtl:text-right"
                >
                  {entry.model.name}
                </h2>
                <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  <bdi dir="ltr">{receipt ? receipt.modelServed : entry.model.id}</bdi> ·{' '}
                  <bdi dir="ltr">
                    {formatProviderShort(receipt?.upstreamProvider ?? entry.activeProvider)}
                  </bdi>{' '}
                  ·{' '}
                  {receipt ? (
                    <span suppressHydrationWarning>
                      {formatMessage(copy.signed, {
                        time: formatRelativeTime(receipt.issuedAt, locale),
                      })}
                    </span>
                  ) : (
                    <span>{copy.noSavedSubtitle}</span>
                  )}
                </p>
              </div>

              <button
                type="button"
                onClick={closeProof}
                aria-label={copy.close}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Scrollable Body — Unified 3C Inline Ledger */}
            <div className="flex-1 overflow-y-auto px-6 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              <div className="flex flex-col divide-y divide-border">
                {/* BLOCK 1: Real Persisted Cryptographic Receipt + [Verify Local] */}
                <section className="flex flex-col gap-3 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">{copy.receipt}</h3>
                    {receipt && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CopyButton
                          value={JSON.stringify(receipt, null, 2)}
                          label={copy.copyJson}
                          copiedLabel={t.common.copied}
                        />
                        <button
                          type="button"
                          className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent bg-primary px-2 text-[11px] font-medium tracking-[-0.01em] text-primary-foreground hover:opacity-90 instrument-press select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0"
                          onClick={() =>
                            void runBrowserEd25519Verify(
                              receipt,
                              activePublicJwk,
                              activeMerkleBundle,
                            )
                          }
                          disabled={verifyState.status === 'verifying'}
                        >
                          {verifyState.status === 'verifying' ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <ShieldCheck />
                          )}
                          {copy.verifyLocal}
                        </button>
                      </div>
                    )}
                  </div>

                  {!receipt ? (
                    <p
                      data-receipt-lifecycle="true"
                      className="text-xs leading-relaxed text-muted-foreground"
                    >
                      {hasMissingExpectedReceipt && expectedReceiptId
                        ? formatMessage(copy.receiptUnavailable, { id: expectedReceiptId })
                        : copy.noSavedBody}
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
                            <div className="space-y-1.5 text-xs">
                              <div className="border-s-2 border-verified ps-3 py-1 text-verified">
                                <div className="flex flex-wrap items-center justify-between gap-2">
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
                                    {copy.validSignature}
                                  </span>
                                  <span dir="ltr" className="font-mono text-[11px] tabular-nums">
                                    {verifyState.durationMs}ms · {verifyState.kid}
                                  </span>
                                </div>
                              </div>
                              <div
                                data-merkle-stage-status={verifyState.merkle.status}
                                className={cn(
                                  'border-s-2 ps-3 py-1 font-mono text-[10.5px]',
                                  verifyState.merkle.status === 'verified'
                                    ? 'border-verified text-verified'
                                    : verifyState.merkle.status === 'failed'
                                      ? 'border-failed text-failed'
                                      : 'border-degraded text-degraded',
                                )}
                              >
                                {verifyState.merkle.status === 'verified'
                                  ? formatMessage(copy.tileVerified, {
                                      index: verifyState.merkle.merkleIndex,
                                      size: verifyState.merkle.treeSize,
                                    })
                                  : verifyState.merkle.status === 'uncompacted'
                                    ? copy.pending
                                    : verifyState.merkle.status === 'pending'
                                      ? verifyState.merkle.reason
                                      : copy[verifyState.merkle.code]}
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
                            <div className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-failed ps-3 py-1 text-xs">
                              <span className="inline-flex items-center gap-1.5 font-medium text-failed">
                                <AlertTriangle className="size-3.5 shrink-0" />
                                <span>
                                  {verifyState.signatureValid
                                    ? `Signature valid · ${copy[verifyState.code]}`
                                    : copy[verifyState.code]}
                                </span>
                              </span>
                              {verifyState.signatureValid &&
                                verifyState.durationMs !== undefined &&
                                verifyState.kid && (
                                  <span
                                    dir="ltr"
                                    className="font-mono text-[11px] text-verified tabular-nums"
                                  >
                                    {verifyState.durationMs}ms · {verifyState.kid}
                                  </span>
                                )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div className="divide-y divide-border/70 border-t border-border/70 text-xs">
                        <ReceiptRow
                          label={copy.receiptId}
                          value={receipt.receiptId}
                          mono
                          status={
                            receipt.signature === 'sample_ed25519_sig_preview_only'
                              ? 'degraded'
                              : undefined
                          }
                          badge={
                            receipt.signature === 'sample_ed25519_sig_preview_only'
                              ? copy.demo
                              : copy.savedBadge
                          }
                        />
                        {receipt.upstreamOrigin && (
                          <ReceiptRow
                            label={copy.origin}
                            value={receipt.upstreamOrigin}
                            mono
                            status="verified"
                            badge={t.home.pinned}
                          />
                        )}
                        <ReceiptRow
                          label={copy.modelMatch}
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
                              ? copy.silentSwap
                              : !isValidReceiptModelMatch(receipt).ok
                                ? copy.mismatch
                                : copy.modelMatchedBadge
                          }
                        />
                        {receipt.toolCallSafety && (
                          <ReceiptRow
                            label={copy.toolSafety}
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
                                ? copy.blocked
                                : receipt.toolCallSafety === 'malformed-json'
                                  ? copy.malformed
                                  : receipt.toolCallSafety === 'no-tools'
                                    ? copy.noTools
                                    : copy.validSchema
                            }
                          />
                        )}
                        <ReceiptRow
                          label={copy.privacy}
                          value={
                            <>
                              {receipt.zdrEnforced
                                ? t.common.zdrOnly
                                : receipt.privacyPolicy
                                  ? privacyLabels[receipt.privacyPolicy]
                                  : copy.standard}{' '}
                              ·{' '}
                              {failovers === 1
                                ? copy.oneFailover
                                : formatMessage(copy.failovers, { count: failovers })}
                              {receipt.attemptedProviders &&
                                receipt.attemptedProviders.length > 0 && (
                                  <bdi dir="ltr">
                                    {' '}
                                    (
                                    {receipt.attemptedProviders
                                      .map(formatProviderShort)
                                      .join(' → ')}
                                    )
                                  </bdi>
                                )}
                            </>
                          }
                          status={receipt.zdrEnforced ? 'verified' : undefined}
                          badge={receipt.zdrEnforced ? 'ZDR' : receipt.quotaSource}
                        />
                        <ReceiptRow
                          label={copy.requestHash}
                          value={truncateMiddle(receipt.requestSha256, 14, 10)}
                          mono
                        />
                        <ReceiptRow
                          label={copy.responseHash}
                          value={truncateMiddle(receipt.responseSha256, 14, 10)}
                          mono
                        />
                        <ReceiptRow
                          label={copy.signature}
                          value={`${truncateMiddle(receipt.signature, 12, 8)} (${receipt.keyId})`}
                          mono
                          status={verifyState.status === 'valid' ? 'verified' : undefined}
                          badge={verifyState.status === 'valid' ? t.common.verified : 'EdDSA'}
                        />
                        <ReceiptRow
                          label={copy.merkleLog}
                          value={
                            receipt.merkleIndex != null ? (
                              <>
                                {formatMessage(copy.leaf, { index: receipt.merkleIndex })}
                                {receipt.merkleRoot && (
                                  <bdi dir="ltr">
                                    {' '}
                                    · {truncateMiddle(receipt.merkleRoot, 12, 6)}
                                  </bdi>
                                )}
                              </>
                            ) : (
                              copy.pending
                            )
                          }
                          status={
                            verifyState.status === 'valid'
                              ? verifyState.merkle.status === 'verified'
                                ? 'verified'
                                : verifyState.merkle.status === 'failed'
                                  ? 'failed'
                                  : 'degraded'
                              : undefined
                          }
                          badge={
                            verifyState.status === 'valid'
                              ? verifyState.merkle.status === 'verified'
                                ? copy.proven
                                : verifyState.merkle.status === 'failed'
                                  ? copy[verifyState.merkle.code]
                                  : copy.queued
                              : receipt.merkleIndex !== null && receipt.merkleIndex !== undefined
                                ? copy.compacted
                                : copy.queued
                          }
                        />
                      </div>
                    </>
                  )}
                </section>

                {/* BLOCK 3: Real 24h Passive Telemetry & Quantization (Hairline Grid) */}
                <section className="flex flex-col gap-3 py-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">{copy.telemetry}</h3>
                  </div>

                  <div className="grid grid-cols-2 gap-px border-y border-border/70 bg-border/70 sm:grid-cols-4">
                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">{copy.callsLabel}</div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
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
                            {copy.zeroSilentSwapNote}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">
                        <bdi dir="ltr">p50</bdi> {t.status.colLatency}
                      </div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                        <span dir="ltr">
                          {entry.passive.p50TtftMs !== null
                            ? `${Math.round(entry.passive.p50TtftMs)}ms`
                            : '—'}
                        </span>
                        <span className="text-[10.5px] font-normal text-muted-foreground">
                          <bdi dir="ltr">
                            {entry.passive.p50TokPerSec !== null
                              ? Math.round(entry.passive.p50TokPerSec)
                              : `~${entry.model.typicalTokPerSec}`}
                          </bdi>{' '}
                          {t.common.tokensPerSecond}
                        </span>
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">{copy.toolSafety}</div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-1.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                        <span dir="ltr">
                          {entry.passive.toolSafetyPct !== null
                            ? `${entry.passive.toolSafetyPct}%`
                            : '—'}
                        </span>
                        <span className="text-[10.5px] font-normal text-muted-foreground">
                          {formatMessage(copy.blockedCount, {
                            count: entry.passive.toolBlockCount24h,
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="bg-surface-solid px-3 py-2.5">
                      <div className="text-[10.5px] text-muted-foreground">
                        {t.status.colQuantization}
                      </div>
                      <div
                        dir={entry.quantization ? 'ltr' : dir}
                        className="mt-1 font-mono text-xs font-semibold text-foreground tabular-nums"
                      >
                        {entry.quantization
                          ? `FP8+ ${Math.round(entry.quantization.fp8PlusPct)}%`
                          : copy.unreported}
                      </div>
                    </div>
                  </div>
                </section>

                {/* BLOCK 4: Run Real BYOK Challenge + CLI Verification */}
                <section className="flex flex-col gap-3 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-foreground">{copy.runLive}</h3>
                      <p className="text-[11px] text-muted-foreground">{copy.keyHint}</p>
                    </div>
                    <button
                      type="button"
                      aria-controls="challenge-options"
                      aria-expanded={showAdvancedChallenge}
                      onClick={() => setShowAdvancedChallenge((prev) => !prev)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground instrument-press"
                    >
                      <span>{showAdvancedChallenge ? copy.hideOptions : copy.customize}</span>
                    </button>
                  </div>

                  <Accordion open={showAdvancedChallenge} id="challenge-options">
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-end gap-2">
                        <label className="flex flex-1 flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">{copy.nonce}</span>
                          <input
                            type="text"
                            value={nonce}
                            disabled={runningLive}
                            onChange={(e) => {
                              clearChallengeResult();
                              setNonce(e.target.value);
                            }}
                            aria-invalid={!validNonce}
                            maxLength={128}
                            dir="ltr"
                            className="h-9 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            clearChallengeResult();
                            setNonce(createClientNonce());
                            setCustomPrompt('');
                          }}
                          title={copy.newNonce}
                          aria-label={copy.newNonce}
                          disabled={runningLive}
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 font-mono text-[11px] text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                        >
                          <RefreshCw className="size-3" />
                        </button>
                      </div>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">
                          {copy.providerKey}
                        </span>
                        <input
                          type="password"
                          value={ephemeralProviderKey}
                          disabled={runningLive}
                          onChange={(e) => {
                            clearChallengeResult();
                            setEphemeralProviderKey(e.target.value);
                          }}
                          dir={ephemeralProviderKey ? 'ltr' : dir}
                          placeholder={copy.placeholder}
                          className="h-9 rounded-lg border border-border bg-inset px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">{copy.prompt}</span>
                        <textarea
                          rows={2}
                          dir="auto"
                          placeholder={copy.defaultPrompt}
                          value={customPrompt}
                          maxLength={1200}
                          disabled={runningLive}
                          onChange={(e) => {
                            clearChallengeResult();
                            setCustomPrompt(e.target.value);
                          }}
                          className="min-h-[56px] resize-y rounded-lg border border-border bg-inset px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        />
                      </label>
                    </div>
                  </Accordion>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {copy.routes}:{' '}
                      <bdi dir="ltr">
                        {routes.map(r => formatProviderShort(r.provider)).join(' · ') || t.compareDrawer.noRoutes}
                      </bdi>
                      {' · '}
                      <span className={zdrOnly ? 'text-verified' : ''}>
                        {zdrOnly ? t.common.zdrOnly : copy.standard}
                      </span>
                      {liveSelectedMeta ? (
                        <span role="status" data-challenge-result={
                          liveSelectedMeta.passed === null ? 'custom' : liveSelectedMeta.passed ? 'passed' : 'failed'
                        }>
                          {' · '}
                          {liveSelectedMeta.passed === null ? copy.prompt
                            : liveSelectedMeta.passed ? copy.challengePassed : copy.challengeFailed}
                          {' · '}<bdi dir="ltr">{formatProviderShort(liveSelectedMeta.provider)}</bdi>
                          {liveSelectedMeta.zdrEnforced ? ' (ZDR)' : ''}
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRunLiveProof()}
                      disabled={runningLive || !validNonce || !routes.length}
                      className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                    >
                      {runningLive ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Zap className="size-3.5" />
                      )}
                      <span>{runningLive ? copy.probing : copy.runLive}</span>
                    </button>
                  </div>

                  <AnimatePresence initial={false}>
                    {liveError !== null && (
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
                          <p>
                            {typeof liveError === 'number'
                              ? formatMessage(copy.liveFailed, { status: liveError })
                              : copy[liveError]}
                          </p>
                          {liveError === 'missingKey' && primaryProvider && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {directOAuth ? (
                                <a
                                  href={directOAuth.startPath + (zdrOnly ? '&zdr=1' : '')}
                                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                                >
                                  <Zap className="size-3" />
                                  {formatMessage(copy.connectOAuth, {
                                    provider: directOAuth.providerName,
                                  })}
                                  <ArrowRight className="size-3 rtl:rotate-180" />
                                </a>
                              ) : (
                                <Link
                                  href={setupHref}
                                  onClick={closeProof}
                                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                                >
                                  <KeyRound className="size-3" />
                                  {formatMessage(copy.connectKey, {
                                    provider: formatProviderShort(primaryProvider),
                                  })}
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
                            {copy.output}
                          </div>
                          <pre
                            dir="ltr"
                            tabIndex={0}
                            role="region"
                            aria-label={copy.output}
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
                    <CopyButton value={cliCmd} label={copy.copyCli} copiedLabel={t.common.copied} />
                  </div>
                </section>
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </OverlayPresence>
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
  readonly value: React.ReactNode;
  readonly mono?: boolean;
  readonly status?: 'verified' | 'degraded' | 'failed';
  readonly badge?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <span
          dir={mono ? 'ltr' : undefined}
          className={cn(
            'text-foreground',
            mono ? 'truncate font-mono text-[11px] tabular-nums' : 'wrap-anywhere',
          )}
        >
          {value}
        </span>
        {badge && (
          <span
            dir="auto"
            className={cn(
              BADGE_BASE,
              status === 'verified'
                ? BADGE_VARIANTS.verified
                : status === 'failed'
                  ? BADGE_VARIANTS.failed
                  : status === 'degraded'
                    ? BADGE_VARIANTS.degraded
                    : BADGE_VARIANTS.neutral,
            )}
          >
            {badge}
          </span>
        )}
      </div>
    </div>
  );
}
