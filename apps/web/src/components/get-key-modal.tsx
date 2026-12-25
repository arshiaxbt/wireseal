'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Plus,
  Shield,
  X,
  Zap,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { useI18n } from '@/lib/i18n/context';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { evaluateRouteHealth, toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal } from './app-providers';
import { CopyButton } from './copy-button';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { TurnstileWidget } from './turnstile-widget';
import { GET_KEY_MODAL_COPY } from './get-key-modal-locales';
import { EASE_OUT } from '@/lib/motion';
import { formatContextLength } from '@/lib/utils';
import {
  formatModelUnlockHint,
  formatProviderName,
  formatProviderShort,
  getModelDirectOAuthStart,
} from '@/lib/catalog-utils';
import {
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
} from '@wireseal/shared/models';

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
  const { locale } = useI18n();
  const copy = GET_KEY_MODAL_COPY[locale] ?? GET_KEY_MODAL_COPY.en;
  const { apiBaseUrl, setLastMintedKey, zdrOnly, setZdrOnly, directory, lastMintedKey } =
    useWireseal();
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
  const [turnstileToken, setTurnstileToken] = React.useState('');
  const [turnstileNonce, setTurnstileNonce] = React.useState(0);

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
  const zdrQuerySuffix = zdrOnly ? '&zdr=1' : '';
  const providerSetupHref = `/keys?provider=${encodeURIComponent(unlockHint.primaryProvider)}&model=${encodeURIComponent(model.id)}${zdrQuerySuffix}`;
  const keysHref = zdrOnly ? '/keys?zdr=1' : '/keys';

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );

  const liveRoutes = React.useMemo(() => {
    const entryOffline = entry.liveAvailable === false || entry.healthState === 'pruned';
    if (entryOffline) return [];
    return model.routes.filter(
      (route) => evaluateRouteHealth(route, { offlineProviders: offlineProviderSet }).live,
    );
  }, [entry.healthState, entry.liveAvailable, model.routes, offlineProviderSet]);

  const liveZdrRoutes = React.useMemo(
    () => liveRoutes.filter((r) => r.privacyPolicy === 'zdr'),
    [liveRoutes],
  );
  const hasLiveZdrRoute = liveZdrRoutes.length > 0;
  const zdrBlockedOnModel = zdrOnly && !hasLiveZdrRoute;
  const effectiveModelId = zdrOnly
    ? model.id.endsWith(':zdr')
      ? model.id
      : `${model.id}:zdr`
    : model.id;
  const connectHref = `/connect?model=${encodeURIComponent(model.id)}${zdrQuerySuffix}`;

  // Compute exact per-model vault + default-on zero-signup readiness when signed in
  const activeVaultProviders = React.useMemo(() => {
    const nowMs = Date.now();
    const set = new Set<string>();
    for (const c of credentials) {
      if (c.expiresAt && Date.parse(c.expiresAt) <= nowMs) continue;
      set.add(c.provider);
    }
    if (!zdrOnly) {
      const disabledSet = new Set<string>(disabledZeroSignupPools);
      for (const poolId of ZERO_SIGNUP_CLOUD_PROVIDER_IDS) {
        if (!disabledSet.has(poolId)) {
          set.add(poolId);
        }
      }
    }
    return set;
  }, [credentials, disabledZeroSignupPools, zdrOnly]);

  const connectedModelRoutes = React.useMemo(
    () =>
      liveRoutes.filter(
        (r) =>
          activeVaultProviders.has(r.provider) && (!zdrOnly || r.privacyPolicy === 'zdr'),
      ),
    [liveRoutes, activeVaultProviders, zdrOnly],
  );

  // Direct OAuth options strictly scoped to zero-registration providers that ACTUALLY serve this model
  const servingOAuthProviders = React.useMemo(() => {
    const seen = new Set<string>();
    const zdrSuffix = zdrOnly ? '&zdr=1' : '';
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
      if (zdrOnly && route.privacyPolicy !== 'zdr') continue;
      if (route.provider in OAUTH_META && !seen.has(route.provider)) {
        const key = route.provider as keyof typeof OAUTH_META;
        const meta = OAUTH_META[key];
        seen.add(key);
        list.push({
          provider: key,
          shortName: meta.shortName,
          label: copy.continueOAuthCta(meta.shortName),
          startPath: `${meta.pathPrefix}?model=${encoded}${zdrSuffix}`,
        });
      }
    }
    return list;
  }, [copy, model.id, model.routes, zdrOnly]);

  const unlinkedServingOAuth = React.useMemo(
    () => servingOAuthProviders.filter((opt) => !activeVaultProviders.has(opt.provider)),
    [servingOAuthProviders, activeVaultProviders],
  );

  const directOAuthStartPath =
    directOAuth && (!zdrOnly || hasLiveZdrRoute)
      ? `${directOAuth.startPath}${zdrOnly ? '&zdr=1' : ''}`
      : null;

  function handleDownloadEnv() {
    const keyValue = mintedKey ?? lastMintedKey ?? 'wsl_live_YOUR_API_KEY';
    const envLines = [
      '# Wireseal Gateway Configuration (OpenAI + Anthropic Dual Protocol)',
      `OPENAI_BASE_URL=${baseUrl}`,
      `OPENAI_API_KEY=${keyValue}`,
      `ANTHROPIC_BASE_URL=${apiBaseUrl}`,
      `ANTHROPIC_AUTH_TOKEN=${keyValue}`,
      `WIRESEAL_MODEL=${effectiveModelId}`,
      `WIRESEAL_ZDR_ONLY=${zdrOnly ? 'true' : 'false'}`,
      '',
    ];
    const blob = new Blob([envLines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wireseal.env';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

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
          zdrOnly,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? copy.errCreateKey);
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
      setError(copy.errNetworkMint);
    } finally {
      setCreating(false);
      setTurnstileNonce((n) => n + 1);
    }
  }

  const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
  const hasLogsNoTrain =
    !hasZdr && model.routes.some((r) => r.privacyPolicy === 'upstream-logs-no-train');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4"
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
        className="relative z-10 max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-border-strong bg-surface-solid p-4 text-foreground shadow-2xl sm:space-y-5 sm:p-6"
      >
        {/* Clean Header */}
        <div className="flex items-start justify-between gap-2 sm:items-center sm:gap-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <BrandIcon
              brandKey={getModelBrandKey(model)}
              size={18}
              className="shrink-0 text-foreground"
            />
            <div className="min-w-0">
              <h2
                id="get-key-modal-title"
                dir="ltr"
                className="truncate text-sm font-semibold"
              >
                {model.name}
              </h2>
              <p
                dir="ltr"
                className="truncate font-mono text-[11px] text-muted-foreground tabular-nums sm:text-xs"
              >
                {ctxLabel} · {model.typicalTokPerSec} t/s · {copy.freeLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.closeModalAria}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:text-foreground instrument-press"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Credentials & Connection Rows */}
        <div className="space-y-4 text-xs">
          {/* Vault Readiness Strip (When Signed In) */}
          {isSignedIn && !loadingKeys && !zdrBlockedOnModel && (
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
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium">
                      <CheckCircle2 className="size-3.5 shrink-0" />
                      <span>
                        {copy.readyViaPrefix}{' '}
                        <span dir="ltr">
                          {connectedModelRoutes
                            .map((r) => formatProviderShort(r.provider))
                            .join(' · ')}
                        </span>
                        {connectedModelRoutes.every((r) =>
                          ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider),
                        )
                          ? copy.zeroSignupNonZdrSuffix
                          : ' ✓'}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px]">{copy.readyBadge}</span>
                  </>
                ) : (
                  <>
                    <span className="font-medium">{copy.connectFreeRoutePrompt}</span>
                    {unlinkedServingOAuth.length === 0 && (
                      <Link
                        href={providerSetupHref}
                        onClick={onClose}
                        className="shrink-0 font-semibold underline underline-offset-4"
                      >
                        {copy.addKeyLink}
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
                      className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border-strong bg-inset px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      <Zap className="size-3 shrink-0 text-verified" />
                      <span className="break-words">
                        {connectedModelRoutes.length > 0
                          ? copy.linkFailoverCta(opt.shortName)
                          : copy.connectOAuthCta(opt.shortName)}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">{copy.apiKeyLabel}</span>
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
                  {mintedKey ? copy.mintAnotherBtn : copy.createKeyBtn}
                </button>
              </div>
            )}

            {/* Persistent ZDR-Only Toggle */}
            <div className={isSignedIn ? 'mt-2 space-y-2' : 'mb-3 space-y-2'}>
              <label
                data-modal-zdr-toggle="true"
                className="inline-flex cursor-pointer flex-wrap items-center gap-2 text-[11px] text-secondary-foreground select-none"
              >
                <input
                  type="checkbox"
                  checked={zdrOnly}
                  onChange={(e) => setZdrOnly(e.target.checked)}
                  className="size-3.5 shrink-0 rounded border-border accent-emerald-600"
                />
                <Shield
                  aria-hidden="true"
                  className={
                    zdrOnly && hasLiveZdrRoute
                      ? 'size-3 shrink-0 text-verified'
                      : zdrOnly && !hasLiveZdrRoute
                        ? 'size-3 shrink-0 text-failed'
                        : 'size-3 shrink-0 text-muted-foreground'
                  }
                />
                <span>
                  {copy.enforceZdrPrefix}{' '}
                  <strong className="font-medium text-foreground">{copy.zdrStrongLabel}</strong>{' '}
                  {copy.enforceZdrSuffix}
                </span>
              </label>

              {zdrBlockedOnModel && (
                <div
                  role="alert"
                  data-modal-zdr-422="true"
                  className="space-y-2 rounded-xl border border-failed-border bg-failed-bg px-3 py-2.5 text-[11px] text-failed"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">{copy.zdrUnavailableTitle}</p>
                      <p className="text-[11px] leading-relaxed text-secondary-foreground">
                        {copy.zdrUnavailableBody}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setZdrOnly(false)}
                      className="cursor-pointer rounded-md border border-border-strong bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      {copy.zdrRelaxBtn}
                    </button>
                    <Link
                      href="/models?zdr=1"
                      onClick={onClose}
                      className="font-medium text-foreground underline underline-offset-4 hover:text-verified"
                    >
                      {copy.zdrBrowseModelsLink}
                    </Link>
                  </div>
                </div>
              )}

              {zdrOnly && !zdrBlockedOnModel && (
                <p
                  data-modal-zdr-online-note="true"
                  className="text-[10.5px] leading-relaxed text-muted-foreground"
                >
                  {copy.zdrOnlineExclusionNote}
                </p>
              )}
            </div>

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
                    className="min-w-0 break-all font-mono text-xs text-verified select-all"
                  >
                    {mintedKey}
                  </code>
                  <CopyButton
                    value={mintedKey}
                    variant="primary"
                    label={copy.copyLabel}
                    copiedLabel={copy.copiedLabel}
                    className="shrink-0"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {copy.shownOnceBeforeLink}{' '}
                  <Link
                    href={connectHref}
                    onClick={onClose}
                    className="text-foreground underline underline-offset-4"
                  >
                    <span dir="ltr">/connect</span>
                  </Link>
                  {copy.shownOnceAfterLink}
                </p>
              </div>
            ) : isSignedIn ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 font-mono text-xs text-secondary-foreground">
                  {loadingKeys ? (
                    <span className="font-sans text-muted-foreground">{copy.loadingKeysVault}</span>
                  ) : existingKeys[0] ? (
                    <span dir="ltr" className="truncate">
                      {existingKeys[0].start}••••••••
                    </span>
                  ) : (
                    <span className="font-sans text-muted-foreground">
                      {copy.clickCreateKeyHint}
                    </span>
                  )}
                </div>
                <Link
                  href={keysHref}
                  onClick={onClose}
                  className="shrink-0 text-[11px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  {copy.manageVault}
                </Link>
              </div>
            ) : servingOAuthProviders.length > 0 && !zdrBlockedOnModel ? (
              <div className="mt-2 flex flex-col gap-2">
                {servingOAuthProviders.map((opt, idx) => (
                  <a
                    key={opt.provider}
                    href={opt.startPath}
                    className={
                      idx === 0
                        ? 'inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-2 text-center text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press'
                        : 'inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-full border border-border-strong bg-surface px-4 py-1.5 text-center text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press'
                    }
                  >
                    <Zap className="size-3.5 shrink-0" />
                    <span className="break-words">{opt.label}</span>
                  </a>
                ))}
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {copy.oneClickExplanation}
                </p>
                <div className="text-[11px] text-muted-foreground">
                  {copy.alreadyHaveAccount}{' '}
                  <Link
                    href={keysHref}
                    onClick={onClose}
                    className="font-medium text-foreground underline underline-offset-4 hover:opacity-85"
                  >
                    {copy.signInWithEmail}
                  </Link>
                </div>
              </div>
            ) : !zdrBlockedOnModel ? (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {copy.usesFreeByokBeforeProvider} {primaryProviderName}{' '}
                  {copy.usesFreeByokAfterProvider}
                </p>
                <Link
                  href={providerSetupHref}
                  onClick={onClose}
                  className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-center text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <KeyRound className="size-3.5 shrink-0" />
                  <span className="break-words">{copy.addFreeProviderKeyCta(primaryProviderName)}</span>
                </Link>
                <div className="text-[11px] text-muted-foreground">
                  {copy.alreadyHaveAccount}{' '}
                  <Link
                    href={keysHref}
                    onClick={onClose}
                    className="font-medium text-foreground underline underline-offset-4 hover:opacity-85"
                  >
                    {copy.signInWithEmail}
                  </Link>
                </div>
              </div>
            ) : null}

            {error && <p className="mt-2 text-[11px] text-failed">{error}</p>}
          </div>

          {/* Model ID & Base URL — Clean Hairline Two-Column Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  {copy.baseUrlLabel}
                </span>
                <CopyButton
                  value={baseUrl}
                  label={copy.copyLabel}
                  copiedLabel={copy.copiedLabel}
                  className="shrink-0"
                />
              </div>
              <div dir="ltr" className="break-all font-mono text-xs text-foreground">
                {baseUrl}
              </div>
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  {copy.modelIdLabel}
                </span>
                {zdrBlockedOnModel ? (
                  <button
                    type="button"
                    disabled
                    data-copy-model-disabled="true"
                    aria-disabled="true"
                    className="inline-flex shrink-0 cursor-not-allowed items-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground opacity-45"
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>{copy.copyLabel}</span>
                  </button>
                ) : (
                  <CopyButton
                    value={effectiveModelId}
                    label={copy.copyLabel}
                    copiedLabel={copy.copiedLabel}
                    className="shrink-0"
                  />
                )}
              </div>
              <div
                dir="ltr"
                data-modal-effective-model-id="true"
                className={
                  zdrBlockedOnModel
                    ? 'break-all font-mono text-xs text-muted-foreground line-through'
                    : 'break-all font-mono text-xs text-foreground'
                }
              >
                {effectiveModelId}
              </div>
            </div>
          </div>

          {/* Friendly Free Access Summary */}
          {isSignedIn ? (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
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
                  {copy.oneClickShort}
                  <ArrowRight className="size-3 rtl:rotate-180" />
                </a>
              ) : (
                <Link
                  href={providerSetupHref}
                  onClick={onClose}
                  className="mt-0.5 shrink-0 whitespace-nowrap rounded-lg border border-border-strong bg-inset px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  {copy.setupArrow}
                </Link>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-[11px] text-muted-foreground">
              {zdrOnly ? (
                <span
                  data-modal-zdr-badge={hasLiveZdrRoute ? 'active' : 'blocked'}
                  className={
                    hasLiveZdrRoute
                      ? 'flex items-center gap-1.5 font-medium text-verified'
                      : 'flex items-center gap-1.5 font-medium text-failed'
                  }
                >
                  <Shield className="size-3 shrink-0" />
                  {hasLiveZdrRoute ? copy.zdrActiveBadge : copy.zdrUnavailableTitle}
                </span>
              ) : (
                <span
                  data-modal-zdr-badge="neutral"
                  className="flex items-center gap-1.5 font-medium text-secondary-foreground"
                >
                  <Shield className="size-3 shrink-0 text-muted-foreground" />
                  {hasZdr
                    ? copy.zdrCapableNeutralBadge
                    : hasLogsNoTrain
                      ? copy.logsNoTrainBadge
                      : copy.nonZdrTrainsBadge}
                </span>
              )}
              <span dir="ltr" className="break-words font-mono text-[10.5px]">
                {model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')} ·{' '}
                {copy.resetPrefix} {model.resetSchedule}
              </span>
            </div>
          )}
        </div>

        {/* Crisp Responsive Footer */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3 text-xs">
          <span className="font-mono text-[11px] text-verified">{copy.footerSealed}</span>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-modal-download-env="true"
              onClick={handleDownloadEnv}
              className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-muted-foreground hover:text-foreground instrument-press"
            >
              <Download className="size-3" aria-hidden="true" />
              <span>{copy.downloadEnvBtn}</span>
            </button>
            <Link
              href={connectHref}
              onClick={onClose}
              className="whitespace-nowrap text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {copy.footerConnectLink}
            </Link>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
