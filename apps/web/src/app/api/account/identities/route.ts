// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { account, createNeonHttpDb, user } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import { buildClearAuthCookies, withPrivateCacheHeaders } from '@/lib/account-http';
import {
  autoHealSyntheticUserEmailFromLinkedAccounts,
  isSyntheticOAuthEmail,
} from '@/lib/auth';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';

export interface AccountIdentitiesPayload {
  readonly userId: string;
  readonly email: string | null;
  readonly isSyntheticEmail: boolean;
  readonly emailVerified: boolean;
  readonly githubLinked: boolean;
  readonly googleLinked: boolean;
  readonly twitterLinked: boolean;
  readonly oauthProviders: string[];
}

const UnlinkProviderSchema = z.object({
  provider: z.enum(['github', 'google', 'twitter']),
});

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, DELETE, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, DELETE, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
      },
    }),
  );
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function GET(request: Request) {
  try {
    const requestUrl = new URL(request.url);
    const reqHeaders = await headers();
    const actor = await resolveCredentialActor(reqHeaders, {
      requestUrl,
      disableCookieCache: true,
    });

    if (!actor) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
      );
    }

    if (actor.isDemo) {
      const demoPayload: AccountIdentitiesPayload = {
        userId: actor.userId,
        email: 'demo@wireseal.local',
        isSyntheticEmail: false,
        emailVerified: true,
        githubLinked: false,
        googleLinked: false,
        twitterLinked: false,
        oauthProviders: [],
      };
      return withPrivateCacheHeaders(NextResponse.json(demoPayload, { status: 200 }));
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const [userRows, accountRows] = await Promise.all([
      db
        .select({
          email: user.email,
          emailVerified: user.emailVerified,
          name: user.name,
        })
        .from(user)
        .where(eq(user.id, actor.userId))
        .limit(1),
      db
        .select({
          providerId: account.providerId,
        })
        .from(account)
        .where(eq(account.userId, actor.userId)),
    ]);

    const userRow = userRows[0] ?? null;
    let email = userRow?.email ?? null;
    let emailVerified = Boolean(userRow?.emailVerified);
    let isSyntheticEmail = isSyntheticOAuthEmail(email);
    const providerIds = accountRows.map((row) => row.providerId);
    const githubLinked = providerIds.includes('github');
    const googleLinked = providerIds.includes('google');
    const twitterLinked = providerIds.includes('twitter');
    let autoHealed = false;

    if (userRow && isSyntheticEmail && (githubLinked || googleLinked)) {
      const loopsApiKey = await readRuntimeEnvVar('LOOPS_API_KEY');
      const healed = await autoHealSyntheticUserEmailFromLinkedAccounts({
        db,
        loopsApiKey,
        userId: actor.userId,
        currentEmail: email,
      });
      if (healed.promoted) {
        email = healed.email;
        emailVerified = true;
        isSyntheticEmail = false;
        autoHealed = true;
      }
    }

    const oauthProviders = Array.from(
      new Set(
        providerIds.filter(
          (providerId) =>
            providerId !== 'github' &&
            providerId !== 'google' &&
            providerId !== 'twitter' &&
            providerId !== 'credential',
        ),
      ),
    );

    const payload: AccountIdentitiesPayload = {
      userId: actor.userId,
      email,
      isSyntheticEmail,
      emailVerified,
      githubLinked,
      googleLinked,
      twitterLinked,
      oauthProviders,
    };

    const response = withPrivateCacheHeaders(NextResponse.json(payload, { status: 200 }));
    if (autoHealed) {
      const clearCookies = await buildClearAuthCookies(requestUrl);
      for (const cookie of clearCookies) {
        response.headers.append('Set-Cookie', cookie);
      }
    }
    return response;
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load account identities.' }, { status: 500 }),
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const requestUrl = new URL(request.url);
    const reqHeaders = await headers();
    const csrfErr = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
    if (csrfErr) {
      return withPrivateCacheHeaders(csrfErr);
    }

    const actor = await resolveCredentialActor(reqHeaders, {
      requestUrl,
      disableCookieCache: true,
    });
    if (!actor) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'invalid_json', message: 'Malformed JSON body.' }, { status: 400 }),
      );
    }

    const parsed = UnlinkProviderSchema.safeParse(body);
    if (!parsed.success) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          { error: 'invalid_provider', message: 'Provider must be github, google, or twitter.' },
          { status: 400 },
        ),
      );
    }

    const targetProvider = parsed.data.provider;
    if (actor.isDemo) {
      return withPrivateCacheHeaders(
        NextResponse.json({ ok: true, demo: true, unlinked: targetProvider }, { status: 200 }),
      );
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const [userRows, accountRows] = await Promise.all([
      db
        .select({
          email: user.email,
          emailVerified: user.emailVerified,
        })
        .from(user)
        .where(eq(user.id, actor.userId))
        .limit(1),
      db
        .select({
          id: account.id,
          providerId: account.providerId,
        })
        .from(account)
        .where(eq(account.userId, actor.userId)),
    ]);

    const userRow = userRows[0] ?? null;
    if (!userRow) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
      );
    }

    const isLinked = accountRows.some((row) => row.providerId === targetProvider);
    if (!isLinked) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          { error: 'provider_not_linked', message: 'This sign-in method is not linked.' },
          { status: 404 },
        ),
      );
    }

    // Server-enforced lockout guard: never unlink the last recoverable sign-in method.
    const hasVerifiedRealEmail = Boolean(
      userRow.emailVerified && !isSyntheticOAuthEmail(userRow.email),
    );
    const remainingPrimarySocial = accountRows.filter(
      (row) =>
        (row.providerId === 'github' || row.providerId === 'google') &&
        row.providerId !== targetProvider,
    ).length;

    if (!hasVerifiedRealEmail && remainingPrimarySocial === 0) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          {
            error: 'cannot_unlink_last_method',
            message:
              'Verify your email address or link another primary sign-in method before disconnecting this provider.',
          },
          { status: 409 },
        ),
      );
    }

    await db
      .delete(account)
      .where(and(eq(account.userId, actor.userId), eq(account.providerId, targetProvider)));

    return withPrivateCacheHeaders(
      NextResponse.json({ ok: true, unlinked: targetProvider }, { status: 200 }),
    );
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json(
        { error: 'unlink_failed', message: 'Unable to disconnect this sign-in method.' },
        { status: 500 },
      ),
    );
  }
}
