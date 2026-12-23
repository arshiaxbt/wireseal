// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  MAX_CREDENTIALS_PER_USER,
  parseCloudflareByokCredential,
  UPSTREAM_PROVIDER_IDS,
  type ComplianceGate,
} from '@wireseal/shared/models';
import {
  deleteUserCredential,
  listUserCredentials,
  normalizeKeyLabel,
  readRuntimeEnvVar,
  resolveCredentialActor,
  upsertEncryptedCredential,
  type StoredCredentialSummary,
} from '@/lib/credentials-store';
import { getCloudflareExecutionContext, getGatewayServiceBinding } from '@/lib/runtime-env';
import { RETIRED_PROVIDER_IDS } from '@/lib/utils';

export type { StoredCredentialSummary };

const SaveCredentialSchema = z.object({
  provider: z.enum(UPSTREAM_PROVIDER_IDS),
  keyLabel: z.string().trim().min(1).max(32).optional().default('primary'),
  credentialType: z.enum(['oauth-openrouter', 'byok']).default('byok'),
  apiKey: z.string().trim().min(6).max(512),
  complianceAttested: z.boolean().default(false),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const DELETABLE_PROVIDER_IDS = [...UPSTREAM_PROVIDER_IDS, ...RETIRED_PROVIDER_IDS] as const;

const DeleteCredentialSchema = z.object({
  provider: z.enum(DELETABLE_PROVIDER_IDS),
  keyLabel: z.string().trim().min(1).max(32).optional(),
});

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const credentials = await listUserCredentials(actor);
  return NextResponse.json(
    { credentials },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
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
  const keyLabel = normalizeKeyLabel(parsed.data.keyLabel);
  const secretToStore = parsed.data.apiKey.trim();
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;

  // Strictly validate Cloudflare Workers AI BYOK `<accountId>:<apiToken>` format (32-char lowercase hex accountId)
  if (provider === 'cloudflare-workers-ai') {
    if (!parseCloudflareByokCredential(secretToStore)) {
      return NextResponse.json(
        {
          error:
            'Cloudflare Workers AI requires "<accountId>:<apiToken>" format where accountId is a 32-character lowercase hex string (e.g. 0123456789abcdef0123456789abcdef:your_api_token).',
        },
        { status: 400 },
      );
    }
  }

  // Enforce mandatory legal/compliance attestations across providers
  let complianceGate: ComplianceGate | null = null;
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
  } else if (provider === 'cohere') {
    complianceGate = 'cohere-non-commercial';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'Cohere Trial BYOK requires attesting to non-commercial evaluation & prototyping use only.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'freeinference') {
    complianceGate = 'harvard-research-logging';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'Harvard FreeInference (SEAS MadSys Lab) requires acknowledging academic research prompt logging terms.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'amd-token-factory') {
    complianceGate = 'amd-rocm-optin';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'AMD Token Factory (ROCm) is an opt-in regional/SSO provider requiring AMD ROCm developer terms attestation.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'modelscope') {
    complianceGate = 'modelscope-cn-kyc';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'ModelScope Inference is an opt-in regional CN provider requiring ModelScope/Alibaba account KYC attestation.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'elevenlabs') {
    complianceGate = 'elevenlabs-non-commercial';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'ElevenLabs Free tier (10K credits/mo) requires attesting to non-commercial prototyping use.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'cartesia') {
    complianceGate = 'cartesia-non-commercial';
    if (!complianceAttested) {
      return NextResponse.json(
        {
          error:
            'Cartesia Sonic Free tier (20K credits/mo) requires attesting to non-commercial development use.',
        },
        { status: 400 },
      );
    }
  }

  // Enforce per-user credential cap (updates to an existing provider:keyLabel slot are always allowed)
  const existingCredentials = await listUserCredentials(actor);
  const isUpdatingExistingSlot = existingCredentials.some(
    (c) => c.provider === provider && c.keyLabel === keyLabel,
  );
  if (!isUpdatingExistingSlot && existingCredentials.length >= MAX_CREDENTIALS_PER_USER) {
    return NextResponse.json(
      {
        error: `Maximum of ${MAX_CREDENTIALS_PER_USER} stored provider credentials per account reached. Remove an unused key slot before adding another.`,
      },
      { status: 400 },
    );
  }

  const saved = await upsertEncryptedCredential({
    actor,
    provider,
    keyLabel,
    credentialType,
    secret: secretToStore,
    complianceGate,
    expiresAt,
  });

  if (!saved.ok) {
    return NextResponse.json({ error: saved.error }, { status: saved.status });
  }

  // Fire-and-forget clear any stale Gateway Durable Object 402/429 cooldown for this slot
  if (!actor.isDemo) {
    try {
      const [gateway, verifierSecret, internalSecret] = await Promise.all([
        getGatewayServiceBinding(),
        readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
        readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
      ]);
      const secret = verifierSecret || internalSecret;
      if (gateway && secret) {
        const clearPromise = gateway
          .fetch('https://wireseal-gateway.internal/v1/account/cooldowns/clear', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Wireseal-Internal-Secret': secret,
            },
            body: JSON.stringify({ userId: actor.userId, provider, keyLabel }),
            signal: AbortSignal.timeout(2_500),
          })
          .catch(() => undefined);
        const cfCtx = await getCloudflareExecutionContext();
        if (cfCtx) {
          cfCtx.waitUntil(clearPromise);
        } else {
          void clearPromise;
        }
      }
    } catch {
      // Non-fatal fire-and-forget cooldown clear
    }
  }

  return NextResponse.json(
    {
      saved: true,
      credential: saved.credential,
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function DELETE(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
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
    return NextResponse.json({ error: 'Valid provider ID is required.' }, { status: 400 });
  }

  await deleteUserCredential(actor, parsed.data.provider, parsed.data.keyLabel);
  return NextResponse.json(
    {
      removed: true,
      provider: parsed.data.provider,
      ...(parsed.data.keyLabel ? { keyLabel: normalizeKeyLabel(parsed.data.keyLabel) } : {}),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
