'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AlertTriangle, Github, Loader2, LogOut, Mail, ShieldCheck } from 'lucide-react';
import { linkSocial, signOut } from '@/lib/auth-client';
import { formatMessage } from '@/lib/i18n';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn } from '@/lib/utils';
import { GoogleAuthIcon } from './social-auth-icons';

export interface LegacyEmailGateProps {
  readonly returnTo: '/keys' | '/account';
  readonly activeKeyCount?: number | null;
  readonly connectedProviderCount?: number | null;
  readonly isGithubOAuthConfigured?: boolean;
  readonly isGoogleOAuthConfigured?: boolean;
  readonly initialError?: string | null;
  readonly onSignedOut?: () => void;
  readonly className?: string;
}

export function LegacyEmailGate({
  returnTo,
  activeKeyCount = null,
  connectedProviderCount = null,
  isGithubOAuthConfigured = true,
  isGoogleOAuthConfigured = true,
  initialError = null,
  onSignedOut,
  className,
}: LegacyEmailGateProps) {
  const { locale } = useI18n();
  const copy = getAccountCopy(locale);

  const [email, setEmail] = React.useState('');
  const [emailSentTo, setEmailSentTo] = React.useState<string | null>(null);
  const [busySocial, setBusySocial] = React.useState<'github' | 'google' | null>(null);
  const [busyEmail, setBusyEmail] = React.useState(false);
  const [busySignOut, setBusySignOut] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);

  React.useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  const localizedReturn = localizePath(returnTo, locale);

  async function handleLinkSocial(provider: 'github' | 'google') {
    setError(null);
    setBusySocial(provider);
    try {
      const res = (await linkSocial({
        provider,
        callbackURL: `${localizedReturn}?linked=${provider}`,
        errorCallbackURL: `${localizedReturn}?link_error=${provider}`,
      })) as { error?: { message?: string; code?: string } | null } | undefined;
      if (res?.error) {
        const code = res.error.code ?? '';
        setError(
          code === 'email_already_in_use' || code === 'account_already_linked'
            ? copy.collisionError
            : res.error.message || copy.linkErrorGeneric,
        );
        setBusySocial(null);
      }
    } catch {
      setError(copy.linkErrorGeneric);
      setBusySocial(null);
    }
  }

  async function handleEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || busyEmail || busySocial) return;

    setError(null);
    setBusyEmail(true);
    try {
      const res = await fetch('/api/account/link-email', {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed, returnTo }),
      });
      const payload = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        alreadyLinked?: boolean;
      } | null;

      if (!res.ok) {
        setError(
          payload?.error === 'email_already_in_use'
            ? copy.collisionError
            : payload?.message || copy.linkErrorGeneric,
        );
        return;
      }

      if (payload?.alreadyLinked) {
        window.location.assign(`${localizedReturn}?linked=email`);
        return;
      }

      setEmailSentTo(trimmed);
    } catch {
      setError(copy.linkErrorGeneric);
    } finally {
      setBusyEmail(false);
    }
  }

  async function handleSignOut() {
    if (busySignOut) return;
    setBusySignOut(true);
    setError(null);
    try {
      await signOut();
      if (onSignedOut) {
        onSignedOut();
      } else {
        window.location.assign(localizePath('/account', locale));
      }
    } catch {
      setError(copy.signOutFailed);
      setBusySignOut(false);
    }
  }

  const hasPreservedCounts =
    (typeof activeKeyCount === 'number' && activeKeyCount > 0) ||
    (typeof connectedProviderCount === 'number' && connectedProviderCount > 0);

  return (
    <section
      data-legacy-email-gate="true"
      aria-labelledby="legacy-email-gate-title"
      className={cn(
        'mx-auto w-full max-w-[500px] rounded-2xl border border-border-strong bg-surface p-6 sm:p-7',
        className,
      )}
    >
      <div className="space-y-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-degraded/35 bg-degraded/10 px-2.5 py-0.5 text-[11px] font-medium text-degraded">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          <span>{copy.verifyGateBadge}</span>
        </span>
        <h2
          id="legacy-email-gate-title"
          className="text-lg font-semibold tracking-[-0.02em] text-foreground"
        >
          {copy.verifyGateTitle}
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{copy.verifyGateSubtitle}</p>
      </div>

      {/* Preserved Assets & Uninterrupted Runtime Note */}
      <div className="mt-4 space-y-2 rounded-xl border border-border bg-inset px-3.5 py-3 text-xs">
        <div className="flex items-start gap-2 text-secondary-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-verified" aria-hidden="true" />
          <span>{copy.verifyGateRuntimeNote}</span>
        </div>
        {hasPreservedCounts && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 ps-5 font-mono text-[11px] text-muted-foreground">
            {typeof activeKeyCount === 'number' && activeKeyCount > 0 && (
              <span>{formatMessage(copy.verifyGateKeysCount, { count: activeKeyCount })}</span>
            )}
            {typeof connectedProviderCount === 'number' && connectedProviderCount > 0 && (
              <span>
                {formatMessage(copy.verifyGateProvidersCount, { count: connectedProviderCount })}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Real-Email Verification Options ONLY (GitHub, Google, Email Magic Link — NO X) */}
      {(isGithubOAuthConfigured || isGoogleOAuthConfigured) && (
        <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
          {isGithubOAuthConfigured && (
            <button
              type="button"
              data-gate-verify-github="true"
              disabled={busySocial !== null || busyEmail || busySignOut}
              onClick={() => void handleLinkSocial('github')}
              className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-92 disabled:opacity-50 instrument-press"
            >
              {busySocial === 'github' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Github className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span>{copy.verifyWithGithub}</span>
            </button>
          )}
          {isGoogleOAuthConfigured && (
            <button
              type="button"
              data-gate-verify-google="true"
              disabled={busySocial !== null || busyEmail || busySignOut}
              onClick={() => void handleLinkSocial('google')}
              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
            >
              {busySocial === 'google' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <GoogleAuthIcon className="size-4 shrink-0" />
              )}
              <span>{copy.verifyWithGoogle}</span>
            </button>
          )}
        </div>
      )}

      {/* Email Verification Form */}
      <div className="mt-5 space-y-2.5 border-t border-border/80 pt-4">
        <p className="text-[11.5px] font-medium text-secondary-foreground">
          {copy.verifyWithEmailTitle}
        </p>

        {emailSentTo ? (
          <div
            role="status"
            className="rounded-xl border border-verified-border bg-verified-bg/40 px-3.5 py-3 text-xs text-verified"
          >
            <span>{copy.verificationSentPrefix} </span>
            <span dir="ltr" className="font-mono font-medium">
              {emailSentTo}
            </span>
            <span>. {copy.verificationSentSuffix}</span>
          </div>
        ) : (
          <form onSubmit={handleEmailSubmit} className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="email"
              required
              dir="ltr"
              aria-label={copy.emailAria}
              value={email}
              disabled={busyEmail || busySocial !== null}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder={copy.emailPlaceholder}
              className="h-10 min-w-0 flex-1 rounded-xl border border-border-strong bg-background/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
            />
            <button
              type="submit"
              data-gate-verify-email="true"
              disabled={busyEmail || busySocial !== null || !email.trim()}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-45 instrument-press"
            >
              {busyEmail ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Mail className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{copy.sendVerificationLink}</span>
            </button>
          </form>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3.5 border-s-2 border-failed ps-3 text-xs text-failed">
          {error}
        </p>
      )}

      {/* Sign out escape hatch (for users who already have a separate real-email account) */}
      <div className="mt-5 flex items-center justify-end border-t border-border/80 pt-3.5">
        <button
          type="button"
          data-gate-signout="true"
          disabled={busySignOut}
          onClick={() => void handleSignOut()}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 instrument-press"
        >
          <LogOut className="size-3.5" aria-hidden="true" />
          <span>{busySignOut ? copy.signingOut : copy.signOut}</span>
        </button>
      </div>
    </section>
  );
}
