'use client';

import * as React from 'react';
import { Search, ShieldCheck, Terminal } from 'lucide-react';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { TrustPill } from './trust-pill';
import { cn, formatProviderShort, formatRelativeTime } from '@/lib/utils';

type HeartbeatWindow = '24h' | '7d';
type LedgerFilter = 'all' | 'pass' | 'anomaly';

const CLI_COMMANDS = [
  {
    label: 'Verify signed receipt offline',
    cmd: 'npx wireseal-verify receipt rcpt_01JFX1842openaigptoss12',
  },
  {
    label: 'Verify C2SP Merkle append-only log consistency',
    cmd: 'npx wireseal-verify log-verify',
  },
  {
    label: 'Run blind probe from your own IP',
    cmd: 'npx wireseal-verify probe openai/gpt-oss-120b',
  },
  {
    label: 'Blind A/B diff against official BYOK key (key stays local)',
    cmd: 'npx wireseal-verify diff openai/gpt-oss-120b --byok $OFFICIAL_KEY',
  },
] as const;

export function VerifyLedger() {
  const { directory, openProofForModel } = useWireseal();
  const [windowRange, setWindowRange] = React.useState<HeartbeatWindow>('24h');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [ledgerFilter, setLedgerFilter] = React.useState<LedgerFilter>('all');

  const filteredLedger = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directory.auditLedger.filter((item) => {
      if (ledgerFilter === 'pass' && !item.passed) return false;
      if (ledgerFilter === 'anomaly' && item.passed) return false;
      if (!q) return true;
      return (
        item.modelId.toLowerCase().includes(q) ||
        item.modelName.toLowerCase().includes(q) ||
        item.upstreamProvider.toLowerCase().includes(q) ||
        item.receiptId.toLowerCase().includes(q) ||
        item.signalLabel.toLowerCase().includes(q)
      );
    });
  }, [directory.auditLedger, ledgerFilter, searchQuery]);

  return (
    <div className="flex flex-col gap-8">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
            Public Audit Ledger & Verification Methodology
          </h1>
          <p className="max-w-2xl text-xs text-muted-foreground">
            Every scheduled probe—pass or anomaly—is signed with Ed25519 and committed to an
            append-only C2SP <code className="font-mono text-foreground">tlog-tiles</code> Merkle
            transparency log.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <Badge variant="verified">
            Checkpoint #{directory.checkpoint.treeSize}
          </Badge>
          <Badge variant="outline">Key {directory.keyId}</Badge>
        </div>
      </section>

      {/* 24h / 7d Heartbeat Strips per Elite-8 Model */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-foreground">
              Elite 8 Authenticity Heartbeats
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Honest rolling telemetry showing passes and drift spikes. Click any row to open its
              signed receipt.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 rounded-md border border-border bg-inset p-1 text-[11px]">
            {(['24h', '7d'] as const).map((win) => (
              <button
                key={win}
                type="button"
                onClick={() => setWindowRange(win)}
                className={cn(
                  'cursor-pointer rounded-[4px] px-2.5 py-1 font-mono font-medium',
                  windowRange === win
                    ? 'border border-border bg-surface text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {win}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-border rounded-md border border-border bg-surface">
          {directory.eliteModels.map((entry) => {
            const ticks = windowRange === '24h' ? entry.heartbeat24h : entry.heartbeat7d;
            const passRate =
              windowRange === '24h' ? entry.snapshot.passRate24h : entry.snapshot.passRate7d;

            return (
              <div
                key={entry.model.id}
                onClick={() => openProofForModel(entry.model.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openProofForModel(entry.model.id);
                  }
                }}
                className="flex cursor-pointer flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-surface-hover sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-52 flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-foreground">{entry.model.name}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {formatProviderShort(entry.activeProvider)}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {entry.telemetry.probeTrack === 'track-a-logprob'
                      ? `Track A · LT Δ ${entry.telemetry.logprobDeltaNats?.toFixed(3)} nats`
                      : `Track B · LLMmap ${((entry.telemetry.llmmapMatchRate ?? 0.99) * 100).toFixed(1)}%`}
                  </span>
                </div>

                <div className="flex flex-1 items-center gap-[3px] sm:max-w-sm">
                  {ticks.map((tick, idx) => (
                    <span
                      key={idx}
                      className={cn(
                        'h-4 flex-1 rounded-[1px]',
                        tick === 'pass'
                          ? 'bg-verified/80'
                          : tick === 'drift'
                            ? 'bg-degraded'
                            : 'bg-failed',
                      )}
                      title={`${entry.model.id} slot ${idx + 1}: ${tick}`}
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="font-mono text-xs text-foreground tabular-nums">
                    {(passRate * 100).toFixed(1)}%
                  </span>
                  <TrustPill
                    status={entry.snapshot.status}
                    proofTier={entry.snapshot.proofTier}
                    score={entry.snapshot.trustScore.total}
                    onClick={() => openProofForModel(entry.model.id)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Searchable C2SP Merkle Audit Log */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xs font-semibold text-foreground">
            Searchable C2SP Merkle Audit Log
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 items-center gap-2 rounded-md border border-border bg-inset px-2.5">
              <Search className="size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter model, provider, receipt..."
                className="w-48 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>

            <div className="inline-flex items-center gap-1 rounded-md border border-border bg-inset p-1 text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pass', label: 'Passed' },
                  { id: 'anomaly', label: 'Drift / Fail' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLedgerFilter(tab.id)}
                  className={cn(
                    'cursor-pointer rounded-[4px] px-2 py-0.5 font-medium',
                    ledgerFilter === tab.id
                      ? 'border border-border bg-surface text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[740px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2 pe-3 text-start font-medium">Index</th>
                <th className="px-3 py-2 text-start font-medium">Model & Provider</th>
                <th className="px-3 py-2 text-start font-medium">Empirical Signal</th>
                <th className="px-3 py-2 text-start font-medium">Result</th>
                <th className="px-3 py-2 text-end font-medium">Latency</th>
                <th className="py-2 ps-3 text-end font-medium">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredLedger.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => openProofForModel(row.modelId, row.receipt)}
                  className="cursor-pointer transition-colors hover:bg-surface/75"
                >
                  <td className="py-2.5 pe-3 font-mono text-[11px] text-muted-foreground tabular-nums">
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
                    <Badge variant={row.passed ? 'verified' : 'degraded'} className="font-mono tabular-nums">
                      {row.passed ? 'Pass' : 'Drift'} · {row.trustScore}/100
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 text-end font-mono text-[11px] text-foreground tabular-nums">
                    {row.latencyMs} ms
                  </td>
                  <td className="py-2.5 ps-3 text-end font-mono text-[11px] text-secondary-foreground">
                    <span className="inline-flex items-center gap-1 hover:text-foreground">
                      <ShieldCheck className="size-3 text-verified" />
                      {row.receiptId}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredLedger.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted-foreground">
                    No audit entries match your search filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Transparent 0-100 Trust Score Methodology */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-foreground">
              Published Deterministic Trust Score (0–100)
            </h2>
            <Badge variant="neutral" className="font-mono">
              T1 Ceiling: 85/100
            </Badge>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Wireseal rejects opaque &ldquo;100% verified&rdquo; badges and does not market
            unrealistic zkML claims for frontier LLMs. In V1, <strong className="text-foreground">T1 Audited</strong>{' '}
            honestly caps at <code className="font-mono text-foreground">85/100</code> because
            origin proof sits at 20/35 until V2 zkTLS (<code className="font-mono">T2 Proven</code>,
            max 95) and V3 GPU TEE (<code className="font-mono">T3 Attested</code>, max 100).
          </p>

          <div className="divide-y divide-border rounded-md border border-border bg-inset text-xs">
            <FormulaRow
              component="Origin Proof"
              weight="0–35"
              detail="T1 Audited = 20 · T2 Proven (zkTLS) = 30 · T3 Attested (TEE) = 35"
            />
            <FormulaRow
              component="Empirical Fidelity"
              weight="0–35"
              detail="7d rolling pass rate (Track A: LT/API-TAIL · Track B: LLMmap)"
            />
            <FormulaRow
              component="Functional Integrity"
              weight="0–20"
              detail="K2VV Tool F1 (10) + Needle Recall (5) + Zero-Silent-Fallback (5)"
            />
            <FormulaRow
              component="Freshness & Audit"
              weight="0–10"
              detail="Latest probe ≤ 15m (5) + valid C2SP Merkle consistency (5)"
            />
          </div>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            <strong className="text-degraded">Circuit Breaker:</strong> Any probe failure or
            freshness <code className="font-mono">&gt;60m</code> hard-caps score at{' '}
            <code className="font-mono">≤ 49/100</code>. Two consecutive failures auto-quarantine
            the route in Cloudflare KV.
          </p>
        </div>

        {/* Independent CLI Verification */}
        <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface p-4">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Terminal className="size-3.5 text-foreground" />
              <h2 className="text-xs font-semibold text-foreground">
                Independent Verification CLI (npx wireseal-verify)
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Don&apos;t trust our UI alone. Execute blind probes and cryptographic receipt checks
              from your own laptop and residential IP—keeping any official BYOK comparison key
              strictly local.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {CLI_COMMANDS.map((item) => (
              <div
                key={item.cmd}
                className="flex flex-col gap-1 rounded-md border border-border bg-inset px-3 py-2"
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
        </div>
      </section>

      {/* Live Public JWKS & Signed C2SP Checkpoint */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-foreground">
                Public Ed25519 JWKS
              </h2>
              <p className="font-mono text-[11px] text-muted-foreground">
                GET /.well-known/wireseal-jwks.json
              </p>
            </div>
            <CopyButton
              value={JSON.stringify(directory.jwks, null, 2)}
              label="Copy JWKS"
              copiedLabel="Copied"
            />
          </div>
          <pre
            dir="ltr"
            className="max-h-52 overflow-auto rounded-md border border-border bg-inset p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
          >
            {JSON.stringify(directory.jwks, null, 2)}
          </pre>
        </div>

        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-foreground">
                Signed C2SP Merkle Checkpoint
              </h2>
              <p className="font-mono text-[11px] text-muted-foreground">
                GET /v1/transparency/checkpoint
              </p>
            </div>
            <CopyButton
              value={directory.checkpoint.note}
              label="Copy Note"
              copiedLabel="Copied"
            />
          </div>
          <pre
            dir="ltr"
            className="max-h-52 overflow-auto rounded-md border border-border bg-inset p-3 font-mono text-[11px] leading-relaxed text-secondary-foreground"
          >
            {directory.checkpoint.note}
          </pre>
        </div>
      </section>
    </div>
  );
}

function FormulaRow({
  component,
  weight,
  detail,
}: {
  readonly component: string;
  readonly weight: string;
  readonly detail: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{component}</span>
        <span className="font-mono text-[11px] text-verified tabular-nums">{weight} pts</span>
      </div>
      <span className="text-[11px] text-muted-foreground">{detail}</span>
    </div>
  );
}
