// SPDX-License-Identifier: AGPL-3.0-only
import { closeWiresealDb, createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import {
  bytesToBase64,
  fetchBoundedText,
  decryptSecret,
  type MediaModality,
  sha256Hex,
  validateSsrfHostname,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';

export type ObservabilityTargetType =
  | 'otlp'
  | 'langfuse'
  | 'helicone'
  | 'posthog'
  | 'sentry'
  | 'discord'
  | 'webhook';

export type ObservabilityEventType =
  | 'trace'
  | 'silent_swap'
  | 'tool_blocked'
  | 'quota_exhausted'
  | 'credential_expiring';

export interface EncryptedObservabilityConfigRecord {
  readonly id: string;
  readonly name: string;
  readonly targetType: ObservabilityTargetType;
  readonly enabled: boolean;
  readonly endpointCiphertext: string;
  readonly endpointIv: string;
  readonly endpointAuthTag: string;
  readonly secretCiphertext: string | null;
  readonly secretIv: string | null;
  readonly secretAuthTag: string | null;
  readonly events: readonly ObservabilityEventType[];
}

export type GenAiOperationName = 'chat' | 'text_completion' | MediaModality;

export interface ObservabilityBroadcastEvent {
  readonly eventType: ObservabilityEventType;
  readonly userId: string;
  readonly timestampIso: string;
  readonly receiptId?: string | null;
  readonly protocol?: string;
  readonly operationName?: GenAiOperationName;
  readonly modelRequested?: string;
  readonly modelServed?: string;
  readonly upstreamProvider?: string;
  readonly status?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly cacheReadInputTokens?: number;
  readonly finishReason?: string | null;
  readonly finishReasons?: readonly string[];
  readonly ttftMs?: number;
  readonly latencyMs?: number;
  readonly failoverCount?: number;
  readonly zdrEnforced?: boolean;
  readonly redactedCount?: number;
  readonly cacheStatus?: string;
  readonly detail?: string;
}

export const KV_OBSERVABILITY_PREFIX = 'obs:v1:';
export const OBSERVABILITY_KV_TTL_SECONDS = 21_600;
const OBSERVABILITY_ISOLATE_TTL_MS = 300_000;
const BROADCAST_TIMEOUT_MS = 4_000;

const isolateObsCache = new Map<
  string,
  { readonly configs: readonly EncryptedObservabilityConfigRecord[]; readonly cachedAtMs: number }
>();
// Keep counters only while a read can still populate a cache.
const activeObsReads = new Map<string, { generation: number; readers: number }>();

export function invalidateObservabilityIsolateCache(userId?: string): void {
  if (userId) {
    const active = activeObsReads.get(userId);
    if (active) active.generation++;
    isolateObsCache.delete(userId);
  } else {
    for (const active of activeObsReads.values()) active.generation++;
    isolateObsCache.clear();
  }
}

/**
 * Strict SSRF guard for user-configured observability & alert webhooks.
 * Enforces HTTPS-only and blocks loopback, RFC1918 private networks, link-local,
 * cloud metadata IPs, trailing-dot FQDNs, multicast/reserved IPv4, and private IPv6 literals.
 */
export function assertSafeOutboundWebhookUrl(
  rawUrl: string,
  targetType?: ObservabilityTargetType,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Observability endpoint must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Observability endpoint must use https://.');
  }
  // Standard Sentry DSNs embed the public key in parsed.username (never a password).
  const allowSentryPublicKey = targetType === 'sentry' && Boolean(parsed.username) && !parsed.password;
  if ((parsed.username || parsed.password) && !allowSentryPublicKey) {
    throw new Error('Observability endpoint URL must not embed credentials.');
  }
  const ssrfCheck = validateSsrfHostname(parsed.hostname);
  if (!ssrfCheck.safe) {
    if (ssrfCheck.reason === 'ipv4') {
      throw new Error('Private, reserved, or loopback IPv4 addresses are blocked by SSRF policy.');
    }
    if (ssrfCheck.reason === 'ipv6') {
      throw new Error('Private, multicast, or link-local IPv6 addresses are blocked by SSRF policy.');
    }
    throw new Error('Observability endpoint host is blocked by SSRF policy.');
  }
  return parsed;
}

function openObsDb(env: GatewayBindings) {
  if (env.NEON_HD?.connectionString) {
    return createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 1 });
  }
  if (env.DATABASE_URL) {
    return createNeonHttpDb(env.DATABASE_URL);
  }
  return null;
}

async function loadUserObservabilityConfigs(
  env: GatewayBindings,
  userId: string,
  nowMs: number,
): Promise<readonly EncryptedObservabilityConfigRecord[]> {
  if (!userId || userId.startsWith('playground:')) return [];

  const cached = isolateObsCache.get(userId);
  if (cached && nowMs - cached.cachedAtMs < OBSERVABILITY_ISOLATE_TTL_MS) {
    return cached.configs;
  }

  const kvKey = `${KV_OBSERVABILITY_PREFIX}${userId}`;
  const active = activeObsReads.get(userId) ?? { generation: 0, readers: 0 };
  activeObsReads.set(userId, active);
  active.readers++;
  const generation = active.generation;
  try {
    const fromKv = await env.GATEWAY_KV
      ?.get<readonly EncryptedObservabilityConfigRecord[]>(kvKey, 'json')
      .catch(() => null);
    if (active.generation !== generation) return [];
    const kvHit = Array.isArray(fromKv);
    const configs = kvHit ? fromKv : await readObservabilityDb(env, userId);
    if (active.generation !== generation) return [];

    if (isolateObsCache.size >= 512) {
      const first = isolateObsCache.keys().next().value;
      if (first !== undefined) isolateObsCache.delete(first);
    }
    isolateObsCache.set(userId, { configs, cachedAtMs: nowMs });
    if (!kvHit && env.GATEWAY_KV && configs.length > 0) {
      await env.GATEWAY_KV
        .put(kvKey, JSON.stringify(configs), { expirationTtl: OBSERVABILITY_KV_TTL_SECONDS })
        .catch(() => {});
    }
    return active.generation === generation ? configs : [];
  } finally {
    if (--active.readers === 0) activeObsReads.delete(userId);
  }
}

async function readObservabilityDb(
  env: GatewayBindings,
  userId: string,
): Promise<readonly EncryptedObservabilityConfigRecord[]> {
  const db = openObsDb(env);
  if (!db) return [];

  try {
    const rows = await db.query.userObservabilityConfigs.findMany({
      where: (table, { and, eq }) => and(eq(table.userId, userId), eq(table.enabled, true)),
    });
    return rows.map((r) => {
      let events: ObservabilityEventType[] = ['trace', 'silent_swap', 'tool_blocked', 'quota_exhausted'];
      try {
        const parsed = JSON.parse(r.eventsJson);
        if (Array.isArray(parsed)) {
          events = parsed.filter((e): e is ObservabilityEventType => typeof e === 'string');
        }
      } catch {
        // default events
      }
      return {
        id: r.id,
        name: r.name,
        targetType: r.targetType as ObservabilityTargetType,
        enabled: r.enabled,
        endpointCiphertext: r.endpointCiphertext,
        endpointIv: r.endpointIv,
        endpointAuthTag: r.endpointAuthTag,
        secretCiphertext: r.secretCiphertext,
        secretIv: r.secretIv,
        secretAuthTag: r.secretAuthTag,
        events,
      };
    });
  } catch {
    // The table may not exist yet in development.
    return [];
  } finally {
    await closeWiresealDb(db).catch(() => {});
  }
}

async function computeHmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomOtlpId(size: 8 | 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  if (bytes.every((byte) => byte === 0)) bytes[0] = 1;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function buildTargetPayload(
  targetType: ObservabilityTargetType,
  endpointUrl: string,
  secret: string | null,
  event: ObservabilityBroadcastEvent,
  pseudonymousUserId: string,
): Promise<{ readonly url: string; readonly headers: Record<string, string>; readonly body: string }> {
  const nowNano = `${Date.parse(event.timestampIso) || Date.now()}000000`;
  const startNano = `${Math.max(0, (Date.parse(event.timestampIso) || Date.now()) - (event.latencyMs ?? 0))}000000`;

  switch (targetType) {
    case 'otlp': {
      const operationName: GenAiOperationName =
        event.operationName ??
        (event.protocol === 'embeddings'
          ? 'embeddings'
          : event.protocol === 'text_completion'
            ? 'text_completion'
            : 'chat');
      const finishReasons = Array.isArray(event.finishReasons)
        ? event.finishReasons
            .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
            .map((r) => r.trim())
        : typeof event.finishReason === 'string' && event.finishReason.trim().length > 0
          ? [event.finishReason.trim()]
          : [];
      const attrs: Array<Record<string, unknown>> = [
        { key: 'gen_ai.provider.name', value: { stringValue: event.upstreamProvider ?? 'wireseal' } },
        { key: 'gen_ai.operation.name', value: { stringValue: operationName } },
        { key: 'gen_ai.request.model', value: { stringValue: event.modelRequested ?? '' } },
        { key: 'gen_ai.response.model', value: { stringValue: event.modelServed ?? '' } },
        { key: 'gen_ai.usage.input_tokens', value: { intValue: String(event.promptTokens ?? 0) } },
        { key: 'gen_ai.usage.output_tokens', value: { intValue: String(event.completionTokens ?? 0) } },
        ...(typeof event.cacheReadInputTokens === 'number' &&
        Number.isFinite(event.cacheReadInputTokens) &&
        event.cacheReadInputTokens >= 0
          ? [
              {
                key: 'gen_ai.usage.cache_read.input_tokens',
                value: { intValue: String(Math.floor(event.cacheReadInputTokens)) },
              },
            ]
          : []),
        ...(finishReasons.length > 0
          ? [
              {
                key: 'gen_ai.response.finish_reasons',
                value: {
                  arrayValue: {
                    values: finishReasons.map((reason) => ({ stringValue: reason })),
                  },
                },
              },
            ]
          : []),
        { key: 'wireseal.event_type', value: { stringValue: event.eventType } },
        { key: 'wireseal.receipt_id', value: { stringValue: event.receiptId ?? '' } },
        { key: 'wireseal.status', value: { intValue: String(event.status ?? 200) } },
        { key: 'wireseal.zdr', value: { boolValue: Boolean(event.zdrEnforced) } },
      ];
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (secret) {
        headers.Authorization = secret.includes(' ') ? secret : `Bearer ${secret}`;
      }
      return {
        url: endpointUrl,
        headers,
        body: JSON.stringify({
          resourceSpans: [
            {
              resource: {
                attributes: [{ key: 'service.name', value: { stringValue: 'wireseal-gateway' } }],
              },
              scopeSpans: [
                {
                  scope: { name: 'wireseal.observability', version: '1.37.0' },
                  schemaUrl: 'https://opentelemetry.io/schemas/1.37.0',
                  spans: [
                    {
                      traceId: event.receiptId
                        ? (await sha256Hex(event.receiptId)).slice(0, 32)
                        : randomOtlpId(16),
                      spanId: randomOtlpId(8),
                      name: `wireseal.${event.eventType}`,
                      kind: 3,
                      startTimeUnixNano: startNano,
                      endTimeUnixNano: nowNano,
                      attributes: attrs,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      };
    }

    case 'langfuse': {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (secret) {
        if (secret.includes(':') && !secret.startsWith('Basic ') && !secret.startsWith('Bearer ')) {
          headers.Authorization = `Basic ${bytesToBase64(new TextEncoder().encode(secret))}`;
        } else {
          headers.Authorization = secret.includes(' ') ? secret : `Bearer ${secret}`;
        }
      }
      const traceId = event.receiptId ?? `wsl_${Date.now()}`;
      return {
        url: endpointUrl,
        headers,
        body: JSON.stringify({
          batch: [
            {
              id: `gen_${traceId}`,
              type: 'generation-create',
              timestamp: event.timestampIso,
              body: {
                id: traceId,
                name: `wireseal:${event.eventType}`,
                model: event.modelServed ?? event.modelRequested ?? 'unknown',
                startTime: new Date(
                  Math.max(0, (Date.parse(event.timestampIso) || Date.now()) - (event.latencyMs ?? 0)),
                ).toISOString(),
                endTime: event.timestampIso,
                usage: {
                  input: event.promptTokens ?? 0,
                  output: event.completionTokens ?? 0,
                  unit: 'TOKENS',
                },
                metadata: {
                  wireseal_receipt_id: event.receiptId ?? null,
                  upstream_provider: event.upstreamProvider ?? null,
                  event_type: event.eventType,
                  status: event.status ?? 200,
                  failover_count: event.failoverCount ?? 0,
                  zdr_enforced: Boolean(event.zdrEnforced),
                },
              },
            },
          ],
        }),
      };
    }

    case 'posthog': {
      return {
        url: endpointUrl,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: secret ?? '',
          event: event.eventType === 'trace' ? '$ai_generation' : `wireseal_${event.eventType}`,
          distinct_id: pseudonymousUserId,
          timestamp: event.timestampIso,
          properties: {
            $ai_model: event.modelServed ?? event.modelRequested,
            $ai_provider: event.upstreamProvider,
            $ai_input_tokens: event.promptTokens ?? 0,
            $ai_output_tokens: event.completionTokens ?? 0,
            $ai_latency: event.latencyMs ? event.latencyMs / 1000 : 0,
            $ai_http_status: event.status ?? 200,
            wireseal_receipt_id: event.receiptId ?? null,
            wireseal_event_type: event.eventType,
            wireseal_zdr: Boolean(event.zdrEnforced),
            wireseal_failover_count: event.failoverCount ?? 0,
          },
        }),
      };
    }

    case 'discord': {
      const severityColor =
        event.eventType === 'silent_swap' || event.eventType === 'tool_blocked'
          ? 0xef4444
          : event.eventType === 'quota_exhausted' || event.eventType === 'credential_expiring'
            ? 0xf59e0b
            : 0x10b981;
      return {
        url: endpointUrl,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'Wireseal Gateway',
          embeds: [
            {
              title: `Wireseal ${event.eventType.replace(/_/g, ' ').toUpperCase()}`,
              color: severityColor,
              timestamp: event.timestampIso,
              fields: [
                ...(event.modelServed ? [{ name: 'Model', value: event.modelServed, inline: true }] : []),
                ...(event.upstreamProvider
                  ? [{ name: 'Provider', value: event.upstreamProvider, inline: true }]
                  : []),
                ...(event.status ? [{ name: 'Status', value: String(event.status), inline: true }] : []),
                ...(event.latencyMs
                  ? [{ name: 'Latency', value: `${event.latencyMs}ms`, inline: true }]
                  : []),
                ...(event.receiptId
                  ? [
                      {
                        name: 'Receipt',
                        value: `[${event.receiptId}](https://wireseal.dev/verify?receipt=${encodeURIComponent(event.receiptId)})`,
                        inline: false,
                      },
                    ]
                  : []),
                ...(event.detail ? [{ name: 'Detail', value: event.detail.slice(0, 300), inline: false }] : []),
              ],
            },
          ],
        }),
      };
    }

    case 'sentry': {
      const parsed = new URL(endpointUrl);
      const sentryKey = parsed.username || secret || '';
      const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (sentryKey && /^\d+$/.test(projectId)) {
        const storeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/store/`;
        return {
          url: storeUrl,
          headers: {
            'Content-Type': 'application/json',
            'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${sentryKey}, sentry_client=wireseal-gateway/1.0`,
          },
          body: JSON.stringify({
            level:
              event.eventType === 'silent_swap' || event.eventType === 'tool_blocked'
                ? 'error'
                : event.eventType === 'quota_exhausted'
                  ? 'warning'
                  : 'info',
            logger: 'wireseal.gateway',
            message: `wireseal.${event.eventType}: ${event.modelServed ?? event.modelRequested ?? 'unknown'} via ${event.upstreamProvider ?? 'wireseal'}`,
            tags: {
              wireseal_event: event.eventType,
              model_served: event.modelServed ?? '',
              upstream_provider: event.upstreamProvider ?? '',
            },
            extra: {
              receipt_id: event.receiptId ?? null,
              status: event.status ?? 200,
              latency_ms: event.latencyMs ?? null,
              detail: event.detail ?? null,
            },
          }),
        };
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Wireseal-Event': event.eventType,
      };
      if (secret) {
        headers.Authorization = secret.includes(' ') ? secret : `Bearer ${secret}`;
      }
      return {
        url: endpointUrl,
        headers,
        body: JSON.stringify({
          object: 'wireseal.observability_event',
          ...event,
          userId: pseudonymousUserId,
        }),
      };
    }

    case 'helicone': {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Wireseal-Event': event.eventType,
      };
      if (secret) {
        headers.Authorization = secret.includes(' ') ? secret : `Bearer ${secret}`;
        headers['Helicone-Auth'] = secret.includes(' ') ? secret : `Bearer ${secret}`;
      }
      return {
        url: endpointUrl,
        headers,
        body: JSON.stringify({
          providerRequest: {
            url: 'https://api.wireseal.dev/v1/chat/completions',
            json: { model: event.modelRequested ?? event.modelServed ?? 'unknown' },
            meta: {
              wireseal_event_type: event.eventType,
              wireseal_receipt_id: event.receiptId ?? '',
              wireseal_provider: event.upstreamProvider ?? '',
            },
          },
          providerResponse: {
            status: event.status ?? 200,
            json: {
              model: event.modelServed ?? event.modelRequested ?? 'unknown',
              usage: {
                prompt_tokens: event.promptTokens ?? 0,
                completion_tokens: event.completionTokens ?? 0,
              },
            },
          },
          timing: {
            startTime: { seconds: Math.floor((Date.parse(event.timestampIso) - (event.latencyMs ?? 0)) / 1000) },
            endTime: { seconds: Math.floor(Date.parse(event.timestampIso) / 1000) },
            timeToFirstToken: event.ttftMs ?? undefined,
          },
        }),
      };
    }

    case 'webhook':
    default: {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Wireseal-Event': event.eventType,
      };
      return {
        url: endpointUrl,
        headers,
        body: JSON.stringify({
          object: 'wireseal.observability_event',
          ...event,
          userId: pseudonymousUserId,
        }),
      };
    }
  }
}

async function decryptWithAadFallback(
  payload: { readonly ciphertext: string; readonly iv: string; readonly authTag: string },
  masterKey: string,
  aad: string,
): Promise<string> {
  try {
    return await decryptSecret(
      { algorithm: 'AES-256-GCM', ...payload },
      masterKey,
      aad,
    );
  } catch {
    return await decryptSecret({ algorithm: 'AES-256-GCM', ...payload }, masterKey);
  }
}

/**
 * Dispatches one or more zero-PII traces/smart alerts to all enabled user observability targets,
 * loading enabled configs and decrypting each matching destination AT MOST ONCE per batch.
 * Designed strictly for `ctx.waitUntil()` — swallows all errors so inference is never affected.
 */
export async function broadcastObservabilityEvents(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly events: readonly ObservabilityBroadcastEvent[];
  readonly nowMs?: number;
}): Promise<void> {
  try {
    const { env, fetchImpl, events } = options;
    if (events.length === 0) return;
    const masterKey = env.WIRESEAL_BYOK_MASTER_KEY?.trim();
    if (!masterKey) return;

    const userId = events[0]!.userId;
    if (events.some(event => event.userId !== userId)) {
      const byAccount = new Map<string, ObservabilityBroadcastEvent[]>();
      for (const event of events) {
        const batch = byAccount.get(event.userId);
        if (batch) batch.push(event);
        else byAccount.set(event.userId, [event]);
      }
      await Promise.allSettled(Array.from(byAccount.values(), batch =>
        broadcastObservabilityEvents({ ...options, events: batch }),
      ));
      return;
    }
    const configs = await loadUserObservabilityConfigs(env, userId, options.nowMs ?? Date.now());
    if (configs.length === 0) return;

    const neededEventTypes = new Set(events.map((e) => e.eventType));
    const matching = configs.filter(
      (cfg) => cfg.enabled && cfg.events.some((t) => neededEventTypes.has(t)),
    );
    if (matching.length === 0) return;

    const pseudonymousUserId = `wsl_${(await sha256Hex(userId)).slice(0, 16)}`;

    await Promise.allSettled(
      matching.map(async (cfg) => {
        const endpointUrl = await decryptWithAadFallback(
          {
            ciphertext: cfg.endpointCiphertext,
            iv: cfg.endpointIv,
            authTag: cfg.endpointAuthTag,
          },
          masterKey,
          `${userId}:obs:${cfg.id}:endpoint`,
        );
        assertSafeOutboundWebhookUrl(endpointUrl, cfg.targetType);

        let secret: string | null = null;
        if (cfg.secretCiphertext && cfg.secretIv && cfg.secretAuthTag) {
          secret = await decryptWithAadFallback(
            {
              ciphertext: cfg.secretCiphertext,
              iv: cfg.secretIv,
              authTag: cfg.secretAuthTag,
            },
            masterKey,
            `${userId}:obs:${cfg.id}:secret`,
          );
        }

        const applicableEvents = events.filter((e) => cfg.events.includes(e.eventType));
        await Promise.allSettled(
          applicableEvents.map(async (event) => {
            const payload = await buildTargetPayload(
              cfg.targetType,
              endpointUrl,
              secret,
              event,
              pseudonymousUserId,
            );
            const headers = { ...payload.headers };
            if (cfg.targetType === 'webhook' && secret) {
              const sig = await computeHmacSha256Hex(secret, payload.body);
              headers['X-Wireseal-Webhook-Signature'] = `sha256=${sig}`;
            }

            await fetchBoundedText(fetchImpl, payload.url, {
              method: 'POST',
              headers,
              body: payload.body,
            }, { timeoutMs: BROADCAST_TIMEOUT_MS, maxBytes: 0 });
          }),
        );
      }),
    );
  } catch {
    // Strictly non-fatal inside ctx.waitUntil()
  }
}

/**
 * Dispatches a single zero-PII trace or smart alert to all enabled user observability targets.
 */
export async function broadcastObservabilityEvent(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly event: ObservabilityBroadcastEvent;
  readonly nowMs?: number;
}): Promise<void> {
  return broadcastObservabilityEvents({
    env: options.env,
    fetchImpl: options.fetchImpl,
    events: [options.event],
    nowMs: options.nowMs,
  });
}
