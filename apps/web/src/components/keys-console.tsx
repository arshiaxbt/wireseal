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
  MEDIA_ONLY_PROVIDER_IDS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import type { CredentialBalancesPayload } from '@/app/api/credentials/balances/route';
import { useWireseal } from './app-providers';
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
const MEDIA_BYOK_PROVIDERS: readonly ProviderMetadata[] = MEDIA_ONLY_PROVIDER_IDS.map(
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
  elevenlabs: {
    title: 'ElevenLabs Free Tier Attestation',
    body: 'ElevenLabs Free tier (10,000 credits/mo on eleven_v3, zero card) is licensed for non-commercial development and prototyping.',
    checkbox: 'I attest this ElevenLabs free key is used for non-commercial development.',
  },
  cartesia: {
    title: 'Cartesia Sonic Free Tier Attestation',
    body: 'Cartesia Sonic 3.6 Free tier (20,000 credits/mo, zero card) is licensed for non-commercial voice-agent prototyping.',
    checkbox: 'I attest this Cartesia free key is used for non-commercial development.',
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
  const {
    directory,
    apiBaseUrl,
    openProofForModel,
    openCalculator,
    lastMintedKey,
    setLastMintedKey,
  } = useWireseal();
  const { t } = useI18n();
  const { data: session, isPending: sessionPending } = useSession();
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const [consoleTab, setConsoleTab] = React.useState<'providers' | 'combos'>(
    comboParam ? 'combos' : 'providers',
  );
  const [demoSignedIn, setDemoSignedIn] = React.useState(initialDemoSignedIn);
  const [email, setEmail] = React.useState('');
  const [emailFormEngaged, setEmailFormEngaged] = React.useState(false);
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
  const [mediaProvidersOpen, setMediaProvidersOpen] = React.useState(false);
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
  const apiBase = apiBaseUrl;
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
      const llmCount = directory.models.filter((entry) =>
        entry.model.routes.some((r) => r.provider === p.id),
      ).length;
      const mediaCount = MEDIA_MODELS.filter((m) =>
        m.routes.some((r) => r.provider === p.id),
      ).length;
      counts.set(p.id, llmCount + mediaCount);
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
      const revokedTarget = keys.find((k) => k.id === id);
      const res = await fetch('/api/keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setKeys((prev) => prev.filter((k) => k.id !== id));
        if (revokedTarget?.start) {
          if (revealedKey?.startsWith(revokedTarget.start)) {
            setRevealedKey(null);
          }
          if (lastMintedKey?.startsWith(revokedTarget.start)) {
            setLastMintedKey(null);
          }
        }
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

  const hasSavedMediaProvider = MEDIA_ONLY_PROVIDER_IDS.some(
    (id) => (credsByProvider.get(id)?.length ?? 0) > 0,
  );
  React.useEffect(() => {
    if (
      (focusedProviderParam &&
        (MEDIA_ONLY_PROVIDER_IDS as readonly string[]).includes(focusedProviderParam)) ||
      hasSavedMediaProvider
    ) {
      setMediaProvidersOpen(true);
    }
  }, [focusedProviderParam, hasSavedMediaProvider]);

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
    <div className="mx-auto w-full max-w-[1360px] space-y-8 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
            {t.keys.title}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatMessage(t.keys.subtitleTemplate, {
              models: directory.models.length + MEDIA_MODELS.length,
              providers: PROVIDER_LIST.length,
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <button
            type="button"
            onClick={openCalculator}
            className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground instrument-press"
          >
            <Calculator className="size-3.5 text-verified" />
            <span>{t.keys.quotaCalculatorBtn}</span>
          </button>

          {isAuthenticated && (
            <>
              <span className="font-mono text-[11px] text-secondary-foreground">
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
                  setKeys([]);
                  setCredentials([]);
                  setTelemetry(null);
                  setBalances({});
                  setPingState({ connected: false });
                  setRevealedKey(null);
                  setLastMintedKey(null);
                  setAutoMintedBanner(false);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground instrument-press"
              >
                <LogOut className="size-3.5" />
                {t.keys.signOut}
              </button>
            </>
          )}
        </div>
      </header>

      {/* OAuth Callback Notices */}
      {connectedParam && (
        <div className="flex items-center gap-2 border-s-2 border-verified ps-3 text-xs text-verified">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>
            <strong>{formatProviderName(connectedParam)}</strong> connected.
          </span>
        </div>
      )}

      {cancelledParam && (
        <div className="flex items-center gap-2 border-s-2 border-degraded ps-3 text-xs text-degraded">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{formatProviderName(cancelledParam)} sign-in was cancelled.</span>
        </div>
      )}

      {oauthErrorParam && (
        <div className="flex items-center gap-2 border-s-2 border-failed ps-3 text-xs text-failed">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {OAUTH_ERROR_LABELS[oauthErrorParam] ??
              `Sign-in could not complete (${oauthErrorParam}).`}
          </span>
        </div>
      )}

      {/* Sign-In Gate — Direct on Pure Canvas (Zero Gray Box) */}
      {!sessionPending && !isAuthenticated && (
        <section className="grid gap-10 pt-2 lg:grid-cols-12">
          {/* Primary 1-Click Free Start */}
          <div className="space-y-5 lg:col-span-7">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold tracking-[-0.015em] text-foreground">
                  {t.keys.instantFreeKey}
                </h2>
                <span dir="ltr" className="font-mono text-[11px] font-medium text-verified">
                  $0 · No card
                </span>
              </div>
              <p dir="ltr" className="text-xs text-muted-foreground">
                One click creates your account and free{' '}
                <code className="font-mono text-foreground">wsl_live_</code> key.
              </p>
            </div>

            <div className="space-y-3">
              <a
                href={`/api/oauth/pollinations/start${modelQuerySuffix}`}
                className="cta-glint flex w-full items-center justify-between gap-4 rounded-xl bg-primary px-5 py-4 text-start text-primary-foreground hover:opacity-90 instrument-press"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Zap className="size-4 shrink-0" />
                    <span>{t.keys.continueWithPollinations}</span>
                  </div>
                  <p dir="ltr" className="mt-1 truncate text-xs opacity-75">
                    GPT-6.2 · Grok 4.7 · DeepSeek · Kimi
                  </p>
                </div>
                <ArrowRight className="size-4 shrink-0" />
              </a>

              <a
                href={`/api/oauth/openrouter/start${modelQuerySuffix}`}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-border-strong bg-transparent px-5 py-4 text-start text-foreground hover:bg-surface-hover instrument-press"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Zap className="size-4 shrink-0 text-verified" />
                    <span>{t.keys.continueWithOpenRouter}</span>
                  </div>
                  <p dir="ltr" className="mt-1 truncate text-xs text-muted-foreground">
                    GLM-5.3 · Nemotron 550B · Gemma 4
                  </p>
                </div>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
              </a>
            </div>
          </div>

          {/* Secondary Email / GitHub Column */}
          <div className="space-y-4 lg:col-span-5 lg:border-s lg:border-border lg:ps-10">
            <h3 className="text-xs font-medium text-muted-foreground">{t.keys.orSignInEmailGithub}</h3>

            {magicLinkSent ? (
              <div className="border-s-2 border-verified ps-3 text-xs text-verified">
                Sign-in link sent to <span className="font-mono">{email}</span>. Expires in 10
                minutes.
              </div>
            ) : (
              <form onSubmit={handleMagicLinkSubmit} className="space-y-4">
                <input
                  type="email"
                  required
                  aria-label="Developer email"
                  value={email}
                  onFocus={() => setEmailFormEngaged(true)}
                  onChange={(e) => {
                    setEmailFormEngaged(true);
                    setEmail(e.target.value);
                  }}
                  placeholder="you@domain.com"
                  className="h-10 w-full border-b border-border bg-transparent px-1 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                />
                {(emailFormEngaged || email.trim().length > 0) && (
                  <TurnstileWidget
                    onToken={setMagicTurnstileToken}
                    resetNonce={magicTurnstileNonce}
                  />
                )}
                <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                  >
                    <Mail className="size-3.5 shrink-0" />
                    {t.keys.emailMagicLink} {isMagicLinkEmailConfigured ? '' : '(Preview)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGithubSignIn()}
                    disabled={authBusy}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                  >
                    <Github className="size-3.5 shrink-0" />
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
                  <div className="border-s-2 border-degraded ps-3 text-xs text-degraded">
                    {authError}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {localDemoAllowed && (
              <div className="border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setDemoSignedIn(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                >
                  <KeyRound className="size-3.5" />
                  Enter Local Preview Session
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Authenticated Console */}
      {isAuthenticated && (
        <div className="space-y-8">
          {/* Compact Borderless Status Strip */}
          <PoolResetHud
            connectedProviderCount={activeConnectedProviderCount}
            totalProviders={UPSTREAM_PROVIDER_IDS.length}
            credentials={credentials}
            telemetry={telemetry}
            telemetryAvailable={Boolean(telemetry?.available)}
            authHeaders={authHeaders}
          />

          {/* Flush Underline Console Switcher (Matches Home) */}
          <div className="border-b border-border">
            <LayoutGroup id="keys-console-tabs">
              <div
                role="tablist"
                aria-label="Console sections"
                className="flex items-center gap-6 text-xs"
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
                        'relative cursor-pointer pb-3 text-xs font-medium transition-colors duration-150',
                        active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>{tab.label}</span>
                      {active && (
                        <motion.span
                          layoutId="keys-console-tab-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          </div>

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
                  className="space-y-3 border-y border-verified-border bg-verified-bg/60 py-4 px-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-verified">
                      <CheckCircle2 className="size-4 shrink-0" />
                      <span>Your free API key is ready — copy it now</span>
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

                  <div className="flex flex-wrap items-center justify-between gap-3">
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
                      className="shrink-0 rounded-full border-transparent bg-primary text-primary-foreground hover:opacity-90"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      Base URL: <code className="font-mono text-foreground">{apiBase}/v1</code>
                    </span>
                    <Link
                      href={connectGuideHref}
                      className="inline-flex items-center gap-1 font-medium text-foreground hover:underline underline-offset-4"
                    >
                      Open setup guide
                      <ArrowRight className="size-3" />
                    </Link>
                  </div>
                </motion.section>
              </motion.div>
            )}
          </AnimatePresence>

          {consoleTab === 'combos' ? (
            <ComboBuilder authHeaders={authHeaders} />
          ) : (
            <div className="space-y-9">
              {/* 1. Create Key & Live Test — Direct on Canvas with Hairline Split */}
              <div className="grid gap-8 border-b border-border pb-8 lg:grid-cols-12">
                <form
                  onSubmit={handleMintKey}
                  className="flex flex-col justify-between gap-4 lg:col-span-7"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-foreground">{t.keys.createKey}</h2>
                    <Link
                      href="/connect"
                      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                    >
                      {t.keys.setupGuide}
                      <ArrowRight className="size-3" />
                    </Link>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={newKeyName}
                        onChange={(e) => setNewKeyName(e.target.value)}
                        placeholder="Key label (e.g. Cursor, My App)"
                        className="h-9 min-w-44 flex-1 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={minting}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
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
                      <div className="border-s-2 border-failed ps-3 text-xs text-failed">
                        {mintError}
                      </div>
                    )}

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
                      <input
                        type="checkbox"
                        checked={newKeyZdrOnly}
                        onChange={(e) => setNewKeyZdrOnly(e.target.checked)}
                        className="size-3.5 accent-emerald-500"
                      />
                      <Shield className="size-3.5 shrink-0 text-verified" />
                      <span>{t.keys.enforceZdrKey}</span>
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
                        <div className="space-y-2 border-s-2 border-verified bg-verified-bg/50 py-2.5 ps-3 pe-2">
                          <div className="flex items-center justify-between text-[11px] font-medium text-verified">
                            <span>Copy once · pre-filled in Connect</span>
                            <button
                              type="button"
                              onClick={() => setRevealedKey(null)}
                              className="cursor-pointer underline opacity-80 hover:opacity-100"
                            >
                              Hide
                            </button>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <code
                              dir="ltr"
                              className="truncate font-mono text-xs text-foreground select-all"
                            >
                              {revealedKey}
                            </code>
                            <CopyButton value={revealedKey} label="Copy" copiedLabel="Copied" />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="font-mono text-[11px] text-muted-foreground">
                    Base URL: <span dir="ltr" className="text-secondary-foreground">{apiBase}/v1</span>
                  </div>
                </form>

                {/* Live Gateway Test Column */}
                <div className="flex flex-col justify-between gap-4 lg:col-span-5 lg:border-s lg:border-border lg:ps-8">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-foreground">{t.keys.liveGatewayTest}</h2>
                    <Radio
                      className={cn(
                        'size-3.5',
                        pingState.connected ? 'text-verified' : 'text-muted-foreground',
                      )}
                    />
                  </div>

                  {pingState.error ? (
                    <div className="border-s-2 border-failed ps-3 text-xs text-failed">
                      {pingState.error}
                    </div>
                  ) : pingState.connected ? (
                    <div className="space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2 font-medium text-verified">
                        <span className="size-1.5 rounded-full bg-verified" />
                        <span>Verified</span>
                        {pingState.latencyMs !== undefined && (
                          <span className="font-mono text-[11px] tabular-nums">
                            {pingState.latencyMs}ms
                          </span>
                        )}
                      </div>
                      {(pingState.modelServed || pingState.upstreamProvider) && (
                        <div className="truncate font-mono text-[11px] text-secondary-foreground">
                          {pingState.modelServed ?? 'wireseal/auto'} ·{' '}
                          {pingState.upstreamProvider
                            ? formatProviderShort(pingState.upstreamProvider)
                            : 'gateway'}
                        </div>
                      )}
                      {pingState.receiptId && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <Link
                            href={
                              pingState.verifyUrl ??
                              `/verify?receipt=${encodeURIComponent(pingState.receiptId)}`
                            }
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-verified hover:underline underline-offset-4"
                          >
                            <ShieldCheck className="size-3" />
                            Verify receipt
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
                              className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                            >
                              Details
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {activeConnectedProviderCount > 0
                        ? `Ready · ${activeConnectedProviderCount} ${activeConnectedProviderCount === 1 ? 'provider' : 'providers'} connected.`
                        : 'Connect at least 1 free provider below first.'}
                    </p>
                  )}

                  <div>
                    <button
                      type="button"
                      onClick={() => void handleTestPing()}
                      disabled={pinging}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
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
              </div>

              {/* 2. Active Wireseal Keys Table — Flush Hairline on Canvas */}
              <section className="space-y-3 border-b border-border pb-8">
                <h2 className="text-sm font-semibold text-foreground">
                  {t.keys.activeKeys}{' '}
                  <span className="font-mono font-normal text-muted-foreground">({keys.length})</span>
                </h2>

                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Active API keys"
                  className="overflow-x-auto"
                >
                  <table className="w-full min-w-[540px] border-collapse text-start text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="py-2.5 pe-4 text-start font-medium">{t.keys.colLabelPolicy}</th>
                        <th className="px-3 py-2.5 text-start font-medium">{t.keys.colPrefix}</th>
                        <th className="px-3 py-2.5 text-end font-medium">{t.keys.colRequests}</th>
                        <th className="px-3 py-2.5 text-end font-medium">{t.keys.colLastUsed}</th>
                        <th className="py-2.5 ps-4 text-end font-medium">{t.keys.colAction}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/80">
                      {loadingKeys && keys.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-muted-foreground">
                            {t.common.loading}
                          </td>
                        </tr>
                      ) : keys.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-muted-foreground">
                            {t.keys.noActiveKeys}
                          </td>
                        </tr>
                      ) : (
                        keys.map((key) => (
                          <tr key={key.id} className="transition-colors hover:bg-surface-hover">
                            <td className="py-3 pe-4">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground">{key.name}</span>
                                {key.zdrOnly && (
                                  <span className="font-mono text-[10px] text-verified">
                                    {t.common.zdrOnly}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                              <span dir="ltr">{key.start}••••••••</span>
                            </td>
                            <td className="px-3 py-3 text-end font-mono tabular-nums text-foreground">
                              <span dir="ltr">{key.requestCount}</span>
                            </td>
                            <td className="px-3 py-3 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                              <span suppressHydrationWarning>
                                {key.lastRequest ? formatRelativeTime(key.lastRequest) : t.keys.never}
                              </span>
                            </td>
                            <td className="py-3 ps-4 text-end">
                              <button
                                type="button"
                                disabled={revokingId === key.id}
                                onClick={() => void handleRevokeKey(key.id)}
                                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-failed disabled:opacity-50 instrument-press"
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

              {/* 3. 1-Click OAuth Providers — Borderless 2-Column Split */}
              <section className="space-y-4 border-b border-border pb-8">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    {t.keys.oauthProvidersTitle}{' '}
                    <span className="font-mono font-normal text-muted-foreground">
                      ({OAUTH_PROVIDER_IDS.length})
                    </span>
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Connect in one click — optionally add backup keys for automatic limit rotation.
                  </p>
                </div>

                <div className="grid gap-8 md:grid-cols-2">
                  {OAUTH_PROVIDER_IDS.map((providerId, idx) => {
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
                          'flex flex-col justify-between gap-4',
                          idx === 1 && 'md:border-s md:border-border md:ps-8',
                          focusedProviderParam === providerId && 'border-s-2 border-verified ps-4',
                        )}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-foreground">
                                  {meta.name}
                                </span>
                                <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                  {modelCountsByProvider.get(providerId) ?? 0} models
                                </span>
                                <span className="font-mono text-[10.5px] text-verified">ZDR</span>
                                {isConnected && liveBalance && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-verified">
                                    <span>· {liveBalance.label}</span>
                                    <button
                                      type="button"
                                      onClick={() => void loadBalances()}
                                      disabled={balancesLoading}
                                      aria-label={t.keys.refreshBalances}
                                      className="inline-flex size-4 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-45"
                                    >
                                      <RefreshCw
                                        className={cn('size-2.5', balancesLoading && 'animate-spin')}
                                      />
                                    </button>
                                  </span>
                                )}
                                {isConnected && !liveBalance && balancesLoading && (
                                  <Loader2 className="size-3 animate-spin text-muted-foreground" />
                                )}
                              </div>
                              <p dir="ltr" className="mt-1 text-xs text-muted-foreground">
                                {meta.freeLimits}
                              </p>
                              {providerId === 'openrouter' && (
                                <p className="mt-1 text-[11px] text-secondary-foreground">
                                  {t.keys.openrouterTip}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Stored Labeled Keys */}
                          {storedList.length > 0 && (
                            <div className="divide-y divide-border/70 border-y border-border/70">
                              {storedList.map((cred) => {
                                const expiry = formatExpiryCountdown(cred.expiresAt, nowMs);
                                return (
                                  <div
                                    key={cred.id}
                                    className="flex items-center justify-between gap-2 py-2 text-xs"
                                  >
                                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                                      <span className="font-mono text-[11px] font-medium text-verified">
                                        {cred.keyLabel}
                                      </span>
                                      <code dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                                        {cred.keyHint}
                                      </code>
                                      {expiry && (
                                        <span
                                          className={cn(
                                            'font-mono text-[10.5px]',
                                            expiry.expired
                                              ? 'text-failed'
                                              : expiry.urgent
                                                ? 'text-degraded'
                                                : 'text-muted-foreground',
                                          )}
                                        >
                                          · {expiry.label}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleRemoveCredential(providerId, cred.keyLabel)}
                                      className="shrink-0 cursor-pointer text-[11px] text-muted-foreground hover:text-failed"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Optional Backup Key Form */}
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
                                <div className="space-y-2.5 border-t border-dashed border-border pt-3">
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="text"
                                      value={labelVal}
                                      onChange={(e) =>
                                        setProviderLabels((prev) => ({
                                          ...prev,
                                          [providerId]: e.target.value,
                                        }))
                                      }
                                      placeholder={suggestedLabel}
                                      aria-label={`${meta.name} key label`}
                                      className="h-8 w-24 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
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
                                      className="h-8 min-w-0 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                                    />
                                  </div>

                                  {feedback && (
                                    <div
                                      className={cn(
                                        'text-[11px]',
                                        feedback.status === 'valid'
                                          ? 'text-verified'
                                          : feedback.status === 'warning'
                                            ? 'text-degraded'
                                            : feedback.status === 'error'
                                              ? 'text-failed'
                                              : 'text-muted-foreground',
                                      )}
                                    >
                                      {feedback.message}
                                    </div>
                                  )}

                                  <div className="flex items-center gap-3 text-xs">
                                    <button
                                      type="button"
                                      onClick={() => void handleTestProviderKey(providerId)}
                                      disabled={!inputVal.trim() || testing || saving}
                                      className="cursor-pointer font-medium text-muted-foreground hover:text-foreground disabled:opacity-45"
                                    >
                                      {testing ? 'Testing...' : 'Test'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveProviderKey(providerId)}
                                      disabled={!inputVal.trim() || testing || saving}
                                      className="cursor-pointer font-semibold text-verified hover:underline underline-offset-4 disabled:opacity-45"
                                    >
                                      {saving ? 'Saving...' : 'Save key'}
                                    </button>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        <div className="flex items-center gap-4">
                          <a
                            href={oauthStartHref}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                          >
                            {isConnected ? `Reconnect ${meta.shortName}` : `Connect ${meta.shortName}`}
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
                            className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                          >
                            {backupOpen ? 'Cancel' : '+ Backup key'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 4. Zero-Card Free BYOK Providers — Direct on Canvas */}
              <section className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      {t.keys.byokProvidersTitle}{' '}
                      <span className="font-mono font-normal text-muted-foreground">
                        ({FREE_BYOK_PROVIDERS.length})
                      </span>
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Optional free keys for higher daily limits (up to {MAX_CREDENTIALS_PER_USER} saved slots).
                    </p>
                  </div>

                  <LayoutGroup id="keys-byok-mode">
                    <div className="flex items-center gap-5 text-xs">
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
                              'relative cursor-pointer pb-2 font-medium transition-colors duration-150',
                              active
                                ? 'text-foreground'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            <span>{mode.label}</span>
                            {active && (
                              <motion.span
                                layoutId="keys-byok-mode-pill"
                                aria-hidden="true"
                                transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                                className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                              />
                            )}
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
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }}
                        animate={{
                          opacity: 1,
                          transform: 'translateY(0px)',
                          transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                        }}
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                opacity: 0,
                                transform: 'translateY(-4px)',
                                transition: { duration: 0.13, ease: EASE_OUT },
                              }
                        }
                        className="space-y-3"
                      >
                        <p className="text-xs text-muted-foreground">
                          Pass any provider key in <code className="font-mono text-foreground">X-Provider-Key</code> per request without saving it.
                        </p>
                        <pre
                          dir="ltr"
                          className="overflow-x-auto rounded-lg border border-border bg-inset p-4 font-mono text-xs text-foreground"
                        >{`curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\
  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\
  -d '{"model":"google/gemini-helium","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="byok-vault"
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }}
                        animate={{
                          opacity: 1,
                          transform: 'translateY(0px)',
                          transition: { duration: reduceMotion ? 0.1 : 0.19, ease: EASE_OUT },
                        }}
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                opacity: 0,
                                transform: 'translateY(-4px)',
                                transition: { duration: 0.13, ease: EASE_OUT },
                              }
                        }
                        className="space-y-6"
                      >
                        {/* Quick Add Any Key — Flush Bar */}
                        <form onSubmit={handleQuickSaveKey} className="space-y-3 border-b border-border pb-6">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">
                              {t.keys.quickAddTitle}
                            </span>
                            {quickDetectedProvider && (
                              <span dir="ltr" className="font-mono text-[11px] text-verified">
                                {t.keys.quickAddDetected}:{' '}
                                {PROVIDER_METADATA[quickDetectedProvider].shortName}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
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
                              className="h-9 min-w-52 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                            />

                            <select
                              aria-label={t.keys.quickAddSelectProvider}
                              value={quickEffectiveProvider}
                              onChange={(e) => {
                                setQuickManualProvider(e.target.value as UpstreamProviderId | '');
                                setQuickAttested(false);
                                setQuickFeedback(null);
                              }}
                              className="h-9 w-44 shrink-0 border-b border-border bg-background px-1 text-xs text-foreground focus:border-foreground focus:outline-none"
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
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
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
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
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
                            <label className="flex cursor-pointer items-start gap-2 border-s-2 border-degraded ps-3 text-xs text-foreground">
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
                                'border-s-2 ps-3 text-xs',
                                quickFeedback.status === 'valid'
                                  ? 'border-verified text-verified'
                                  : quickFeedback.status === 'warning'
                                    ? 'border-degraded text-degraded'
                                    : quickFeedback.status === 'error'
                                      ? 'border-failed text-failed'
                                      : 'border-border text-muted-foreground',
                              )}
                            >
                              {quickFeedback.message}
                            </div>
                          )}
                        </form>

                        {/* 9 Global Zero-Card Free BYOK Providers — Borderless 2-Column Hairlines */}
                        <div className="grid gap-x-10 gap-y-0 md:grid-cols-2">
                          {FREE_BYOK_PROVIDERS.map((providerMeta) => {
                            const storedList = credsByProvider.get(providerMeta.id) ?? [];
                            return (
                              <ProviderVaultCard
                                key={providerMeta.id}
                                providerMeta={providerMeta}
                                displayNameOverride={
                                  providerMeta.id === 'cloudflare-workers-ai'
                                    ? 'Cloudflare Workers AI'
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

                        {/* Image, Audio, 3D & RAG Zero-Card Providers (6) */}
                        <div className="pt-2">
                          <button
                            type="button"
                            aria-expanded={mediaProvidersOpen}
                            onClick={() => setMediaProvidersOpen((prev) => !prev)}
                            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 py-2 text-start text-xs text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-secondary-foreground">
                                Image, Audio, 3D &amp; RAG Providers ({MEDIA_BYOK_PROVIDERS.length})
                              </span>
                              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                ElevenLabs · Cartesia · Inworld · AssemblyAI · Jina AI · Tripo3D
                              </span>
                            </span>
                            <ChevronDown
                              aria-hidden="true"
                              className="size-3.5 shrink-0"
                              style={{
                                transform: mediaProvidersOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                                transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                              }}
                            />
                          </button>

                          <AnimatePresence initial={false}>
                            {mediaProvidersOpen && (
                              <motion.div
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={{
                                  height: 'auto',
                                  opacity: 1,
                                  transition: { duration: reduceMotion ? 0.1 : 0.24, ease: EASE_OUT },
                                }}
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.08 } }
                                    : { height: 0, opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }
                                }
                                className="overflow-hidden"
                              >
                                <div className="grid gap-x-10 pt-2 md:grid-cols-2">
                                  {MEDIA_BYOK_PROVIDERS.map((providerMeta) => {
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

                        {/* Regional Opt-In Provider (ModelScope) */}
                        <div className="pt-2">
                          <button
                            type="button"
                            aria-expanded={regionalOpen}
                            onClick={() => setRegionalOpen((prev) => !prev)}
                            className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 py-2 text-start text-xs text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-secondary-foreground">
                                {t.keys.regionalOptInTitle} ({REGIONAL_OPTIN_PROVIDERS.length})
                              </span>
                              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                ModelScope · 2,000 req/d
                              </span>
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
                                <div className="grid gap-x-10 pt-2 md:grid-cols-2">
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
        'flex flex-col justify-between gap-3 border-b border-border/80 py-5 transition-colors',
        highlighted && 'border-s-2 border-verified ps-4',
      )}
    >
      <div className="space-y-2.5">
        {/* Hairline Row Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                {displayNameOverride ?? providerMeta.name}
              </h3>
              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                {modelCount} {modelCount === 1 ? 'model' : 'models'}
              </span>
              {providerMeta.privacyPolicy === 'zdr' && (
                <span dir="ltr" className="font-mono text-[10.5px] text-verified">
                  ZDR
                </span>
              )}
            </div>
            <p dir="ltr" className="mt-0.5 text-xs text-muted-foreground">
              {providerMeta.freeLimits}
            </p>
          </div>

          <a
            href={providerMeta.signupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-xs font-medium text-secondary-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
          >
            Get key ↗
          </a>
        </div>

        {/* Connected Vault Multi-Key Rows */}
        {storedList.length > 0 && (
          <div className="divide-y divide-border/60 border-y border-border/60">
            {storedList.map((stored) => (
              <div
                key={stored.id}
                className="flex items-center justify-between gap-2 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-mono text-[11px] font-medium text-verified">
                    {stored.keyLabel}
                  </span>
                  <code dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                    {stored.keyHint}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(stored.keyLabel)}
                  className="shrink-0 cursor-pointer text-[11px] text-muted-foreground hover:text-failed"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Flush Key Input */}
        <div className="flex items-center gap-2.5">
          <input
            type="text"
            value={keyLabelValue}
            onChange={(e) => onKeyLabelChange(e.target.value)}
            placeholder={suggestedLabel}
            aria-label={`${providerMeta.name} key slot label`}
            className="h-8 w-20 shrink-0 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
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
            className="h-8 min-w-0 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
          />
        </div>

        {/* Mandatory Compliance Checkbox when Required */}
        {compliance && (
          <div className="space-y-1.5 border-s-2 border-degraded ps-3 text-[11px] text-degraded">
            <div className="leading-snug">
              <strong>{compliance.title}:</strong> {compliance.body}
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

        {/* Live Feedback */}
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
                  'border-s-2 ps-2.5 text-[11px]',
                  feedback.status === 'valid'
                    ? 'border-verified text-verified'
                    : feedback.status === 'warning'
                      ? 'border-degraded text-degraded'
                      : feedback.status === 'error'
                        ? 'border-failed text-failed'
                        : 'border-border text-muted-foreground',
                )}
              >
                {feedback.message}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-4 pt-1 text-xs">
        <button
          type="button"
          onClick={onTest}
          disabled={!hasInput || testing || saving}
          className="inline-flex cursor-pointer items-center gap-1 font-medium text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
        >
          {testing ? <Loader2 className="size-3 animate-spin" /> : <FlaskConical className="size-3" />}
          Test
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!hasInput || saving || testing || (needsCompliance && !attested)}
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
        >
          {saving ? <Loader2 className="size-3 animate-spin" /> : <Lock className="size-3" />}
          Save
        </button>
      </div>
    </div>
  );
}
