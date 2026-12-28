'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import { useWireseal, useWiresealCore } from './app-providers';

const LazyDirectoryProvider = dynamic(
  () => import('./directory-provider').then((mod) => ({ default: mod.DirectoryProvider })),
  { ssr: false },
);

const LazyGetKeyModal = dynamic(
  () => import('./get-key-modal').then((mod) => ({ default: mod.GetKeyModal })),
  { ssr: false },
);

const LazyProofDrawer = dynamic(
  () => import('./proof-drawer').then((mod) => ({ default: mod.ProofDrawer })),
  { ssr: false },
);

const LazyCommandPalette = dynamic(
  () => import('./command-palette').then((mod) => ({ default: mod.CommandPalette })),
  { ssr: false },
);

const LazyQuotaCalculatorModal = dynamic(
  () => import('./quota-calculator').then((mod) => ({ default: mod.QuotaCalculatorModal })),
  { ssr: false },
);

/**
 * Conditionally mounts global overlays ONLY when opened so GetKeyModal (better-auth),
 * ProofDrawer, CommandPalette, QuotaCalculatorModal, and the static fallback catalog
 * are completely excluded from initial route bundles (`/`, `/models/[...slug]`, SEO pages).
 * Unmounts cleanly after exit animation finishes so cross-route navigation to `/` never
 * pulls the catalog chunk back in while overlays are closed.
 */
export function LazyOverlays() {
  const { keyModalOpen, proofTargetOpen, paletteOpen, calculatorOpen } = useWireseal();
  const core = useWiresealCore();
  const [retainKeyModal, setRetainKeyModal] = React.useState(false);
  const showKeyModal = keyModalOpen || retainKeyModal;
  const [retainProofDrawer, setRetainProofDrawer] = React.useState(false);
  const showProofDrawer = proofTargetOpen || retainProofDrawer;
  const [retainPalette, setRetainPalette] = React.useState(false);
  const showPalette = paletteOpen || retainPalette;
  const [retainCalculator, setRetainCalculator] = React.useState(false);
  const showCalculator = calculatorOpen || retainCalculator;

  // Lock whether this open session needs the static fallback DirectoryProvider when an overlay
  // first opens so late-registering route providers never reparent/remount an active modal!
  const needsFallbackRef = React.useRef(false);
  const anyVisible = showKeyModal || showProofDrawer || showPalette || showCalculator;
  if (!anyVisible) {
    needsFallbackRef.current = false;
    return null;
  }
  if (!needsFallbackRef.current && core.registeredDirectorySlice === null) {
    needsFallbackRef.current = true;
  }

  const overlays = (
    <>
      {showKeyModal && <LazyGetKeyModal onPresenceChange={setRetainKeyModal} />}
      {showProofDrawer && <LazyProofDrawer onPresenceChange={setRetainProofDrawer} />}
      {showPalette && <LazyCommandPalette onPresenceChange={setRetainPalette} />}
      {showCalculator && <LazyQuotaCalculatorModal onPresenceChange={setRetainCalculator} />}
    </>
  );

  if (!needsFallbackRef.current) {
    return overlays;
  }

  return <LazyDirectoryProvider registerGlobally={false}>{overlays}</LazyDirectoryProvider>;
}
