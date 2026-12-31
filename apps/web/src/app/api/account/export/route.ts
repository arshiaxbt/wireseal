// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import {
  account,
  apikey,
  createNeonHttpDb,
  parseApiKeyMetadata,
  user,
  userObservabilityConfigs,
  userProviderCredentials,
  userRoutingPresets,
} from '@wireseal/db';
import { eq } from 'drizzle-orm';
import { withPrivateCacheHeaders } from '@/lib/account-http';
import {
  getDemoCredsStore,
  getDemoKeysStore,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function parseJsonSafe(raw: string | null | undefined): unknown {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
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

    const exportedAt = new Date().toISOString();

    if (actor.isDemo) {
      const demoKeys = getDemoKeysStore().get(actor.userId) ?? [];
      const demoCreds = getDemoCredsStore().get(actor.userId) ?? [];
      const payload = {
        schema: 'wireseal.account.export.v1',
        exportedAt,
        notice: 'Metadata only. Secret keys, OAuth tokens, and encrypted provider credentials are excluded.',
        profile: {
          id: actor.userId,
          name: 'Demo Developer',
          email: 'demo@wireseal.local',
          emailVerified: true,
          createdAt: exportedAt,
        },
        linkedSignInMethods: [],
        apiKeys: demoKeys.map((k) => ({
          id: k.id,
          name: k.name,
          prefixHint: k.start,
          enabled: k.enabled,
          rateLimitMax: k.rateLimitMax,
          requestCount: k.requestCount,
          zdrOnly: k.zdrOnly,
          scopePreset: k.scopePreset,
          allowedModels: k.allowedModels,
          createdAt: k.createdAt,
          lastRequest: k.lastRequest,
          expiresAt: k.expiresAt,
        })),
        connectedProviders: demoCreds.map((c) => ({
          id: c.id,
          provider: c.provider,
          keyLabel: c.keyLabel,
          credentialType: c.credentialType,
          keyHint: c.keyHint,
          complianceGate: c.complianceGate,
          expiresAt: c.expiresAt,
          updatedAt: c.updatedAt,
        })),
        routingCombos: [],
        observabilityTargets: [],
      };

      const res = new NextResponse(JSON.stringify(payload, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="wireseal-account-export.json"',
        },
      });
      return withPrivateCacheHeaders(res);
    }

    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Database unavailable.' }, { status: 503 }),
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const [userRows, accountRows, keyRows, credRows, presetRows, obsRows] = await Promise.all([
      db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerified,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        })
        .from(user)
        .where(eq(user.id, actor.userId))
        .limit(1),
      db
        .select({
          providerId: account.providerId,
          createdAt: account.createdAt,
          updatedAt: account.updatedAt,
        })
        .from(account)
        .where(eq(account.userId, actor.userId)),
      db
        .select({
          id: apikey.id,
          name: apikey.name,
          start: apikey.start,
          prefix: apikey.prefix,
          enabled: apikey.enabled,
          rateLimitMax: apikey.rateLimitMax,
          requestCount: apikey.requestCount,
          metadata: apikey.metadata,
          createdAt: apikey.createdAt,
          lastRequest: apikey.lastRequest,
          expiresAt: apikey.expiresAt,
          revokedAt: apikey.revokedAt,
        })
        .from(apikey)
        .where(eq(apikey.userId, actor.userId)),
      db
        .select({
          id: userProviderCredentials.id,
          provider: userProviderCredentials.provider,
          keyLabel: userProviderCredentials.keyLabel,
          credentialType: userProviderCredentials.credentialType,
          keyHint: userProviderCredentials.keyHint,
          complianceGate: userProviderCredentials.complianceGate,
          expiresAt: userProviderCredentials.expiresAt,
          createdAt: userProviderCredentials.createdAt,
          updatedAt: userProviderCredentials.updatedAt,
        })
        .from(userProviderCredentials)
        .where(eq(userProviderCredentials.userId, actor.userId)),
      db
        .select({
          id: userRoutingPresets.id,
          slug: userRoutingPresets.slug,
          name: userRoutingPresets.name,
          stepsJson: userRoutingPresets.stepsJson,
          zdrOnly: userRoutingPresets.zdrOnly,
          createdAt: userRoutingPresets.createdAt,
          updatedAt: userRoutingPresets.updatedAt,
        })
        .from(userRoutingPresets)
        .where(eq(userRoutingPresets.userId, actor.userId)),
      db
        .select({
          id: userObservabilityConfigs.id,
          name: userObservabilityConfigs.name,
          targetType: userObservabilityConfigs.targetType,
          enabled: userObservabilityConfigs.enabled,
          endpointHint: userObservabilityConfigs.endpointHint,
          eventsJson: userObservabilityConfigs.eventsJson,
          createdAt: userObservabilityConfigs.createdAt,
          updatedAt: userObservabilityConfigs.updatedAt,
        })
        .from(userObservabilityConfigs)
        .where(eq(userObservabilityConfigs.userId, actor.userId)),
    ]);

    const userRow = userRows[0] ?? null;
    if (!userRow) {
      return withPrivateCacheHeaders(
        NextResponse.json({ error: 'Account not found.' }, { status: 404 }),
      );
    }

    const payload = {
      schema: 'wireseal.account.export.v1',
      exportedAt,
      notice:
        'Metadata only. Secret API keys, SHA-256 key hashes, OAuth tokens, and AES-256-GCM provider credentials are never included.',
      profile: {
        id: userRow.id,
        name: userRow.name,
        email: userRow.email,
        emailVerified: Boolean(userRow.emailVerified),
        createdAt: toIso(userRow.createdAt),
        updatedAt: toIso(userRow.updatedAt),
      },
      linkedSignInMethods: accountRows.map((a) => ({
        provider: a.providerId,
        linkedAt: toIso(a.createdAt),
        updatedAt: toIso(a.updatedAt),
      })),
      apiKeys: keyRows.map((k) => ({
        id: k.id,
        name: k.name,
        prefixHint: k.start,
        prefix: k.prefix,
        enabled: k.enabled,
        rateLimitMax: k.rateLimitMax,
        requestCount: k.requestCount,
        metadata: parseApiKeyMetadata(k.metadata),
        createdAt: toIso(k.createdAt),
        lastRequest: toIso(k.lastRequest),
        expiresAt: toIso(k.expiresAt),
        revokedAt: toIso(k.revokedAt),
      })),
      connectedProviders: credRows.map((c) => ({
        id: c.id,
        provider: c.provider,
        keyLabel: c.keyLabel,
        credentialType: c.credentialType,
        keyHint: c.keyHint,
        complianceGate: c.complianceGate,
        expiresAt: toIso(c.expiresAt),
        createdAt: toIso(c.createdAt),
        updatedAt: toIso(c.updatedAt),
      })),
      routingCombos: presetRows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        zdrOnly: p.zdrOnly,
        steps: parseJsonSafe(p.stepsJson),
        createdAt: toIso(p.createdAt),
        updatedAt: toIso(p.updatedAt),
      })),
      observabilityTargets: obsRows.map((o) => ({
        id: o.id,
        name: o.name,
        targetType: o.targetType,
        enabled: o.enabled,
        endpointHint: o.endpointHint,
        events: parseJsonSafe(o.eventsJson),
        createdAt: toIso(o.createdAt),
        updatedAt: toIso(o.updatedAt),
      })),
    };

    const res = new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="wireseal-account-export.json"',
      },
    });
    return withPrivateCacheHeaders(res);
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to export account metadata.' }, { status: 500 }),
    );
  }
}
