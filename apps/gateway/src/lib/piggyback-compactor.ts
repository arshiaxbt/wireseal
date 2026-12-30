// SPDX-License-Identifier: AGPL-3.0-only
import { diagnosticErrorType } from '@wireseal/shared/telemetry/sentry';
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

/** @internal */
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
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const delivery = verifier.fetch(PIGGYBACK_COMPACT_URL, {
        redirect: 'manual',
        signal: controller.signal,
        method: 'POST',
        headers: {
          'X-Wireseal-Internal-Secret': secret,
          'Content-Type': 'application/json',
        },
        body: '{}',
      }).then((response) => {
        // Discard late replies, including those from bindings that ignored abort.
        void response.body?.cancel().catch(() => undefined);
        return response.status;
      });
      // Prevent unhandled rejection if the timeout branch wins Promise.race while keeping immediate rejections caught below.
      void delivery.catch(() => undefined);
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          resolve(null);
          controller.abort();
        }, 15_000);
      });
      const status = await Promise.race([delivery, timeout]);
      if (status === null || status < 200 || status >= 300) {
        console.error('[wireseal-gateway] piggyback compaction failed:', status ?? 'timeout');
      }
    } catch (err) {
      console.error('[wireseal-gateway] piggyback compaction failed:', diagnosticErrorType(err));
    } finally {
      clearTimeout(timer);
      state.inFlight = false;
    }
  })();

  safeWaitUntil(c, task);
  return true;
}
