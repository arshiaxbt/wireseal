// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { createNeonHttpDb, user } from '@wireseal/db';
import { eq } from 'drizzle-orm';
import { withPrivateCacheHeaders } from '@/lib/account-http';
import { isSyntheticOAuthEmail } from '@/lib/auth';
import {
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  emailVerificationRequiredResponse,
  requiresEmailVerification,
} from '@/lib/email-verification-guard';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { getLoopsSubscriptionStatus, setLoopsSubscriptionStatus } from '@/lib/loops-contacts';

const UpdateEmailPreferencesSchema = z.object({
  subscribed: z.boolean(),
});

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, PATCH, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, PATCH, HEAD, OPTIONS',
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
      return withPrivateCacheHeaders(
        NextResponse.json(
          { available: true, exists: true, subscribed: true, demo: true },
          { status: 200 },
        ),
      );
    }

    if (requiresEmailVerification(actor) || !actor.email || isSyntheticOAuthEmail(actor.email)) {
      return emailVerificationRequiredResponse();
    }

    const loopsApiKey = await readRuntimeEnvVar('LOOPS_API_KEY');
    const status = await getLoopsSubscriptionStatus(loopsApiKey, actor.email);
    return withPrivateCacheHeaders(NextResponse.json(status, { status: 200 }));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json(
        { available: false, exists: false, subscribed: false },
        { status: 200 },
      ),
    );
  }
}

export async function PATCH(request: Request) {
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

    if (requiresEmailVerification(actor) || (!actor.isDemo && (!actor.email || isSyntheticOAuthEmail(actor.email)))) {
      return emailVerificationRequiredResponse();
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'invalid_json', message: 'Malformed JSON body.' }, { status: 400 }),
      );
    }

    const parsed = UpdateEmailPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          { error: 'invalid_payload', message: 'subscribed must be a boolean.' },
          { status: 400 },
        ),
      );
    }

    if (actor.isDemo) {
      return withPrivateCacheHeaders(
        NextResponse.json({ ok: true, subscribed: parsed.data.subscribed, demo: true }, { status: 200 }),
      );
    }

    const [loopsApiKey, databaseUrl] = await Promise.all([
      readRuntimeEnvVar('LOOPS_API_KEY'),
      readRuntimeEnvVar('DATABASE_URL'),
    ]);

    let displayName: string | null = null;
    if (databaseUrl) {
      const db = createNeonHttpDb(databaseUrl);
      const rows = await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, actor.userId))
        .limit(1);
      displayName = rows[0]?.name ?? null;
    }

    const updated = await setLoopsSubscriptionStatus(loopsApiKey, {
      email: actor.email!,
      name: displayName,
      subscribed: parsed.data.subscribed,
    });

    if (!updated.ok) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          {
            error: 'email_preferences_unavailable',
            message: 'Could not update email preferences right now.',
          },
          { status: 503 },
        ),
      );
    }

    return withPrivateCacheHeaders(
      NextResponse.json({ ok: true, subscribed: parsed.data.subscribed }, { status: 200 }),
    );
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json(
        {
          error: 'email_preferences_failed',
          message: 'Unable to update email preferences right now.',
        },
        { status: 500 },
      ),
    );
  }
}
