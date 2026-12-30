// SPDX-License-Identifier: AGPL-3.0-only
import { createEdgeClient, type EdgeClient, type WaitUntilContext } from '@featureflip/edge';
import { sha256Hex, UPSTREAM_PROVIDER_IDS, type UpstreamProviderId } from '@wireseal/shared';
import type { Context } from 'hono';
import type { AppEnv, GatewayBindings } from '../env.js';

export interface GatewayFeatureFlags {
  readonly killedProviders: ReadonlySet<UpstreamProviderId>;
  readonly hedgingEnabled: boolean;
  readonly routeExplainEnabled: boolean;
}

const EMPTY_KILLED_PROVIDERS: ReadonlySet<UpstreamProviderId> = new Set<UpstreamProviderId>();
const UPSTREAM_PROVIDER_ID_SET: ReadonlySet<string> = new Set<string>(UPSTREAM_PROVIDER_IDS);
const FEATURE_FLAG_USER_HASH_CACHE = new Map<string, string>();
const FEATURE_FLAG_USER_HASH_CACHE_LIMIT = 512;

const defaults: GatewayFeatureFlags = {
  killedProviders: EMPTY_KILLED_PROVIDERS,
  hedgingEnabled: true,
  routeExplainEnabled: true,
};

async function getHashedFlagUserId(userId: string): Promise<string> {
  const cached = FEATURE_FLAG_USER_HASH_CACHE.get(userId);
  if (cached !== undefined) {
    // Refresh recency for simple bounded LRU eviction.
    FEATURE_FLAG_USER_HASH_CACHE.delete(userId);
    FEATURE_FLAG_USER_HASH_CACHE.set(userId, cached);
    return cached;
  }
  const hashed = await sha256Hex(`wireseal:featureflip:${userId}`);
  if (FEATURE_FLAG_USER_HASH_CACHE.size >= FEATURE_FLAG_USER_HASH_CACHE_LIMIT) {
    const oldest = FEATURE_FLAG_USER_HASH_CACHE.keys().next().value;
    if (oldest !== undefined) FEATURE_FLAG_USER_HASH_CACHE.delete(oldest);
  }
  FEATURE_FLAG_USER_HASH_CACHE.set(userId, hashed);
  return hashed;
}

let singleton: { key: string; client: EdgeClient } | undefined;

// A failed evaluation must not undo an independent switch from the same snapshot.
function evaluate<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

export async function loadGatewayFlags(
  env: GatewayBindings,
  userId: string,
  ctx?: WaitUntilContext,
): Promise<GatewayFeatureFlags> {
  const key = env.FEATUREFLIP_SERVER_KEY?.trim();
  if (!key) return defaults;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (singleton?.key !== key) {
      const client = createEdgeClient({
        sdkKey: key,
        ttlSeconds: 5,
        loadTimeoutMs: 5,
        fetch: async (input, init) => {
          const response = await fetch(input, { ...init, redirect: 'manual' });
          if (response.status >= 300 && response.status < 400) {
            void response.body?.cancel().catch(() => {});
            throw new Error('Unexpected feature flag redirect');
          }
          return response;
        },
      });
      singleton = { key, client };
    }

    // Also bound the Workers Cache API lookup, which precedes the SDK's origin timeout.
    const snapshot = await Promise.race([
      singleton.client.load(ctx).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 8);
      }),
    ]);
    if (!snapshot || snapshot.ready === false) return defaults;

    // Stable rollout buckets without putting account IDs, keys or prompts in SDK events.
    const context = { user_id: await getHashedFlagUserId(userId) };
    const killed = evaluate(
      () => snapshot.jsonVariation<unknown>('gateway-provider-kill-switches', context, []),
      [],
    );
    const enabled = (name: string) => evaluate(() => snapshot.boolVariation(name, context, true), true) !== false;
    const killedIds = Array.isArray(killed)
      ? killed.filter((id): id is UpstreamProviderId => typeof id === 'string' && UPSTREAM_PROVIDER_ID_SET.has(id))
      : [];
    return {
      killedProviders: killedIds.length > 0 ? new Set(killedIds) : EMPTY_KILLED_PROVIDERS,
      hedgingEnabled: enabled('gateway-never-stop-fast-enabled'),
      routeExplainEnabled: enabled('gateway-route-explain-enabled'),
    };
  } catch {
    return defaults;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function getRequestFlags(c: Context<AppEnv>, userId: string): Promise<GatewayFeatureFlags> {
  let ctx: WaitUntilContext | undefined;
  try {
    ctx = c.executionCtx;
  } catch {
    // Hono throws when app.request() was called without an ExecutionContext.
  }
  return loadGatewayFlags(c.env, userId, ctx);
}
