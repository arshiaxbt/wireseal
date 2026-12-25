'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { Calculator, Check, Link2, X } from 'lucide-react';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { formatMessage } from '@/lib/i18n';
import { useWireseal } from './app-providers';
import { AnimatedNumber } from './animated-number';
import { useI18n } from '@/lib/i18n/context';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn } from '@/lib/utils';

type WorkloadPresetId = 'claude-code' | 'cursor' | 'rag' | 'research';

interface WorkloadPreset {
  readonly id: WorkloadPresetId;
  readonly reqPerSession: number;
  readonly tokensPerSession: number;
  readonly paidPricePer1MTokens: number;
}

const WORKLOAD_PRESETS: readonly WorkloadPreset[] = [
  { id: 'claude-code', reqPerSession: 30, tokensPerSession: 120_000, paidPricePer1MTokens: 6.0 },
  { id: 'cursor', reqPerSession: 40, tokensPerSession: 80_000, paidPricePer1MTokens: 4.0 },
  { id: 'rag', reqPerSession: 50, tokensPerSession: 100_000, paidPricePer1MTokens: 2.5 },
  { id: 'research', reqPerSession: 15, tokensPerSession: 35_000, paidPricePer1MTokens: 5.0 },
];

const DEFAULT_FREE_STACK: readonly UpstreamProviderId[] = [
  'openrouter',
  'google-ai-studio',
  'groq',
  'cloudflare-workers-ai',
  'vaaya',
  'clod',
  'requesty',
];

const PER_MODEL_QUOTA_PROVIDERS: ReadonlySet<UpstreamProviderId> = new Set<UpstreamProviderId>([
  'groq',
  'modelscope',
  'runcrate',
]);

function getQuotaScopeLabel(id: UpstreamProviderId): 'Per-model' | 'Shared pool' {
  return PER_MODEL_QUOTA_PROVIDERS.has(id) ? 'Per-model' : 'Shared pool';
}

const STATIC_LLM_PROVIDER_IDS = new Set<UpstreamProviderId>(
  ALL_MODELS.flatMap((model) => model.routes.map((route) => route.provider)),
);

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export interface QuotaCalculatorProps {
  readonly connectedProviders?: readonly string[];
  readonly compact?: boolean;
  readonly className?: string;
}

export function QuotaCalculator({
  connectedProviders,
  compact = false,
  className,
}: QuotaCalculatorProps) {
  const { directory } = useWireseal();
  const { t } = useI18n();

  // List LLM-capable providers dynamically from @wireseal/shared (ALL_MODELS) & live directory
  // while comparing against PROVIDER_LIST.length (total incl. media/OCR-only providers).
  const totalProviderCount = PROVIDER_LIST.length;
  const activeProviders = React.useMemo(() => {
    const activeIds = new Set<string>(STATIC_LLM_PROVIDER_IDS);
    for (const entry of directory.models) {
      for (const route of entry.model.routes) {
        activeIds.add(route.provider);
      }
    }
    return PROVIDER_LIST.filter((p) => activeIds.has(p.id));
  }, [directory.models]);

  const activeProviderIdSet = React.useMemo(
    () => new Set<string>(activeProviders.map((p) => p.id)),
    [activeProviders],
  );

  const initialProviders = React.useMemo<UpstreamProviderId[]>(() => {
    if (connectedProviders && connectedProviders.length > 0) {
      const valid = connectedProviders.filter(
        (id): id is UpstreamProviderId =>
          (UPSTREAM_PROVIDER_IDS as readonly string[]).includes(id) &&
          activeProviderIdSet.has(id),
      );
      if (valid.length > 0) return Array.from(new Set(valid));
    }
    return DEFAULT_FREE_STACK.filter((id) => activeProviderIdSet.has(id));
  }, [connectedProviders, activeProviderIdSet]);

  const [selectedProviders, setSelectedProviders] =
    React.useState<UpstreamProviderId[]>(initialProviders);
  const [keysPerProvider, setKeysPerProvider] = React.useState<number>(1);
  const [presetId, setPresetId] = React.useState<WorkloadPresetId>('cursor');
  const [copiedLink, setCopiedLink] = React.useState(false);
  const hydratedRef = React.useRef(false);

  React.useEffect(() => {
    if (!hydratedRef.current && connectedProviders && connectedProviders.length > 0) {
      const valid = connectedProviders.filter(
        (id): id is UpstreamProviderId =>
          (UPSTREAM_PROVIDER_IDS as readonly string[]).includes(id) &&
          activeProviderIdSet.has(id),
      );
      if (valid.length > 0) {
        setSelectedProviders(Array.from(new Set(valid)));
      }
    }
  }, [connectedProviders, activeProviderIdSet]);

  // Hydrate `?calc=openrouter,groq&keys=2&preset=claude-code`
  React.useEffect(() => {
    if (typeof window === 'undefined' || hydratedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const calcParam = params.get('calc')?.trim();
    if (calcParam) {
      const parsed = calcParam
        .split(',')
        .map((s) => s.trim())
        .filter(
          (id): id is UpstreamProviderId =>
            (UPSTREAM_PROVIDER_IDS as readonly string[]).includes(id) &&
            activeProviderIdSet.has(id),
        );
      if (parsed.length > 0) {
        setSelectedProviders(Array.from(new Set(parsed)));
      }
      const keysParam = Number(params.get('keys'));
      if (Number.isInteger(keysParam) && keysParam >= 1 && keysParam <= 3) {
        setKeysPerProvider(keysParam);
      }
      const pParam = params.get('preset')?.trim() as WorkloadPresetId | undefined;
      if (pParam && WORKLOAD_PRESETS.some((p) => p.id === pParam)) {
        setPresetId(pParam);
      }
      hydratedRef.current = true;
    }
  }, [activeProviderIdSet]);

  const toggleProvider = (id: UpstreamProviderId) => {
    hydratedRef.current = true;
    setSelectedProviders((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const preset = WORKLOAD_PRESETS.find((p) => p.id === presetId) ?? WORKLOAD_PRESETS[1]!;

  const metrics = React.useMemo(() => {
    let baselineDailyRequests = 0;
    let baselineDailyTokens = 0;
    let ceilingDailyRequests = 0;
    let ceilingDailyTokens = 0;
    let zdrDailyRequests = 0;
    let zdrProviderCount = 0;
    let perModelCount = 0;
    let sharedPoolCount = 0;

    for (const id of selectedProviders) {
      const meta = PROVIDER_METADATA[id];
      const baseReq = meta.estimatedDailyRequests;
      const baseTok = meta.estimatedDailyTokens;
      const scaledReq = baseReq * keysPerProvider;
      const scaledTok = baseTok * keysPerProvider;

      baselineDailyRequests += baseReq;
      baselineDailyTokens += baseTok;
      ceilingDailyRequests += scaledReq;
      ceilingDailyTokens += scaledTok;

      if (PER_MODEL_QUOTA_PROVIDERS.has(id)) {
        perModelCount += 1;
      } else {
        sharedPoolCount += 1;
      }

      if (meta.privacyPolicy === 'zdr') {
        zdrDailyRequests += scaledReq;
        zdrProviderCount += 1;
      }
    }

    const dailyRequests = keysPerProvider > 1 ? ceilingDailyRequests : baselineDailyRequests;
    const dailyTokens = keysPerProvider > 1 ? ceilingDailyTokens : baselineDailyTokens;

    const zdrSharePct =
      dailyRequests > 0 ? Math.round((zdrDailyRequests / dailyRequests) * 100) : 0;

    const sessionsByReq = dailyRequests / preset.reqPerSession;
    const sessionsByTok = dailyTokens / preset.tokensPerSession;
    const agentSessionsPerDay = Math.floor(Math.min(sessionsByReq, sessionsByTok));

    const usableDailyTokens = Math.min(
      dailyTokens,
      agentSessionsPerDay * preset.tokensPerSession,
    );
    const monthlyValueUsd = ((usableDailyTokens * 30) / 1_000_000) * preset.paidPricePer1MTokens;

    return {
      baselineDailyRequests,
      baselineDailyTokens,
      ceilingDailyRequests,
      ceilingDailyTokens,
      dailyRequests,
      dailyTokens,
      zdrSharePct,
      zdrProviderCount,
      perModelCount,
      sharedPoolCount,
      agentSessionsPerDay,
      monthlyValueUsd,
    };
  }, [selectedProviders, keysPerProvider, preset]);

  const presetLabel = (id: WorkloadPresetId): string => {
    switch (id) {
      case 'claude-code':
        return t.calculator.presetClaudeCode;
      case 'cursor':
        return t.calculator.presetCursor;
      case 'rag':
        return t.calculator.presetRag;
      case 'research':
        return t.calculator.presetResearch;
    }
  };

  async function handleCopyShareLink() {
    if (typeof window === 'undefined') return;
    const url = new URL('/models', window.location.origin);
    url.searchParams.set('calc', selectedProviders.join(','));
    url.searchParams.set('keys', String(keysPerProvider));
    url.searchParams.set('preset', presetId);
    try {
      await navigator.clipboard?.writeText(url.toString());
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  return (
    <div
      className={cn(
        'space-y-4',
        !compact && 'rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl',
        className,
      )}
    >
      {!compact && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Calculator className="size-3.5 text-verified" />
              <h2 className="text-xs font-semibold text-foreground">{t.calculator.title}</h2>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{t.calculator.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className={cn(
              'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium instrument-press',
              copiedLink
                ? 'border-verified-border bg-verified-bg text-verified'
                : 'border-border-strong bg-inset text-foreground hover:bg-surface-hover',
            )}
          >
            {copiedLink ? <Check className="size-3" /> : <Link2 className="size-3" />}
            <span>{copiedLink ? t.common.copied : t.calculator.copyShareLink}</span>
          </button>
        </div>
      )}

      {/* 4 Honest Engineering Capacity Metrics (Conservative Baseline vs Theoretical Ceiling) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
          <span>
            Mode:{' '}
            <strong className="font-semibold text-foreground">
              {keysPerProvider === 1
                ? 'Conservative baseline (1x key/provider)'
                : `Theoretical multi-key ceiling (${keysPerProvider}x keys)`}
            </strong>{' '}
            · {metrics.sharedPoolCount} shared-pool · {metrics.perModelCount} per-model
          </span>
          {keysPerProvider > 1 && (
            <span dir="ltr" className="font-mono text-[10px]">
              1x baseline: {formatCompact(metrics.baselineDailyRequests)} req/d ·{' '}
              {formatCompact(metrics.baselineDailyTokens)} tok/d
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3 py-3">
            <div className="text-[10.5px] text-muted-foreground">
              {keysPerProvider === 1 ? `${t.calculator.estReqDay} (Baseline)` : `${t.calculator.estReqDay} (Ceiling)`}
            </div>
            <div dir="ltr" className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              <AnimatedNumber value={metrics.dailyRequests} format={formatCompact} />
            </div>
          </div>

          <div className="bg-background px-3 py-3">
            <div className="text-[10.5px] text-muted-foreground">
              {keysPerProvider === 1 ? `${t.calculator.estTokDay} (Baseline)` : `${t.calculator.estTokDay} (Ceiling)`}
            </div>
            <div dir="ltr" className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              <AnimatedNumber value={metrics.dailyTokens} format={formatCompact} />
            </div>
          </div>

          <div className="bg-background px-3 py-3">
            <div className="text-[10.5px] text-muted-foreground">{t.calculator.zdrShare}</div>
            <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
              <span
                dir="ltr"
                className={cn(
                  'text-lg font-semibold',
                  metrics.zdrSharePct >= 50 ? 'text-verified' : 'text-foreground',
                )}
              >
                <AnimatedNumber value={metrics.zdrSharePct} format={(n) => `${Math.round(n)}%`} />
              </span>
              <span dir="ltr" className="text-[10px] text-muted-foreground">
                reqs · {metrics.zdrProviderCount}/{selectedProviders.length} ZDR pools
              </span>
            </div>
          </div>

          <div className="bg-background px-3 py-3">
            <div className="text-[10.5px] text-muted-foreground">
              {t.calculator.agentSessionsDay}
            </div>
            <div dir="ltr" className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              <AnimatedNumber value={metrics.agentSessionsPerDay} format={formatCompact} />
            </div>
          </div>
        </div>
      </div>

      {/* Workload Preset Pills */}
      <div className="space-y-1.5">
        <div className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
          {t.calculator.workloadLabel}
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {WORKLOAD_PRESETS.map((item) => {
            const active = presetId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  hydratedRef.current = true;
                  setPresetId(item.id);
                }}
                className={cn(
                  'cursor-pointer rounded-xl border px-2.5 py-2 text-start text-[11px] font-medium transition-colors instrument-press',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-inset text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <div className="truncate font-semibold">{presetLabel(item.id)}</div>
                <div
                  dir="ltr"
                  className={cn(
                    'mt-0.5 font-mono text-[9.5px]',
                    active ? 'opacity-80' : 'text-muted-foreground',
                  )}
                >
                  {item.reqPerSession} req · {formatCompact(item.tokensPerSession)} tok / session
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provider Toggles */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
          <span>
            {t.calculator.providersLabel} ({selectedProviders.length}/{activeProviders.length} LLM-capable · {totalProviderCount} total)
          </span>
          <span className="normal-case tracking-normal text-[10px]">
            Groq = 100 req / 200K tok/d (Qwen3.8 27B; STT/TTS separate)
          </span>
        </div>
        <div className={cn('grid gap-1.5 sm:grid-cols-2', compact && 'max-h-52 overflow-y-auto pe-1')}>
          {activeProviders.map((provider) => {
            const checked = selectedProviders.includes(provider.id);
            const quotaScope = getQuotaScopeLabel(provider.id);
            return (
              <button
                key={provider.id}
                type="button"
                aria-pressed={checked}
                onClick={() => toggleProvider(provider.id)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-start text-xs transition-colors instrument-press',
                  checked
                    ? 'border-verified-border bg-verified-bg text-foreground'
                    : 'border-border bg-inset text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex size-4 shrink-0 items-center justify-center rounded border text-[10px]',
                        checked
                          ? 'border-verified bg-verified text-primary-foreground'
                          : 'border-border-strong bg-surface',
                      )}
                    >
                      {checked && <Check className="size-2.5" />}
                    </span>
                    <span
                      className="truncate font-medium"
                      title={`${provider.name} · ${provider.freeLimits}`}
                    >
                      {provider.shortName}
                    </span>
                    {provider.privacyPolicy === 'zdr' ? (
                      <span
                        dir="ltr"
                        title="Zero Data Retention"
                        className="shrink-0 font-mono text-[9.5px] font-medium text-verified"
                      >
                        ZDR
                      </span>
                    ) : provider.privacyPolicy === 'upstream-logs-no-train' ? (
                      <span
                        dir="ltr"
                        title="Logs prompts, no training"
                        className="shrink-0 font-mono text-[9.5px] text-muted-foreground"
                      >
                        Logs
                      </span>
                    ) : (
                      <span
                        dir="ltr"
                        title="Non-ZDR / free tier may train"
                        className="shrink-0 font-mono text-[9.5px] text-degraded"
                      >
                        Non-ZDR
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                      · {quotaScope}
                    </span>
                  </div>
                </div>
                <span dir="ltr" className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                  {formatCompact(provider.estimatedDailyRequests * keysPerProvider)}/d ·{' '}
                  {formatCompact(provider.estimatedDailyTokens * keysPerProvider)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Project / Team Keys Slider (1-3) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-inset px-3.5 py-2.5">
        <label htmlFor="quota-backup-keys-slider" className="text-xs font-medium text-foreground">
          {t.calculator.backupKeysLabel}:{' '}
          <span dir="ltr" className="font-mono text-verified">
            {keysPerProvider}x
          </span>
        </label>
        <div className="flex items-center gap-3">
          <input
            id="quota-backup-keys-slider"
            type="range"
            min={1}
            max={3}
            step={1}
            value={keysPerProvider}
            onChange={(e) => {
              hydratedRef.current = true;
              setKeysPerProvider(Number(e.target.value));
            }}
            className="w-32 cursor-pointer accent-emerald-500"
          />
          {compact && (
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium instrument-press',
                copiedLink
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border-strong bg-surface text-foreground hover:bg-surface-hover',
              )}
            >
              {copiedLink ? <Check className="size-3" /> : <Link2 className="size-3" />}
              <span>{copiedLink ? t.common.copied : t.calculator.copyShareLink}</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet, Muted Equivalent Paid Footnote & Conservative Baseline Note */}
      <div className="space-y-1 text-[11px] text-muted-foreground">
        <p>
          {formatMessage(t.calculator.paidEstimateFootnote, {
            amount: Math.round(metrics.monthlyValueUsd),
          })}
        </p>
        <p>
          Conservative baseline counts 1x key/provider using pool-deduped limits (shared-pool
          providers share one quota across models; per-model limits apply per chat model).
        </p>
      </div>
    </div>
  );
}

/**
 * Lazy-loaded accessible modal wrapper for opening the Free Quota Capacity Calculator from `/`, `/keys`, or `⌘K`.
 */
export function QuotaCalculatorModal() {
  const { calculatorOpen, closeCalculator } = useWireseal();
  const { t } = useI18n();
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, calculatorOpen);

  if (!calculatorOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-calc-modal-title"
    >
      <div
        onClick={closeCalculator}
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
      />
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="modal-enter relative z-10 max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-border-strong bg-background p-6 text-foreground shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="quota-calc-modal-title" className="text-base font-semibold tracking-tight">
              {t.calculator.title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t.calculator.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={closeCalculator}
            aria-label={t.common.close}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
          >
            <X className="size-4" />
          </button>
        </div>

        <QuotaCalculator compact />
      </div>
    </div>
  );
}
