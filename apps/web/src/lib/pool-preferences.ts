// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { parseDisabledZeroSignupPools, type UpstreamProviderId } from '@wireseal/shared/models';
import { readRuntimeEnvVar, type CredentialActor } from './credentials-store';
import { resolveWithTimeout } from './resolve-with-timeout';
import { getCloudflareEnv, getGatewayServiceBinding, type CloudflareKvBinding } from './runtime-env';
import { getPublicApiBaseUrl } from './utils';

const POOL_PREFS_KV_PREFIX = 'prefs:pools:v1:';
const KV_TIMEOUT_MS = 1_500;

declare global {
  var __wiresealDemoPoolPrefs: Map<string, readonly UpstreamProviderId[]> | undefined;
}

function getDemoPoolPrefsStore(): Map<string, readonly UpstreamProviderId[]> {
  if (!globalThis.__wiresealDemoPoolPrefs) {
    globalThis.__wiresealDemoPoolPrefs = new Map();
  }
  return globalThis.__wiresealDemoPoolPrefs;
}

export async function readAccountGatewayConfig() {
  const [internalSecret, verifierSecret, configuredBase, cfEnv, gatewayService] = await Promise.all([
    readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
    getCloudflareEnv(),
    getGatewayServiceBinding(),
  ]);
  const secret = internalSecret || verifierSecret;
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  return { secret, apiBase, cfEnv, gatewayService };
}

type GatewayConfig = Awaited<ReturnType<typeof readAccountGatewayConfig>>;

async function requestPreferences(
  userId: string,
  config: GatewayConfig,
  disabled?: readonly UpstreamProviderId[],
) {
  const { secret, apiBase, gatewayService } = config;
  if (!secret) return null;
  const query = disabled ? '' : `?userId=${encodeURIComponent(userId)}`;
  const { response, rawResponseBody } = await fetchBoundedText(
    gatewayService ? (url, init) => gatewayService.fetch(url, init) : fetch,
    `${apiBase}/v1/account/pool-preferences${query}`,
    {
      method: disabled ? 'PUT' : 'GET',
      headers: {
        Accept: 'application/json',
        'X-Wireseal-Internal-Secret': secret,
        ...(disabled ? { 'Content-Type': 'application/json' } : {}),
      },
      body: disabled ? JSON.stringify({ userId, disabledZeroSignupPools: disabled }) : undefined,
    },
    { timeoutMs: 2_500, maxBytes: 16_384 },
  );
  if (!response.ok) return null;
  const data = JSON.parse(rawResponseBody);
  if (!data || (data.userId !== undefined && data.userId !== userId) ||
      data.ok === false || (disabled && data.ok !== true)) return null;
  return parseDisabledZeroSignupPools(data.disabledZeroSignupPools)?.sort() ?? null;
}

async function readStoredPreferences(kv: CloudflareKvBinding, userId: string, allowAbsent: boolean) {
  try {
    const raw = await resolveWithTimeout<string | null | undefined>(
      kv.get(POOL_PREFS_KV_PREFIX + userId, 'text'), KV_TIMEOUT_MS, undefined,
    );
    if (raw === null && allowAbsent) return [];
    if (!raw) return null;
    return parseDisabledZeroSignupPools(JSON.parse(raw)?.disabledZeroSignupPools)?.sort() ?? null;
  } catch {
    return null;
  }
}

/** Preserve a confirmed empty list. Unknown settings must not enable an automatic route. */
export async function readPoolPreferences(
  actor: CredentialActor,
  options: { config?: GatewayConfig; localKv?: CloudflareKvBinding } = {},
): Promise<readonly UpstreamProviderId[] | null> {
  if (actor.isDemo) return getDemoPoolPrefsStore().get(actor.userId) ?? [];
  if (options.localKv) return readStoredPreferences(options.localKv, actor.userId, true);
  const config = options.config ?? await readAccountGatewayConfig();
  const result = await requestPreferences(actor.userId, config).catch(() => null);
  if (result) return result;
  const kv = config.cfEnv?.GATEWAY_KV;
  if (kv) return readStoredPreferences(kv, actor.userId, !config.secret);
  return config.secret ? null : [];
}

export async function writePoolPreferences(actor: CredentialActor, disabled: readonly UpstreamProviderId[]) {
  const sorted = [...new Set(disabled)].sort();
  if (actor.isDemo) {
    getDemoPoolPrefsStore().set(actor.userId, sorted);
    return sorted;
  }

  const config = await readAccountGatewayConfig();
  if (config.secret) {
    // The gateway updates its isolate cache as part of this write. A timeout
    // is ambiguous, so never replay the PUT directly over newer KV settings.
    const stored = await requestPreferences(actor.userId, config, sorted).catch(() => null);
    return stored && stored.length === sorted.length && stored.every((id, i) => id === sorted[i]) ? stored : null;
  }

  const kv = config.cfEnv?.GATEWAY_KV;
  if (!kv) return null;
  const confirmed = await resolveWithTimeout(kv.put(
    POOL_PREFS_KV_PREFIX + actor.userId,
    JSON.stringify({ disabledZeroSignupPools: sorted, updatedAt: new Date().toISOString() }),
  ).then(() => true), KV_TIMEOUT_MS, false);
  return confirmed ? sorted : null;
}
