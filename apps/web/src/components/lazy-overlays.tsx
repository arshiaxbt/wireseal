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

const OVERLAY_EXIT_UNMOUNT_MS = 240;

function useOverlayMounted(open: boolean): boolean {
  const [mounted, setMounted] = React.useState(open);

  React.useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), OVERLAY_EXIT_UNMOUNT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  return open || mounted;
}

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
  const showKeyModal = useOverlayMounted(keyModalOpen);
  const showProofDrawer = useOverlayMounted(proofTargetOpen);
  const showPalette = useOverlayMounted(paletteOpen);
  const showCalculator = useOverlayMounted(calculatorOpen);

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
      {showKeyModal && <LazyGetKeyModal />}
      {showProofDrawer && <LazyProofDrawer />}
      {showPalette && <LazyCommandPalette />}
      {showCalculator && <LazyQuotaCalculatorModal />}
    </>
  );

  if (!needsFallbackRef.current) {
    return overlays;
  }

  return <LazyDirectoryProvider registerGlobally={false}>{overlays}</LazyDirectoryProvider>;
}
