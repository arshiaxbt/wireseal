'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { Accordion, OverlayPresence, type OverlayProps } from './animated-panels';
import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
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
import { useKeyPing } from '@/hooks/use-key-ping';
import { ActivationEvidence, ActivationWait } from './activation-evidence';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { formatMessage } from '@/lib/i18n';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { isSyntheticAccountEmail } from '@/lib/synthetic-email';
import { trackFunnelEvent } from '@/lib/analytics';
import { isKeyCreationReply } from '@/lib/key-mint-reply';
import { getLiveModelRoutes, toOfflineProviderSet } from '@/lib/live-availability';
import { useWireseal, type KeyModalTarget } from './app-providers';
import { CopyButton } from './copy-button';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { TurnstileWidget } from './turnstile-widget';
import { EASE_OUT, fadeMotion } from '@/lib/motion';
import { formatContextLength } from '@/lib/utils';
import { formatModelUnlockHint, formatProviderShort } from '@/lib/catalog-utils';
import {
  parseModelSlugModifiers,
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

export function GetKeyModal({ onPresenceChange }: OverlayProps = {}) {
  const { keyModalModel, closeKeyModal } = useWireseal();
  const reduceMotion = useReducedMotion();

  return (
    <OverlayPresence onPresenceChange={onPresenceChange}>
      {keyModalModel && (
        <GetKeyModalDialog
          key={keyModalModel.requestedModelId ?? keyModalModel.model.id}
          entry={keyModalModel}
          onClose={closeKeyModal}
          reduceMotion={reduceMotion}
        />
      )}
    </OverlayPresence>
  );
}

function GetKeyModalDialog({
  entry,
  onClose,
  reduceMotion,
}: {
  readonly entry: KeyModalTarget;
  readonly onClose: () => void;
  readonly reduceMotion: boolean | null;
}) {
  const { data: session, isPending: sessionPending, refetch: refetchSession } = useSession();
  const { t, dir, locale } = useI18n();
  const copy = t.getKeyModal;
  const {
    apiBaseUrl,
    turnstileSiteKey,
    setLastMintedKey,
    zdrOnly: preferredZdr,
    setZdrOnly,
    directory,
    lastMintedKey,
  } = useWireseal();
  const zdrOnly = Boolean(preferredZdr || entry.requireZdr);
  const mintRef = React.useRef<AbortController | null>(null);
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, true);

  const [existingKeys, setExistingKeys] = React.useState<ModalKeySummary[]>([]);
  const [credentials, setCredentials] = React.useState<ModalCredentialSummary[]>([]);
  const [disabledZeroSignupPools, setDisabledZeroSignupPools] = React.useState<
    readonly UpstreamProviderId[]
  >([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [mintIntent, setMintIntent] = React.useState(false);
  const [mintedKey, setMintedKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Extract<keyof typeof copy, `err${string}`> | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState('');
  const [turnstileNonce, setTurnstileNonce] = React.useState(0);

  const [verifiedEmailUserId, setVerifiedEmailUserId] = React.useState<string | null>(null);

  const owner = session?.user?.id ?? null;
  const previousOwner = React.useRef(owner);
  const isSignedIn = Boolean(owner);
  const sessionLooksSynthetic = Boolean(
    isSignedIn && session?.user?.email && isSyntheticAccountEmail(session.user.email),
  );
  const needsEmailVerification = Boolean(
    sessionLooksSynthetic && verifiedEmailUserId !== owner,
  );
  const accountCopy = getAccountCopy(locale);
  const baseUrl = `${apiBaseUrl}/v1`;
  const hasTurnstileSiteKey = Boolean(
    (turnstileSiteKey || process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim(),
  );

  const modalResetKey = `${entry.model.id}|${owner ?? ''}`;
  const [prevModalResetKey, setPrevModalResetKey] = React.useState(modalResetKey);
  if (prevModalResetKey !== modalResetKey) {
    setPrevModalResetKey(modalResetKey);
    setMintedKey(null);
    setCreating(false);
    setMintIntent(false);
    setTurnstileToken('');
    setError(null);
    setExistingKeys([]);
    setCredentials([]);
    setDisabledZeroSignupPools([]);
    setLoadingKeys(Boolean(owner));
  }

  React.useEffect(() => {
    if (previousOwner.current && owner !== previousOwner.current) setLastMintedKey(null);
    previousOwner.current = owner;
    if (!owner) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setLoadingKeys(false);
    }, 8_000);
    const read = async <T,>(url: string, apply: (data: T) => void) => {
      try {
        const res = await fetch(url, { signal: controller.signal, redirect: 'manual', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json() as T;
        if (!controller.signal.aborted) apply(data);
      } catch {
        // Each panel loads independently so unavailable preferences cannot hide existing keys.
      }
    };
    void Promise.all([
      read<{ keys?: ModalKeySummary[] }>('/api/keys', ({ keys }) => {
        if (Array.isArray(keys)) setExistingKeys(keys);
      }),
      read<{ credentials?: ModalCredentialSummary[] }>('/api/credentials', ({ credentials }) => {
        if (Array.isArray(credentials)) setCredentials(credentials);
      }),
      read<{ disabledZeroSignupPools?: UpstreamProviderId[] }>('/api/account/pool-preferences', (prefs) => {
        if (Array.isArray(prefs.disabledZeroSignupPools)) setDisabledZeroSignupPools(prefs.disabledZeroSignupPools);
      }),
    ]).finally(() => {
      clearTimeout(timeout);
      if (!controller.signal.aborted) setLoadingKeys(false);
    });

    return () => {
      clearTimeout(timeout);
      controller.abort();
      mintRef.current?.abort();
      mintRef.current = null;
    };
  }, [entry.model.id, owner, setLastMintedKey]);

  React.useEffect(() => {
    if (!sessionLooksSynthetic || !owner || verifiedEmailUserId === owner) return;
    const controller = new AbortController();
    void fetch('/api/account/identities', {
      signal: controller.signal,
      redirect: 'manual',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok || controller.signal.aborted) return;
        const data = (await res.json().catch(() => null)) as {
          isSyntheticEmail?: boolean;
        } | null;
        if (!controller.signal.aborted && data && data.isSyntheticEmail === false) {
          setVerifiedEmailUserId(owner);
          if (typeof refetchSession === 'function') {
            void refetchSession({ query: { disableCookieCache: true } });
          }
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [owner, refetchSession, sessionLooksSynthetic, verifiedEmailUserId]);

  const { model } = entry;
  const ctxLabel = formatContextLength(model.contextLength);
  const unlockHint = formatModelUnlockHint(model);
  const requestedModelId = entry.requestedModelId || model.id;
  const effectiveModelId = zdrOnly && !requestedModelId.split(',').some(id => parseModelSlugModifiers(id).modifiers.zdr)
    ? requestedModelId + ':zdr' : requestedModelId;
  const setupSuffix = `${zdrOnly ? '&zdr=1' : ''}${entry.client ? `&client=${entry.client}` : ''}`;
  const keysHref = localizePath(`/keys?model=${encodeURIComponent(requestedModelId)}${setupSuffix}`, locale);

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );

  const liveRoutes = React.useMemo(
    () => getLiveModelRoutes(entry, offlineProviderSet),
    [entry, offlineProviderSet],
  );

  const liveZdrRoutes = React.useMemo(
    () => liveRoutes.filter((r) => r.privacyPolicy === 'zdr'),
    [liveRoutes],
  );
  const effectivePrimaryProvider = React.useMemo(
    () =>
      [...(zdrOnly ? liveZdrRoutes : liveRoutes)].sort((a, b) => a.priority - b.priority)[0]
        ?.provider ?? unlockHint.primaryProvider,
    [liveRoutes, liveZdrRoutes, unlockHint.primaryProvider, zdrOnly],
  );
  const primaryProviderName = formatProviderShort(effectivePrimaryProvider);
  const providerSetupHref = localizePath(
    `/keys?provider=${encodeURIComponent(effectivePrimaryProvider)}&model=${encodeURIComponent(requestedModelId)}${setupSuffix}`,
    locale,
  );
  const hasLiveZdrRoute = liveZdrRoutes.length > 0;
  const zdrBlockedOnModel = zdrOnly && !hasLiveZdrRoute;
  const connectHref = localizePath(
    `/connect?model=${encodeURIComponent(requestedModelId)}${setupSuffix}`,
    locale,
  );
  const { pingState, pinging, runPing, resetPing, mediaNote } = useKeyPing({
    currentKey: mintedKey, owner, strictTest: zdrOnly, firstModel: effectiveModelId,
    jwks: directory.jwks, apiBaseUrl, errPingFailed: t.proofDrawer.liveFailed,
    errPingNetwork: t.extras.connect.networkError,
  });

  const [mountNowMs] = React.useState<number>(() => Date.now());
  const activeVaultProviders = React.useMemo(() => {
    const set = new Set<string>();
    for (const c of credentials) {
      if (c.expiresAt && Date.parse(c.expiresAt) <= mountNowMs) continue;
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
  }, [credentials, disabledZeroSignupPools, mountNowMs, zdrOnly]);

  const connectedModelRoutes = React.useMemo(
    () =>
      liveRoutes.filter(
        (r) => activeVaultProviders.has(r.provider) && (!zdrOnly || r.privacyPolicy === 'zdr'),
      ),
    [liveRoutes, activeVaultProviders, zdrOnly],
  );

  // Direct OAuth options strictly filtered through LIVE routes so offline OAuth providers are never offered
  const servingOAuthProviders = React.useMemo(() => {
    const seen = new Set<string>();
    const encoded = encodeURIComponent(requestedModelId);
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
    const sorted = [...liveRoutes].sort((a, b) => a.priority - b.priority);
    for (const route of sorted) {
      if (zdrOnly && route.privacyPolicy !== 'zdr') continue;
      if (route.provider in OAUTH_META && !seen.has(route.provider)) {
        const key = route.provider as keyof typeof OAUTH_META;
        const meta = OAUTH_META[key];
        seen.add(key);
        list.push({
          provider: key,
          shortName: meta.shortName,
          label: formatMessage(copy.continueOAuthCta, { provider: meta.shortName }),
          startPath: `${meta.pathPrefix}?model=${encoded}${setupSuffix}`,
        });
      }
    }
    return list;
  }, [copy, liveRoutes, requestedModelId, setupSuffix, zdrOnly]);

  const unlinkedServingOAuth = React.useMemo(
    () => servingOAuthProviders.filter((opt) => !activeVaultProviders.has(opt.provider)),
    [servingOAuthProviders, activeVaultProviders],
  );

  // Mount TurnstileWidget ONLY when user has 0 keys or explicitly initiates minting a new key
  const shouldMountTurnstile =
    isSignedIn && !loadingKeys && ((existingKeys.length === 0 && !mintedKey) || mintIntent);

  function handleDownloadEnv() {
    if (zdrBlockedOnModel) return;
    const keyValue = mintedKey ?? lastMintedKey ?? 'wsl_live_YOUR_API_KEY';
    const envLines = [
      `# ${copy.envComment}`,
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

  const mintDisabled = !isSignedIn || Boolean(sessionPending) || loadingKeys || creating ||
    zdrBlockedOnModel || (hasTurnstileSiteKey && shouldMountTurnstile && !turnstileToken);

  async function handleInstantMint() {
    if (mintRef.current || mintDisabled) return;
    if (hasTurnstileSiteKey && !shouldMountTurnstile) {
      setMintIntent(true);
      return;
    }
    const controller = new AbortController();
    mintRef.current = controller;
    setCreating(true);
    setError(null);

    const finish = () => {
      if (mintRef.current !== controller) return;
      mintRef.current = null;
      setCreating(false);
      setTurnstileToken('');
      setTurnstileNonce((n) => n + 1);
    };
    const timeout = setTimeout(() => {
      controller.abort();
      setError('errNetworkMint');
      finish();
    }, 20_000);
    const clearTimer = () => clearTimeout(timeout);
    controller.signal.addEventListener('abort', clearTimer, { once: true });
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name: formatMessage(copy.keyName, { model: model.name.slice(0, 28) }),
          zdrOnly,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const created = (await res.json().catch(() => null)) as
        (Partial<ModalKeySummary> & { code?: string; plaintextKey?: string; zdrOnly?: boolean }) | null;
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (created?.code === 'max_active_keys_reached') setError('errKeyLimit');
        else if (res.status === 429) setError('errRateLimit');
        else if (res.status === 401) setError('errAuth');
        else if (res.status === 403) setError('errChallenge');
        else setError('errCreateKey');
        return;
      }
      if (!isKeyCreationReply(created, zdrOnly)) {
        setError('errNetworkMint');
        return;
      }
      const { id, name, start, plaintextKey } = created;
      setMintedKey(plaintextKey);
      setMintIntent(false);
      setLastMintedKey(plaintextKey, owner);
      setExistingKeys((prev) => [{ id, name, start }, ...prev]);
      void trackFunnelEvent('wireseal_key_minted', { source: 'get-key-modal', zdrOnly });
    } catch {
      if (!controller.signal.aborted) setError('errNetworkMint');
    } finally {
      clearTimer();
      controller.signal.removeEventListener('abort', clearTimer);
      finish();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4"
      role="dialog"
      dir={dir}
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
          transition: { duration: reduceMotion ? 0.06 : 0.11, ease: EASE_OUT },
        }}
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
      />

      <motion.div
        ref={dialogRef}
        initial={
          reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.96) translateY(8px)' }
        }
        animate={{
          opacity: 1,
          transform: 'scale(1) translateY(0px)',
          transition: { duration: reduceMotion ? 0.08 : 0.2, ease: EASE_OUT },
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
        {/* BLOCK 1: Clean Model Header */}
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
                className="truncate text-sm font-semibold rtl:text-right"
              >
                {model.name}
              </h2>
              <p className="truncate font-mono text-[11px] text-muted-foreground tabular-nums sm:text-xs">
                <bdi dir="ltr">{ctxLabel}</bdi> · <bdi dir="ltr">{model.typicalTokPerSec}</bdi>{' '}
                {t.common.tokensPerSecond} · {copy.freeLabel}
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

        {/* BLOCK 2: Primary CTA (Sign In, Verify Email, or Create Key / Revealed Key) */}
        <div className="space-y-3 border-y border-border py-4 text-xs">
          <Accordion open={isSignedIn && !needsEmailVerification && !loadingKeys && !zdrBlockedOnModel}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {connectedModelRoutes.length > 0 ? (
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium text-verified">
                  <CheckCircle2 className="size-3.5 shrink-0" />
                  <span>
                    {copy.readyViaPrefix}{' '}
                    <span dir="ltr">
                      {connectedModelRoutes.map((r) => formatProviderShort(r.provider)).join(' · ')}
                    </span>
                    {connectedModelRoutes.every((r) =>
                      ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider),
                    )
                      ? copy.zeroSignupNonZdrSuffix
                      : ' ✓'}
                  </span>
                </span>
              ) : (
                <span className="font-medium text-degraded">{copy.connectFreeRoutePrompt}</span>
              )}

              {isSignedIn && !needsEmailVerification && unlinkedServingOAuth[0] ? (
                <a
                  href={unlinkedServingOAuth[0].startPath}
                  rel="nofollow"
                  className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-verified"
                >
                  <Zap className="size-3 shrink-0 text-verified" />
                  <span>
                    {formatMessage(
                      connectedModelRoutes.length > 0 ? copy.linkFailoverCta : copy.connectOAuthCta,
                      { provider: unlinkedServingOAuth[0].shortName },
                    )}
                  </span>
                </a>
              ) : (
                connectedModelRoutes.length === 0 && (
                  <Link
                    href={providerSetupHref}
                    rel="nofollow"
                    onClick={onClose}
                    className="shrink-0 font-semibold text-foreground underline underline-offset-4"
                  >
                    {copy.addKeyLink}
                  </Link>
                )
              )}
            </div>
          </Accordion>

          <AnimatePresence initial={false} mode="wait">
            {isSignedIn && needsEmailVerification ? (
              <motion.div
                key="verify-email"
                {...fadeMotion(reduceMotion)}
                className="flex flex-col gap-2.5 rounded-xl border border-degraded/35 bg-degraded/10 px-3.5 py-3"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-foreground">
                    {accountCopy.verifyGateTitle}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {accountCopy.verifyGateSubtitle}
                  </p>
                </div>
                <Link
                  href={localizePath('/account', locale)}
                  onClick={onClose}
                  className="inline-flex min-h-9 w-full items-center justify-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  {accountCopy.navVerifyPending}
                </Link>
              </motion.div>
            ) : isSignedIn ? (
              <motion.div key="account" {...fadeMotion(reduceMotion)} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">{copy.apiKeyLabel}</span>
                  <div className="flex items-center gap-3">
                    <Link
                      href={keysHref}
                      onClick={onClose}
                      className="text-[11px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                    >
                      {copy.manageVault}
                    </Link>
                    <button
                      type="button"
                      onClick={() => void handleInstantMint()}
                      disabled={mintDisabled}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                    >
                      {creating ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Plus className="size-3" />
                      )}
                      {mintedKey || existingKeys.length > 0
                        ? copy.mintAnotherBtn
                        : copy.createKeyBtn}
                    </button>
                  </div>
                </div>

                {shouldMountTurnstile && (
                  <TurnstileWidget onToken={setTurnstileToken} resetNonce={turnstileNonce} />
                )}

                <motion.div
                  key={
                    mintedKey
                      ? 'created'
                      : loadingKeys
                        ? 'loading'
                        : existingKeys.length
                          ? 'existing'
                          : 'empty'
                  }
                  {...fadeMotion(reduceMotion)}
                >
                  {mintedKey ? (
                    <div className="space-y-1.5" data-clarity-mask="true">
                      <div className="flex items-center justify-between gap-2">
                        <code
                          dir="ltr"
                          data-clarity-mask="true"
                          className="min-w-0 break-all font-mono text-xs text-verified select-all"
                        >
                          {mintedKey}
                        </code>
                        <CopyButton
                          value={mintedKey}
                          variant="primary"
                          label={t.common.copy}
                          copiedLabel={t.common.copied}
                          className="shrink-0"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {copy.shownOnceBeforeLink}{' '}
                        <span dir="ltr">/connect</span>
                        {copy.shownOnceAfterLink}
                      </p>
                      <div className="space-y-2 border-t border-border pt-2" data-first-verified-request="true">
                        {mediaNote && <p className="text-xs text-muted-foreground">{mediaNote}</p>}
                        {pingState.connected ? (
                          <ActivationEvidence
                            latencyMs={pingState.latencyMs}
                            receiptId={pingState.receiptId}
                            proof={pingState.proof}
                            jwks={directory.jwks}
                            apiBaseUrl={apiBaseUrl}
                          />
                        ) : pinging ? (
                          <ActivationWait onCancel={resetPing} />
                        ) : pingState.error ? (
                          <p role="alert" className="text-xs text-failed">
                            <span>{pingState.error}</span>
                            {pingState.needsProvider && (
                              <Link href={`${keysHref}&tab=sources`} target="_blank" rel="noopener noreferrer"
                                prefetch={false} className="ms-2 font-medium text-foreground underline underline-offset-4">
                                {t.status.connectInKeys}
                              </Link>
                            )}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          {!pingState.connected ? (
                            <button
                              type="button"
                              disabled={pinging || creating || sessionPending || zdrBlockedOnModel}
                              onClick={() => runPing(true)}
                              className="instrument-press inline-flex min-h-8 items-center gap-1.5 rounded-full bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50"
                            >
                              {pinging ? t.connect.callingGateway : t.extras.activation.run}
                            </button>
                          ) : pingState.receiptId ? (
                            <Link prefetch={false} onClick={onClose} className="font-medium text-foreground hover:underline"
                              href={localizePath(`/verify?receipt=${encodeURIComponent(pingState.receiptId)}`, locale)}>
                              {t.extras.activation.inspect}
                            </Link>
                          ) : null}
                          <Link href={connectHref} onClick={onClose} prefetch={false} className="font-medium hover:underline">
                            {t.extras.activation.connect}
                          </Link>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0 font-mono text-xs text-secondary-foreground">
                      {loadingKeys ? (
                        <span className="font-sans text-muted-foreground">
                          {copy.loadingKeysVault}
                        </span>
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
                  )}
                </motion.div>
              </motion.div>
            ) : !zdrBlockedOnModel ? (
              <motion.div key="signin" {...fadeMotion(reduceMotion)} className="flex flex-col gap-2">
                <Link
                  href={servingOAuthProviders.length > 0 ? keysHref : providerSetupHref}
                  rel="nofollow"
                  onClick={onClose}
                  className="cta-glint inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-2 text-center text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <KeyRound className="size-3.5 shrink-0" />
                  <span className="break-words">{accountCopy.signInTitle}</span>
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                  <span>
                    {servingOAuthProviders.length > 0
                      ? accountCopy.authRequiredForOAuth
                      : formatMessage(copy.byokHint, { provider: primaryProviderName })}
                  </span>
                  <Link
                    href={keysHref}
                    onClick={onClose}
                    className="shrink-0 font-medium text-foreground underline underline-offset-4 hover:opacity-85"
                  >
                    {copy.signInWithEmail}
                  </Link>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <Accordion open={zdrBlockedOnModel}>
            <div
              role="alert"
              data-modal-zdr-422="true"
              className="space-y-2 rounded-xl border border-failed-border bg-failed-bg px-3 py-2.5 text-[11px] text-failed"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold">{copy.zdrUnavailableTitle}</p>
                  <p className="text-[11px] text-secondary-foreground">{copy.zdrUnavailableBody}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                {!entry.requireZdr && (
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => setZdrOnly(false)}
                    className="cursor-pointer rounded-md border border-border-strong bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                  >
                    {copy.zdrRelaxBtn}
                  </button>
                )}
                <Link
                  href={localizePath('/models?zdr=1', locale)}
                  rel="nofollow"
                  onClick={onClose}
                  className="font-medium text-foreground underline underline-offset-4 hover:text-verified"
                >
                  {copy.zdrBrowseModelsLink}
                </Link>
              </div>
            </div>
          </Accordion>

          <AnimatePresence initial={false}>
            {error && (
              <motion.p
                role="alert"
                key={error}
                {...fadeMotion(reduceMotion)}
                className="text-[11px] text-failed"
              >
                {copy[error]}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {/* BLOCK 3: Base URL + Model ID Copy Rows + Quiet ZDR-Only Toggle & Open /connect → */}
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  {copy.baseUrlLabel}
                </span>
                <CopyButton
                  value={baseUrl}
                  label={t.common.copy}
                  copiedLabel={t.common.copied}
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
                    <span>{t.common.copy}</span>
                  </button>
                ) : (
                  <CopyButton
                    value={effectiveModelId}
                    label={t.common.copy}
                    copiedLabel={t.common.copied}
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

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-[11px]">
            <label
              data-modal-zdr-toggle="true"
              className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground select-none"
            >
              <input
                type="checkbox"
                checked={zdrOnly}
                disabled={entry.requireZdr || creating}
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
              <span className="font-medium text-foreground">{t.common.zdrOnly}</span>
            </label>

            <div className="flex items-center gap-3">
              <button
                type="button"
                data-modal-download-env="true"
                aria-label={copy.downloadEnv}
                disabled={zdrBlockedOnModel}
                aria-disabled={zdrBlockedOnModel || undefined}
                onClick={handleDownloadEnv}
                className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
              >
                <Download className="size-3" aria-hidden="true" />
                <span dir="ltr">.env</span>
              </button>
              {!mintedKey && <Link
                href={connectHref}
                onClick={onClose}
                className="whitespace-nowrap font-medium text-foreground hover:underline underline-offset-4"
              >
                {copy.openConnectLink}
              </Link>}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
