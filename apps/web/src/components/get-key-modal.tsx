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
import { CopyButton } from './copy-button';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { TurnstileWidget } from './turnstile-widget';
import { EASE_OUT } from '@/lib/motion';
import { formatContextLength } from '@/lib/utils';
import { formatModelUnlockHint, formatProviderName, formatProviderShort, getModelDirectOAuthStart } from '@/lib/catalog-utils';
import { ZERO_SIGNUP_CLOUD_PROVIDER_IDS, ZERO_SIGNUP_CLOUD_PROVIDER_SET, type UpstreamProviderId } from '@wireseal/shared/models';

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
  const { apiBaseUrl, setLastMintedKey, zdrOnly } = useWireseal();
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, true);

  const [existingKeys, setExistingKeys] = React.useState<ModalKeySummary[]>([]);
  const [credentials, setCredentials] = React.useState<ModalCredentialSummary[]>([]);
  const [disabledZeroSignupPools, setDisabledZeroSignupPools] = React.useState<
    readonly UpstreamProviderId[]
  >([]);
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
  const baseUrl = `${apiBaseUrl}/v1`;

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
      fetch('/api/account/pool-preferences')
        .then(async (res) =>
          res.ok
            ? ((await res.json()) as { disabledZeroSignupPools?: UpstreamProviderId[] })
            : { disabledZeroSignupPools: [] },
        )
        .catch(() => ({ disabledZeroSignupPools: [] })),
    ])
      .then(([keysData, credsData, prefsData]) => {
        if (cancelled) return;
        if (Array.isArray(keysData.keys)) {
          setExistingKeys(keysData.keys);
        }
        if (Array.isArray(credsData.credentials)) {
          setCredentials(credsData.credentials);
        }
        if (Array.isArray(prefsData.disabledZeroSignupPools)) {
          setDisabledZeroSignupPools(prefsData.disabledZeroSignupPools);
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
  const unlockHint = formatModelUnlockHint(model);
  const directOAuth = getModelDirectOAuthStart(model);
  const primaryProviderName = formatProviderName(unlockHint.primaryProvider);
  const providerSetupHref = `/keys?provider=${encodeURIComponent(unlockHint.primaryProvider)}&model=${encodeURIComponent(model.id)}`;

  // Compute exact per-model vault + default-on zero-signup readiness when signed in
  const activeVaultProviders = React.useMemo(() => {
    const nowMs = Date.now();
    const set = new Set<string>();
    for (const c of credentials) {
      if (c.expiresAt && Date.parse(c.expiresAt) <= nowMs) continue;
      set.add(c.provider);
    }
    if (!modalZdrOnly) {
      const disabledSet = new Set<string>(disabledZeroSignupPools);
      for (const poolId of ZERO_SIGNUP_CLOUD_PROVIDER_IDS) {
        if (!disabledSet.has(poolId)) {
          set.add(poolId);
        }
      }
    }
    return set;
  }, [credentials, disabledZeroSignupPools, modalZdrOnly]);

  const connectedModelRoutes = React.useMemo(
    () =>
      model.routes.filter(
        (r) =>
          activeVaultProviders.has(r.provider) &&
          (!modalZdrOnly || r.privacyPolicy === 'zdr'),
      ),
    [model.routes, activeVaultProviders, modalZdrOnly],
  );

  // Direct OAuth options strictly scoped to zero-registration providers that ACTUALLY serve this model
  const servingOAuthProviders = React.useMemo(() => {
    const seen = new Set<string>();
    const zdrSuffix = modalZdrOnly ? '&zdr=1' : '';
    const encoded = encodeURIComponent(model.id);
    const list: Array<{
      readonly provider: 'openrouter' | 'kilo-gateway' | 'bazaarlink' | 'orcarouter';
      readonly shortName: string;
      readonly label: string;
      readonly startPath: string;
    }> = [];
    const OAUTH_META: Readonly<
      Record<
        'openrouter' | 'kilo-gateway' | 'bazaarlink' | 'orcarouter',
        { readonly shortName: string; readonly pathPrefix: string }
      >
    > = {
      openrouter: { shortName: 'OpenRouter', pathPrefix: '/api/oauth/openrouter/start' },
      'kilo-gateway': { shortName: 'Kilo Gateway', pathPrefix: '/api/oauth/kilo/start' },
      bazaarlink: { shortName: 'BazaarLink', pathPrefix: '/api/oauth/bazaarlink/start' },
      orcarouter: { shortName: 'OrcaRouter', pathPrefix: '/api/oauth/orcarouter/start' },
    };
    const sorted = [...model.routes].sort((a, b) => a.priority - b.priority);
    for (const route of sorted) {
      if (route.provider in OAUTH_META && !seen.has(route.provider)) {
        const key = route.provider as keyof typeof OAUTH_META;
        const meta = OAUTH_META[key];
        seen.add(key);
        list.push({
          provider: key,
          shortName: meta.shortName,
          label: `Continue Free via ${meta.shortName} (1-Click)`,
          startPath: `${meta.pathPrefix}?model=${encoded}${zdrSuffix}`,
        });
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
        className="relative z-10 w-full max-w-lg space-y-5 rounded-2xl border border-border-strong bg-surface-solid p-6 text-foreground shadow-2xl"
      >
        {/* Clean Header (Zero fake /100 ring clutter) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandIcon
              brandKey={getModelBrandKey(model)}
              size={18}
              className="shrink-0 text-foreground"
            />
            <div className="min-w-0">
              <h2 id="get-key-modal-title" className="truncate text-sm font-semibold">
                {model.name}
              </h2>
              <p className="truncate font-mono text-xs text-muted-foreground tabular-nums">
                {ctxLabel} · {model.typicalTokPerSec} t/s · Free
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:text-foreground instrument-press"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Credentials & Connection Rows (Clean hairlines — zero nested muddy gray boxes!) */}
        <div className="space-y-4 text-xs">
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
                      Ready via{' '}
                      {connectedModelRoutes.map((r) => formatProviderShort(r.provider)).join(' · ')}
                      {connectedModelRoutes.every((r) =>
                        ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider),
                      )
                        ? ' (Zero-Signup · Non-ZDR)'
                        : ' ✓'}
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
          <div className="border-y border-border py-4">
            {isSignedIn && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">API Key</span>
                <button
                  type="button"
                  onClick={handleInstantMint}
                  disabled={creating}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                >
                  {creating ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Plus className="size-3" />
                  )}
                  {mintedKey ? 'Mint Another' : 'Create Key'}
                </button>
              </div>
            )}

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
                    variant="primary"
                    label="Copy"
                    copiedLabel="Copied"
                    className="shrink-0"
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
                        ? 'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press'
                        : 'inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-border-strong bg-surface px-4 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press'
                    }
                  >
                    <Zap className="size-3.5 shrink-0" />
                    <span className="truncate">{opt.label}</span>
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
              <div className="flex flex-col gap-2">
                <p className="text-[11px] text-muted-foreground">
                  Uses your free {primaryProviderName} key (encrypted vault or{' '}
                  <code className="text-foreground">X-Provider-Key</code>).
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

          {/* Model ID & Base URL — Clean Hairline Two-Column Grid (Zero Truncation, Zero Gray Boxes) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  Base URL
                </span>
                <CopyButton value={baseUrl} label="Copy" copiedLabel="Copied" className="shrink-0" />
              </div>
              <div dir="ltr" className="break-all font-mono text-xs text-foreground">
                {baseUrl}
              </div>
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  Model ID
                </span>
                <CopyButton value={model.id} label="Copy" copiedLabel="Copied" className="shrink-0" />
              </div>
              <div dir="ltr" className="break-all font-mono text-xs text-foreground">
                {model.id}
              </div>
            </div>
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
              {(() => {
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const hasLogsNoTrain =
                  !hasZdr && model.routes.some((r) => r.privacyPolicy === 'upstream-logs-no-train');
                return (
                  <span
                    className={
                      hasZdr
                        ? 'flex items-center gap-1.5 font-medium text-verified'
                        : hasLogsNoTrain
                          ? 'flex items-center gap-1.5 font-medium text-secondary-foreground'
                          : 'flex items-center gap-1.5 font-medium text-degraded'
                    }
                  >
                    <Shield className="size-3 shrink-0" />
                    {hasZdr
                      ? 'ZDR No-Training Route'
                      : hasLogsNoTrain
                        ? 'Logs · No Train Route'
                        : 'Non-ZDR / Trains'}
                  </span>
                );
              })()}
              <span className="font-mono text-[10.5px]">
                {model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')} · Reset:{' '}
                {model.resetSchedule}
              </span>
            </div>
          )}
        </div>

        {/* Crisp Responsive Footer (Universal, zero forced Claude Code copy) */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border pt-3 text-xs">
          <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-verified">
            Ed25519 Sealed · 0% Swap
          </span>
          <Link
            href={`/connect?model=${encodeURIComponent(model.id)}`}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Any App · Python · JS · cURL
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
