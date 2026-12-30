// SPDX-License-Identifier: AGPL-3.0-only
import { closeWiresealDb, createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import {
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  MAX_COMBO_STEPS,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
  type UserRoutingPreset,
  type UserRoutingPresetStep,
} from '@wireseal/shared';
import type { GatewayBindings, UserCombosResolver } from '../env.js';

export const KV_USER_COMBOS_PREFIX = 'combos:v1:';
export const USER_COMBOS_KV_TTL_SECONDS = 21_600;
export const USER_COMBOS_ISOLATE_TTL_MS = 120_000;
const USER_COMBOS_ISOLATE_MAX_ENTRIES = 256;

const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

interface IsolateCombosCacheEntry {
  readonly presets: readonly UserRoutingPreset[];
  readonly cachedAtMs: number;
}

const userCombosIsolateCache = new Map<string, IsolateCombosCacheEntry>();

export function invalidateUserCombosIsolateCache(userId?: string): void {
  if (userId) {
    userCombosIsolateCache.delete(userId);
  } else {
    userCombosIsolateCache.clear();
  }
}

/** @internal */
export function resetUserCombosCacheForTests(): void {
  userCombosIsolateCache.clear();
}

function setBoundedEntry(userId: string, entry: IsolateCombosCacheEntry): void {
  if (userCombosIsolateCache.has(userId)) {
    userCombosIsolateCache.delete(userId);
  } else if (userCombosIsolateCache.size >= USER_COMBOS_ISOLATE_MAX_ENTRIES) {
    const oldest = userCombosIsolateCache.keys().next().value;
    if (oldest !== undefined) {
      userCombosIsolateCache.delete(oldest);
    }
  }
  userCombosIsolateCache.set(userId, entry);
}

function sanitizeSteps(raw: unknown): UserRoutingPresetStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: UserRoutingPresetStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { modelId?: unknown; provider?: unknown };
    if (typeof obj.modelId !== 'string' || !obj.modelId.trim()) continue;
    const modelId = obj.modelId.trim();
    const providerRaw =
      typeof obj.provider === 'string' && obj.provider.trim().length > 0
        ? obj.provider.trim().toLowerCase()
        : undefined;
    const provider =
      providerRaw && VALID_PROVIDER_SET.has(providerRaw)
        ? (providerRaw as UpstreamProviderId)
        : undefined;
    steps.push(provider ? { modelId, provider } : { modelId });
    if (steps.length >= MAX_COMBO_STEPS) break;
  }
  return steps;
}

function sanitizePreset(raw: unknown): UserRoutingPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const slug = typeof obj.slug === 'string' ? obj.slug.trim().toLowerCase() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!id || !COMBO_SLUG_REGEX.test(slug) || !name) {
    return null;
  }
  const steps = sanitizeSteps(obj.steps);
  if (steps.length === 0) {
    return null;
  }
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : new Date(0).toISOString();
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : createdAt;

  return {
    id,
    slug,
    name,
    steps,
    zdrOnly: obj.zdrOnly === true,
    createdAt,
    updatedAt,
  };
}

function parsePresetsArray(raw: unknown): UserRoutingPreset[] | null {
  if (!Array.isArray(raw)) return null;
  const out: UserRoutingPreset[] = [];
  for (const item of raw) {
    const clean = sanitizePreset(item);
    if (clean) out.push(clean);
  }
  return out;
}

function openPostgresDb(env: GatewayBindings) {
  if (env.NEON_HD?.connectionString) {
    return createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 1 });
  }
  if (env.DATABASE_URL) {
    return createNeonHttpDb(env.DATABASE_URL);
  }
  return null;
}

/**
 * Loads authenticated user's custom routing presets (`wireseal/combo/<slug>`):
 * 1. Injectable `runtimeResolver` (for unit tests / custom embeddings).
 * 2. Isolate RAM cache (15s) -> `GATEWAY_KV` key `combos:v1:${userId}` (JSON array, TTL 3600s, zero secrets).
 * 3. Neon Postgres `user_routing_presets` via `NEON_HD` / `DATABASE_URL` with async KV population via `waitUntil`.
 */
export async function loadUserRoutingPresets(options: {
  readonly userId: string;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly runtimeResolver?: UserCombosResolver;
}): Promise<readonly UserRoutingPreset[]> {
  const { userId, env, onBackgroundWrite, runtimeResolver } = options;
  const nowMs = options.nowMs ?? Date.now();
  const trimmedUserId = userId.trim();
  if (!trimmedUserId) return [];

  if (runtimeResolver) {
    const raw = await runtimeResolver(trimmedUserId);
    return parsePresetsArray(raw) ?? [];
  }

  const isolateHit = userCombosIsolateCache.get(trimmedUserId);
  if (
    isolateHit &&
    nowMs >= isolateHit.cachedAtMs &&
    nowMs - isolateHit.cachedAtMs < USER_COMBOS_ISOLATE_TTL_MS
  ) {
    return isolateHit.presets;
  }

  const kvKey = `${KV_USER_COMBOS_PREFIX}${trimmedUserId}`;
  if (env.GATEWAY_KV) {
    try {
      const kvData = await env.GATEWAY_KV.get<unknown>(kvKey, 'json');
      const parsed = parsePresetsArray(kvData);
      if (parsed !== null) {
        setBoundedEntry(trimmedUserId, { presets: parsed, cachedAtMs: nowMs });
        return parsed;
      }
    } catch {
      // Non-fatal KV read error — fall through to Postgres
    }
  }

  const db = openPostgresDb(env);
  if (!db) {
    return [];
  }

  try {
    const rows = await db.query.userRoutingPresets.findMany({
      where: (table, { eq }) => eq(table.userId, trimmedUserId),
      orderBy: (table, { asc }) => [asc(table.createdAt)],
    });

    const presets: UserRoutingPreset[] = [];
    for (const row of rows) {
      let parsedSteps: unknown = [];
      try {
        parsedSteps = JSON.parse(row.stepsJson);
      } catch {
        continue;
      }
      const clean = sanitizePreset({
        id: row.id,
        slug: row.slug,
        name: row.name,
        steps: parsedSteps,
        zdrOnly: row.zdrOnly,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      });
      if (clean) {
        presets.push(clean);
      }
    }

    setBoundedEntry(trimmedUserId, { presets, cachedAtMs: nowMs });

    // Skip KV writes for empty custom combo arrays to preserve Cloudflare KV Free daily put budget.
    if (env.GATEWAY_KV && presets.length > 0) {
      const kvWrite = env.GATEWAY_KV
        .put(kvKey, JSON.stringify(presets), {
          expirationTtl: USER_COMBOS_KV_TTL_SECONDS,
        })
        .catch(() => {
          // Non-fatal KV cache write failure
        });
      if (onBackgroundWrite) {
        onBackgroundWrite(kvWrite);
      } else {
        await kvWrite;
      }
    }

    return presets;
  } catch {
    return [];
  } finally {
    await closeWiresealDb(db);
  }
}

/** Pin the same preset revision for privacy checks, cache identity and planning. */
export async function resolvePresetPreflight(options: Parameters<typeof loadUserRoutingPresets>[0] & {
  readonly baseModelId: string;
  readonly comboSlug: string | null;
  readonly isPlayground: boolean;
  readonly zdrRequired: boolean;
}) {
  const { baseModelId, comboSlug, isPlayground, zdrRequired, runtimeResolver } = options;
  if (!comboSlug && !baseModelId.startsWith(COMBO_MODEL_PREFIX)) {
    return { effectiveZdrOnly: zdrRequired, resolveUserCombos: runtimeResolver };
  }
  if (!runtimeResolver) invalidateUserCombosIsolateCache(options.userId);
  const presets = comboSlug && !isPlayground ? await loadUserRoutingPresets(options) : [];
  const combo = presets.find((preset) => preset.slug === comboSlug);
  if (!combo) return { error: `Custom routing combo "${baseModelId}" was not found for this account.` };
  return {
    effectiveZdrOnly: zdrRequired || combo.zdrOnly,
    resolveUserCombos: async () => presets,
    revision: { updatedAt: combo.updatedAt, steps: combo.steps },
  };
}
