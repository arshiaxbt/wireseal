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

const defaults: GatewayFeatureFlags = {
  killedProviders: new Set(),
  hedgingEnabled: true,
  routeExplainEnabled: true,
};

let singleton: { key: string; client: EdgeClient } | undefined;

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
        fetch: (input, init) => fetch(input, { ...init, redirect: 'manual' }),
      });
      singleton = { key, client };
    }

    // Also bound the Workers Cache API lookup, which precedes the SDK's origin timeout.
    const snapshot = await Promise.race([
      singleton.client.load(ctx),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 8);
      }),
    ]);
    if (!snapshot || snapshot.ready === false) return defaults;

    // Stable rollout buckets without putting account IDs, keys or prompts in SDK events.
    const context = { user_id: await sha256Hex(`wireseal:featureflip:${userId}`) };
    const killed = snapshot.jsonVariation<unknown>('gateway-provider-kill-switches', context, []);
    return {
      killedProviders: new Set(
        Array.isArray(killed) ? UPSTREAM_PROVIDER_IDS.filter((id) => killed.includes(id)) : [],
      ),
      hedgingEnabled:
        snapshot.boolVariation('gateway-never-stop-fast-enabled', context, true) !== false,
      routeExplainEnabled:
        snapshot.boolVariation('gateway-route-explain-enabled', context, true) !== false,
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
