'use client';

import * as React from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Play, Shield } from 'lucide-react';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { TrustPill } from './trust-pill';
import {
  cn,
  formatContextLength,
  formatProviderShort,
  getPublicApiBaseUrl,
} from '@/lib/utils';

type CategoryFilter = 'all' | 'reasoning' | 'coding' | 'fast' | 'vision';

const CATEGORY_TABS: readonly { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'coding', label: 'Coding' },
  { id: 'fast', label: 'Fast' },
  { id: 'vision', label: 'Vision' },
];

export function ModelDirectory() {
  const { directory, zdrOnly, setZdrOnly, openProofForModel } = useWireseal();
  const [category, setCategory] = React.useState<CategoryFilter>('all');
  const [showOptionalByok, setShowOptionalByok] = React.useState(false);
  const reduceMotion = useReducedMotion();

  const apiBaseV1 = `${getPublicApiBaseUrl()}/v1`;

  const visibleModels = React.useMemo(() => {
    const pool = showOptionalByok
      ? [...directory.eliteModels, ...directory.optionalByokModels]
      : [...directory.eliteModels];

    return pool.filter((entry) => {
      if (zdrOnly && entry.model.privacyPolicy !== 'zdr') {
        return false;
      }
      if (category === 'all') return true;
      if (category === 'vision') return entry.model.supportsVision;
      return entry.model.category === category;
    });
  }, [category, directory.eliteModels, directory.optionalByokModels, showOptionalByok, zdrOnly]);

  const zdrCount = directory.eliteModels.filter((m) => m.model.privacyPolicy === 'zdr').length;

  return (
    <div className="flex flex-col gap-7">
      {/* Compact Product-as-Hero Strip — Immediately Above the Fold */}
      <section className="flex flex-col gap-4 border-b border-border pb-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-foreground sm:text-[26px]">
              Verified free AI inference. Zero silent downgrades.
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Eight curated open-weight frontier models over OpenAI{' '}
              <code className="font-mono text-foreground">/v1/chat/completions</code> and Anthropic{' '}
              <code className="font-mono text-foreground">/v1/messages</code>, backed by continuous{' '}
              <span className="text-verified">T1 Audited</span> probes and Ed25519 receipts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 items-center gap-2 rounded-md border border-border bg-surface ps-3 pe-1.5">
              <span className="text-[11px] text-muted-foreground">Base URL</span>
              <code
                dir="ltr"
                className="font-mono text-xs text-foreground select-all"
              >
                {apiBaseV1}
              </code>
              <CopyButton
                value={apiBaseV1}
                label="Copy"
                copiedLabel="Copied"
                className="border-0 bg-background/70"
              />
            </div>

            <Link
              href="/keys"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90 instrument-press"
            >
              Get Free Key
              <ArrowUpRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter models by capability"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-inset p-1"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(tab.id)}
                  className={cn(
                    'relative cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors',
                    active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="category-filter-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
                      }
                      className="absolute inset-0 rounded-[4px] border border-border bg-surface"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={zdrOnly}
              onClick={() => setZdrOnly((prev) => !prev)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-xs font-medium instrument-press',
                zdrOnly
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              <Shield className="size-3.5" />
              <span>No-Training Only</span>
              <span
                className={cn(
                  'inline-flex h-4 w-7 items-center rounded-full border p-0.5 transition-colors',
                  zdrOnly ? 'border-verified-border bg-verified/25 justify-end' : 'border-border bg-surface justify-start',
                )}
              >
                <span
                  className={cn(
                    'size-2.5 rounded-full',
                    zdrOnly ? 'bg-verified' : 'bg-muted-foreground',
                  )}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowOptionalByok((prev) => !prev)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium instrument-press',
                showOptionalByok
                  ? 'border-border-strong bg-surface text-foreground'
                  : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              <span>{showOptionalByok ? 'Showing Elite 8 + BYOK' : '+3 Optional BYOK'}</span>
            </button>
          </div>
        </div>

        {/* Borderless 1px Hairline Model Directory Table */}
        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[760px] border-collapse text-start">
            <thead>
              <tr className="border-b border-border text-[11px] font-medium text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model & Alias</th>
                <th className="px-3 py-2.5 text-start font-medium">Route</th>
                <th className="px-3 py-2.5 text-start font-medium">Privacy</th>
                <th className="px-3 py-2.5 text-end font-medium">Context</th>
                <th className="px-3 py-2.5 text-end font-medium">TTFT / Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Authenticity</th>
                <th className="py-2.5 ps-3 text-end font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-xs">
              {visibleModels.map((entry) => {
                const isZdr = entry.model.privacyPolicy === 'zdr';
                return (
                  <tr
                    key={entry.model.id}
                    className="group transition-colors hover:bg-surface/75"
                  >
                    <td className="py-3 pe-3">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {entry.model.name}
                          </span>
                          {entry.aliasIds.map((alias) => (
                            <Badge
                              key={alias}
                              variant="outline"
                              className="font-mono text-[10px]"
                            >
                              {alias}
                            </Badge>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                          <span dir="ltr">{entry.model.id}</span>
                          {entry.model.supportsVision && (
                            <span className="text-[10px] text-secondary-foreground">
                              · vision
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <Badge variant="neutral">{entry.quotaBadge}</Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {formatProviderShort(entry.activeProvider)}
                        </span>
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      {isZdr ? (
                        <Badge variant="verified" title="Zero Data Retention — upstream does not train on prompts">
                          ZDR
                        </Badge>
                      ) : (
                        <Badge
                          variant="degraded"
                          title="Upstream free tier may log/train on prompts — filterable via No-Training Only"
                        >
                          Trains
                        </Badge>
                      )}
                    </td>

                    <td className="px-3 py-3 text-end font-mono text-xs text-secondary-foreground tabular-nums">
                      {formatContextLength(entry.model.contextLength)}
                    </td>

                    <td className="px-3 py-3 text-end font-mono text-xs tabular-nums">
                      <div className="text-foreground">
                        {entry.snapshot.medianTtftMs ?? '—'} ms
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {entry.snapshot.medianTokensPerSec ?? '—'} tok/s
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <TrustPill
                        status={entry.snapshot.status}
                        proofTier={entry.snapshot.proofTier}
                        score={entry.snapshot.trustScore.total}
                        onClick={() => openProofForModel(entry.model.id)}
                      />
                    </td>

                    <td className="py-3 ps-3 text-end">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Link
                          href={`/playground?model=${encodeURIComponent(entry.model.id)}`}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-transparent px-2 text-[11px] font-medium text-secondary-foreground hover:border-border-strong hover:bg-surface hover:text-foreground instrument-press"
                        >
                          <Play className="size-3" />
                          Test
                        </Link>
                        <CopyButton
                          value={entry.model.id}
                          label="Copy ID"
                          copiedLabel="Copied"
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}

              {visibleModels.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-muted-foreground">
                    No models match the active category and ZDR filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            Showing <span className="font-mono text-foreground tabular-nums">{visibleModels.length}</span>{' '}
            curated models ({zdrCount}/{directory.eliteModels.length} Elite models ZDR · One-In / One-Out policy).
          </span>
          <span>
            Click any <span className="text-verified">T1 Audited</span> pill to verify its Ed25519 signature locally in your browser.
          </span>
        </div>
      </section>

      {/* Semantic Aliases Reference Row */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-foreground">
            Stable Semantic Aliases
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">
            Strict Zero-Silent-Fallback by default
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {directory.aliases.map((alias) => (
            <div
              key={alias.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2.5"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <code dir="ltr" className="truncate font-mono text-xs font-medium text-foreground">
                  {alias.id}
                </code>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  → {alias.targetModelId}
                </span>
              </div>
              <CopyButton value={alias.id} iconOnly ariaLabel={`Copy ${alias.id}`} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
