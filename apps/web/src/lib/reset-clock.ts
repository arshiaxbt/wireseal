// SPDX-License-Identifier: AGPL-3.0-only
export function secondsUntilUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.ceil((next - nowMs) / 1000);
}

let pacific: Intl.DateTimeFormat | undefined;
let reset: { computedAt: number; midnight: number } | undefined;

// Express the Pacific calendar fields on a UTC scale to measure wall clock differences.
function pacificWallTime(ms: number): number {
  pacific ??= new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const parts = pacific.formatToParts(ms);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
}

export function secondsUntilPacificMidnight(nowMs: number): number | null {
  if (reset && nowMs >= reset.computedAt && nowMs < reset.midnight) {
    return Math.ceil((reset.midnight - nowMs) / 1000);
  }
  try {
    const wall = pacificWallTime(nowMs);
    const remaining = secondsUntilUtcMidnight(wall) * 1000;
    const guess = Math.floor(nowMs / 1000) * 1000 + remaining;
    // At a DST transition the offset at midnight differs from the current offset.
    const midnight = guess + (wall + remaining - pacificWallTime(guess));
    if (!Number.isFinite(midnight)) return null;
    reset = { computedAt: nowMs, midnight };
    return Math.ceil((midnight - nowMs) / 1000);
  } catch {
    return null;
  }
}
