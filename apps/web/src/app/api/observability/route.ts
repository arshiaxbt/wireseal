// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createNeonHttpDb, user, userObservabilityConfigs } from '@wireseal/db';
import { decryptSecret, encryptSecret } from '@wireseal/shared';
import { buildSentryEnvelope, parseSentryDsn } from '@wireseal/shared/telemetry/sentry';
import {
  getVaultMasterKey,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { mutateForUser } from '@/lib/user-mutation';
import { getCloudflareEnv } from '@/lib/runtime-env';
import { assertSafeHttpsWebhookUrl as assertSafeHttpsWebhookUrlGuard } from '@/lib/ssrf-guard';

const OBSERVABILITY_TARGETS = [
  'otlp',
  'langfuse',
  'helicone',
  'posthog',
  'sentry',
  'discord',
  'webhook',
] as const;

type ObservabilityTarget = (typeof OBSERVABILITY_TARGETS)[number];

const OBSERVABILITY_EVENTS = [
  'trace',
  'silent_swap',
  'tool_blocked',
  'quota_exhausted',
  'credential_expiring',
] as const;

const MAX_CONFIGS_PER_USER = 5;
const TEST_PING_WINDOW_MS = 60_000;
const MAX_TEST_PINGS_PER_WINDOW = 6;
const testPingHits = new Map<string, number[]>();

function checkAndRecordTestPingRateLimit(userId: string, nowMs: number): boolean {
  const existing = testPingHits.get(userId) ?? [];
  const recent = existing.filter((ts) => nowMs - ts < TEST_PING_WINDOW_MS);
  if (recent.length >= MAX_TEST_PINGS_PER_WINDOW) {
    testPingHits.set(userId, recent);
    return false;
  }
  recent.push(nowMs);
  testPingHits.set(userId, recent);
  if (testPingHits.size > 512) {
    for (const [key, timestamps] of testPingHits.entries()) {
      const kept = timestamps.filter((ts) => nowMs - ts < TEST_PING_WINDOW_MS);
      if (kept.length === 0) testPingHits.delete(key);
      else testPingHits.set(key, kept);
      if (testPingHits.size <= 512) break;
    }
    if (testPingHits.size > 512) {
      const oldest = testPingHits.keys().next().value;
      if (oldest !== undefined) testPingHits.delete(oldest);
    }
  }
  return true;
}

function assertSafeHttpsWebhookUrl(rawUrl: string, targetType?: ObservabilityTarget): URL {
  return assertSafeHttpsWebhookUrlGuard(rawUrl, {
    allowUsername: targetType === 'sentry',
  });
}

async function decryptObsFieldWithFallback(
  envelope: { readonly ciphertext: string; readonly iv: string; readonly authTag: string },
  masterKey: string,
  aad: string,
): Promise<string> {
  const wrapped = {
    algorithm: 'AES-256-GCM' as const,
    ciphertext: envelope.ciphertext,
    iv: envelope.iv,
    authTag: envelope.authTag,
  };
  try {
    return await decryptSecret(wrapped, masterKey, aad);
  } catch {
    return await decryptSecret(wrapped, masterKey, undefined);
  }
}

function buildEndpointHint(url: URL): string {
  const path = url.pathname.length > 18 ? `${url.pathname.slice(0, 15)}...` : url.pathname;
  return `${url.origin}${path}`;
}

async function invalidateObsKv(userId: string): Promise<void> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (kv && typeof kv.delete === 'function') {
      await kv.delete(`obs:v1:${userId}`);
    }
  } catch {
    // Non-fatal
  }
}

const CreateObsSchema = z.object({
  action: z.enum(['create', 'test']).default('create'),
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(64).default('Observability Sink'),
  targetType: z.enum(OBSERVABILITY_TARGETS).optional(),
  endpointUrl: z.string().trim().min(10).max(512).optional(),
  secret: z.string().trim().max(512).optional().nullable(),
  events: z
    .array(z.enum(OBSERVABILITY_EVENTS))
    .min(1)
    .max(5)
    .default(['trace', 'silent_swap', 'tool_blocked', 'quota_exhausted']),
});

const PatchObsSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  name: z.string().trim().min(1).max(64).optional(),
  events: z.array(z.enum(OBSERVABILITY_EVENTS)).min(1).max(5).optional(),
});

const DeleteObsSchema = z.object({
  id: z.string().min(1),
});

const publicConfigColumns = {
  id: userObservabilityConfigs.id,
  name: userObservabilityConfigs.name,
  targetType: userObservabilityConfigs.targetType,
  enabled: userObservabilityConfigs.enabled,
  endpointHint: userObservabilityConfigs.endpointHint,
  hasSecret: sql<boolean>`${userObservabilityConfigs.secretCiphertext} IS NOT NULL`,
  eventsJson: userObservabilityConfigs.eventsJson,
  createdAt: userObservabilityConfigs.createdAt,
};

function formatConfig<T extends { eventsJson: string }>(row: T) {
  const { eventsJson, ...config } = row;
  let events: string[] = [];
  try {
    const parsed: unknown = JSON.parse(eventsJson);
    if (Array.isArray(parsed)) events = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    // Keep malformed legacy event lists empty.
  }
  return { ...config, events };
}

const LangfuseResponseSchema = z.object({
  successes: z.array(z.object({ id: z.string() })).default([]),
  errors: z.array(z.object({
    id: z.string(),
    status: z.number().optional(),
    message: z.string().optional(),
    error: z.string().optional(),
  })).default([]),
});

async function langfuseTestError(response: Response, eventId: string): Promise<string | null> {
  const parsed = LangfuseResponseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return 'Invalid Langfuse ingestion response.';
  const rejected = parsed.data.errors.find((entry) => entry.id === eventId);
  if (rejected) {
    const detail = (rejected.message || rejected.error)?.slice(0, 256);
    const status = rejected.status ? ` (HTTP ${rejected.status})` : '';
    return `Langfuse rejected the test event${status}.${detail ? ` ${detail}` : ''}`;
  }
  return parsed.data.successes.some((entry) => entry.id === eventId)
    ? null
    : 'Langfuse did not acknowledge the test event.';
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (actor.isDemo) {
    return NextResponse.json({ configs: [], mode: 'demo' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ configs: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const db = createNeonHttpDb(databaseUrl);
    const rows = await db
      .select(publicConfigColumns)
      .from(userObservabilityConfigs)
      .where(eq(userObservabilityConfigs.userId, actor.userId))
      .orderBy(desc(userObservabilityConfigs.createdAt));

    return NextResponse.json(
      { configs: rows.map(formatConfig) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to load observability configurations.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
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
    return NextResponse.json({ error: 'Sign in to configure observability exports.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = CreateObsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid observability configuration.' }, { status: 400 });
  }

  if (parsed.data.action === 'test') {
    if (!checkAndRecordTestPingRateLimit(actor.userId, Date.now())) {
      return NextResponse.json(
        { error: 'Too many test pings. Please wait a minute before testing again.' },
        { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
      );
    }

    let targetType = parsed.data.targetType;
    let rawEndpoint = parsed.data.endpointUrl;
    let decryptedSecret: string | null = parsed.data.secret ?? null;

    if (parsed.data.id && !rawEndpoint) {
      const [databaseUrl, masterKey] = await Promise.all([
        readRuntimeEnvVar('DATABASE_URL'),
        getVaultMasterKey(false),
      ]);
      if (!databaseUrl || !masterKey) {
        return NextResponse.json({ error: 'Vault encryption unavailable.' }, { status: 503 });
      }
      try {
        const db = createNeonHttpDb(databaseUrl);
        const rows = await db
          .select()
          .from(userObservabilityConfigs)
          .where(
            and(
              eq(userObservabilityConfigs.id, parsed.data.id),
              eq(userObservabilityConfigs.userId, actor.userId),
            ),
          )
          .limit(1);
        const row = rows[0];
        if (!row) {
          return NextResponse.json({ error: 'Observability configuration not found.' }, { status: 404 });
        }
        targetType = row.targetType as ObservabilityTarget;
        rawEndpoint = await decryptObsFieldWithFallback(
          {
            ciphertext: row.endpointCiphertext,
            iv: row.endpointIv,
            authTag: row.endpointAuthTag,
          },
          masterKey,
          `${actor.userId}:obs:${row.id}:endpoint`,
        );
        if (row.secretCiphertext && row.secretIv && row.secretAuthTag) {
          decryptedSecret = await decryptObsFieldWithFallback(
            {
              ciphertext: row.secretCiphertext,
              iv: row.secretIv,
              authTag: row.secretAuthTag,
            },
            masterKey,
            `${actor.userId}:obs:${row.id}:secret`,
          );
        }
      } catch {
        return NextResponse.json(
          { error: 'Failed to load observability configuration.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    if (!targetType || !rawEndpoint) {
      return NextResponse.json({ error: 'Target type and endpoint URL are required.' }, { status: 400 });
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafeHttpsWebhookUrl(rawEndpoint, targetType);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid HTTPS endpoint URL.' },
        { status: 400 },
      );
    }

    try {
      let fetchUrl = safeUrl.toString();
      let fetchHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Wireseal-Event': 'wireseal_test_ping',
      };
      let fetchBody: string;
      let langfuseEventId: string | undefined;

      if (targetType === 'sentry' && safeUrl.username) {
        const parsedDsn = parseSentryDsn(safeUrl.toString());
        if (!parsedDsn) {
          return NextResponse.json(
            { error: 'Invalid Sentry DSN format.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const envelope = buildSentryEnvelope(
          parsedDsn,
          'Wireseal observability test ping connected.',
          {
            service: 'wireseal-gateway',
            level: 'info',
            tags: { source: 'wireseal', test: true },
          },
        );
        fetchUrl = envelope.url;
        fetchHeaders = envelope.headers;
        fetchBody = envelope.body;
      } else if (targetType === 'posthog') {
        fetchBody = JSON.stringify({
          api_key: decryptedSecret ?? '',
          event: 'wireseal_test_ping',
          distinct_id: 'wireseal_test',
          properties: { source: 'wireseal', test: true },
        });
      } else if (targetType === 'langfuse') {
        langfuseEventId = crypto.randomUUID();
        if (decryptedSecret) {
          fetchHeaders.Authorization = decryptedSecret.startsWith('Basic ')
            ? decryptedSecret
            : `Basic ${Buffer.from(decryptedSecret, 'utf8').toString('base64')}`;
        }
        fetchBody = JSON.stringify({
          batch: [
            {
              id: langfuseEventId,
              type: 'event-create',
              timestamp: new Date().toISOString(),
              body: {
                id: crypto.randomUUID(),
                name: 'wireseal_test_ping',
                metadata: { test: true },
              },
            },
          ],
        });
      } else if (targetType === 'discord') {
        fetchBody = JSON.stringify({
          username: 'Wireseal Gateway',
          content: 'Wireseal observability test ping connected.',
        });
      } else {
        if (decryptedSecret && targetType !== 'webhook') {
          fetchHeaders.Authorization = decryptedSecret.includes(' ')
            ? decryptedSecret
            : `Bearer ${decryptedSecret}`;
        }
        fetchBody = JSON.stringify({
          object: 'wireseal.observability_test',
          target: targetType,
          timestamp: new Date().toISOString(),
          message: 'Zero-PII observability ping from Wireseal Gateway.',
        });
      }

      const res = await fetch(fetchUrl, {
        method: 'POST',
        headers: fetchHeaders,
        body: fetchBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(4_500),
      });
      if (res.status >= 300 && res.status < 400) {
        return NextResponse.json(
          { ok: false, status: res.status, error: 'Redirects are blocked for webhook safety.' },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      if (langfuseEventId && res.ok) {
        const error = await langfuseTestError(res, langfuseEventId);
        if (error) {
          return NextResponse.json(
            { ok: false, status: res.status, error },
            { status: 200, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      }
      return NextResponse.json(
        { ok: res.ok, status: res.status },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Connection timed out.' },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  if (!parsed.data.targetType || !parsed.data.endpointUrl) {
    return NextResponse.json({ error: 'Invalid observability configuration.' }, { status: 400 });
  }

  let safeUrl: URL;
  try {
    safeUrl = assertSafeHttpsWebhookUrl(parsed.data.endpointUrl, parsed.data.targetType);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid HTTPS endpoint URL.' },
      { status: 400 },
    );
  }

  const [databaseUrl, masterKey] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    getVaultMasterKey(false),
  ]);
  if (!databaseUrl || !masterKey) {
    return NextResponse.json({ error: 'Vault encryption unavailable.' }, { status: 503 });
  }

  try {
    const db = createNeonHttpDb(databaseUrl);
    const id = `obs_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const encEndpoint = await encryptSecret(
      safeUrl.toString(),
      masterKey,
      `${actor.userId}:obs:${id}:endpoint`,
    );
    const encSecret = parsed.data.secret
      ? await encryptSecret(
          parsed.data.secret,
          masterKey,
          `${actor.userId}:obs:${id}:secret`,
        )
      : null;

    const now = new Date();
    const inserted = await mutateForUser(db, actor.userId, sql`
      INSERT INTO ${userObservabilityConfigs} (
        id, user_id, name, target_type, enabled, endpoint_ciphertext, endpoint_iv, endpoint_auth_tag,
        endpoint_hint, secret_ciphertext, secret_iv, secret_auth_tag, events_json, created_at, updated_at
      )
      SELECT ${id}, ${actor.userId}, ${parsed.data.name}, ${parsed.data.targetType}, true,
             ${encEndpoint.ciphertext}, ${encEndpoint.iv}, ${encEndpoint.authTag}, ${buildEndpointHint(safeUrl)},
             ${encSecret?.ciphertext ?? null}, ${encSecret?.iv ?? null}, ${encSecret?.authTag ?? null},
             ${JSON.stringify(parsed.data.events)}, ${now.toISOString()}, ${now.toISOString()}
      FROM ${user} WHERE id = ${actor.userId}
        AND (SELECT count(*) FROM ${userObservabilityConfigs} WHERE user_id = ${actor.userId})
            < ${MAX_CONFIGS_PER_USER}
      RETURNING id
    `);
    if (inserted.length !== 1) {
      return NextResponse.json(
        { error: `Maximum ${MAX_CONFIGS_PER_USER} observability destinations per account.` },
        { status: 400 },
      );
    }

    await invalidateObsKv(actor.userId);

    return NextResponse.json(
      {
        config: {
          id,
          name: parsed.data.name,
          targetType: parsed.data.targetType,
          enabled: true,
          endpointHint: buildEndpointHint(safeUrl),
          hasSecret: Boolean(encSecret),
          events: parsed.data.events,
          createdAt: now.toISOString(),
        },
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to save observability configuration.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PATCH(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor || actor.isDemo) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }
  const parsed = PatchObsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid update payload.' }, { status: 400 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  }
  try {
    const db = createNeonHttpDb(databaseUrl);
    const [updated] = await db
      .update(userObservabilityConfigs)
      .set({
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.events !== undefined ? { eventsJson: JSON.stringify(parsed.data.events) } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userObservabilityConfigs.id, parsed.data.id),
          eq(userObservabilityConfigs.userId, actor.userId),
        ),
      )
      .returning(publicConfigColumns);
    if (!updated) {
      return NextResponse.json(
        { error: 'Observability configuration not found.', code: 'not_found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    await invalidateObsKv(actor.userId);
    return NextResponse.json(
      { ok: true, config: formatConfig(updated) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to update observability configuration.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function DELETE(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor || actor.isDemo) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }
  const parsed = DeleteObsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid delete payload.' }, { status: 400 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  }
  try {
    const db = createNeonHttpDb(databaseUrl);
    await db
      .delete(userObservabilityConfigs)
      .where(
        and(
          eq(userObservabilityConfigs.id, parsed.data.id),
          eq(userObservabilityConfigs.userId, actor.userId),
        ),
      );

    await invalidateObsKv(actor.userId);
    return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json(
      { error: 'Failed to delete observability configuration.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
