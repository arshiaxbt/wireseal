'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  Shield,
  X,
  Zap,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { useWireseal } from './app-providers';
import { TrustRing } from './trust-ring';
import { CopyButton } from './copy-button';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { TurnstileWidget } from './turnstile-widget';
import { EASE_OUT } from '@/lib/motion';
import {
  formatContextLength,
  formatModelUnlockHint,
  formatProviderName,
  formatProviderShort,
  getModelDirectOAuthStart,
  getPublicApiBaseUrl,
} from '@/lib/utils';

interface ModalKeySummary {
  readonly id: string;
  readonly name: string;
  readonly start: string;
}

interface ModalCredentialSummary {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly expiresAt?: string | null;
}

export function GetKeyModal() {
  const { keyModalModel, closeKeyModal } = useWireseal();
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {keyModalModel && (
        <GetKeyModalDialog
          key="get-key-modal"
          entry={keyModalModel}
          onClose={closeKeyModal}
          reduceMotion={reduceMotion}
        />
      )}
    </AnimatePresence>
  );
}

function GetKeyModalDialog({
  entry,
  onClose,
  reduceMotion,
}: {
  readonly entry: EnrichedModelEntry;
  readonly onClose: () => void;
  readonly reduceMotion: boolean | null;
}) {
  const { data: session } = useSession();
  const { setLastMintedKey, zdrOnly } = useWireseal();
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, true);

  const [existingKeys, setExistingKeys] = React.useState<ModalKeySummary[]>([]);
  const [credentials, setCredentials] = React.useState<ModalCredentialSummary[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [mintedKey, setMintedKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [modalZdrOnly, setModalZdrOnly] = React.useState<boolean>(zdrOnly);
  const [turnstileToken, setTurnstileToken] = React.useState('');
  const [turnstileNonce, setTurnstileNonce] = React.useState(0);

  React.useEffect(() => {
    setModalZdrOnly(zdrOnly);
  }, [zdrOnly, entry.model.id]);

  const isSignedIn = Boolean(session?.user);
  const baseUrl = `${getPublicApiBaseUrl()}/v1`;

  React.useEffect(() => {
    setMintedKey(null);
    setError(null);
    if (!isSignedIn) {
      setExistingKeys([]);
      setCredentials([]);
      return;
    }

    let cancelled = false;
    setLoadingKeys(true);
    void Promise.all([
      fetch('/api/keys').then(async (res) =>
        res.ok ? ((await res.json()) as { keys?: ModalKeySummary[] }) : { keys: [] },
      ),
      fetch('/api/credentials').then(async (res) =>
        res.ok
          ? ((await res.json()) as { credentials?: ModalCredentialSummary[] })
          : { credentials: [] },
      ),
    ])
      .then(([keysData, credsData]) => {
        if (cancelled) return;
        if (Array.isArray(keysData.keys)) {
          setExistingKeys(keysData.keys);
        }
        if (Array.isArray(credsData.credentials)) {
          setCredentials(credsData.credentials);
        }
      })
      .catch(() => {
        // Ignore silent load errors
      })
      .finally(() => {
        if (!cancelled) setLoadingKeys(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry.model.id, isSignedIn]);

  const { model } = entry;
  const ctxLabel = formatContextLength(model.contextLength);
  const ringSubLabel = !entry.liveAvailable
    ? 'offline'
    : entry.trustScore
      ? `${entry.trustScore.total}/100`
      : entry.passive.p50TtftMs !== null
        ? `${Math.round(entry.passive.p50TtftMs)}ms`
        : `${entry.passive.observedCalls24h} calls`;
  const unlockHint = formatModelUnlockHint(model);
  const directOAuth = getModelDirectOAuthStart(model);
  const primaryProviderName = formatProviderName(unlockHint.primaryProvider);
  const providerSetupHref = `/keys?provider=${encodeURIComponent(unlockHint.primaryProvider)}&model=${encodeURIComponent(model.id)}`;

  // Compute exact per-model vault readiness when signed in
  const activeVaultProviders = React.useMemo(() => {
    const nowMs = Date.now();
    const set = new Set<string>();
    for (const c of credentials) {
      if (c.expiresAt && Date.parse(c.expiresAt) <= nowMs) continue;
      set.add(c.provider);
    }
    return set;
  }, [credentials]);

  const connectedModelRoutes = React.useMemo(
    () => model.routes.filter((r) => activeVaultProviders.has(r.provider)),
    [model.routes, activeVaultProviders],
  );

  // Direct OAuth options strictly scoped to providers that ACTUALLY serve this model
  const servingOAuthProviders = React.useMemo(() => {
    const seen = new Set<string>();
    const zdrSuffix = modalZdrOnly ? '&zdr=1' : '';
    const list: Array<{
      readonly provider: 'openrouter' | 'pollinations-byop';
      readonly shortName: string;
      readonly label: string;
      readonly startPath: string;
    }> = [];
    const sorted = [...model.routes].sort((a, b) => a.priority - b.priority);
    for (const route of sorted) {
      if (
        (route.provider === 'openrouter' || route.provider === 'pollinations-byop') &&
        !seen.has(route.provider)
      ) {
        seen.add(route.provider);
        const encoded = encodeURIComponent(model.id);
        list.push(
          route.provider === 'openrouter'
            ? {
                provider: 'openrouter',
                shortName: 'OpenRouter',
                label: 'Continue Free via OpenRouter (1-Click)',
                startPath: `/api/oauth/openrouter/start?model=${encoded}${zdrSuffix}`,
              }
            : {
                provider: 'pollinations-byop',
                shortName: 'Pollinations',
                label: 'Continue Free via Pollinations (1-Click)',
                startPath: `/api/oauth/pollinations/start?model=${encoded}${zdrSuffix}`,
              },
        );
      }
    }
    return list;
  }, [model.id, model.routes, modalZdrOnly]);

  const unlinkedServingOAuth = React.useMemo(
    () => servingOAuthProviders.filter((opt) => !activeVaultProviders.has(opt.provider)),
    [servingOAuthProviders, activeVaultProviders],
  );

  const directOAuthStartPath = directOAuth
    ? `${directOAuth.startPath}${modalZdrOnly ? '&zdr=1' : ''}`
    : null;

  async function handleInstantMint() {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name: `${model.name.slice(0, 28)} Key`,
          zdrOnly: modalZdrOnly,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? 'Could not create API key right now.');
        return;
      }
      const created = (await res.json()) as {
        id: string;
        name: string;
        start: string;
        plaintextKey: string;
      };
      setMintedKey(created.plaintextKey);
      // Store strictly in RAM context so /connect pre-fills snippets immediately (NEVER localStorage)
      setLastMintedKey(created.plaintextKey);
      setExistingKeys((prev) => [
        { id: created.id, name: created.name, start: created.start },
        ...prev,
      ]);
    } catch {
      setError('Network error while minting API key.');
    } finally {
      setCreating(false);
      setTurnstileNonce((n) => n + 1);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="get-key-modal-title"
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{
          opacity: 1,
          transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
        }}
        exit={{
          opacity: 0,
          transition: { duration: reduceMotion ? 0.06 : 0.13, ease: EASE_OUT },
        }}
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
      />

      <motion.div
        ref={dialogRef}
        initial={
          reduceMotion
            ? { opacity: 0 }
            : { opacity: 0, transform: 'scale(0.96) translateY(8px)' }
        }
        animate={{
          opacity: 1,
          transform: 'scale(1) translateY(0px)',
          transition: { duration: reduceMotion ? 0.1 : 0.21, ease: EASE_OUT },
        }}
        exit={
          reduceMotion
            ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
            : {
                opacity: 0,
                transform: 'scale(0.96) translateY(8px)',
                transition: { duration: 0.15, ease: EASE_OUT },
              }
        }
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-border-strong bg-surface-solid p-5 text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <TrustRing
              score={entry.trustScore?.total ?? null}
              verificationState={entry.verificationState}
              liveAvailable={entry.liveAvailable}
              subLabel={ringSubLabel}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <BrandIcon
                  brandKey={getModelBrandKey(model)}
                  size={15}
                  className="text-foreground/85"
                />
                <h2 id="get-key-modal-title" className="truncate text-sm font-semibold">
                  {model.name}
                </h2>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {model.bestFor} · {ctxLabel} · $0
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Credentials & Connection Rows */}
        <div className="space-y-2.5 text-xs">
          {/* Vault Readiness Strip (When Signed In) */}
          {isSignedIn && !loadingKeys && (
            <div className="space-y-1.5">
              <div
                className={
                  connectedModelRoutes.length > 0
                    ? 'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-verified-border bg-verified-bg px-3 py-2 text-[11px] text-verified'
                    : 'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-degraded-border bg-degraded-bg px-3 py-2 text-[11px] text-degraded'
                }
              >
                {connectedModelRoutes.length > 0 ? (
                  <>
                    <span className="flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="size-3.5 shrink-0" />
                      Connected via{' '}
                      {connectedModelRoutes.map((r) => formatProviderShort(r.provider)).join(' · ')}{' '}
                      ✓
                    </span>
                    <span className="font-mono text-[10px]">Ready</span>
                  </>
                ) : (
                  <>
                    <span className="font-medium">
                      Connect a free route to call this model
                    </span>
                    {unlinkedServingOAuth.length === 0 && (
                      <Link
                        href={providerSetupHref}
                        onClick={onClose}
                        className="shrink-0 font-semibold underline underline-offset-4"
                      >
                        Add Key →
                      </Link>
                    )}
                  </>
                )}
              </div>

              {unlinkedServingOAuth.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {unlinkedServingOAuth.map((opt) => (
                    <a
                      key={opt.provider}
                      href={opt.startPath}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-strong bg-inset px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      <Zap className="size-3 shrink-0 text-verified" />
                      <span>
                        {connectedModelRoutes.length > 0
                          ? `Link ${opt.shortName} failover (1-Click) →`
                          : `Connect ${opt.shortName} (1-Click) →`}
                      </span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Free API Key Block */}
          <div className="rounded-xl border border-border bg-inset p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Free API Key
              </span>
              {isSignedIn && (
                <button
                  type="button"
                  onClick={handleInstantMint}
                  disabled={creating}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                >
                  {creating ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Plus className="size-3" />
                  )}
                  {mintedKey ? 'Mint Another' : 'Create Key'}
                </button>
              )}
            </div>

            {(isSignedIn || servingOAuthProviders.length > 0) && (
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[11px] text-secondary-foreground select-none">
                <input
                  type="checkbox"
                  checked={modalZdrOnly}
                  onChange={(e) => setModalZdrOnly(e.target.checked)}
                  className="size-3.5 rounded border-border accent-emerald-600"
                />
                <Shield className="size-3 shrink-0 text-verified" />
                <span>
                  Enforce <strong className="font-medium text-foreground">ZDR-Only</strong>{' '}
                  (no-training routes only)
                </span>
              </label>
            )}

            {isSignedIn && (
              <TurnstileWidget
                onToken={setTurnstileToken}
                resetNonce={turnstileNonce}
                className="mt-2"
              />
            )}

            {mintedKey ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <code
                    dir="ltr"
                    className="truncate font-mono text-xs text-verified select-all"
                  >
                    {mintedKey}
                  </code>
                  <CopyButton
                    value={mintedKey}
                    label="Copy"
                    copiedLabel="Copied"
                    className="shrink-0 border-transparent bg-primary text-primary-foreground hover:opacity-90"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Shown once. Stored as SHA-256 only · auto-filled in{' '}
                  <Link
                    href={`/connect?model=${encodeURIComponent(model.id)}`}
                    onClick={onClose}
                    className="text-foreground underline underline-offset-4"
                  >
                    /connect
                  </Link>
                  .
                </p>
              </div>
            ) : isSignedIn ? (
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="min-w-0 font-mono text-xs text-secondary-foreground">
                  {loadingKeys ? (
                    <span className="text-muted-foreground">Loading keys &amp; vault...</span>
                  ) : existingKeys[0] ? (
                    <span dir="ltr" className="truncate">
                      {existingKeys[0].start}••••••••
                    </span>
                  ) : (
                    <span className="font-sans text-muted-foreground">
                      Click Create Key to mint instantly.
                    </span>
                  )}
                </div>
                <Link
                  href="/keys"
                  onClick={onClose}
                  className="shrink-0 text-[11px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  Manage Vault
                </Link>
              </div>
            ) : servingOAuthProviders.length > 0 ? (
              <div className="mt-2 flex flex-col gap-2">
                {servingOAuthProviders.map((opt, idx) => (
                  <a
                    key={opt.provider}
                    href={opt.startPath}
                    className={
                      idx === 0
                        ? 'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press'
                        : 'inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press'
                    }
                  >
                    <Zap className="size-3.5 shrink-0" />
                    <span className="truncate">{opt.label} →</span>
                  </a>
                ))}
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  1 click signs you in, connects your free provider, and mints your{' '}
                  <code className="text-foreground">wsl_live_</code> key. Zero card.
                </p>
                <div className="text-[11px] text-muted-foreground">
                  Already have an account?{' '}
                  <Link
                    href="/keys"
                    onClick={onClose}
                    className="font-medium text-foreground underline underline-offset-4 hover:opacity-85"
                  >
                    Sign in with Email
                  </Link>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  <strong className="font-medium text-foreground">
                    Free {primaryProviderName} key · Zero Card.
                  </strong>{' '}
                  Served exclusively by{' '}
                  {model.routes.map((r) => formatProviderName(r.provider)).join(' & ')} — save your
                  free key once in /keys (AES-256-GCM) or pass{' '}
                  <code className="text-foreground">X-Provider-Key</code>.
                </p>
                <Link
                  href={providerSetupHref}
                  onClick={onClose}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <KeyRound className="size-3.5 shrink-0" />
                  Add Free {primaryProviderName} Key →
                </Link>
                <div className="text-[11px] text-muted-foreground">
                  Already have an account?{' '}
                  <Link
                    href="/keys"
                    onClick={onClose}
                    className="font-medium text-foreground underline underline-offset-4 hover:opacity-85"
                  >
                    Sign in with Email
                  </Link>
                </div>
              </div>
            )}

            {error && <p className="mt-2 text-[11px] text-failed">{error}</p>}
          </div>

          {/* Model ID */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-inset p-3">
            <div className="min-w-0">
              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Model ID
              </div>
              <div dir="ltr" className="mt-0.5 truncate font-mono text-xs text-foreground">
                {model.id}
              </div>
            </div>
            <CopyButton value={model.id} label="Copy" copiedLabel="Copied" className="shrink-0" />
          </div>

          {/* Base URL */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-inset p-3">
            <div className="min-w-0">
              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Base URL
              </div>
              <div dir="ltr" className="mt-0.5 truncate font-mono text-xs text-foreground">
                {baseUrl}
              </div>
            </div>
            <CopyButton value={baseUrl} label="Copy" copiedLabel="Copied" className="shrink-0" />
          </div>

          {/* Friendly Free Access Summary — avoid duplicating signed-out 1-Click OAuth CTA */}
          {isSignedIn ? (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                  <Zap className="size-3 shrink-0 text-verified" />
                  <span className="truncate">{unlockHint.headline}</span>
                </div>
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {unlockHint.detail}
                </p>
              </div>
              {directOAuthStartPath ? (
                <a
                  href={directOAuthStartPath}
                  className="mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-border-strong bg-inset px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  1-Click
                  <ArrowRight className="size-3" />
                </a>
              ) : (
                <Link
                  href={providerSetupHref}
                  onClick={onClose}
                  className="mt-0.5 shrink-0 whitespace-nowrap rounded-lg border border-border-strong bg-inset px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  Setup →
                </Link>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <Shield className="size-3 shrink-0 text-verified" />
                {model.routes.some((r) => r.privacyPolicy === 'zdr')
                  ? 'ZDR No-Training Route'
                  : 'Upstream Free Tier'}
              </span>
              <span className="font-mono text-[10.5px]">
                {model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')} · Reset:{' '}
                {model.resetSchedule}
              </span>
            </div>
          )}
        </div>

        {/* Crisp Responsive Footer (wraps cleanly at 375px) */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-1 text-xs">
          <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-verified">
            Ed25519 Sealed · 0% Swap
          </span>
          <Link
            href={`/connect?model=${encodeURIComponent(model.id)}`}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {'Python · Cursor · Claude Guide\u00A0→'}
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
