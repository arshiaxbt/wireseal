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
 *      (`401`/`403`) or public docs/pricing health probes (`2xx`) to detect dead domains
 *      or broken upstream endpoints across providers.
 *   3. Reconciles strict routes against OpenRouter endpoint policy and credential requirements.
 *
 * Strictly internal output only (stdout / `--out` for GitHub Actions tracking Issue).
 *
 * Usage:
 *   node scripts/scan-free-models.mjs [--json] [--markdown] [--synthetic-paid-flip] [--verify-candidates] [--apply] [--no-artifact] [--out <file>]
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  BANNED_PROVIDER_SET,
  extractLiveBlockRunFreeIds,
  extractLiveRuncrateFreeIds,
  extractLiveRequestyFreeIds,
  hasPaidPricing,
  hasCatalogModelRows,
  isBlockRunFreeRow,
  isKiloFreeRow,
  isOpenRouterFreeRow,
  isZeroPrice,
  unwrapPriceValue,
} from '../packages/shared/dist/catalog-filters.js';

export {
  diffGenericRows,
  probePublicReachability,
  formatMarkdown,
  extractRowPricingFields,
  isFreeCandidateRow,
  isKiloFreeRow,
  isOpenRouterFreeRow,
  summarizeDiscoveryGaps,
  STRICT_ZDR_PROVIDER_ALLOWLIST,
  detectModelIdentityMismatches,
  detectPricingEntitlementDrift,
};

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const USER_AGENT = 'Wireseal-Catalog-Scanner/3.0 (+https://wireseal.dev)';
const FETCH_TIMEOUT_MS = 12_000;
const SCAN_CONCURRENCY = 8;
const MAX_VERIFY_CANDIDATES = 12;
const DEFAULT_ARTIFACT_PATH = path.join(ROOT, 'artifacts', 'discovered-free-models.json');

/** Known retired/low-signal, rolling alias, or legacy prefixes to skip from noisy new-model suggestions. */
const NOISE_MODEL_PATTERNS = [
  /\/auto$/i,
  /^auto:free$/i,
  /^openrouter\//i,
  /^orcarouter\/free$/i,
  /^kilo-auto\//i,
  /^~/,
  /:extended$/i,
  /guard|moderation|shield/i,
  /uncensored|abliterated|heretic|darksoul|meromero/i,
  /llama-3\.0|llama-3\.1|llama-3\.2|qwen-2|qwen2\.5|mistral-7b|gemma-2|gemma-3-|deepseek-r1-0528|deepseek-v3-0324/i,
];

const STARTER_CREDIT_DOMAIN_RE =
  /pollinations|chutes\.ai|aihubmix|inferbase|opencode-zen|llm7\.io|bynara|agentrouter|freemodel|beatapi|freepi|axforge|aionlabs/i;

const PAID_FLIP_ERROR_RE =
  /payment[\s_-]?required|insufficient[\s_-]?(?:credits|balance|quota)|billing[\s_-]?required|upgrade[\s_-]?(?:plan|tier)|paid[\s_-]?only|credit[\s_-]?card[\s_-]?required/i;

/**
 * Only providers with independently verified stateless/synchronous zero-data-retention guarantees
 * may hold `privacyPolicy: 'zdr'` in Wireseal's catalog.
 */
const STRICT_ZDR_PROVIDER_ALLOWLIST = new Set([
  'cloudflare-workers-ai',
  'munito',
  'moondream',
]);

const PRICING_DRIFT_FREE_SHUTDOWN_PATTERNS = [
  /\bfree\s+tier\s+(?:has\s+|was\s+|is\s+)?(?:ended|discontinued|retired|shut\s*down|removed|deprecated|closed|no\s+longer\s+available)\b/i,
  /\bfree\s+plan\s+(?:has\s+|was\s+|is\s+)?(?:ended|discontinued|retired|removed|no\s+longer\s+available)\b/i,
  /\bno\s+longer\s+(?:offer(?:s|ing)?|provid(?:e|es|ing)|available\s+for)\s+(?:a\s+)?free\s+(?:tier|plan|api|access)\b/i,
  /\bcredit\s+card\s+(?:is\s+now\s+|is\s+)?required\s+for\s+(?:all|api|every)\b/i,
  /\bapi\s+(?:access\s+)?is\s+(?:now\s+)?paid[- ]only\b/i,
  /\bbilling\s+(?:is\s+now\s+|is\s+)?required\s+to\s+(?:use|access|call)\b/i,
];

const PRICING_DRIFT_NEGATION_RE =
  /\bno\s+credit\s+card\s+required|\bwithout\s+(?:a\s+)?credit\s+card|\bfree\s+tier\s+remains/i;

/**
 * Linear-time HTML-to-plain-text extractor without tag-stripping regexes (immune to
 * incomplete closing-tag filters like `</script >` and ReDoS).
 */
function extractPlainTextFromHtml(rawHtmlOrText) {
  const lower = rawHtmlOrText.toLowerCase();
  const out = [];
  let i = 0;
  const len = rawHtmlOrText.length;

  while (i < len) {
    const ch = rawHtmlOrText[i];
    if (ch !== '<') {
      out.push(ch);
      i += 1;
      continue;
    }

    if (lower.startsWith('<script', i) && (i + 7 >= len || /[\s/>]/.test(lower[i + 7]))) {
      let closeIdx = lower.indexOf('</script', i + 7);
      if (closeIdx === -1) break;
      const gtIdx = lower.indexOf('>', closeIdx + 8);
      i = gtIdx === -1 ? len : gtIdx + 1;
      out.push(' ');
      continue;
    }

    if (lower.startsWith('<style', i) && (i + 6 >= len || /[\s/>]/.test(lower[i + 6]))) {
      let closeIdx = lower.indexOf('</style', i + 6);
      if (closeIdx === -1) break;
      const gtIdx = lower.indexOf('>', closeIdx + 7);
      i = gtIdx === -1 ? len : gtIdx + 1;
      out.push(' ');
      continue;
    }

    const gtIdx = rawHtmlOrText.indexOf('>', i + 1);
    if (gtIdx === -1) break;
    i = gtIdx + 1;
    out.push(' ');
  }

  return out.join('').replace(/\s+/g, ' ').trim();
}

function detectPricingEntitlementDrift(rawHtmlOrText, providerId) {
  if (typeof rawHtmlOrText !== 'string' || !rawHtmlOrText.trim()) return null;
  const plain = extractPlainTextFromHtml(rawHtmlOrText);
  if (!plain) return null;
  for (const re of PRICING_DRIFT_FREE_SHUTDOWN_PATTERNS) {
    const match = re.exec(plain);
    if (!match) continue;
    const start = Math.max(0, match.index - 60);
    const end = Math.min(plain.length, match.index + match[0].length + 60);
    const snippet = plain.slice(start, end).trim();
    if (PRICING_DRIFT_NEGATION_RE.test(snippet)) continue;
    return {
      provider: providerId,
      matchedPhrase: match[0],
      snippet,
    };
  }
  return null;
}

const IDENTITY_FAMILY_RULES = [
  {
    canonicalPrefix: /^qwen\//i,
    expectedTokens: /\bqwen\d*/i,
    forbiddenTokens: /\b(?:bge\s*m3|baai|llama|deepseek|mistral|gemma|glm|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^deepseek\//i,
    expectedTokens: /\bdeepseek\b/i,
    forbiddenTokens: /\b(?:qwen\d*|llama|glm|mistral|gemma|gpt|claude|nemotron|bge\s*m3)\b/i,
  },
  {
    canonicalPrefix: /^z-ai\/glm/i,
    expectedTokens: /\bglm\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|mistral|gemma|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^mistralai\//i,
    expectedTokens: /\b(?:mistral|devstral|codestral|pixtral|ministral)\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|gemma|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^meta(?:-llama)?\//i,
    expectedTokens: /\b(?:llama|muse)\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|glm|mistral|gemma|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^google\/gemma/i,
    expectedTokens: /\bgemma\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|mistral|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^google\/gemini/i,
    expectedTokens: /\bgemini\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|mistral|gpt|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^openai\/gpt/i,
    expectedTokens: /\bgpt\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|mistral|gemma|claude|nemotron)\b/i,
  },
  {
    canonicalPrefix: /^nvidia\/nemotron/i,
    expectedTokens: /\bnemotron\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|mistral|gemma|gpt|claude)\b/i,
  },
  {
    canonicalPrefix: /^moonshotai\/kimi/i,
    expectedTokens: /\bkimi\b/i,
    forbiddenTokens: /\b(?:qwen\d*|deepseek|llama|glm|mistral|gemma|gpt|claude|nemotron)\b/i,
  },
];

function detectModelIdentityMismatches(allModels = [], mediaModels = []) {
  const mismatches = [];
  for (const model of [...allModels, ...mediaModels]) {
    const rule = IDENTITY_FAMILY_RULES.find((r) => r.canonicalPrefix.test(model.id));
    for (const route of model.routes ?? []) {
      const upstream = String(route.upstreamModelId ?? '');
      // Check known vision/VL vs text-only downgrade mismatches (e.g. nemotron-3.5-super-vl -> nemotron-3-super-120b)
      if (/nemotron-3\.5-super-vl/i.test(model.id) && !/vl|3\.5/i.test(upstream)) {
        mismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          upstreamModelId: upstream,
          reason: 'vision-to-text-family-mismatch',
        });
        continue;
      }
      if (!rule) continue;
      const normalized = upstream.replace(/[-_./:]+/g, ' ');
      if (rule.forbiddenTokens.test(normalized) && !rule.expectedTokens.test(normalized)) {
        mismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          upstreamModelId: upstream,
          reason: 'cross-family-upstream-mismatch',
        });
      }
    }
  }
  return mismatches;
}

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
    filterFree: (_row, id) => /(?:^|[:/-])free$/i.test(id),
  },
  llmtr: {
    strategy: 'public-openai',
    modelsUrl: 'https://llmtr.com/v1/models',
    envVars: ['LLMTR_API_KEY'],
    filterFree: (row, id) => /(?:^|[:/-])free$/i.test(id) || (extractRowPricingFields(row)?.isFree === true),
  },
  routeway: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.routeway.ai/v1/models',
    envVars: ['ROUTEWAY_API_KEY'],
    filterFree: (_row, id) => /(?:^|[:/-])free$/i.test(id),
  },
  groq: {
    strategy: 'openai-keyed-or-probe',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    pricingUrl: 'https://console.groq.com/docs/rate-limits',
    envVars: ['GROQ_API_KEY', 'BYOK_GROQ_API_KEY'],
    filterSuggestion: (id) => !id.includes('whisper'),
  },
  'google-ai-studio': {
    strategy: 'google-ai-studio',
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    envVars: ['GOOGLE_AI_STUDIO_API_KEY', 'GEMINI_API_KEY', 'BYOK_GOOGLE_AI_STUDIO_API_KEY'],
  },
  'cloudflare-workers-ai': {
    strategy: 'cloudflare-workers-ai',
    pricingUrl: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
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
    filterSuggestion: (id) => /(?:^|[:/-])free$/i.test(id),
  },
  clod: {
    strategy: 'openai-keyed-or-probe',
    envVars: ['CLOD_API_KEY', 'BYOK_CLOD_API_KEY'],
    filterSuggestion: (id) => /(?:^|[:/-])free$/i.test(id),
  },
  freeinference: {
    strategy: 'account-quota-openai',
    modelsUrl: 'https://freeinference.org/v1/models',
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
    strategy: 'account-quota-openai',
    modelsUrl: 'https://api-inference.modelscope.cn/v1/models',
    envVars: ['MODELSCOPE_API_KEY', 'BYOK_MODELSCOPE_API_KEY'],
    filterSuggestion: (id) => !id.endsWith(':auto'),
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
    strategy: 'account-quota-openai',
    modelsUrl: 'https://api.munito.ai/inference/v1/models',
    envVars: ['MUNITO_API_KEY', 'BYOK_MUNITO_API_KEY'],
    filterSuggestion: (id) => !/^munito\/ocr-/i.test(id),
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
    strategy: 'account-quota-openai',
    modelsUrl: 'https://proxy.gonkabroker.com/v1/models',
    envVars: ['GONKA_API_KEY', 'BYOK_GONKA_API_KEY'],
  },
  runcrate: {
    strategy: 'account-quota-openai',
    modelsUrl: 'https://api.runcrate.ai/v1/models',
    envVars: ['RUNCRATE_API_KEY', 'BYOK_RUNCRATE_API_KEY'],
  },
  inpherio: {
    strategy: 'inpherio',
    marketplaceUrl: 'https://inpherio.co.uk/api/public/marketplace',
    modelsUrl: 'https://inpherio.co.uk/v1/models',
    envVars: ['INPHERIO_API_KEY', 'BYOK_INPHERIO_API_KEY'],
  },
  siliconflow: {
    strategy: 'openai-keyed-or-probe',
    modelsUrl: 'https://api.siliconflow.cn/v1/models',
    envVars: ['SILICONFLOW_API_KEY', 'BYOK_SILICONFLOW_API_KEY'],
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
    strategy: 'public-openai',
    modelsUrl: 'https://api.plugsky.com/v1/models',
    envVars: ['PLUGSKY_API_KEY', 'BYOK_PLUGSKY_API_KEY'],
    filterFree: (row) => String(row?.tier ?? '').toLowerCase() === 'free',
  },
  malibu: {
    strategy: 'public-openai',
    modelsUrl: 'https://api.malibu.tech/v1/models',
    envVars: ['MALIBU_API_KEY', 'BYOK_MALIBU_API_KEY'],
    filterFree: (_row, id) => /(?:^|[:/-])free$/i.test(id),
  },
  synap402: {
    strategy: 'account-quota-openai',
    modelsUrl: 'https://synap402.com/v1/models',
    envVars: ['SYNAP402_API_KEY', 'BYOK_SYNAP402_API_KEY'],
    filterFree: (row, id) =>
      String(row?.pricing?.basis ?? '').toLowerCase() === 'engine' && !/^(?:synap-|team-)/i.test(id),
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
  'ocr-space': {
    strategy: 'media-keyed-or-probe',
    pricingUrl: 'https://ocr.space/ocrapi',
    envVars: ['OCR_SPACE_API_KEY', 'BYOK_OCR_SPACE_API_KEY'],
  },
  openalex: {
    strategy: 'media-keyed-or-probe',
    pricingUrl: 'https://developers.openalex.org/guides/rate-limits-and-authentication',
    envVars: ['OPENALEX_API_KEY', 'BYOK_OPENALEX_API_KEY'],
  },
  tavily: {
    strategy: 'media-keyed-or-probe',
    pricingUrl: 'https://docs.tavily.com/documentation/api-credits',
    envVars: ['TAVILY_API_KEY', 'BYOK_TAVILY_API_KEY'],
  },
};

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
      ...init.headers,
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

function extractRowCreatedIso(row) {
  if (!row || typeof row !== 'object') return null;
  if (typeof row.publish_time === 'string' && /^\d{4}-\d{2}-\d{2}/.test(row.publish_time)) {
    return row.publish_time.slice(0, 10);
  }
  const raw = row.created ?? row.created_at ?? null;
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  // Normalize ms vs seconds epoch timestamps
  const ms = num > 1e12 ? num : num * 1000;
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 2020 || date.getUTCFullYear() > 2100) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

function extractRowContextLength(row) {
  if (!row || typeof row !== 'object') return 0;
  const val =
    row.context_length ??
    row.capabilities?.context_length ??
    row.capabilities?.max_context_tokens ??
    row.engine_context_window ??
    row.top_provider?.context_length ??
    0;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function sortCandidateModels(models) {
  return [...models].sort(
    (a, b) =>
      (b.created ?? '').localeCompare(a.created ?? '') ||
      (b.contextLength ?? 0) - (a.contextLength ?? 0) ||
      a.id.localeCompare(b.id),
  );
}

function extractRowPricingFields(row) {
  if (!row || typeof row !== 'object') return null;

  const parsed = extractPrimaryPrices(row);
  // A free label or a zero first price can coexist with an explicit charge in
  // a different field. Never suggest the row or hide that change on a tracked route.
  if (parsed?.isFree !== false && hasPaidPricing(row)) {
    return { isFree: false, promptPrice: null, completionPrice: null };
  }
  return parsed;
}

function extractPrimaryPrices(row) {
  // Explicit tier tagging (e.g. Plugsky: tier: "free" | "paid")
  if (typeof row.tier === 'string') {
    const tier = row.tier.trim().toLowerCase();
    if (tier === 'free') {
      return { isFree: true, promptPrice: '0', completionPrice: '0' };
    }
    if (tier === 'paid' || tier === 'premium' || tier === 'pro') {
      const p = row.pricing && typeof row.pricing === 'object' ? row.pricing : {};
      return {
        isFree: false,
        promptPrice: unwrapPriceValue(p.prompt ?? p.prompt_per_million ?? tier),
        completionPrice: unwrapPriceValue(p.completion ?? p.completion_per_million ?? tier),
      };
    }
  }

  // Handle array-based tiered pricing (e.g. Requesty: pricing: [{ input_price, output_price }])
  if (Array.isArray(row.pricing) && row.pricing.length > 0) {
    const first = row.pricing[0];
    const allZero = row.pricing.every((tier) => {
      if (typeof tier === 'number' || typeof tier === 'string') return isZeroPrice(tier);
      if (!tier || typeof tier !== 'object') return false;
      const inp = tier.input_price ?? tier.prompt ?? tier.input ?? 0;
      const out = tier.output_price ?? tier.completion ?? tier.output ?? 0;
      const req = tier.request ?? 0;
      return isZeroPrice(inp) && isZeroPrice(out) && isZeroPrice(req);
    });
    return {
      isFree: allZero,
      promptPrice: unwrapPriceValue(first?.input_price ?? first?.prompt ?? first?.input ?? null),
      completionPrice: unwrapPriceValue(first?.output_price ?? first?.completion ?? first?.output ?? null),
    };
  }

  // Handle ZenMux-style `pricings: { prompt: [{ value }], completion: [{ value }] }`
  if (row.pricings && typeof row.pricings === 'object' && !Array.isArray(row.pricings)) {
    const promptArr = Array.isArray(row.pricings.prompt) ? row.pricings.prompt : [];
    const compArr = Array.isArray(row.pricings.completion) ? row.pricings.completion : [];
    if (promptArr.length > 0 || compArr.length > 0) {
      const promptOk = promptArr.every((p) => isZeroPrice(p?.value ?? 0));
      const compOk = compArr.every((p) => isZeroPrice(p?.value ?? 0));
      return {
        isFree: promptOk && compOk,
        promptPrice: unwrapPriceValue(promptArr[0]?.value ?? null),
        completionPrice: unwrapPriceValue(compArr[0]?.value ?? null),
      };
    }
  }

  // Handle object-based pricing (e.g. OpenRouter / Kilo / Synap402)
  if (row.pricing && typeof row.pricing === 'object' && !Array.isArray(row.pricing)) {
    const pricing = row.pricing;
    const promptVal = pricing.prompt ?? pricing.prompt_per_million ?? pricing.input ?? pricing.input_price ?? 0;
    const completionVal =
      pricing.completion ?? pricing.completion_per_million ?? pricing.output ?? pricing.output_price ?? 0;
    const promptOk = isZeroPrice(promptVal);
    const completionOk = isZeroPrice(completionVal);
    const reqOk =
      pricing.request === undefined || pricing.request === null || isZeroPrice(pricing.request);
    return {
      isFree: promptOk && completionOk && reqOk,
      promptPrice: unwrapPriceValue(
        pricing.prompt ?? pricing.prompt_per_million ?? pricing.input ?? pricing.input_price ?? null,
      ),
      completionPrice: unwrapPriceValue(
        pricing.completion ?? pricing.completion_per_million ?? pricing.output ?? pricing.output_price ?? null,
      ),
    };
  }

  // Handle top-level input_price / output_price / input_cost / output_cost
  if (
    'input_price' in row ||
    'output_price' in row ||
    'prompt_price' in row ||
    'completion_price' in row ||
    'input_cost' in row ||
    'output_cost' in row
  ) {
    const inp = row.input_price ?? row.prompt_price ?? row.input_cost ?? 0;
    const out = row.output_price ?? row.completion_price ?? row.output_cost ?? 0;
    return {
      isFree: isZeroPrice(inp) && isZeroPrice(out),
      promptPrice: unwrapPriceValue(inp),
      completionPrice: unwrapPriceValue(out),
    };
  }

  return null;
}

function isFreeCandidateRow(row) {
  if (!row || typeof row !== 'object') return true;
  const parsed = extractRowPricingFields(row);
  if (parsed !== null) return parsed.isFree;
  return true;
}

function detectPaidFlipsFromRows(existingRoutes, byId) {
  const paidFlips = [];
  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row || typeof row !== 'object') continue;
    const parsed = extractRowPricingFields(row);
    if (parsed !== null && !parsed.isFree) {
      paidFlips.push({
        ...route,
        promptPrice: parsed.promptPrice,
        completionPrice: parsed.completionPrice,
        source: 'catalog-pricing',
      });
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

  // Host reachability cannot establish that the signup or documentation page exists.
  const url = providerMeta.signupUrl;
  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET', redirect: 'follow',
      headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
    });
    if (res.ok) return { kind: 'alive', mode: 'docs-health-probe', httpStatus: res.status, probeUrl: url };
    const reason = res.status === 401 || res.status === 403 ? 'permission denied' :
      res.status === 404 || res.status === 410 ? 'missing signup/docs page' : 'unavailable';
    return { kind: 'unreachable', error: `${reason} (HTTP ${res.status}) at ${url}` };
  } catch (err) {
    return { kind: 'unreachable', error: err instanceof Error ? err.message : String(err) };
  }
}

export function validReleaseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function strictPolicyBlock(route, inventory) {
  if (route.provider === 'openrouter') {
    // Paid variants, offline endpoints and Safety Retention do not qualify.
    if (!inventory) return 'inventory-unavailable';
    const eligible = inventory.some((row) => row?.model_id === route.upstreamModelId &&
      row.safety_retention === false && row.status === 0);
    // Public inventory cannot attest a user's guardrails or BYOK exceptions.
    return eligible ? 'account-policy-unverified' : 'no-live-strict-endpoint';
  }
  return route.provider === 'groq' ? 'organization-opt-in-required' : null;
}

export function reconcileZdr(route, inventory, providerPolicy) {
  const block = strictPolicyBlock(route, inventory);
  if (block) return route.privacyPolicy === 'zdr' ? block : null;
  if (route.privacyPolicy === 'zdr' && !STRICT_ZDR_PROVIDER_ALLOWLIST.has(route.provider)) {
    return 'not-in-strict-zdr-allowlist';
  }
  return providerPolicy && route.privacyPolicy !== providerPolicy ? providerPolicy : null;
}

export async function loadCurrentCatalog() {
  const modelsModPath = path.join(ROOT, 'packages/shared/dist/models.js');
  const mediaModPath = path.join(ROOT, 'packages/shared/dist/media-models.js');
  const modelsMod = await import(pathToFileURL(modelsModPath).href);
  const mediaMod = await import(pathToFileURL(mediaModPath).href);
  const routesByProvider = new Map();
  const zdrMismatches = [];
  const schemaIssues = [];
  const excludedZdrRoutes = [];
  const identityMismatches = detectModelIdentityMismatches(
    modelsMod.ALL_MODELS,
    mediaMod.MEDIA_MODELS,
  );
  for (const providerMeta of modelsMod.PROVIDER_LIST ?? []) {
    if (
      providerMeta.privacyPolicy === 'zdr' &&
      !STRICT_ZDR_PROVIDER_ALLOWLIST.has(providerMeta.id)
    ) {
      zdrMismatches.push({
        wiresealId: `provider:${providerMeta.id}`,
        provider: providerMeta.id,
        routePolicy: providerMeta.privacyPolicy,
        providerPolicy: 'not-in-strict-zdr-allowlist',
      });
    }
  }
  let inventory = null;
  try {
    const { data } = await fetchJson('https://openrouter.ai/api/v1/endpoints/zdr');
    if (!Array.isArray(data) || !data.length) throw new Error('Empty ZDR inventory');
    inventory = data;
  } catch {
    schemaIssues.push('OpenRouter ZDR inventory unavailable. Cannot verify endpoint policy.');
  }

  function auditPolicy(wiresealId, route) {
    const { provider, upstreamModelId, privacyPolicy: routePolicy } = route;
    const providerPolicy = reconcileZdr(route, inventory, modelsMod.PROVIDER_METADATA?.[provider]?.privacyPolicy);
    if (providerPolicy) {
      zdrMismatches.push({ wiresealId, provider, routePolicy, providerPolicy });
    } else {
      const reason = strictPolicyBlock(route, inventory);
      if (reason) excludedZdrRoutes.push({ wiresealId, provider, upstreamModelId, reason });
    }
  }

  if (typeof modelsMod.ALL_MODELS !== 'undefined') {
    modelsMod.ALL_MODELS.forEach((model, index) => {
      if (model.popularityRank !== index + 1) {
        schemaIssues.push(`Invalid popularityRank for ${model.id} (expected ${index + 1})`);
      }
    });
  }

  for (const model of modelsMod.ALL_MODELS) {
    if (!validReleaseDate(model.releasedAt)) {
      schemaIssues.push(`Invalid release date in ALL_MODELS: ${model.id} (${model.releasedAt ?? 'missing'})`);
    }
    for (const route of model.routes) {
      if (BANNED_PROVIDER_SET.has(route.provider)) {
        schemaIssues.push(`Banned provider route in ALL_MODELS: ${model.id} -> ${route.provider}`);
      }
      if (route.requiresUserCredential !== true) {
        schemaIssues.push(`Route missing requiresUserCredential=true: ${model.id} -> ${route.provider}`);
      }
      auditPolicy(model.id, route);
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
      if (BANNED_PROVIDER_SET.has(route.provider)) {
        schemaIssues.push(`Banned provider route in MEDIA_MODELS: ${model.id} -> ${route.provider}`);
      }
      auditPolicy(model.id, route);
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
    providerMetadata: modelsMod.PROVIDER_METADATA,
    allModels: modelsMod.ALL_MODELS,
    routesByProvider,
    zdrMismatches,
    excludedZdrRoutes,
    identityMismatches,
    schemaIssues,
  };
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
      // OpenRouter serves /v1/decisions models without a public /decisions/models catalog endpoint
      if (route.kind === 'decision') continue;
      retired.push(route);
      continue;
    }
    const pricing = row?.pricing && typeof row.pricing === 'object' ? row.pricing : null;
    const isMediaRoute = route.kind !== 'llm';
    const routeIsFree = isMediaRoute
      ? Boolean(
          pricing && !hasPaidPricing(row) &&
            isZeroPrice(pricing.prompt) &&
            isZeroPrice(pricing.completion ?? 0) &&
            (pricing.request === undefined || pricing.request === null || isZeroPrice(pricing.request)),
        )
      : isOpenRouterFreeRow(row);
    if (!routeIsFree) {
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
  const paidFlips = [];
  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row) continue;
    if (!isKiloFreeRow(row)) {
      paidFlips.push({
        ...route,
        promptPrice: row?.pricing?.prompt ?? (row?.isFree === false ? 'isFree=false' : null),
        completionPrice: row?.pricing?.completion ?? null,
        requestPrice: row?.pricing?.request ?? null,
        source: 'kilo-catalog-pricing',
      });
    }
  }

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
      created: row?.created ? new Date(Number(row.created) * 1000).toISOString().slice(0, 10) : null,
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
  return diffBlockRunRows(await fetchJson('https://blockrun.ai/api/v1/models'), existingRoutes);
}

export function diffBlockRunRows(payload, existingRoutes) {
  if (!Array.isArray(payload?.data) || (payload.data.length && !hasCatalogModelRows(payload))) {
    throw new Error('Unrecognized BlockRun catalog');
  }
  const rows = payload.data;
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set(extractLiveBlockRunFreeIds(payload));

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const paidFlips = [];
  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row) continue;
    // Availability affects discovery only. A temporarily disabled free SKU is still free.
    if (!isBlockRunFreeRow(row)) {
      paidFlips.push({
        ...route,
        promptPrice: row?.pricing?.input ?? row?.billing_mode ?? null,
        completionPrice: row?.pricing?.output ?? null,
        source: `blockrun-billing-mode:${String(row?.billing_mode ?? 'unknown')}`,
      });
    }
  }
  const newModels = [...liveFreeIds]
    .filter((id) => !existingSet.has(id) && !isNoisySuggestion(id))
    .map((id) => {
      const row = byId.get(id);
      return {
        id,
        name: String(row?.name ?? id),
        contextLength: Number(row?.context_length ?? 0),
        created: row?.created ? new Date(Number(row.created) * 1000).toISOString().slice(0, 10) : null,
      };
    });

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

async function scanAccountQuotaCatalog(providerMeta, cfg, existingRoutes, syntheticPaidFlip) {
  const modelsUrl = cfg.modelsUrl ?? `${providerMeta.inferenceBaseUrl.replace(/\/+$/, '')}/models`;
  const envKey = readFirstEnv(cfg.envVars);
  const headers = envKey ? { Authorization: `Bearer ${envKey.value}` } : {};
  const payload = await fetchJson(modelsUrl, headers);
  const rows = extractRowsFromCatalogPayload(payload);
  const byId = new Map(rows.map((r) => [extractModelId(r), r]));
  const liveIds =
    providerMeta.id === 'runcrate'
      ? extractLiveRuncrateFreeIds(payload)
      : rows
          .filter((r) => {
            const id = extractModelId(r).trim();
            if (!id) return false;
            return !cfg.filterFree || cfg.filterFree(r, id);
          })
          .map((r) => extractModelId(r).trim())
          .filter(Boolean);
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));

  // Account-quota providers (Runcrate weekly GitHub quota, Harvard FreeInference daily quota,
  // Gonka monthly quota, Munito EU ZDR daily quota, Synap402 US ZDR engine daily quota, ModelScope 2K RPD)
  // expose reference prices in /v1/models; only missing/retired routes or real HTTP 402 / billing
  // errors on synthetic probes indicate loss of free access.
  const paidFlips = [];
  if (syntheticPaidFlip && envKey) {
    paidFlips.push(...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes)));
  }

  const newModels = sortCandidateModels(
    liveIds
      .filter(
        (id) =>
          !existingSet.has(id) &&
          !isNoisySuggestion(id) &&
          (!cfg.filterSuggestion || cfg.filterSuggestion(id)),
      )
      .map((id) => {
        const row = byId.get(id);
        return {
          id,
          name: String(row?.name ?? row?.display_name ?? id),
          contextLength: extractRowContextLength(row),
          created: extractRowCreatedIso(row),
        };
      }),
  );

  return {
    provider: providerMeta.id,
    mode: 'public-catalog-free-workspace',
    ok: true,
    httpStatus: 200,
    liveFreeCount: liveIds.length,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanInpherio(providerMeta, existingRoutes, syntheticPaidFlip) {
  const [marketplace, modelsPayload] = await Promise.all([
    fetchJson('https://inpherio.co.uk/api/public/marketplace').catch(() => null),
    fetchJson('https://inpherio.co.uk/v1/models').catch(() => null),
  ]);
  const marketRows = Array.isArray(marketplace) ? marketplace : [];
  const modelRows = extractRowsFromCatalogPayload(modelsPayload);
  const modelById = new Map(modelRows.map((r) => [extractModelId(r), r]));

  if (marketRows.length === 0) {
    const probe = await probePublicReachability(providerMeta, 'https://inpherio.co.uk/v1/models');
    return {
      provider: 'inpherio',
      mode: probe.kind === 'alive' ? probe.mode : 'unreachable',
      ok: probe.kind === 'alive',
      httpStatus: probe.httpStatus ?? null,
      error: probe.error,
      liveFreeCount: modelRows.length || null,
      trackedCount: existingRoutes.length,
      newModels: [],
      retired: [],
      paidFlips: [],
    };
  }

  const marketById = new Map(marketRows.map((r) => [String(r?.model_id ?? r?.id ?? ''), r]));
  const trulyFreeRows = marketRows.filter(
    (r) => r && r.type === 'llm' && r.free_tier && r.free_tier.credit_only === false,
  );
  const liveFreeIds = new Set(
    trulyFreeRows.map((r) => String(r.model_id ?? r.id ?? '')).filter(Boolean),
  );
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));

  const retired = [];
  const paidFlips = [];
  for (const route of existingRoutes) {
    const mRow = marketById.get(route.upstreamModelId);
    if (!mRow && !modelById.has(route.upstreamModelId)) {
      retired.push(route);
      continue;
    }
    if (mRow && (!mRow.free_tier || mRow.free_tier.credit_only === true)) {
      paidFlips.push({
        ...route,
        promptPrice: mRow.free_tier?.credit_only ? 'Free-with-credit-only' : 'No free_tier',
        completionPrice: null,
        source: 'inpherio-marketplace',
      });
    }
  }

  const envKey = readFirstEnv(PROVIDER_SCAN_CONFIG.inpherio.envVars);
  if (syntheticPaidFlip && envKey) {
    paidFlips.push(
      ...(await runOptionalSyntheticPaidFlipCheck(providerMeta, envKey.value, existingRoutes, {
        'X-Inpherio-Free-Only': '1',
      })),
    );
  }

  const newModels = [...liveFreeIds]
    .filter((id) => !existingSet.has(id) && !isNoisySuggestion(id))
    .map((id) => {
      const mInfo = modelById.get(id);
      return {
        id,
        name: id,
        contextLength: Number(mInfo?.context_length ?? 0),
        created: null,
      };
    });

  return {
    provider: 'inpherio',
    mode: 'public-marketplace-free-tier',
    ok: true,
    httpStatus: 200,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

const SEPARATE_MEDIA_ENDPOINT_PROVIDERS = new Set(['nvidia-nim', 'clod']);

function diffGenericRows(providerId, mode, rows, existingRoutes, filterSuggestion, filterFree) {
  const byId = new Map(rows.map((r) => [extractModelId(r).trim(), r]));
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId.trim()));
  const retired = existingRoutes.filter((r) => {
    // Providers like NVIDIA NIM (ai.api.nvidia.com/v1/genai|cv|retrieval) and CLoD host
    // non-LLM media routes outside their chat /v1/models listing.
    if (SEPARATE_MEDIA_ENDPOINT_PROVIDERS.has(providerId) && r.kind !== 'llm') {
      return false;
    }
    return !byId.has(r.upstreamModelId.trim());
  });
  const paidFlips = detectPaidFlipsFromRows(existingRoutes, byId);
  const freeRows = rows.filter((r) => {
    const id = extractModelId(r).trim();
    if (!id || !isFreeCandidateRow(r)) return false;
    if (providerId === 'requesty' && !extractLiveRequestyFreeIds({ data: [r] }).length) return false;
    return !filterFree || filterFree(r, id);
  });
  const newModels = sortCandidateModels(
    freeRows
      .map((r) => ({ id: extractModelId(r).trim(), row: r }))
      .filter(
        ({ id }) =>
          id &&
          !existingSet.has(id) &&
          !isNoisySuggestion(id) &&
          (!filterSuggestion || filterSuggestion(id)),
      )
      .map(({ id, row }) => ({
        id,
        name: String(row?.name ?? row?.display_name ?? id),
        contextLength: extractRowContextLength(row),
        created: extractRowCreatedIso(row),
      })),
  );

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

async function probePricingEntitlementDrift(providerMeta, cfg) {
  const targetUrl = cfg?.pricingUrl ?? cfg?.entitlementUrl ?? null;
  if (!targetUrl) return null;
  try {
    const res = await fetchWithTimeout(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
    });
    if (!res.ok) return null;
    const text = (await res.text()).slice(0, 250_000);
    const drift = detectPricingEntitlementDrift(text, providerMeta.id);
    if (!drift) return null;
    return { ...drift, url: targetUrl };
  } catch {
    return null;
  }
}

async function scanProvider(providerMeta, existingRoutes, syntheticPaidFlip) {
  const cfg = PROVIDER_SCAN_CONFIG[providerMeta.id] ?? {
    strategy: 'openai-keyed-or-probe',
    envVars: [`${providerMeta.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`],
  };
  const result = await scanProviderCore(providerMeta, cfg, existingRoutes, syntheticPaidFlip);
  const pricingDrift = await probePricingEntitlementDrift(providerMeta, cfg);
  if (pricingDrift) {
    result.pricingDrift = pricingDrift;
    result.paidFlips = [
      ...(result.paidFlips ?? []),
      {
        wiresealId: `provider:${providerMeta.id}`,
        upstreamModelId: pricingDrift.url,
        promptPrice: 'pricing-entitlement-drift',
        completionPrice: pricingDrift.matchedPhrase,
        source: 'pricing-entitlement-drift',
      },
    ];
  }
  return result;
}

async function scanProviderCore(providerMeta, cfg, existingRoutes, syntheticPaidFlip) {

  if (BANNED_PROVIDER_SET.has(providerMeta.id) || STARTER_CREDIT_DOMAIN_RE.test(providerMeta.inferenceBaseUrl)) {
    return {
      provider: providerMeta.id,
      mode: 'banned-excluded',
      ok: false,
      error: `Provider ${providerMeta.id} is banned or matches starter-credit domain guardrail.`,
      liveFreeCount: 0,
      trackedCount: existingRoutes.length,
      newModels: [],
      retired: [],
      paidFlips: [],
    };
  }

  if (cfg.strategy === 'openrouter') {
    return scanOpenRouter(providerMeta, existingRoutes, syntheticPaidFlip);
  }
  if (cfg.strategy === 'kilo-gateway') {
    return scanKiloGateway(providerMeta, existingRoutes, syntheticPaidFlip);
  }
  if (cfg.strategy === 'blockrun') {
    return scanBlockRun(existingRoutes);
  }
  if (cfg.strategy === 'account-quota-openai') {
    return scanAccountQuotaCatalog(providerMeta, cfg, existingRoutes, syntheticPaidFlip);
  }
  if (cfg.strategy === 'inpherio') {
    return scanInpherio(providerMeta, existingRoutes, syntheticPaidFlip);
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
      cfg.filterFree,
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
        cfg.filterFree,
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
      cfg.filterFree,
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
  const results = Array.from({ length: items.length });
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
    `- **Pricing/entitlement drifts:** ${summary.pricingDrifts?.length ?? 0}`,
    `- **Retired upstream routes:** ${summary.totals.retired}`,
    `- **Unreachable providers:** ${summary.totals.unreachable}`,
    `- **ZDR policy mismatches:** ${summary.zdrMismatches?.length ?? 0}`,
    `- **Model-identity mismatches:** ${summary.identityMismatches?.length ?? 0}`,
    `- **Schema audit issues:** ${summary.schemaIssues?.length ?? 0}`,
    `- **Candidate new free models:** ${summary.totals.newModels}`,
    ...(summary.verifyCandidatesEnabled
      ? [`- **Stage 2 verified candidates:** ${summary.totals.verifiedCandidates ?? 0} (rejected=${summary.totals.rejectedCandidates ?? 0})`]
      : []),
    ...(summary.applyResult
      ? [`- **Stage 4 --apply result:** ${summary.applyResult.status} (applied=${summary.applyResult.appliedCount})`]
      : []),
    '',
  ];

  if (summary.schemaIssues?.length) {
    lines.push('## Schema audit issues', '', ...summary.schemaIssues.map((issue) => '- ' + issue), '');
  }

  if (summary.excludedZdrRoutes?.length) {
    lines.push('## Routes excluded from strict ZDR', '',
      ...summary.excludedZdrRoutes.map(({ wiresealId, provider, reason }) =>
        `- ${wiresealId} (${provider}) — ${reason}`), '');
  }

  if (Array.isArray(summary.identityMismatches) && summary.identityMismatches.length > 0) {
    lines.push(
      '## Model-Identity Mismatch Alerts',
      '',
      '| Wireseal ID | Provider | Upstream Model ID | Reason |',
      '| :--- | :--- | :--- | :--- |',
      ...summary.identityMismatches.map(
        (m) => `| \`${m.wiresealId}\` | \`${m.provider}\` | \`${m.upstreamModelId}\` | \`${m.reason}\` |`,
      ),
      '',
    );
  }

  if (Array.isArray(summary.pricingDrifts) && summary.pricingDrifts.length > 0) {
    lines.push(
      '## Pricing & Entitlement Drift Alerts',
      '',
      '| Provider | URL | Matched Signal |',
      '| :--- | :--- | :--- |',
      ...summary.pricingDrifts.map(
        (d) => `| \`${d.provider}\` | ${d.url ?? '—'} | ${d.matchedPhrase} |`,
      ),
      '',
    );
  }

  if (summary.totals?.unreachable > 0) {
    lines.push(
      '## Partial Coverage Warning',
      '',
      `${summary.totals.unreachable} provider(s) were unreachable during this scan; automatic issue closure is suppressed until coverage recovers.`,
      '',
    );
  }

  if (Array.isArray(summary.zdrMismatches) && summary.zdrMismatches.length > 0) {
    lines.push(
      '## ZDR Policy Parity Warnings',
      '',
      '| Wireseal ID | Provider | Route Policy | Policy Evidence |',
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

  if (Array.isArray(summary.missingRoutesForExistingModels) && summary.missingRoutesForExistingModels.length > 0) {
    lines.push(
      '## Missing Free Routes on Existing Wireseal Models',
      '',
      '| Wireseal Model | Provider | Upstream Model ID | Context | Created |',
      '| :--- | :--- | :--- | :---: | :---: |',
      ...summary.missingRoutesForExistingModels.slice(0, 40).map(
        (item) =>
          `| \`${item.wiresealModelId}\` | \`${item.provider}\` | \`${item.upstreamModelId}\` | ${item.contextLength ? `${Math.round(item.contextLength / 1000)}K` : '—'} | ${item.created ?? '—'} |`,
      ),
      '',
    );
  }

  if (Array.isArray(summary.brandNewModels) && summary.brandNewModels.length > 0) {
    lines.push(
      '## Brand-New Unmapped Free Models (Newest First)',
      '',
      '| Normalized Key | Providers | Sample Upstream IDs | Max Context | Latest Created |',
      '| :--- | :---: | :--- | :---: | :---: |',
      ...summary.brandNewModels.slice(0, 40).map(
        (item) =>
          `| \`${item.normalizedKey}\` | ${item.providers.length} (${item.providers.join(', ')}) | ${item.samples.slice(0, 3).map((s) => `\`${s.provider}:${s.id}\``).join(', ')} | ${item.maxContextLength ? `${Math.round(item.maxContextLength / 1000)}K` : '—'} | ${item.latestCreated ?? '—'} |`,
      ),
      '',
    );
  }

  const newRows = summary.results.flatMap((r) =>
    r.newModels
      .slice(0, 35)
      .map(
        (item) =>
          `| \`${r.provider}\` | \`${item.id}\` | ${item.contextLength ? `${Math.round(item.contextLength / 1000)}K` : '—'} | ${item.created ?? '—'} |`,
      ),
  );
  if (newRows.length > 0) {
    lines.push(
      '## Candidate New Free Models (Per Provider, Newest First)',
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

function normalizeModelTokenSet(rawId) {
  const cleaned = String(rawId ?? '')
    .trim()
    .toLowerCase()
    .replace(/(?::|-)free$/i, '')
    .replace(/^[^/]+\//, '')
    .replace(/[-_.]?(?:fp8|bf16|instruct|chat|it|preview)$/gi, '');
  return cleaned.replace(/[^a-z0-9]/g, '');
}

export function isSilentModelSwap(requestedId, returnedModel) {
  if (!returnedModel || typeof returnedModel !== 'string') return false;
  const reqNorm = normalizeModelTokenSet(requestedId);
  const retNorm = normalizeModelTokenSet(returnedModel);
  if (!reqNorm || !retNorm) return false;
  if (reqNorm === retNorm) return false;
  // Exact containment with matching core size/version digits (e.g. nemotron-3.5-lightning vs nemotron-3-nano-omni)
  if (retNorm.includes(reqNorm) || reqNorm.includes(retNorm)) return false;
  return true;
}

async function verifyCandidateE2E(providerMeta, candidate, envKey) {
  const providerId = providerMeta.id;
  const isZeroSignup =
    providerId === 'kilo-gateway' || providerId === 'blockrun' || providerId === 'aihorde';
  if (!isZeroSignup && !envKey) {
    return { ...candidate, verificationStatus: 'unverified-no-key' };
  }

  const chatUrl = `${providerMeta.inferenceBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (providerId === 'aihorde') {
    headers.Authorization = `Bearer ${envKey?.value || '0000000000'}`;
    headers['Client-Agent'] = 'wireseal-scanner:3.0:https://wireseal.dev';
  } else if (envKey) {
    headers.Authorization = `Bearer ${envKey.value}`;
  }
  if (providerId === 'inpherio') {
    headers['X-Inpherio-Free-Only'] = '1';
  }

  try {
    const res = await fetchWithTimeout(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: candidate.id,
        messages: [{ role: 'user', content: 'Reply with OK' }],
        max_tokens: 16,
        temperature: 0,
      }),
    });

    if (res.status === 402) {
      return { ...candidate, verificationStatus: 'rejected-paid-flip', httpStatus: 402 };
    }
    const rawText = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 403) {
      if (PAID_FLIP_ERROR_RE.test(rawText)) {
        return { ...candidate, verificationStatus: 'rejected-paid-flip', httpStatus: res.status };
      }
    }
    if (!res.ok) {
      return { ...candidate, verificationStatus: 'rejected-http-error', httpStatus: res.status };
    }
    const json = JSON.parse(rawText);
    const content = json?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      return { ...candidate, verificationStatus: 'rejected-empty-output', httpStatus: 200 };
    }
    const returnedModel = typeof json?.model === 'string' ? json.model : null;
    if (returnedModel && isSilentModelSwap(candidate.id, returnedModel)) {
      return {
        ...candidate,
        verificationStatus: 'rejected-silent-swap',
        httpStatus: 200,
        returnedModel,
      };
    }
    return {
      ...candidate,
      verificationStatus: 'verified',
      httpStatus: 200,
      returnedModel: returnedModel ?? candidate.id,
    };
  } catch (err) {
    return {
      ...candidate,
      verificationStatus: 'rejected-http-error',
      error: scrubKnownEnvSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

async function runStage2CandidateVerification(catalog, results) {
  const metaMap = new Map(catalog.providers.map((p) => [p.id, p]));
  // Prioritize Kilo Gateway & BlockRun before volunteer AI Horde fine-tunes
  const priorityOrder = (providerId) =>
    providerId === 'kilo-gateway' ? 0 : providerId === 'blockrun' ? 1 : providerId === 'aihorde' ? 3 : 2;
  const sortedResults = [...results].sort(
    (a, b) => priorityOrder(a.provider) - priorityOrder(b.provider),
  );
  const tasks = [];
  for (const r of sortedResults) {
    const meta = metaMap.get(r.provider);
    if (!meta || !Array.isArray(r.newModels)) continue;
    const cfg = PROVIDER_SCAN_CONFIG[r.provider] ?? { envVars: [] };
    const envKey = readFirstEnv(cfg.envVars);
    for (let i = 0; i < r.newModels.length; i++) {
      if (tasks.length >= MAX_VERIFY_CANDIDATES) {
        r.newModels[i] = { ...r.newModels[i], verificationStatus: 'skipped-cap' };
        continue;
      }
      const cand = r.newModels[i];
      if (
        r.provider === 'kilo-gateway' ||
        r.provider === 'blockrun' ||
        r.provider === 'aihorde' ||
        envKey
      ) {
        tasks.push({ result: r, index: i, meta, cand, envKey });
      } else {
        r.newModels[i] = { ...cand, verificationStatus: 'unverified-no-key' };
      }
    }
  }

  await runPool(tasks, 3, async (task) => {
    task.result.newModels[task.index] = await verifyCandidateE2E(
      task.meta,
      task.cand,
      task.envKey,
    );
  });
}

function findMatchingCanonicalModel(catalog, providerId, upstreamCandidateId) {
  const normCand = normalizeModelTokenSet(upstreamCandidateId);
  if (!normCand) return null;
  for (const model of catalog.allModels) {
    if (model.routes.some((r) => r.provider === providerId)) continue;
    const normModel = normalizeModelTokenSet(model.id);
    if (normModel === normCand) {
      return model;
    }
  }
  return null;
}

function summarizeDiscoveryGaps(catalog, results) {
  const missingRoutesForExistingModels = [];
  const brandNewMap = new Map();
  const knownNormalized = new Set(
    (catalog.allModels ?? []).map((m) => normalizeModelTokenSet(m.id)).filter(Boolean),
  );

  for (const r of results) {
    if (BANNED_PROVIDER_SET.has(r.provider)) continue;
    for (const cand of r.newModels ?? []) {
      const matched = findMatchingCanonicalModel(catalog, r.provider, cand.id);
      if (matched) {
        missingRoutesForExistingModels.push({
          wiresealModelId: matched.id,
          provider: r.provider,
          upstreamModelId: cand.id,
          contextLength: cand.contextLength ?? 0,
          created: cand.created ?? null,
        });
        continue;
      }
      const normKey = normalizeModelTokenSet(cand.id);
      if (!normKey || knownNormalized.has(normKey)) continue;
      let entry = brandNewMap.get(normKey);
      if (!entry) {
        entry = {
          normalizedKey: normKey,
          providers: [],
          samples: [],
          maxContextLength: 0,
          latestCreated: null,
        };
        brandNewMap.set(normKey, entry);
      }
      if (!entry.providers.includes(r.provider)) {
        entry.providers.push(r.provider);
      }
      entry.samples.push({ provider: r.provider, id: cand.id, created: cand.created ?? null });
      if ((cand.contextLength ?? 0) > entry.maxContextLength) {
        entry.maxContextLength = cand.contextLength;
      }
      if (cand.created && (!entry.latestCreated || cand.created > entry.latestCreated)) {
        entry.latestCreated = cand.created;
      }
    }
  }

  missingRoutesForExistingModels.sort(
    (a, b) =>
      a.wiresealModelId.localeCompare(b.wiresealModelId) || a.provider.localeCompare(b.provider),
  );

  const brandNewModels = [...brandNewMap.values()].sort(
    (a, b) =>
      (b.latestCreated ?? '').localeCompare(a.latestCreated ?? '') ||
      b.providers.length - a.providers.length ||
      b.maxContextLength - a.maxContextLength ||
      a.normalizedKey.localeCompare(b.normalizedKey),
  );

  return { missingRoutesForExistingModels, brandNewModels };
}

function collectStage3AdmissibleRoutes(catalog, results) {
  const admissible = [];
  for (const r of results) {
    if (BANNED_PROVIDER_SET.has(r.provider)) continue;
    const providerMeta = catalog.providerMetadata?.[r.provider];
    if (!providerMeta) continue;
    for (const cand of r.newModels ?? []) {
      if (cand.verificationStatus !== 'verified') continue;
      if (cand.created && !validReleaseDate(cand.created)) continue;
      const targetModel = findMatchingCanonicalModel(catalog, r.provider, cand.id);
      if (!targetModel) continue;
      admissible.push({
        wiresealModelId: targetModel.id,
        provider: r.provider,
        upstreamModelId: cand.id,
        privacyPolicy: providerMeta.privacyPolicy,
        complianceGate: providerMeta.complianceGate,
        nextPriority: targetModel.routes.length + 1,
      });
    }
  }
  return admissible;
}

async function applyVerifiedCandidatesWithRollback(admissibleRoutes) {
  if (admissibleRoutes.length === 0) {
    return { status: 'no-op', appliedCount: 0, rolledBack: false };
  }
  const modelsPath = path.join(ROOT, 'packages/shared/src/models.ts');
  const originalSource = await fs.readFile(modelsPath, 'utf8');
  let updatedSource = originalSource;
  let appliedCount = 0;

  for (const item of admissibleRoutes) {
    const modelMarker = `id: '${item.wiresealModelId}',`;
    const modelIdx = updatedSource.indexOf(modelMarker);
    if (modelIdx === -1) continue;
    const routesEndMarker = '\n      ],\n    },';
    const routesEndIdx = updatedSource.indexOf(routesEndMarker, modelIdx);
    if (routesEndIdx === -1) continue;

    const gateLine = item.complianceGate
      ? `\n          complianceGate: '${item.complianceGate}',`
      : '';
    const routeBlock = `\n        {\n          provider: '${item.provider}',\n          upstreamModelId: '${item.upstreamModelId}',\n          zeroKyc: false,\n          requiresUserCredential: true,\n          supportsLogprobs: false,\n          probeTrack: 'track-b-behavioral',\n          privacyPolicy: '${item.privacyPolicy}',${gateLine}\n          priority: ${item.nextPriority},\n        },`;

    updatedSource =
      updatedSource.slice(0, routesEndIdx) + routeBlock + updatedSource.slice(routesEndIdx);
    appliedCount++;
  }

  if (appliedCount === 0) {
    return { status: 'no-op', appliedCount: 0, rolledBack: false };
  }

  await fs.writeFile(modelsPath, updatedSource, 'utf8');
  try {
    await execFileAsync('pnpm', ['--filter', '@wireseal/shared', 'run', 'build'], { cwd: ROOT });
    await execFileAsync('pnpm', ['--filter', '@wireseal/shared', 'test'], { cwd: ROOT });
    await execFileAsync('pnpm', ['run', 'check:oss'], { cwd: ROOT });
    return { status: 'applied', appliedCount, rolledBack: false };
  } catch (err) {
    await fs.writeFile(modelsPath, originalSource, 'utf8');
    await execFileAsync('pnpm', ['--filter', '@wireseal/shared', 'run', 'build'], { cwd: ROOT }).catch(
      () => {},
    );
    return {
      status: 'rolled-back',
      appliedCount: 0,
      rolledBack: true,
      error: scrubKnownEnvSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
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
  const noArtifact = args.has('--no-artifact');
  const applyMode = args.has('--apply');
  const verifyCandidates = args.has('--verify-candidates') || applyMode;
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

  if (verifyCandidates) {
    await runStage2CandidateVerification(catalog, results);
  }

  const admissibleRoutes = collectStage3AdmissibleRoutes(catalog, results);
  const { missingRoutesForExistingModels, brandNewModels } = summarizeDiscoveryGaps(catalog, results);
  let applyResult = null;
  if (applyMode) {
    if (catalog.zdrMismatches.length > 0 || catalog.schemaIssues.length > 0) {
      applyResult = {
        status: 'aborted-audit-failed',
        appliedCount: 0,
        rolledBack: false,
      };
    } else {
      applyResult = await applyVerifiedCandidatesWithRollback(admissibleRoutes);
    }
  }

  const allNewCandidates = results.flatMap((r) => r.newModels ?? []);
  const verifiedCandidatesCount = allNewCandidates.filter(
    (c) => c.verificationStatus === 'verified',
  ).length;
  const rejectedCandidatesCount = allNewCandidates.filter((c) =>
    String(c.verificationStatus ?? '').startsWith('rejected-'),
  ).length;

  const pricingDrifts = results
    .map((r) => r.pricingDrift)
    .filter(Boolean);

  const summary = {
    scannedAt: new Date().toISOString(),
    syntheticPaidFlipEnabled: syntheticPaidFlip,
    verifyCandidatesEnabled: verifyCandidates,
    applyModeEnabled: applyMode,
    catalog: {
      llmCount: catalog.llmCount,
      mediaCount: catalog.mediaCount,
      providerCount: catalog.providerCount,
    },
    zdrMismatches: catalog.zdrMismatches,
    excludedZdrRoutes: catalog.excludedZdrRoutes,
    identityMismatches: catalog.identityMismatches,
    pricingDrifts,
    schemaIssues: catalog.schemaIssues,
    admissibleRouteAdditions: admissibleRoutes,
    missingRoutesForExistingModels,
    brandNewModels,
    ...(applyResult ? { applyResult } : {}),
    totals: {
      providersScanned: results.length,
      providersHealthy: results.filter((r) => r.ok).length,
      unreachable: results.filter((r) => !r.ok).length,
      paidFlips: results.reduce((s, r) => s + r.paidFlips.length, 0),
      retired: results.reduce((s, r) => s + r.retired.length, 0),
      newModels: results.reduce((s, r) => s + r.newModels.length, 0),
      ...(verifyCandidates
        ? {
            verifiedCandidates: verifiedCandidatesCount,
            rejectedCandidates: rejectedCandidatesCount,
          }
        : {}),
    },
    results,
  };

  const jsonOutput = JSON.stringify(summary, null, 2) + '\n';
  const mdOutput = formatMarkdown(summary);
  if (!noArtifact) {
    await fs.mkdir(path.dirname(DEFAULT_ARTIFACT_PATH), { recursive: true });
    await fs.writeFile(DEFAULT_ARTIFACT_PATH, jsonOutput, 'utf8');
  }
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
  if (process.env.GITHUB_ACTIONS === 'true' && shouldHoldScannerIssue(summary)) {
    console.warn(
      '::warning::Incomplete provider coverage (holding existing issue state without failing workflow).',
    );
  }
}

// The issue publishing step closes alerts on a successful zero-alert scan.
export function shouldHoldScannerIssue(summary) {
  return summary.totals.unreachable > 0 && !summary.totals.paidFlips && !summary.totals.retired &&
    !(summary.zdrMismatches?.length) && !(summary.identityMismatches?.length) &&
    !(summary.pricingDrifts?.length) && !(summary.schemaIssues?.length);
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
