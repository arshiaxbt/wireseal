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
  readonly oauthProviders: string[];
}

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: 'GET, OPTIONS',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (actor.isDemo) {
    const demoPayload: AccountIdentitiesPayload = {
      userId: actor.userId,
      email: 'demo@wireseal.local',
      isSyntheticEmail: false,
      emailVerified: true,
      githubLinked: false,
      oauthProviders: [],
    };
    return NextResponse.json(demoPayload, { status: 200, headers: NO_STORE_HEADERS });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json(
      { error: 'Database unavailable.' },
      { status: 503, headers: NO_STORE_HEADERS },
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
  const oauthProviders = Array.from(
    new Set(providerIds.filter((providerId) => providerId !== 'github' && providerId !== 'credential')),
  );

  const payload: AccountIdentitiesPayload = {
    userId: actor.userId,
    email,
    isSyntheticEmail: isSyntheticOAuthEmail(email),
    emailVerified: Boolean(userRow?.emailVerified),
    githubLinked,
    oauthProviders,
  };

  return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
}
