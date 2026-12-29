// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ALL_MODELS, parseModelSlugModifiers, resolveModelOrAlias, type WiresealModel } from '@wireseal/shared';
import {
  decryptUserProviderCredentialForModel,
  listUserCredentials,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { resolveLiveProofTransport } from '@/lib/live-proof-transport';

const BatchVerifySchema = z.object({
  modelIds: z.array(z.string().min(1).max(160)).max(3).optional(),
  maxModels: z.number().int().min(1).max(3).default(3),
  zdrOnly: z.boolean().optional(),
});

const BATCH_RATE_WINDOW_MS = 120_000;
const batchLastHit = new Map<string, number>();

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function strictUnavailable() {
  return fail(422, 'zdr_unavailable', 'No connected ZDR route is available for this challenge.');
}

function scoreTotal(score: unknown): number | null {
  const total = score && typeof score === 'object' && 'total' in score ? score.total : score;
  return typeof total === 'number' && Number.isFinite(total) && total >= 0 && total <= 100
    ? total
    : null;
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'invalid_json', 'Malformed JSON body.');
  }
  const parsed = BatchVerifySchema.safeParse(body);
  if (!parsed.success) return fail(400, 'invalid_batch', 'Invalid batch verification payload.');

  // Check and reserve together, after the last asynchronous request body read.
  const nowMs = Date.now();
  const prev = batchLastHit.get(actor.userId);
  if (prev !== undefined && nowMs - prev < BATCH_RATE_WINDOW_MS) {
    const retryAfterSec = Math.ceil((BATCH_RATE_WINDOW_MS - (nowMs - prev)) / 1000);
    return NextResponse.json(
      { error: `Please wait ${retryAfterSec} seconds between batch TrustScore challenges.`, code: 'rate_limited' },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfterSec) } },
    );
  }
  for (const [id, ts] of batchLastHit) {
    if (nowMs - ts >= BATCH_RATE_WINDOW_MS) batchLastHit.delete(id);
  }
  batchLastHit.set(actor.userId, nowMs);
  if (batchLastHit.size > 512) {
    const oldest = batchLastHit.keys().next().value;
    if (oldest) batchLastHit.delete(oldest);
  }

  let dispatched = false;
  try {
    const { maxModels, modelIds, zdrOnly = false } = parsed.data;
    const creds = await listUserCredentials(actor);
    const connected = new Set(creds.map(c => c.provider));
    if (!connected.size) {
      return zdrOnly || modelIds?.some(id => parseModelSlugModifiers(id).modifiers.zdr) ? strictUnavailable() :
        fail(400, 'no_connected_providers', 'Connect at least one free provider in /keys before running pool verification.');
    }
    const eligible = (model: WiresealModel, strict: boolean) => model.routes.some(
      route => connected.has(route.provider) && (!strict || route.privacyPolicy === 'zdr'),
    );
    const targets = new Map<string, { model: WiresealModel; strict: boolean }>();
    if (modelIds?.length) {
      for (const id of modelIds) {
        const resolved = resolveModelOrAlias(id);
        if (!resolved) {
          if (zdrOnly || parseModelSlugModifiers(id).modifiers.zdr) return strictUnavailable();
          continue;
        }
        const { model } = resolved;
        // A duplicate or alias cannot weaken an earlier explicit ZDR request.
        const strict = zdrOnly || Boolean(resolved.modifiers?.zdr || targets.get(model.id)?.strict);
        if (!eligible(model, strict)) {
          if (strict) return strictUnavailable();
          continue;
        }
        targets.set(model.id, { model, strict });
      }
    } else {
      const models = ALL_MODELS.filter(model => eligible(model, zdrOnly));
      models.sort((a, b) => Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship)));
      for (const model of models.slice(0, maxModels)) targets.set(model.id, { model, strict: zdrOnly });
    }
    if (!targets.size) {
      return zdrOnly ? strictUnavailable() :
        fail(400, 'no_eligible_models', 'No eligible models match your connected providers.');
    }
    const transport = await resolveLiveProofTransport();
    if (!transport) return fail(503, 'verifier_unavailable', 'Verifier binding unavailable.');

    // Keep probes sequential so the verifier's global status writes do not race.
    const results: BatchVerifyResultItem[] = [];
    for (const { model, strict } of targets.values()) {
      if (results.length >= maxModels) break;
      if (request.signal.aborted) return fail(499, 'client_aborted', 'Challenge cancelled.');
      const cred = await decryptUserProviderCredentialForModel(actor, model, undefined, { zdrOnly: strict });
      if (request.signal.aborted) return fail(499, 'client_aborted', 'Challenge cancelled.');
      if (strict && (!cred || !model.routes.some(r => r.provider === cred.provider && r.privacyPolicy === 'zdr'))) {
        return strictUnavailable();
      }
      if (!cred) {
        results.push({ modelId: model.id, ok: false, error: 'No matching credential in vault.' });
        continue;
      }

      dispatched = true;
      const outcome = await transport({
        modelId: model.id + (strict ? ':zdr' : ''),
        nonce: `pool-${crypto.randomUUID()}`,
        upstreamOverride: cred.provider,
        providerApiKey: cred.apiKey,
        quotaSource: cred.quotaSource,
        skipGlobalStatusMutation: false,
      }, request.signal);

      if (!outcome.ok) {
        if (outcome.status === 499 || (strict && outcome.status === 422)) {
          return fail(outcome.status, outcome.code, outcome.message);
        }
        results.push({ modelId: model.id, provider: cred.provider, ok: false, error: outcome.message.slice(0, 140) });
        continue;
      }
      const { receipt, passed, telemetry, durationMs } = outcome.data;
      results.push({
        modelId: model.id, ok: true, passed, provider: receipt.upstreamProvider, receiptId: receipt.receiptId,
        trustScore: scoreTotal(telemetry?.trustScore), latencyMs: durationMs ?? receipt.latencyMs ?? 0,
      });
    }
    return NextResponse.json(
      { ok: true, checkedAt: new Date(nowMs).toISOString(), results },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return fail(503, 'challenge_unavailable', 'Unable to load credentials or run the challenge.');
  } finally {
    if (!dispatched && batchLastHit.get(actor.userId) === nowMs) batchLastHit.delete(actor.userId);
  }
}
