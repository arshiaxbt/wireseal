'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Github,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Plus,
  Radio,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { UpstreamProviderId, WiresealReceipt } from '@wireseal/shared';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import { useWireseal } from './app-providers';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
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
  readonly credentialType: 'oauth-openrouter' | 'byok';
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly updatedAt: string;
}

export interface KeysConsoleProps {
  readonly isDatabaseConfigured: boolean;
  readonly isGithubOAuthConfigured: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
}

const BYOK_PROVIDERS: readonly {
  readonly id: UpstreamProviderId;
  readonly label: string;
  readonly modelsHint: string;
}[] = [
  { id: 'openrouter', label: 'OpenRouter (Manual Key)', modelsHint: 'All 8 :free models' },
  {
    id: 'nvidia-nim',
    label: 'NVIDIA NIM Free',
    modelsHint: 'Kimi K3.1 Pro · Qwen4 35B · Nemotron',
  },
  {
    id: 'opencode-zen',
    label: 'OpenCode Zen Free',
    modelsHint: 'DeepSeek V4.1 Flash · Flint 1.1',
  },
  {
    id: 'google-ai-studio',
    label: 'Google AI Studio Free',
    modelsHint: 'Gemini 4 Hydrogen · Gemma 4 31B',
  },
  { id: 'groq', label: 'Groq Free Personal Key', modelsHint: 'Fast inference BYOK' },
];

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const toBase64Url = (arr: Uint8Array) =>
    btoa(String.fromCharCode(...arr))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

  const verifier = toBase64Url(bytes);
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

export function KeysConsole({
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
}: KeysConsoleProps) {
  const searchParams = useSearchParams();
  const { openProofForModel } = useWireseal();
  const { data: session, isPending: sessionPending } = useSession();

  const [demoSignedIn, setDemoSignedIn] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [magicLinkSent, setMagicLinkSent] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [authBusy, setAuthBusy] = React.useState(false);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default Key');
  const [minting, setMinting] = React.useState(false);
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);

  // Live first-request ping indicator
  const [pinging, setPinging] = React.useState(false);
  const [connectionState, setConnectionState] = React.useState<{
    connected: boolean;
    ttftMs?: number;
    receiptId?: string;
    receipt?: WiresealReceipt;
  }>({ connected: false });

  // BYOK Vault & Stateless Mode
  const [byokMode, setByokMode] = React.useState<'vault' | 'stateless'>('vault');
  const [byokProvider, setByokProvider] = React.useState<UpstreamProviderId>('nvidia-nim');
  const [byokKeyInput, setByokKeyInput] = React.useState('');
  const [complianceChecked, setComplianceChecked] = React.useState(false);
  const [credentials, setCredentials] = React.useState<StoredCredentialItem[]>([]);
  const [credStatus, setCredStatus] = React.useState<string | null>(null);
  const [credError, setCredError] = React.useState<string | null>(null);
  const [savingCred, setSavingCred] = React.useState(false);

  const isAuthenticated = Boolean(session?.user) || demoSignedIn;
  const apiBase = getPublicApiBaseUrl();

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

  // Handle OpenRouter OAuth PKCE callback (?code=...)
  React.useEffect(() => {
    const code = searchParams.get('code');
    if (!code || !isAuthenticated) return;
    const verifier = sessionStorage.getItem('wireseal_openrouter_pkce_verifier');
    if (!verifier) return;

    sessionStorage.removeItem('wireseal_openrouter_pkce_verifier');
    setSavingCred(true);
    setCredError(null);

    void fetch('/api/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        provider: 'openrouter',
        credentialType: 'oauth-openrouter',
        oauthCode: code,
        codeVerifier: verifier,
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { error?: string };
        if (!res.ok) {
          setCredError(json.error ?? 'OpenRouter PKCE callback failed.');
          return;
        }
        setCredStatus('OpenRouter Free PKCE connected and encrypted with AES-256-GCM.');
        await loadConsoleData();
      })
      .catch(() => setCredError('Failed to finalize OpenRouter PKCE exchange.'))
      .finally(() => setSavingCred(false));
  }, [authHeaders, isAuthenticated, loadConsoleData, searchParams]);

  async function handleGithubSignIn() {
    setAuthError(null);
    if (!isGithubOAuthConfigured) {
      setAuthError(
        'GitHub OAuth credentials are not configured in this environment. Use Local Preview Session below.',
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
        'DATABASE_URL is not configured in this environment. Use Local Preview Session below.',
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

  async function handleConnectOpenRouterPkce() {
    setCredError(null);
    const { verifier, challenge } = await generatePkcePair();
    sessionStorage.setItem('wireseal_openrouter_pkce_verifier', verifier);
    const callbackUrl = `${window.location.origin}/keys`;
    const authUrl = `https://openrouter.ai/auth?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`;
    window.location.href = authUrl;
  }

  async function handleSaveByokVault(event: React.FormEvent) {
    event.preventDefault();
    setCredError(null);
    setCredStatus(null);
    setSavingCred(true);
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider: byokProvider,
          credentialType: 'byok',
          apiKey: byokKeyInput.trim(),
          complianceAttested: complianceChecked,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setCredError(data.error ?? 'Failed to save encrypted credential.');
        return;
      }
      setByokKeyInput('');
      setComplianceChecked(false);
      setCredStatus(`Encrypted ${formatProviderName(byokProvider)} key stored (AES-256-GCM).`);
      await loadConsoleData();
    } catch {
      setCredError('Network error while encrypting credential.');
    } finally {
      setSavingCred(false);
    }
  }

  async function handleRemoveCredential(provider: string) {
    await fetch('/api/credentials', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ provider }),
    });
    await loadConsoleData();
  }

  const needsComplianceCheckbox =
    byokProvider === 'google-ai-studio' || byokProvider === 'nvidia-nim';
  const hasOpenRouterConnected = credentials.some((c) => c.provider === 'openrouter');

  return (
    <div className="panel-enter mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            API Keys
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            One key works across every verified free model · zero credit card, zero KYC.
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
                  setDemoSignedIn(false);
                  setRevealedKey(null);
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

      {/* Sign-In Gate */}
      {!sessionPending && !isAuthenticated && (
        <section className="mx-auto max-w-md space-y-5 rounded-2xl border border-border bg-surface p-6 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Sign in to mint keys</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                No card or phone number ever requested.
              </p>
            </div>
            <Badge variant="verified">Zero-KYC</Badge>
          </div>

          <button
            type="button"
            onClick={() => void handleGithubSignIn()}
            disabled={authBusy}
            className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
          >
            <Github className="size-4" />
            Continue with GitHub
          </button>

          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>or email magic link</span>
            <span className="h-px flex-1 bg-border" />
          </div>

          {magicLinkSent ? (
            <div className="rounded-xl border border-verified-border bg-verified-bg p-3 text-xs text-verified">
              Sign-in link sent to <span className="font-mono">{email}</span>. Expires in 10
              minutes.
            </div>
          ) : (
            <form onSubmit={handleMagicLinkSubmit} className="space-y-2.5">
              <input
                type="email"
                required
                aria-label="Developer email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.dev"
                className="h-10 w-full rounded-xl border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 instrument-press"
              >
                <Mail className="size-3.5" />
                Send Magic Link {isMagicLinkEmailConfigured ? '' : '(Preview)'}
              </button>
            </form>
          )}

          {authError && (
            <div className="rounded-xl border border-degraded-border bg-degraded-bg px-3 py-2 text-xs text-degraded">
              {authError}
            </div>
          )}

          {!isDatabaseConfigured && (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-[11px] text-muted-foreground">
                Local preview mode active (<code className="text-foreground">DATABASE_URL</code>{' '}
                unset). Test key minting and AES-256-GCM BYOK encryption immediately.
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
          {/* 1. Mint & Connection Status */}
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

              {revealedKey && (
                <div className="space-y-2 rounded-xl border border-verified-border bg-verified-bg p-3">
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
                    <code dir="ltr" className="truncate font-mono text-xs text-foreground select-all">
                      {revealedKey}
                    </code>
                    <CopyButton value={revealedKey} label="Copy" copiedLabel="Copied" />
                  </div>
                </div>
              )}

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

          {/* 2. Active Keys Table */}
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

          {/* 3. 1-Click OpenRouter Free PKCE + AES-256-GCM Free BYOK Vault (All 5 V2 Providers) */}
          <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
            {/* 1-Click OpenRouter Free PKCE */}
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-inset p-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    1-Click OpenRouter Free (PKCE)
                  </span>
                  <Badge variant="verified">
                    {hasOpenRouterConnected ? 'Connected ✓' : 'Zero Card'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  Unlocks all 8 core <code className="text-foreground">:free</code> models
                  (INTELLECT-4, Nemotron 3 Ultra, GLM-5.3, Flint 1.1, Gemma 4) on your personal
                  quota with zero key pooling.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleConnectOpenRouterPkce()}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                {hasOpenRouterConnected ? 'Reconnect OpenRouter' : 'Connect OpenRouter'}
                <ExternalLink className="size-3.5" />
              </button>
            </div>

            {/* Free BYOK Vault Header + Mode Switch */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                <h2 className="text-xs font-semibold text-foreground">Free BYOK Vault</h2>
                <p className="text-[11px] text-muted-foreground">
                  Optional user-owned keys for Kimi K3.1 Pro, Gemini 4 Hydrogen, DeepSeek V4.1
                  Flash &amp; Qwen4.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-inset p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setByokMode('vault')}
                  className={cn(
                    'cursor-pointer rounded-lg px-2.5 py-1 font-medium',
                    byokMode === 'vault'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Encrypted Vault
                </button>
                <button
                  type="button"
                  onClick={() => setByokMode('stateless')}
                  className={cn(
                    'cursor-pointer rounded-lg px-2.5 py-1 font-medium',
                    byokMode === 'stateless'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Stateless Header
                </button>
              </div>
            </div>

            {byokMode === 'stateless' ? (
              <div className="space-y-2.5 rounded-xl border border-border bg-inset p-4">
                <p className="text-xs text-muted-foreground">
                  Zero persistence: pass your upstream key in{' '}
                  <code className="text-foreground">X-Provider-Key</code> per request (held in
                  Worker RAM only, never written to storage).
                </p>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-lg border border-border bg-surface-solid p-3 font-mono text-[11px] text-foreground"
                >{`curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\
  -H "X-Provider-Key: $UPSTREAM_PROVIDER_KEY" \\
  -d '{"model":"moonshotai/kimi-k3.1-pro","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
              </div>
            ) : (
              <form
                onSubmit={handleSaveByokVault}
                className="space-y-3.5 rounded-xl border border-border bg-inset p-4"
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-muted-foreground">Provider</span>
                    <select
                      value={byokProvider}
                      onChange={(e) => {
                        setByokProvider(e.target.value as UpstreamProviderId);
                        setComplianceChecked(false);
                      }}
                      className="h-9 rounded-xl border border-border bg-surface-solid px-2.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                    >
                      {BYOK_PROVIDERS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="text-[11px] text-muted-foreground">
                      Upstream Free Key (AES-256-GCM envelope encrypted)
                    </span>
                    <input
                      type="password"
                      required
                      value={byokKeyInput}
                      onChange={(e) => setByokKeyInput(e.target.value)}
                      placeholder={
                        BYOK_PROVIDERS.find((p) => p.id === byokProvider)?.modelsHint ??
                        'Paste provider secret...'
                      }
                      className="h-9 rounded-xl border border-border bg-surface-solid px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                    />
                  </label>
                </div>

                {/* Mandatory Google AI Studio Notice */}
                {byokProvider === 'google-ai-studio' && (
                  <div className="space-y-2 rounded-xl border border-degraded-border bg-degraded-bg p-3 text-xs text-degraded">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        <strong>Google AI Studio Notice:</strong> Forwarded via header-only{' '}
                        <code className="font-mono">x-goog-api-key</code> with no geo-bypass. Free
                        tier is subject to regional availability and Google prompt training terms.
                      </span>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-foreground">
                      <input
                        type="checkbox"
                        checked={complianceChecked}
                        onChange={(e) => setComplianceChecked(e.target.checked)}
                        className="size-3.5 accent-current"
                      />
                      <span className="text-[11px]">
                        I confirm regional eligibility and Google AI Studio free-tier terms.
                      </span>
                    </label>
                  </div>
                )}

                {/* Mandatory NVIDIA NIM Non-Commercial Attestation */}
                {byokProvider === 'nvidia-nim' && (
                  <div className="space-y-2 rounded-xl border border-degraded-border bg-degraded-bg p-3 text-xs text-degraded">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        <strong>NVIDIA NIM Attestation:</strong> Free NIM credits are licensed for
                        non-commercial development, research, and prototyping only.
                      </span>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-foreground">
                      <input
                        type="checkbox"
                        checked={complianceChecked}
                        onChange={(e) => setComplianceChecked(e.target.checked)}
                        className="size-3.5 accent-current"
                      />
                      <span className="text-[11px]">
                        I attest this NVIDIA NIM key is used strictly for non-commercial
                        development.
                      </span>
                    </label>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Lock className="size-3" />
                    Per-record 96-bit IV + user/provider AAD binding
                  </span>
                  <button
                    type="submit"
                    disabled={
                      savingCred ||
                      !byokKeyInput.trim() ||
                      (needsComplianceCheckbox && !complianceChecked)
                    }
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
                  >
                    {savingCred && <Loader2 className="size-3.5 animate-spin" />}
                    Save to Vault
                  </button>
                </div>
              </form>
            )}

            {credError && (
              <div className="rounded-xl border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed">
                {credError}
              </div>
            )}
            {credStatus && (
              <div className="rounded-xl border border-verified-border bg-verified-bg px-3 py-2 text-xs text-verified">
                {credStatus}
              </div>
            )}

            {credentials.length > 0 && (
              <div className="divide-y divide-border rounded-xl border border-border bg-inset text-xs">
                {credentials.map((cred) => (
                  <div
                    key={cred.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="verified">AES-256-GCM</Badge>
                      <span className="font-medium text-foreground">
                        {formatProviderName(cred.provider)}
                      </span>
                      <code dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                        {cred.keyHint}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveCredential(cred.provider)}
                      className="cursor-pointer text-[11px] text-muted-foreground hover:text-failed"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
