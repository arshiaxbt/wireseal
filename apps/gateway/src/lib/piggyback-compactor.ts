// SPDX-License-Identifier: AGPL-3.0-only
import type { Context } from 'hono';
import { safeWaitUntil, type AppEnv } from '../env.js';
import type { UnifiedModelStatusSnapshot } from './router.js';

export const MIN_TRIGGER_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
export const PIGGYBACK_COMPACT_URL = 'https://wireseal-verifier.internal/internal/compact';

interface PiggybackIsolateState {
  lastTriggeredAtMs: number | null;
  inFlight: boolean;
}

const isolateStateByScope = new Map<string, PiggybackIsolateState>();

export function resetPiggybackCompactorForTests(): void {
  isolateStateByScope.clear();
}

/**
 * Self-compacting Gateway -> Verifier piggyback trigger (0 cron slots required).
 *
 * When `models:status:latest` `updatedAtMs` is missing or older than 15 minutes AND
 * `env.VERIFIER` + `env.INTERNAL_VERIFIER_SECRET` are bound, schedules ONE non-blocking
 * `POST /internal/compact` over the Cloudflare Service Binding via `ctx.waitUntil`,
 * throttled to at most once per 15 minutes per isolate with an `inFlight` lock.
 */
export function maybeTriggerPiggybackCompaction(
  c: Context<AppEnv>,
  snapshot: Pick<UnifiedModelStatusSnapshot, 'updatedAtMs'> | null | undefined,
): boolean {
  // Production runs the scheduled 15-minute verifier cron trigger; avoid duplicating compaction from public reads.
  if ((c.env.ENVIRONMENT ?? '').trim().toLowerCase() === 'production') {
    return false;
  }

  const verifier = c.env.VERIFIER;
  const secret = c.env.INTERNAL_VERIFIER_SECRET?.trim();
  if (!verifier || typeof verifier.fetch !== 'function' || !secret) {
    return false;
  }

  const nowMs = c.get('runtime').now();
  const updatedAtMs = snapshot?.updatedAtMs ?? null;
  if (updatedAtMs !== null && nowMs - updatedAtMs < MIN_TRIGGER_INTERVAL_MS) {
    return false;
  }

  const scopeKey = c.env.WIRESEAL_ORIGIN?.trim() || 'default';
  let state = isolateStateByScope.get(scopeKey);
  if (!state) {
    state = { lastTriggeredAtMs: null, inFlight: false };
    isolateStateByScope.set(scopeKey, state);
  }

  if (state.inFlight) {
    return false;
  }

  if (
    state.lastTriggeredAtMs !== null &&
    nowMs >= state.lastTriggeredAtMs &&
    nowMs - state.lastTriggeredAtMs < MIN_TRIGGER_INTERVAL_MS
  ) {
    return false;
  }

  state.inFlight = true;
  state.lastTriggeredAtMs = nowMs;

  const task = (async () => {
    try {
      const response = await verifier.fetch(PIGGYBACK_COMPACT_URL, {
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': secret,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      if (response && response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => undefined);
      }
    } catch (err) {
      console.error('[wireseal-gateway] piggyback compaction failed:', err);
    } finally {
      state.inFlight = false;
    }
  })();

  safeWaitUntil(c, task);
  return true;
}
