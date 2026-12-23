// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  decryptSecret,
  parseCloudflareByokCredential,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import {
  getVaultMasterKey,
  normalizeKeyLabel,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';

const TestCredentialSchema = z
  .object({
    provider: z.enum(UPSTREAM_PROVIDER_IDS),
    apiKey: z.string().trim().min(4).max(512).optional(),
    keyLabel: z.string().trim().min(1).max(32).optional(),
  })
  .refine((v) => Boolean(v.apiKey || v.keyLabel), {
    message: 'Provider and either apiKey or keyLabel are required.',
  });

interface TestKeyResult {
  readonly valid: boolean;
  readonly warning?: 'rate_limited';
  readonly detail?: string;
  readonly error?: string;
  readonly latencyMs?: number;
}

const VALIDATION_TIMEOUT_MS = 5_000;
const TEST_RATE_LIMIT_MAX = 15;
const TEST_RATE_LIMIT_WINDOW_MS = 60_000;

declare global {
  var __wiresealCredTestRateLimit: Map<string, number[]> | undefined;
}

function checkCredentialTestRateLimit(userId: string): {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
} {
  if (!globalThis.__wiresealCredTestRateLimit) {
    globalThis.__wiresealCredTestRateLimit = new Map();
  }
  const store = globalThis.__wiresealCredTestRateLimit;
  const now = Date.now();
  const cutoff = now - TEST_RATE_LIMIT_WINDOW_MS;

  // Periodic light pruning to prevent unbounded growth in long-lived isolates
  if (store.size > 500) {
    for (const [key, timestamps] of store.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) store.delete(key);
      else store.set(key, fresh);
    }
  }

  const recent = (store.get(userId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= TEST_RATE_LIMIT_MAX) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + TEST_RATE_LIMIT_WINDOW_MS - now) / 1000));
    store.set(userId, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  store.set(userId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Auth-enforcing live key validation implementing Section 2.2 of the Wireseal V2.5 spec:
 * - Zero fake 200s on unauthenticated public `/models` endpoints.
 * - `HTTP 429` on `max_tokens: 16` probes is treated as `{ valid: true, warning: 'rate_limited' }`.
 * - Google AI Studio strictly uses `x-goog-api-key` header (NEVER `?key=` in URL).
 * - Pollinations BYOP rejects `pk_...` publishable keys and uses `Authorization: Bearer <sk_...>`.
 */
async function probeProviderCredential(
  provider: UpstreamProviderId,
  apiKey: string,
): Promise<TestKeyResult> {
  const signal = AbortSignal.timeout(VALIDATION_TIMEOUT_MS);

  switch (provider) {
    case 'openrouter': {
      const res = await fetch('https://openrouter.ai/api/v1/key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://wireseal.dev',
          'X-Title': 'Wireseal Gateway',
        },
        signal,
      });
      if (res.status === 200) {
        try {
          const json = (await res.json()) as {
            data?: { is_free_tier?: boolean; limit_remaining?: number | null };
          };
          const tier = json.data?.is_free_tier ? 'Free tier (50 RPD)' : 'Verified key';
          return { valid: true, detail: `OpenRouter authenticated · ${tier}` };
        } catch {
          return { valid: true, detail: 'OpenRouter API key authenticated.' };
        }
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Key authenticated (OpenRouter rate limit active — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid OpenRouter API key (HTTP 401).' };
      }
      return { valid: false, error: `OpenRouter check failed (HTTP ${res.status}).` };
    }

    case 'pollinations-byop': {
      if (apiKey.startsWith('pk_') || !apiKey.startsWith('sk_')) {
        return {
          valid: false,
          error:
            'Pollinations BYOP requires a secret sk_... key (publishable pk_... keys are rejected).',
        };
      }
      const res = await fetch('https://gen.pollinations.ai/account/key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal,
      });
      if (res.status === 200) {
        let balanceSuffix = '';
        try {
          const balRes = await fetch('https://gen.pollinations.ai/account/balance', {
            method: 'GET',
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(3_000),
          });
          if (balRes.ok) {
            const bal = (await balRes.json()) as { balance?: number };
            if (typeof bal.balance === 'number') {
              balanceSuffix = ` · Balance ${bal.balance.toFixed(2)} Pollen`;
            }
          }
        } catch {
          // Optional balance lookup
        }
        return { valid: true, detail: `Pollinations BYOP key authenticated${balanceSuffix}.` };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Pollinations key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid or expired Pollinations sk_... key.' };
      }
      return { valid: false, error: `Pollinations check failed (HTTP ${res.status}).` };
    }

    case 'nvidia-nim': {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'qwen/qwen4-35b-a3b',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'NVIDIA NIM key authenticated live.' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Key authenticated (NVIDIA NIM free eval pool busy — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid NVIDIA NIM API key (HTTP 401/403).' };
      }
      return { valid: false, error: `NVIDIA NIM check failed (HTTP ${res.status}).` };
    }

    case 'google-ai-studio': {
      // Strictly header-only x-goog-api-key (NEVER ?key= in URL!)
      const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey,
        },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Google AI Studio key verified (header-only x-goog-api-key).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Google AI Studio key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Google AI Studio API key.' };
      }
      return { valid: false, error: `Google AI Studio check failed (HTTP ${res.status}).` };
    }

    case 'groq': {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Groq Free API key verified (0 tokens used).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Groq key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Groq API key (HTTP 401).' };
      }
      return { valid: false, error: `Groq check failed (HTTP ${res.status}).` };
    }

    case 'kilo-gateway': {
      const candidateModels = [
        'prime-intellect/intellect-4:free',
        'nvidia/nemotron-3.5-super-vl:free',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
      ] as const;
      let lastFailureStatus: number | null = null;

      for (const candidateModel of candidateModels) {
        const res = await fetch('https://ai-gateway.kilo.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: candidateModel,
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 16,
          }),
          signal,
        });
        if (res.status === 200) {
          return { valid: true, detail: 'Kilo Gateway token verified ($0.00 free tier).' };
        }
        if (res.status === 429) {
          return {
            valid: true,
            warning: 'rate_limited',
            detail: 'Kilo Gateway token authenticated (free-tier quota busy — HTTP 429).',
          };
        }
        if (res.status === 401 || res.status === 403) {
          return { valid: false, error: 'Invalid Kilo Gateway token (INVALID_TOKEN).' };
        }
        lastFailureStatus = res.status;
        if (res.status === 404 || res.status === 503 || res.status === 400) {
          continue;
        }
        return { valid: false, error: `Kilo Gateway check failed (HTTP ${res.status}).` };
      }

      return {
        valid: false,
        error: `Kilo Gateway check failed (HTTP ${lastFailureStatus ?? 503}).`,
      };
    }

    case 'sambanova': {
      const res = await fetch('https://api.sambanova.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'GLM-5.3',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'SambaNova Cloud key authenticated live.' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'SambaNova key authenticated (free pool busy — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid SambaNova API key (HTTP 401).' };
      }
      return { valid: false, error: `SambaNova check failed (HTTP ${res.status}).` };
    }

    case 'cloudflare-workers-ai': {
      const parsedCf = parseCloudflareByokCredential(apiKey);
      if (!parsedCf) {
        return {
          valid: false,
          error:
            'Cloudflare Workers AI requires "<accountId>:<apiToken>" where accountId is a 32-char lowercase hex string.',
        };
      }
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${parsedCf.accountId}/ai/models/search?per_page=1`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${parsedCf.apiToken}`,
          },
          signal,
        },
      );
      if (res.status === 200) {
        return {
          valid: true,
          detail: 'Cloudflare Workers AI BYOK token verified (10,000 Neurons/day ZDR).',
        };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Cloudflare Workers AI token authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          valid: false,
          error: 'Invalid Cloudflare accountId or Workers AI API token (HTTP 401/403).',
        };
      }
      return {
        valid: false,
        error: `Cloudflare Workers AI check failed (HTTP ${res.status}).`,
      };
    }

    case 'requesty': {
      const res = await fetch('https://router.requesty.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3-ultra-550b-a55b',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Requesty API key authenticated live (200 RPD free tier).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Requesty API key authenticated (free tier rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Requesty API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Requesty check failed (HTTP ${res.status}).` };
    }

    case 'z-ai': {
      const res = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'glm-4.7-flash',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Z.ai International key authenticated live ($0 GLM Flash).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Z.ai key authenticated (concurrency limit active — HTTP 429).',
        };
      }
      let zaiCode: string | null = null;
      try {
        const errJson = (await res.json()) as {
          error?: { code?: string | number };
          code?: string | number;
        };
        const rawCode = errJson.error?.code ?? errJson.code;
        if (rawCode !== undefined && rawCode !== null) {
          zaiCode = String(rawCode);
        }
      } catch {
        // Ignore non-JSON error body
      }
      if (zaiCode === '1302' || zaiCode === '1305') {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: `Z.ai key authenticated (concurrency rate-limited — code ${zaiCode}).`,
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Z.ai API key (HTTP 401/403).' };
      }
      return {
        valid: false,
        error: `Z.ai check failed (HTTP ${res.status}${zaiCode ? ` · code ${zaiCode}` : ''}).`,
      };
    }

    case 'cohere': {
      const res = await fetch('https://api.cohere.com/v1/models?page_size=1', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Cohere Trial API key verified (0 tokens used).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Cohere Trial key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Cohere API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Cohere check failed (HTTP ${res.status}).` };
    }

    case 'modelscope': {
      const res = await fetch('https://api-inference.modelscope.cn/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'ModelScope token authenticated live (2,000 req/d).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'ModelScope token authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid ModelScope access token (HTTP 401/403).' };
      }
      return { valid: false, error: `ModelScope check failed (HTTP ${res.status}).` };
    }

    case 'elevenlabs': {
      const res = await fetch('https://api.elevenlabs.io/v1/user', {
        method: 'GET',
        headers: { 'xi-api-key': apiKey },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'ElevenLabs API key authenticated live (10K credits/mo free tier).' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'ElevenLabs key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid ElevenLabs API key (HTTP 401/403).' };
      }
      return { valid: false, error: `ElevenLabs check failed (HTTP ${res.status}).` };
    }

    case 'cartesia': {
      const res = await fetch('https://api.cartesia.ai/voices?limit=1', {
        method: 'GET',
        headers: {
          Authorization: apiKey,
          'Cartesia-Version': '2026-08-14',
        },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Cartesia Sonic 3.6 key authenticated live (20K credits/mo free tier).' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'Cartesia key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Cartesia API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Cartesia check failed (HTTP ${res.status}).` };
    }

    case 'inworld': {
      const res = await fetch('https://api.inworld.ai/tts/v1/voices', {
        method: 'GET',
        headers: { Authorization: `Basic ${apiKey}` },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Inworld TTS-2 Basic API key authenticated live.' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'Inworld key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Inworld Basic API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Inworld check failed (HTTP ${res.status}).` };
    }

    case 'assemblyai': {
      const res = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
        method: 'GET',
        headers: { Authorization: apiKey },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'AssemblyAI Universal-3 Pro key authenticated live ($50 free credit).' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'AssemblyAI key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid AssemblyAI API key (HTTP 401/403).' };
      }
      return { valid: false, error: `AssemblyAI check failed (HTTP ${res.status}).` };
    }

    case 'jina': {
      const res = await fetch('https://api.jina.ai/v1/embeddings', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'jina-embeddings-v5-text-small',
          input: ['ok'],
        }),
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Jina AI API key authenticated live (10M free tokens ZDR).' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'Jina AI key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Jina AI API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Jina AI check failed (HTTP ${res.status}).` };
    }

    case 'tripo3d': {
      const res = await fetch('https://openapi.tripo3d.ai/v3/user/balance', {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Tripo3D v3 API key authenticated live (200 credits/mo free tier).' };
      }
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'Tripo3D key authenticated (rate limited — HTTP 429).' };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Tripo3D API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Tripo3D check failed (HTTP ${res.status}).` };
    }
  }
}

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const rateLimit = checkCredentialTestRateLimit(actor.userId);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        valid: false,
        error: `Rate limit reached (${TEST_RATE_LIMIT_MAX} credential checks per minute). Retry in ${rateLimit.retryAfterSeconds}s.`,
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(rateLimit.retryAfterSeconds),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = TestCredentialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, error: 'Provider and either apiKey or stored keyLabel are required.' },
      { status: 400 },
    );
  }

  const { provider } = parsed.data;
  let apiKey = parsed.data.apiKey?.trim() ?? '';

  // Support testing a saved encrypted vault credential strictly in server RAM (never returned to client)
  if (!apiKey && parsed.data.keyLabel) {
    const label = normalizeKeyLabel(parsed.data.keyLabel);
    if (actor.isDemo) {
      return NextResponse.json(
        {
          valid: true,
          latencyMs: 12,
          detail: `Local preview slot "${label}" active (sign in with Neon vault for live upstream probe).`,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const [databaseUrl, masterKey] = await Promise.all([
      readRuntimeEnvVar('DATABASE_URL'),
      getVaultMasterKey(false),
    ]);
    if (!databaseUrl || !masterKey) {
      return NextResponse.json(
        { valid: false, error: 'Encrypted vault unavailable on server.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const db = createNeonHttpDb(databaseUrl);
    const rows = await db
      .select()
      .from(userProviderCredentials)
      .where(
        and(
          eq(userProviderCredentials.userId, actor.userId),
          eq(userProviderCredentials.provider, provider),
          eq(userProviderCredentials.keyLabel, label),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      return NextResponse.json(
        { valid: false, error: `Stored credential "${provider}:${label}" not found.` },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        { valid: false, latencyMs: 1, error: 'Stored credential has expired. Reconnect to renew.' },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const envelope = {
      algorithm: 'AES-256-GCM' as const,
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
    };

    try {
      apiKey = await decryptSecret(
        envelope,
        masterKey,
        label === 'primary' ? `${actor.userId}:${provider}` : `${actor.userId}:${provider}:${label}`,
      );
    } catch {
      try {
        apiKey = await decryptSecret(envelope, masterKey, `${actor.userId}:${provider}`);
      } catch {
        return NextResponse.json(
          { valid: false, error: 'Failed to decrypt stored credential.' },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }
  }

  const startedAt = Date.now();
  try {
    const result = await probeProviderCredential(provider, apiKey);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return NextResponse.json(
      { ...result, latencyMs },
      {
        status:
          result.valid
            ? 200
            : (provider === 'pollinations-byop' && apiKey.startsWith('pk_')) ||
                (provider === 'cloudflare-workers-ai' && !parseCloudflareByokCredential(apiKey))
              ? 400
              : 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const timedOut =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return NextResponse.json(
      {
        valid: false,
        latencyMs,
        error: timedOut
          ? 'Upstream verification timed out after 5s. Try again.'
          : 'Unable to reach upstream verification endpoint.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
