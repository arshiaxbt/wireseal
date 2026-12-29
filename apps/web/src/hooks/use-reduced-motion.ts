'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react';

const query = '(prefers-reduced-motion: reduce)';
function motionQuery() {
  return typeof window === 'undefined' ? undefined : window.matchMedia?.(query);
}

// Imperative animation and scroll callbacks can run before hydration's first
// update, or after a preference change. Read at the point of use.
export function prefersReducedMotion(): boolean {
  return motionQuery()?.matches ?? true;
}
const server = () => false;
function subscribe(update: () => void) {
  const media = motionQuery();
  if (!media) return () => {};
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }
  media.addListener?.(update);
  return () => media.removeListener?.(update);
}

// A deterministic hydration snapshot keeps server-rendered Motion styles and
// markup identical. MotionConfig and CSS enforce the OS setting from first paint.
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, prefersReducedMotion, server);
}
