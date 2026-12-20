'use client';

import * as React from 'react';
import type { WiresealReceipt } from '@wireseal/shared';
import type { EnrichedModelEntry, WiresealDirectoryPayload } from '@/lib/wireseal-data';

export type ThemeMode = 'dark' | 'light';

export interface ProofDrawerTarget {
  readonly modelEntry: EnrichedModelEntry;
  readonly overrideReceipt?: WiresealReceipt;
}

interface WiresealContextValue {
  readonly directory: WiresealDirectoryPayload;
  readonly theme: ThemeMode;
  readonly toggleTheme: () => void;
  readonly zdrOnly: boolean;
  readonly setZdrOnly: React.Dispatch<React.SetStateAction<boolean>>;
  readonly proofTarget: ProofDrawerTarget | null;
  readonly openProofForModel: (modelId: string, overrideReceipt?: WiresealReceipt) => void;
  readonly closeProof: () => void;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const WiresealContext = React.createContext<WiresealContextValue | null>(null);

export function AppProviders({
  directory,
  children,
}: {
  readonly directory: WiresealDirectoryPayload;
  readonly children: React.ReactNode;
}) {
  const [theme, setTheme] = React.useState<ThemeMode>('dark');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [proofTarget, setProofTarget] = React.useState<ProofDrawerTarget | null>(null);
  const [paletteOpen, setPaletteOpen] = React.useState(false);

  React.useEffect(() => {
    const current = document.documentElement.dataset.theme;
    if (current === 'light' || current === 'dark') {
      setTheme(current);
    }
  }, []);

  const toggleTheme = React.useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem('wireseal-theme', next);
      } catch {
        // Ignore storage errors in restricted environments
      }
      return next;
    });
  }, []);

  const allModels = React.useMemo(
    () => [...directory.eliteModels, ...directory.optionalByokModels],
    [directory.eliteModels, directory.optionalByokModels],
  );

  const openProofForModel = React.useCallback(
    (modelId: string, overrideReceipt?: WiresealReceipt) => {
      const found =
        allModels.find((m) => m.model.id === modelId) ??
        allModels.find((m) => m.aliasIds.includes(modelId)) ??
        directory.eliteModels[0];
      if (!found) return;
      setProofTarget({
        modelEntry: found,
        ...(overrideReceipt ? { overrideReceipt } : {}),
      });
    },
    [allModels, directory.eliteModels],
  );

  const closeProof = React.useCallback(() => {
    setProofTarget(null);
  }, []);

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
        } else if (proofTarget) {
          setProofTarget(null);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paletteOpen, proofTarget]);

  const value = React.useMemo<WiresealContextValue>(
    () => ({
      directory,
      theme,
      toggleTheme,
      zdrOnly,
      setZdrOnly,
      proofTarget,
      openProofForModel,
      closeProof,
      paletteOpen,
      setPaletteOpen,
    }),
    [
      directory,
      theme,
      toggleTheme,
      zdrOnly,
      proofTarget,
      openProofForModel,
      closeProof,
      paletteOpen,
    ],
  );

  return <WiresealContext.Provider value={value}>{children}</WiresealContext.Provider>;
}

export function useWireseal(): WiresealContextValue {
  const ctx = React.useContext(WiresealContext);
  if (!ctx) {
    throw new Error('useWireseal must be used inside AppProviders');
  }
  return ctx;
}
