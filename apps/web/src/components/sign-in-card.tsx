'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, Github, KeyRound, Loader2, Mail } from 'lucide-react';
import { authClient, signIn } from '@/lib/auth-client';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';
import { useWireseal } from './app-providers';
import { ProviderMark } from './keys-console/provider-badges';
import { GoogleAuthIcon, XAuthIcon } from './social-auth-icons';

const TurnstileWidget = dynamic(
  () => import('./turnstile-widget').then((m) => ({ default: m.TurnstileWidget })),
  { ssr: false },
);

const LEGACY_RECOVERY_PROVIDERS = [
  { id: 'openrouter', label: 'OpenRouter', startPath: '/api/oauth/openrouter/start' },
  { id: 'kilo-gateway', label: 'Kilo Gateway', startPath: '/api/oauth/kilo/start' },
  { id: 'bazaarlink', label: 'BazaarLink', startPath: '/api/oauth/bazaarlink/start' },
  { id: 'orcarouter', label: 'OrcaRouter', startPath: '/api/oauth/orcarouter/start' },
] as const;

export interface SignInCardProps {
  readonly callbackURL: string;
  readonly isGithubOAuthConfigured: boolean;
  readonly isGoogleOAuthConfigured: boolean;
  readonly isTwitterOAuthConfigured?: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed?: boolean;
  readonly onDemoSignIn?: () => void;
  readonly legacyQuerySuffix?: string;
  readonly initialError?: string | null;
  readonly className?: string;
}

export function SignInCard({
  callbackURL,
  isGithubOAuthConfigured,
  isGoogleOAuthConfigured,
  isTwitterOAuthConfigured = false,
  isMagicLinkEmailConfigured,
  localDemoAllowed = false,
  onDemoSignIn,
  legacyQuerySuffix = '',
  initialError = null,
  className,
}: SignInCardProps) {
  const { locale, isRtl } = useI18n();
  const copy = getAccountCopy(locale);
  const { turnstileSiteKey } = useWireseal();

  const [email, setEmail] = React.useState('');
  const [emailEngaged, setEmailEngaged] = React.useState(false);
  const [magicSent, setMagicSent] = React.useState(false);
  const [busyProvider, setBusyProvider] = React.useState<'github' | 'google' | 'twitter' | 'email' | null>(null);
  const [error, setError] = React.useState<string | null>(initialError);
  const [recoveryOpen, setRecoveryOpen] = React.useState(false);
  const [turnstileToken, setTurnstileToken] = React.useState('');
  const [turnstileNonce, setTurnstileNonce] = React.useState(0);
  const magicPendingRef = React.useRef(false);

  React.useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  const challengeRequired = Boolean(
    (turnstileSiteKey || process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim(),
  );
  const emailChallengePending = challengeRequired && !turnstileToken;
  const isBusy = busyProvider !== null;

  async function handleSocial(provider: 'github' | 'google' | 'twitter') {
    const configured =
      provider === 'github'
        ? isGithubOAuthConfigured
        : provider === 'google'
          ? isGoogleOAuthConfigured
          : isTwitterOAuthConfigured;
    if (!configured) {
      setError(copy.authUnavailable);
      return;
    }
    setError(null);
    setBusyProvider(provider);
    try {
      const errorCallbackURL = `${callbackURL.split('?')[0]}?oauth_error=${provider === 'twitter' ? 'x_signup_disabled' : 'auth_failed'}`;
      const res = (await signIn.social({
        provider,
        callbackURL,
        errorCallbackURL,
      })) as { error?: { message?: string; code?: string } | null } | undefined;
      if (res?.error) {
        setError(
          res.error.code === 'x_signup_disabled'
            ? copy.xSignupDisabledError
            : res.error.message || copy.authFailed,
        );
        setBusyProvider(null);
      }
    } catch {
      setError(copy.authFailed);
      setBusyProvider(null);
    }
  }

  async function handleMagicLinkSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || isBusy || emailChallengePending || magicPendingRef.current) return;

    magicPendingRef.current = true;
    setError(null);
    setBusyProvider('email');
    try {
      const res = await authClient.signIn.magicLink({
        email: trimmed,
        callbackURL,
        ...(turnstileToken
          ? { fetchOptions: { headers: { 'X-Turnstile-Token': turnstileToken } } }
          : {}),
      });
      if (res?.error) {
        setError(res.error.message || copy.authFailed);
        setTurnstileToken('');
        setTurnstileNonce((n) => n + 1);
      } else {
        setMagicSent(true);
      }
    } catch {
      setError(copy.authFailed);
      setTurnstileToken('');
      setTurnstileNonce((n) => n + 1);
    } finally {
      magicPendingRef.current = false;
      setBusyProvider(null);
    }
  }

  function buildLegacyHref(basePath: string): string {
    const cleanSuffix = legacyQuerySuffix.startsWith('?')
      ? legacyQuerySuffix.slice(1)
      : legacyQuerySuffix;
    const params = new URLSearchParams(cleanSuffix);
    params.set('mode', 'legacy_recovery');
    return `${basePath}?${params.toString()}`;
  }

  const primaryGoogle = !isGithubOAuthConfigured && isGoogleOAuthConfigured;

  return (
    <section
      data-signin-card="true"
      aria-labelledby="signin-card-title"
      className={cn(
        'mx-auto w-full max-w-[440px] rounded-2xl border border-border bg-surface p-6 sm:p-7',
        className,
      )}
    >
      <div className="space-y-1.5">
        <h2
          id="signin-card-title"
          className="text-lg font-semibold tracking-[-0.02em] text-foreground"
        >
          {copy.signInTitle}
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{copy.signInSubtitle}</p>
      </div>

      {/* Primary Real-Email Sign-In Stack (GitHub, Google, Email Magic Link ONLY) */}
      <div className="mt-5 space-y-2.5">
        {isGithubOAuthConfigured && (
          <button
            type="button"
            data-signin-github="true"
            disabled={isBusy}
            onClick={() => void handleSocial('github')}
            className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-92 disabled:opacity-50 instrument-press"
          >
            {busyProvider === 'github' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Github className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>{copy.continueWithGithub}</span>
          </button>
        )}

        {isGoogleOAuthConfigured && (
          <button
            type="button"
            data-signin-google="true"
            disabled={isBusy}
            onClick={() => void handleSocial('google')}
            className={cn(
              'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full px-4 text-xs transition-colors disabled:opacity-50 instrument-press',
              primaryGoogle
                ? 'cta-glint bg-primary font-semibold text-primary-foreground hover:opacity-92'
                : 'border border-border-strong bg-transparent font-medium text-foreground hover:border-foreground/30 hover:bg-surface-hover',
            )}
          >
            {busyProvider === 'google' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <GoogleAuthIcon className="size-4 shrink-0" />
            )}
            <span>{copy.continueWithGoogle}</span>
          </button>
        )}
      </div>

      {/* Hairline Divider */}
      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-[11px] text-muted-foreground">{copy.orEmail}</span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>

      {/* Email Magic Link Form */}
      {magicSent ? (
        <div
          role="status"
          className="rounded-xl border border-verified-border bg-verified-bg/40 px-3.5 py-3 text-xs text-verified"
        >
          <span>{copy.magicLinkSentPrefix} </span>
          <span dir="ltr" className="font-mono font-medium">
            {email}
          </span>
          <span>. {copy.magicLinkSentSuffix}</span>
        </div>
      ) : (
        <form onSubmit={handleMagicLinkSubmit} className="space-y-3">
          <input
            type="email"
            required
            dir="ltr"
            aria-label={copy.emailAria}
            readOnly={isBusy}
            value={email}
            onFocus={() => setEmailEngaged(true)}
            onChange={(e) => {
              setEmailEngaged(true);
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder={copy.emailPlaceholder}
            className="h-10 w-full rounded-xl border border-border-strong bg-background/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
          />

          {(emailEngaged || email.trim().length > 0) && (
            <TurnstileWidget onToken={setTurnstileToken} resetNonce={turnstileNonce} />
          )}

          <button
            type="submit"
            data-signin-email="true"
            disabled={isBusy || emailChallengePending || !email.trim()}
            className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-45 instrument-press"
          >
            {busyProvider === 'email' ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Mail className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {copy.sendMagicLink}
              {isMagicLinkEmailConfigured ? '' : ' (dev)'}
            </span>
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 border-s-2 border-failed ps-3 text-xs text-failed">
          {error}
        </p>
      )}

      {/* Quiet Collapsible Legacy Account Recovery Disclosure */}
      <div className="mt-5 border-t border-border/80 pt-4">
        <button
          type="button"
          data-legacy-recovery-toggle="true"
          aria-expanded={recoveryOpen}
          onClick={() => setRecoveryOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 text-start text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>{copy.recoverDisclosure}</span>
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-150',
              recoveryOpen && 'rotate-180',
              isRtl && !recoveryOpen && 'rotate-0',
            )}
            aria-hidden="true"
          />
        </button>

        {recoveryOpen && (
          <div className="mt-3 space-y-2.5">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {copy.recoverDescription}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {LEGACY_RECOVERY_PROVIDERS.map((prov) => (
                <a
                  key={prov.id}
                  href={buildLegacyHref(prov.startPath)}
                  rel="nofollow"
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-background/50 px-2.5 text-[11px] font-medium text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground instrument-press"
                >
                  <ProviderMark providerId={prov.id} size={13} className="shrink-0" />
                  <span className="truncate">{prov.label}</span>
                </a>
              ))}
              {isTwitterOAuthConfigured && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSocial('twitter')}
                  className="col-span-2 inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-background/50 px-2.5 text-[11px] font-medium text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50 instrument-press"
                >
                  {busyProvider === 'twitter' ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <XAuthIcon className="size-3 shrink-0" />
                  )}
                  <span>{copy.recoverWithX}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {localDemoAllowed && onDemoSignIn && (
        <div className="mt-4 border-t border-border/80 pt-3.5">
          <button
            type="button"
            onClick={onDemoSignIn}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline underline-offset-4 instrument-press"
          >
            <KeyRound className="size-3.5" aria-hidden="true" />
            <span>{copy.localPreviewSession}</span>
          </button>
        </div>
      )}
    </section>
  );
}
