'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react';

const query = '(prefers-reduced-motion: reduce)';
const read = () => window.matchMedia(query).matches;
const server = () => false;
function subscribe(update: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

// A deterministic hydration snapshot keeps server-rendered Motion styles and
// markup identical. MotionConfig and CSS enforce the OS setting from first paint.
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, read, server);
}
