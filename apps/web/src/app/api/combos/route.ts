// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  ALL_MODELS,
  bytesToBase64Url,
  COMBO_SLUG_REGEX,
  MAX_COMBO_STEPS,
  MAX_USER_ROUTING_PRESETS,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
  type UserRoutingPreset,
  type UserRoutingPresetStep,
} from '@wireseal/shared';
import { createNeonHttpDb, userRoutingPresets } from '@wireseal/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import { readRuntimeEnvVar, resolveCredentialActor } from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { mutateForUser } from '@/lib/user-mutation';
import { getCloudflareEnv } from '@/lib/runtime-env';

const VALID_MODEL_IDS = new Set<string>(ALL_MODELS.map((m) => m.id));
const MODEL_BY_ID = new Map(ALL_MODELS.map((m) => [m.id, m]));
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

const ComboStepSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    provider: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
  })
  .strict();

const CreateOrUpdateComboSchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        COMBO_SLUG_REGEX,
        'Slug must be 2-32 lowercase alphanumeric characters or hyphens (starting with letter/digit).',
      ),
    name: z.string().trim().min(1).max(64),
    steps: z.array(ComboStepSchema).min(1).max(MAX_COMBO_STEPS),
    zdrOnly: z.boolean().default(false),
  })
  .strict();

const DeleteComboSchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    slug: z.string().trim().toLowerCase().regex(COMBO_SLUG_REGEX).optional(),
  })
  .refine((v) => Boolean(v.id || v.slug), {
    message: 'Either id or slug is required.',
  });

declare global {
  var __wiresealDemoCombos: Map<string, UserRoutingPreset[]> | undefined;
}

function getDemoCombosStore(): Map<string, UserRoutingPreset[]> {
  if (!globalThis.__wiresealDemoCombos) {
    globalThis.__wiresealDemoCombos = new Map();
  }
  return globalThis.__wiresealDemoCombos;
}

async function purgeUserCombosCache(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (kv && typeof kv.delete === 'function') {
      await kv.delete(`combos:v1:${userId}`);
      return true;
    }
  } catch {
    // Non-fatal: Gateway KV TTL expires cleanly
  }
  return false;
}

function validateComboSteps(
  steps: readonly { readonly modelId: string; readonly provider?: UpstreamProviderId }[],
): { readonly ok: true; readonly normalized: UserRoutingPresetStep[] } | { readonly ok: false; readonly error: string } {
  const normalized: UserRoutingPresetStep[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (!VALID_MODEL_IDS.has(step.modelId)) {
      return {
        ok: false,
        error: `Step ${i + 1} references unknown model "${step.modelId}".`,
      };
    }
    const model = MODEL_BY_ID.get(step.modelId)!;
    if (step.provider && !model.routes.some((r) => r.provider === step.provider)) {
      return {
        ok: false,
        error: `Step ${i + 1}: provider "${step.provider}" does not serve "${step.modelId}".`,
      };
    }
    normalized.push({
      modelId: step.modelId,
      ...(step.provider ? { provider: step.provider } : {}),
    });
  }
  return { ok: true, normalized };
}

function parseStoredSteps(rawJson: string): UserRoutingPresetStep[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const out: UserRoutingPresetStep[] = [];
    for (const item of parsed) {
      const checked = ComboStepSchema.safeParse(item);
      if (checked.success && VALID_MODEL_IDS.has(checked.data.modelId)) {
        out.push({
          modelId: checked.data.modelId,
          ...(checked.data.provider ? { provider: checked.data.provider } : {}),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function mapRowToPreset(row: {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly stepsJson: string;
  readonly zdrOnly: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}): UserRoutingPreset {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    steps: parseStoredSteps(row.stepsJson),
    zdrOnly: row.zdrOnly,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to load custom combos.' }, { status: 500 }),
    );
  }
}

async function handleGet(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  if (actor.isDemo) {
    const combos = getDemoCombosStore().get(actor.userId) ?? [];
    return NextResponse.json(
      { combos, maxCombos: MAX_USER_ROUTING_PRESETS, maxSteps: MAX_COMBO_STEPS },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json(
      { combos: [], maxCombos: MAX_USER_ROUTING_PRESETS, maxSteps: MAX_COMBO_STEPS },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const db = createNeonHttpDb(databaseUrl);
  const rows = await db
    .select()
    .from(userRoutingPresets)
    .where(eq(userRoutingPresets.userId, actor.userId))
    .orderBy(desc(userRoutingPresets.updatedAt));

  return NextResponse.json(
    {
      combos: rows.map(mapRowToPreset),
      maxCombos: MAX_USER_ROUTING_PRESETS,
      maxSteps: MAX_COMBO_STEPS,
    },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to create custom combo.' }, { status: 500 }),
    );
  }
}

async function handlePost(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = CreateOrUpdateComboSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid combo payload.',
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  const stepsCheck = validateComboSteps(parsed.data.steps);
  if (!stepsCheck.ok) {
    return NextResponse.json({ error: stepsCheck.error }, { status: 400 });
  }

  const now = new Date();
  const idBytes = new Uint8Array(new ArrayBuffer(10));
  globalThis.crypto.getRandomValues(idBytes);
  const comboId = `cmb_${bytesToBase64Url(idBytes)}`;
  const { slug, name, zdrOnly } = parsed.data;

  if (actor.isDemo) {
    const existing = getDemoCombosStore().get(actor.userId) ?? [];
    if (existing.some((c) => c.slug === slug)) {
      return NextResponse.json(
        { error: `A combo with slug "${slug}" already exists.` },
        { status: 409 },
      );
    }
    if (existing.length >= MAX_USER_ROUTING_PRESETS) {
      return NextResponse.json(
        { error: `Maximum of ${MAX_USER_ROUTING_PRESETS} custom combos reached.` },
        { status: 400 },
      );
    }
    const preset: UserRoutingPreset = {
      id: comboId,
      slug,
      name,
      steps: stepsCheck.normalized,
      zdrOnly,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    getDemoCombosStore().set(actor.userId, [preset, ...existing]);
    const kvPurged = await purgeUserCombosCache(actor.userId);
    return NextResponse.json({ combo: preset, kvPurged }, { status: 201 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  }

  const db = createNeonHttpDb(databaseUrl);
  const inserted = await mutateForUser(db, actor.userId, sql`
    INSERT INTO ${userRoutingPresets} (id, user_id, slug, name, steps_json, zdr_only, created_at, updated_at)
    SELECT ${comboId}, ${actor.userId}, ${slug}, ${name}, ${JSON.stringify(stepsCheck.normalized)},
           ${zdrOnly}, ${now.toISOString()}, ${now.toISOString()}
    WHERE (SELECT count(*) FROM ${userRoutingPresets} WHERE user_id = ${actor.userId})
          < ${MAX_USER_ROUTING_PRESETS}
    ON CONFLICT (user_id, slug) DO NOTHING
    RETURNING id
  `);
  if (inserted.length !== 1) {
    const [duplicate] = await db
      .select({ id: userRoutingPresets.id })
      .from(userRoutingPresets)
      .where(and(eq(userRoutingPresets.userId, actor.userId), eq(userRoutingPresets.slug, slug)))
      .limit(1);
    if (duplicate) {
      return NextResponse.json(
        { error: `A combo with slug "${slug}" already exists.` },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: `Maximum of ${MAX_USER_ROUTING_PRESETS} custom combos reached.` },
      { status: 400 },
    );
  }

  const kvPurged = await purgeUserCombosCache(actor.userId);
  const preset: UserRoutingPreset = {
    id: comboId,
    slug,
    name,
    steps: stepsCheck.normalized,
    zdrOnly,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  return NextResponse.json({ combo: preset, kvPurged }, { status: 201 });
}

export async function PUT(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePut(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to update custom combo.' }, { status: 500 }),
    );
  }
}

async function handlePut(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = CreateOrUpdateComboSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? 'Invalid combo payload.',
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  const stepsCheck = validateComboSteps(parsed.data.steps);
  if (!stepsCheck.ok) {
    return NextResponse.json({ error: stepsCheck.error }, { status: 400 });
  }

  const now = new Date();
  const { id, slug, name, zdrOnly } = parsed.data;

  if (actor.isDemo) {
    const existing = getDemoCombosStore().get(actor.userId) ?? [];
    const targetIdx = existing.findIndex((c) => (id ? c.id === id : c.slug === slug));
    if (targetIdx < 0) {
      return NextResponse.json({ error: 'Combo not found.' }, { status: 404 });
    }
    const target = existing[targetIdx]!;
    if (existing.some((c, idx) => idx !== targetIdx && c.slug === slug)) {
      return NextResponse.json(
        { error: `Another combo already uses slug "${slug}".` },
        { status: 409 },
      );
    }
    const updated: UserRoutingPreset = {
      ...target,
      slug,
      name,
      steps: stepsCheck.normalized,
      zdrOnly,
      updatedAt: now.toISOString(),
    };
    const nextList = [...existing];
    nextList[targetIdx] = updated;
    getDemoCombosStore().set(actor.userId, nextList);
    const kvPurged = await purgeUserCombosCache(actor.userId);
    return NextResponse.json({ combo: updated, kvPurged }, { status: 200 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  }

  const db = createNeonHttpDb(databaseUrl);
  const existingRows = await db
    .select()
    .from(userRoutingPresets)
    .where(eq(userRoutingPresets.userId, actor.userId));

  const target = existingRows.find((r) => (id ? r.id === id : r.slug === slug));
  if (!target) {
    return NextResponse.json({ error: 'Combo not found.' }, { status: 404 });
  }
  if (existingRows.some((r) => r.id !== target.id && r.slug === slug)) {
    return NextResponse.json(
      { error: `Another combo already uses slug "${slug}".` },
      { status: 409 },
    );
  }

  await db
    .update(userRoutingPresets)
    .set({
      slug,
      name,
      stepsJson: JSON.stringify(stepsCheck.normalized),
      zdrOnly,
      updatedAt: now,
    })
    .where(and(eq(userRoutingPresets.id, target.id), eq(userRoutingPresets.userId, actor.userId)));

  const kvPurged = await purgeUserCombosCache(actor.userId);
  const updated: UserRoutingPreset = {
    id: target.id,
    slug,
    name,
    steps: stepsCheck.normalized,
    zdrOnly,
    createdAt: target.createdAt.toISOString(),
    updatedAt: now.toISOString(),
  };

  return NextResponse.json({ combo: updated, kvPurged }, { status: 200 });
}

export async function DELETE(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleDelete(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to delete custom combo.' }, { status: 500 }),
    );
  }
}

async function handleDelete(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = DeleteComboSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Combo id or slug is required.' },
      { status: 400 },
    );
  }

  const { id, slug } = parsed.data;

  if (actor.isDemo) {
    const existing = getDemoCombosStore().get(actor.userId) ?? [];
    const next = existing.filter((c) => (id ? c.id !== id : c.slug !== slug));
    getDemoCombosStore().set(actor.userId, next);
    const kvPurged = await purgeUserCombosCache(actor.userId);
    return NextResponse.json({ deleted: true, id, slug, kvPurged }, { status: 200 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!databaseUrl) {
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  }

  const db = createNeonHttpDb(databaseUrl);
  if (id) {
    await db
      .delete(userRoutingPresets)
      .where(and(eq(userRoutingPresets.id, id), eq(userRoutingPresets.userId, actor.userId)));
  } else if (slug) {
    await db
      .delete(userRoutingPresets)
      .where(and(eq(userRoutingPresets.slug, slug), eq(userRoutingPresets.userId, actor.userId)));
  }

  const kvPurged = await purgeUserCombosCache(actor.userId);
  return NextResponse.json({ deleted: true, id, slug, kvPurged }, { status: 200 });
}
