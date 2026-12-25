#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wireseal Internal Free-Model Catalog Scanner ($0.00 cost)
 *
 * Scans ALL zero-card recurring providers registered in `@wireseal/shared`:
 *   1. Public unauthenticated `/models` JSON endpoints -> live diff of NEW free models,
 *      RETIRED upstream routes, and PAID-FLIP pricing traps.
 *   2. Key-gated providers -> queries authenticated `/models` (plus optional 1-token
 *      HTTP 402/paid-flip synthetic check with `--synthetic-paid-flip`) when optional
 *      BYOK environment variables are set; otherwise performs lightweight API auth-gate
 *      (`401`/`403`) or public docs/pricing health probes (`<500`) to detect dead domains
 *      or broken upstream endpoints across all 41 providers.
 *   3. Audits route-vs-provider ZDR policy parity across the entire catalog.
 *
 * Strictly internal output only (stdout / `--out` for GitHub Actions tracking Issue).
 *
 * Usage:
 *   node scripts/scan-free-models.mjs [--json] [--markdown] [--synthetic-paid-flip] [--out <file>]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const USER_AGENT = 'Wireseal-Catalog-Scanner/2.0 (+https://wireseal.dev)';
const FETCH_TIMEOUT_MS = 12_000;
const SCAN_CONCURRENCY = 8;

/** Known retired/low-signal or legacy prefixes to skip from noisy new-model suggestions. */
const NOISE_MODEL_PATTERNS = [
  /\/auto$/i,
  /^openrouter\//i,
  /^kilo-auto\//i,
  /:extended$/i,
  /guard|moderation|shield/i,
  /llama-3\.0|llama-3\.1|llama-3\.2|qwen-2|qwen2\.5|mistral-7b|gemma-2|gemma-3-|deepseek-r1-0528|deepseek-v3-0324/i,
];

const PAID_FLIP_ERROR_RE =
  /payment[\s_-]?required|insufficient[\s_-]?(?:credits|balance|quota)|billing[\s_-]?required|upgrade[\s_-]?(?:plan|tier)|paid[\s_-]?only|credit[\s_-]?card[\s_-]?required/i;

/**
 * Provider-specific scanner configuration covering every zero-card provider.
 * Any newly added provider in `@wireseal/shared` automatically falls back to
 * dynamic `/models` + `signupUrl` reachability probing so coverage always stays 100%.
 */
const PROVIDER_SCAN_CONFIG = {
  openrouter: {
    strategy: 'openrouter',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    envVars: ['OPENROUTER_API_KEY', 'BYOK_OPENROUTER_API_KEY'],
  },
  'kilo-gateway': {
    strategy: 'kilo-gateway',
    modelsUrl: 'https://ai-gateway.kilo.ai/api/v1/models',
    envVars: ['KILO_API_KEY', 'BYOK_KILO_API_KEY'],
  },
  blockrun: {
    strategy: 'blockrun',
    modelsUrl: 'https://blockrun.ai/api/v1/models',
    envVars: [],
  },
  'nvidia-nim': {
    strategy: 'public-openai',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    envVars: ['NVIDIA_API_KEY', 'BYOK_NVIDIA_API_KEY'],
  },
  requesty: {
    strategy: 'public-openai',
    modelsUrl: 'https://router.requesty.ai/v1/models',
    envVars: ['REQUESTY_API_KEY', 'BYOK_REQUESTY_API_KEY'],
  },
  orcarouter: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.orcarouter.ai/v1/models',
    envVars: ['ORCAROUTER_API_KEY', 'BYOK_ORCAROUTER_API_KEY'],
  },
  bazaarlink: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.bazaarlink.ai/v1/models',
    envVars: ['BAZAARLINK_API_KEY', 'BYOK_BAZAARLINK_API_KEY'],
  },
  aihorde: {
    strategy: 'public-openai',
    modelsUrl: 'https://oai.aihorde.net/v1/models',
    extraHeaders: { 'Client-Agent': 'wireseal-scanner:2.0:https://wireseal.dev' },
    envVars: ['AIHORDE_API_KEY'],
  },
  waterfall: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.getwaterfall.org/v1/models',
    envVars: ['WATERFALL_API_KEY'],
  },
  llmtr: {
    strategy: 'public-openai',
    modelsUrl: 'https://llmtr.com/v1/models',
    envVars: ['LLMTR_API_KEY'],
  },
  routeway: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.routeway.ai/v1/models',
    envVars: ['ROUTEWAY_API_KEY'],
  },
  groq: {
    strategy: 'openai-keyed-or-probe',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    envVars: ['GROQ_API_KEY', 'BYOK_GROQ_API_KEY'],
    filterSuggestion: (id) => !id.includes('whisper'),
  },
  'google-ai-studio': {
    strategy: 'google-ai-studio',
    envVars: ['GOOGLE_AI_STUDIO_API_KEY', 'GEMINI_API_KEY', 'BYOK_GOOGLE_AI_STUDIO_API_KEY'],
  },
  'cloudflare-workers-ai': {
    strategy: 'cloudflare-workers-ai',
    envVars: ['CLOUDFLARE_WORKERS_AI_KEY', 'BYOK_CLOUDFLARE_WORKERS_AI_KEY'],
  },
  cohere: {
    strategy: 'openai-keyed-or-probe',
    modelsUrl: 'https://api.cohere.com/v1/models',
    envVars: ['COHERE_API_KEY', 'BYOK_COHERE_API_KEY'],
  },
  vaaya: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['VAAYA_API_KEY', 'BYOK_VAAYA_API_KEY'],
  },
  clod: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['CLOD_API_KEY', 'BYOK_CLOD_API_KEY'],
  },
  freeinference: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['FREEINFERENCE_API_KEY', 'BYOK_FREEINFERENCE_API_KEY'],
  },
  'nous-portal': {
    strategy: 'openai-keyed-or-probe',
    envVars: ['NOUS_PORTAL_API_KEY', 'BYOK_NOUS_PORTAL_API_KEY'],
  },
  'amd-token-factory': {
    strategy: 'openai-keyed-or-probe',
    envVars: ['AMD_TOKEN_FACTORY_API_KEY', 'BYOK_AMD_TOKEN_FACTORY_API_KEY'],
  },
  modelscope: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['MODELSCOPE_API_KEY', 'BYOK_MODELSCOPE_API_KEY'],
  },
  coarena: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['COARENA_API_KEY', 'BYOK_COARENA_API_KEY'],
  },
  kado: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['KADO_API_KEY', 'BYOK_KADO_API_KEY'],
  },
  munito: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['MUNITO_API_KEY', 'BYOK_MUNITO_API_KEY'],
  },
  tokenrouter: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['TOKENROUTER_API_KEY', 'BYOK_TOKENROUTER_API_KEY'],
  },
  'dl-new': {
    strategy: 'openai-keyed-or-probe',
    envVars: ['DL_NEW_API_KEY', 'BYOK_DL_NEW_API_KEY'],
  },
  kitani: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['KITANI_API_KEY', 'BYOK_KITANI_API_KEY'],
  },
  tokenharbor: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['TOKENHARBOR_API_KEY', 'BYOK_TOKENHARBOR_API_KEY'],
  },
  zro: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['ZRO_API_KEY', 'BYOK_ZRO_API_KEY'],
  },
  gonka: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['GONKA_API_KEY', 'BYOK_GONKA_API_KEY'],
  },
  runcrate: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['RUNCRATE_API_KEY', 'BYOK_RUNCRATE_API_KEY'],
  },
  merkium: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['MERKIUM_API_KEY', 'BYOK_MERKIUM_API_KEY'],
  },
  opentyphoon: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['OPENTYPHOON_API_KEY', 'BYOK_OPENTYPHOON_API_KEY'],
  },
  plugsky: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['PLUGSKY_API_KEY', 'BYOK_PLUGSKY_API_KEY'],
  },
  malibu: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['MALIBU_API_KEY', 'BYOK_MALIBU_API_KEY'],
  },
  synap402: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['SYNAP402_API_KEY', 'BYOK_SYNAP402_API_KEY'],
  },
  moondream: {
    strategy: 'media-keyed-or-probe',
    envVars: ['MOONDREAM_API_KEY', 'BYOK_MOONDREAM_API_KEY'],
  },
  elevenlabs: {
    strategy: 'media-keyed-or-probe',
    modelsUrl: 'https://api.elevenlabs.io/v1/models',
    authHeaderName: 'xi-api-key',
    envVars: ['ELEVENLABS_API_KEY', 'BYOK_ELEVENLABS_API_KEY'],
  },
  cartesia: {
    strategy: 'media-keyed-or-probe',
    modelsUrl: 'https://api.cartesia.ai/voices',
    authHeaderName: 'X-API-Key',
    extraHeaders: { 'Cartesia-Version': '2025-04-16' },
    envVars: ['CARTESIA_API_KEY', 'BYOK_CARTESIA_API_KEY'],
  },
  inworld: {
    strategy: 'media-keyed-or-probe',
    envVars: ['INWORLD_API_KEY', 'BYOK_INWORLD_API_KEY'],
  },
  'fish-audio': {
    strategy: 'media-keyed-or-probe',
    envVars: ['FISH_AUDIO_API_KEY', 'BYOK_FISH_AUDIO_API_KEY'],
  },
};

function unwrapPriceValue(val) {
  if (val !== null && typeof val === 'object') {
    if ('price_per_million_t' in val) return val.price_per_million_t;
    if ('price' in val) return val.price;
    if ('amount' in val) return val.amount;
    if ('cost' in val) return val.cost;
  }
  return val;
}

function isZeroPrice(val) {
  const unwrapped = unwrapPriceValue(val);
  if (unwrapped === 0 || unwrapped === '0' || unwrapped === '0.0' || unwrapped === '0.00') return true;
  if (typeof unwrapped === 'string') {
    const parsed = Number.parseFloat(unwrapped);
    return Number.isFinite(parsed) && parsed === 0;
  }
  return false;
}

function readFirstEnv(envVars = []) {
  for (const name of envVars) {
    const val = process.env[name]?.trim();
    if (val) return { name, value: val };
  }
  return null;
}

function isNoisySuggestion(modelId) {
  return NOISE_MODEL_PATTERNS.some((re) => re.test(modelId));
}

async function fetchWithTimeout(url, init = {}) {
  return fetch(url, {
    ...init,
    headers: {
      'User-Agent': USER_AGENT,
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

function sanitizeUrlForError(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(rawUrl).split('?')[0];
  }
}

function scrubKnownEnvSecrets(text) {
  let out = String(text ?? '');
  for (const [k, v] of Object.entries(process.env)) {
    if (!v || v.length < 8) continue;
    if (/KEY|TOKEN|SECRET|AUTH/i.test(k)) {
      out = out.split(v).join('[REDACTED]');
    }
  }
  return out.replace(/([?&](?:key|api_key|token|secret)=)[^&\s]+/gi, '$1[REDACTED]');
}

async function fetchJson(url, headers = {}) {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...headers,
    },
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} from ${sanitizeUrlForError(url)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function extractRowsFromCatalogPayload(payload) {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.models)) return payload.models;
  if (Array.isArray(payload?.result)) return payload.result;
  if (Array.isArray(payload)) return payload;
  return [];
}

function extractModelId(row) {
  if (typeof row === 'string') return row;
  if (!row || typeof row !== 'object') return '';
  return String(row.id ?? row.name ?? row.model_id ?? '');
}

function isFreeCandidateRow(row) {
  if (!row || typeof row !== 'object') return true;
  const pricing = row.pricing;
  if (pricing && typeof pricing === 'object') {
    const promptOk = isZeroPrice(pricing.prompt ?? pricing.input ?? 0);
    const completionOk = isZeroPrice(pricing.completion ?? pricing.output ?? 0);
    const reqOk = pricing.request === undefined || isZeroPrice(pricing.request);
    return promptOk && completionOk && reqOk;
  }
  if ('input_cost' in row || 'output_cost' in row) {
    return isZeroPrice(row.input_cost ?? 0) && isZeroPrice(row.output_cost ?? 0);
  }
  return true;
}

function detectPaidFlipsFromRows(existingRoutes, byId) {
  const paidFlips = [];
  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row || typeof row !== 'object') continue;
    const pricing = row.pricing;
    if (pricing && typeof pricing === 'object') {
      const promptZero = isZeroPrice(pricing.prompt ?? pricing.input ?? 0);
      const compZero = isZeroPrice(pricing.completion ?? pricing.output ?? 0);
      const reqZero =
        pricing.request === undefined || pricing.request === null || isZeroPrice(pricing.request);
      if (!promptZero || !compZero || !reqZero) {
        paidFlips.push({
          ...route,
          promptPrice: unwrapPriceValue(pricing.prompt ?? pricing.input ?? null),
          completionPrice: unwrapPriceValue(pricing.completion ?? pricing.output ?? null),
          source: 'catalog-pricing',
        });
      }
    } else if ('input_cost' in row || 'output_cost' in row) {
      if (!isZeroPrice(row.input_cost ?? 0) || !isZeroPrice(row.output_cost ?? 0)) {
        paidFlips.push({
          ...route,
          promptPrice: row.input_cost ?? null,
          completionPrice: row.output_cost ?? null,
          source: 'catalog-pricing',
        });
      }
    }
  }
  return paidFlips;
}

/**
 * Optional 1-token synthetic check when `--synthetic-paid-flip` (or `WIRESEAL_SCAN_SYNTHETIC_PROBE=1`)
 * AND a provider BYOK key are present. Detects HTTP 402 or billing-wall flips without burning quota.
 */
async function runOptionalSyntheticPaidFlipCheck(providerMeta, apiKey, existingRoutes, extraHeaders = {}) {
  const firstLlm = existingRoutes.find((r) => r.kind === 'llm');
  if (!firstLlm || !apiKey) return [];

  const chatUrl = `${providerMeta.inferenceBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  try {
    const res = await fetchWithTimeout(chatUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: firstLlm.upstreamModelId,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        temperature: 0,
      }),
    });

    if (res.status === 402) {
      const snippet = (await res.text().catch(() => '')).slice(0, 180);
      return [
        {
          ...firstLlm,
          promptPrice: 'HTTP 402',
          completionPrice: snippet || 'Payment Required',
          source: 'synthetic-402',
        },
      ];
    }

    if (res.status === 403 || res.status === 400) {
      const snippet = (await res.text().catch(() => '')).slice(0, 220);
      if (PAID_FLIP_ERROR_RE.test(snippet)) {
        return [
          {
            ...firstLlm,
            promptPrice: `HTTP ${res.status}`,
            completionPrice: snippet,
            source: 'synthetic-billing-error',
          },
        ];
      }
    }
  } catch {
    // Ignore transient network timeouts on optional synthetic probe
  }
  return [];
}

async function probePublicReachability(providerMeta, modelsUrl, extraHeaders = {}) {
  // 1. Try unauthenticated /models first (some providers open /models over time; key-gated return 401/403)
  if (modelsUrl) {
    try {
      const res = await fetchWithTimeout(modelsUrl, {
        method: 'GET',
        headers: { Accept: 'application/json', ...extraHeaders },
      });
      if (res.ok) {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('json')) {
          const payload = await res.json().catch(() => null);
          const rows = extractRowsFromCatalogPayload(payload);
          if (rows.length > 0) {
            return { kind: 'unexpected-public-catalog', rows, httpStatus: res.status };
          }
        }
        return { kind: 'alive', mode: 'public-health-probe', httpStatus: res.status, probeUrl: modelsUrl };
      }
      if (res.status === 401 || res.status === 403) {
        return { kind: 'alive', mode: 'key-gated-probe', httpStatus: res.status, probeUrl: modelsUrl };
      }
    } catch {
      // Fall through to docs/signup URL reachability check
    }
  }

  // 2. Fallback: verify the provider's official signup/docs URL is reachable (< 500)
  const fallbackUrls = [providerMeta.signupUrl, new URL(providerMeta.inferenceBaseUrl).origin];
  let lastError = 'Unreachable';
  for (const url of fallbackUrls) {
    try {
      const res = await fetchWithTimeout(url, {
        method: 'GET',
        redirect: 'follow',
        headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
      });
      if (res.status < 500) {
        return { kind: 'alive', mode: 'docs-health-probe', httpStatus: res.status, probeUrl: url };
      }
      lastError = `HTTP ${res.status} from ${url}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  return { kind: 'unreachable', error: lastError };
}

async function loadCurrentCatalog() {
  const modelsModPath = path.join(ROOT, 'packages/shared/dist/models.js');
  const mediaModPath = path.join(ROOT, 'packages/shared/dist/media-models.js');
  const modelsMod = await import(pathToFileURL(modelsModPath).href);
  const mediaMod = await import(pathToFileURL(mediaModPath).href);
  const routesByProvider = new Map();
  const zdrMismatches = [];

  for (const model of modelsMod.ALL_MODELS) {
    for (const route of model.routes) {
      const providerPolicy = modelsMod.PROVIDER_METADATA?.[route.provider]?.privacyPolicy;
      if (providerPolicy && route.privacyPolicy !== providerPolicy) {
        zdrMismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          routePolicy: route.privacyPolicy,
          providerPolicy,
        });
      }
      const list = routesByProvider.get(route.provider) ?? [];
      list.push({
        wiresealId: model.id,
        name: model.name,
        upstreamModelId: route.upstreamModelId,
        kind: 'llm',
      });
      routesByProvider.set(route.provider, list);
    }
  }

  for (const model of mediaMod.MEDIA_MODELS) {
    for (const route of model.routes) {
      const providerPolicy = modelsMod.PROVIDER_METADATA?.[route.provider]?.privacyPolicy;
      if (providerPolicy && route.privacyPolicy !== providerPolicy) {
        zdrMismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          routePolicy: route.privacyPolicy,
          providerPolicy,
        });
      }
      const list = routesByProvider.get(route.provider) ?? [];
      list.push({
        wiresealId: model.id,
        name: model.name,
        upstreamModelId: route.upstreamModelId,
        kind: model.modality,
      });
      routesByProvider.set(route.provider, list);
    }
  }

  return {
    llmCount: modelsMod.ALL_MODELS.length,
    mediaCount: mediaMod.MEDIA_MODELS.length,
    providerCount: modelsMod.PROVIDER_LIST.length,
    providers: modelsMod.PROVIDER_LIST,
    routesByProvider,
    zdrMismatches,
  };
}

export function isOpenRouterFreeRow(row) {
  const pricing = row?.pricing && typeof row.pricing === 'object' ? row.pricing : null;
  if (!pricing) return false;
  const promptZero = isZeroPrice(pricing.prompt);
  const compZero = isZeroPrice(pricing.completion ?? 0);
  const reqFree =
    pricing.request === undefined || pricing.request === null || isZeroPrice(pricing.request);
  return promptZero && compZero && reqFree;
}

export function isKiloFreeRow(row) {
  const id = String(row?.id ?? '');
  const pricing = row?.pricing && typeof row.pricing === 'object' ? row.pricing : null;
  if (pricing) {
    const promptZero = isZeroPrice(pricing.prompt);
    const compZero = isZeroPrice(pricing.completion ?? 0);
    const reqZero =
      pricing.request === undefined || pricing.request === null || isZeroPrice(pricing.request);
    return promptZero && compZero && reqZero;
  }
  return id.endsWith(':free');
}

async function scanOpenRouter(providerMeta, existingRoutes, syntheticPaidFlip) {
  const [chatPayload, embedOutcome, rerankOutcome] = await Promise.all([
    fetchJson('https://openrouter.ai/api/v1/models'),
    fetchJson('https://openrouter.ai/api/v1/embeddings/models').catch(() => null),
    fetchJson('https://openrouter.ai/api/v1/rerank/models').catch(() => null),
  ]);
  const chatRows = Array.isArray(chatPayload?.data) ? chatPayload.data : [];
  const embedRows = Array.isArray(embedOutcome?.data) ? embedOutcome.data : [];
  const rerankRows = Array.isArray(rerankOutcome?.data) ? rerankOutcome.data : [];
  const rows = [...chatRows, ...embedRows, ...rerankRows];
  const byId = new Map();
  for (const r of rows) {
    const id = String(r?.id ?? '');
    if (id && !byId.has(id)) {
      byId.set(id, r);
    }
  }

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (isOpenRouterFreeRow(row)) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const paidFlips = [];
  const retired = [];

  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row) {
      retired.push(route);
      continue;
    }
    if (!isOpenRouterFreeRow(row)) {
      paidFlips.push({
        ...route,
        promptPrice: row?.pricing?.prompt,
        completionPrice: row?.pricing?.completion ?? null,
        requestPrice: row?.pricing?.request ?? null,
        source: 'catalog-pricing',
      });
    }
  }

  const envKey = readFirstEnv(PROVIDER_SCAN_CONFIG.openrouter.envVars);
  if (syntheticPaidFlip && envKey) {
    paidFlips.push(...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes)));
  }

  const newModels = [];
  for (const id of liveFreeIds) {
    if (existingSet.has(id) || isNoisySuggestion(id)) continue;
    const row = byId.get(id);
    newModels.push({
      id,
      name: String(row?.name ?? id),
      contextLength: Number(row?.context_length ?? 0),
      created: row?.created ? new Date(Number(row.created) * 1000).toISOString().slice(0, 10) : null,
    });
  }
  newModels.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? '') || b.contextLength - a.contextLength);

  return {
    provider: 'openrouter',
    mode: 'public-catalog',
    ok: true,
    httpStatus: 200,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanKiloGateway(providerMeta, existingRoutes, syntheticPaidFlip) {
  const payload = await fetchJson('https://ai-gateway.kilo.ai/api/v1/models');
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (isKiloFreeRow(row)) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const paidFlips = detectPaidFlipsFromRows(existingRoutes, byId);

  const envKey = readFirstEnv(PROVIDER_SCAN_CONFIG['kilo-gateway'].envVars);
  if (syntheticPaidFlip && envKey) {
    paidFlips.push(...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes)));
  }

  const newModels = [];
  for (const id of liveFreeIds) {
    if (existingSet.has(id) || isNoisySuggestion(id)) continue;
    const row = byId.get(id);
    newModels.push({
      id,
      name: String(row?.name ?? id),
      contextLength: Number(row?.context_length ?? 0),
      created: null,
    });
  }

  return {
    provider: 'kilo-gateway',
    mode: 'public-catalog',
    ok: true,
    httpStatus: 200,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanBlockRun(existingRoutes) {
  const payload = await fetchJson('https://blockrun.ai/api/v1/models');
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (
      id.includes('free') ||
      (row?.pricing && isZeroPrice(row.pricing.prompt) && isZeroPrice(row.pricing.completion))
    ) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const paidFlips = detectPaidFlipsFromRows(existingRoutes, byId);
  const newModels = [...liveFreeIds]
    .filter((id) => !existingSet.has(id) && !isNoisySuggestion(id))
    .map((id) => ({ id, name: id, contextLength: 0, created: null }));

  return {
    provider: 'blockrun',
    mode: 'public-catalog',
    ok: true,
    httpStatus: 200,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

function diffGenericRows(providerId, mode, rows, existingRoutes, filterSuggestion) {
  const byId = new Map(rows.map((r) => [extractModelId(r), r]));
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const paidFlips = detectPaidFlipsFromRows(existingRoutes, byId);
  const freeRows = rows.filter(isFreeCandidateRow);
  const newModels = freeRows
    .map((r) => extractModelId(r))
    .filter((id) => id && !existingSet.has(id) && !isNoisySuggestion(id) && (!filterSuggestion || filterSuggestion(id)))
    .slice(0, 15)
    .map((id) => ({ id, name: id, contextLength: 0, created: null }));

  return {
    provider: providerId,
    mode,
    ok: true,
    httpStatus: 200,
    liveFreeCount: freeRows.length,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanGoogleAiStudio(providerMeta, existingRoutes) {
  const envKey = readFirstEnv(PROVIDER_SCAN_CONFIG['google-ai-studio'].envVars);
  if (envKey) {
    const payload = await fetchJson(
      'https://generativelanguage.googleapis.com/v1beta/models',
      { 'x-goog-api-key': envKey.value },
    );
    const rows = (Array.isArray(payload?.models) ? payload.models : []).map((m) => ({
      ...m,
      id: String(m.name ?? '').replace(/^models\//, ''),
    }));
    return diffGenericRows('google-ai-studio', 'keyed-catalog', rows, existingRoutes);
  }
  const probe = await probePublicReachability(
    providerMeta,
    'https://generativelanguage.googleapis.com/v1beta/models',
  );
  if (probe.kind === 'alive') {
    return {
      provider: 'google-ai-studio',
      mode: probe.mode,
      ok: true,
      httpStatus: probe.httpStatus,
      liveFreeCount: null,
      trackedCount: existingRoutes.length,
      newModels: [],
      retired: [],
      paidFlips: [],
    };
  }
  return {
    provider: 'google-ai-studio',
    mode: 'unreachable',
    ok: false,
    error: probe.error,
    liveFreeCount: 0,
    trackedCount: existingRoutes.length,
    newModels: [],
    retired: [],
    paidFlips: [],
  };
}

async function scanCloudflareWorkersAi(providerMeta, existingRoutes) {
  const envKey = readFirstEnv(PROVIDER_SCAN_CONFIG['cloudflare-workers-ai'].envVars);
  if (envKey && envKey.value.includes(':')) {
    const [accountId, token] = envKey.value.split(':', 2);
    if (accountId && token) {
      const payload = await fetchJson(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=100`,
        { Authorization: `Bearer ${token}` },
      );
      const rows = (Array.isArray(payload?.result) ? payload.result : []).map((m) => ({
        ...m,
        id: String(m.name ?? m.id ?? ''),
      }));
      return diffGenericRows('cloudflare-workers-ai', 'keyed-catalog', rows, existingRoutes);
    }
  }
  const probe = await probePublicReachability(
    providerMeta,
    'https://api.cloudflare.com/client/v4/user/tokens/verify',
  );
  if (probe.kind === 'alive') {
    return {
      provider: 'cloudflare-workers-ai',
      mode: probe.mode,
      ok: true,
      httpStatus: probe.httpStatus,
      liveFreeCount: null,
      trackedCount: existingRoutes.length,
      newModels: [],
      retired: [],
      paidFlips: [],
    };
  }
  return {
    provider: 'cloudflare-workers-ai',
    mode: 'unreachable',
    ok: false,
    error: probe.error,
    liveFreeCount: 0,
    trackedCount: existingRoutes.length,
    newModels: [],
    retired: [],
    paidFlips: [],
  };
}

async function scanProvider(providerMeta, existingRoutes, syntheticPaidFlip) {
  const cfg = PROVIDER_SCAN_CONFIG[providerMeta.id] ?? {
    strategy: 'openai-keyed-or-probe',
    envVars: [`${providerMeta.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`],
  };

  if (cfg.strategy === 'openrouter') {
    return scanOpenRouter(providerMeta, existingRoutes, syntheticPaidFlip);
  }
  if (cfg.strategy === 'kilo-gateway') {
    return scanKiloGateway(providerMeta, existingRoutes, syntheticPaidFlip);
  }
  if (cfg.strategy === 'blockrun') {
    return scanBlockRun(existingRoutes);
  }
  if (cfg.strategy === 'google-ai-studio') {
    return scanGoogleAiStudio(providerMeta, existingRoutes);
  }
  if (cfg.strategy === 'cloudflare-workers-ai') {
    return scanCloudflareWorkersAi(providerMeta, existingRoutes);
  }

  const defaultModelsUrl = `${providerMeta.inferenceBaseUrl.replace(/\/+$/, '')}/models`;
  const modelsUrl = cfg.modelsUrl ?? defaultModelsUrl;
  const extraHeaders = cfg.extraHeaders ?? {};

  if (cfg.strategy === 'public-openai') {
    const payload = await fetchJson(modelsUrl, extraHeaders);
    const rows = extractRowsFromCatalogPayload(payload);
    const result = diffGenericRows(
      providerMeta.id,
      'public-catalog',
      rows,
      existingRoutes,
      cfg.filterSuggestion,
    );
    const envKey = readFirstEnv(cfg.envVars);
    if (syntheticPaidFlip && envKey) {
      result.paidFlips.push(
        ...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes, extraHeaders)),
      );
    }
    return result;
  }

  // Key-gated OpenAI or Media provider
  const envKey = readFirstEnv(cfg.envVars);
  if (envKey) {
    const authHeaders = cfg.authHeaderName
      ? { [cfg.authHeaderName]: envKey.value, ...extraHeaders }
      : { Authorization: `Bearer ${envKey.value}`, ...extraHeaders };
    try {
      const payload = await fetchJson(modelsUrl, authHeaders);
      const rows = extractRowsFromCatalogPayload(payload);
      const result = diffGenericRows(
        providerMeta.id,
        'keyed-catalog',
        rows,
        existingRoutes,
        cfg.filterSuggestion,
      );
      if (syntheticPaidFlip && cfg.strategy === 'openai-keyed-or-probe') {
        result.paidFlips.push(
          ...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes, extraHeaders)),
        );
      }
      return result;
    } catch (err) {
      // If authenticated request returned HTTP 402, flag immediately as a paid-flip alert
      if (err?.status === 402) {
        return {
          provider: providerMeta.id,
          mode: 'keyed-catalog',
          ok: true,
          httpStatus: 402,
          liveFreeCount: 0,
          trackedCount: existingRoutes.length,
          newModels: [],
          retired: [],
          paidFlips: existingRoutes.slice(0, 1).map((r) => ({
            ...r,
            promptPrice: 'HTTP 402',
            completionPrice: 'Payment Required on /models',
            source: 'keyed-402',
          })),
        };
      }
      throw err;
    }
  }

  // No BYOK key configured -> run unauthenticated /models or public docs/health probe
  const probe = await probePublicReachability(
    providerMeta,
    cfg.strategy === 'media-keyed-or-probe' ? cfg.modelsUrl ?? null : modelsUrl,
    extraHeaders,
  );

  if (probe.kind === 'unexpected-public-catalog') {
    return diffGenericRows(
      providerMeta.id,
      'public-catalog',
      probe.rows,
      existingRoutes,
      cfg.filterSuggestion,
    );
  }

  if (probe.kind === 'alive') {
    return {
      provider: providerMeta.id,
      mode: probe.mode,
      ok: true,
      httpStatus: probe.httpStatus,
      liveFreeCount: null,
      trackedCount: existingRoutes.length,
      newModels: [],
      retired: [],
      paidFlips: [],
    };
  }

  return {
    provider: providerMeta.id,
    mode: 'unreachable',
    ok: false,
    error: probe.error,
    liveFreeCount: 0,
    trackedCount: existingRoutes.length,
    newModels: [],
    retired: [],
    paidFlips: [],
  };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runOne() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runOne());
  await Promise.all(workers);
  return results;
}

function formatMarkdown(summary) {
  const modeCounts = {};
  for (const r of summary.results) {
    modeCounts[r.mode] = (modeCounts[r.mode] ?? 0) + 1;
  }
  const modeBreakdown = Object.entries(modeCounts)
    .map(([mode, count]) => `${mode}=${count}`)
    .join(', ');

  const lines = [
    `# Wireseal Internal Free-Model Catalog Scan (${summary.scannedAt.slice(0, 10)})`,
    '',
    `- **Current catalog:** ${summary.catalog.llmCount} LLMs + ${summary.catalog.mediaCount} multimodal/decision models across ${summary.catalog.providerCount} zero-card providers`,
    `- **Providers checked:** ${summary.results.filter((r) => r.ok).length}/${summary.results.length} reachable (${modeBreakdown})`,
    `- **Paid-flip alerts:** ${summary.totals.paidFlips}`,
    `- **Retired upstream routes:** ${summary.totals.retired}`,
    `- **Unreachable providers:** ${summary.totals.unreachable}`,
    `- **ZDR policy mismatches:** ${summary.zdrMismatches?.length ?? 0}`,
    `- **Candidate new free models:** ${summary.totals.newModels}`,
    '',
  ];

  if (Array.isArray(summary.zdrMismatches) && summary.zdrMismatches.length > 0) {
    lines.push(
      '## ZDR Policy Parity Warnings',
      '',
      '| Wireseal ID | Provider | Route Policy | Provider Metadata Policy |',
      '| :--- | :--- | :--- | :--- |',
      ...summary.zdrMismatches.map(
        (m) => `| \`${m.wiresealId}\` | \`${m.provider}\` | \`${m.routePolicy}\` | \`${m.providerPolicy}\` |`,
      ),
      '',
    );
  }

  const paidFlipRows = summary.results.flatMap((r) =>
    r.paidFlips.map(
      (item) =>
        `| \`${r.provider}\` | \`${item.wiresealId}\` | \`${item.upstreamModelId}\` | ${item.source ?? 'pricing'}: prompt=${item.promptPrice}, completion=${item.completionPrice} |`,
    ),
  );
  if (paidFlipRows.length > 0) {
    lines.push(
      '## Paid-Flip Traps (Action Required)',
      '',
      '| Provider | Wireseal ID | Upstream ID | Evidence |',
      '| :--- | :--- | :--- | :--- |',
      ...paidFlipRows,
      '',
    );
  }

  const retiredRows = summary.results.flatMap((r) =>
    r.retired.map((item) => `| \`${r.provider}\` | \`${item.wiresealId}\` | \`${item.upstreamModelId}\` |`),
  );
  if (retiredRows.length > 0) {
    lines.push(
      '## Retired / Missing Upstream Routes',
      '',
      '| Provider | Wireseal ID | Upstream ID |',
      '| :--- | :--- | :--- |',
      ...retiredRows,
      '',
    );
  }

  const newRows = summary.results.flatMap((r) =>
    r.newModels
      .slice(0, 15)
      .map(
        (item) =>
          `| \`${r.provider}\` | \`${item.id}\` | ${item.contextLength ? `${Math.round(item.contextLength / 1000)}K` : '—'} | ${item.created ?? '—'} |`,
      ),
  );
  if (newRows.length > 0) {
    lines.push(
      '## Candidate New Free Models',
      '',
      '| Provider | Upstream Model ID | Context | Created |',
      '| :--- | :--- | :---: | :---: |',
      ...newRows,
      '',
    );
  }

  const errors = summary.results.filter((r) => !r.ok);
  if (errors.length > 0) {
    lines.push(
      '## Reachability / Scan Errors',
      ...errors.map((e) => `- \`${e.provider}\`: ${e.error}`),
      '',
    );
  }

  lines.push(
    '---',
    '_Internal scan generated by `scripts/scan-free-models.mjs`. Verify candidates against `.agents/skills/wireseal-api-discovery-verification/SKILL.md` before updating `packages/shared/src/models.ts`._',
  );
  return lines.join('\n') + '\n';
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const readArgValue = (flag) => {
    const idx = process.argv.indexOf(flag);
    return idx > -1 ? process.argv[idx + 1] : null;
  };
  const outPath = readArgValue('--out');
  const jsonOutPath = readArgValue('--json-out');
  const mdOutPath = readArgValue('--md-out');
  const syntheticPaidFlip =
    args.has('--synthetic-paid-flip') || process.env.WIRESEAL_SCAN_SYNTHETIC_PROBE === '1';

  const catalog = await loadCurrentCatalog();

  const results = await runPool(catalog.providers, SCAN_CONCURRENCY, async (providerMeta) => {
    const existingRoutes = catalog.routesByProvider.get(providerMeta.id) ?? [];
    try {
      return await scanProvider(providerMeta, existingRoutes, syntheticPaidFlip);
    } catch (err) {
      return {
        provider: providerMeta.id,
        mode: 'error',
        ok: false,
        error: scrubKnownEnvSecrets(err instanceof Error ? err.message : String(err)),
        liveFreeCount: 0,
        trackedCount: existingRoutes.length,
        newModels: [],
        retired: [],
        paidFlips: [],
      };
    }
  });

  const summary = {
    scannedAt: new Date().toISOString(),
    syntheticPaidFlipEnabled: syntheticPaidFlip,
    catalog: {
      llmCount: catalog.llmCount,
      mediaCount: catalog.mediaCount,
      providerCount: catalog.providerCount,
    },
    zdrMismatches: catalog.zdrMismatches,
    totals: {
      providersScanned: results.length,
      providersHealthy: results.filter((r) => r.ok).length,
      unreachable: results.filter((r) => !r.ok).length,
      paidFlips: results.reduce((s, r) => s + r.paidFlips.length, 0),
      retired: results.reduce((s, r) => s + r.retired.length, 0),
      newModels: results.reduce((s, r) => s + r.newModels.length, 0),
    },
    results,
  };

  const jsonOutput = JSON.stringify(summary, null, 2) + '\n';
  const mdOutput = formatMarkdown(summary);
  if (jsonOutPath) {
    await fs.writeFile(jsonOutPath, jsonOutput, 'utf8');
  }
  if (mdOutPath) {
    await fs.writeFile(mdOutPath, mdOutput, 'utf8');
  }
  const output = args.has('--json') ? jsonOutput : mdOutput;
  if (outPath) {
    await fs.writeFile(outPath, output, 'utf8');
  }
  if (!jsonOutPath || !mdOutPath) {
    process.stdout.write(output);
  }
}

const isDirectCliExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error('[scan-free-models] FATAL:', err);
    process.exit(1);
  });
}
