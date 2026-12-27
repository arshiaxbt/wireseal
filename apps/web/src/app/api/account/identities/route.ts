// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { account, createNeonHttpDb, user } from '@wireseal/db';
import { eq } from 'drizzle-orm';
import { isSyntheticOAuthEmail } from '@/lib/auth';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';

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

const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function withPrivateCacheHeaders<T extends Response>(response: T): T {
  const existingVary = response.headers.get('vary');
  const tokens = existingVary
    ? existingVary
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of ['Cookie', 'Authorization']) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  response.headers.set('Vary', tokens.join(', '));
  return response;
}

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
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
    const email = userRow?.email ?? null;
    const providerIds = accountRows.map((row) => row.providerId);
    const githubLinked = providerIds.includes('github');
    const googleLinked = providerIds.includes('google');
    const twitterLinked = providerIds.includes('twitter');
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
      isSyntheticEmail: isSyntheticOAuthEmail(email),
      emailVerified: Boolean(userRow?.emailVerified),
      githubLinked,
      googleLinked,
      twitterLinked,
      oauthProviders,
    };

    return withPrivateCacheHeaders(NextResponse.json(payload, { status: 200 }));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load account identities.' }, { status: 500 }),
    );
  }
}
