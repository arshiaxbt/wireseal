'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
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
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  PROVIDER_LIST,
  PROVIDER_METADATA,
  type ProviderMetadata,
  type UpstreamProviderId,
  type WiresealReceipt,
} from '@wireseal/shared';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import {
  cn,
  formatProviderName,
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
}

interface StoredCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly credentialType: 'oauth-openrouter' | 'oauth-pollinations' | 'byok';
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly updatedAt: string;
}

interface ProviderTestFeedback {
  readonly status: 'testing' | 'valid' | 'warning' | 'error';
  readonly message: string;
}

export interface KeysConsoleProps {
  readonly isDatabaseConfigured: boolean;
  readonly isGithubOAuthConfigured: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed?: boolean;
  readonly initialDemoSignedIn?: boolean;
}

const CORE_PROVIDER_IDS: readonly UpstreamProviderId[] = [
  'openrouter',
  'pollinations-byop',
  'google-ai-studio',
  'nvidia-nim',
  'groq',
];

const SPECIALIST_PROVIDER_IDS: readonly UpstreamProviderId[] = [
  'kilo-gateway',
  'sambanova',
];

const CORE_PROVIDERS: readonly ProviderMetadata[] = CORE_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);

const SPECIALIST_PROVIDERS: readonly ProviderMetadata[] = SPECIALIST_PROVIDER_IDS.map(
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

export function KeysConsole({
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
  localDemoAllowed = false,
  initialDemoSignedIn = false,
}: KeysConsoleProps) {
  const searchParams = useSearchParams();
  const { directory, openProofForModel } = useWireseal();
  const { data: session, isPending: sessionPending } = useSession();
  const reduceMotion = useReducedMotion();

  const [demoSignedIn, setDemoSignedIn] = React.useState(initialDemoSignedIn);
  const [email, setEmail] = React.useState('');
  const [magicLinkSent, setMagicLinkSent] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [authBusy, setAuthBusy] = React.useState(false);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default Key');
  const [minting, setMinting] = React.useState(false);
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [autoMintedBanner, setAutoMintedBanner] = React.useState(false);
  const [autoMintedModel, setAutoMintedModel] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const revealRequestedRef = React.useRef(false);

  // Live first-request ping indicator
  const [pinging, setPinging] = React.useState(false);
  const [connectionState, setConnectionState] = React.useState<{
    connected: boolean;
    ttftMs?: number;
    receiptId?: string;
    receipt?: WiresealReceipt;
  }>({ connected: false });

  // Provider Vault & Stateless Mode
  const [byokMode, setByokMode] = React.useState<'vault' | 'stateless'>('vault');
  const [coreProvidersOpen, setCoreProvidersOpen] = React.useState(true);
  const [specialistProvidersOpen, setSpecialistProvidersOpen] = React.useState(true);
  const [credentials, setCredentials] = React.useState<StoredCredentialItem[]>([]);
  const [providerInputs, setProviderInputs] = React.useState<Record<string, string>>({});
  const [providerAttested, setProviderAttested] = React.useState<Record<string, boolean>>({});
  const [providerSaving, setProviderSaving] = React.useState<Record<string, boolean>>({});
  const [providerFeedback, setProviderFeedback] = React.useState<
    Record<string, ProviderTestFeedback>
  >({});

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

  // Model counts per provider dynamically calculated from all 26 verified models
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

  const authHeaders = React.useCallback((): HeadersInit => {
    return demoSignedIn && !session?.user ? { 'x-wireseal-demo-session': '1' } : {};
  }, [demoSignedIn, session?.user]);

  const loadConsoleData = React.useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingKeys(true);
    try {
      const [keysRes, credsRes] = await Promise.all([
        fetch('/api/keys', { headers: authHeaders() }),
        fetch('/api/credentials', { headers: authHeaders() }),
      ]);
      if (keysRes.ok) {
        const data = (await keysRes.json()) as { keys: ApiKeyItem[] };
        setKeys(data.keys);
        if (data.keys.some((k) => k.requestCount > 0)) {
          setConnectionState((prev) => ({ ...prev, connected: true }));
        }
      }
      if (credsRes.ok) {
        const data = (await credsRes.json()) as { credentials: StoredCredentialItem[] };
        setCredentials(data.credentials);
      }
    } finally {
      setLoadingKeys(false);
    }
  }, [authHeaders, isAuthenticated]);

  React.useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  // Auto-enter local preview session if returning from localhost OAuth callback in dev mode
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
  }, [authHeaders, autoKeyParam, isAuthenticated, loadConsoleData]);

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
    }
  }

  async function handleMintKey(event?: React.FormEvent) {
    event?.preventDefault();
    setMinting(true);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'create',
          name: newKeyName.trim() || 'Wireseal Key',
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as {
          id: string;
          name: string;
          start: string;
          prefix: string;
          plaintextKey: string;
          createdAt: string;
        };
        setAutoMintedBanner(false);
        setRevealedKey(created.plaintextKey);
        setKeys((prev) => [
          {
            id: created.id,
            name: created.name,
            start: created.start,
            prefix: created.prefix,
            createdAt: created.createdAt,
            lastRequest: null,
            requestCount: 0,
          },
          ...prev,
        ]);
      }
    } finally {
      setMinting(false);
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
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ action: 'ping', keyId: keys[0]?.id }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          connected: boolean;
          ttftMs: number;
          receiptId: string;
          receipt: WiresealReceipt;
        };
        setConnectionState({
          connected: true,
          ttftMs: data.ttftMs,
          receiptId: data.receiptId,
          receipt: data.receipt,
        });
        await loadConsoleData();
      }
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

    setProviderSaving((prev) => ({ ...prev, [provider]: true }));
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider,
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
      setProviderAttested((prev) => ({ ...prev, [provider]: false }));
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: {
          status: 'valid',
          message: `Encrypted with AES-256-GCM and stored in your vault.`,
        },
      }));
      await loadConsoleData();
    } catch {
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: { status: 'error', message: 'Network error while encrypting credential.' },
      }));
    } finally {
      setProviderSaving((prev) => ({ ...prev, [provider]: false }));
    }
  }

  async function handleRemoveCredential(provider: string) {
    await fetch('/api/credentials', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ provider }),
    });
    setProviderFeedback((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    await loadConsoleData();
  }

  const credByProvider = React.useMemo(
    () => new Map(credentials.map((c) => [c.provider, c])),
    [credentials],
  );

  const hasOpenRouterConnected = credByProvider.has('openrouter');
  const hasPollinationsConnected = credByProvider.has('pollinations-byop');

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            API Keys &amp; Provider Hub
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            One key routes across all {directory.models.length} verified free models ·{' '}
            {PROVIDER_LIST.length} zero-card providers · 0% operator spend.
          </p>
        </div>

        <div className="flex items-center gap-2">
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
                  setAutoMintedBanner(false);
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                <LogOut className="size-3.5" />
                Sign out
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

      {/* Sign-In Gate: 1-Click OAuth IS Login First, Email/GitHub Below */}
      {!sessionPending && !isAuthenticated && (
        <section className="mx-auto max-w-lg space-y-5 rounded-2xl border border-border bg-surface p-6 backdrop-blur-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Instant Free API Key</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                1 click = instant account + live <code className="text-foreground">wsl_live_</code>{' '}
                API key · Zero Card.
              </p>
            </div>
            <Badge variant="verified">1-Click · $0</Badge>
          </div>

          <div className="space-y-2.5">
            <a
              href={`/api/oauth/pollinations/start${modelQuerySuffix}`}
              className="flex w-full items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-start text-primary-foreground hover:opacity-90 instrument-press"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Zap className="size-3.5 shrink-0" />
                  <span>Continue Free with Pollinations</span>
                </div>
                <p className="mt-0.5 truncate text-[11px] opacity-80">
                  GPT-6.2, Grok 4.7, DeepSeek, Kimi
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0" />
            </a>

            <a
              href={`/api/oauth/openrouter/start${modelQuerySuffix}`}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-border-strong bg-inset px-4 py-3 text-start text-foreground hover:bg-surface-hover instrument-press"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Sparkles className="size-3.5 shrink-0 text-verified" />
                  <span>Continue Free with OpenRouter</span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  GLM-5.3, Nemotron 550B, Gemma 4
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>or sign in with email or GitHub</span>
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
                className="h-10 w-full rounded-xl border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  <Mail className="size-3.5" />
                  Email Magic Link {isMagicLinkEmailConfigured ? '' : '(Preview)'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGithubSignIn()}
                  disabled={authBusy}
                  className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  <Github className="size-3.5" />
                  Continue with GitHub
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
        <div className="space-y-6">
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
                      <Sparkles className="size-4 shrink-0" />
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

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-solid px-3 py-2.5">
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
                      <ArrowRight className="size-3" />
                    </Link>
                  </div>
                </motion.section>
              </motion.div>
            )}
          </AnimatePresence>
          {/* 1. Mint & Gateway Status */}
          <div className="grid gap-4 lg:grid-cols-5">
            <form
              onSubmit={handleMintKey}
              className="flex flex-col justify-between gap-3.5 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl lg:col-span-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-foreground">Create Wireseal Key</h2>
                <span className="font-mono text-[11px] text-verified">ACTIVE · $0</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="Key label (Cursor, Claude Code)"
                  className="h-9 min-w-40 flex-1 rounded-xl border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={minting}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                >
                  {minting ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                  New Free Key
                </button>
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
                        <span>Copy once · stored as SHA-256 hash only</span>
                        <button
                          type="button"
                          onClick={() => setRevealedKey(null)}
                          className="cursor-pointer underline opacity-80 hover:opacity-100"
                        >
                          Hide
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-solid px-2.5 py-2">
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

              <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
                <span className="truncate">{apiBase}/v1</span>
                <Link
                  href="/connect"
                  className="inline-flex shrink-0 items-center gap-1 font-sans text-foreground hover:underline underline-offset-4"
                >
                  Setup Guide
                  <ArrowRight className="size-3" />
                </Link>
              </div>
            </form>

            {/* Live Connection Verifier */}
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl lg:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-foreground">Gateway Status</h2>
                <Radio
                  className={cn(
                    'size-3.5',
                    connectionState.connected ? 'text-verified' : 'text-muted-foreground',
                  )}
                />
              </div>

              {connectionState.connected ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-verified">
                    <span className="size-1.5 rounded-full bg-verified" />
                    Connected
                    {connectionState.ttftMs && (
                      <span className="font-mono text-[11px] tabular-nums">
                        {connectionState.ttftMs}ms TTFT
                      </span>
                    )}
                  </div>
                  {connectionState.receiptId && (
                    <button
                      type="button"
                      onClick={() =>
                        openProofForModel(
                          connectionState.receipt?.modelServed ?? 'z-ai/glm-5.3:free',
                          connectionState.receipt,
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 text-start font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <ShieldCheck className="size-3.5 text-verified" />
                      Inspect {connectionState.receiptId}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="size-1.5 rounded-full border border-muted-foreground" />
                  Ready for first request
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
                {pinging ? 'Sending test ping...' : 'Send Verified Test Ping'}
              </button>
            </div>
          </div>

          {/* 2. Active Wireseal Keys Table */}
          <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 className="text-xs font-semibold text-foreground">
                Active Keys ({keys.length})
              </h2>
              <span className="text-[11px] text-muted-foreground">
                Revoking purges Cloudflare KV immediately
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="px-5 py-2.5 text-start font-medium">Label</th>
                    <th className="px-3 py-2.5 text-start font-medium">Prefix</th>
                    <th className="px-3 py-2.5 text-end font-medium">Requests</th>
                    <th className="px-3 py-2.5 text-end font-medium">Last Used</th>
                    <th className="px-5 py-2.5 text-end font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingKeys && keys.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-muted-foreground">
                        Loading API keys...
                      </td>
                    </tr>
                  ) : keys.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-muted-foreground">
                        No active keys yet. Create your first free key above.
                      </td>
                    </tr>
                  ) : (
                    keys.map((key) => (
                      <tr key={key.id} className="hover:bg-surface-hover">
                        <td className="px-5 py-3 font-medium text-foreground">{key.name}</td>
                        <td className="px-3 py-3 font-mono text-[11px] text-secondary-foreground">
                          <span dir="ltr">{key.start}••••••••</span>
                        </td>
                        <td className="px-3 py-3 text-end font-mono tabular-nums text-foreground">
                          {key.requestCount}
                        </td>
                        <td className="px-3 py-3 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                          <span suppressHydrationWarning>
                            {key.lastRequest ? formatRelativeTime(key.lastRequest) : 'Never'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-end">
                          <button
                            type="button"
                            disabled={revokingId === key.id}
                            onClick={() => void handleRevokeKey(key.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-failed-border bg-failed-bg px-2.5 py-1 text-[11px] font-medium text-failed hover:opacity-90 disabled:opacity-50 instrument-press"
                          >
                            <Trash2 className="size-3" />
                            Revoke
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. 1-Click Server-Side OAuth 2.1 PKCE (OpenRouter + Pollinations BYOP) */}
          <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-foreground">
                  1-Click OAuth 2.1 PKCE (Zero Card · Server-Side Encrypted State)
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Connect in one click to unlock 20+ flagship free models on your personal quota
                  with zero browser token exposure.
                </p>
              </div>
              <Badge variant="verified">HttpOnly AES-GCM PKCE</Badge>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {/* OpenRouter Free OAuth Card */}
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-inset p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      OpenRouter Free
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="neutral" className="font-mono">
                        {modelCountsByProvider.get('openrouter') ?? 8} models
                      </Badge>
                      <Badge variant="verified">
                        {hasOpenRouterConnected ? 'Connected ✓' : 'Zero Card'}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Unlocks GLM-5.3, Nemotron 3 Ultra (550B), Gemma 4, INTELLECT-4 &amp; Omni
                    models · 20 RPM / 50–1,000 RPD · ZDR.
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <a
                    href="/api/oauth/openrouter/start"
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                  >
                    {hasOpenRouterConnected ? 'Reconnect OpenRouter' : 'Connect OpenRouter Free'}
                    <ExternalLink className="size-3.5" />
                  </a>
                  {hasOpenRouterConnected && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveCredential('openrouter')}
                      className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-border px-3 text-[11px] text-muted-foreground hover:border-failed-border hover:text-failed"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {/* Pollinations BYOP OAuth Card */}
              <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-inset p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Pollinations BYOP
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="neutral" className="font-mono">
                        {modelCountsByProvider.get('pollinations-byop') ?? 17} models
                      </Badge>
                      <Badge variant="verified">
                        {hasPollinationsConnected ? 'Connected ✓' : 'Zero Card'}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Unlocks GPT-6.2 Astra/Sol/Terra/Luna, Grok 4.7, Mistral Large 4, Muse Spark
                    Open, DeepSeek V4.1 Flash &amp; Kimi K3.1 Pro via starter/Quest Pollen · ZDR.
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <a
                    href="/api/oauth/pollinations/start"
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                  >
                    {hasPollinationsConnected
                      ? 'Reconnect Pollinations'
                      : 'Connect Pollinations BYOP'}
                    <ExternalLink className="size-3.5" />
                  </a>
                  {hasPollinationsConnected && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveCredential('pollinations-byop')}
                      className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-border px-3 text-[11px] text-muted-foreground hover:border-failed-border hover:text-failed"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* 4. All 8 Zero-Card Free BYOK Provider Cards (5 Core + 3 Specialist) */}
          <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold text-foreground">
                  Zero-Card Free Provider Hub ({PROVIDER_LIST.length} Approved Providers)
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Test live against auth-enforcing upstream endpoints, then save with per-record
                  AES-256-GCM encryption (96-bit IV + user/provider AAD).
                </p>
              </div>

              <LayoutGroup id="keys-byok-mode">
                <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-inset p-1 text-[11px]">
                  {(
                    [
                      { id: 'vault', label: 'Encrypted Vault' },
                      { id: 'stateless', label: 'Stateless Header' },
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
  -d '{"model":"moonshotai/kimi-k3.1-pro","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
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
                    <div>
                      <button
                        type="button"
                        aria-expanded={coreProvidersOpen}
                        onClick={() => setCoreProvidersOpen((prev) => !prev)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-1 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <span>Core Providers ({CORE_PROVIDERS.length})</span>
                        <span className="flex items-center gap-2">
                          <span className="hidden font-mono normal-case tracking-normal sm:inline">
                            OpenRouter · Pollinations · Google AI · NVIDIA NIM · Groq
                          </span>
                          <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                            style={{
                              transform: coreProvidersOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                              transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                            }}
                          />
                        </span>
                      </button>

                      <AnimatePresence initial={false}>
                        {coreProvidersOpen && (
                          <motion.div
                            key="core-providers-drawer"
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
                              {CORE_PROVIDERS.map((providerMeta) => (
                                <ProviderVaultCard
                                  key={providerMeta.id}
                                  providerMeta={providerMeta}
                                  modelCount={modelCountsByProvider.get(providerMeta.id) ?? 0}
                                  stored={credByProvider.get(providerMeta.id)}
                                  highlighted={focusedProviderParam === providerMeta.id}
                                  inputValue={providerInputs[providerMeta.id] ?? ''}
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
                                  onAttestChange={(checked) =>
                                    setProviderAttested((prev) => ({
                                      ...prev,
                                      [providerMeta.id]: checked,
                                    }))
                                  }
                                  onTest={() => void handleTestProviderKey(providerMeta.id)}
                                  onSave={() => void handleSaveProviderKey(providerMeta.id)}
                                  onRemove={() => void handleRemoveCredential(providerMeta.id)}
                                />
                              ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    <div className="border-t border-border pt-4">
                      <button
                        type="button"
                        aria-expanded={specialistProvidersOpen}
                        onClick={() => setSpecialistProvidersOpen((prev) => !prev)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-1 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <span>Specialist Providers ({SPECIALIST_PROVIDERS.length})</span>
                        <span className="flex items-center gap-2">
                          <span className="font-mono normal-case tracking-normal">
                            Kilo · SambaNova
                          </span>
                          <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                            style={{
                              transform: specialistProvidersOpen
                                ? 'rotate(0deg)'
                                : 'rotate(-90deg)',
                              transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                            }}
                          />
                        </span>
                      </button>

                      <AnimatePresence initial={false}>
                        {specialistProvidersOpen && (
                          <motion.div
                            key="specialist-providers-drawer"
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
                              {SPECIALIST_PROVIDERS.map((providerMeta) => (
                                <ProviderVaultCard
                                  key={providerMeta.id}
                                  providerMeta={providerMeta}
                                  modelCount={modelCountsByProvider.get(providerMeta.id) ?? 0}
                                  stored={credByProvider.get(providerMeta.id)}
                                  highlighted={focusedProviderParam === providerMeta.id}
                                  inputValue={providerInputs[providerMeta.id] ?? ''}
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
                                  onAttestChange={(checked) =>
                                    setProviderAttested((prev) => ({
                                      ...prev,
                                      [providerMeta.id]: checked,
                                    }))
                                  }
                                  onTest={() => void handleTestProviderKey(providerMeta.id)}
                                  onSave={() => void handleSaveProviderKey(providerMeta.id)}
                                  onRemove={() => void handleRemoveCredential(providerMeta.id)}
                                />
                              ))}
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
                Zero-Operator-AI-Spend invariant: all inference runs exclusively on your encrypted
                OAuth PKCE or personal free BYOK keys.
              </span>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

interface ProviderVaultCardProps {
  readonly providerMeta: ProviderMetadata;
  readonly modelCount: number;
  readonly stored: StoredCredentialItem | undefined;
  readonly highlighted: boolean;
  readonly inputValue: string;
  readonly attested: boolean;
  readonly saving: boolean;
  readonly feedback: ProviderTestFeedback | undefined;
  readonly reduceMotion: boolean | null;
  readonly onInputChange: (val: string) => void;
  readonly onAttestChange: (checked: boolean) => void;
  readonly onTest: () => void;
  readonly onSave: () => void;
  readonly onRemove: () => void;
}

function ProviderVaultCard({
  providerMeta,
  modelCount,
  stored,
  highlighted,
  inputValue,
  attested,
  saving,
  feedback,
  reduceMotion,
  onInputChange,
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
        'flex flex-col justify-between gap-3 rounded-xl border bg-inset p-4 transition-colors',
        highlighted ? 'border-verified-border' : 'border-border',
      )}
    >
      <div className="space-y-2">
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-xs font-semibold text-foreground">{providerMeta.name}</h3>
              <Badge variant="neutral" className="font-mono text-[10px]">
                {modelCount} {modelCount === 1 ? 'model' : 'models'}
              </Badge>
              <Badge
                variant={providerMeta.privacyPolicy === 'zdr' ? 'verified' : 'outline'}
                className="text-[10px]"
              >
                {providerMeta.privacyPolicy === 'zdr' ? 'ZDR' : 'Trains'}
              </Badge>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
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

        {/* Connected Vault Pill */}
        <AnimatePresence initial={false}>
          {stored && (
            <motion.div
              key={`${providerMeta.id}-stored`}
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
              <div className="flex items-center justify-between gap-2 rounded-lg border border-verified-border bg-verified-bg px-2.5 py-1.5 text-[11px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="font-medium text-verified">
                    {stored.credentialType === 'byok' ? 'Vault Key' : 'OAuth PKCE'}
                  </span>
                  <code dir="ltr" className="truncate font-mono text-[10.5px] text-foreground">
                    {stored.keyHint}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={onRemove}
                  className="shrink-0 cursor-pointer text-[10.5px] text-muted-foreground hover:text-failed"
                >
                  Remove
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Key Input */}
        <input
          type="password"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder={
            stored ? `Replace key (${providerMeta.keyPrefixHint})` : providerMeta.keyPrefixHint
          }
          aria-label={`${providerMeta.name} API key`}
          className="h-9 w-full rounded-lg border border-border bg-surface-solid px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
        />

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
          Save Encrypted
        </button>
      </div>
    </div>
  );
}
