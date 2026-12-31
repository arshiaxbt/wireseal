'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Github,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  Trash2,
  X,
} from 'lucide-react';
import type { AccountProfilePayload } from '@/app/api/account/profile/route';
import type { AccountSessionSummary } from '@/app/api/account/sessions/route';
import { linkSocial, signOut, useSession } from '@/lib/auth-client';
import { formatMessage } from '@/lib/i18n';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { proseLayout } from '@/lib/page-layout';
import { isSyntheticAccountEmail } from '@/lib/synthetic-email';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn, formatRelativeTime } from '@/lib/utils';
import { CopyButton } from './copy-button';
import { LegacyEmailGate } from './legacy-email-gate';
import { SignInCard } from './sign-in-card';
import { GoogleAuthIcon, XAuthIcon } from './social-auth-icons';
import { ConsoleSkeleton, WorkspaceHeaderStrip } from './workspace-header-strip';

export interface AccountConsoleProps {
  readonly isGithubOAuthConfigured: boolean;
  readonly isGoogleOAuthConfigured: boolean;
  readonly isTwitterOAuthConfigured: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed: boolean;
  readonly initialDemoSignedIn: boolean;
  readonly hasInitialSessionCookie: boolean;
}

interface EmailPrefsState {
  readonly loading: boolean;
  readonly available: boolean;
  readonly subscribed: boolean;
  readonly saving: boolean;
}

function getInitials(name: string | null | undefined, email: string | null | undefined): string {
  const source = name?.trim() || email?.trim() || 'W';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function AccountConsole({
  isGithubOAuthConfigured,
  isGoogleOAuthConfigured,
  isTwitterOAuthConfigured,
  isMagicLinkEmailConfigured,
  localDemoAllowed,
  initialDemoSignedIn,
  hasInitialSessionCookie,
}: AccountConsoleProps) {
  const { locale, t, dir } = useI18n();
  const copy = getAccountCopy(locale);
  const searchParams = useSearchParams();
  const { data: session, isPending: sessionPending, refetch: refetchSession } = useSession();

  const [demoSignedIn, setDemoSignedIn] = React.useState(initialDemoSignedIn);
  const [profile, setProfile] = React.useState<AccountProfilePayload | null>(null);
  const [loadingProfile, setLoadingProfile] = React.useState(false);
  const [sessions, setSessions] = React.useState<readonly AccountSessionSummary[]>([]);
  const [emailPrefs, setEmailPrefs] = React.useState<EmailPrefsState>({
    loading: true,
    available: false,
    subscribed: false,
    saving: false,
  });

  const [nameInput, setNameInput] = React.useState('');
  const [savingName, setSavingName] = React.useState(false);
  const [nameNotice, setNameNotice] = React.useState<string | null>(null);

  const [changeEmailOpen, setChangeEmailOpen] = React.useState(false);
  const [newEmailInput, setNewEmailInput] = React.useState('');
  const [sendingNewEmail, setSendingNewEmail] = React.useState(false);
  const [newEmailFeedback, setNewEmailFeedback] = React.useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  const [socialBusy, setSocialBusy] = React.useState<'github' | 'google' | 'twitter' | null>(null);
  const [methodsError, setMethodsError] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);
  const [bannerDismissed, setBannerDismissed] = React.useState(false);

  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = React.useState('');
  const [deletingAccount, setDeletingAccount] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const deleteDialogRef = React.useRef<HTMLDivElement | null>(null);
  useDialogFocusTrap(deleteDialogRef, deleteOpen);

  const linkedParam = searchParams.get('linked')?.trim() ?? null;
  const linkErrorParam = searchParams.get('link_error')?.trim() ?? null;
  const oauthErrCode = searchParams.get('error')?.trim() ?? null;
  const oauthErrorParam = searchParams.get('oauth_error')?.trim() ?? null;
  const isLinkCollisionError =
    linkErrorParam === 'email_already_in_use' ||
    linkErrorParam === 'account_already_linked' ||
    linkErrorParam === 'account_already_linked_to_different_user' ||
    oauthErrCode === 'email_already_in_use' ||
    oauthErrCode === 'account_already_linked' ||
    oauthErrCode === 'account_already_linked_to_different_user';
  const isVerifiedEmailRequiredError =
    linkErrorParam === 'verified_email_required' || oauthErrCode === 'verified_email_required';
  const isDisposableEmailError =
    linkErrorParam === 'disposable_email_blocked' || oauthErrCode === 'disposable_email_blocked';
  const linkedRefetchKeyRef = React.useRef<string | null>(null);
  const promotedRefetchKeyRef = React.useRef<string | null>(null);

  const isAuthenticated = Boolean(session?.user?.id) || demoSignedIn;
  const useDemoHeaders = demoSignedIn && !session?.user;
  const authHeaders = React.useCallback((): HeadersInit => {
    return useDemoHeaders ? { 'x-wireseal-demo-session': '1' } : {};
  }, [useDemoHeaders]);

  const loadAccountData = React.useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingProfile(true);
    try {
      const headersInit = authHeaders();
      const [profileRes, sessionsRes] = await Promise.all([
        fetch('/api/account/profile', {
          headers: headersInit,
          redirect: 'manual',
          cache: 'no-store',
        }),
        fetch('/api/account/sessions', {
          headers: headersInit,
          redirect: 'manual',
          cache: 'no-store',
        }),
      ]);

      if (profileRes.ok) {
        const data = (await profileRes.json()) as AccountProfilePayload;
        setProfile(data);
        setNameInput(data.name || '');

        if (!data.isSyntheticEmail && data.email) {
          setEmailPrefs((prev) => ({ ...prev, loading: true }));
          const prefsRes = await fetch('/api/account/email-preferences', {
            headers: headersInit,
            redirect: 'manual',
            cache: 'no-store',
          }).catch(() => null);
          if (prefsRes?.ok) {
            const prefs = (await prefsRes.json()) as {
              available?: boolean;
              subscribed?: boolean;
            };
            setEmailPrefs({
              loading: false,
              available: Boolean(prefs.available),
              subscribed: Boolean(prefs.subscribed),
              saving: false,
            });
          } else {
            setEmailPrefs({ loading: false, available: false, subscribed: false, saving: false });
          }
        } else {
          setEmailPrefs({ loading: false, available: false, subscribed: false, saving: false });
        }
      }

      if (sessionsRes.ok) {
        const sessJson = (await sessionsRes.json()) as { sessions?: AccountSessionSummary[] };
        if (Array.isArray(sessJson.sessions)) {
          setSessions(sessJson.sessions);
        }
      }
    } finally {
      setLoadingProfile(false);
    }
  }, [authHeaders, isAuthenticated]);

  React.useEffect(() => {
    if (isAuthenticated) {
      void loadAccountData();
    } else {
      setProfile(null);
      setSessions([]);
    }
  }, [isAuthenticated, loadAccountData]);

  React.useEffect(() => {
    if (typeof refetchSession !== 'function' || !session?.user?.id) return;
    if (linkedParam === 'github' || linkedParam === 'google' || linkedParam === 'email') {
      const key = `${session.user.id}:${linkedParam}`;
      if (linkedRefetchKeyRef.current !== key) {
        linkedRefetchKeyRef.current = key;
        void refetchSession({ query: { disableCookieCache: true } });
        return;
      }
    }
    if (
      profile &&
      !profile.isSyntheticEmail &&
      profile.email &&
      session.user.email &&
      isSyntheticAccountEmail(session.user.email)
    ) {
      const key = `${session.user.id}:${profile.email}`;
      if (promotedRefetchKeyRef.current !== key) {
        promotedRefetchKeyRef.current = key;
        void refetchSession({ query: { disableCookieCache: true } });
      }
    }
  }, [linkedParam, profile, refetchSession, session?.user?.email, session?.user?.id]);

  const queryBanner = React.useMemo(() => {
    if (bannerDismissed) return null;
    if (linkedParam === 'github') return { tone: 'ok' as const, text: copy.linkedGithubOk };
    if (linkedParam === 'google') return { tone: 'ok' as const, text: copy.linkedGoogleOk };
    if (linkedParam === 'twitter') return { tone: 'ok' as const, text: copy.linkedTwitterOk };
    if (linkedParam === 'email') return { tone: 'ok' as const, text: copy.linkedEmailOk };
    if (isLinkCollisionError) {
      return { tone: 'error' as const, text: copy.collisionError };
    }
    if (isVerifiedEmailRequiredError) {
      return { tone: 'error' as const, text: copy.verifiedEmailRequiredError };
    }
    if (isDisposableEmailError) {
      return { tone: 'error' as const, text: copy.disposableEmailError };
    }
    if (linkErrorParam === 'invalid_or_expired') {
      return { tone: 'error' as const, text: copy.linkErrorExpired };
    }
    if (linkErrorParam) return { tone: 'error' as const, text: copy.linkErrorGeneric };
    if (oauthErrorParam === 'x_signup_disabled' || oauthErrCode === 'x_signup_disabled') {
      return { tone: 'error' as const, text: copy.xSignupDisabledError };
    }
    if (oauthErrorParam === 'legacy_account_not_found') {
      return { tone: 'error' as const, text: copy.legacyNotFoundError };
    }
    if (oauthErrorParam === 'auth_failed') {
      return { tone: 'error' as const, text: copy.authFailed };
    }
    return null;
  }, [
    bannerDismissed,
    copy,
    isDisposableEmailError,
    isLinkCollisionError,
    isVerifiedEmailRequiredError,
    linkErrorParam,
    linkedParam,
    oauthErrCode,
    oauthErrorParam,
  ]);

  const needsEmailVerification = Boolean(
    isAuthenticated &&
      !demoSignedIn &&
      (profile
        ? profile.isSyntheticEmail
        : session?.user?.email
          ? isSyntheticAccountEmail(session.user.email)
          : false),
  );

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (session?.user) {
        await signOut();
      }
      if (demoSignedIn) {
        await fetch('/api/keys', {
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'demo_signout' }),
        });
        setDemoSignedIn(false);
      }
      setProfile(null);
      setSessions([]);
    } finally {
      setSigningOut(false);
    }
  }

  async function handleSaveName(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed || savingName || trimmed === profile?.name) return;
    setSavingName(true);
    setNameNotice(null);
    try {
      const res = await fetch('/api/account/profile', {
        method: 'PATCH',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) {
        setProfile((prev) => (prev ? { ...prev, name: trimmed } : prev));
        setNameNotice(copy.savedNotice);
      }
    } finally {
      setSavingName(false);
    }
  }

  async function handleChangeEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = newEmailInput.trim().toLowerCase();
    if (!trimmed || sendingNewEmail) return;
    setSendingNewEmail(true);
    setNewEmailFeedback(null);
    try {
      const res = await fetch('/api/account/link-email', {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email: trimmed, returnTo: '/account' }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        setNewEmailFeedback({
          tone: 'error',
          text:
            json?.error === 'email_already_in_use'
              ? copy.collisionError
              : json?.message || copy.linkErrorGeneric,
        });
        return;
      }
      setNewEmailFeedback({
        tone: 'ok',
        text: `${copy.verificationSentPrefix} ${trimmed}.`,
      });
      setNewEmailInput('');
      setChangeEmailOpen(false);
    } finally {
      setSendingNewEmail(false);
    }
  }

  async function handleConnectSocial(provider: 'github' | 'google' | 'twitter') {
    if (socialBusy) return;
    setMethodsError(null);
    setSocialBusy(provider);
    const target = localizePath('/account', locale);
    try {
      const res = (await linkSocial({
        provider,
        callbackURL: `${target}?linked=${provider}`,
        errorCallbackURL: `${target}?link_error=${provider}`,
      })) as { error?: { message?: string; code?: string } | null } | undefined;
      if (res?.error) {
        setMethodsError(
          res.error.code === 'email_already_in_use' || res.error.code === 'account_already_linked'
            ? copy.collisionError
            : res.error.message || copy.linkErrorGeneric,
        );
        setSocialBusy(null);
      }
    } catch {
      setMethodsError(copy.linkErrorGeneric);
      setSocialBusy(null);
    }
  }

  async function handleDisconnectSocial(provider: 'github' | 'google' | 'twitter') {
    if (socialBusy) return;
    setMethodsError(null);
    setSocialBusy(provider);
    try {
      const res = await fetch('/api/account/identities', {
        method: 'DELETE',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        setMethodsError(
          json?.error === 'cannot_unlink_last_method'
            ? copy.cannotUnlinkLastError
            : json?.message || copy.linkErrorGeneric,
        );
        return;
      }
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              linkedProviders: { ...prev.linkedProviders, [provider]: false },
            }
          : prev,
      );
    } finally {
      setSocialBusy(null);
    }
  }

  async function handleToggleNewsletter() {
    if (emailPrefs.saving || !emailPrefs.available) return;
    const nextValue = !emailPrefs.subscribed;
    setEmailPrefs((prev) => ({ ...prev, saving: true, subscribed: nextValue }));
    try {
      const res = await fetch('/api/account/email-preferences', {
        method: 'PATCH',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ subscribed: nextValue }),
      });
      if (!res.ok) {
        setEmailPrefs((prev) => ({ ...prev, saving: false, subscribed: !nextValue }));
      } else {
        setEmailPrefs((prev) => ({ ...prev, saving: false, subscribed: nextValue }));
      }
    } catch {
      setEmailPrefs((prev) => ({ ...prev, saving: false, subscribed: !nextValue }));
    }
  }

  async function handleRevokeSession(sessionId: string) {
    if (revokingId) return;
    setRevokingId(sessionId);
    try {
      const res = await fetch('/api/account/sessions', {
        method: 'DELETE',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ sessionId }),
      });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      }
    } finally {
      setRevokingId(null);
    }
  }

  async function handleRevokeAllOtherSessions() {
    if (revokingOthers) return;
    setRevokingOthers(true);
    try {
      const res = await fetch('/api/account/sessions', {
        method: 'DELETE',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ allOthers: true }),
      });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.isCurrent));
      }
    } finally {
      setRevokingOthers(false);
    }
  }

  async function handleDeleteAccountSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!profile || deletingAccount) return;
    const expected = (profile.email ?? '').trim().toLowerCase();
    if (!profile.isSyntheticEmail && deleteConfirmInput.trim().toLowerCase() !== expected) {
      setDeleteError(copy.deleteMismatchError);
      return;
    }

    setDeletingAccount(true);
    setDeleteError(null);
    try {
      const res = await fetch('/api/account/profile', {
        method: 'DELETE',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(
          profile.isSyntheticEmail
            ? { confirmDelete: true }
            : { confirmEmail: deleteConfirmInput.trim() },
        ),
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) {
        setDeleteError(json?.message || copy.deleteMismatchError);
        setDeletingAccount(false);
        return;
      }
      window.location.assign(localizePath('/', locale));
    } catch {
      setDeleteError(copy.signOutFailed);
      setDeletingAccount(false);
    }
  }

  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;
  const profileCreatedAt = profile?.createdAt ?? null;
  const formattedCreatedAt = React.useMemo(() => {
    if (!profileCreatedAt) return null;
    const parsed = Date.parse(profileCreatedAt);
    if (!Number.isFinite(parsed)) return null;
    try {
      return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(parsed));
    } catch {
      return profileCreatedAt.slice(0, 10);
    }
  }, [locale, profileCreatedAt]);

  return (
    <div className={proseLayout} data-clarity-mask="true">
      <WorkspaceHeaderStrip seed={3.8} title={copy.pageTitle}>
        {isAuthenticated && (
          <div className="flex items-center gap-2">
            {!needsEmailVerification && (
              <Link
                href={localizePath('/keys', locale)}
                prefetch={false}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-background/72 px-3.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:bg-surface-hover instrument-press"
              >
                <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{copy.backToKeys}</span>
              </Link>
            )}
            <button
              type="button"
              data-account-signout="true"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/72 px-3.5 text-xs font-medium text-muted-foreground backdrop-blur-md transition-colors hover:text-foreground disabled:opacity-50 instrument-press"
            >
              <LogOut className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{signingOut ? copy.signingOut : copy.signOut}</span>
            </button>
          </div>
        )}
      </WorkspaceHeaderStrip>

      {queryBanner && (
        <div
          role={queryBanner.tone === 'ok' ? 'status' : 'alert'}
          className={cn(
            'flex items-center justify-between gap-3 border-s-2 ps-3 text-xs',
            queryBanner.tone === 'ok' ? 'border-verified text-verified' : 'border-failed text-failed',
          )}
        >
          <div className="flex items-center gap-2">
            {queryBanner.tone === 'ok' ? (
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>{queryBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            aria-label={t.common.close}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {sessionPending && hasInitialSessionCookie && !isAuthenticated && <ConsoleSkeleton />}

      {/* State 1: Signed Out */}
      {(!sessionPending || !hasInitialSessionCookie) && !isAuthenticated && (
        <div className="py-4">
          <SignInCard
            callbackURL={localizePath('/account', locale)}
            isGithubOAuthConfigured={isGithubOAuthConfigured}
            isGoogleOAuthConfigured={isGoogleOAuthConfigured}
            isTwitterOAuthConfigured={isTwitterOAuthConfigured}
            isMagicLinkEmailConfigured={isMagicLinkEmailConfigured}
            localDemoAllowed={localDemoAllowed}
            onDemoSignIn={() => setDemoSignedIn(true)}
          />
        </div>
      )}

      {/* State 2: Legacy Synthetic-Email Account — Unskippable Upgrade Gate */}
      {isAuthenticated && needsEmailVerification && (
        <div className="py-4">
          <LegacyEmailGate
            returnTo="/account"
            activeKeyCount={profile?.activeKeyCount ?? null}
            connectedProviderCount={profile?.connectedCredentialCount ?? null}
            isGithubOAuthConfigured={isGithubOAuthConfigured}
            isGoogleOAuthConfigured={isGoogleOAuthConfigured}
            initialError={
              isLinkCollisionError
                ? copy.collisionError
                : isVerifiedEmailRequiredError
                  ? copy.verifiedEmailRequiredError
                  : isDisposableEmailError
                    ? copy.disposableEmailError
                    : null
            }
            onSignedOut={() => {
              setDemoSignedIn(false);
              setProfile(null);
            }}
          />
        </div>
      )}

      {/* State 3: Verified Account Settings */}
      {isAuthenticated && !needsEmailVerification && (
        loadingProfile && !profile ? (
          <ConsoleSkeleton />
        ) : profile ? (
          <div className="space-y-6">
            {/* 1. Profile & Email */}
            <section
              aria-labelledby="account-profile-heading"
              className="overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="flex items-center justify-between border-b border-border px-5 py-3.5 sm:px-6">
                <h2
                  id="account-profile-heading"
                  className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground"
                >
                  {copy.profileSection}
                </h2>
                {formattedCreatedAt && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {copy.memberSinceLabel}: {formattedCreatedAt}
                  </span>
                )}
              </div>

              <div className="divide-y divide-border px-5 sm:px-6">
                {/* Avatar + Display Name */}
                <form
                  onSubmit={handleSaveName}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    {profile.image ? (
                      <img
                        src={profile.image}
                        alt=""
                        className="size-10 shrink-0 rounded-full border border-border object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border-strong bg-inset font-mono text-xs font-semibold text-foreground"
                      >
                        {getInitials(profile.name, profile.email)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <label
                        htmlFor="account-display-name"
                        className="block text-[11px] font-medium text-muted-foreground"
                      >
                        {copy.displayNameLabel}
                      </label>
                      <input
                        id="account-display-name"
                        type="text"
                        maxLength={80}
                        value={nameInput}
                        onChange={(e) => {
                          setNameInput(e.target.value);
                          if (nameNotice) setNameNotice(null);
                        }}
                        className="h-9 w-full max-w-xs rounded-lg border border-border bg-background/60 px-3 text-sm text-foreground focus:border-foreground focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    {nameNotice && <span className="text-xs text-verified">{nameNotice}</span>}
                    <button
                      type="submit"
                      disabled={savingName || !nameInput.trim() || nameInput.trim() === profile.name}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-transparent px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-40 instrument-press"
                    >
                      {savingName ? copy.savingBtn : copy.saveBtn}
                    </button>
                  </div>
                </form>

                {/* Primary Verified Email + Change Flow */}
                <div className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        {copy.emailLabel}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span dir="ltr" className="truncate font-mono text-sm text-foreground">
                          {profile.email}
                        </span>
                        {profile.emailVerified && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10.5px] font-medium text-verified">
                            <Check className="size-2.5" aria-hidden="true" />
                            <span>{copy.verifiedBadge}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {!profile.isDemo && (
                      <button
                        type="button"
                        onClick={() => {
                          setChangeEmailOpen((v) => !v);
                          setNewEmailFeedback(null);
                        }}
                        className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border-strong px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
                      >
                        {changeEmailOpen ? copy.cancelBtn : copy.changeEmailBtn}
                      </button>
                    )}
                  </div>

                  {changeEmailOpen && (
                    <form onSubmit={handleChangeEmailSubmit} className="flex flex-col gap-2 pt-1 sm:flex-row">
                      <input
                        type="email"
                        required
                        dir="ltr"
                        aria-label={copy.emailAria}
                        placeholder={copy.emailPlaceholder}
                        value={newEmailInput}
                        onChange={(e) => setNewEmailInput(e.target.value)}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-border-strong bg-background/60 px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={sendingNewEmail || !newEmailInput.trim()}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
                      >
                        {sendingNewEmail && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                        <span>{copy.sendNewEmailBtn}</span>
                      </button>
                    </form>
                  )}

                  {newEmailFeedback && (
                    <p
                      role={newEmailFeedback.tone === 'ok' ? 'status' : 'alert'}
                      className={cn(
                        'text-xs',
                        newEmailFeedback.tone === 'ok' ? 'text-verified' : 'text-failed',
                      )}
                    >
                      {newEmailFeedback.text}
                    </p>
                  )}
                </div>

                {/* Account ID */}
                <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {copy.accountIdLabel}
                    </div>
                    <code dir="ltr" className="font-mono text-xs text-secondary-foreground">
                      {profile.userId}
                    </code>
                  </div>
                  <CopyButton
                    value={profile.userId}
                    label={t.common.copy}
                    copiedLabel={t.common.copied}
                  />
                </div>
              </div>
            </section>

            {/* 2. Sign-in Methods */}
            <section
              aria-labelledby="account-methods-heading"
              className="overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="border-b border-border px-5 py-3.5 sm:px-6">
                <h2
                  id="account-methods-heading"
                  className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground"
                >
                  {copy.methodsSection}
                </h2>
              </div>

              <div className="divide-y divide-border px-5 sm:px-6">
                {(
                  [
                    {
                      id: 'github' as const,
                      label: 'GitHub',
                      linked: profile.linkedProviders.github,
                      configured: isGithubOAuthConfigured,
                      secondary: false,
                      icon: <Github className="size-4 shrink-0 text-foreground" aria-hidden="true" />,
                    },
                    {
                      id: 'google' as const,
                      label: 'Google',
                      linked: profile.linkedProviders.google,
                      configured: isGoogleOAuthConfigured,
                      secondary: false,
                      icon: <GoogleAuthIcon className="size-4 shrink-0" />,
                    },
                    {
                      id: 'twitter' as const,
                      label: 'X',
                      linked: profile.linkedProviders.twitter,
                      configured: isTwitterOAuthConfigured,
                      secondary: true,
                      icon: <XAuthIcon className="size-3.5 shrink-0 text-foreground" />,
                    },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-inset">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-foreground">{item.label}</span>
                          {item.secondary && (
                            <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                              {copy.secondaryOnlyBadge}
                            </span>
                          )}
                        </div>
                        <span
                          className={cn(
                            'text-[11px]',
                            item.linked ? 'text-verified' : 'text-muted-foreground',
                          )}
                        >
                          {item.linked ? copy.connectedBadge : copy.notConnectedBadge}
                        </span>
                      </div>
                    </div>

                    {item.linked ? (
                      <button
                        type="button"
                        disabled={socialBusy !== null}
                        onClick={() => void handleDisconnectSocial(item.id)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-failed/50 hover:text-failed disabled:opacity-45 instrument-press"
                      >
                        {socialBusy === item.id && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                        <span>{copy.disconnectBtn}</span>
                      </button>
                    ) : item.configured ? (
                      <button
                        type="button"
                        disabled={socialBusy !== null || profile.isDemo}
                        onClick={() => void handleConnectSocial(item.id)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-45 instrument-press"
                      >
                        {socialBusy === item.id && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                        <span>{copy.connectBtn}</span>
                      </button>
                    ) : null}
                  </div>
                ))}

                {profile.legacyOAuthProviders.length > 0 && (
                  <p className="py-3 text-[11px] text-muted-foreground">
                    {copy.legacyMethodsNote}{' '}
                    <span dir="ltr" className="font-mono text-secondary-foreground">
                      ({profile.legacyOAuthProviders.join(', ')})
                    </span>
                  </p>
                )}

                {methodsError && (
                  <p role="alert" className="py-3 text-xs text-failed">
                    {methodsError}
                  </p>
                )}
              </div>
            </section>

            {/* 3. Email Preferences */}
            <section
              aria-labelledby="account-email-prefs-heading"
              className="overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="border-b border-border px-5 py-3.5 sm:px-6">
                <h2
                  id="account-email-prefs-heading"
                  className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground"
                >
                  {copy.emailPrefsSection}
                </h2>
              </div>

              <div className="divide-y divide-border px-5 sm:px-6">
                <div className="flex items-center justify-between gap-4 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      {copy.productUpdatesTitle}
                    </div>
                    <p className="text-[11.5px] text-muted-foreground">
                      {emailPrefs.loading || emailPrefs.available
                        ? copy.productUpdatesDesc
                        : copy.emailPrefsUnavailable}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={emailPrefs.subscribed}
                    aria-label={copy.productUpdatesTitle}
                    disabled={emailPrefs.loading || !emailPrefs.available || emailPrefs.saving}
                    onClick={() => void handleToggleNewsletter()}
                    className={cn(
                      'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                      emailPrefs.subscribed
                        ? 'border-verified bg-verified'
                        : 'border-border-strong bg-inset',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'inline-block size-4 rounded-full bg-background shadow-xs transition-transform',
                        emailPrefs.subscribed
                          ? 'translate-x-5 rtl:-translate-x-5'
                          : 'translate-x-1 rtl:-translate-x-1',
                      )}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      {copy.securityEmailsTitle}
                    </div>
                    <p className="text-[11.5px] text-muted-foreground">{copy.securityEmailsDesc}</p>
                  </div>
                  <span className="shrink-0 rounded-full border border-border px-2.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                    {copy.requiredBadge}
                  </span>
                </div>
              </div>
            </section>

            {/* 4. Active Sessions */}
            <section
              aria-labelledby="account-sessions-heading"
              className="overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5 sm:px-6">
                <h2
                  id="account-sessions-heading"
                  className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground"
                >
                  {copy.sessionsSection}
                </h2>
                {otherSessionsCount > 0 && (
                  <button
                    type="button"
                    disabled={revokingOthers}
                    onClick={() => void handleRevokeAllOtherSessions()}
                    className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border-strong px-3 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45 instrument-press"
                  >
                    {copy.signOutOthersBtn}
                  </button>
                )}
              </div>

              <div className="divide-y divide-border px-5 sm:px-6">
                {sessions.length === 0 ? (
                  <p className="py-4 text-xs text-muted-foreground">{copy.noOtherSessions}</p>
                ) : (
                  sessions.map((sess) => (
                    <div
                      key={sess.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-inset text-muted-foreground">
                          <Monitor className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {sess.label}
                            </span>
                            {sess.isCurrent && (
                              <span className="rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                {copy.currentSessionBadge}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                            {sess.ipMasked && (
                              <span dir="ltr" className="font-mono">
                                {sess.ipMasked}
                              </span>
                            )}
                            <span>
                              {copy.lastActivePrefix} {formatRelativeTime(sess.updatedAt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {!sess.isCurrent && (
                        <button
                          type="button"
                          disabled={revokingId === sess.id}
                          onClick={() => void handleRevokeSession(sess.id)}
                          className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border-strong px-3 text-[11px] font-medium text-muted-foreground transition-colors hover:border-failed/50 hover:text-failed disabled:opacity-45 instrument-press"
                        >
                          {revokingId === sess.id ? (
                            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                          ) : (
                            copy.revokeBtn
                          )}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 5. Data & Account */}
            <section
              aria-labelledby="account-data-heading"
              className="overflow-hidden rounded-2xl border border-border bg-surface"
            >
              <div className="border-b border-border px-5 py-3.5 sm:px-6">
                <h2
                  id="account-data-heading"
                  className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground"
                >
                  {copy.dataSection}
                </h2>
              </div>

              <div className="divide-y divide-border px-5 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">{copy.exportTitle}</div>
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                      {copy.exportDesc}
                    </p>
                  </div>
                  <a
                    href="/api/account/export"
                    download="wireseal-account-export.json"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
                  >
                    <Download className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{copy.exportBtn}</span>
                  </a>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-failed">{copy.deleteTitle}</div>
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                      {copy.deleteDesc}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-account-delete-open="true"
                    onClick={() => {
                      setDeleteOpen(true);
                      setDeleteConfirmInput('');
                      setDeleteError(null);
                    }}
                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-failed-border bg-failed-bg/60 px-3.5 text-xs font-medium text-failed transition-colors hover:bg-failed-bg instrument-press"
                  >
                    <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{copy.deleteBtn}</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        ) : null
      )}

      {/* Permanent Account Deletion Modal */}
      {deleteOpen && profile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          dir={dir}
          aria-modal="true"
          aria-labelledby="delete-account-modal-title"
        >
          <div
            onClick={() => !deletingAccount && setDeleteOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <div
            ref={deleteDialogRef}
            className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-border-strong bg-surface-solid p-6 text-foreground shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3
                  id="delete-account-modal-title"
                  className="text-base font-semibold tracking-[-0.02em] text-foreground"
                >
                  {copy.deleteModalTitle}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {copy.deleteModalDesc}
                </p>
              </div>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setDeleteOpen(false)}
                aria-label={t.common.close}
                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleDeleteAccountSubmit} className="space-y-4">
              {!profile.isSyntheticEmail && profile.email && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="delete-confirm-email"
                    className="block text-xs text-secondary-foreground"
                  >
                    {formatMessage(copy.deleteConfirmPrompt, { email: profile.email })}
                  </label>
                  <input
                    id="delete-confirm-email"
                    type="email"
                    required
                    dir="ltr"
                    value={deleteConfirmInput}
                    onChange={(e) => {
                      setDeleteConfirmInput(e.target.value);
                      if (deleteError) setDeleteError(null);
                    }}
                    placeholder={profile.email}
                    className="h-10 w-full rounded-xl border border-border-strong bg-background px-3 font-mono text-xs text-foreground focus:border-failed focus:outline-none"
                  />
                </div>
              )}

              {deleteError && (
                <p role="alert" className="text-xs text-failed">
                  {deleteError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setDeleteOpen(false)}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full border border-border-strong px-4 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  {copy.cancelBtn}
                </button>
                <button
                  type="submit"
                  data-account-delete-confirm="true"
                  disabled={
                    deletingAccount ||
                    (!profile.isSyntheticEmail &&
                      deleteConfirmInput.trim().toLowerCase() !==
                        (profile.email ?? '').trim().toLowerCase())
                  }
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-failed px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  {deletingAccount && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                  <span>{deletingAccount ? copy.deletingBtn : copy.deleteConfirmButton}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
