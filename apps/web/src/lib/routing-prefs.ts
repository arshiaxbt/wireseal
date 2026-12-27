// SPDX-License-Identifier: AGPL-3.0-only

export const ROUTING_PREFS_STORAGE_KEY = 'wireseal:routing-prefs:v1';
export const LEGACY_ZDR_STORAGE_KEY = 'wireseal:zdr-only';
export const LEGACY_WEBMCP_PREFS_STORAGE_KEY = 'wireseal-routing-prefs';
export const ROUTING_PREFS_CHANGE_EVENT = 'wireseal:routing-prefs-change';
export const CHAT_SESSION_KEY_STORAGE = 'wireseal_chat_session_key';

export interface WiresealRoutingPreferences {
  readonly defaultModel: string;
  readonly zdrOnly: boolean;
  readonly redact: boolean;
  readonly neverStop: boolean;
  readonly updatedAt?: string;
}

export const DEFAULT_ROUTING_PREFERENCES: WiresealRoutingPreferences = {
  defaultModel: 'wireseal/never-stop',
  zdrOnly: false,
  redact: false,
  neverStop: true,
};

export interface RoutingPrefsWriteResult {
  readonly ok: boolean;
  readonly preferences: WiresealRoutingPreferences;
  readonly error?: string;
}

function getSafeLocalStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getSafeSessionStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function parseBoolFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return undefined;
}

function parseStoredObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function dispatchRoutingPrefsChange(preferences: WiresealRoutingPreferences): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(
      new CustomEvent<WiresealRoutingPreferences>(ROUTING_PREFS_CHANGE_EVENT, {
        detail: preferences,
      }),
    );
  } catch {
    // Ignore CustomEvent dispatch issues in constrained test environments
  }
}

/**
 * Reads canonical browser routing preferences, migrating legacy `wireseal:zdr-only`
 * and `wireseal-routing-prefs` keys and honoring explicit `?zdr=1|true` URL params.
 */
export function readRoutingPrefs(options?: {
  readonly search?: string;
  readonly storage?: Storage | null;
}): WiresealRoutingPreferences {
  const storage = getSafeLocalStorage(options?.storage);
  let merged: WiresealRoutingPreferences = { ...DEFAULT_ROUTING_PREFERENCES };

  if (storage) {
    try {
      const legacyWebMcp = parseStoredObject(storage.getItem(LEGACY_WEBMCP_PREFS_STORAGE_KEY));
      if (legacyWebMcp) {
        const legacyModel =
          typeof legacyWebMcp.default_model === 'string' && legacyWebMcp.default_model.trim()
            ? legacyWebMcp.default_model.trim()
            : undefined;
        const legacyZdr = parseBoolFlag(legacyWebMcp.zdr_only);
        const legacyRedact = parseBoolFlag(legacyWebMcp.redact);
        const legacyNeverStop = parseBoolFlag(legacyWebMcp.never_stop);
        merged = {
          defaultModel: legacyModel ?? merged.defaultModel,
          zdrOnly: legacyZdr ?? merged.zdrOnly,
          redact: legacyRedact ?? merged.redact,
          neverStop: legacyNeverStop ?? merged.neverStop,
          ...(typeof legacyWebMcp.updatedAt === 'string' ? { updatedAt: legacyWebMcp.updatedAt } : {}),
        };
      }

      const legacyZdrFlag = parseBoolFlag(storage.getItem(LEGACY_ZDR_STORAGE_KEY));
      if (legacyZdrFlag !== undefined) {
        merged = { ...merged, zdrOnly: legacyZdrFlag };
      }

      const canonical = parseStoredObject(storage.getItem(ROUTING_PREFS_STORAGE_KEY));
      if (canonical) {
        const model =
          typeof canonical.defaultModel === 'string' && canonical.defaultModel.trim()
            ? canonical.defaultModel.trim()
            : typeof canonical.default_model === 'string' && canonical.default_model.trim()
              ? canonical.default_model.trim()
              : undefined;
        const zdr = parseBoolFlag(canonical.zdrOnly ?? canonical.zdr_only);
        const redact = parseBoolFlag(canonical.redact);
        const neverStop = parseBoolFlag(canonical.neverStop ?? canonical.never_stop);
        merged = {
          defaultModel: model ?? merged.defaultModel,
          zdrOnly: zdr ?? merged.zdrOnly,
          redact: redact ?? merged.redact,
          neverStop: neverStop ?? merged.neverStop,
          ...(typeof canonical.updatedAt === 'string' ? { updatedAt: canonical.updatedAt } : {}),
        };
      }
    } catch {
      // Fall back to defaults on restricted storage
    }
  }

  const search =
    options?.search !== undefined
      ? options.search
      : typeof window !== 'undefined'
        ? (window.location?.search ?? '')
        : '';
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const zdrParam = parseBoolFlag(params.get('zdr'));
      if (zdrParam === true) {
        merged = { ...merged, zdrOnly: true };
        if (storage) {
          try {
            storage.setItem(ROUTING_PREFS_STORAGE_KEY, JSON.stringify({
              ...merged,
              updatedAt: new Date().toISOString(),
            }));
            storage.setItem(LEGACY_ZDR_STORAGE_KEY, 'true');
          } catch {
            // Best-effort persistence for URL opt-in
          }
        }
      }
    } catch {
      // Ignore malformed search strings
    }
  }

  return merged;
}

/**
 * Persists a partial routing preference update into the canonical store and notifies
 * live React consumers. Returns `{ ok: false, error }` whenever browser storage fails
 * so callers (e.g., WebMCP tools) never claim success after a failed write.
 */
export function writeRoutingPrefs(
  patch: Partial<{
    readonly defaultModel: string;
    readonly zdrOnly: boolean;
    readonly redact: boolean;
    readonly neverStop: boolean;
  }>,
  options?: { readonly storage?: Storage | null; readonly emitEvent?: boolean },
): RoutingPrefsWriteResult {
  const storage = getSafeLocalStorage(options?.storage);
  const current = readRoutingPrefs({ search: '', storage });
  const updated: WiresealRoutingPreferences = {
    defaultModel:
      typeof patch.defaultModel === 'string' && patch.defaultModel.trim()
        ? patch.defaultModel.trim()
        : current.defaultModel,
    zdrOnly: typeof patch.zdrOnly === 'boolean' ? patch.zdrOnly : current.zdrOnly,
    redact: typeof patch.redact === 'boolean' ? patch.redact : current.redact,
    neverStop: typeof patch.neverStop === 'boolean' ? patch.neverStop : current.neverStop,
    updatedAt: new Date().toISOString(),
  };

  if (!storage) {
    return {
      ok: false,
      preferences: current,
      error: 'Browser localStorage is unavailable in this environment.',
    };
  }

  try {
    storage.setItem(ROUTING_PREFS_STORAGE_KEY, JSON.stringify(updated));
    storage.setItem(LEGACY_ZDR_STORAGE_KEY, updated.zdrOnly ? 'true' : 'false');
    if (options?.emitEvent !== false) {
      dispatchRoutingPrefsChange(updated);
    }
    return { ok: true, preferences: updated };
  } catch (err) {
    return {
      ok: false,
      preferences: current,
      error:
        err instanceof Error && err.message
          ? err.message
          : 'Failed to persist routing preferences to browser storage.',
    };
  }
}

/**
 * Clears the opt-in tab-scoped Chat API key stored in `sessionStorage` on sign-out
 * or authenticated account switch.
 */
export function clearChatTabSessionKey(storageOverride?: Storage | null): boolean {
  const storage = getSafeSessionStorage(storageOverride);
  if (!storage) return false;
  try {
    storage.removeItem(CHAT_SESSION_KEY_STORAGE);
    return true;
  } catch {
    return false;
  }
}

export function isPrivacySignalEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    readonly globalPrivacyControl?: boolean;
    readonly msDoNotTrack?: string;
  };
  const win =
    typeof window !== 'undefined'
      ? (window as Window & { readonly doNotTrack?: string })
      : null;
  if (nav.globalPrivacyControl === true) return true;
  if (nav.doNotTrack === '1' || nav.doNotTrack === 'yes') return true;
  if (nav.msDoNotTrack === '1') return true;
  if (win?.doNotTrack === '1') return true;
  return false;
}
