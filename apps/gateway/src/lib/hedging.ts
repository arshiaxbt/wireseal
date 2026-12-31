// SPDX-License-Identifier: AGPL-3.0-only
import { UpstreamHttpError, type UpstreamInvocationResult } from './upstreams/index.js';

/** A slow probe can defer a hedge, but a fast probe cannot accelerate one. */
export function hedgeDelayMs({ estimatedTtftMs = 0, probeLatencyMs = 0 }: {
  readonly estimatedTtftMs?: number;
  readonly probeLatencyMs?: number;
}): number {
  const ms = estimatedTtftMs > 0 && Number.isFinite(estimatedTtftMs)
    ? estimatedTtftMs
    : Math.max(2_200, Number.isFinite(probeLatencyMs) ? probeLatencyMs : 0);
  return Math.min(4_500, Math.max(1_200, Math.round(ms)));
}

export interface HopResponse {
  readonly upstream: UpstreamInvocationResult;
  readonly hopStartedAtMs: number;
}

export type HedgeOutcome = { index: number } & ({ response: HopResponse } | { error: unknown });

/**
 * Dispatch resolves only after the adapters validate JSON or peek and replay the
 * first SSE event. A real failure goes through normal cooldown accounting while
 * its peer keeps running. An aborted loser is never counted as a failure.
 */
export async function raceFirstByte(
  dispatch: (index: number, signal: AbortSignal) => Promise<HopResponse>,
  delayMs: number,
  signal?: AbortSignal,
): Promise<{ first: HedgeOutcome; hedged: boolean; pending?: Promise<HedgeOutcome> }> {
  const start = (index: number) => {
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const result = dispatch(index, combined).then<HedgeOutcome, HedgeOutcome>(
      (response) => ({ index, response }),
      (error: unknown) => ({ index, error }),
    );
    return { controller, result };
  };
  const primary = start(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const early = await Promise.race([
    primary.result,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), delayMs);
    }),
  ]);
  clearTimeout(timer);
  if (early || signal?.aborted) return { first: early ?? (await primary.result), hedged: false };

  const secondary = start(1);
  const first = await Promise.race([primary.result, secondary.result]);
  const other = first.index === 0 ? secondary : primary;
  if ('error' in first && first.error instanceof UpstreamHttpError && !signal?.aborted) {
    return { first, hedged: true, pending: other.result };
  }
  other.controller.abort();
  // Both peeks can finish in the same tick, after the reader's abort listener
  // has been removed. Explicitly release any such losing replay stream.
  void other.result
    .then((outcome) => {
      if ('response' in outcome && outcome.response.upstream.stream) {
        return outcome.response.upstream.body.cancel();
      }
    })
    .catch(() => {});
  return { first, hedged: true };
}
