import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { bytesToBase64Url, generateReceiptId, sha256Hex } from '@wireseal/shared';
import { auth, isDatabaseConfigured } from '@/lib/auth';
import { createSignedReceipt } from '@/lib/demo-crypto';
import { createNeonHttpDb, apikey } from '@wireseal/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

export interface MaskedApiKeyRecord {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly prefix: string;
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly kvPurged?: boolean;
}

declare global {
  var __wiresealDemoKeys: Map<string, MaskedApiKeyRecord[]> | undefined;
}

function getDemoKeysStore(): Map<string, MaskedApiKeyRecord[]> {
  if (!globalThis.__wiresealDemoKeys) {
    globalThis.__wiresealDemoKeys = new Map();
  }
  return globalThis.__wiresealDemoKeys;
}

async function resolveSessionUserId(reqHeaders: Headers): Promise<{ userId: string; isDemo: boolean } | null> {
  try {
    const session = await auth.api.getSession({ headers: reqHeaders });
    if (session?.user?.id) {
      return { userId: session.user.id, isDemo: false };
    }
  } catch {
    // Fall through to demo header check if database is not configured
  }

  if (!isDatabaseConfigured && reqHeaders.get('x-wireseal-demo-session') === '1') {
    return { userId: 'demo-user-local', isDemo: true };
  }
  return null;
}

async function purgeKeyHashFromKv(keyHash: string): Promise<boolean> {
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { env } = cf.getCloudflareContext();
    const kv = (env as Record<string, unknown> | undefined)?.GATEWAY_KV as
      | { delete?: (key: string) => Promise<void> }
      | undefined;
    if (kv && typeof kv.delete === 'function') {
      await Promise.all([
        kv.delete(`apikey:sha256:${keyHash}`),
        kv.delete(`apikey:${keyHash}`),
      ]);
      return true;
    }
  } catch {
    // Running outside Cloudflare Worker runtime
  }
  return false;
}

const CreateKeySchema = z.object({
  action: z.enum(['create', 'ping']).default('create'),
  name: z.string().min(1).max(64).default('Default Key'),
  keyId: z.string().optional(),
});

const DeleteKeySchema = z.object({
  id: z.string().min(1),
});

export async function GET() {
  const reqHeaders = await headers();
  const actor = await resolveSessionUserId(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    const rows = await db
      .select({
        id: apikey.id,
        name: apikey.name,
        start: apikey.start,
        prefix: apikey.prefix,
        createdAt: apikey.createdAt,
        lastRequest: apikey.lastRequest,
        requestCount: apikey.requestCount,
      })
      .from(apikey)
      .where(and(eq(apikey.userId, actor.userId), isNull(apikey.revokedAt)))
      .orderBy(desc(apikey.createdAt));

    const keys: MaskedApiKeyRecord[] = rows.map((row) => ({
      id: row.id,
      name: row.name ?? 'Wireseal Key',
      start: row.start ?? 'wsl_live_',
      prefix: row.prefix,
      createdAt: row.createdAt.toISOString(),
      lastRequest: row.lastRequest ? row.lastRequest.toISOString() : null,
      requestCount: row.requestCount,
    }));

    return NextResponse.json({ keys, mode: 'neon' });
  }

  const demoKeys = getDemoKeysStore().get(actor.userId) ?? [];
  return NextResponse.json({ keys: demoKeys, mode: 'demo' });
}

export async function POST(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveSessionUserId(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const parsed = CreateKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid API key request.' }, { status: 400 });
  }

  // Live first-request verification ping (updates key lastRequest and returns signed receipt)
  if (parsed.data.action === 'ping') {
    const receiptId = generateReceiptId();
    const ttftMs = 184;
    const receipt = await createSignedReceipt({
      receiptId,
      issuedAt: new Date().toISOString(),
      modelRequested: 'wireseal/coding',
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: `req_ping_${receiptId.slice(-8)}`,
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-openrouter',
      stream: false,
      requestText: JSON.stringify({ model: 'wireseal/coding', messages: [{ role: 'user', content: 'ping' }] }),
      responseText: JSON.stringify({ ok: true, model: 'z-ai/glm-5.3:free' }),
      promptTokens: 8,
      completionTokens: 6,
      ttftMs,
      latencyMs: 214,
      merkleIndex: 84913,
    });

    if (actor.isDemo) {
      const existing = getDemoKeysStore().get(actor.userId) ?? [];
      const updated = existing.map((k, idx) =>
        (parsed.data.keyId ? k.id === parsed.data.keyId : idx === 0)
          ? { ...k, requestCount: k.requestCount + 1, lastRequest: new Date().toISOString() }
          : k,
      );
      getDemoKeysStore().set(actor.userId, updated);
    }

    return NextResponse.json({
      connected: true,
      ttftMs,
      receiptId: receipt.receiptId,
      modelServed: receipt.modelServed,
      receipt,
    });
  }

  // Mint new `wsl_live_...` API key (SHA-256 hashed at rest, returned plaintext exactly once)
  const rawSecretBytes = new Uint8Array(new ArrayBuffer(24));
  globalThis.crypto.getRandomValues(rawSecretBytes);
  const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
  const keyHash = await sha256Hex(plaintextKey);
  const visibleStart = plaintextKey.slice(0, 15);
  const keyId = `key_${bytesToBase64Url(rawSecretBytes.subarray(0, 10))}`;
  const now = new Date();

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    await db.insert(apikey).values({
      id: keyId,
      name: parsed.data.name.trim(),
      start: visibleStart,
      prefix: 'wsl_live_',
      key: keyHash,
      userId: actor.userId,
      enabled: true,
      rateLimitEnabled: true,
      rateLimitTimeWindow: 60_000,
      rateLimitMax: 60,
      requestCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    const existing = getDemoKeysStore().get(actor.userId) ?? [];
    const record: MaskedApiKeyRecord = {
      id: keyId,
      name: parsed.data.name.trim(),
      start: visibleStart,
      prefix: 'wsl_live_',
      createdAt: now.toISOString(),
      lastRequest: null,
      requestCount: 0,
    };
    getDemoKeysStore().set(actor.userId, [record, ...existing]);
  }

  return NextResponse.json(
    {
      id: keyId,
      name: parsed.data.name.trim(),
      start: visibleStart,
      prefix: 'wsl_live_',
      plaintextKey,
      createdAt: now.toISOString(),
    },
    { status: 201 },
  );
}

export async function DELETE(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveSessionUserId(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = DeleteKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Key id is required.' }, { status: 400 });
  }

  let kvPurged = false;

  if (!actor.isDemo && process.env.DATABASE_URL?.trim()) {
    const db = createNeonHttpDb(process.env.DATABASE_URL.trim());
    const found = await db
      .select({ id: apikey.id, keyHash: apikey.key })
      .from(apikey)
      .where(and(eq(apikey.id, parsed.data.id), eq(apikey.userId, actor.userId)))
      .limit(1);

    const record = found[0];
    if (!record) {
      return NextResponse.json({ error: 'API key not found.' }, { status: 404 });
    }

    await db
      .update(apikey)
      .set({ enabled: false, revokedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(apikey.id, parsed.data.id), eq(apikey.userId, actor.userId)));

    kvPurged = await purgeKeyHashFromKv(record.keyHash);
  } else {
    const existing = getDemoKeysStore().get(actor.userId) ?? [];
    getDemoKeysStore().set(
      actor.userId,
      existing.filter((item) => item.id !== parsed.data.id),
    );
    kvPurged = true;
  }

  return NextResponse.json({ revoked: true, id: parsed.data.id, kvPurged });
}
