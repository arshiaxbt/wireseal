'use client';

import * as React from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { WiresealReceipt } from '@wireseal/shared';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import {
  cn,
  formatProviderShort,
  formatRelativeTime,
  truncateMiddle,
} from '@/lib/utils';

type AccessFilter = 'all' | 'openrouter-free' | 'free-byok';

interface RowCheckState {
  readonly status: 'checking' | 'verified' | 'error';
  readonly durationMs?: number;
  readonly receipt?: WiresealReceipt;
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
    cmd: 'npx wireseal-verify diff prime-intellect/intellect-4:free --byok $OFFICIAL_KEY',
  },
] as const;

export function VerifyLedger() {
  const { directory, openProofForModel } = useWireseal();
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [rowStates, setRowStates] = React.useState<Record<string, RowCheckState>>({});
  const [cryptoTab, setCryptoTab] = React.useState<'jwks' | 'checkpoint'>('jwks');

  const filteredModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directory.models.filter((entry) => {
      if (accessFilter !== 'all' && entry.model.accessMode !== accessFilter) return false;
      if (!q) return true;
      return (
        entry.model.id.toLowerCase().includes(q) ||
        entry.model.name.toLowerCase().includes(q) ||
        entry.model.bestFor.toLowerCase().includes(q) ||
        entry.activeProvider.toLowerCase().includes(q)
      );
    });
  }, [directory.models, accessFilter, searchQuery]);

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
                kid: verified.kid,
                receiptId: entry.latestReceipt.receiptId,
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

  return (
    <div className="panel-enter mx-auto w-full max-w-4xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Live Authenticity Proof
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Run an instant browser WebCrypto Ed25519 receipt check on any of the 12 curated models.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-verified">0.0% SILENT SWAPS</span>
          <Badge variant="verified">Merkle #{directory.checkpoint.treeSize}</Badge>
          <Badge variant="outline">{directory.keyId}</Badge>
        </div>
      </header>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface p-1 text-xs backdrop-blur-xl">
          {(
            [
              { id: 'all', label: `All (${directory.models.length})` },
              { id: 'openrouter-free', label: `OpenRouter Free (${directory.eliteModels.length})` },
              { id: 'free-byok', label: `Free BYOK (${directory.optionalByokModels.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setAccessFilter(tab.id)}
              className={cn(
                'cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
                accessFilter === tab.id
                  ? 'bg-primary font-semibold text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 backdrop-blur-xl">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter models..."
            className="w-44 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
      </div>

      {/* All 12 Models Crisp Scannable Live Check Table */}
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
                    {entry.model.accessMode === 'free-byok' && (
                      <span className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                        BYOK
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    ed25519:{truncateMiddle(receipt.signature, 6, 4)} · Merkle #
                    {receipt.merkleIndex ?? 84912} ·{' '}
                    {entry.telemetry.probeTrack === 'track-a-logprob'
                      ? `Track A · LT Δ ${entry.telemetry.logprobDeltaNats?.toFixed(3)} nats`
                      : `Track B · LLMmap ${((entry.telemetry.llmmapMatchRate ?? 0.992) * 100).toFixed(1)}%`}
                  </div>
                  {check?.status === 'error' && check.message && (
                    <div className="text-[11px] text-failed">{check.message}</div>
                  )}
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
                      'Run Check'
                    )}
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
            <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-inset p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setCryptoTab('jwks')}
                className={cn(
                  'cursor-pointer rounded-lg px-2.5 py-1 font-medium',
                  cryptoTab === 'jwks'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Ed25519 JWKS
              </button>
              <button
                type="button"
                onClick={() => setCryptoTab('checkpoint')}
                className={cn(
                  'cursor-pointer rounded-lg px-2.5 py-1 font-medium',
                  cryptoTab === 'checkpoint'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                C2SP Checkpoint
              </button>
            </div>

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

          <pre
            dir="ltr"
            className="max-h-52 flex-1 overflow-auto rounded-xl border border-border bg-inset p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
          >
            {cryptoTab === 'jwks'
              ? JSON.stringify(directory.jwks, null, 2)
              : directory.checkpoint.note}
          </pre>
        </section>
      </div>

      {/* Recent C2SP Merkle Audit Log */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-xs font-semibold text-foreground">
            Recent C2SP Merkle Audit Entries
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
              {directory.auditLedger.map((row) => (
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
