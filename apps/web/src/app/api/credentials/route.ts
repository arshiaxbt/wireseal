// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { credentialQuotaSource } from '@wireseal/shared';
import {
  parseCloudflareByokCredential,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ComplianceGate,
} from '@wireseal/shared/models';
import {
  clearGatewayCredentialCooldown,
  deleteUserCredential,
  discoverCloudflareAccountId,
  listUserCredentials,
  normalizeKeyLabel,
  readRuntimeEnvVar,
  resolveCredentialActor,
  upsertEncryptedCredential,
  type StoredCredentialSummary,
} from '@/lib/credentials-store';
import {
  emailVerificationRequiredResponse,
  requiresEmailVerification,
} from '@/lib/email-verification-guard';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { RETIRED_PROVIDER_IDS } from '@/lib/utils';

export type { StoredCredentialSummary };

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

export interface OAuthAvailability {
  readonly openrouter: boolean;
  readonly bazaarlink: boolean;
  readonly orcarouter: boolean;
  readonly kilo: boolean;
  readonly cloudflare: boolean;
  readonly kado: boolean;
}

const INPUT_CREDENTIAL_TYPES = [
  'oauth-openrouter',
  'oauth-bazaarlink',
  'oauth-orcarouter',
  'oauth-kilo',
  'oauth-cloudflare',
  'oauth-kado',
  'zero-signup-cloud',
  'byok',
] as const;

// Support case and spaces, but never silently discard characters from a slot
// name. Reject unknown fields so a misspelled keyLabel cannot target all slots.
const SlotLabel = z.string().trim().min(1).max(32).refine(
  (label) => normalizeKeyLabel(label) === label.toLowerCase().replace(/\s+/g, '-'),
  { message: 'Use A–Z, 0–9, underscores, spaces or internal hyphens for the key label.' },
);

const SaveCredentialSchema = z
  .strictObject({
    provider: z.enum(UPSTREAM_PROVIDER_IDS),
    keyLabel: SlotLabel.optional().default('primary'),
    credentialType: z.enum(INPUT_CREDENTIAL_TYPES).optional(),
    createOnly: z.boolean().optional(),
    apiKey: z.string().trim().min(4).max(2048).optional(),
    secret: z.string().trim().min(4).max(2048).optional(),
    complianceAttested: z.boolean().optional(),
    complianceAccepted: z.boolean().optional(),
    expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .refine((v) => Boolean(v.apiKey || v.secret), {
    message: 'API key or secret is required.',
    path: ['apiKey'],
  });

const DELETABLE_PROVIDER_IDS = [...UPSTREAM_PROVIDER_IDS, ...RETIRED_PROVIDER_IDS] as const;

const DeleteCredentialSchema = z.strictObject({
  provider: z.enum(DELETABLE_PROVIDER_IDS),
  keyLabel: SlotLabel.optional(),
});

const COMPLIANCE_GATE_ERRORS: Readonly<Record<ComplianceGate, string>> = {
  'google-geo':
    'Google AI Studio BYOK requires acknowledging regional eligibility and Google free-tier training terms.',
  'nim-non-commercial':
    'NVIDIA NIM BYOK requires attesting to non-commercial development & prototyping use only.',
  'cohere-non-commercial':
    'Cohere Trial BYOK requires attesting to non-commercial evaluation & prototyping use only.',
  'harvard-research-logging':
    'Harvard FreeInference (SEAS MadSys Lab) requires acknowledging academic research prompt logging terms.',
  'amd-rocm-optin':
    'AMD Token Factory (ROCm) is an opt-in regional/SSO personal single-user BYOK provider (2-day rolling retention, no training, excluded from :zdr) requiring AMD ROCm developer terms attestation.',
  'modelscope-cn-kyc':
    'ModelScope Inference is an opt-in regional CN provider requiring ModelScope/Alibaba account KYC attestation.',
  'z-ai-regional-non-zdr':
    'Z AI BYOK requires confirming regional eligibility and accepting non-ZDR processing.',
  'elevenlabs-non-commercial':
    'ElevenLabs Free tier (10K credits/mo) requires attesting to non-commercial prototyping use.',
  'cartesia-non-commercial':
    'Cartesia Sonic Free tier (20K credits/mo) requires attesting to non-commercial development use.',
  'data-sale-optin':
    'CoArena Free requires acknowledging explicit dataset-licensing and prompt training opt-in terms (blocked when :zdr is active).',
  'ad-funded-non-zdr':
    'Kado Ad-Funded free tier (1,000 RPD) requires acknowledging ad-funded non-ZDR prompt logging terms (blocked when :zdr is active).',
  'volunteer-gpu-non-zdr':
    'AI Horde remote volunteer cloud GPUs require acknowledging non-ZDR volunteer worker processing (do not submit confidential or PII prompts; blocked when :zdr is active).',
  'decentralized-miner-non-zdr':
    'Decentralized miner/community GPU pools require acknowledging non-ZDR third-party node processing (blocked when :zdr is active).',
  'prompt-archive-non-zdr':
    'TokenHarbor Free tier requires acknowledging prompt archiving and training terms on :free routes (blocked when :zdr is active).',
  'free-tier-non-zdr':
    'Zro (MoonMath) free tier requires acknowledging non-ZDR free-tier prompt training terms (blocked when :zdr is active).',
  'upstream-free-non-zdr':
    'This free upstream pool requires acknowledging non-ZDR free-tier logging/training terms (blocked when :zdr is active).',
  'research-data-non-zdr':
    'OpenTyphoon (SCB 10X Research Lab) requires acknowledging research data logging and training terms (blocked when :zdr is active).',
  'fish-non-commercial':
    'Fish Audio S3 Pro Free requires attesting to non-commercial use and acknowledging non-ZDR logging terms.',
};

async function getOAuthAvailability(): Promise<OAuthAvailability> {
  const [cfClientId, kadoClientId] = await Promise.all([
    readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_ID'),
    readRuntimeEnvVar('KADO_OAUTH_CLIENT_ID'),
  ]);
  return {
    openrouter: true,
    bazaarlink: true,
    orcarouter: true,
    kilo: true,
    cloudflare: Boolean(cfClientId),
    kado: Boolean(kadoClientId),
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
      NextResponse.json({ error: 'Unable to load credentials.' }, { status: 500 }),
    );
  }
}

async function handleGet(request: Request) {
  const requestUrl = new URL(request.url);
  const optional = requestUrl.searchParams.get('optional') === '1';
  const reqHeaders = await headers();

  // Fast-path anonymous /models check: avoid waking Neon Postgres or logging a 401 in browser DevTools
  if (optional) {
    const cookieHeader = reqHeaders.get('cookie') ?? '';
    const hasAuthCookie =
      cookieHeader.includes('session_token') ||
      cookieHeader.includes('better-auth') ||
      cookieHeader.includes('wireseal');
    if (!hasAuthCookie) {
      return NextResponse.json(
        { authenticated: false, credentials: [] },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
  }

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    if (optional) {
      return NextResponse.json(
        { authenticated: false, credentials: [] },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const [credentials, oauthAvailability] = await Promise.all([
    listUserCredentials(actor),
    getOAuthAvailability(),
  ]);

  return NextResponse.json(
    { authenticated: true, credentials, oauthAvailability },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to save credential.' }, { status: 500 }),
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
  if (requiresEmailVerification(actor)) {
    return emailVerificationRequiredResponse();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = SaveCredentialSchema.safeParse(body);
  if (!parsed.success) {
    const { fieldErrors } = parsed.error.flatten();
    return NextResponse.json(
      { error: fieldErrors.keyLabel?.[0] ?? 'Invalid credential payload.', details: { fieldErrors } },
      { status: 400 },
    );
  }

  const { provider } = parsed.data;
  const keyLabel = normalizeKeyLabel(parsed.data.keyLabel);
  const rawSecret = (parsed.data.apiKey ?? parsed.data.secret ?? '').trim();
  const complianceAccepted = Boolean(parsed.data.complianceAttested || parsed.data.complianceAccepted);
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;

  if (
    (provider === 'llm-kiwi' || provider === 'z-ai') &&
    parsed.data.credentialType &&
    parsed.data.credentialType !== 'byok'
  ) {
    return NextResponse.json({ error: 'This provider requires a BYOK credential.' }, { status: 400 });
  }

  const declared = parsed.data.credentialType;
  const effectiveCredentialType = credentialQuotaSource(provider, rawSecret, declared);
  if (declared && declared !== 'byok' && declared !== effectiveCredentialType) {
    return NextResponse.json({ error: 'Credential type does not match the provider or key.' }, { status: 400 });
  }
  let secretToStore = effectiveCredentialType === 'zero-signup-cloud'
    ? PROVIDER_METADATA[provider].zeroSignupDefaultSecret!
    : rawSecret;

  // Cloudflare Workers AI: auto-discover single 32-hex accountId if user pasted a bare API token without `:`.
  // Multi-account tokens fail closed (HTTP 409) so Paid accounts are never silently selected.
  if (provider === 'cloudflare-workers-ai') {
    if (!secretToStore.includes(':')) {
      const discovered = await discoverCloudflareAccountId(secretToStore);
      if (!discovered.ok) {
        return NextResponse.json(
          { error: discovered.error, ...(discovered.code ? { code: discovered.code } : {}) },
          { status: discovered.status === 409 ? 409 : 400 },
        );
      }
      secretToStore = `${discovered.accountId}:${secretToStore}`;
    }
    if (!parseCloudflareByokCredential(secretToStore)) {
      return NextResponse.json(
        {
          error:
            'Cloudflare Workers AI requires a valid API Token (auto-discovers Account ID) or "<accountId>:<apiToken>" where accountId is a 32-character lowercase hex string.',
        },
        { status: 400 },
      );
    }
  }

  // Enforce mandatory legal/compliance attestations across all Wireseal providers
  const providerMeta = PROVIDER_METADATA[provider];
  const complianceGate: ComplianceGate | null = providerMeta.complianceGate ?? null;
  if (complianceGate && !complianceAccepted) {
    return NextResponse.json(
      {
        error:
          COMPLIANCE_GATE_ERRORS[complianceGate] ??
          `${providerMeta.name} requires explicit compliance attestation before saving.`,
      },
      { status: 400 },
    );
  }

  const saved = await upsertEncryptedCredential({
    actor,
    provider,
    keyLabel,
    credentialType: effectiveCredentialType,
    createOnly: parsed.data.createOnly,
    secret: secretToStore,
    complianceGate,
    expiresAt,
  });

  if (!saved.ok) {
    return NextResponse.json({ error: saved.error }, { status: saved.status });
  }

  // Fire-and-forget clear any stale Gateway Durable Object 402/429 cooldown for this slot
  if (!actor.isDemo) {
    await clearGatewayCredentialCooldown(actor.userId, provider, keyLabel);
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
  try {
    return withPrivateCacheHeaders(await handleDelete(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to remove credential.' }, { status: 500 }),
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
  if (requiresEmailVerification(actor)) {
    return emailVerificationRequiredResponse();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = DeleteCredentialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Provide a valid provider and, for one slot, its keyLabel.' }, { status: 400 });
  }

  const result = await deleteUserCredential(actor, parsed.data.provider, parsed.data.keyLabel);
  if (result === 'unavailable') {
    return NextResponse.json({ error: 'Credential storage unavailable.' }, { status: 503 });
  }
  return NextResponse.json(
    {
      removed: result === 'removed',
      provider: parsed.data.provider,
      ...(parsed.data.keyLabel ? { keyLabel: normalizeKeyLabel(parsed.data.keyLabel) } : {}),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
