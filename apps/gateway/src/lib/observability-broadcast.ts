// SPDX-License-Identifier: AGPL-3.0-only
import { closeWiresealDb, createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import { bytesToBase64, decryptSecret, sha256Hex } from '@wireseal/shared';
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

export interface ObservabilityBroadcastEvent {
  readonly eventType: ObservabilityEventType;
  readonly userId: string;
  readonly timestampIso: string;
  readonly receiptId?: string | null;
  readonly protocol?: string;
  readonly modelRequested?: string;
  readonly modelServed?: string;
  readonly upstreamProvider?: string;
  readonly status?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly ttftMs?: number;
  readonly latencyMs?: number;
  readonly failoverCount?: number;
  readonly zdrEnforced?: boolean;
  readonly redactedCount?: number;
  readonly cacheStatus?: string;
  readonly detail?: string;
}

export const KV_OBSERVABILITY_PREFIX = 'obs:v1:';
const OBSERVABILITY_KV_TTL_SECONDS = 300;
const OBSERVABILITY_ISOLATE_TTL_MS = 60_000;
const BROADCAST_TIMEOUT_MS = 4_000;

const isolateObsCache = new Map<
  string,
  { readonly configs: readonly EncryptedObservabilityConfigRecord[]; readonly cachedAtMs: number }
>();

export function invalidateObservabilityIsolateCache(userId?: string): void {
  if (userId) {
    isolateObsCache.delete(userId);
  } else {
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
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    throw new Error('Observability endpoint host is blocked by SSRF policy.');
  }
  // Reject IPv4 private / link-local / loopback / CGNAT / benchmark / multicast / reserved ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    ) {
      throw new Error('Private, reserved, or loopback IPv4 addresses are blocked by SSRF policy.');
    }
  }
  // Reject IPv6 ULA / link-local (fe80::/10) / multicast / NAT64 / 6to4 / discard / IPv4-mapped & compatible
  if (
    host.includes(':') &&
    (host === '::' ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      /^ff[0-9a-f]{2}:/.test(host) ||
      host.startsWith('64:ff9b:') ||
      host.startsWith('2002:') ||
      host.startsWith('100::') ||
      host.startsWith('::ffff:') ||
      /^::[0-9a-f.]+/.test(host))
  ) {
    throw new Error('Private, multicast, or link-local IPv6 addresses are blocked by SSRF policy.');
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
  if (env.GATEWAY_KV) {
    try {
      const fromKv = await env.GATEWAY_KV.get<readonly EncryptedObservabilityConfigRecord[]>(
        kvKey,
        'json',
      );
      if (Array.isArray(fromKv)) {
        isolateObsCache.set(userId, { configs: fromKv, cachedAtMs: nowMs });
        return fromKv;
      }
    } catch {
      // Fall through to Postgres
    }
  }

  const db = openObsDb(env);
  if (!db) {
    isolateObsCache.set(userId, { configs: [], cachedAtMs: nowMs });
    return [];
  }

  try {
    const rows = await db.query.userObservabilityConfigs.findMany({
      where: (table, { and, eq }) => and(eq(table.userId, userId), eq(table.enabled, true)),
    });
    const configs: EncryptedObservabilityConfigRecord[] = rows.map((r) => {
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

    if (isolateObsCache.size > 512) {
      const first = isolateObsCache.keys().next().value;
      if (first !== undefined) isolateObsCache.delete(first);
    }
    isolateObsCache.set(userId, { configs, cachedAtMs: nowMs });
    if (env.GATEWAY_KV) {
      await env.GATEWAY_KV
        .put(kvKey, JSON.stringify(configs), { expirationTtl: OBSERVABILITY_KV_TTL_SECONDS })
        .catch(() => {});
    }
    return configs;
  } catch {
    // Table may not exist yet in dev/unit test DBs — cache empty briefly
    isolateObsCache.set(userId, { configs: [], cachedAtMs: nowMs });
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

function buildTargetPayload(
  targetType: ObservabilityTargetType,
  endpointUrl: string,
  secret: string | null,
  event: ObservabilityBroadcastEvent,
  pseudonymousUserId: string,
): { readonly url: string; readonly headers: Record<string, string>; readonly body: string } {
  const nowNano = `${Date.parse(event.timestampIso) || Date.now()}000000`;
  const startNano = `${Math.max(0, (Date.parse(event.timestampIso) || Date.now()) - (event.latencyMs ?? 0))}000000`;

  switch (targetType) {
    case 'otlp': {
      const attrs = [
        { key: 'gen_ai.system', value: { stringValue: event.upstreamProvider ?? 'wireseal' } },
        { key: 'gen_ai.request.model', value: { stringValue: event.modelRequested ?? '' } },
        { key: 'gen_ai.response.model', value: { stringValue: event.modelServed ?? '' } },
        { key: 'gen_ai.usage.input_tokens', value: { intValue: String(event.promptTokens ?? 0) } },
        { key: 'gen_ai.usage.output_tokens', value: { intValue: String(event.completionTokens ?? 0) } },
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
                  scope: { name: 'wireseal.observability', version: '1.0.0' },
                  spans: [
                    {
                      traceId: (event.receiptId ?? 'wireseal000000000000000000000000')
                        .replace(/[^a-f0-9]/gi, '')
                        .padEnd(32, '0')
                        .slice(0, 32)
                        .toLowerCase(),
                      spanId: (event.receiptId ?? '0000000000000001')
                        .replace(/[^a-f0-9]/gi, '')
                        .padEnd(16, '0')
                        .slice(0, 16)
                        .toLowerCase(),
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
 * Dispatches zero-PII traces or smart alerts to all enabled user observability targets.
 * Designed strictly for `ctx.waitUntil()` — swallows all errors so inference is never affected.
 */
export async function broadcastObservabilityEvent(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly event: ObservabilityBroadcastEvent;
  readonly nowMs?: number;
}): Promise<void> {
  try {
    const { env, fetchImpl, event } = options;
    const masterKey = env.WIRESEAL_BYOK_MASTER_KEY?.trim();
    if (!masterKey) return;

    const configs = await loadUserObservabilityConfigs(env, event.userId, options.nowMs ?? Date.now());
    if (configs.length === 0) return;

    const matching = configs.filter((cfg) => cfg.enabled && cfg.events.includes(event.eventType));
    if (matching.length === 0) return;

    const pseudonymousUserId = `wsl_${(await sha256Hex(event.userId)).slice(0, 16)}`;

    await Promise.allSettled(
      matching.map(async (cfg) => {
        const endpointUrl = await decryptWithAadFallback(
          {
            ciphertext: cfg.endpointCiphertext,
            iv: cfg.endpointIv,
            authTag: cfg.endpointAuthTag,
          },
          masterKey,
          `${event.userId}:obs:${cfg.id}:endpoint`,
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
            `${event.userId}:obs:${cfg.id}:secret`,
          );
        }

        const payload = buildTargetPayload(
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

        await fetchImpl(payload.url, {
          method: 'POST',
          headers,
          body: payload.body,
          redirect: 'error',
          signal: AbortSignal.timeout(BROADCAST_TIMEOUT_MS),
        });
      }),
    );
  } catch {
    // Strictly non-fatal inside ctx.waitUntil()
  }
}
