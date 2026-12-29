// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ALL_MODELS, WIRESEAL_HEADERS, type WiresealModel } from '@wireseal/shared';
import {
  decryptUserProviderCredentialForModel,
  listUserCredentials,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { getCloudflareEnv, readRuntimeEnvVar } from '@/lib/runtime-env';

const BatchVerifySchema = z.object({
  modelIds: z.array(z.string().min(1).max(160)).max(3).optional(),
  maxModels: z.number().int().min(1).max(3).default(3),
});

const BATCH_RATE_WINDOW_MS = 120_000;
const batchLastHit = new Map<string, number>();

const ECHOED_API_KEY_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|sk_[A-Za-z0-9_-]{8,}|wsl_live_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,}|kilo_(?:pat|bot)_[A-Za-z0-9_-]{8,}|rqsty-[A-Za-z0-9_-]{8,}|vaaya_sk_[A-Za-z0-9_-]{8,}|kado_(?:live|eu)_[A-Za-z0-9_-]{8,}|thk_live_[A-Za-z0-9_-]{8,}|rc_live_[A-Za-z0-9_-]{8,}|rc-[A-Za-z0-9_-]{8,}|ms-[A-Za-z0-9_-]{8,})\b/g;

function scrubSecretFromText(
  text: string,
  ...secrets: ReadonlyArray<string | null | undefined>
): string {
  let sanitized = text;
  if (!sanitized) return sanitized;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 6) continue;
    sanitized = sanitized.split(trimmed).join('[REDACTED]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed && encoded.length >= 6) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized.replace(ECHOED_API_KEY_PATTERN, '[REDACTED]');
}

interface BatchVerifyResultItem {
  readonly modelId: string;
  readonly ok: boolean;
  readonly passed?: boolean;
  readonly provider?: string;
  readonly receiptId?: string;
  readonly trustScore?: number | null;
  readonly latencyMs?: number;
  readonly error?: string;
}

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor || actor.isDemo) {
    return NextResponse.json(
      {
        error: 'Sign in and connect a free provider in /keys to run opt-in TrustScore challenges ($0 operator spend).',
        code: 'auth_required',
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const nowMs = Date.now();
  const prev = batchLastHit.get(actor.userId) ?? 0;
  if (nowMs - prev < BATCH_RATE_WINDOW_MS) {
    const retryAfterSec = Math.max(1, Math.ceil((BATCH_RATE_WINDOW_MS - (nowMs - prev)) / 1000));
    return NextResponse.json(
      {
        error: `Please wait ${retryAfterSec} seconds between batch TrustScore challenges.`,
        code: 'rate_limited',
      },
      {
        status: 429,
        headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfterSec) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Malformed JSON body.', code: 'invalid_json' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const parsed = BatchVerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid batch verification payload.' }, { status: 400 });
  }

  // Reserve cooldown slot atomically BEFORE async credential loading / upstream work
  // so concurrent duplicate requests cannot bypass the 120s window.
  batchLastHit.set(actor.userId, nowMs);
  if (batchLastHit.size > 512) {
    const oldest = batchLastHit.keys().next().value;
    if (oldest) batchLastHit.delete(oldest);
  }
  const releaseCooldownSlot = () => {
    if (batchLastHit.get(actor.userId) === nowMs) {
      if (prev > 0) batchLastHit.set(actor.userId, prev);
      else batchLastHit.delete(actor.userId);
    }
  };

  const creds = await listUserCredentials(actor);
  const connectedProviders = new Set(creds.map((c) => c.provider));
  if (connectedProviders.size === 0) {
    releaseCooldownSlot();
    return NextResponse.json(
      {
        error: 'Connect at least one free provider in /keys before running pool verification.',
        code: 'no_connected_providers',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const maxModels = parsed.data.maxModels;
  let targets: WiresealModel[] = [];
  if (parsed.data.modelIds && parsed.data.modelIds.length > 0) {
    for (const id of parsed.data.modelIds) {
      const m = ALL_MODELS.find(
        (cand) => cand.id === id && cand.routes.some((r) => connectedProviders.has(r.provider)),
      );
      if (m) targets.push(m);
    }
  } else {
    // Prefer flagship & fast models connected to the user's pool
    const eligible = ALL_MODELS.filter((m) =>
      m.routes.some((r) => connectedProviders.has(r.provider)),
    );
    const prioritized = [
      ...eligible.filter((m) => m.isFlagship),
      ...eligible.filter((m) => !m.isFlagship),
    ];
    targets = prioritized.slice(0, maxModels);
  }

  if (targets.length === 0) {
    releaseCooldownSlot();
    return NextResponse.json(
      { error: 'No eligible models match your connected providers.', code: 'no_eligible_models' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const cfEnv = await getCloudflareEnv();
  const verifierBinding = cfEnv?.VERIFIER;
  const [internalUrl, internalSecret, fallbackUrl] = await Promise.all([
    readRuntimeEnvVar('VERIFIER_INTERNAL_URL'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('VERIFIER_URL'),
  ]);
  const httpBase = (internalUrl || fallbackUrl || '').replace(/\/+$/, '');

  // Run sequentially so verifier KV writes (`models:status:latest`) never race or clobber one another
  const results: BatchVerifyResultItem[] = [];
  for (const model of targets.slice(0, maxModels)) {
    const cred = await decryptUserProviderCredentialForModel(actor, model);
    if (!cred) {
      results.push({
        modelId: model.id,
        ok: false,
        error: 'No matching credential in vault.',
      });
      continue;
    }
    const nonce = `pool-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      if (verifierBinding && typeof verifierBinding.runLiveProof === 'function') {
        const out = await verifierBinding.runLiveProof({
          modelId: model.id,
          nonce,
          upstreamOverride: cred.provider,
          providerApiKey: cred.apiKey,
          skipGlobalStatusMutation: false,
        });
        const passed = Boolean(out.passed);
        results.push({
          modelId: model.id,
          ok: true,
          passed,
          provider: out.receipt.upstreamProvider,
          receiptId: out.receipt.receiptId,
          trustScore:
            typeof out.telemetry?.trustScore === 'number' &&
            Number.isFinite(out.telemetry.trustScore)
              ? out.telemetry.trustScore
              : null,
          latencyMs: out.durationMs ?? out.receipt.latencyMs ?? 0,
        });
        continue;
      }

      if (httpBase && internalSecret) {
        const res = await fetch(`${httpBase}/internal/live-proof`, {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Internal-Secret': internalSecret,
            [WIRESEAL_HEADERS.PROVIDER_KEY]: cred.apiKey,
          },
          body: JSON.stringify({
            modelId: model.id,
            nonce,
            upstreamOverride: cred.provider,
            skipGlobalStatusMutation: false,
          }),
          signal: AbortSignal.timeout(22_000),
        });
        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => {});
          results.push({
            modelId: model.id,
            ok: false,
            provider: cred.provider,
            error: 'Verifier endpoint returned an unexpected redirect.',
          });
          continue;
        }
        const data = (await res.json().catch(() => ({}))) as {
          passed?: boolean;
          receipt?: { receiptId?: string; upstreamProvider?: string; latencyMs?: number };
          telemetry?: { trustScore?: number };
          durationMs?: number;
          message?: string;
          error?: string;
        };
        if (!res.ok || !data.receipt?.receiptId) {
          const rawErr = data.message ?? data.error ?? `HTTP ${res.status}`;
          results.push({
            modelId: model.id,
            ok: false,
            provider: cred.provider,
            error: scrubSecretFromText(rawErr, cred.apiKey, internalSecret).slice(0, 140),
          });
          continue;
        }
        const passed = Boolean(data.passed);
        results.push({
          modelId: model.id,
          ok: true,
          passed,
          provider: data.receipt.upstreamProvider ?? cred.provider,
          receiptId: data.receipt.receiptId,
          trustScore:
            typeof data.telemetry?.trustScore === 'number' &&
            Number.isFinite(data.telemetry.trustScore)
              ? data.telemetry.trustScore
              : null,
          latencyMs: data.durationMs ?? data.receipt.latencyMs ?? 0,
        });
        continue;
      }

      results.push({
        modelId: model.id,
        ok: false,
        provider: cred.provider,
        error: 'Verifier binding unavailable.',
      });
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : 'Challenge failed.';
      results.push({
        modelId: model.id,
        ok: false,
        provider: cred.provider,
        error: scrubSecretFromText(rawErr, cred.apiKey, internalSecret).slice(0, 140),
      });
    }
  }

  // Prune stale rate map entries occasionally
  for (const [k, ts] of batchLastHit.entries()) {
    if (nowMs - ts > BATCH_RATE_WINDOW_MS) batchLastHit.delete(k);
  }

  return NextResponse.json(
    {
      ok: true,
      checkedAt: new Date(nowMs).toISOString(),
      results,
    },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
