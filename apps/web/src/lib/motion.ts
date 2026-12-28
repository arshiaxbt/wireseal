// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Shared Motion Craft Tokens — Emil Kowalski / Design B
 *
 * Rules enforced across Wireseal:
 * - Motion: use hardware-accelerated CSS `transform` strings
 *   (e.g. `transform: 'translateY(0px)'`) + `opacity` (+ light `filter: 'blur(2px)'` max),
 *   except sanctioned `height: 0 -> 'auto'` strictly on accordions.
 * - Never `scale(0)`, never `ease-in`, never `transition: all`.
 * - Crisp UI timing (150ms–260ms, exit faster than enter).
 */

export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;

export const SPRING_CONTROL = {
  type: 'spring' as const,
  stiffness: 480,
  damping: 34,
  mass: 0.82,
};

export const SPRING_CATEGORY = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 34,
  mass: 0.8,
};

export const SPRING_DRAWER = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 41,
  mass: 0.8,
};

/** Three-beat spring expansion reveal delays (0ms -> 35ms -> 65ms). */
export const REVEAL_BEAT_DELAYS = [0, 0.035, 0.065] as const;

export function getRevealBeatDelay(beat: 0 | 1 | 2, reduced: boolean | null): number {
  if (reduced) return 0;
  return REVEAL_BEAT_DELAYS[beat];
}

/**
 * Non-uniform shrinking entrance wave delays (in seconds) for the first 6 visible
 * groups/rows on filter/tab change. Gaps shrink organically: 25ms, 20ms, 17ms, 14ms, 12ms.
 * Capped at index 5 (88ms) so long lists never queue.
 */
export const WAVE_DELAYS = [0, 0.025, 0.045, 0.062, 0.076, 0.088] as const;

export function getWaveDelay(index: number, reduced: boolean | null): number {
  if (reduced) return 0;
  return WAVE_DELAYS[Math.min(index, WAVE_DELAYS.length - 1)] ?? 0.088;
}

export function fadeMotion(reduced: boolean | null, enter = 0.12, leave = 0.08) {
  return {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { duration: reduced ? 0.08 : enter, ease: EASE_OUT } },
    exit: {
      opacity: 0,
      pointerEvents: 'none' as const,
      transition: { duration: reduced ? 0.06 : leave, ease: EASE_OUT },
    },
  };
}

export function panelMotion(reduced: boolean | null, modal = false) {
  const fade = fadeMotion(reduced, modal ? 0.2 : 0.18, modal ? 0.14 : 0.13);
  if (reduced) return fade;
  const transform = modal ? 'translateY(12px) scale(0.98)' : 'translateY(4px) scale(0.98)';
  return {
    initial: { ...fade.initial, transform },
    animate: { ...fade.animate, transform: 'translateY(0px) scale(1)' },
    exit: { ...fade.exit, transform },
  };
}

export function drawerMotion(reduced: boolean | null, fromLeft: boolean) {
  if (reduced) return fadeMotion(true);
  const transform = fromLeft ? 'translateX(-100%)' : 'translateX(100%)';
  return {
    initial: { transform },
    animate: { transform: 'translateX(0%)', transition: SPRING_DRAWER },
    exit: {
      transform,
      pointerEvents: 'none' as const,
      transition: { duration: 0.18, ease: EASE_OUT },
    },
  };
}

export function accordionMotion(reduced: boolean | null) {
  if (reduced) return fadeMotion(true);
  return {
    initial: { height: 0, opacity: 0 },
    animate: { height: 'auto', opacity: 1, transition: { duration: 0.22, ease: EASE_DRAWER } },
    exit: {
      height: 0,
      opacity: 0,
      pointerEvents: 'none' as const,
      transition: { duration: 0.16, ease: EASE_OUT },
    },
  };
}
