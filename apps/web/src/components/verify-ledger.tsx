'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Loader2,
  RefreshCw,
  Rss,
  Search,
  Shield,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { IncidentRecord, QuantizationSummary } from '@wireseal/shared/trust-score';
import {
  verifyReceiptInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
  type BrowserMerkleVerifyResult,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { RoutingSimulator } from './routing-simulator';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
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
  readonly merkle?: BrowserMerkleVerifyResult;
  readonly message?: string;
}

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
    cmd: 'npx wireseal-verify diff prime-intellect/intellect-4:free --provider openrouter --byok $OFFICIAL_KEY',
  },
] as const;

function incidentBadgeLabel(type: IncidentRecord['type']): string {
  switch (type) {
    case 'silent-swap':
      return 'Silent Swap';
    case 'forged-tool-blocked':
      return 'Forged Tool Blocked';
    case 'malformed-tool-json':
      return 'Malformed Tool JSON';
    case 'drift-quarantine':
      return 'Drift Quarantine';
    case 'upstream-offline':
      return 'Upstream Offline';
  }
}

export function VerifyLedger({
  initialRecentReceipts,
}: {
  readonly initialRecentReceipts?: readonly WiresealReceipt[];
} = {}) {
  const searchParams = useSearchParams();
  const { directory, openProofForModel } = useWireseal();
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [rowStates, setRowStates] = React.useState<Record<string, RowCheckState>>({});
  const [cryptoTab, setCryptoTab] = React.useState<'jwks' | 'checkpoint'>('jwks');
  const [simModelId, setSimModelId] = React.useState<string>(() => {
    const multiRoute = directory.models.find((m) => m.model.routes.length >= 3);
    return multiRoute?.model.id ?? directory.models[0]?.model.id ?? '';
  });

  // Receipt Lookup by ID (`rcpt_...`)
  const [lookupId, setLookupId] = React.useState('');
  const [lookupState, setLookupState] = React.useState<ReceiptLookupState>({ status: 'idle' });
  const lastHandledReceiptRef = React.useRef<string | null>(null);

  // Live Cryptographic Drift, Quantization & Tool-Hijack Radar
  const [incidents, setIncidents] = React.useState<readonly IncidentRecord[]>(directory.incidents);
  const [quantizationMap, setQuantizationMap] = React.useState<Record<string, QuantizationSummary>>(
    () => {
      const initial: Record<string, QuantizationSummary> = {};
      for (const entry of directory.models) {
        if (entry.quantization) {
          initial[entry.model.id] = entry.quantization;
        }
      }
      return initial;
    },
  );
  const [refreshingRadar, setRefreshingRadar] = React.useState(false);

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

  const runReceiptLookup = React.useCallback(
    async (targetIdRaw: string) => {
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
        // True browser WebCrypto Ed25519 signature + RFC 6962 tile inclusion verification!
        const [sigCheck, merkleCheck] = await Promise.all([
          verifyReceiptInBrowser(receipt, directory.jwks),
          verifyReceiptMerkleInclusionInBrowser(receipt, directory.jwks),
        ]);

        if (!sigCheck.ok) {
          setLookupState({
            status: 'invalid',
            receipt,
            merkle: merkleCheck,
            message: sigCheck.reason,
          });
          return;
        }

        setLookupState({
          status: 'verified',
          receipt,
          ed25519Ms: sigCheck.durationMs,
          kid: sigCheck.kid,
          merkle: merkleCheck,
        });
      } catch {
        setLookupState({
          status: 'error',
          message: 'Network error while fetching receipt.',
        });
      }
    },
    [directory.jwks],
  );

  // Auto-lookup `?receipt=rcpt_...` query param (supports client-side param changes cleanly)
  const receiptParam = searchParams.get('receipt')?.trim() ?? null;
  React.useEffect(() => {
    if (!receiptParam || lastHandledReceiptRef.current === receiptParam) return;
    lastHandledReceiptRef.current = receiptParam;
    setLookupId(receiptParam);
    void runReceiptLookup(receiptParam);
  }, [receiptParam, runReceiptLookup]);

  async function handleRefreshRadar() {
    setRefreshingRadar(true);
    try {
      const res = await fetch('/api/incidents');
      if (res.ok) {
        const data = (await res.json()) as {
          incidents?: IncidentRecord[];
          quantization?: Record<string, QuantizationSummary>;
        };
        if (Array.isArray(data.incidents)) {
          setIncidents(data.incidents);
        }
        if (data.quantization && typeof data.quantization === 'object') {
          setQuantizationMap(data.quantization);
        }
      }
    } finally {
      setRefreshingRadar(false);
    }
  }

  function handleLookupSubmit(event: React.FormEvent) {
    event.preventDefault();
    void runReceiptLookup(lookupId);
  }

  async function handleVerifyRowLocal(modelId: string, receipt: WiresealReceipt) {
    setRowStates((prev) => ({ ...prev, [modelId]: { status: 'checking' } }));
    try {
      const verified = await verifyReceiptInBrowser(receipt, directory.jwks);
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
          receipt,
        },
      }));
    } catch {
      setRowStates((prev) => ({
        ...prev,
        [modelId]: { status: 'error', message: 'WebCrypto verification error' },
      }));
    }
  }

  const latestRealReceiptId =
    directory.recentReceipts[0]?.receiptId ??
    initialRecentReceipts?.[0]?.receiptId ??
    directory.models.find((m) => m.latestReceiptId)?.latestReceiptId ??
    null;

  const quantizationEntries = React.useMemo(
    () =>
      Object.entries(quantizationMap).map(([modelId, summary]) => ({
        modelId,
        modelName: directory.models.find((m) => m.model.id === modelId)?.model.name ?? modelId,
        summary,
      })),
    [quantizationMap, directory.models],
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t.verify.title}
        </h1>
        <p className="text-xs text-muted-foreground">
          {formatMessage(t.verify.subtitleTemplate, { models: directory.models.length })}
        </p>
      </header>

      {/* Live Cryptographic Checkpoint Strip (replaces 3 static marketing pillar cards) */}
      <section
        aria-label="Live cryptographic checkpoint status"
        className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl"
      >
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-3">
            <div className="text-[10.5px] text-muted-foreground">Tree Size</div>
            <div dir="ltr" className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
              {directory.checkpoint ? `#${directory.checkpoint.treeSize}` : 'Pending'}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10.5px] text-muted-foreground">Root Hash</div>
            <div
              dir="ltr"
              className="mt-0.5 truncate font-mono text-xs font-medium text-foreground"
              title={directory.checkpoint?.rootHashBase64}
            >
              {directory.checkpoint
                ? truncateMiddle(directory.checkpoint.rootHashBase64, 10, 6)
                : 'Awaiting compaction'}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10.5px] text-muted-foreground">JWKS Key ID</div>
            <div dir="ltr" className="mt-0.5 truncate font-mono text-xs font-medium text-foreground">
              {directory.keyId ?? '—'}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10.5px] text-muted-foreground">24h Incidents</div>
            <div
              dir="ltr"
              className={cn(
                'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                incidents.length === 0 ? 'text-verified' : 'text-failed',
              )}
            >
              {incidents.length === 0 ? '0 · All clear' : `${incidents.length} detected`}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-inset/50 px-4 py-2 font-mono text-[10.5px] text-muted-foreground">
          <span>Ed25519 signed SHA-256 digests · RFC 6962 C2SP tiles (15m) · Anti-StealC</span>
          <a dir="ltr" href="/api/jwks" className="text-foreground hover:underline underline-offset-4">
            /api/jwks
          </a>
        </div>
      </section>

      {/* Receipt Lookup by ID (rcpt_...) + True RFC 6962 Tile Verification (ABOVE THE FOLD) */}
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-foreground">
              {t.verify.lookupTitle} (
              <code dir="ltr" className="font-mono text-verified">
                rcpt_...
              </code>
              )
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{t.verify.lookupSubtitle}</p>
          </div>
          {latestRealReceiptId && (
            <button
              type="button"
              onClick={() => {
                setLookupId(latestRealReceiptId);
                void runReceiptLookup(latestRealReceiptId);
              }}
              className="cursor-pointer rounded-lg border border-border bg-inset px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
            >
              {t.verify.tryLatest} (
              <span dir="ltr">{truncateMiddle(latestRealReceiptId, 10, 4)}</span>)
            </button>
          )}
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-wrap items-center gap-2">
          <div className="flex h-9 min-w-52 flex-1 items-center gap-2 rounded-xl border border-border bg-inset px-3 focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/50">
            <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              dir="ltr"
              placeholder="rcpt_..."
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
            {t.verify.lookupButton}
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
              <div className="flex items-center gap-2 rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{lookupState.message}</span>
              </div>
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
                <div className="space-y-3 rounded-xl border border-border bg-inset p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {lookupState.status === 'verified' ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-verified">
                        <CheckCircle2 className="size-3.5" />
                        Ed25519 Signature Valid ({lookupState.ed25519Ms}ms · {lookupState.kid})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-failed">
                        <AlertTriangle className="size-3.5" />
                        {lookupState.message}
                      </span>
                    )}

                    <div className="flex items-center gap-2">
                      {lookupState.merkle?.status === 'verified' ? (
                        <Badge variant="verified" className="font-mono">
                          RFC 6962 Tile Proven #{lookupState.merkle.merkleIndex}/
                          {lookupState.merkle.treeSize} ({lookupState.merkle.durationMs}ms)
                        </Badge>
                      ) : lookupState.merkle?.status === 'uncompacted' ? (
                        <Badge variant="neutral" className="font-mono">
                          Pending 15m C2SP Compaction
                        </Badge>
                      ) : (
                        <Badge variant="failed" className="font-mono">
                          Tile Proof Failed
                        </Badge>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          openProofForModel(lookupState.receipt!.modelServed, lookupState.receipt)
                        }
                        className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] font-medium text-foreground hover:underline underline-offset-4"
                      >
                        {t.verify.fullProof}
                        <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                      </button>
                    </div>
                  </div>

                  {/* V3.0 Signed Attestation Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {lookupState.receipt.upstreamOrigin && (
                      <Badge variant="verified" className="font-mono text-[10px]">
                        Pinned Origin: {lookupState.receipt.upstreamOrigin.replace(/^https?:\/\//, '')}
                      </Badge>
                    )}
                    {(() => {
                      const matchRes = isValidReceiptModelMatch(lookupState.receipt);
                      return (
                        <Badge
                          variant={
                            lookupState.receipt.silentSwapDetected || !matchRes.ok
                              ? 'failed'
                              : 'verified'
                          }
                          className="font-mono text-[10px]"
                        >
                          {lookupState.receipt.silentSwapDetected
                            ? 'Silent Swap Detected'
                            : matchRes.ok
                              ? 'Model Match ✓'
                              : 'Model Mismatch'}
                        </Badge>
                      );
                    })()}
                    <Badge
                      variant={
                        lookupState.receipt.toolCallSafety === 'blocked-undeclared'
                          ? 'failed'
                          : lookupState.receipt.toolCallSafety === 'malformed-json'
                            ? 'degraded'
                            : 'verified'
                      }
                      className="font-mono text-[10px]"
                    >
                      Anti-StealC Tool Guard: {lookupState.receipt.toolCallSafety ?? 'no-tools'}
                    </Badge>
                    {lookupState.receipt.zdrEnforced && (
                      <Badge variant="verified" className="font-mono text-[10px]">
                        ZDR-Only
                      </Badge>
                    )}
                  </div>

                  {lookupState.merkle && lookupState.merkle.status !== 'verified' && (
                    <div className="rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-[10.5px] text-muted-foreground">
                      Merkle status: {lookupState.merkle.reason}
                    </div>
                  )}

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
                      {lookupState.merkle?.leafHashB64
                        ? truncateMiddle(lookupState.merkle.leafHashB64, 14, 8)
                        : '—'}
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground">Verified Root: </span>
                      {lookupState.merkle?.status === 'verified'
                        ? truncateMiddle(lookupState.merkle.rootHashB64, 14, 8)
                        : lookupState.receipt.merkleRoot
                          ? truncateMiddle(lookupState.receipt.merkleRoot, 14, 8)
                          : 'Pending compaction'}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
        </AnimatePresence>
      </section>

      {/* Live Cryptographic Drift, Quantization & Tool-Hijack Radar (+ RSS) */}
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-foreground">{t.verify.radarTitle}</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{t.verify.radarSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshRadar()}
              disabled={refreshingRadar}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-inset px-2.5 text-[11px] font-medium text-foreground hover:border-border-strong disabled:opacity-50 instrument-press"
            >
              <RefreshCw className={cn('size-3', refreshingRadar && 'animate-spin')} />
              {t.verify.refresh}
            </button>
            <a
              href="/api/incidents?format=rss"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-inset px-2.5 font-mono text-[11px] font-medium text-foreground hover:border-border-strong instrument-press"
            >
              <Rss className="size-3 text-verified" />
              {t.verify.rssFeed}
            </a>
          </div>
        </div>

        {incidents.length === 0 ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-verified-border bg-verified-bg px-4 py-3 text-xs text-verified">
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 shrink-0" />
              {t.verify.noSwaps24h}
            </span>
            <span className="hidden font-mono text-[10.5px] sm:inline">{t.verify.allClear}</span>
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-inset">
            {incidents.map((inc) => (
              <div
                key={inc.id}
                className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        inc.type === 'forged-tool-blocked' || inc.type === 'silent-swap'
                          ? 'failed'
                          : 'degraded'
                      }
                    >
                      {incidentBadgeLabel(inc.type)}
                    </Badge>
                    <span className="font-mono text-[11px] font-medium text-foreground">
                      {inc.modelId}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      · {formatProviderShort(inc.provider)} ·{' '}
                      <span suppressHydrationWarning>{formatRelativeTime(inc.createdAt)}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{inc.detail}</p>
                </div>
                {inc.receiptId && (
                  <button
                    type="button"
                    onClick={() => {
                      setLookupId(inc.receiptId!);
                      void runReceiptLookup(inc.receiptId!);
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-[10.5px] text-foreground hover:border-border-strong"
                  >
                    <ShieldCheck className="size-3 text-verified" />
                    {truncateMiddle(inc.receiptId, 10, 4)}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* OpenRouter /endpoints Quantization Radar */}
        {quantizationEntries.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-foreground">
                Live Endpoint Quantization Breakdown (OpenRouter /endpoints)
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {quantizationEntries.length} models reporting
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {quantizationEntries.slice(0, 6).map(({ modelId, modelName, summary }) => (
                <div
                  key={modelId}
                  className="rounded-xl border border-border bg-inset px-3 py-2 text-[11px]"
                >
                  <div dir="ltr" className="truncate font-medium text-foreground">
                    {modelName}
                  </div>
                  <div
                    dir="ltr"
                    className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground tabular-nums"
                  >
                    <span className="text-verified">FP8+ {Math.round(summary.fp8PlusPct)}%</span>
                    <span>4-bit {Math.round(summary.fourBitPct)}%</span>
                    <span>Unk {Math.round(summary.unknownPct)}%</span>
                    {summary.uptime30mPct !== null && (
                      <span>{summary.uptime30mPct}% 30m</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Filter Bar for All Curated Models */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <LayoutGroup id="verify-access-tabs">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1 text-xs backdrop-blur-xl">
            {(
              [
                { id: 'all', label: `${t.verify.filterAll} (${directory.models.length})` },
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

        <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 backdrop-blur-xl focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/50">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Filter verified models"
            placeholder={formatMessage(t.verify.filterModelsPlaceholder, {
              count: directory.models.length,
            })}
            className="w-44 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
      </div>

      {/* All Curated Models Honest Verification Table */}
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
                    <span
                      className={cn(
                        'size-1.5 rounded-full',
                        entry.liveAvailable ? 'bg-verified' : 'bg-failed',
                      )}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold text-foreground">
                      {entry.model.name}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {formatProviderShort(entry.activeProvider)}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9.5px]',
                        !entry.liveAvailable
                          ? 'border-failed-border bg-failed-bg text-failed'
                          : entry.verificationState === 'challenge-verified'
                            ? 'border-verified-border bg-verified-bg text-verified'
                            : entry.verificationState === 'traffic-observed'
                              ? 'border-verified-border bg-verified-bg text-verified'
                              : 'border-border bg-inset text-muted-foreground',
                      )}
                    >
                      {!entry.liveAvailable
                        ? 'Offline'
                        : entry.verificationState === 'challenge-verified'
                          ? `Verified ${entry.trustScore?.total ?? ''}/100`
                          : entry.verificationState === 'traffic-observed'
                            ? `${entry.passive.observedCalls24h} calls (24h)`
                            : 'Catalog Live'}
                    </span>
                    {entry.model.routes.some((r) => r.privacyPolicy === 'zdr') && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] text-verified">
                        <Shield className="size-2.5" />
                        ZDR
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    {receipt ? (
                      <>
                        ed25519:{truncateMiddle(receipt.signature, 6, 4)} ·{' '}
                        {receipt.merkleIndex !== null && receipt.merkleIndex !== undefined
                          ? `Merkle #${receipt.merkleIndex}`
                          : 'Merkle pending'}{' '}
                        · {entry.passive.observedCalls24h} calls (24h)
                      </>
                    ) : (
                      <>
                        No persisted receipt yet ·{' '}
                        {entry.passive.p50TtftMs !== null
                          ? `p50 TTFT ${Math.round(entry.passive.p50TtftMs)}ms`
                          : 'Run BYOK proof to mint first receipt'}
                      </>
                    )}
                  </div>
                  {check?.status === 'error' && check.message && (
                    <div className="text-[11px] text-failed">{check.message}</div>
                  )}
                </div>

                {/* Actions: Real Local WebCrypto Verify (if receipt exists) or Open Proof Drawer */}
                <div className="flex shrink-0 items-center gap-2">
                  {receipt ? (
                    <button
                      type="button"
                      disabled={check?.status === 'checking'}
                      onClick={() => void handleVerifyRowLocal(entry.model.id, receipt)}
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 font-mono text-[11px] font-medium instrument-press',
                        check?.status === 'verified'
                          ? 'border-verified-border bg-verified-bg text-verified'
                          : 'border-border-strong bg-inset text-foreground hover:bg-surface-hover',
                      )}
                    >
                      {check?.status === 'checking' ? (
                        <>
                          <Loader2 className="size-3 animate-spin" />
                          Checking...
                        </>
                      ) : check?.status === 'verified' ? (
                        <>
                          <CheckCircle2 className="size-3" />
                          Verified {check.durationMs}ms ✓
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="size-3" />
                          {t.verify.verifyReceipt}
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openProofForModel(entry.model.id)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-strong bg-inset px-3 font-mono text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      {t.verify.runByokProof}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openProofForModel(entry.model.id, receipt ?? undefined)}
                    aria-label={`${t.verify.proof} — ${entry.model.name}`}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                  >
                    {t.verify.proof}
                    <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                  </button>
                </div>
              </div>
            );
          })}

          {filteredModels.length === 0 && (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">
              {t.verify.noMatchingModels}
            </div>
          )}
        </div>
      </section>

      {/* Independent CLI + Public JWKS / Checkpoint */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Independent CLI Verification */}
        <section className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Terminal className="size-3.5 text-foreground" />
              <h2 className="text-xs font-semibold text-foreground">
                {t.verify.independentCliTitle}
              </h2>
            </div>
            <p className="text-xs text-muted-foreground">{t.verify.independentCliSub}</p>
          </div>

          <div className="space-y-2">
            {CLI_COMMANDS.map((item) => (
              <div
                key={item.cmd}
                className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-inset px-3 py-2"
              >
                <span className="text-[11px] text-muted-foreground">{item.label}</span>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <code
                    dir="ltr"
                    className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground"
                  >
                    {item.cmd}
                  </code>
                  <CopyButton value={item.cmd} iconOnly ariaLabel={`Copy ${item.label}`} />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Public JWKS & Signed C2SP Checkpoint */}
        <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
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
                  : directory.checkpoint?.note ?? 'No C2SP checkpoint published yet.'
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
                tabIndex={0}
                role="region"
                aria-label={
                  cryptoTab === 'jwks' ? 'Public Ed25519 JWKS JSON' : 'C2SP Signed Merkle Checkpoint'
                }
                className="max-h-52 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
              >
                {cryptoTab === 'jwks'
                  ? JSON.stringify(directory.jwks, null, 2)
                  : directory.checkpoint?.note ??
                    '# No C2SP Merkle checkpoint has been published yet.\n# Compaction publishes every 15 minutes once real receipts are persisted.'}
              </motion.pre>
            </AnimatePresence>
          </div>
        </section>
      </div>

      {/* Collapsed Routing & Failover Simulator Disclosure (below live ledger) */}
      {(() => {
        const simEntry =
          directory.models.find((m) => m.model.id === simModelId) ?? directory.models[0];
        if (!simEntry) return null;
        return (
          <details className="group rounded-2xl border border-border bg-surface backdrop-blur-xl">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-start [&::-webkit-details-marker]:hidden">
              <div>
                <span className="text-xs font-semibold text-foreground">
                  {t.verify.simulatorTitle}
                </span>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{t.verify.simulatorSub}</p>
              </div>
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
              />
            </summary>
            <div className="space-y-3 border-t border-border p-5">
              <div className="flex justify-end">
                <select
                  aria-label="Select model to simulate failover"
                  value={simEntry.model.id}
                  onChange={(e) => setSimModelId(e.target.value)}
                  className="h-8 rounded-lg border border-border bg-inset px-2.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                >
                  {directory.models.map((m) => (
                    <option key={m.model.id} value={m.model.id}>
                      {m.model.name} ({m.model.routes.length}{' '}
                      {m.model.routes.length === 1 ? 'route' : 'routes'})
                    </option>
                  ))}
                </select>
              </div>
              <RoutingSimulator entry={simEntry} compact />
            </div>
          </details>
        );
      })()}
    </div>
  );
}
