// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { isRetiredCredential } from '@/lib/utils';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  decryptSecret,
  fetchBoundedText,
  parseCloudflareByokCredential,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import {
  discoverCloudflareAccountId,
  extractUsableSecretFromDecrypted,
  getVaultMasterKey,
  normalizeKeyLabel,
  parseStoredOAuthEnvelope,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';

const TestCredentialSchema = z
  .object({
    provider: z.enum(UPSTREAM_PROVIDER_IDS),
    apiKey: z.string().trim().min(4).max(2048).optional(),
    secret: z.string().trim().min(4).max(2048).optional(),
    keyLabel: z.string().trim().min(1).max(32).optional(),
  })
  .refine((v) => Boolean(v.apiKey || v.secret || v.keyLabel), {
    message: 'Provider and either apiKey, secret, or keyLabel are required.',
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
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + TEST_RATE_LIMIT_WINDOW_MS - now) / 1000),
    );
    store.set(userId, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  store.set(userId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

async function fetchNoRedirect(input: string, init: RequestInit, maxBytes = 0) {
  // Almost all probes need only the status, even on a successful generation.
  const { response, rawResponseBody } = await fetchBoundedText(fetch, input, init, {
    maxBytes, timeoutMs: VALIDATION_TIMEOUT_MS,
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error('Upstream redirect blocked for credential safety.');
  }
  return { status: response.status, rawResponseBody };
}

async function probeBearerModelsEndpoint(input: {
  readonly url: string;
  readonly apiKey: string;
  readonly providerLabel: string;
  readonly successDetail: string;
  readonly signal: AbortSignal;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  readonly omitAuth?: boolean;
}): Promise<TestKeyResult> {
  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...input.extraHeaders,
  };
  if (!input.omitAuth && input.apiKey) {
    reqHeaders.Authorization = `Bearer ${input.apiKey}`;
  }

  const res = await fetchNoRedirect(input.url, {
    method: 'GET',
    headers: reqHeaders,
    signal: input.signal,
  });

  if (res.status === 200) {
    return { valid: true, detail: input.successDetail };
  }
  if (res.status === 429) {
    return {
      valid: true,
      warning: 'rate_limited',
      detail: `${input.providerLabel} authenticated (rate limited — HTTP 429).`,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      valid: false,
      error: `Invalid ${input.providerLabel} API key (HTTP ${res.status}).`,
    };
  }
  return {
    valid: false,
    error: `${input.providerLabel} check failed (HTTP ${res.status}).`,
  };
}

/**
 * Auth-enforcing live key validation across all Wireseal zero-card recurring providers:
 * - `HTTP 429` on probes is treated as `{ valid: true, warning: 'rate_limited' }`.
 * - Google AI Studio strictly uses `x-goog-api-key` header (NEVER `?key=` in URL).
 * - Cloudflare Workers AI auto-discovers `accountId` when a bare API token (no `:`) is tested.
 * - AI Horde sends `Client-Agent` header; BlockRun omits `Authorization` when `'keyless'`.
 */
async function probeProviderCredential(
  provider: UpstreamProviderId,
  apiKey: string,
  signal: AbortSignal,
): Promise<TestKeyResult> {

  switch (provider) {
    case 'openrouter': {
      const res = await fetchNoRedirect('https://openrouter.ai/api/v1/key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://wireseal.dev',
          'X-Title': 'Wireseal Gateway',
        },
        signal,
      }, 256 * 1024);
      if (res.status === 200) {
        try {
          const json = JSON.parse(res.rawResponseBody) as {
            data?: { is_free_tier?: boolean; limit_remaining?: number | null };
          };
          const tier = json.data?.is_free_tier ? 'Free tier' : 'Verified key';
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

    case 'nvidia-nim': {
      const res = await fetchNoRedirect('https://integrate.api.nvidia.com/v1/chat/completions', {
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
      const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
      const res = await fetchNoRedirect(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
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

    case 'groq':
      return probeBearerModelsEndpoint({
        url: 'https://api.groq.com/openai/v1/models',
        apiKey,
        providerLabel: 'Groq',
        successDetail: 'Groq Free API key verified (0 tokens used).',
        signal,
      });

    case 'kilo-gateway': {
      const candidateModels = [
        'prime-intellect/intellect-4:free',
        'nvidia/nemotron-3.5-super-vl:free',
        'nvidia/nemotron-3.5-lightning:free',
      ] as const;
      let lastFailureStatus: number | null = null;

      for (const candidateModel of candidateModels) {
        const res = await fetchNoRedirect('https://ai-gateway.kilo.ai/api/v1/chat/completions', {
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

    case 'cloudflare-workers-ai': {
      let effectiveAccountId: string;
      let effectiveToken: string;
      let autoDiscovered = false;

      if (!apiKey.includes(':')) {
        const discovered = await discoverCloudflareAccountId(apiKey, VALIDATION_TIMEOUT_MS, signal);
        if (!discovered.ok) {
          return { valid: false, error: discovered.error };
        }
        effectiveAccountId = discovered.accountId;
        effectiveToken = apiKey.trim();
        autoDiscovered = true;
      } else {
        const parsedCf = parseCloudflareByokCredential(apiKey);
        if (!parsedCf) {
          return {
            valid: false,
            error:
              'Cloudflare Workers AI requires a valid API Token or "<accountId>:<apiToken>" where accountId is a 32-char lowercase hex string.',
          };
        }
        effectiveAccountId = parsedCf.accountId;
        effectiveToken = parsedCf.apiToken;
      }

      const res = await fetchNoRedirect(
        `https://api.cloudflare.com/client/v4/accounts/${effectiveAccountId}/ai/models/search?per_page=1`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${effectiveToken}` },
          signal,
        },
      );
      if (res.status === 200) {
        return {
          valid: true,
          detail: autoDiscovered
            ? `Cloudflare Workers AI token verified (Account ID ${effectiveAccountId.slice(0, 8)}… auto-discovered · 10K Neurons/day ZDR).`
            : 'Cloudflare Workers AI BYOK token verified (10,000 Neurons/day ZDR).',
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
      const res = await fetchNoRedirect('https://router.requesty.ai/v1/chat/completions', {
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

    case 'cohere':
      return probeBearerModelsEndpoint({
        url: 'https://api.cohere.com/v1/models?page_size=1',
        apiKey,
        providerLabel: 'Cohere',
        successDetail: 'Cohere Trial API key verified (0 tokens used · Command A+ & North Code ready).',
        signal,
      });

    case 'vaaya':
      return probeBearerModelsEndpoint({
        url: 'https://vaaya.ai/api/llm/v1/models',
        apiKey,
        providerLabel: 'Vaaya AI',
        successDetail: 'Vaaya AI Free key verified (30 RPM · 200K TPD ZDR).',
        signal,
      });

    case 'clod':
      return probeBearerModelsEndpoint({
        url: 'https://api.clod.io/v1/models',
        apiKey,
        providerLabel: 'CLōD',
        successDetail: 'CLōD Free API key verified (50 RPD · 200K TPD ZDR).',
        signal,
      });

    case 'freeinference':
      return probeBearerModelsEndpoint({
        url: 'https://freeinference.org/v1/models',
        apiKey,
        providerLabel: 'Harvard FreeInference',
        successDetail: 'Harvard FreeInference key verified (1M-ctx flagship daily quota).',
        signal,
      });

    case 'orcarouter':
      return probeBearerModelsEndpoint({
        url: 'https://api.orcarouter.ai/v1/models',
        apiKey,
        providerLabel: 'OrcaRouter',
        successDetail: 'OrcaRouter Free key verified (10 RPM · 50 RPD).',
        signal,
      });

    case 'bazaarlink':
      return probeBearerModelsEndpoint({
        url: 'https://api.bazaarlink.ai/v1/models',
        apiKey,
        providerLabel: 'BazaarLink',
        successDetail: 'BazaarLink Free key verified (10 RPM · 60 units/day).',
        signal,
      });

    case 'nous-portal':
      return probeBearerModelsEndpoint({
        url: 'https://inference-api.nousresearch.com/v1/models',
        apiKey,
        providerLabel: 'Nous Research Portal',
        successDetail: 'Nous Research Portal key verified (~50 RPM · 500K TPM ZDR).',
        signal,
      });

    case 'amd-token-factory': {
      const res = await fetchNoRedirect('https://developer.amd.com.cn/radeon/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'Hy4-flash',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
        }),
        signal,
      });
      if (res.status === 200) {
        return {
          valid: true,
          detail:
            'AMD Token Factory (ROCm) key authenticated live (daily points; 2-day retention, no training, non-ZDR).',
        };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'AMD Token Factory key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid AMD Token Factory API key (HTTP 401/403).' };
      }
      return { valid: false, error: `AMD Token Factory check failed (HTTP ${res.status}).` };
    }

    case 'modelscope': {
      const res = await fetchNoRedirect('https://api-inference.modelscope.cn/v1/chat/completions', {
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

    case 'coarena':
      return probeBearerModelsEndpoint({
        url: 'https://coarena.ai/api/v1/models',
        apiKey,
        providerLabel: 'CoArena',
        successDetail: 'CoArena catalog reached.',
        signal,
      });

    case 'kado':
      return probeBearerModelsEndpoint({
        url: 'https://api.kado.so/v1/models',
        apiKey,
        providerLabel: 'Kado',
        successDetail: 'Kado Ad-Funded key verified (60 RPM · 1,000 RPD · 2M TPD).',
        signal,
      });

    case 'aihorde':
      return probeBearerModelsEndpoint({
        url: 'https://oai.aihorde.net/v1/models',
        apiKey,
        providerLabel: 'AI Horde',
        successDetail:
          apiKey === '0000000000'
            ? 'AI Horde remote volunteer GPU pool reachable (anonymous zero-signup key).'
            : 'AI Horde remote volunteer GPU key verified.',
        signal,
        extraHeaders: { 'Client-Agent': 'wireseal:1.0:https://wireseal.dev' },
      });

    case 'blockrun': {
      const isKeyless = apiKey.toLowerCase() === 'keyless';
      return probeBearerModelsEndpoint({
        url: 'https://blockrun.ai/api/v1/models',
        apiKey,
        providerLabel: 'BlockRun',
        successDetail: isKeyless
          ? 'BlockRun zero-signup remote cloud pool reachable (keyless · 10 RPM / 100 RPH).'
          : 'BlockRun API key verified.',
        signal,
        omitAuth: isKeyless,
      });
    }

    case 'munito':
      return probeBearerModelsEndpoint({
        url: 'https://api.munito.ai/inference/v1/models',
        apiKey,
        providerLabel: 'Munito EU ZDR',
        successDetail: 'Munito EU ZDR key verified (1M TPD DeepSeek V4.1 Flash).',
        signal,
      });

    case 'tokenrouter':
      return probeBearerModelsEndpoint({
        url: 'https://api.tokenrouter.com/v1/models',
        apiKey,
        providerLabel: 'TokenRouter',
        successDetail: 'TokenRouter (PaleBlueDot ZDR) API key verified.',
        signal,
      });

    case 'dl-new':
      return probeBearerModelsEndpoint({
        url: 'https://api.dl.new/v1/models',
        apiKey,
        providerLabel: 'DL.new',
        successDetail: 'DL.new Free API key verified (10M tokens/week).',
        signal,
      });

    case 'kitani':
      return probeBearerModelsEndpoint({
        url: 'https://api.kitani.ai/v1/models',
        apiKey,
        providerLabel: 'Kitani',
        successDetail: 'Kitani (Bittensor SN132) API key verified (20 RPM · 200 RPD).',
        signal,
      });

    case 'tokenharbor':
      return probeBearerModelsEndpoint({
        url: 'https://tokenharbor.ai/v1/models',
        apiKey,
        providerLabel: 'TokenHarbor',
        successDetail: 'TokenHarbor Free API key verified (60 RPM · 7-day rolling pool).',
        signal,
      });

    case 'zro':
      return probeBearerModelsEndpoint({
        url: 'https://zro.moonmath.ai/v1/models',
        apiKey,
        providerLabel: 'Zro (MoonMath)',
        successDetail: 'Zro (MoonMath) API key verified (256K-ctx bare-metal free tier).',
        signal,
      });

    case 'waterfall':
      return probeBearerModelsEndpoint({
        url: 'https://api.getwaterfall.org/v1/models',
        apiKey,
        providerLabel: 'Waterfall',
        successDetail: 'Waterfall catalog reached.',
        signal,
      });

    case 'llmtr':
      return probeBearerModelsEndpoint({
        url: 'https://llmtr.com/v1/models',
        apiKey,
        providerLabel: 'LLMTR',
        successDetail: 'LLMTR catalog reached.',
        signal,
      });

    case 'gonka':
      return probeBearerModelsEndpoint({
        url: 'https://proxy.gonkabroker.com/v1/models',
        apiKey,
        providerLabel: 'Gonka Broker',
        successDetail: 'Gonka Broker API key verified (1.2M chat tok/mo).',
        signal,
      });

    case 'runcrate':
      return probeBearerModelsEndpoint({
        url: 'https://api.runcrate.ai/v1/models',
        apiKey,
        providerLabel: 'Runcrate',
        successDetail: 'Runcrate Free API key verified (weekly recurring free workspace).',
        signal,
      });

    case 'routeway':
      return probeBearerModelsEndpoint({
        url: 'https://api.routeway.ai/v1/models',
        apiKey,
        providerLabel: 'Routeway',
        successDetail: 'Routeway Free API key verified (200 RPD across :free models).',
        signal,
      });

    case 'merkium':
      return probeBearerModelsEndpoint({
        url: 'https://chat.merkium.nl/api/v1/models',
        apiKey,
        providerLabel: 'Merkium EU Lab',
        successDetail: 'Merkium EU Lab key verified (30 RPM ZDR · Charon 1.2 & Neptune 1.1).',
        signal,
      });

    case 'opentyphoon':
      return probeBearerModelsEndpoint({
        url: 'https://api.opentyphoon.ai/v1/models',
        apiKey,
        providerLabel: 'OpenTyphoon',
        successDetail: 'OpenTyphoon (SCB 10X) API key verified (200 RPM · Typhoon v2.5 & OCR).',
        signal,
      });

    case 'plugsky':
      return probeBearerModelsEndpoint({
        url: 'https://api.plugsky.com/v1/models',
        apiKey,
        providerLabel: 'Plugsky',
        successDetail: 'Plugsky Free API key verified (30 RPM · permanent $0 plan).',
        signal,
      });

    case 'malibu':
      return probeBearerModelsEndpoint({
        url: 'https://api.malibu.tech/v1/models',
        apiKey,
        providerLabel: 'Malibu',
        successDetail: 'Malibu Community Pool API key verified (1M TPD).',
        signal,
      });

    case 'synap402':
      return probeBearerModelsEndpoint({
        url: 'https://synap402.com/v1/models',
        apiKey,
        providerLabel: 'Synap402',
        successDetail: 'Synap402 US ZDR API key verified (10 RPM ZDR).',
        signal,
      });

    case 'moondream':
      return probeBearerModelsEndpoint({
        url: 'https://api.moondream.ai/v1/models',
        apiKey,
        providerLabel: 'Moondream',
        successDetail: 'Moondream (M87 Labs) HIPAA ZDR API key verified ($5/mo recurring).',
        signal,
      });

    case 'elevenlabs': {
      const res = await fetchNoRedirect('https://api.elevenlabs.io/v1/user', {
        method: 'GET',
        headers: { 'xi-api-key': apiKey },
        signal,
      });
      if (res.status === 200) {
        return {
          valid: true,
          detail: 'ElevenLabs API key authenticated live (10K credits/mo free tier).',
        };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'ElevenLabs key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid ElevenLabs API key (HTTP 401/403).' };
      }
      return { valid: false, error: `ElevenLabs check failed (HTTP ${res.status}).` };
    }

    case 'cartesia': {
      const normalizedCartesiaKey = apiKey.replace(/^Bearer\s+/i, '').trim();
      const res = await fetchNoRedirect('https://api.cartesia.ai/voices?limit=1', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${normalizedCartesiaKey}`,
          'Cartesia-Version': '2026-08-14',
        },
        signal,
      });
      if (res.status === 200) {
        return {
          valid: true,
          detail: 'Cartesia Sonic 3.6 key authenticated live (20K credits/mo free tier).',
        };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Cartesia key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Cartesia API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Cartesia check failed (HTTP ${res.status}).` };
    }

    case 'inworld': {
      const res = await fetchNoRedirect('https://api.inworld.ai/tts/v1/voices', {
        method: 'GET',
        headers: { Authorization: `Basic ${apiKey}` },
        signal,
      });
      if (res.status === 200) {
        return { valid: true, detail: 'Inworld TTS-2 Basic API key authenticated live.' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Inworld key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Inworld Basic API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Inworld check failed (HTTP ${res.status}).` };
    }

    case 'fish-audio': {
      const walletRes = await fetchNoRedirect('https://api.fish.audio/wallet/self/api-credit', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal,
      });
      if (walletRes.status === 200) {
        return {
          valid: true,
          detail: 'Fish Audio API key authenticated. S3 Pro Free is subject to fair-use limits.',
        };
      }
      if (walletRes.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'Fish Audio key authenticated (rate limited — HTTP 429).',
        };
      }
      if (walletRes.status === 401 || walletRes.status === 403) {
        return { valid: false, error: 'Invalid Fish Audio API key (HTTP 401/403).' };
      }
      if (walletRes.status === 404 || walletRes.status === 405) {
        const ttsRes = await fetchNoRedirect('https://api.fish.audio/v1/tts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            model: 's3-pro-free',
          },
          body: JSON.stringify({ text: 'ok', format: 'mp3' }),
          signal,
        });
        if (ttsRes.status === 200) {
          return {
            valid: true,
            detail: 'Fish Audio S3 Pro Free key authenticated live.',
          };
        }
        if (ttsRes.status === 429) {
          return {
            valid: true,
            warning: 'rate_limited',
            detail: 'Fish Audio key authenticated (rate limited — HTTP 429).',
          };
        }
        if (ttsRes.status === 401 || ttsRes.status === 403) {
          return { valid: false, error: 'Invalid Fish Audio API key (HTTP 401/403).' };
        }
        return { valid: false, error: `Fish Audio check failed (HTTP ${ttsRes.status}).` };
      }
      return { valid: false, error: `Fish Audio check failed (HTTP ${walletRes.status}).` };
    }

    case 'ocr-space': {
      // Minimal 1x1 transparent PNG to verify apikey header without passing apikey in URL query params.
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      const form = new FormData();
      form.append('OCREngine', '2');
      form.append('isCreateSearchablePdf', 'false');
      form.append('base64Image', tinyPng);
      const res = await fetchNoRedirect(
        'https://api.ocr.space/parse/image',
        {
          method: 'POST',
          headers: {
            apikey: apiKey,
            Accept: 'application/json',
          },
          body: form,
          signal,
        },
        32 * 1024,
      );
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid OCR.space API key (HTTP 401/403).' };
      }
      if (res.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'OCR.space key authenticated (rate limited — HTTP 429).',
        };
      }
      if (res.status === 200) {
        try {
          const parsed = JSON.parse(res.rawResponseBody) as {
            IsErroredOnProcessing?: boolean;
            ErrorMessage?: string | string[];
          };
          const errText = Array.isArray(parsed.ErrorMessage)
            ? parsed.ErrorMessage.join(' ')
            : String(parsed.ErrorMessage ?? '');
          if (parsed.IsErroredOnProcessing && /api\s*key|unauthorized|invalid\s*key/i.test(errText)) {
            return { valid: false, error: 'Invalid OCR.space API key.' };
          }
        } catch {
          // Non-JSON or valid payload on 200
        }
        return {
          valid: true,
          detail: 'OCR.space free key verified (apikey header, 25K/mo · 500/day/IP).',
        };
      }
      return { valid: false, error: `OCR.space check failed (HTTP ${res.status}).` };
    }

    case 'openalex': {
      const { response } = await fetchBoundedText(
        fetch,
        'https://api.openalex.org/works?search=wireseal&per-page=1',
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
            'User-Agent': 'Wireseal-Portal/5.5 (+https://wireseal.dev)',
          },
          signal,
        },
        { maxBytes: 0, timeoutMs: VALIDATION_TIMEOUT_MS },
      );
      if (response.status >= 300 && response.status < 400) {
        return { valid: false, error: 'Upstream redirect blocked for credential safety.' };
      }
      if (response.status === 200) {
        const remainingUsd = response.headers.get('x-ratelimit-remaining-usd');
        const suffix = remainingUsd ? ` · $${remainingUsd} remaining today` : '';
        return {
          valid: true,
          detail: `OpenAlex API key authenticated ($1/day free budget${suffix}).`,
        };
      }
      if (response.status === 429) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: 'OpenAlex API key authenticated (daily budget reached — HTTP 429).',
        };
      }
      if (response.status === 401 || response.status === 403) {
        return { valid: false, error: 'Invalid OpenAlex API key (HTTP 401/403).' };
      }
      return { valid: false, error: `OpenAlex check failed (HTTP ${response.status}).` };
    }

    case 'tavily': {
      const res = await fetchNoRedirect('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query: 'wireseal',
          search_depth: 'basic',
          max_results: 1,
        }),
        signal,
      });
      if (res.status === 200) {
        return {
          valid: true,
          detail: 'Tavily Researcher free key authenticated (1,000 credits/mo, basic depth).',
        };
      }
      if (res.status === 429 || res.status === 432) {
        return {
          valid: true,
          warning: 'rate_limited',
          detail: `Tavily key authenticated (quota/rate limit active — HTTP ${res.status}).`,
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid Tavily API key (HTTP 401/403).' };
      }
      return { valid: false, error: `Tavily check failed (HTTP ${res.status}).` };
    }

    case 'inpherio':
      return probeBearerModelsEndpoint({
        url: 'https://inpherio.co.uk/v1/models',
        apiKey,
        providerLabel: 'Inpherio',
        successDetail: 'Inpherio Free Grid key verified (25 RPD / 20K TPD).',
        signal,
        extraHeaders: { 'X-Inpherio-Free-Only': '1' },
      });

    case 'llm-kiwi':
      return probeBearerModelsEndpoint({
        url: `${PROVIDER_METADATA[provider].inferenceBaseUrl}/models`,
        apiKey,
        providerLabel: 'LLM.kiwi',
        successDetail: 'LLM.kiwi key verified.',
        signal,
      });

    case 'z-ai': {
      const res = await fetchNoRedirect(`${PROVIDER_METADATA[provider].inferenceBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'GLM-4.7-Flash',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 16,
        }),
        signal,
      });
      if (res.status === 200) return { valid: true, detail: 'Z AI key verified.' };
      if (res.status === 429) {
        return { valid: true, warning: 'rate_limited', detail: 'Z AI rate limited (HTTP 429).' };
      }
      return { valid: false, error: `Z AI key check failed (HTTP ${res.status}).` };
    }

    case 'siliconflow':
      return probeBearerModelsEndpoint({
        url: 'https://api.siliconflow.cn/v1/models?sub_type=chat',
        apiKey,
        providerLabel: 'SiliconFlow',
        successDetail: 'SiliconFlow CN BYOK key verified (permanent ¥0 free pool).',
        signal,
      });
  }
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ valid: false, error: 'Unable to test credential.' }, { status: 500 }),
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
  let apiKey = (parsed.data.apiKey ?? parsed.data.secret ?? '').trim();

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

    if (isRetiredCredential(row)) {
      return NextResponse.json(
        { valid: false, error: 'Reconnect this key to accept the current provider terms.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const isRefreshableOAuth =
      provider === 'kilo-gateway' ||
      provider === 'cloudflare-workers-ai' ||
      provider === 'kado';
    if (!isRefreshableOAuth && row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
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

    let decryptedRaw: string;
    try {
      decryptedRaw = await decryptSecret(
        envelope,
        masterKey,
        label === 'primary' ? `${actor.userId}:${provider}` : `${actor.userId}:${provider}:${label}`,
      );
    } catch {
      try {
        decryptedRaw = await decryptSecret(envelope, masterKey, `${actor.userId}:${provider}`);
      } catch {
        return NextResponse.json(
          { valid: false, error: 'Failed to decrypt stored credential.' },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    const oauthEnvelope = parseStoredOAuthEnvelope(decryptedRaw);
    if (oauthEnvelope) {
      if (Date.now() >= oauthEnvelope.expiresAtMs - 60_000) {
        if (oauthEnvelope.refreshToken) {
          return NextResponse.json(
            {
              valid: true,
              latencyMs: 1,
              detail: `${PROVIDER_METADATA[provider].name} OAuth session connected (Gateway auto-refreshes token on next request).`,
            },
            { status: 200, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        return NextResponse.json(
          {
            valid: false,
            latencyMs: 1,
            error: 'Stored OAuth token has expired. Reconnect to renew.',
          },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      apiKey = extractUsableSecretFromDecrypted(decryptedRaw);
    } else {
      if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
        return NextResponse.json(
          { valid: false, latencyMs: 1, error: 'Stored credential has expired. Reconnect to renew.' },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      apiKey = decryptedRaw.trim();
    }
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (request.signal.aborted) cancel();
  else request.signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, VALIDATION_TIMEOUT_MS);
  try {
    const result = await probeProviderCredential(provider, apiKey, controller.signal);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return NextResponse.json(
      { ...result, latencyMs },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const timedOut =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const redirectBlocked =
      err instanceof Error && err.message.includes('redirect blocked');
    return NextResponse.json(
      {
        valid: false,
        latencyMs,
        error: timedOut
          ? 'Upstream verification timed out after 5s. Try again.'
          : redirectBlocked
            ? 'Upstream redirect blocked for credential safety.'
            : 'Unable to reach upstream verification endpoint.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', cancel);
  }
}
