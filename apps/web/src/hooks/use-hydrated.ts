'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';

const emptySubscribe = () => () => {};

/**
 * Returns `false` during SSR/initial hydration and `true` immediately after mount
 * without triggering a `setState`-in-`useEffect` cascading render or hydration mismatch.
 */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}
