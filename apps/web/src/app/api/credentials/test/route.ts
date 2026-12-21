import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { UPSTREAM_PROVIDER_IDS, type UpstreamProviderId } from '@wireseal/shared';
import { resolveCredentialActor } from '@/lib/credentials-store';

const TestCredentialSchema = z.object({
  provider: z.enum(UPSTREAM_PROVIDER_IDS),
  apiKey: z.string().trim().min(4).max(512),
});

interface TestKeyResult {
  readonly valid: boolean;
  readonly warning?: 'rate_limited';
  readonly detail?: string;
  readonly error?: string;
}

const VALIDATION_TIMEOUT_MS = 8_000;

/**
 * Auth-enforcing live key validation implementing Section 2.2 of the Wireseal V2.5 spec:
 * - Zero fake 200s on unauthenticated public `/models` endpoints.
 * - `HTTP 429` on `max_tokens: 1` probes is treated as `{ valid: true, warning: 'rate_limited' }`.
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
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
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
      const res = await fetch('https://ai-gateway.kilo.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'upstage/solar-mini-4-5-free',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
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
      return { valid: false, error: `Kilo Gateway check failed (HTTP ${res.status}).` };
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
        return { valid: true, detail: 'Cohere Trial key verified (0 monthly Chat calls used).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Cohere key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Cohere Trial API key (HTTP 401).' };
      }
      return { valid: false, error: `Cohere check failed (HTTP ${res.status}).` };
    }

    case 'z-ai': {
      const res = await fetch('https://api.z.ai/api/paas/v4/models', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Z.ai Free API key verified (0 tokens used).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Z.ai key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Z.ai API key (HTTP 401).' };
      }
      return { valid: false, error: `Z.ai check failed (HTTP ${res.status}).` };
    }

    case 'sambanova': {
      const res = await fetch('https://api.sambanova.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-oss-120b',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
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
  }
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

  const parsed = TestCredentialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, error: 'Provider and API key are required.' },
      { status: 400 },
    );
  }

  const { provider, apiKey } = parsed.data;

  try {
    const result = await probeProviderCredential(provider, apiKey);
    return NextResponse.json(result, {
      status: result.valid ? 200 : provider === 'pollinations-byop' && apiKey.startsWith('pk_') ? 400 : 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const timedOut =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return NextResponse.json(
      {
        valid: false,
        error: timedOut
          ? 'Upstream verification timed out after 8s. Try again.'
          : 'Unable to reach upstream verification endpoint.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
