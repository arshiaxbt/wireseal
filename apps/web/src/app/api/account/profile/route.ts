// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  account,
  apikey,
  createNeonHttpDb,
  user,
  userProviderCredentials,
  verification,
} from '@wireseal/db';
import { eq } from 'drizzle-orm';
import { buildClearAuthCookies, withPrivateCacheHeaders } from '@/lib/account-http';
import {
  autoHealSyntheticUserEmailFromLinkedAccounts,
  isSyntheticOAuthEmail,
} from '@/lib/auth';
import {
  getDemoCredsStore,
  getDemoKeysStore,
  readRuntimeEnvVar,
  resolveCredentialActor,
  revokeAllUserGatewayCaches,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { pendingEmailLinks } from '@/lib/link-email';
import { deleteLoopsContact, syncVerifiedUserToLoops } from '@/lib/loops-contacts';

export interface AccountProfilePayload {
  readonly userId: string;
  readonly name: string;
  readonly email: string | null;
  readonly image: string | null;
  readonly emailVerified: boolean;
  readonly isSyntheticEmail: boolean;
  readonly createdAt: string | null;
  readonly activeKeyCount: number;
  readonly connectedCredentialCount: number;
  readonly linkedProviders: {
    readonly github: boolean;
    readonly google: boolean;
    readonly twitter: boolean;
  };
  readonly legacyOAuthProviders: readonly string[];
  readonly isDemo: boolean;
}

const UpdateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Display name cannot be empty.')
    .max(80, 'Display name must be 80 characters or fewer.'),
});

const DeleteAccountSchema = z.object({
  confirmEmail: z.string().trim().optional(),
  confirmDelete: z.boolean().optional(),
});

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, PATCH, DELETE, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, PATCH, DELETE, HEAD, OPTIONS',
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
      const demoKeys = getDemoKeysStore().get(actor.userId) ?? [];
      const demoCreds = getDemoCredsStore().get(actor.userId) ?? [];
      const payload: AccountProfilePayload = {
        userId: actor.userId,
        name: 'Demo Developer',
        email: 'demo@wireseal.local',
        image: null,
        emailVerified: true,
        isSyntheticEmail: false,
        createdAt: new Date().toISOString(),
        activeKeyCount: demoKeys.filter((k) => k.enabled).length,
        connectedCredentialCount: demoCreds.length,
        linkedProviders: { github: false, google: false, twitter: false },
        legacyOAuthProviders: [],
        isDemo: true,
      };
      return withPrivateCacheHeaders(NextResponse.json(payload, { status: 200 }));
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const [userRows, accountRows, keyRows, credRows] = await Promise.all([
      db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          emailVerified: user.emailVerified,
          createdAt: user.createdAt,
        })
        .from(user)
        .where(eq(user.id, actor.userId))
        .limit(1),
      db
        .select({ providerId: account.providerId })
        .from(account)
        .where(eq(account.userId, actor.userId)),
      db
        .select({ enabled: apikey.enabled, revokedAt: apikey.revokedAt })
        .from(apikey)
        .where(eq(apikey.userId, actor.userId)),
      db
        .select({ id: userProviderCredentials.id })
        .from(userProviderCredentials)
        .where(eq(userProviderCredentials.userId, actor.userId)),
    ]);

    const userRow = userRows[0] ?? null;
    if (!userRow) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Account not found.' }, { status: 404 }),
      );
    }

    const providerIds = accountRows.map((row) => row.providerId);
    let effectiveEmail = userRow.email;
    let effectiveEmailVerified = Boolean(userRow.emailVerified);
    let effectiveIsSynthetic = isSyntheticOAuthEmail(effectiveEmail);
    let autoHealed = false;

    if (
      effectiveIsSynthetic &&
      (providerIds.includes('github') || providerIds.includes('google'))
    ) {
      const loopsApiKey = await readRuntimeEnvVar('LOOPS_API_KEY');
      const healed = await autoHealSyntheticUserEmailFromLinkedAccounts({
        db,
        loopsApiKey,
        userId: userRow.id,
        currentEmail: effectiveEmail,
      });
      if (healed.promoted) {
        effectiveEmail = healed.email;
        effectiveEmailVerified = true;
        effectiveIsSynthetic = false;
        autoHealed = true;
      }
    }

    const legacyOAuthProviders = Array.from(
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

    const payload: AccountProfilePayload = {
      userId: userRow.id,
      name: userRow.name,
      email: effectiveEmail,
      image: userRow.image ?? null,
      emailVerified: effectiveEmailVerified,
      isSyntheticEmail: effectiveIsSynthetic,
      createdAt:
        userRow.createdAt instanceof Date
          ? userRow.createdAt.toISOString()
          : userRow.createdAt
            ? String(userRow.createdAt)
            : null,
      activeKeyCount: keyRows.filter((k) => k.enabled && !k.revokedAt).length,
      connectedCredentialCount: credRows.length,
      linkedProviders: {
        github: providerIds.includes('github'),
        google: providerIds.includes('google'),
        twitter: providerIds.includes('twitter'),
      },
      legacyOAuthProviders,
      isDemo: false,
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
      NextResponse.json({ error: 'Unable to load account profile.' }, { status: 500 }),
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'invalid_json', message: 'Malformed JSON body.' }, { status: 400 }),
      );
    }

    const parsed = UpdateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          {
            error: 'invalid_name',
            message: parsed.error.issues[0]?.message ?? 'Enter a valid display name.',
          },
          { status: 400 },
        ),
      );
    }

    if (actor.isDemo) {
      return withPrivateCacheHeaders(
        NextResponse.json({ ok: true, demo: true, name: parsed.data.name }, { status: 200 }),
      );
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const updatedRows = await db
      .update(user)
      .set({
        name: parsed.data.name,
        updatedAt: new Date(),
      })
      .where(eq(user.id, actor.userId))
      .returning({
        email: user.email,
        emailVerified: user.emailVerified,
        name: user.name,
      });

    const updated = updatedRows[0] ?? null;
    if (!updated) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Account not found.' }, { status: 404 }),
      );
    }

    const loopsApiKey = await readRuntimeEnvVar('LOOPS_API_KEY');
    await syncVerifiedUserToLoops(loopsApiKey, updated);

    const response = withPrivateCacheHeaders(
      NextResponse.json({ ok: true, name: updated.name }, { status: 200 }),
    );
    const clearCookies = await buildClearAuthCookies(requestUrl);
    for (const cookie of clearCookies) {
      response.headers.append('Set-Cookie', cookie);
    }
    return response;
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to update profile.' }, { status: 500 }),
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

    const parsed = DeleteAccountSchema.safeParse(body);
    if (!parsed.success) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'invalid_confirmation' }, { status: 400 }),
      );
    }

    if (actor.isDemo) {
      getDemoKeysStore().delete(actor.userId);
      getDemoCredsStore().delete(actor.userId);
      const response = withPrivateCacheHeaders(
        NextResponse.json({ ok: true, demo: true, deleted: true }, { status: 200 }),
      );
      const clearCookies = await buildClearAuthCookies(requestUrl, {
        includeSessionToken: true,
        includeDemoCookie: true,
      });
      for (const cookie of clearCookies) {
        response.headers.append('Set-Cookie', cookie);
      }
      return response;
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const rows = await db
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(eq(user.id, actor.userId))
      .limit(1);
    const existingUser = rows[0] ?? null;
    if (!existingUser) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Account not found.' }, { status: 404 }),
      );
    }

    const synthetic = isSyntheticOAuthEmail(existingUser.email);
    if (!synthetic) {
      const expected = existingUser.email.trim().toLowerCase();
      const supplied = parsed.data.confirmEmail?.trim().toLowerCase() ?? '';
      if (supplied !== expected) {
        return withPrivateCacheHeaders(
          NextResponse.json(
            {
              error: 'confirmation_mismatch',
              message: 'Type your exact account email address to confirm deletion.',
            },
            { status: 400 },
          ),
        );
      }
    } else if (parsed.data.confirmDelete !== true) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          {
            error: 'confirmation_required',
            message: 'Confirm permanent account deletion to continue.',
          },
          { status: 400 },
        ),
      );
    }

    // 1. Invalidate all API keys and provider vault entries in Gateway KV before DB cascade delete.
    await revokeAllUserGatewayCaches(db, existingUser.id);

    // 2. Delete pending email-link verification rows and cascade-delete user + sessions + keys + vault.
    await db.delete(verification).where(pendingEmailLinks(existingUser.id)).catch(() => undefined);
    await db.delete(user).where(eq(user.id, existingUser.id));

    // 3. Full GDPR contact deletion in Loops so deleted users never receive future emails.
    const loopsApiKey = await readRuntimeEnvVar('LOOPS_API_KEY');
    await deleteLoopsContact(loopsApiKey, existingUser.email);

    const response = withPrivateCacheHeaders(
      NextResponse.json({ ok: true, deleted: true }, { status: 200 }),
    );
    const clearCookies = await buildClearAuthCookies(requestUrl, {
      includeSessionToken: true,
      includeDemoCookie: true,
    });
    for (const cookie of clearCookies) {
      response.headers.append('Set-Cookie', cookie);
    }
    return response;
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json(
        { error: 'delete_failed', message: 'Unable to delete account right now.' },
        { status: 500 },
      ),
    );
  }
}
