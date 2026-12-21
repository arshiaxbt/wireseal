import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { UPSTREAM_PROVIDER_IDS, type ComplianceGate } from '@wireseal/shared';
import {
  deleteUserCredential,
  listUserCredentials,
  resolveCredentialActor,
  upsertEncryptedCredential,
  type StoredCredentialSummary,
} from '@/lib/credentials-store';

export type { StoredCredentialSummary };

const SaveCredentialSchema = z.object({
  provider: z.enum(UPSTREAM_PROVIDER_IDS),
  credentialType: z.enum(['oauth-openrouter', 'oauth-pollinations', 'byok']).default('byok'),
  apiKey: z.string().trim().min(6).max(512),
  complianceAttested: z.boolean().default(false),
});

const DeleteCredentialSchema = z.object({
  provider: z.enum(UPSTREAM_PROVIDER_IDS),
});

export async function GET() {
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const credentials = await listUserCredentials(actor);
  return NextResponse.json({ credentials });
}

export async function POST(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders);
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
  const secretToStore = parsed.data.apiKey.trim();

  // Strictly reject publishable pk_... keys on pollinations-byop
  if (provider === 'pollinations-byop') {
    if (secretToStore.startsWith('pk_') || !secretToStore.startsWith('sk_')) {
      return NextResponse.json(
        {
          error:
            'Pollinations BYOP requires a secret sk_... key (publishable pk_... keys are rejected). Use 1-Click Pollinations OAuth or paste an sk_... key.',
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
            'Cohere Trial BYOK requires attesting to non-commercial evaluation use under Cohere Trial terms.',
        },
        { status: 400 },
      );
    }
  } else if (provider === 'pollinations-byop') {
    complianceGate = 'pollinations-quest-balance';
  }

  const saved = await upsertEncryptedCredential({
    actor,
    provider,
    credentialType,
    secret: secretToStore,
    complianceGate,
  });

  if (!saved.ok) {
    return NextResponse.json({ error: saved.error }, { status: saved.status });
  }

  return NextResponse.json({
    saved: true,
    credential: saved.credential,
  });
}

export async function DELETE(request: Request) {
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders);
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

  await deleteUserCredential(actor, parsed.data.provider);
  return NextResponse.json({ removed: true, provider: parsed.data.provider });
}
