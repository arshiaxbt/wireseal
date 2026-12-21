'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useWireseal } from './app-providers';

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

const LazyOnboardingWizard = dynamic(
  () => import('./onboarding-wizard').then((mod) => ({ default: mod.OnboardingWizard })),
  { ssr: false },
);

const LazyQuotaCalculatorModal = dynamic(
  () => import('./quota-calculator').then((mod) => ({ default: mod.QuotaCalculatorModal })),
  { ssr: false },
);

/**
 * Conditionally mounts global overlays ONLY when opened so GetKeyModal (which imports
 * better-auth client), ProofDrawer, CommandPalette, OnboardingWizard, and QuotaCalculatorModal
 * are completely excluded from initial route bundles (`/`, `/status`, `/verify`, `/connect`).
 */
export function LazyOverlays() {
  const pathname = usePathname();
  const { keyModalModel, proofTarget, paletteOpen, wizardOpen, calculatorOpen } = useWireseal();
  const [keyModalMounted, setKeyModalMounted] = React.useState(false);
  const [proofDrawerMounted, setProofDrawerMounted] = React.useState(false);

  React.useEffect(() => {
    if (keyModalModel) setKeyModalMounted(true);
  }, [keyModalModel]);

  React.useEffect(() => {
    if (proofTarget) setProofDrawerMounted(true);
  }, [proofTarget]);

  // Silent idle preload ONLY for lightweight CommandPalette (never GetKeyModal/better-auth!)
  React.useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(
        () => {
          void import('./command-palette');
        },
        { timeout: 4000 },
      );
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(() => {
      void import('./command-palette');
    }, 3500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <>
      {(keyModalModel !== null || keyModalMounted) && <LazyGetKeyModal />}
      {(proofTarget !== null || proofDrawerMounted) && <LazyProofDrawer />}
      {paletteOpen && <LazyCommandPalette />}
      {wizardOpen && <LazyOnboardingWizard />}
      {calculatorOpen && pathname !== '/keys' && <LazyQuotaCalculatorModal />}
    </>
  );
}
