// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { isSyntheticAccountEmail } from './synthetic-email';

export interface EmailVerificationSubject {
  readonly isDemo: boolean;
  readonly email?: string | null;
}

/**
 * Returns `true` when an authenticated non-demo user still carries a synthetic
 * placeholder email (`@oauth.wireseal.dev`, `@twitter.placeholder.invalid`, etc.)
 * and must verify a real email before minting keys or connecting providers.
 */
export function requiresEmailVerification(
  actor: EmailVerificationSubject | null | undefined,
): boolean {
  if (!actor || actor.isDemo) return false;
  if (actor.email === undefined) return false;
  return isSyntheticAccountEmail(actor.email);
}

export function emailVerificationRequiredResponse(): NextResponse {
  return NextResponse.json(
    {
      error: 'email_verification_required',
      message:
        'Verify a real email address in /account before creating API keys or connecting providers.',
    },
    {
      status: 403,
      headers: {
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        Vary: 'Cookie, Authorization',
      },
    },
  );
}
