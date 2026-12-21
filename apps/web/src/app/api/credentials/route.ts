import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  bytesToBase64Url,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
} from '@wireseal/shared';
import { auth, isDatabaseConfigured } from '@/lib/auth';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';

export interface StoredCredentialSummary {
  readonly id: string;
  readonly provider: string;
  readonly credentialType: 'oauth-openrouter' | 'byok';
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly updatedAt: string;
}

declare global {
  var __wiresealDemoCredentials: Map<string, StoredCredentialSummary[]> | undefined;
  var __wiresealFallbackMasterKey: Promise<string> | undefined;
}

function getDemoCredsStore(): Map<string, StoredCredentialSummary[]> {
  if (!globalThis.__wiresealDemoCredentials) {
    globalThis.__wiresealDemoCredentials = new Map();
  }
  return globalThis.__wiresealDemoCredentials;
}

function getMasterKey(isDemo: boolean): Promise<string> | null {
  const configured = process.env.WIRESEAL_BYOK_MASTER_KEY?.trim();
  if (configured) return Promise.resolve(configured);
  // Fail closed when persisting to real Neon Postgres without a configured master key
  if (!isDemo && Boolean(process.env.DATABASE_URL?.trim())) {
    return null;
  }
  if (!globalThis.__wiresealFallbackMasterKey) {
    globalThis.__wiresealFallbackMasterKey = generateAesGcmMasterKeyBase64();
  }
  return globalThis.__wiresealFallbackMasterKey;
}

async function resolveActor(reqHeaders: Headers): Promise<{ userId: string; isDemo: boolean } | null> {
  try {
    const session = await auth.api.getSession({ headers: reqHeaders });
    if (session?.user?.id) {
      return { userId: session.user.id, isDemo: false };
    }
  } catch {
    // Fall through cleanly
  }
  if (!isDatabaseConfigured && reqHeaders.get('x-wireseal-demo-session') === '1') {
    return { userId: 'demo-user-local', isDemo: true };
  }
  return null;
}

const SaveCredentialSchema = z.object({
  provider: z.enum(['openrouter', 'nvidia-nim', 'opencode-zen', 'google-ai-studio', 'groq']),
  credentialType: z.enum(['oauth-openrouter', 'byok']).default('byok'),
  apiKey: z.string().min(8).max(512).optional(),
  oauthCode: z.string().min(4).max(512).optional(),
  codeVerifier: z.string().min(32).max(128).optional(),
  complianceAttested: z.boolean().default(false),
});

const DeleteCredentialSchema = z.object({
  provider: z.string().min(1),
});

export async function GET() {
  const reqHeaders = await headers();
  const actor = await resolveActor(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    const rows = await db
      .select({
        id: userProviderCredentials.id,
        provider: userProviderCredentials.provider,
        credentialType: userProviderCredentials.credentialType,
        keyHint: userProviderCredentials.keyHint,
        complianceGate: userProviderCredentials.complianceGate,
        complianceAttestedAt: userProviderCredentials.complianceAttestedAt,
        updatedAt: userProviderCredentials.updatedAt,
      })
      .from(userProviderCredentials)
      .where(eq(userProviderCredentials.userId, actor.userId));

    const credentials: StoredCredentialSummary[] = rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      credentialType: r.credentialType === 'oauth-openrouter' ? 'oauth-openrouter' : 'byok',
      keyHint: r.keyHint ?? 'encrypted',
      complianceGate: r.complianceGate,
      complianceAttestedAt: r.complianceAttestedAt ? r.complianceAttestedAt.toISOString() : null,
      updatedAt: r.updatedAt.toISOString(),
    }));

    return NextResponse.json({ credentials });
  }

  return NextResponse.json({
    credentials: getDemoCredsStore().get(actor.userId) ?? [],
  });
}

export async function POST(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveActor(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = SaveCredentialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid credential payload.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { provider, credentialType, complianceAttested } = parsed.data;

  // Enforce mandatory legal/compliance attestations
  let complianceGate: string | null = null;
  if (provider === 'google-ai-studio') {
    complianceGate = 'google-geo';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'Google AI Studio BYOK requires acknowledging regional eligibility and Google free-tier training terms.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'nvidia-nim') {
    complianceGate = 'nim-non-commercial';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'NVIDIA NIM BYOK requires attesting to non-commercial development & prototyping use only.',
        },
        { status: 400 },
      );
    }
  }

  let secretToStore = parsed.data.apiKey?.trim() ?? '';

  // Exchange OpenRouter OAuth PKCE code for a user-scoped key when oauthCode is supplied
  if (provider === 'openrouter' && credentialType === 'oauth-openrouter' && parsed.data.oauthCode) {
    try {
      const exchangeRes = await fetch('https://openrouter.ai/api/v1/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: parsed.data.oauthCode,
          code_verifier: parsed.data.codeVerifier,
          code_challenge_method: 'S256',
        }),
      });
      if (!exchangeRes.ok) {
        return NextResponse.json(
          { error: `OpenRouter PKCE key exchange failed (HTTP ${exchangeRes.status}).` },
          { status: 502 },
        );
      }
      const exchangeJson = (await exchangeRes.json()) as { key?: string };
      if (!exchangeJson.key) {
        return NextResponse.json(
          { error: 'OpenRouter PKCE exchange returned no API key.' },
          { status: 502 },
        );
      }
      secretToStore = exchangeJson.key;
    } catch {
      return NextResponse.json(
        { error: 'Unable to reach OpenRouter PKCE token exchange endpoint.' },
        { status: 502 },
      );
    }
  }

  if (!secretToStore) {
    return NextResponse.json(
      { error: 'Provider API key or OpenRouter PKCE code is required.' },
      { status: 400 },
    );
  }

  const masterKeyPromise = getMasterKey(actor.isDemo);
  if (!masterKeyPromise) {
    return NextResponse.json(
      {
        error:
          'Encrypted BYOK vault is unavailable: WIRESEAL_BYOK_MASTER_KEY must be configured when DATABASE_URL is active.',
      },
      { status: 503 },
    );
  }
  const masterKey = await masterKeyPromise;
  const aad = `${actor.userId}:${provider}`;
  const envelope = await encryptSecret(secretToStore, masterKey, aad);
  const keyHint = `${secretToStore.slice(0, 6)}...${secretToStore.slice(-4)}`;
  const now = new Date();
  const randomIdBytes = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(randomIdBytes);
  const id = `cred_${bytesToBase64Url(randomIdBytes)}`;

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    await db
      .insert(userProviderCredentials)
      .values({
        id,
        userId: actor.userId,
        provider,
        credentialType,
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
        keyHint,
        complianceGate,
        complianceAttestedAt: complianceGate ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [userProviderCredentials.userId, userProviderCredentials.provider],
        set: {
          credentialType,
          ciphertext: envelope.ciphertext,
          iv: envelope.iv,
          authTag: envelope.authTag,
          keyHint,
          complianceGate,
          complianceAttestedAt: complianceGate ? now : null,
          updatedAt: now,
        },
      });
  } else {
    const existing = (getDemoCredsStore().get(actor.userId) ?? []).filter(
      (c) => c.provider !== provider,
    );
    const summary: StoredCredentialSummary = {
      id,
      provider,
      credentialType,
      keyHint,
      complianceGate,
      complianceAttestedAt: complianceGate ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    };
    getDemoCredsStore().set(actor.userId, [summary, ...existing]);
  }

  return NextResponse.json({
    saved: true,
    credential: {
      id,
      provider,
      credentialType,
      keyHint,
      encryption: envelope.algorithm,
      complianceGate,
      complianceAttestedAt: complianceGate ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    },
  });
}

export async function DELETE(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveActor(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = DeleteCredentialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Provider is required.' }, { status: 400 });
  }

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    await db
      .delete(userProviderCredentials)
      .where(
        and(
          eq(userProviderCredentials.userId, actor.userId),
          eq(userProviderCredentials.provider, parsed.data.provider),
        ),
      );
  } else {
    const existing = getDemoCredsStore().get(actor.userId) ?? [];
    getDemoCredsStore().set(
      actor.userId,
      existing.filter((c) => c.provider !== parsed.data.provider),
    );
  }

  return NextResponse.json({ removed: true, provider: parsed.data.provider });
}
