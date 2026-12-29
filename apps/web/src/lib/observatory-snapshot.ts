// SPDX-License-Identifier: AGPL-3.0-only
import type { IntegrityRoute } from '@/components/observatory-integrity';

export interface ObservatoryProviderRow {
  readonly provider: string;
  readonly name: string;
  readonly authMode: 'oauth' | 'zero-signup' | 'byok';
  readonly zdr: boolean;
  readonly activeModelsCount: number;
  readonly silentSwapCount24h?: number;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly rateLimit429Pct: number | null;
  readonly p50TtftMs: number | null;
  readonly p95TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly avgLatencyMs: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatoryModelRouteRow {
  readonly modelId: string;
  readonly provider: string;
  readonly providerName: string;
  readonly zdr: boolean;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly p50TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatorySnapshot {
  readonly generated_at: string;
  readonly window: '24h';
  readonly data_source: 'analytics-engine' | 'live-rolling-kv' | 'receipt-store' | 'catalog-baseline';
  readonly summary: {
    readonly total_providers: number;
    readonly zdr_providers: number;
    readonly oauth_providers: number;
    readonly observed_providers_24h: number;
    readonly total_observed_calls_24h: number;
    readonly global_success_rate_pct: number | null;
    readonly global_429_rate_pct: number | null;
    readonly median_ttft_ms: number | null;
  };
  readonly providers: readonly ObservatoryProviderRow[];
  readonly fastest_routes: readonly ObservatoryModelRouteRow[];
  readonly integrity_routes?: readonly IntegrityRoute[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function measurement(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function percentage(value: unknown): boolean {
  return value === null || (typeof value === 'number' && value >= 0 && value <= 100);
}

function timestamp(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function route(value: unknown): value is Record<string, unknown> {
  return record(value) && typeof value.provider === 'string' && typeof value.zdr === 'boolean' &&
    count(value.observedCalls24h) && percentage(value.successRatePct) &&
    measurement(value.p50TtftMs) && measurement(value.p50TokPerSec) &&
    (value.lastObservedAt === null || timestamp(value.lastObservedAt));
}

function integrity(value: unknown): boolean {
  return record(value) && typeof value.modelId === 'string' &&
    (value.provider === null || typeof value.provider === 'string') &&
    count(value.observedCalls24h) && count(value.silentSwapCount24h) &&
    value.silentSwapCount24h <= value.observedCalls24h && percentage(value.modelMatchPct) &&
    (value.receiptId == null || typeof value.receiptId === 'string') &&
    (value.swapProviders === undefined || (Array.isArray(value.swapProviders) &&
      value.swapProviders.every((provider) => typeof provider === 'string')));
}

// Used by SSR, the public proxy and client refresh. A missing measurement is null, never zero.
export function isObservatorySnapshot(value: unknown): value is ObservatorySnapshot {
  if (!record(value) || !timestamp(value.generated_at) || value.window !== '24h' ||
    (value.data_source !== 'analytics-engine' && value.data_source !== 'live-rolling-kv' &&
      value.data_source !== 'receipt-store' && value.data_source !== 'catalog-baseline')) return false;
  const summary = value.summary;
  return record(summary) && count(summary.total_providers) && count(summary.zdr_providers) &&
    count(summary.oauth_providers) && count(summary.observed_providers_24h) &&
    count(summary.total_observed_calls_24h) && percentage(summary.global_success_rate_pct) &&
    percentage(summary.global_429_rate_pct) && measurement(summary.median_ttft_ms) &&
    Array.isArray(value.providers) && value.providers.length === summary.total_providers &&
    value.providers.every((p) => route(p) && typeof p.name === 'string' &&
      (p.authMode === 'oauth' || p.authMode === 'zero-signup' || p.authMode === 'byok') &&
      count(p.activeModelsCount) && percentage(p.rateLimit429Pct) &&
      measurement(p.p95TtftMs) && measurement(p.avgLatencyMs) &&
      (p.silentSwapCount24h === undefined || count(p.silentSwapCount24h))) &&
    Array.isArray(value.fastest_routes) && value.fastest_routes.every((r) =>
      route(r) && typeof r.modelId === 'string' && typeof r.providerName === 'string') &&
    (value.integrity_routes === undefined ||
      (Array.isArray(value.integrity_routes) && value.integrity_routes.every(integrity)));
}
