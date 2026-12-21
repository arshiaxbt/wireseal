'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FlaskConical,
  Github,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  detectProviderFromKeyPrefix,
  MAX_CREDENTIALS_PER_USER,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import type { CredentialBalancesPayload } from '@/app/api/credentials/balances/route';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { PoolResetHud } from './pool-reset-hud';
import { ComboBuilder } from './combo-builder';
import { TurnstileWidget } from './turnstile-widget';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import {
  cn,
  formatProviderName,
  formatProviderShort,
  formatRelativeTime,
  getPublicApiBaseUrl,
} from '@/lib/utils';

interface ApiKeyItem {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly prefix: string;
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly zdrOnly: boolean;
}

interface StoredCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType: 'oauth-openrouter' | 'oauth-pollinations' | 'byok';
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
}

interface ProviderTestFeedback {
  readonly status: 'testing' | 'valid' | 'warning' | 'error';
  readonly message: string;
}

interface GatewayPingState {
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly upstreamProvider?: string | null;
  readonly modelServed?: string | null;
  readonly toolCallSafety?: string | null;
  readonly zdrEnforced?: boolean;
  readonly receiptId?: string | null;
  readonly verifyUrl?: string;
  readonly receipt?: WiresealReceipt;
  readonly error?: string;
}

export interface KeysConsoleProps {
  readonly isDatabaseConfigured: boolean;
  readonly isGithubOAuthConfigured: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed?: boolean;
  readonly initialDemoSignedIn?: boolean;
}

// Clean 12-Provider Layout:
// - Section 1: 1-Click OAuth Providers (2): OpenRouter Free + Pollinations BYOP
// - Section 2: Zero-Card Free BYOK Providers (9): Global zero-card providers
// - Section 3: Regional Opt-In Provider (1): ModelScope (CN KYC)
const OAUTH_PROVIDER_IDS: readonly UpstreamProviderId[] = ['openrouter', 'pollinations-byop'];
const FREE_BYOK_PROVIDER_IDS: readonly UpstreamProviderId[] = [
  'google-ai-studio',
  'groq',
  'cloudflare-workers-ai',
  'requesty',
  'nvidia-nim',
  'kilo-gateway',
  'sambanova',
  'z-ai',
  'cohere',
];
const REGIONAL_OPTIN_PROVIDER_IDS: readonly UpstreamProviderId[] = ['modelscope'];

const FREE_BYOK_PROVIDERS: readonly ProviderMetadata[] = FREE_BYOK_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const REGIONAL_OPTIN_PROVIDERS: readonly ProviderMetadata[] = REGIONAL_OPTIN_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);

const COMPLIANCE_COPY: Partial<
  Record<
    UpstreamProviderId,
    { readonly title: string; readonly body: string; readonly checkbox: string }
  >
> = {
  'google-ai-studio': {
    title: 'Google AI Studio Free Tier Notice',
    body: 'Forwarded via header-only x-goog-api-key (never in URL). Subject to regional eligibility and Google free-tier prompt training terms.',
    checkbox: 'I confirm regional eligibility and Google AI Studio free-tier terms.',
  },
  'nvidia-nim': {
    title: 'NVIDIA NIM Non-Commercial Attestation',
    body: 'NVIDIA API Trial credits are licensed for non-commercial development, research, and prototyping only (de-identified logs may improve NIM).',
    checkbox: 'I attest this NVIDIA NIM key is used strictly for non-commercial development.',
  },
  cohere: {
    title: 'Cohere Trial Non-Commercial Attestation',
    body: 'Cohere Trial keys (20 RPM / 1,000 req/mo, zero card) are licensed strictly for non-commercial evaluation, research, and prototyping.',
    checkbox: 'I attest this Cohere Trial key is used strictly for non-commercial development.',
  },
  modelscope: {
    title: 'ModelScope Regional CN KYC Notice',
    body: 'ModelScope Inference routes to api-inference.modelscope.cn (2,000 req/d) and requires an Alibaba/ModelScope verified account.',
    checkbox: 'I opt in to ModelScope CN regional routing and confirm account eligibility.',
  },
};

const OAUTH_ERROR_LABELS: Record<string, string> = {
  auth_required: 'Session verification expired. Please try 1-click sign-in again.',
  session_failed: 'Could not start your Wireseal session right now. Please try again.',
  state_mismatch: 'OAuth security state check failed or expired. Please try connecting again.',
  vault_unavailable:
    'Encrypted vault unavailable: WIRESEAL_BYOK_MASTER_KEY must be configured on the server.',
  account_already_linked:
    'This provider account is already linked to another Wireseal account. Sign out and sign in with that provider directly, or use a different account.',
  missing_code: 'Provider did not return an authorization code. Please retry.',
  exchange_failed: 'Could not complete server-side OAuth token exchange. Please try again.',
  invalid_token: 'Provider returned an empty credential. Please retry.',
  invalid_token_type:
    'Pollinations returned a non-secret token (sk_... required; pk_... keys are rejected).',
};

function formatExpiryCountdown(expiresAtIso: string | null, nowMs: number): {
  readonly label: string;
  readonly urgent: boolean;
  readonly expired: boolean;
} | null {
  if (!expiresAtIso) return null;
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return null;
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) {
    return { label: 'Expired · Reconnect', urgent: true, expired: true };
  }
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days >= 1) {
    return { label: `Expires in ${days}d`, urgent: days <= 5, expired: false };
  }
  return { label: `Expires in ${Math.max(1, hours)}h`, urgent: true, expired: false };
}

function suggestNextKeyLabel(existing: readonly StoredCredentialItem[]): string {
  const labels = new Set(existing.map((c) => c.keyLabel));
  if (!labels.has('primary')) return 'primary';
  let idx = 2;
  while (labels.has(`backup-${idx}`)) idx++;
  return `backup-${idx}`;
}

export function KeysConsole({
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
  localDemoAllowed = false,
  initialDemoSignedIn = false,
}: KeysConsoleProps) {
  const searchParams = useSearchParams();
  const { directory, openProofForModel, openCalculator, lastMintedKey, setLastMintedKey } =
    useWireseal();
  const { t } = useI18n();
  const { data: session, isPending: sessionPending } = useSession();
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const [consoleTab, setConsoleTab] = React.useState<'providers' | 'combos'>(
    comboParam ? 'combos' : 'providers',
  );
  const [demoSignedIn, setDemoSignedIn] = React.useState(initialDemoSignedIn);
  const [email, setEmail] = React.useState('');
  const [magicLinkSent, setMagicLinkSent] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [authBusy, setAuthBusy] = React.useState(false);
  const [magicTurnstileToken, setMagicTurnstileToken] = React.useState('');
  const [magicTurnstileNonce, setMagicTurnstileNonce] = React.useState(0);
  const [mintTurnstileToken, setMintTurnstileToken] = React.useState('');
  const [mintTurnstileNonce, setMintTurnstileNonce] = React.useState(0);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default Key');
  const [newKeyZdrOnly, setNewKeyZdrOnly] = React.useState(false);
  const [minting, setMinting] = React.useState(false);
  const [mintError, setMintError] = React.useState<string | null>(null);
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [autoMintedBanner, setAutoMintedBanner] = React.useState(false);
  const [autoMintedModel, setAutoMintedModel] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const revealRequestedRef = React.useRef(false);

  // Unified Free-Pool Telemetry HUD
  const [telemetry, setTelemetry] = React.useState<AccountTelemetryPayload | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  // Real Gateway Verification Ping state
  const [pinging, setPinging] = React.useState(false);
  const [pingState, setPingState] = React.useState<GatewayPingState>({ connected: false });

  // Provider Vault & Multi-Key Rotation
  const [byokMode, setByokMode] = React.useState<'vault' | 'stateless'>('vault');
  const [regionalOpen, setRegionalOpen] = React.useState(false);
  const [oauthBackupOpen, setOauthBackupOpen] = React.useState<Record<string, boolean>>({});
  const [credentials, setCredentials] = React.useState<StoredCredentialItem[]>([]);
  const [providerInputs, setProviderInputs] = React.useState<Record<string, string>>({});
  const [providerLabels, setProviderLabels] = React.useState<Record<string, string>>({});
  const [providerAttested, setProviderAttested] = React.useState<Record<string, boolean>>({});
  const [providerSaving, setProviderSaving] = React.useState<Record<string, boolean>>({});
  const [providerFeedback, setProviderFeedback] = React.useState<
    Record<string, ProviderTestFeedback>
  >({});

  // Live OAuth Provider Balances (OpenRouter & Pollinations BYOP)
  const [balances, setBalances] = React.useState<CredentialBalancesPayload['balances']>({});
  const [balancesLoading, setBalancesLoading] = React.useState(false);

  // Quick Add Any Key (Auto-Detect)
  const [quickKey, setQuickKey] = React.useState('');
  const [quickManualProvider, setQuickManualProvider] = React.useState<UpstreamProviderId | ''>('');
  const [quickAttested, setQuickAttested] = React.useState(false);
  const [quickSaving, setQuickSaving] = React.useState(false);
  const [quickTesting, setQuickTesting] = React.useState(false);
  const [quickFeedback, setQuickFeedback] = React.useState<ProviderTestFeedback | null>(null);

  const connectedParam = searchParams.get('connected')?.trim() ?? null;
  const cancelledParam = searchParams.get('oauth_cancelled')?.trim() ?? null;
  const oauthErrorParam = searchParams.get('oauth_error')?.trim() ?? null;
  const focusedProviderParam = searchParams.get('provider')?.trim() ?? null;
  const autoKeyParam = searchParams.get('auto_key')?.trim() ?? null;
  const modelParam = searchParams.get('model')?.trim() ?? null;

  const isAuthenticated = Boolean(session?.user) || demoSignedIn;
  const apiBase = getPublicApiBaseUrl();
  const modelQuerySuffix = modelParam ? `?model=${encodeURIComponent(modelParam)}` : '';
  const connectGuideHref =
    autoMintedModel || modelParam
      ? `/connect?model=${encodeURIComponent(autoMintedModel || modelParam || '')}`
      : '/connect';

  // Refresh clock once a minute for reset/expiry countdowns
  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const modelCountsByProvider = React.useMemo(() => {
    const counts = new Map<UpstreamProviderId, number>();
    for (const p of PROVIDER_LIST) {
      counts.set(
        p.id,
        directory.models.filter((entry) => entry.model.routes.some((r) => r.provider === p.id))
          .length,
      );
    }
    return counts;
  }, [directory.models]);

  const credsByProvider = React.useMemo(() => {
    const map = new Map<string, StoredCredentialItem[]>();
    for (const cred of credentials) {
      const list = map.get(cred.provider) ?? [];
      list.push(cred);
      map.set(cred.provider, list);
    }
    return map;
  }, [credentials]);

  const activeConnectedProviderIds = React.useMemo(() => {
    const out: string[] = [];
    for (const provider of PROVIDER_LIST) {
      const list = credsByProvider.get(provider.id) ?? [];
      const hasValid = list.some((c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs);
      if (hasValid) out.push(provider.id);
    }
    return out;
  }, [credsByProvider, nowMs]);

  const activeConnectedProviderCount = activeConnectedProviderIds.length;

  const authHeaders = React.useCallback((): HeadersInit => {
    return demoSignedIn && !session?.user ? { 'x-wireseal-demo-session': '1' } : {};
  }, [demoSignedIn, session?.user]);

  const loadConsoleData = React.useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingKeys(true);
    try {
      const [keysRes, credsRes, telemetryRes] = await Promise.all([
        fetch('/api/keys', { headers: authHeaders() }),
        fetch('/api/credentials', { headers: authHeaders() }),
        fetch('/api/keys/telemetry', { headers: authHeaders() }).catch(() => null),
      ]);
      if (keysRes.ok) {
        const data = (await keysRes.json()) as { keys: ApiKeyItem[] };
        setKeys(data.keys);
        if (data.keys.some((k) => k.requestCount > 0)) {
          setPingState((prev) => (prev.error ? prev : { ...prev, connected: true }));
        }
      }
      if (credsRes.ok) {
        const data = (await credsRes.json()) as { credentials: StoredCredentialItem[] };
        setCredentials(data.credentials);
      }
      if (telemetryRes?.ok) {
        const data = (await telemetryRes.json()) as AccountTelemetryPayload;
        setTelemetry(data);
      }
    } finally {
      setLoadingKeys(false);
    }
  }, [authHeaders, isAuthenticated]);

  React.useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  React.useEffect(() => {
    if (comboParam) {
      setConsoleTab('combos');
    }
  }, [comboParam]);

  React.useEffect(() => {
    if (localDemoAllowed && !session?.user && connectedParam) {
      setDemoSignedIn(true);
    }
  }, [connectedParam, localDemoAllowed, session?.user]);

  // Consume one-time AES-256-GCM reveal cookie once when arriving with `?auto_key=1`
  React.useEffect(() => {
    if (!isAuthenticated || autoKeyParam !== '1' || revealRequestedRef.current) return;
    revealRequestedRef.current = true;

    void fetch('/api/keys/consume-reveal', {
      method: 'POST',
      headers: authHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          key?: string | null;
          model?: string | null;
        };
        if (data.key) {
          setRevealedKey(data.key);
          setLastMintedKey(data.key);
          setAutoMintedBanner(true);
          if (data.model) {
            setAutoMintedModel(data.model);
          }
          void loadConsoleData();
        }
      })
      .catch(() => {
        // Ignore silent reveal errors
      });
  }, [authHeaders, autoKeyParam, isAuthenticated, loadConsoleData, setLastMintedKey]);

  async function handleGithubSignIn() {
    setAuthError(null);
    if (!isGithubOAuthConfigured) {
      setAuthError(
        localDemoAllowed
          ? 'GitHub OAuth credentials are not configured in this environment. Use Local Preview Session below.'
          : 'GitHub OAuth credentials are not configured in this environment.',
      );
      return;
    }
    setAuthBusy(true);
    try {
      await signIn.social({ provider: 'github', callbackURL: '/keys' });
    } catch {
      setAuthError('Unable to initiate GitHub OAuth flow.');
      setAuthBusy(false);
    }
  }

  async function handleMagicLinkSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim()) return;
    setAuthError(null);
    if (!isDatabaseConfigured) {
      setAuthError(
        localDemoAllowed
          ? 'DATABASE_URL is not configured in this environment. Use Local Preview Session below.'
          : 'Email sign-in is unavailable because DATABASE_URL is not configured in this environment.',
      );
      return;
    }
    setAuthBusy(true);
    try {
      const result = await authClient.signIn.magicLink({
        email: email.trim(),
        callbackURL: '/keys',
        ...(magicTurnstileToken
          ? {
              fetchOptions: {
                headers: {
                  'X-Turnstile-Token': magicTurnstileToken,
                },
              },
            }
          : {}),
      });
      if (result.error) {
        setAuthError(result.error.message ?? 'Could not send magic link.');
      } else {
        setMagicLinkSent(true);
      }
    } catch {
      setAuthError('Failed to request email magic link.');
    } finally {
      setAuthBusy(false);
      setMagicTurnstileNonce((n) => n + 1);
    }
  }

  async function handleMintKey(event?: React.FormEvent) {
    event?.preventDefault();
    setMinting(true);
    setMintError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'create',
          name: newKeyName.trim() || 'Wireseal Key',
          zdrOnly: newKeyZdrOnly,
          ...(mintTurnstileToken ? { turnstileToken: mintTurnstileToken } : {}),
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as {
          id: string;
          name: string;
          start: string;
          prefix: string;
          zdrOnly: boolean;
          plaintextKey: string;
          createdAt: string;
        };
        setAutoMintedBanner(false);
        setRevealedKey(created.plaintextKey);
        setLastMintedKey(created.plaintextKey);
        setKeys((prev) => [
          {
            id: created.id,
            name: created.name,
            start: created.start,
            prefix: created.prefix,
            createdAt: created.createdAt,
            lastRequest: null,
            requestCount: 0,
            zdrOnly: Boolean(created.zdrOnly),
          },
          ...prev,
        ]);
      } else {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setMintError(errData.error ?? `Could not create key (HTTP ${res.status}).`);
      }
    } catch {
      setMintError('Network error while creating API key.');
    } finally {
      setMinting(false);
      setMintTurnstileNonce((n) => n + 1);
    }
  }

  async function handleRevokeKey(id: string) {
    setRevokingId(id);
    try {
      const res = await fetch('/api/keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setKeys((prev) => prev.filter((k) => k.id !== id));
      }
    } finally {
      setRevokingId(null);
    }
  }

  async function handleTestPing() {
    setPinging(true);
    setPingState((prev) => ({ ...prev, error: undefined }));
    try {
      const inMemoryKey = revealedKey ?? lastMintedKey ?? undefined;
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'ping',
          keyId: keys[0]?.id,
          ...(inMemoryKey ? { apiKey: inMemoryKey } : {}),
        }),
      });
      const data = (await res.json()) as GatewayPingState;
      if (!res.ok || !data.connected) {
        setPingState({
          connected: false,
          error: data.error ?? `Live Gateway test ping failed (HTTP ${res.status}).`,
        });
        return;
      }
      setPingState({
        connected: true,
        latencyMs: data.latencyMs,
        upstreamProvider: data.upstreamProvider,
        modelServed: data.modelServed,
        toolCallSafety: data.toolCallSafety,
        zdrEnforced: data.zdrEnforced,
        receiptId: data.receiptId,
        verifyUrl: data.verifyUrl,
        receipt: data.receipt,
      });
      await loadConsoleData();
    } catch {
      setPingState({
        connected: false,
        error: 'Network error while executing live Gateway test ping.',
      });
    } finally {
      setPinging(false);
    }
  }

  async function handleTestProviderKey(provider: UpstreamProviderId) {
    const rawKey = (providerInputs[provider] ?? '').trim();
    if (!rawKey) return;

    setProviderFeedback((prev) => ({
      ...prev,
      [provider]: { status: 'testing', message: 'Testing against auth-enforcing endpoint...' },
    }));

    try {
      const res = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider, apiKey: rawKey }),
      });
      const json = (await res.json()) as {
        valid?: boolean;
        warning?: 'rate_limited';
        detail?: string;
        error?: string;
      };
      if (json.valid) {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: json.warning === 'rate_limited' ? 'warning' : 'valid',
            message: json.detail ?? 'Key authenticated live.',
          },
        }));
      } else {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: 'error',
            message: json.error ?? `Validation failed (HTTP ${res.status}).`,
          },
        }));
      }
    } catch {
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: {
          status: 'error',
          message: 'Network error while testing credential.',
        },
      }));
    }
  }

  async function handleSaveProviderKey(provider: UpstreamProviderId) {
    const rawKey = (providerInputs[provider] ?? '').trim();
    if (!rawKey) return;

    const existingList = credsByProvider.get(provider) ?? [];
    const effectiveLabel =
      (providerLabels[provider] ?? '').trim() || suggestNextKeyLabel(existingList);

    setProviderSaving((prev) => ({ ...prev, [provider]: true }));
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider,
          keyLabel: effectiveLabel,
          credentialType: 'byok',
          apiKey: rawKey,
          complianceAttested: Boolean(providerAttested[provider]),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: 'error',
            message: data.error ?? 'Failed to encrypt & save credential.',
          },
        }));
        return;
      }

      setProviderInputs((prev) => ({ ...prev, [provider]: '' }));
      setProviderLabels((prev) => ({ ...prev, [provider]: '' }));
      setProviderAttested((prev) => ({ ...prev, [provider]: false }));
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: {
          status: 'valid',
          message: `Saved slot "${effectiveLabel}" encrypted with AES-256-GCM (round-robin 429 rotation enabled).`,
        },
      }));
      await loadConsoleData();
      if (provider === 'openrouter' || provider === 'pollinations-byop') {
        void loadBalances();
      }
    } catch {
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: { status: 'error', message: 'Network error while encrypting credential.' },
      }));
    } finally {
      setProviderSaving((prev) => ({ ...prev, [provider]: false }));
    }
  }

  async function handleRemoveCredential(provider: string, keyLabel?: string) {
    await fetch('/api/credentials', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ provider, ...(keyLabel ? { keyLabel } : {}) }),
    });
    setProviderFeedback((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    await loadConsoleData();
  }

  const openrouterCreds = credsByProvider.get('openrouter') ?? [];
  const pollinationsCreds = credsByProvider.get('pollinations-byop') ?? [];
  const modelscopeCreds = credsByProvider.get('modelscope') ?? [];

  const hasActiveOAuthBalanceTarget = React.useMemo(() => {
    return [...openrouterCreds, ...pollinationsCreds].some(
      (c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs,
    );
  }, [openrouterCreds, pollinationsCreds, nowMs]);

  const loadBalances = React.useCallback(async () => {
    if (!isAuthenticated || demoSignedIn || !hasActiveOAuthBalanceTarget) return;
    setBalancesLoading(true);
    try {
      const res = await fetch('/api/credentials/balances', { headers: authHeaders() });
      if (res.ok) {
        const data = (await res.json()) as CredentialBalancesPayload;
        setBalances(data.balances ?? {});
      }
    } catch {
      // Non-fatal balance check error
    } finally {
      setBalancesLoading(false);
    }
  }, [authHeaders, demoSignedIn, hasActiveOAuthBalanceTarget, isAuthenticated]);

  React.useEffect(() => {
    if (isAuthenticated && !demoSignedIn && hasActiveOAuthBalanceTarget) {
      void loadBalances();
    } else {
      setBalances({});
    }
  }, [demoSignedIn, hasActiveOAuthBalanceTarget, isAuthenticated, loadBalances]);

  React.useEffect(() => {
    if (focusedProviderParam === 'modelscope' || modelscopeCreds.length > 0) {
      setRegionalOpen(true);
    }
  }, [focusedProviderParam, modelscopeCreds.length]);

  const quickDetectedProvider = React.useMemo(
    () => detectProviderFromKeyPrefix(quickKey),
    [quickKey],
  );
  const quickEffectiveProvider: UpstreamProviderId | '' =
    quickDetectedProvider ?? quickManualProvider;
  const quickCompliance = quickEffectiveProvider
    ? COMPLIANCE_COPY[quickEffectiveProvider]
    : undefined;

  async function handleQuickTestKey() {
    const trimmed = quickKey.trim();
    if (!trimmed || !quickEffectiveProvider) return;
    setQuickTesting(true);
    setQuickFeedback({ status: 'testing', message: 'Testing against auth-enforcing endpoint...' });
    try {
      const res = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider: quickEffectiveProvider, apiKey: trimmed }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        valid?: boolean;
        warning?: 'rate_limited';
        detail?: string;
        error?: string;
      };
      if (json.valid) {
        setQuickFeedback({
          status: json.warning === 'rate_limited' ? 'warning' : 'valid',
          message: json.detail ?? 'Key authenticated live.',
        });
      } else {
        setQuickFeedback({
          status: 'error',
          message: json.error ?? `Validation failed (HTTP ${res.status}).`,
        });
      }
    } catch {
      setQuickFeedback({ status: 'error', message: 'Network error while testing key.' });
    } finally {
      setQuickTesting(false);
    }
  }

  async function handleQuickSaveKey(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = quickKey.trim();
    if (!trimmed || !quickEffectiveProvider) return;
    if (quickCompliance && !quickAttested) {
      setQuickFeedback({
        status: 'error',
        message: 'Please confirm the provider compliance attestation before saving.',
      });
      return;
    }

    const existingList = credsByProvider.get(quickEffectiveProvider) ?? [];
    const effectiveLabel = suggestNextKeyLabel(existingList);

    setQuickSaving(true);
    setQuickFeedback(null);
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider: quickEffectiveProvider,
          keyLabel: effectiveLabel,
          credentialType: 'byok',
          apiKey: trimmed,
          complianceAttested: Boolean(quickAttested),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setQuickFeedback({
          status: 'error',
          message: data.error ?? 'Failed to encrypt & save credential.',
        });
        return;
      }

      const savedProvider = quickEffectiveProvider;
      const savedMeta = PROVIDER_METADATA[savedProvider];
      setQuickKey('');
      setQuickManualProvider('');
      setQuickAttested(false);
      setQuickFeedback({
        status: 'valid',
        message: `Saved ${savedMeta.name} (${effectiveLabel}) encrypted with AES-256-GCM.`,
      });
      await loadConsoleData();
      if (savedProvider === 'openrouter' || savedProvider === 'pollinations-byop') {
        void loadBalances();
      }
    } catch {
      setQuickFeedback({ status: 'error', message: 'Network error while encrypting credential.' });
    } finally {
      setQuickSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {t.keys.title}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {formatMessage(t.keys.subtitleTemplate, {
              models: directory.models.length,
              providers: PROVIDER_LIST.length,
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCalculator}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface-hover instrument-press"
          >
            <Calculator className="size-3.5 text-verified" />
            <span>{t.keys.quotaCalculatorBtn}</span>
          </button>

          {isAuthenticated && (
            <>
              <span className="rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-secondary-foreground backdrop-blur-xl">
                {session?.user?.email ?? 'local-preview@wireseal.dev'}
              </span>
              <button
                type="button"
                onClick={async () => {
                  if (session?.user) await signOut();
                  if (demoSignedIn) {
                    await fetch('/api/keys', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'demo_signout' }),
                    }).catch(() => {});
                  }
                  setDemoSignedIn(false);
                  setRevealedKey(null);
                  setLastMintedKey(null);
                  setAutoMintedBanner(false);
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                <LogOut className="size-3.5" />
                {t.keys.signOut}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Server-Side OAuth 2.1 PKCE Callback Feedback Banners */}
      {connectedParam && (
        <div className="flex items-center gap-2 rounded-xl border border-verified-border bg-verified-bg px-4 py-3 text-xs text-verified">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>
            <strong>{formatProviderName(connectedParam)}</strong> connected via server-side OAuth
            2.1 PKCE and encrypted with AES-256-GCM.
          </span>
        </div>
      )}

      {cancelledParam && (
        <div className="flex items-center gap-2 rounded-xl border border-degraded-border bg-degraded-bg px-4 py-3 text-xs text-degraded">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {formatProviderName(cancelledParam)} authorization was cancelled. No credential was
            stored.
          </span>
        </div>
      )}

      {oauthErrorParam && (
        <div className="flex items-center gap-2 rounded-xl border border-failed-border bg-failed-bg px-4 py-3 text-xs text-failed">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {OAUTH_ERROR_LABELS[oauthErrorParam] ??
              `OAuth flow could not complete (${oauthErrorParam}).`}
          </span>
        </div>
      )}

      {/* Sign-In Gate */}
      {!sessionPending && !isAuthenticated && (
        <section className="mx-auto max-w-lg space-y-5 rounded-2xl border border-border bg-surface p-6 backdrop-blur-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">{t.keys.instantFreeKey}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                1 click = instant account + live{' '}
                <code dir="ltr" className="text-foreground">
                  wsl_live_
                </code>{' '}
                API key · Zero Card.
              </p>
            </div>
            <Badge dir="ltr" variant="verified">
              1-Click · $0
            </Badge>
          </div>

          <div className="space-y-2.5">
            <a
              href={`/api/oauth/pollinations/start${modelQuerySuffix}`}
              className="flex w-full items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-start text-primary-foreground hover:opacity-90 instrument-press"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Zap className="size-3.5 shrink-0" />
                  <span>{t.keys.continueWithPollinations}</span>
                </div>
                <p dir="ltr" className="mt-0.5 truncate text-[11px] opacity-80">
                  GPT-6.2, Grok 4.7, DeepSeek, Kimi · 30-day PKCE token
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0 rtl:rotate-180" />
            </a>

            <a
              href={`/api/oauth/openrouter/start${modelQuerySuffix}`}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-border-strong bg-inset px-4 py-3 text-start text-foreground hover:bg-surface-hover instrument-press"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Zap className="size-3.5 shrink-0 text-verified" />
                  <span>{t.keys.continueWithOpenRouter}</span>
                </div>
                <p dir="ltr" className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  GLM-5.3, Nemotron 550B, Gemma 4 · Resets 00:00 UTC
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </a>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>{t.keys.orSignInEmailGithub}</span>
            <span className="h-px flex-1 bg-border" />
          </div>

          {magicLinkSent ? (
            <div className="rounded-xl border border-verified-border bg-verified-bg p-3 text-xs text-verified">
              Sign-in link sent to <span className="font-mono">{email}</span>. Expires in 10
              minutes.
            </div>
          ) : (
            <form onSubmit={handleMagicLinkSubmit} className="space-y-2">
              <input
                type="email"
                required
                aria-label="Developer email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.dev"
                className="h-10 w-full rounded-xl border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
              />
              <TurnstileWidget
                onToken={setMagicTurnstileToken}
                resetNonce={magicTurnstileNonce}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  <Mail className="size-3.5" />
                  {t.keys.emailMagicLink} {isMagicLinkEmailConfigured ? '' : '(Preview)'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGithubSignIn()}
                  disabled={authBusy}
                  className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  <Github className="size-3.5" />
                  {t.keys.continueWithGithub}
                </button>
              </div>
            </form>
          )}

          <AnimatePresence initial={false}>
            {authError && (
              <motion.div
                key="keys-auth-error"
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={
                  reduceMotion
                    ? { opacity: 1, transition: { duration: 0.1 } }
                    : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <div className="rounded-xl border border-degraded-border bg-degraded-bg px-3 py-2 text-xs text-degraded">
                  {authError}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {localDemoAllowed && (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-[11px] text-muted-foreground">
                Local preview mode active (<code className="text-foreground">DATABASE_URL</code>{' '}
                unset). Test key minting, OAuth PKCE, and live key validation immediately.
              </p>
              <button
                type="button"
                onClick={() => setDemoSignedIn(true)}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-inset text-xs font-medium text-foreground hover:border-border-strong instrument-press"
              >
                <KeyRound className="size-3.5" />
                Enter Local Preview Session
              </button>
            </div>
          )}
        </section>
      )}

      {/* Authenticated Console */}
      {isAuthenticated && (
        <div className="space-y-5">
          {/* Single Compact Merged Status Strip (~50px: Pool · Today · Dodged · Live 1s Resets · Cooldowns · Test Keys) */}
          <PoolResetHud
            connectedProviderCount={activeConnectedProviderCount}
            totalProviders={UPSTREAM_PROVIDER_IDS.length}
            credentials={credentials}
            telemetry={telemetry}
            telemetryAvailable={Boolean(telemetry?.available)}
            authHeaders={authHeaders}
          />

          {/* Clean 2-Tab Console Switcher (Providers & Keys | Failover Combos) */}
          <LayoutGroup id="keys-console-tabs">
            <div
              role="tablist"
              aria-label="Console sections"
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface p-1 text-xs backdrop-blur-xl"
            >
              {(
                [
                  { id: 'providers', label: t.keys.tabProvidersKeys },
                  { id: 'combos', label: t.keys.tabFailoverCombos },
                ] as const
              ).map((tab) => {
                const active = consoleTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setConsoleTab(tab.id)}
                    className={cn(
                      'relative cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'font-semibold text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="keys-console-tab-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          {/* Brand-New Auto-Minted Live API Key Banner (Single-Use Reveal) */}
          <AnimatePresence initial={false}>
            {autoMintedBanner && revealedKey && (
              <motion.div
                key="auto-minted-key-banner"
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={
                  reduceMotion
                    ? { opacity: 1, transition: { duration: 0.12, ease: EASE_OUT } }
                    : { height: 'auto', opacity: 1, transition: { duration: 0.24, ease: EASE_OUT } }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }
                    : { height: 0, opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <motion.section
                  initial={reduceMotion ? false : { transform: 'translateY(-6px)' }}
                  animate={{
                    transform: 'translateY(0px)',
                    transition: { duration: reduceMotion ? 0 : 0.24, ease: EASE_OUT },
                  }}
                  exit={
                    reduceMotion
                      ? undefined
                      : {
                          transform: 'translateY(-6px)',
                          transition: { duration: 0.18, ease: EASE_OUT },
                        }
                  }
                  className="space-y-3 rounded-2xl border border-verified-border bg-verified-bg p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-verified">
                      <CheckCircle2 className="size-4 shrink-0" />
                      <span>Your live Wireseal API key is ready</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoMintedBanner(false);
                        setRevealedKey(null);
                      }}
                      className="cursor-pointer text-[11px] text-verified underline underline-offset-4 opacity-80 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-solid px-3 py-2.5">
                    <code
                      dir="ltr"
                      className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all"
                    >
                      {revealedKey}
                    </code>
                    <CopyButton
                      value={revealedKey}
                      label="Copy Key"
                      copiedLabel="Copied"
                      className="shrink-0 border-transparent bg-primary text-primary-foreground hover:opacity-90"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">
                      Shown once. Stored as SHA-256 hash only. Base URL:{' '}
                      <code className="text-foreground">{apiBase}/v1</code>
                    </span>
                    <Link
                      href={connectGuideHref}
                      className="inline-flex items-center gap-1 font-semibold text-foreground underline underline-offset-4 hover:opacity-85"
                    >
                      Open Python, Cursor &amp; Claude Guide
                      <ArrowRight className="size-3 rtl:rotate-180" />
                    </Link>
                  </div>
                </motion.section>
              </motion.div>
            )}
          </AnimatePresence>

          {consoleTab === 'combos' ? (
            <ComboBuilder authHeaders={authHeaders} />
          ) : (
            <div className="space-y-5">
              {/* 1. Create Key & Live Gateway Test (Single Unified 1-Border Divided Surface — Above the Fold) */}
              <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl lg:grid-cols-5 lg:divide-x lg:divide-y-0">
                <form
                  onSubmit={handleMintKey}
                  className="flex flex-col justify-between gap-3 p-4 sm:p-5 lg:col-span-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-foreground">{t.keys.createKey}</h2>
                    <Link
                      href="/connect"
                      className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                    >
                      {t.keys.setupGuide}
                      <ArrowRight className="size-3 rtl:rotate-180" />
                    </Link>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={newKeyName}
                        onChange={(e) => setNewKeyName(e.target.value)}
                        placeholder="Key label (Cursor, Claude Code)"
                        className="h-9 min-w-40 flex-1 rounded-xl border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                      />
                      <button
                        type="submit"
                        disabled={minting}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                      >
                        {minting ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Plus className="size-3.5" />
                        )}
                        {t.keys.newFreeKey}
                      </button>
                    </div>

                    {mintError && (
                      <div className="rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-[11px] text-failed">
                        {mintError}
                      </div>
                    )}

                    <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5 text-[11px]">
                      <span className="flex items-center gap-2 text-secondary-foreground">
                        <Shield className="size-3.5 shrink-0 text-verified" />
                        <span>{t.keys.enforceZdrKey}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={newKeyZdrOnly}
                        onChange={(e) => setNewKeyZdrOnly(e.target.checked)}
                        className="size-3.5 accent-emerald-500"
                      />
                    </label>

                    <TurnstileWidget
                      onToken={setMintTurnstileToken}
                      resetNonce={mintTurnstileNonce}
                    />
                  </div>

                  <AnimatePresence initial={false}>
                    {revealedKey && !autoMintedBanner && (
                      <motion.div
                        key="inline-revealed-key"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.12, ease: EASE_OUT } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.24, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }
                            : { height: 0, opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }
                        }
                        className="overflow-hidden"
                      >
                        <motion.div
                          initial={reduceMotion ? false : { transform: 'translateY(-6px)' }}
                          animate={{
                            transform: 'translateY(0px)',
                            transition: { duration: reduceMotion ? 0 : 0.24, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? undefined
                              : {
                                  transform: 'translateY(-6px)',
                                  transition: { duration: 0.18, ease: EASE_OUT },
                                }
                          }
                          className="space-y-2 rounded-xl border border-verified-border bg-verified-bg p-3"
                        >
                          <div className="flex items-center justify-between text-[11px] font-medium text-verified">
                            <span>Copy once · auto-filled in /connect (RAM only)</span>
                            <button
                              type="button"
                              onClick={() => setRevealedKey(null)}
                              className="cursor-pointer underline opacity-80 hover:opacity-100"
                            >
                              Hide
                            </button>
                          </div>
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-solid px-2.5 py-2">
                            <code
                              dir="ltr"
                              className="truncate font-mono text-xs text-foreground select-all"
                            >
                              {revealedKey}
                            </code>
                            <CopyButton value={revealedKey} label="Copy" copiedLabel="Copied" />
                          </div>
                        </motion.div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="font-mono text-[11px] text-muted-foreground">
                    <span dir="ltr" className="truncate">
                      {apiBase}/v1
                    </span>
                  </div>
                </form>

                {/* Real Live Gateway Test Ping Panel */}
                <div className="flex flex-col justify-between gap-3 p-4 sm:p-5 lg:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-foreground">{t.keys.liveGatewayTest}</h2>
                    <Radio
                      className={cn(
                        'size-3.5',
                        pingState.connected ? 'text-verified' : 'text-muted-foreground',
                      )}
                    />
                  </div>

                  {pingState.error ? (
                    <div className="rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-[11px] text-failed">
                      {pingState.error}
                    </div>
                  ) : pingState.connected ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-verified">
                        <span className="size-1.5 rounded-full bg-verified" />
                        <span>Live Verified</span>
                        {pingState.latencyMs !== undefined && (
                          <span className="font-mono text-[11px] tabular-nums">
                            {pingState.latencyMs}ms
                          </span>
                        )}
                      </div>
                      {(pingState.modelServed || pingState.upstreamProvider) && (
                        <div className="truncate font-mono text-[10.5px] text-secondary-foreground">
                          {pingState.modelServed ?? 'wireseal/auto'} ·{' '}
                          {pingState.upstreamProvider
                            ? formatProviderShort(pingState.upstreamProvider)
                            : 'gateway'}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pingState.toolCallSafety && (
                          <Badge variant="verified" className="font-mono text-[9.5px]">
                            Tools: {pingState.toolCallSafety}
                          </Badge>
                        )}
                        {pingState.zdrEnforced && (
                          <Badge variant="verified" className="font-mono text-[9.5px]">
                            ZDR
                          </Badge>
                        )}
                      </div>
                      {pingState.receiptId && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <Link
                            href={
                              pingState.verifyUrl ??
                              `/verify?receipt=${encodeURIComponent(pingState.receiptId)}`
                            }
                            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-verified hover:underline underline-offset-4"
                          >
                            <ShieldCheck className="size-3" />
                            Verify {pingState.receiptId.slice(0, 16)}…
                          </Link>
                          {pingState.receipt && (
                            <button
                              type="button"
                              onClick={() =>
                                openProofForModel(
                                  pingState.receipt!.modelServed,
                                  pingState.receipt,
                                )
                              }
                              className="cursor-pointer text-[10.5px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
                            >
                              Drawer
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1 text-xs text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <span className="size-1.5 rounded-full border border-muted-foreground" />
                        <span dir="ltr">
                          {activeConnectedProviderCount > 0
                            ? `Ready · ${activeConnectedProviderCount} provider${activeConnectedProviderCount === 1 ? '' : 's'} connected`
                            : 'Connect ≥1 free provider below first'}
                        </span>
                      </div>
                      <p dir="ltr" className="text-[11px] opacity-80">
                        Calls <code className="text-foreground">/v1/chat/completions</code>{' '}
                        (<code className="text-foreground">max_tokens: 8</code>) with signed receipt.
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleTestPing()}
                    disabled={pinging}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-inset text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                  >
                    {pinging ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-3.5" />
                    )}
                    {pinging ? t.keys.callingGateway : t.keys.sendTestPing}
                  </button>
                </div>
              </div>

              {/* 2. Active Wireseal Keys Table */}
              <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-border px-5 py-3">
                  <h2 className="text-xs font-semibold text-foreground">
                    {t.keys.activeKeys} ({keys.length})
                  </h2>
                </div>

                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Active API keys"
                  className="overflow-x-auto"
                >
                  <table className="w-full min-w-[540px] border-collapse text-start text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="px-5 py-2 text-start font-medium">{t.keys.colLabelPolicy}</th>
                        <th className="px-3 py-2 text-start font-medium">{t.keys.colPrefix}</th>
                        <th className="px-3 py-2 text-end font-medium">{t.keys.colRequests}</th>
                        <th className="px-3 py-2 text-end font-medium">{t.keys.colLastUsed}</th>
                        <th className="px-5 py-2 text-end font-medium">{t.keys.colAction}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {loadingKeys && keys.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-5 py-5 text-center text-muted-foreground">
                            {t.common.loading}
                          </td>
                        </tr>
                      ) : keys.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-5 py-5 text-center text-muted-foreground">
                            {t.keys.noActiveKeys}
                          </td>
                        </tr>
                      ) : (
                        keys.map((key) => (
                          <tr key={key.id} className="hover:bg-surface-hover">
                            <td className="px-5 py-2.5">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground">{key.name}</span>
                                {key.zdrOnly && (
                                  <Badge variant="verified" className="font-mono text-[9.5px]">
                                    {t.common.zdrOnly}
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-secondary-foreground">
                              <span dir="ltr">{key.start}••••••••</span>
                            </td>
                            <td className="px-3 py-2.5 text-end font-mono tabular-nums text-foreground">
                              <span dir="ltr">{key.requestCount}</span>
                            </td>
                            <td className="px-3 py-2.5 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                              <span suppressHydrationWarning>
                                {key.lastRequest ? formatRelativeTime(key.lastRequest) : t.keys.never}
                              </span>
                            </td>
                            <td className="px-5 py-2.5 text-end">
                              <button
                                type="button"
                                disabled={revokingId === key.id}
                                onClick={() => void handleRevokeKey(key.id)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-failed-border bg-failed-bg px-2.5 py-1 text-[11px] font-medium text-failed hover:opacity-90 disabled:opacity-50 instrument-press"
                              >
                                <Trash2 className="size-3" />
                                {t.keys.revoke}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 3. 1-Click OAuth Providers (Single Border + Hairline Divider) */}
              <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
                <div className="border-b border-border px-5 py-3.5">
                  <h2 className="text-xs font-semibold text-foreground">
                    {t.keys.oauthProvidersTitle} ({OAUTH_PROVIDER_IDS.length})
                  </h2>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Connect in one click — or add labeled backup keys (e.g.{' '}
                    <code className="text-foreground">backup-2</code>) for automatic round-robin{' '}
                    <code className="text-foreground">429</code> rotation.
                  </p>
                </div>

                <div className="grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
                  {OAUTH_PROVIDER_IDS.map((providerId) => {
                    const meta = PROVIDER_METADATA[providerId];
                    const storedList = providerId === 'openrouter' ? openrouterCreds : pollinationsCreds;
                    const isConnected = storedList.length > 0;
                    const oauthStartHref =
                      providerId === 'openrouter'
                        ? '/api/oauth/openrouter/start'
                        : '/api/oauth/pollinations/start';
                    const backupOpen = Boolean(oauthBackupOpen[providerId]);
                    const feedback = providerFeedback[providerId];
                    const testing = feedback?.status === 'testing';
                    const saving = Boolean(providerSaving[providerId]);
                    const inputVal = providerInputs[providerId] ?? '';
                    const labelVal = providerLabels[providerId] ?? '';
                    const suggestedLabel = suggestNextKeyLabel(storedList);
                    const liveBalance =
                      providerId === 'openrouter'
                        ? balances.openrouter
                        : balances['pollinations-byop'];

                    return (
                      <div
                        key={providerId}
                        className={cn(
                          'flex flex-col justify-between gap-3 p-4 sm:p-5',
                          focusedProviderParam === providerId && 'bg-verified-bg/30',
                        )}
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-foreground">
                                  {meta.name}
                                </span>
                                <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                                  {modelCountsByProvider.get(providerId) ?? 0} models
                                </span>
                                <span className="font-mono text-[10px] text-verified">ZDR</span>
                                {isConnected && liveBalance && (
                                  <span className="inline-flex items-center gap-1">
                                    <Badge
                                      dir="ltr"
                                      variant={liveBalance.ok ? 'verified' : 'outline'}
                                      className="font-mono text-[9.5px]"
                                    >
                                      {liveBalance.label}
                                    </Badge>
                                    <button
                                      type="button"
                                      onClick={() => void loadBalances()}
                                      disabled={balancesLoading}
                                      aria-label={t.keys.refreshBalances}
                                      title={t.keys.refreshBalances}
                                      className="inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground disabled:opacity-45"
                                    >
                                      <RefreshCw
                                        className={cn('size-2.5', balancesLoading && 'animate-spin')}
                                      />
                                    </button>
                                  </span>
                                )}
                                {isConnected && !liveBalance && balancesLoading && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-muted-foreground">
                                    <Loader2 className="size-2.5 animate-spin" />
                                  </span>
                                )}
                              </div>
                              <p dir="ltr" className="mt-1 text-[11px] leading-snug text-muted-foreground">
                                {meta.freeLimits}
                              </p>
                              {providerId === 'openrouter' && (
                                <p className="mt-1 text-[10.5px] leading-snug text-secondary-foreground">
                                  {t.keys.openrouterTip}
                                </p>
                              )}
                            </div>
                            <span dir="ltr" className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {meta.resetSchedule}
                            </span>
                          </div>

                          {/* Stored Labeled Keys + Expiry Countdown */}
                          {storedList.length > 0 && (
                            <div className="space-y-1.5">
                              {storedList.map((cred) => {
                                const expiry = formatExpiryCountdown(cred.expiresAt, nowMs);
                                return (
                                  <div
                                    key={cred.id}
                                    className="flex items-center justify-between gap-2 rounded-lg bg-verified-bg px-2.5 py-1.5 text-[11px]"
                                  >
                                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                      <span className="rounded bg-surface-solid/80 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-foreground">
                                        {cred.keyLabel}
                                      </span>
                                      <code dir="ltr" className="truncate font-mono text-[10.5px] text-foreground">
                                        {cred.keyHint}
                                      </code>
                                      {expiry && (
                                        <span
                                          className={cn(
                                            'font-mono text-[9.5px]',
                                            expiry.expired
                                              ? 'text-failed'
                                              : expiry.urgent
                                                ? 'text-degraded'
                                                : 'text-verified',
                                          )}
                                        >
                                          · {expiry.label}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleRemoveCredential(providerId, cred.keyLabel)}
                                      className="shrink-0 cursor-pointer text-[10.5px] text-muted-foreground hover:text-failed"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Optional Expandable Backup Key Form for Multi-Key Rotation */}
                          <AnimatePresence initial={false}>
                            {backupOpen && (
                              <motion.div
                                key={`${providerId}-backup`}
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.1 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.2, ease: EASE_OUT },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.08 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.15, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <div className="space-y-2 rounded-lg bg-inset p-2.5">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={labelVal}
                                      onChange={(e) =>
                                        setProviderLabels((prev) => ({
                                          ...prev,
                                          [providerId]: e.target.value,
                                        }))
                                      }
                                      placeholder={`Slot: ${suggestedLabel}`}
                                      aria-label={`${meta.name} key label`}
                                      className="h-8 w-28 rounded-lg border border-border bg-surface-solid px-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                                    />
                                    <input
                                      type="password"
                                      value={inputVal}
                                      onChange={(e) =>
                                        setProviderInputs((prev) => ({
                                          ...prev,
                                          [providerId]: e.target.value,
                                        }))
                                      }
                                      placeholder={meta.keyPrefixHint}
                                      aria-label={`${meta.name} backup API key`}
                                      className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface-solid px-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                                    />
                                  </div>

                                  {feedback && (
                                    <div
                                      className={cn(
                                        'rounded-md px-2 py-1 text-[10.5px]',
                                        feedback.status === 'valid'
                                          ? 'bg-verified-bg text-verified'
                                          : feedback.status === 'warning'
                                            ? 'bg-degraded-bg text-degraded'
                                            : feedback.status === 'error'
                                              ? 'bg-failed-bg text-failed'
                                              : 'text-muted-foreground',
                                      )}
                                    >
                                      {feedback.message}
                                    </div>
                                  )}

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => void handleTestProviderKey(providerId)}
                                      disabled={!inputVal.trim() || testing || saving}
                                      className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md border border-border-strong bg-surface text-[10.5px] font-medium text-foreground hover:bg-surface-hover disabled:opacity-45"
                                    >
                                      {testing ? (
                                        <Loader2 className="size-3 animate-spin" />
                                      ) : (
                                        <FlaskConical className="size-3" />
                                      )}
                                      Test
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveProviderKey(providerId)}
                                      disabled={!inputVal.trim() || testing || saving}
                                      className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md bg-primary text-[10.5px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45"
                                    >
                                      {saving ? (
                                        <Loader2 className="size-3 animate-spin" />
                                      ) : (
                                        <Lock className="size-3" />
                                      )}
                                      Save Slot
                                    </button>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        <div className="flex items-center gap-2">
                          <a
                            href={oauthStartHref}
                            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                          >
                            {isConnected ? `Reconnect ${meta.shortName}` : `Connect ${meta.name}`}
                            <ExternalLink className="size-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setOauthBackupOpen((prev) => ({
                                ...prev,
                                [providerId]: !prev[providerId],
                              }))
                            }
                            className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-border px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
                          >
                            <Plus className="size-3" />
                            {backupOpen ? 'Close' : 'Add Key'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 4. Zero-Card Free BYOK Providers (9 Global Providers + Quick Auto-Detect Bar) */}
              <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold text-foreground">
                  {t.keys.byokProvidersTitle} ({FREE_BYOK_PROVIDERS.length})
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Add a primary key or labeled backup slots (up to{' '}
                  <span dir="ltr" className="font-mono text-foreground">
                    {MAX_CREDENTIALS_PER_USER}
                  </span>{' '}
                  encrypted slots) for automatic{' '}
                  <code dir="ltr" className="text-foreground">
                    429
                  </code>{' '}
                  rotation · AES-256-GCM encrypted.
                </p>
              </div>

              <LayoutGroup id="keys-byok-mode">
                <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-inset p-1 text-[11px]">
                  {(
                    [
                      { id: 'vault', label: t.keys.encryptedVault },
                      { id: 'stateless', label: t.keys.statelessHeader },
                    ] as const
                  ).map((mode) => {
                    const active = byokMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setByokMode(mode.id)}
                        className={cn(
                          'relative cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors duration-150',
                          active
                            ? 'text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="keys-byok-mode-pill"
                            aria-hidden="true"
                            transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                            className="pointer-events-none absolute inset-0 rounded-lg bg-primary"
                          />
                        )}
                        <span className="relative z-10">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
            </div>

            <div className="relative overflow-x-clip">
              <AnimatePresence mode="popLayout" initial={false}>
                {byokMode === 'stateless' ? (
                  <motion.div
                    key="byok-stateless"
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1.5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      filter: 'blur(0px)',
                      transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.08 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(-4px)',
                            filter: 'blur(1.5px)',
                            transition: { duration: 0.13, ease: EASE_OUT },
                          }
                    }
                    className="space-y-2.5 rounded-xl border border-border bg-inset p-4"
                  >
                    <p className="text-xs text-muted-foreground">
                      Zero persistence: pass any of the {PROVIDER_LIST.length} upstream provider keys
                      in <code className="text-foreground">X-Provider-Key</code> per request (held in
                      Worker RAM only, never written to storage).
                    </p>
                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg border border-border bg-surface-solid p-3 font-mono text-[11px] text-foreground"
                    >{`curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\
  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\
  -d '{"model":"google/gemini-helium","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
                  </motion.div>
                ) : (
                  <motion.div
                    key="byok-vault"
                    initial={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1.5px)' }
                    }
                    animate={{
                      opacity: 1,
                      transform: 'translateY(0px)',
                      filter: 'blur(0px)',
                      transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                    }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.08 } }
                        : {
                            opacity: 0,
                            transform: 'translateY(-4px)',
                            filter: 'blur(1.5px)',
                            transition: { duration: 0.13, ease: EASE_OUT },
                          }
                    }
                    className="space-y-4"
                  >
                    {/* Quick Add Any Key (Auto-Detect Prefix Bar) */}
                    <form
                      onSubmit={handleQuickSaveKey}
                      className="space-y-2.5 rounded-xl bg-inset p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-foreground">
                          {t.keys.quickAddTitle}
                        </span>
                        {quickDetectedProvider ? (
                          <Badge dir="ltr" variant="verified" className="font-mono text-[10px]">
                            {t.keys.quickAddDetected}: {PROVIDER_METADATA[quickDetectedProvider].shortName}
                          </Badge>
                        ) : quickKey.trim().length > 0 ? (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {t.keys.quickAddSelectProvider}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="password"
                          dir="ltr"
                          value={quickKey}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuickKey(val);
                            setQuickFeedback(null);
                            const auto = detectProviderFromKeyPrefix(val);
                            if (auto && auto !== quickEffectiveProvider) {
                              setQuickAttested(false);
                            }
                          }}
                          placeholder={t.keys.quickAddPlaceholder}
                          aria-label={t.keys.quickAddTitle}
                          className="h-9 min-w-52 flex-1 rounded-lg border border-border bg-surface-solid px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        />

                        <select
                          aria-label={t.keys.quickAddSelectProvider}
                          value={quickEffectiveProvider}
                          onChange={(e) => {
                            setQuickManualProvider(e.target.value as UpstreamProviderId | '');
                            setQuickAttested(false);
                            setQuickFeedback(null);
                          }}
                          className="h-9 w-44 shrink-0 rounded-lg border border-border bg-surface-solid px-2.5 text-xs text-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
                        >
                          <option value="">{t.keys.quickAddSelectProvider}…</option>
                          {PROVIDER_LIST.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => void handleQuickTestKey()}
                          disabled={
                            !quickKey.trim() ||
                            !quickEffectiveProvider ||
                            quickTesting ||
                            quickSaving
                          }
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                        >
                          {quickTesting ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <FlaskConical className="size-3" />
                          )}
                          <span>Test</span>
                        </button>

                        <button
                          type="submit"
                          disabled={
                            !quickKey.trim() ||
                            !quickEffectiveProvider ||
                            quickSaving ||
                            quickTesting ||
                            Boolean(quickCompliance && !quickAttested)
                          }
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                        >
                          {quickSaving ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Lock className="size-3" />
                          )}
                          <span>{t.keys.quickAddSave}</span>
                        </button>
                      </div>

                      {quickCompliance && quickKey.trim().length > 0 && (
                        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-degraded-border bg-degraded-bg px-2.5 py-2 text-[11px] text-foreground">
                          <input
                            type="checkbox"
                            checked={quickAttested}
                            onChange={(e) => setQuickAttested(e.target.checked)}
                            className="mt-0.5 size-3.5 shrink-0 accent-current"
                          />
                          <span className="leading-snug">
                            <strong className="text-degraded">{quickCompliance.title}:</strong>{' '}
                            {quickCompliance.checkbox}
                          </span>
                        </label>
                      )}

                      {quickFeedback && (
                        <div
                          className={cn(
                            'rounded-lg border px-2.5 py-1.5 text-[11px]',
                            quickFeedback.status === 'valid'
                              ? 'border-verified-border bg-verified-bg text-verified'
                              : quickFeedback.status === 'warning'
                                ? 'border-degraded-border bg-degraded-bg text-degraded'
                                : quickFeedback.status === 'error'
                                  ? 'border-failed-border bg-failed-bg text-failed'
                                  : 'border-border bg-surface text-muted-foreground',
                          )}
                        >
                          {quickFeedback.message}
                        </div>
                      )}
                    </form>

                    {/* 9 Global Zero-Card Free BYOK Providers */}
                    <div className="grid gap-3 md:grid-cols-2">
                      {FREE_BYOK_PROVIDERS.map((providerMeta) => {
                        const storedList = credsByProvider.get(providerMeta.id) ?? [];
                        return (
                          <ProviderVaultCard
                            key={providerMeta.id}
                            providerMeta={providerMeta}
                            displayNameOverride={
                              providerMeta.id === 'cloudflare-workers-ai'
                                ? 'Cloudflare Workers AI (Your Account)'
                                : undefined
                            }
                            modelCount={modelCountsByProvider.get(providerMeta.id) ?? 0}
                            storedList={storedList}
                            highlighted={focusedProviderParam === providerMeta.id}
                            inputValue={providerInputs[providerMeta.id] ?? ''}
                            keyLabelValue={providerLabels[providerMeta.id] ?? ''}
                            suggestedLabel={suggestNextKeyLabel(storedList)}
                            attested={Boolean(providerAttested[providerMeta.id])}
                            saving={Boolean(providerSaving[providerMeta.id])}
                            feedback={providerFeedback[providerMeta.id]}
                            reduceMotion={reduceMotion}
                            onInputChange={(val) =>
                              setProviderInputs((prev) => ({
                                ...prev,
                                [providerMeta.id]: val,
                              }))
                            }
                            onKeyLabelChange={(val) =>
                              setProviderLabels((prev) => ({
                                ...prev,
                                [providerMeta.id]: val,
                              }))
                            }
                            onAttestChange={(checked) =>
                              setProviderAttested((prev) => ({
                                ...prev,
                                [providerMeta.id]: checked,
                              }))
                            }
                            onTest={() => void handleTestProviderKey(providerMeta.id)}
                            onSave={() => void handleSaveProviderKey(providerMeta.id)}
                            onRemove={(label) =>
                              void handleRemoveCredential(providerMeta.id, label)
                            }
                          />
                        );
                      })}
                    </div>

                    {/* Section 3 (Collapsible/Subtle): Regional Opt-In Provider (ModelScope) */}
                    <div className="border-t border-border pt-4">
                      <button
                        type="button"
                        aria-expanded={regionalOpen}
                        onClick={() => setRegionalOpen((prev) => !prev)}
                        className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg px-1 py-1 text-start text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-secondary-foreground">
                            {t.keys.regionalOptInTitle} ({REGIONAL_OPTIN_PROVIDERS.length})
                          </span>
                          <Badge dir="ltr" variant="outline" className="font-mono text-[9.5px]">
                            ModelScope · CN KYC · 2,000 req/d · DeepSeek 1214
                          </Badge>
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                          style={{
                            transform: regionalOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                            transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                          }}
                        />
                      </button>

                      <AnimatePresence initial={false}>
                        {regionalOpen && (
                          <motion.div
                            key="regional-providers-drawer"
                            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                            animate={
                              reduceMotion
                                ? { opacity: 1, transition: { duration: 0.1 } }
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transition: { duration: 0.24, ease: EASE_OUT },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.08 } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: { duration: 0.18, ease: EASE_OUT },
                                  }
                            }
                            className="overflow-hidden"
                          >
                            <div className="grid gap-3 pt-2.5 md:grid-cols-2">
                              {REGIONAL_OPTIN_PROVIDERS.map((providerMeta) => {
                                const storedList = credsByProvider.get(providerMeta.id) ?? [];
                                return (
                                  <ProviderVaultCard
                                    key={providerMeta.id}
                                    providerMeta={providerMeta}
                                    modelCount={modelCountsByProvider.get(providerMeta.id) ?? 0}
                                    storedList={storedList}
                                    highlighted={focusedProviderParam === providerMeta.id}
                                    inputValue={providerInputs[providerMeta.id] ?? ''}
                                    keyLabelValue={providerLabels[providerMeta.id] ?? ''}
                                    suggestedLabel={suggestNextKeyLabel(storedList)}
                                    attested={Boolean(providerAttested[providerMeta.id])}
                                    saving={Boolean(providerSaving[providerMeta.id])}
                                    feedback={providerFeedback[providerMeta.id]}
                                    reduceMotion={reduceMotion}
                                    onInputChange={(val) =>
                                      setProviderInputs((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: val,
                                      }))
                                    }
                                    onKeyLabelChange={(val) =>
                                      setProviderLabels((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: val,
                                      }))
                                    }
                                    onAttestChange={(checked) =>
                                      setProviderAttested((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: checked,
                                      }))
                                    }
                                    onTest={() => void handleTestProviderKey(providerMeta.id)}
                                    onSave={() => void handleSaveProviderKey(providerMeta.id)}
                                    onRemove={(label) =>
                                      void handleRemoveCredential(providerMeta.id, label)
                                    }
                                  />
                                );
                              })}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
              <Lock className="size-3 shrink-0" />
              <span>
                All inference executes strictly on your encrypted OAuth or personal free BYOK keys.
              </span>
            </div>
          </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ProviderVaultCardProps {
  readonly providerMeta: ProviderMetadata;
  readonly displayNameOverride?: string;
  readonly modelCount: number;
  readonly storedList: readonly StoredCredentialItem[];
  readonly highlighted: boolean;
  readonly inputValue: string;
  readonly keyLabelValue: string;
  readonly suggestedLabel: string;
  readonly attested: boolean;
  readonly saving: boolean;
  readonly feedback: ProviderTestFeedback | undefined;
  readonly reduceMotion: boolean | null;
  readonly onInputChange: (val: string) => void;
  readonly onKeyLabelChange: (val: string) => void;
  readonly onAttestChange: (checked: boolean) => void;
  readonly onTest: () => void;
  readonly onSave: () => void;
  readonly onRemove: (keyLabel: string) => void;
}

function ProviderVaultCard({
  providerMeta,
  displayNameOverride,
  modelCount,
  storedList,
  highlighted,
  inputValue,
  keyLabelValue,
  suggestedLabel,
  attested,
  saving,
  feedback,
  reduceMotion,
  onInputChange,
  onKeyLabelChange,
  onAttestChange,
  onTest,
  onSave,
  onRemove,
}: ProviderVaultCardProps) {
  const compliance = COMPLIANCE_COPY[providerMeta.id];
  const needsCompliance = Boolean(compliance);
  const testing = feedback?.status === 'testing';
  const hasInput = inputValue.trim().length > 0;

  return (
    <div
      className={cn(
        'flex flex-col justify-between gap-3 rounded-xl bg-inset/80 p-4 transition-colors',
        highlighted && 'ring-1 ring-verified-border',
      )}
    >
      <div className="space-y-2">
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-xs font-semibold text-foreground">
                {displayNameOverride ?? providerMeta.name}
              </h3>
              <Badge dir="ltr" variant="neutral" className="font-mono text-[10px]">
                {modelCount} {modelCount === 1 ? 'model' : 'models'}
              </Badge>
              <Badge
                dir="ltr"
                variant={providerMeta.privacyPolicy === 'zdr' ? 'verified' : 'outline'}
                className="text-[10px]"
              >
                {providerMeta.privacyPolicy === 'zdr' ? 'ZDR' : 'Trains'}
              </Badge>
              <Badge dir="ltr" variant="outline" className="font-mono text-[9.5px]">
                {providerMeta.resetSchedule}
              </Badge>
            </div>
            <p dir="ltr" className="mt-1 text-[11px] leading-snug text-muted-foreground">
              {providerMeta.freeLimits}
            </p>
          </div>

          <a
            href={providerMeta.signupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-[10.5px] font-medium text-foreground hover:border-border-strong instrument-press"
          >
            Get Free Key ↗
          </a>
        </div>

        {/* Connected Vault Multi-Key Pills */}
        {storedList.length > 0 && (
          <div className="space-y-1.5">
            {storedList.map((stored) => (
              <div
                key={stored.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-verified-border bg-verified-bg px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="rounded bg-surface-solid/80 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-foreground">
                    {stored.keyLabel}
                  </span>
                  <code dir="ltr" className="truncate font-mono text-[10.5px] text-foreground">
                    {stored.keyHint}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(stored.keyLabel)}
                  className="shrink-0 cursor-pointer text-[10.5px] text-muted-foreground hover:text-failed"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Key Label (Multi-Key Rotation) + Secret Input */}
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={keyLabelValue}
            onChange={(e) => onKeyLabelChange(e.target.value)}
            placeholder={suggestedLabel}
            aria-label={`${providerMeta.name} key slot label`}
            title="Key slot label for multi-key 429 rotation (e.g. primary, backup-2)"
            className="h-9 w-24 shrink-0 rounded-lg border border-border bg-surface-solid px-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
          />
          <input
            type="password"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={
              storedList.length > 0
                ? `Add ${suggestedLabel} (${providerMeta.keyPrefixHint})`
                : providerMeta.keyPrefixHint
            }
            aria-label={`${providerMeta.name} API key`}
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface-solid px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
          />
        </div>

        {/* Mandatory Compliance Checkbox when Required */}
        {compliance && (
          <div className="space-y-1.5 rounded-lg border border-degraded-border bg-degraded-bg p-2.5 text-[11px] text-degraded">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              <span className="leading-snug">
                <strong>{compliance.title}:</strong> {compliance.body}
              </span>
            </div>
            <label className="flex cursor-pointer items-start gap-2 text-foreground">
              <input
                type="checkbox"
                checked={attested}
                onChange={(e) => onAttestChange(e.target.checked)}
                className="mt-0.5 size-3.5 shrink-0 accent-current"
              />
              <span className="leading-snug">{compliance.checkbox}</span>
            </label>
          </div>
        )}

        {/* Live Auth-Enforcing Validation Feedback */}
        <AnimatePresence initial={false}>
          {feedback && (
            <motion.div
              key={`${providerMeta.id}-${feedback.status}-${feedback.message}`}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.1 } }
                  : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.08 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
              }
              className="overflow-hidden"
            >
              <div
                className={cn(
                  'rounded-lg border px-2.5 py-1.5 text-[11px]',
                  feedback.status === 'valid'
                    ? 'border-verified-border bg-verified-bg text-verified'
                    : feedback.status === 'warning'
                      ? 'border-degraded-border bg-degraded-bg text-degraded'
                      : feedback.status === 'error'
                        ? 'border-failed-border bg-failed-bg text-failed'
                        : 'border-border bg-surface text-muted-foreground',
                )}
              >
                {feedback.message}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Actions: Test Key + Save Encrypted */}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={onTest}
          disabled={!hasInput || testing || saving}
          className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
        >
          {testing ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <FlaskConical className="size-3" />
          )}
          Test Key
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!hasInput || saving || testing || (needsCompliance && !attested)}
          className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
        >
          {saving ? <Loader2 className="size-3 animate-spin" /> : <Lock className="size-3" />}
          Save {keyLabelValue.trim() || suggestedLabel}
        </button>
      </div>
    </div>
  );
}
