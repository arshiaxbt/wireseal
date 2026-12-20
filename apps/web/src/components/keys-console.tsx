'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
import type { WiresealReceipt } from '@wireseal/shared';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import { useWireseal } from './app-providers';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { cn, formatRelativeTime, getPublicApiBaseUrl } from '@/lib/utils';

type SnippetLang = 'curl' | 'typescript' | 'python' | 'claude-code' | 'cursor';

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

const SNIPPET_TABS: readonly { id: SnippetLang; label: string }[] = [
  { id: 'curl', label: 'cURL' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'python', label: 'Python' },
  { id: 'claude-code', label: 'Claude Code / Anthropic' },
  { id: 'cursor', label: 'Cursor / Cline' },
];

function buildSnippet(lang: SnippetLang, apiKeyValue: string, apiBase: string): string {
  const key = apiKeyValue || 'wsl_live_YOUR_API_KEY';
  switch (lang) {
    case 'curl':
      return `curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/coding","messages":[{"role":"user","content":"Hello"}]}'`;
    case 'typescript':
      return `import OpenAI from "openai";
const client = new OpenAI({ baseURL: "${apiBase}/v1", apiKey: "${key}" });
const res = await client.chat.completions.create({ model: "wireseal/coding", messages: [{ role: "user", content: "Hello" }] });`;
    case 'python':
      return `from openai import OpenAI
client = OpenAI(base_url="${apiBase}/v1", api_key="${key}")
res = client.chat.completions.create(model="wireseal/coding", messages=[{"role": "user", "content": "Hello"}])`;
    case 'claude-code':
      return `export ANTHROPIC_BASE_URL="${apiBase}"
export ANTHROPIC_AUTH_TOKEN="${key}"
claude --model openai/gpt-oss-120b`;
    case 'cursor':
      return `// Cursor / Cline OpenAI-Compatible Provider Settings
Base URL: ${apiBase}/v1
API Key:  ${key}
Model:    wireseal/coding`;
  }
}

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
  const reduceMotion = useReducedMotion();

  const [demoSignedIn, setDemoSignedIn] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [magicLinkSent, setMagicLinkSent] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [authBusy, setAuthBusy] = React.useState(false);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default CLI Key');
  const [minting, setMinting] = React.useState(false);
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [snippetLang, setSnippetLang] = React.useState<SnippetLang>('curl');

  // Live first-request ping indicator
  const [pinging, setPinging] = React.useState(false);
  const [connectionState, setConnectionState] = React.useState<{
    connected: boolean;
    ttftMs?: number;
    receiptId?: string;
    receipt?: WiresealReceipt;
  }>({ connected: false });

  // Collapsible Supercharger (OpenRouter PKCE & BYOK)
  const [superchargerOpen, setSuperchargerOpen] = React.useState(false);
  const [byokMode, setByokMode] = React.useState<'stateless' | 'vault'>('stateless');
  const [byokProvider, setByokProvider] = React.useState<
    'openrouter' | 'google-ai-studio' | 'nvidia-nim' | 'groq'
  >('google-ai-studio');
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

  // Handle OpenRouter OAuth PKCE return callback (?code=...)
  React.useEffect(() => {
    const code = searchParams.get('code');
    if (!code || !isAuthenticated) return;
    const verifier = sessionStorage.getItem('wireseal_openrouter_pkce_verifier');
    if (!verifier) return;

    sessionStorage.removeItem('wireseal_openrouter_pkce_verifier');
    setSuperchargerOpen(true);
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
        setCredStatus('OpenRouter PKCE (:free) connected and encrypted with AES-256-GCM.');
        await loadConsoleData();
      })
      .catch(() => setCredError('Failed to finalize OpenRouter PKCE exchange.'))
      .finally(() => setSavingCred(false));
  }, [authHeaders, isAuthenticated, loadConsoleData, searchParams]);

  async function handleGithubSignIn() {
    setAuthError(null);
    if (!isGithubOAuthConfigured) {
      setAuthError(
        'GitHub OAuth credentials are not set in this environment. Use Local Preview Session below to test the full key console.',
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
        'DATABASE_URL is not configured yet. Use Local Preview Session below to test key minting locally.',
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
      setCredStatus(`Encrypted ${byokProvider} key stored with AES-256-GCM.`);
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

  const activeSnippet = buildSnippet(snippetLang, revealedKey ?? '', apiBase);

  const needsComplianceCheckbox =
    byokProvider === 'google-ai-studio' || byokProvider === 'nvidia-nim';

  return (
    <div className="flex flex-col gap-7">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
            API Keys & Optional Supercharger
          </h1>
          <p className="text-xs text-muted-foreground">
            Mint a prefixed <code className="font-mono text-foreground">wsl_live_</code> key in 10
            seconds. Zero credit card, zero phone verification, zero KYC.
          </p>
        </div>

        {isAuthenticated && (
          <div className="flex items-center gap-2">
            <Badge variant="neutral" className="font-mono">
              {session?.user?.email ?? 'local-preview@wireseal.dev'}
            </Badge>
            <Button
              variant="ghost"
              size="xs"
              onClick={async () => {
                if (session?.user) {
                  await signOut();
                }
                setDemoSignedIn(false);
                setRevealedKey(null);
              }}
            >
              <LogOut />
              Sign out
            </Button>
          </div>
        )}
      </section>

      {/* Sign-In Gate (Zero-KYC: GitHub OAuth + Resend Email Magic Link) */}
      {!sessionPending && !isAuthenticated && (
        <section className="mx-auto flex w-full max-w-md flex-col gap-5 rounded-md border border-border bg-surface p-6">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Sign in to mint API keys
              </h2>
              <Badge variant="verified">Zero-KYC</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Authenticated via Better Auth with 5-minute signed cookie caching. No card or phone
              number ever requested.
            </p>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleGithubSignIn}
            disabled={authBusy}
            className="w-full"
          >
            <Github />
            Continue with GitHub
          </Button>

          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>or email magic link</span>
            <span className="h-px flex-1 bg-border" />
          </div>

          {magicLinkSent ? (
            <div className="rounded-md border border-verified-border bg-verified-bg p-3 text-xs text-verified">
              Magic sign-in link sent to <span className="font-mono">{email}</span> via Resend.
              Check your inbox (expires in 10 minutes).
            </div>
          ) : (
            <form onSubmit={handleMagicLinkSubmit} className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-muted-foreground">Developer Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.dev"
                  className="h-9 rounded-md border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
              </label>
              <Button variant="outline" size="md" type="submit" disabled={authBusy} className="w-full">
                <Mail />
                Send Magic Link {isMagicLinkEmailConfigured ? '(Resend)' : ''}
              </Button>
            </form>
          )}

          {authError && (
            <div className="rounded-md border border-degraded-border bg-degraded-bg px-3 py-2 text-xs text-degraded">
              {authError}
            </div>
          )}

          {!isDatabaseConfigured && (
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              <p className="text-[11px] text-muted-foreground">
                Running without <code className="font-mono text-foreground">DATABASE_URL</code>{' '}
                configured. Launch a local preview session to test key issuance, snippets, and
                AES-256-GCM BYOK encryption.
              </p>
              <Button
                variant="surface"
                size="sm"
                onClick={() => setDemoSignedIn(true)}
                className="w-full"
              >
                <KeyRound />
                Enter Local Preview Session
              </Button>
            </div>
          )}
        </section>
      )}

      {/* Authenticated Console */}
      {isAuthenticated && (
        <div className="flex flex-col gap-7">
          {/* Live Connection Verifier + Key Mint Bar */}
          <section className="grid gap-4 lg:grid-cols-5">
            <form
              onSubmit={handleMintKey}
              className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface p-4 lg:col-span-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-foreground">Create API Key</h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Prefix: wsl_live_ · SHA-256 hashed at rest
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="Key label (e.g. Claude Code, Cursor)"
                  className="h-9 min-w-44 flex-1 rounded-md border border-border bg-inset px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
                <Button variant="primary" size="md" type="submit" disabled={minting}>
                  {minting ? <Loader2 className="animate-spin" /> : <Plus />}
                  Mint wsl_live_ Key
                </Button>
              </div>

              {revealedKey && (
                <div className="flex flex-col gap-2 rounded-md border border-verified-border bg-verified-bg p-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-verified">
                    <span>One-time reveal — copy now; Wireseal stores only its SHA-256 digest</span>
                    <button
                      type="button"
                      onClick={() => setRevealedKey(null)}
                      className="cursor-pointer underline opacity-80 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded bg-background px-2.5 py-2">
                    <code
                      dir="ltr"
                      className="truncate font-mono text-xs text-foreground select-all"
                    >
                      {revealedKey}
                    </code>
                    <CopyButton value={revealedKey} label="Copy Key" copiedLabel="Copied" />
                  </div>
                </div>
              )}
            </form>

            {/* Live Connection Verifier */}
            <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface p-4 lg:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-foreground">Live Connection Status</h2>
                <Radio
                  className={cn(
                    'size-3.5',
                    connectionState.connected ? 'text-verified' : 'text-muted-foreground',
                  )}
                />
              </div>

              {connectionState.connected ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-verified">
                    <span className="size-2 rounded-full bg-verified" />
                    Connected
                    {connectionState.ttftMs && (
                      <span className="font-mono text-[11px] tabular-nums">
                        ({connectionState.ttftMs}ms TTFT)
                      </span>
                    )}
                  </div>
                  {connectionState.receiptId && (
                    <button
                      type="button"
                      onClick={() =>
                        openProofForModel(
                          connectionState.receipt?.modelServed ?? 'openai/gpt-oss-120b',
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
                  <span className="size-2 rounded-full border border-muted-foreground" />
                  Listening for first request...
                </div>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={handleTestPing}
                disabled={pinging}
                className="w-full"
              >
                {pinging ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
                {pinging ? 'Sending verified ping...' : 'Send Live Test Request'}
              </Button>
            </div>
          </section>

          {/* Pre-Injected 3-Line Quickstart Snippets */}
          <section className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Quickstart code snippets"
                className="inline-flex flex-wrap items-center gap-1 rounded-md border border-border bg-inset p-1"
              >
                {SNIPPET_TABS.map((tab) => {
                  const active = snippetLang === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSnippetLang(tab.id)}
                      className={cn(
                        'relative cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors',
                        active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="snippet-tab-pill"
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
                          }
                          className="absolute inset-0 rounded-[4px] border border-border bg-surface"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <CopyButton value={activeSnippet} label="Copy Snippet" copiedLabel="Copied" />
            </div>

            <pre
              dir="ltr"
              className="overflow-x-auto rounded-md border border-border bg-inset p-4 font-mono text-xs leading-relaxed text-foreground"
            >
              {activeSnippet}
            </pre>
          </section>

          {/* Active API Keys Table */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-foreground">
                Active Keys ({keys.length})
              </h2>
              <span className="text-[11px] text-muted-foreground">
                Revoking immediately deletes the SHA-256 hash from Cloudflare KV
              </span>
            </div>

            <div className="overflow-x-auto border-y border-border">
              <table className="w-full min-w-[560px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pe-3 text-start font-medium">Label</th>
                    <th className="px-3 py-2 text-start font-medium">Key Prefix</th>
                    <th className="px-3 py-2 text-end font-medium">Requests</th>
                    <th className="px-3 py-2 text-end font-medium">Last Used</th>
                    <th className="py-2 ps-3 text-end font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingKeys && keys.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-muted-foreground">
                        Loading API keys...
                      </td>
                    </tr>
                  ) : keys.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-muted-foreground">
                        No keys yet. Click Mint wsl_live_ Key above to generate your first key.
                      </td>
                    </tr>
                  ) : (
                    keys.map((key) => (
                      <tr key={key.id} className="hover:bg-surface/60">
                        <td className="py-2.5 pe-3 font-medium text-foreground">{key.name}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-secondary-foreground">
                          <span dir="ltr">{key.start}••••••••</span>
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums text-foreground">
                          {key.requestCount}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono text-[11px] tabular-nums text-muted-foreground">
                          <span suppressHydrationWarning>
                            {key.lastRequest ? formatRelativeTime(key.lastRequest) : 'Never'}
                          </span>
                        </td>
                        <td className="py-2.5 ps-3 text-end">
                          <Button
                            variant="destructive"
                            size="xs"
                            disabled={revokingId === key.id}
                            onClick={() => handleRevokeKey(key.id)}
                          >
                            <Trash2 />
                            Revoke
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Collapsible Optional Supercharger: OpenRouter OAuth PKCE & BYOK */}
          <section className="overflow-hidden rounded-md border border-border bg-surface">
            <button
              type="button"
              onClick={() => setSuperchargerOpen((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-start hover:bg-surface-hover"
            >
              <div className="flex items-center gap-2">
                {superchargerOpen ? (
                  <ChevronDown className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 text-muted-foreground" />
                )}
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    Supercharge Quota (Optional) — OpenRouter PKCE & BYOK
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Unlock DeepSeek-V4.1-Flash, GLM-5.3 & Nemotron 3 Ultra legally via your own
                    free-tier quota.
                  </div>
                </div>
              </div>
              <Badge variant="outline">
                {credentials.length > 0 ? `${credentials.length} Connected` : 'Optional'}
              </Badge>
            </button>

            {superchargerOpen && (
              <div className="flex flex-col gap-5 border-t border-border bg-background p-4">
                {/* 1-Click OpenRouter OAuth PKCE */}
                <div className="flex flex-col justify-between gap-3 rounded-md border border-border bg-surface p-3.5 sm:flex-row sm:items-center">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        1-Click OpenRouter OAuth PKCE (:free)
                      </span>
                      <Badge variant="verified">Zero Card</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Connect your personal OpenRouter account via OAuth PKCE (S256). Unlocks{' '}
                      <code className="font-mono text-foreground">deepseek-v4.1-flash</code>,{' '}
                      <code className="font-mono text-foreground">z-ai/glm-5.3</code>, and{' '}
                      <code className="font-mono text-foreground">nemotron-3-ultra</code> without
                      key pooling.
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleConnectOpenRouterPkce}
                    className="shrink-0"
                  >
                    Connect OpenRouter
                    <ExternalLink />
                  </Button>
                </div>

                {/* BYOK Mode Switch: Stateless Header vs AES-256-GCM Encrypted Vault */}
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Bring Your Own Key (BYOK)
                    </span>
                    <div className="inline-flex items-center gap-1 rounded-md border border-border bg-inset p-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setByokMode('stateless')}
                        className={cn(
                          'cursor-pointer rounded-[4px] px-2.5 py-1 font-medium',
                          byokMode === 'stateless'
                            ? 'border border-border bg-surface text-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        Stateless Header (X-Provider-Key)
                      </button>
                      <button
                        type="button"
                        onClick={() => setByokMode('vault')}
                        className={cn(
                          'cursor-pointer rounded-[4px] px-2.5 py-1 font-medium',
                          byokMode === 'vault'
                            ? 'border border-border bg-surface text-foreground'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        AES-256-GCM Encrypted Vault
                      </button>
                    </div>
                  </div>

                  {byokMode === 'stateless' ? (
                    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3.5">
                      <p className="text-xs text-muted-foreground">
                        Zero persistence: pass your provider key in{' '}
                        <code className="font-mono text-foreground">X-Provider-Key</code>. Held in
                        Cloudflare Worker RAM for the single request lifetime only—never logged or
                        written to Postgres.
                      </p>
                      <pre
                        dir="ltr"
                        className="overflow-x-auto rounded border border-border bg-inset p-3 font-mono text-[11px] text-foreground"
                      >{`curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\
  -H "X-Provider-Key: $UPSTREAM_PROVIDER_KEY" \\
  -d '{"model":"gemini-4-hydrogen","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleSaveByokVault}
                      className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3.5"
                    >
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">Provider</span>
                          <select
                            value={byokProvider}
                            onChange={(e) => {
                              setByokProvider(
                                e.target.value as
                                  | 'openrouter'
                                  | 'google-ai-studio'
                                  | 'nvidia-nim'
                                  | 'groq',
                              );
                              setComplianceChecked(false);
                            }}
                            className="h-9 rounded-md border border-border bg-inset px-2.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                          >
                            <option value="google-ai-studio">Google AI Studio (Gemini 4)</option>
                            <option value="nvidia-nim">NVIDIA NIM (Nemotron 3 Ultra)</option>
                            <option value="openrouter">OpenRouter (Manual Key)</option>
                            <option value="groq">Groq Personal Key</option>
                          </select>
                        </label>

                        <label className="flex flex-col gap-1 sm:col-span-2">
                          <span className="text-[11px] text-muted-foreground">
                            Upstream API Key (AES-256-GCM envelope encrypted)
                          </span>
                          <input
                            type="password"
                            required
                            value={byokKeyInput}
                            onChange={(e) => setByokKeyInput(e.target.value)}
                            placeholder="Paste upstream provider secret..."
                            className="h-9 rounded-md border border-border bg-inset px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                          />
                        </label>
                      </div>

                      {/* Inline Google AI Studio Regional Compliance Notice */}
                      {byokProvider === 'google-ai-studio' && (
                        <div className="flex flex-col gap-2 rounded-md border border-degraded-border bg-degraded-bg p-3 text-xs text-degraded">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                            <span>
                              <strong>Google AI Studio Regional & Training Notice:</strong> Wireseal
                              forwards via header-only <code className="font-mono">x-goog-api-key</code>{' '}
                              and never acts as a geo-bypass proxy. Google AI Studio Free Tier is
                              subject to regional availability (EEA/UK/CH require paid billing) and
                              may use free-tier prompts to improve Google products.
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
                              I confirm regional eligibility and acknowledge Google AI Studio
                              free-tier training terms.
                            </span>
                          </label>
                        </div>
                      )}

                      {/* Mandatory NVIDIA NIM Non-Commercial Attestation */}
                      {byokProvider === 'nvidia-nim' && (
                        <div className="flex flex-col gap-2 rounded-md border border-degraded-border bg-degraded-bg p-3 text-xs text-degraded">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                            <span>
                              <strong>NVIDIA NIM Free Tier Attestation:</strong> NVIDIA NIM hosted
                              free credits are licensed strictly for non-commercial development,
                              research, and prototyping—never production commercial workloads.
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
                              I attest this NVIDIA NIM key will be used strictly for non-commercial
                              development and prototyping.
                            </span>
                          </label>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <Lock className="size-3" />
                          Encrypted with per-record 96-bit IV + AAD binding
                        </span>
                        <Button
                          variant="primary"
                          size="sm"
                          type="submit"
                          disabled={
                            savingCred ||
                            !byokKeyInput.trim() ||
                            (needsComplianceCheckbox && !complianceChecked)
                          }
                        >
                          {savingCred && <Loader2 className="animate-spin" />}
                          Save to Encrypted Vault
                        </Button>
                      </div>
                    </form>
                  )}

                  {credError && (
                    <div className="rounded-md border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed">
                      {credError}
                    </div>
                  )}
                  {credStatus && (
                    <div className="rounded-md border border-verified-border bg-verified-bg px-3 py-2 text-xs text-verified">
                      {credStatus}
                    </div>
                  )}

                  {credentials.length > 0 && (
                    <div className="divide-y divide-border rounded-md border border-border bg-inset text-xs">
                      {credentials.map((cred) => (
                        <div
                          key={cred.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <Badge variant="verified">AES-256-GCM</Badge>
                            <span className="font-medium text-foreground">{cred.provider}</span>
                            <code dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                              {cred.keyHint}
                            </code>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => handleRemoveCredential(cred.provider)}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
