// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { createNeonHttpDb, session as sessionTable } from '@wireseal/db';
import { and, desc, eq, gt, ne } from 'drizzle-orm';
import { maskIpAddress, summarizeUserAgent, withPrivateCacheHeaders } from '@/lib/account-http';
import { getAuth } from '@/lib/auth';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';

export interface AccountSessionSummary {
  readonly id: string;
  readonly isCurrent: boolean;
  readonly browser: string;
  readonly os: string;
  readonly label: string;
  readonly ipMasked: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt: string;
}

const RevokeSessionSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(128).optional(),
    allOthers: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.sessionId) || v.allOthers === true, {
    message: 'Provide sessionId or allOthers: true.',
  });

async function resolveCurrentSessionId(
  reqHeaders: Headers,
  requestUrl: URL,
): Promise<string | null> {
  try {
    const authInstance = await getAuth(requestUrl);
    const current = await authInstance.api.getSession({
      headers: reqHeaders,
      query: { disableCookieCache: true },
    });
    const sessionObj = current?.session as { id?: unknown } | undefined;
    return typeof sessionObj?.id === 'string' ? sessionObj.id : null;
  } catch {
    return null;
  }
}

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
      const now = new Date();
      const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const parsedUa = summarizeUserAgent(reqHeaders.get('user-agent'));
      const sessions: AccountSessionSummary[] = [
        {
          id: 'demo-session',
          isCurrent: true,
          browser: parsedUa.browser,
          os: parsedUa.os,
          label: parsedUa.label,
          ipMasked: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          expiresAt: expires.toISOString(),
        },
      ];
      return withPrivateCacheHeaders(NextResponse.json({ sessions }, { status: 200 }));
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const [currentSessionId, rows] = await Promise.all([
      resolveCurrentSessionId(reqHeaders, requestUrl),
      db
        .select({
          id: sessionTable.id,
          ipAddress: sessionTable.ipAddress,
          userAgent: sessionTable.userAgent,
          createdAt: sessionTable.createdAt,
          updatedAt: sessionTable.updatedAt,
          expiresAt: sessionTable.expiresAt,
        })
        .from(sessionTable)
        .where(and(eq(sessionTable.userId, actor.userId), gt(sessionTable.expiresAt, new Date())))
        .orderBy(desc(sessionTable.updatedAt)),
    ]);

    const sessions: AccountSessionSummary[] = rows.map((row) => {
      const ua = summarizeUserAgent(row.userAgent);
      return {
        id: row.id,
        isCurrent: Boolean(currentSessionId && row.id === currentSessionId),
        browser: ua.browser,
        os: ua.os,
        label: ua.label,
        ipMasked: maskIpAddress(row.ipAddress),
        createdAt:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
        updatedAt:
          row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
        expiresAt:
          row.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row.expiresAt),
      };
    });

    // Always sort current session first so the user sees their active device at the top.
    sessions.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));

    return withPrivateCacheHeaders(NextResponse.json({ sessions }, { status: 200 }));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load active sessions.' }, { status: 500 }),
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

    const parsed = RevokeSessionSchema.safeParse(body);
    if (!parsed.success) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          { error: 'invalid_request', message: 'Provide sessionId or allOthers: true.' },
          { status: 400 },
        ),
      );
    }

    if (actor.isDemo) {
      return withPrivateCacheHeaders(
        NextResponse.json({ ok: true, revokedCount: 0, demo: true }, { status: 200 }),
      );
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const currentSessionId = await resolveCurrentSessionId(reqHeaders, requestUrl);

    if (parsed.data.allOthers) {
      const deleted = await db
        .delete(sessionTable)
        .where(
          currentSessionId
            ? and(eq(sessionTable.userId, actor.userId), ne(sessionTable.id, currentSessionId))
            : eq(sessionTable.userId, actor.userId),
        )
        .returning({ id: sessionTable.id });
      return withPrivateCacheHeaders(
        NextResponse.json({ ok: true, revokedCount: deleted.length }, { status: 200 }),
      );
    }

    const targetId = parsed.data.sessionId!;
    if (currentSessionId && targetId === currentSessionId) {
      return withPrivateCacheHeaders(
        NextResponse.json(
          {
            error: 'use_sign_out_for_current_session',
            message: 'Use Sign out to end your current session.',
          },
          { status: 400 },
        ),
      );
    }

    const deleted = await db
      .delete(sessionTable)
      .where(and(eq(sessionTable.id, targetId), eq(sessionTable.userId, actor.userId)))
      .returning({ id: sessionTable.id });

    return withPrivateCacheHeaders(
      NextResponse.json({ ok: true, revokedCount: deleted.length }, { status: 200 }),
    );
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to revoke session.' }, { status: 500 }),
    );
  }
}
