// SPDX-License-Identifier: AGPL-3.0-only
import { fetchGatewayJson, type GatewayReadOptions } from '@/lib/gateway-json';
import { isObservatorySnapshot } from '@/lib/observatory-snapshot';
import { resolveWithTimeout } from '@/lib/resolve-with-timeout';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { getObservatoryIntegrityRoutes } from '@/lib/wireseal-data';

export async function loadObservatorySnapshot(options: GatewayReadOptions) {
  if ((await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO')) === 'true') {
    return { status: 503, snapshot: null, offlineDemo: true };
  }
  const [upstream, integrity_routes] = await Promise.all([
    fetchGatewayJson('/v1/observatory', options),
    resolveWithTimeout(getObservatoryIntegrityRoutes(), 2_000, [], options.signal),
  ]);
  const snapshot = { ...upstream.data, integrity_routes };
  return {
    status: upstream.status,
    offlineDemo: false,
    snapshot: isObservatorySnapshot(snapshot) ? snapshot : null,
  };
}
