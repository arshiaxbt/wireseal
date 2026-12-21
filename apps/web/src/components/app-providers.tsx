'use client';

import * as React from 'react';
import { MotionConfig } from 'motion/react';
import type { WiresealReceipt } from '@wireseal/shared';
import type { EnrichedModelEntry, WiresealDirectoryPayload } from '@/lib/wireseal-data';

export type ThemePreference = 'system' | 'dark' | 'light';
export type ThemeMode = 'dark' | 'light';

export interface ProofDrawerTarget {
  readonly modelEntry: EnrichedModelEntry;
  readonly overrideReceipt?: WiresealReceipt;
}

interface WiresealContextValue {
  readonly directory: WiresealDirectoryPayload;
  readonly theme: ThemeMode;
  readonly themePreference: ThemePreference;
  readonly setThemePreference: (pref: ThemePreference) => void;
  readonly cycleTheme: () => void;
  readonly toggleTheme: () => void;
  readonly zdrOnly: boolean;
  readonly setZdrOnly: React.Dispatch<React.SetStateAction<boolean>>;
  readonly activeModelId: string;
  readonly setActiveModelId: React.Dispatch<React.SetStateAction<string>>;
  readonly keyModalModel: EnrichedModelEntry | null;
  readonly openKeyModal: (modelId?: string) => void;
  readonly closeKeyModal: () => void;
  readonly proofTarget: ProofDrawerTarget | null;
  readonly openProofForModel: (modelId: string, overrideReceipt?: WiresealReceipt) => void;
  readonly closeProof: () => void;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Strictly RAM-only plaintext key from the current session (NEVER stored in localStorage). */
  readonly lastMintedKey: string | null;
  readonly setLastMintedKey: (key: string | null) => void;
}

const WiresealContext = React.createContext<WiresealContextValue | null>(null);

function resolveThemeMode(pref: ThemePreference): ThemeMode {
  if (pref === 'dark' || pref === 'light') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

function applyThemeToDocument(pref: ThemePreference, resolved: ThemeMode, persist: boolean): void {
  document.documentElement.dataset.themePref = pref;
  document.documentElement.dataset.theme = resolved;
  if (persist) {
    try {
      localStorage.setItem('wireseal-theme', pref);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
}

export function AppProviders({
  directory,
  children,
}: {
  readonly directory: WiresealDirectoryPayload;
  readonly children: React.ReactNode;
}) {
  const defaultModelId = directory.models[0]?.model.id ?? directory.eliteModels[0]?.model.id ?? '';
  const [themePreference, setThemePreferenceState] = React.useState<ThemePreference>('system');
  const [theme, setTheme] = React.useState<ThemeMode>('dark');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [activeModelId, setActiveModelId] = React.useState<string>(defaultModelId);
  const [keyModalModel, setKeyModalModel] = React.useState<EnrichedModelEntry | null>(null);
  const [proofTarget, setProofTarget] = React.useState<ProofDrawerTarget | null>(null);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [lastMintedKey, setLastMintedKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    const rawPref = document.documentElement.dataset.themePref;
    const pref: ThemePreference =
      rawPref === 'dark' || rawPref === 'light' || rawPref === 'system' ? rawPref : 'system';
    const rawTheme = document.documentElement.dataset.theme;
    const resolved: ThemeMode =
      rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : resolveThemeMode(pref);
    setThemePreferenceState(pref);
    setTheme(resolved);
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleOsThemeChange = (event: MediaQueryListEvent) => {
      if (themePreference !== 'system') return;
      const resolved: ThemeMode = event.matches ? 'dark' : 'light';
      applyThemeToDocument('system', resolved, false);
      setTheme(resolved);
    };
    mq.addEventListener('change', handleOsThemeChange);
    return () => mq.removeEventListener('change', handleOsThemeChange);
  }, [themePreference]);

  const setThemePreference = React.useCallback((nextPref: ThemePreference) => {
    const resolved = resolveThemeMode(nextPref);
    applyThemeToDocument(nextPref, resolved, true);
    setThemePreferenceState(nextPref);
    setTheme(resolved);
  }, []);

  const cycleTheme = React.useCallback(() => {
    const nextPref: ThemePreference =
      themePreference === 'system' ? 'dark' : themePreference === 'dark' ? 'light' : 'system';
    setThemePreference(nextPref);
  }, [themePreference, setThemePreference]);

  const toggleTheme = cycleTheme;

  const allModels = React.useMemo(
    () => (directory.models.length > 0 ? directory.models : [...directory.eliteModels, ...directory.optionalByokModels]),
    [directory.models, directory.eliteModels, directory.optionalByokModels],
  );

  const resolveEntry = React.useCallback(
    (modelId?: string): EnrichedModelEntry | undefined => {
      const targetId = modelId ?? activeModelId;
      return (
        allModels.find((m) => m.model.id === targetId) ??
        allModels.find((m) => m.aliasIds.includes(targetId)) ??
        allModels[0]
      );
    },
    [allModels, activeModelId],
  );

  const openKeyModal = React.useCallback(
    (modelId?: string) => {
      const found = resolveEntry(modelId);
      if (found) {
        setKeyModalModel(found);
      }
    },
    [resolveEntry],
  );

  const closeKeyModal = React.useCallback(() => {
    setKeyModalModel(null);
  }, []);

  const openProofForModel = React.useCallback(
    (modelId: string, overrideReceipt?: WiresealReceipt) => {
      const found = resolveEntry(modelId);
      if (!found) return;
      setProofTarget({
        modelEntry: found,
        ...(overrideReceipt ? { overrideReceipt } : {}),
      });
    },
    [resolveEntry],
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
        } else if (keyModalModel) {
          setKeyModalModel(null);
        } else if (proofTarget) {
          setProofTarget(null);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paletteOpen, keyModalModel, proofTarget]);

  const value = React.useMemo<WiresealContextValue>(
    () => ({
      directory,
      theme,
      themePreference,
      setThemePreference,
      cycleTheme,
      toggleTheme,
      zdrOnly,
      setZdrOnly,
      activeModelId,
      setActiveModelId,
      keyModalModel,
      openKeyModal,
      closeKeyModal,
      proofTarget,
      openProofForModel,
      closeProof,
      paletteOpen,
      setPaletteOpen,
      lastMintedKey,
      setLastMintedKey,
    }),
    [
      directory,
      theme,
      themePreference,
      setThemePreference,
      cycleTheme,
      toggleTheme,
      zdrOnly,
      activeModelId,
      keyModalModel,
      openKeyModal,
      closeKeyModal,
      proofTarget,
      openProofForModel,
      closeProof,
      paletteOpen,
      lastMintedKey,
    ],
  );

  return (
    <WiresealContext.Provider value={value}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </WiresealContext.Provider>
  );
}

export function useWireseal(): WiresealContextValue {
  const ctx = React.useContext(WiresealContext);
  if (!ctx) {
    throw new Error('useWireseal must be used inside AppProviders');
  }
  return ctx;
}
