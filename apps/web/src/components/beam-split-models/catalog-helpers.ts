// SPDX-License-Identifier: AGPL-3.0-only
import {
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelCategory,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import type { ModelBenchmark } from '@wireseal/shared/arena-benchmarks';
import {
  type MediaTabGroup,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import {
  routeMatchesLiveFilters,
  type DirectoryRouteHealth,
  type EvaluableRoute,
} from '@/lib/live-availability';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { BRAND_META, getModelBrandKey, type BrandKey, type BrandMeta } from '../brand-icon';
import { formatProviderShort } from '@/lib/catalog-utils';

export type CategoryFilter =
  | 'all'
  | 'trending'
  | 'my-access'
  | 'flagship'
  | 'subagent'
  | ModelCategory
  | MediaTabGroup;
export type AccessFilter = 'no-signup' | 'oauth' | 'api-key';
export type CodeLang = 'any' | 'python' | 'js' | 'curl';
export type SortKey = 'name' | 'pools' | 'context' | 'speed';
export type SortDir = 'asc' | 'desc';

const VALID_UPSTREAM_PROVIDER_SET: ReadonlySet<string> = new Set<string>(UPSTREAM_PROVIDER_IDS);

export const ZERO_SIGNUP_PROVIDERS: ReadonlySet<UpstreamProviderId> = ZERO_SIGNUP_CLOUD_PROVIDER_SET;

export const ONE_CLICK_OAUTH_PROVIDERS: ReadonlySet<UpstreamProviderId> = new Set<UpstreamProviderId>([
  'openrouter',
  'kilo-gateway',
  'bazaarlink',
  'orcarouter',
  'cloudflare-workers-ai',
  'kado',
]);

function matchesAccessFilter(
  routes: readonly { readonly provider: UpstreamProviderId }[],
  filter: AccessFilter | null,
): boolean {
  if (!filter) return true;
  if (filter === 'no-signup') {
    return routes.some((r) => ZERO_SIGNUP_PROVIDERS.has(r.provider));
  }
  if (filter === 'oauth') {
    return routes.some((r) => ONE_CLICK_OAUTH_PROVIDERS.has(r.provider));
  }
  // 'api-key': models with at least 1 BYOK API-key route outside zero-signup pools
  return routes.some((r) => !ZERO_SIGNUP_PROVIDERS.has(r.provider));
}

export interface SingleRouteFilterOptions {
  readonly entry?: DirectoryRouteHealth;
  readonly accessFilter: AccessFilter | null;
  readonly zdrOnly: boolean;
  readonly requireLiveRoute: boolean;
  readonly offlineProviders?: Iterable<UpstreamProviderId> | ReadonlySet<UpstreamProviderId> | null;
  readonly readyProviders?: ReadonlySet<UpstreamProviderId> | null;
}

/**
 * Evaluates Access (`no-signup` / `oauth` / `api-key`), Privacy (`zdrOnly`),
 * Live Route Health (`requireLiveRoute`), and Account Readiness (`readyProviders`)
 * simultaneously on a SINGLE route (never split across two different routes).
 */
export function modelMatchesSingleRouteFilters(
  routes: readonly EvaluableRoute[],
  options: SingleRouteFilterOptions,
): boolean {
  const { accessFilter, zdrOnly, requireLiveRoute, offlineProviders, readyProviders } = options;
  return routes.some((route) => {
    if (
      !routeMatchesLiveFilters(route, {
        entry: options.entry,
        offlineProviders,
        noSignupOnly: accessFilter === 'no-signup',
        zdrOnly,
        readyNowOnly: requireLiveRoute,
      })
    ) {
      return false;
    }
    if (accessFilter === 'oauth' && !ONE_CLICK_OAUTH_PROVIDERS.has(route.provider)) {
      return false;
    }
    if (accessFilter === 'api-key' && ZERO_SIGNUP_PROVIDERS.has(route.provider)) {
      return false;
    }
    if (readyProviders && !readyProviders.has(route.provider)) {
      return false;
    }
    return true;
  });
}

export function applyZdrSlug(modelId: string, zdrOnly: boolean): string {
  if (!zdrOnly) return modelId;
  return modelId.endsWith(':zdr') || modelId.includes(':zdr:') ? modelId : `${modelId}:zdr`;
}

/**
 * Established broad-audience LLM labs surfaced in the default unfiltered All view.
 * Section ordering itself is strictly dynamic based on live model capability strength.
 */
const ESTABLISHED_LLM_BRANDS: ReadonlySet<BrandKey> = new Set([
  'openai',
  'google',
  'deepseek',
  'qwen',
  'z-ai',
  'meta',
  'moonshotai',
  'minimax',
  'mistralai',
  'nvidia',
  'thinkingmachines',
  'cohere',
  'xiaomi',
  'tencent',
  'stepfun-ai',
  'reflection',
]);

/**
 * Curated cross-lab Trending leaderboard ordered by developer demand,
 * release recency, capability benchmarks, and live zero-card route depth.
 * Offline models are automatically omitted by live availability filtering.
 */
export const TRENDING_MODEL_ORDER: readonly string[] = [
  'google/gemini-helium',
  'deepseek/deepseek-v4.1-flash-1214',
  'z-ai/glm-5.3:free',
  'qwen/qwen4-35b-a3b',
  'moonshotai/kimi-k3.1-pro',
  'google/gemini-4-hydrogen',
  'minimaxai/minimax-m3.1-flash',
  'thinkingmachines/inkling-2-small',
  'prime-intellect/intellect-4:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'deepseek/deepseek-v4-pro',
  'reflection/beam-contributor',
  'qwen/qwen3.7-flash:free',
  'merkium/neptune-1.1',
];

export const TRENDING_MODEL_RANK = new Map<string, number>(
  TRENDING_MODEL_ORDER.map((id, idx) => [id, idx]),
);

export function isTrendingModelId(modelId: string): boolean {
  return TRENDING_MODEL_RANK.has(modelId);
}

export function getTrendingRank(modelId: string): number {
  return TRENDING_MODEL_RANK.get(modelId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Lesser-known / niche / specialist LLM brands cleanly tucked behind the bottom
 * "Show more" toggle on the default unfiltered All view, while always appearing
 * when searching, toggling Show more, or using My Access / active filters.
 */
export const NICHE_LLM_BRANDS: ReadonlySet<string> = new Set([
  'poolside',
  'prime-intellect',
  'recursive',
  'upstage',
  'liquid',
  'scaledown',
  'particle-ai',
  'merkium',
  'opentyphoon',
]);

export function isNicheLlmEntry(entry: EnrichedModelEntry): boolean {
  if (entry.model.benchmark?.status === 'ranked') return false;
  const brandKey = getModelBrandKey(entry.model);
  if (NICHE_LLM_BRANDS.has(brandKey)) return true;
  if (ESTABLISHED_LLM_BRANDS.has(brandKey)) return false;
  return !entry.model.isFeaturedTop;
}

export function formatArenaRowBadge(benchmark?: ModelBenchmark): {
  readonly label: string;
  readonly title: string;
  readonly ranked: boolean;
} {
  if (!benchmark || benchmark.status !== 'ranked') {
    return {
      label: 'Unranked',
      title: 'Not yet listed on official Arena leaderboards (lmarena.ai · CC BY 4.0)',
      ranked: false,
    };
  }
  const parts: string[] = [];
  if (benchmark.textElo !== null) {
    parts.push(
      benchmark.textRank !== null
        ? `Arena Text #${benchmark.textRank} (${benchmark.textElo} Elo)`
        : `Arena Text ${benchmark.textElo} Elo`,
    );
  }
  if (benchmark.webdevElo !== null) {
    parts.push(
      benchmark.webdevRank !== null
        ? `WebDev #${benchmark.webdevRank} (${benchmark.webdevElo} Elo)`
        : `WebDev ${benchmark.webdevElo} Elo`,
    );
  }
  if (benchmark.visionElo !== null) {
    parts.push(
      benchmark.visionRank !== null
        ? `Vision #${benchmark.visionRank} (${benchmark.visionElo} Elo)`
        : `Vision ${benchmark.visionElo} Elo`,
    );
  }
  if (benchmark.imageElo !== null) {
    parts.push(
      benchmark.imageRank !== null
        ? `Image #${benchmark.imageRank} (${benchmark.imageElo} Elo)`
        : `Image ${benchmark.imageElo} Elo`,
    );
  }
  const label =
    benchmark.textElo !== null
      ? `Arena ${benchmark.textElo}`
      : benchmark.webdevElo !== null
        ? `Code ${benchmark.webdevElo}`
        : benchmark.imageElo !== null
          ? `Arena ${benchmark.imageElo}`
          : 'Ranked';
  return {
    label,
    title: `${parts.join(' · ')} · ${benchmark.source} (${benchmark.license}, ${benchmark.publishedAt})`,
    ranked: true,
  };
}

export function formatArenaDetailSummary(benchmark?: ModelBenchmark): string {
  if (!benchmark || benchmark.status !== 'ranked') {
    return 'Arena: Unranked';
  }
  const parts: string[] = [];
  if (benchmark.textElo !== null) {
    parts.push(
      benchmark.textRank !== null
        ? `Arena ${benchmark.textElo} (#${benchmark.textRank})`
        : `Arena ${benchmark.textElo}`,
    );
  }
  if (benchmark.webdevElo !== null) {
    parts.push(
      benchmark.webdevRank !== null
        ? `Code ${benchmark.webdevElo} (#${benchmark.webdevRank})`
        : `Code ${benchmark.webdevElo}`,
    );
  }
  if (benchmark.visionElo !== null && parts.length < 2) {
    parts.push(
      benchmark.visionRank !== null
        ? `Vision ${benchmark.visionElo} (#${benchmark.visionRank})`
        : `Vision ${benchmark.visionElo}`,
    );
  }
  if (benchmark.imageElo !== null) {
    parts.push(
      benchmark.imageRank !== null
        ? `Arena ${benchmark.imageElo} (#${benchmark.imageRank})`
        : `Arena ${benchmark.imageElo}`,
    );
  }
  return parts.length > 0 ? parts.join(' · ') : 'Arena: Ranked';
}

function getBestArenaLlmElo(models: readonly EnrichedModelEntry[]): number | null {
  let best: number | null = null;
  for (const entry of models) {
    const b = entry.model.benchmark;
    if (b?.status === 'ranked' && b.compositeElo !== null) {
      if (best === null || b.compositeElo > best) best = b.compositeElo;
    }
  }
  return best;
}

function getBestArenaMediaElo(models: readonly WiresealMediaModel[]): number | null {
  let best: number | null = null;
  for (const model of models) {
    const b = model.benchmark;
    const elo = b?.status === 'ranked' ? (b.imageElo ?? b.videoElo) : null;
    if (elo !== null && (best === null || elo > best)) {
      best = elo;
    }
  }
  return best;
}

function computeLlmModelStrength(entry: EnrichedModelEntry): number {
  const { reasoning, coding, speed } = entry.model.scores;
  return 0.5 * reasoning + 0.5 * coding + 0.03 * speed;
}

function computeLlmBrandStrength(models: readonly EnrichedModelEntry[]): number {
  let maxStrength = 0;
  let flagshipCount = 0;
  for (const entry of models) {
    const strength = computeLlmModelStrength(entry);
    if (strength > maxStrength) maxStrength = strength;
    if (entry.model.isFlagship) flagshipCount++;
  }
  return maxStrength + Math.min(2.0, flagshipCount * 0.45);
}

function computeMediaBrandRank(models: readonly WiresealMediaModel[], minRank: number): number {
  let flagshipCount = 0;
  let maxRouteDepth = 0;
  for (const model of models) {
    if (model.isFlagship) flagshipCount++;
    if (model.routes.length > maxRouteDepth) maxRouteDepth = model.routes.length;
  }
  // Lower effective rank appears earlier; flagship presence and route redundancy break ties naturally.
  return minRank - Math.min(2.0, flagshipCount * 0.6 + Math.min(4, maxRouteDepth) * 0.2);
}

export const VALID_TAB_PARAMS: ReadonlySet<string> = new Set([
  'all',
  'trending',
  'my-access',
  'flagship',
  'subagent',
  'coding',
  'decision',
  'image',
  'audio',
  '3d-video',
  'rag-ocr',
]);

export const MEDIA_TAB_GROUPS: ReadonlySet<CategoryFilter> = new Set<CategoryFilter>([
  'decision',
  'image',
  'audio',
  '3d-video',
  'rag-ocr',
]);

export function isMediaTab(cat: CategoryFilter): cat is MediaTabGroup {
  return MEDIA_TAB_GROUPS.has(cat);
}

/**
 * Older, superseded, lightweight, or open-weight secondary LLM models tucked behind
 * each brand's "+N more" toggle on the default unfiltered All view so top rows stay
 * crisp and focused on current flagship/trending models.
 */
export const SECONDARY_MODEL_IDS: ReadonlySet<string> = new Set([
  // Google — superseded 3.6/3.5 Lite + Gemma 4 variants (+5 more)
  'google/gemini-3.6-flash',
  'google/gemini-3.5-flash-lite',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-e4b',
  // DeepSeek — older Oct snapshot superseded by 1214 (+1 more)
  'deepseek/deepseek-v4.1-flash-1017',
  // Qwen — mid-size / older / tiny 2B variants (+3 more)
  'qwen/qwen3.8-27b',
  'qwen/qwen3.8-flash-next',
  'qwen/qwen3.5-2b',
  // NVIDIA — lightweight / nano / bolt variants (+3 more)
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'nvidia/nemotron-3.5-bolt-e4b',
  // OpenAI — community pool & smaller 20B variant (+2 more)
  'openai/gpt-6-luna',
  'openai/gpt-oss-20b',
  // Z.ai — older GLM-4.x Flash variants superseded by GLM 5.3 (+2 more)
  'z-ai/glm-4.7-flash',
  'z-ai/glm-4.6v-flash',
]);

/**
 * Older, superseded, or fast/lite secondary Decision & Multimodal models tucked
 * behind each brand's "+N more" toggle on unfiltered media tabs.
 */
export const SECONDARY_MEDIA_MODEL_IDS: ReadonlySet<string> = new Set([
  'cloudflare/clef',
  'cloudflare/clef-omni',
  'cloudflare/clef-flash',
  'cloudflare/clairic-flash',
  'google/gemini-decision-1',
  'google/gemini-3.8-flash-lite-tts',
  'cohere/embed-v5.0-fast',
  'cohere/rerank-v5.0-fast',
  'nvidia/nemotron-3.5-embed-1b:free',
]);

export function countUniquePools(entry: EnrichedModelEntry): number {
  return new Set(entry.model.routes.map((r) => formatProviderShort(r.provider))).size;
}

export const LLM_CATEGORIES: readonly { readonly id: CategoryFilter }[] = [
  { id: 'all' },
  { id: 'trending' },
  { id: 'my-access' },
  { id: 'flagship' },
  { id: 'subagent' },
  { id: 'coding' },
];

export const MEDIA_CATEGORIES: readonly { readonly id: MediaTabGroup }[] = [
  { id: 'decision' },
  { id: 'image' },
  { id: 'audio' },
  { id: '3d-video' },
  { id: 'rag-ocr' },
];

export const CODE_LANGS: readonly { readonly id: CodeLang; readonly label: string }[] = [
  { id: 'any', label: 'Any App' },
  { id: 'python', label: 'Python' },
  { id: 'js', label: 'JavaScript' },
  { id: 'curl', label: 'cURL' },
];

export const MAX_PINNED = 8;
export const MAX_COMPARE_COLUMNS = 3;

export const REDUNDANT_BRAND_PREFIX_RE =
  /^(OpenAI|Google|Meta|xAI|NVIDIA|DeepSeek|Mistral|Qwen|MiniMax|Upstage|Cohere|Microsoft|Tencent|ScaleDown|Liquid|Thinking Machines|Poolside|Moondream|Deepgram|Canopy Labs|BAAI|StepFun|Black Forest Labs|ElevenLabs|Cartesia|Inworld|Cloudflare|Perplexity|LangChain|Respan|Ant Digital|Xiaomi|Merkium|OpenTyphoon|Fish Audio|Vaaya)\s+/i;

export function splitBrandPrefix(name: string): { readonly prefix: string | null; readonly rest: string } {
  const match = REDUNDANT_BRAND_PREFIX_RE.exec(name);
  if (!match || match[0].length >= name.length) {
    return { prefix: null, rest: name };
  }
  const rest = name.slice(match[0].length);
  // Keep full name when stripping leaves a bare version or single generic word (e.g. "ElevenLabs v3")
  if (rest.length <= 5 || /^v\d/i.test(rest)) {
    return { prefix: null, rest: name };
  }
  return { prefix: match[0], rest };
}

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 100;
}

export function buildUniversalSnippet(
  modelId: string,
  lang: CodeLang,
  baseUrl: string,
  apiKey: string,
  fallbackPeers: readonly string[] = [],
  zdrOnly = false,
): string {
  const effectiveId = applyZdrSlug(modelId, zdrOnly);
  const peerChain = fallbackPeers.length > 0 ? fallbackPeers.join(' → ') : '';
  if (lang === 'python') {
    const comment = peerChain ? `# Never-Stop peers: ${peerChain}\n` : '';
    const hdrs = zdrOnly ? `\n    default_headers={"X-Wireseal-Zdr-Only": "true"},` : '';
    return `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${baseUrl}",\n    api_key="${apiKey}",${hdrs}\n)\n\n${comment}res = client.chat.completions.create(\n    model="${effectiveId}",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(res.choices[0].message.content)`;
  }
  if (lang === 'js') {
    const comment = peerChain ? `// Never-Stop peers: ${peerChain}\n` : '';
    const hdrs = zdrOnly ? `\n  defaultHeaders: { "X-Wireseal-Zdr-Only": "true" },` : '';
    return `import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: "${baseUrl}",\n  apiKey: "${apiKey}",${hdrs}\n});\n\n${comment}const res = await client.chat.completions.create({\n  model: "${effectiveId}",\n  messages: [{ role: "user", content: "Hello" }],\n});`;
  }
  if (lang === 'curl') {
    const comment = peerChain ? `# Never-Stop peers: ${peerChain}\n` : '';
    const zdrFlag = zdrOnly ? ` \\\n  -H "X-Wireseal-Zdr-Only: true"` : '';
    return `${comment}curl ${baseUrl}/chat/completions \\\n  -H "Authorization: Bearer ${apiKey}"${zdrFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","messages":[{"role":"user","content":"Hello"}]}'`;
  }
  const comment = peerChain ? `\n# Fallback peers: ${peerChain}` : '';
  const zdrNote = zdrOnly ? `\nZDR-Only   true (X-Wireseal-Zdr-Only: true)` : '';
  return `Base URL   ${baseUrl}\nAPI Key    ${apiKey}\nModel ID   ${effectiveId}${zdrNote}${comment}`;
}

export function buildMediaSnippet(
  media: WiresealMediaModel,
  lang: CodeLang,
  baseUrl: string,
  apiKey: string,
  zdrOnly = false,
): string {
  const effectiveId = applyZdrSlug(media.id, zdrOnly);
  const fullEndpoint = `${baseUrl.replace(/\/v1$/, '')}${media.endpoint}`;
  const zdrHeaderObj = zdrOnly ? `, "X-Wireseal-Zdr-Only": "true"` : '';
  const zdrCurlFlag = zdrOnly ? ` \\\n  -H "X-Wireseal-Zdr-Only: true"` : '';

  if (lang === 'any') {
    const zdrNote = zdrOnly ? `\nZDR-Only   true (X-Wireseal-Zdr-Only: true)` : '';
    return `Endpoint   POST ${fullEndpoint}\nAPI Key    ${apiKey}\nModel ID   ${effectiveId}${zdrNote}`;
  }
  if (media.endpoint === '/v1/decisions') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"${zdrHeaderObj}},\n    json={\n        "model": "${effectiveId}",\n        "input": "User asks to refund an order placed 4 days ago.",\n        "questions": {\n            "eligible": {\n                "type": "noul",\n                "criteria": {"true": "Within 30-day window", "false": "Outside window"},\n            }\n        },\n    },\n).json()\nprint(res)`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json"${zdrHeaderObj} },\n  body: JSON.stringify({\n    model: "${effectiveId}",\n    input: "User asks to refund an order placed 4 days ago.",\n    questions: {\n      eligible: {\n        type: "noul",\n        criteria: { true: "Within 30-day window", false: "Outside window" },\n      },\n    },\n  }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","input":"User asks to refund an order placed 4 days ago.","questions":{"eligible":{"type":"noul","criteria":{"true":"Within 30-day window","false":"Outside window"}}}}'`;
  }
  if (media.endpoint === '/v1/images/generations') {
    const pyHdrs = zdrOnly ? `,\n    default_headers={"X-Wireseal-Zdr-Only": "true"}` : '';
    const jsHdrs = zdrOnly ? `, defaultHeaders: { "X-Wireseal-Zdr-Only": "true" }` : '';
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}"${pyHdrs})\nimg = client.images.generate(\n    model="${effectiveId}",\n    prompt="Minimal emerald prism on obsidian glass",\n    size="1024x1024",\n)\nprint(img.data[0].b64_json[:48])`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}"${jsHdrs} });\nconst img = await client.images.generate({\n  model: "${effectiveId}",\n  prompt: "Minimal emerald prism on obsidian glass",\n  size: "1024x1024",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","prompt":"Minimal emerald prism","size":"1024x1024"}'`;
  }
  if (media.endpoint === '/v1/audio/speech') {
    const voice = media.defaultVoice ?? 'alloy';
    const pyHdrs = zdrOnly ? `,\n    default_headers={"X-Wireseal-Zdr-Only": "true"}` : '';
    const jsHdrs = zdrOnly ? `, defaultHeaders: { "X-Wireseal-Zdr-Only": "true" }` : '';
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}"${pyHdrs})\nwith client.audio.speech.with_streaming_response.create(\n    model="${effectiveId}",\n    voice="${voice}",\n    input="Hello from Wireseal verified free TTS.",\n) as res:\n    res.stream_to_file("speech-sample.mp3")`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}"${jsHdrs} });\nconst audio = await client.audio.speech.create({\n  model: "${effectiveId}",\n  voice: "${voice}",\n  input: "Hello from Wireseal verified free TTS.",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","voice":"${voice}","input":"Hello from Wireseal."}' \\\n  --output speech-sample.mp3`;
  }
  if (media.endpoint === '/v1/audio/transcriptions') {
    const pyHdrs = zdrOnly ? `,\n    default_headers={"X-Wireseal-Zdr-Only": "true"}` : '';
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}"${pyHdrs})\nwith open("speech-sample.wav", "rb") as f:\n    res = client.audio.transcriptions.create(model="${effectiveId}", file=f)\nprint(res.text)`;
    }
    if (lang === 'js') {
      return `const form = new FormData();\nform.append("model", "${effectiveId}");\nform.append("file", audioBlob, "speech-sample.wav");\nconst res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}"${zdrHeaderObj} },\n  body: form,\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -F "model=${effectiveId}" \\\n  -F "file=@speech-sample.wav"`;
  }
  if (media.endpoint === '/v1/embeddings') {
    const pyHdrs = zdrOnly ? `,\n    default_headers={"X-Wireseal-Zdr-Only": "true"}` : '';
    const jsHdrs = zdrOnly ? `, defaultHeaders: { "X-Wireseal-Zdr-Only": "true" }` : '';
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}"${pyHdrs})\nres = client.embeddings.create(model="${effectiveId}", input="Wireseal receipts")\nprint(len(res.data[0].embedding))`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}"${jsHdrs} });\nconst res = await client.embeddings.create({\n  model: "${effectiveId}",\n  input: "Wireseal receipts",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","input":"Wireseal receipts"}'`;
  }
  if (media.endpoint === '/v1/rerank') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"${zdrHeaderObj}},\n    json={"model": "${effectiveId}", "query": "Ed25519 receipts", "documents": ["doc A", "Ed25519 signed receipts"]},\n).json()\nprint(res["results"][0])`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json"${zdrHeaderObj} },\n  body: JSON.stringify({ model: "${effectiveId}", query: "Ed25519 receipts", documents: ["doc A", "Ed25519 signed receipts"] }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","query":"Ed25519 receipts","documents":["doc A","Ed25519 signed receipts"]}'`;
  }
  if (media.endpoint === '/v1/ocr') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"${zdrHeaderObj}},\n    json={"model": "${effectiveId}", "image_url": "https://wireseal.dev/samples/invoice-sample.png"},\n).json()\nprint(res)`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json"${zdrHeaderObj} },\n  body: JSON.stringify({ model: "${effectiveId}", image_url: "https://wireseal.dev/samples/invoice-sample.png" }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","image_url":"https://wireseal.dev/samples/invoice-sample.png"}'`;
  }
  if (media.endpoint === '/v1/3d/generations' || media.endpoint === '/v1/videos/generations') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"${zdrHeaderObj}},\n    json={"model": "${effectiveId}", "prompt": "Futuristic emerald crystal prism"},\n)\nprint(res.status_code, res.headers.get("Content-Type"))`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json"${zdrHeaderObj} },\n  body: JSON.stringify({ model: "${effectiveId}", prompt: "Futuristic emerald crystal prism" }),\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}"${zdrCurlFlag} \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${effectiveId}","prompt":"Futuristic emerald crystal prism"}'`;
  }
  return buildUniversalSnippet(media.id, lang, baseUrl, apiKey, [], zdrOnly);
}

export interface MediaBrandGroup {
  readonly brandKey: BrandKey;
  readonly meta: BrandMeta;
  readonly models: readonly WiresealMediaModel[];
  readonly minRank: number;
}

export function groupMediaByBrand(items: readonly WiresealMediaModel[]): readonly MediaBrandGroup[] {
  const grouped = new Map<BrandKey, WiresealMediaModel[]>();
  for (const item of items) {
    const key = getModelBrandKey(item.id);
    const list = grouped.get(key);
    if (list) list.push(item);
    else grouped.set(key, [item]);
  }
  return Array.from(grouped.entries())
    .map(([brandKey, models]) => {
      const sorted = [...models].sort((a, b) => a.popularityRank - b.popularityRank);
      const minRank = sorted[0]?.popularityRank ?? Number.MAX_SAFE_INTEGER;
      const effectiveRank = computeMediaBrandRank(sorted, minRank);
      const maxPower = sorted.reduce((best, model) => Math.max(best, model.powerScore), 0);
      const bestArenaMediaElo = getBestArenaMediaElo(sorted);
      return {
        brandKey,
        meta: BRAND_META[brandKey],
        models: sorted,
        minRank,
        effectiveRank,
        maxPower,
        bestArenaMediaElo,
      };
    })
    .sort((a, b) => {
      const aRanked = a.bestArenaMediaElo !== null;
      const bRanked = b.bestArenaMediaElo !== null;
      if (aRanked !== bRanked) return aRanked ? -1 : 1;
      if (aRanked && bRanked && a.bestArenaMediaElo !== b.bestArenaMediaElo) {
        return b.bestArenaMediaElo! - a.bestArenaMediaElo!;
      }
      if (a.effectiveRank !== b.effectiveRank) return a.effectiveRank - b.effectiveRank;
      if (a.minRank !== b.minRank) return a.minRank - b.minRank;
      return b.maxPower - a.maxPower;
    })
    .map(({ brandKey, meta, models, minRank }) => ({
      brandKey,
      meta,
      models,
      minRank,
    }));
}

export interface BrandGroup {
  readonly brandKey: BrandKey;
  readonly meta: BrandMeta;
  readonly models: readonly EnrichedModelEntry[];
  readonly minRank: number;
}

export function groupModelsByBrand(entries: readonly EnrichedModelEntry[]): readonly BrandGroup[] {
  const grouped = new Map<BrandKey, EnrichedModelEntry[]>();
  for (const entry of entries) {
    const key = getModelBrandKey(entry.model);
    const list = grouped.get(key);
    if (list) {
      list.push(entry);
    } else {
      grouped.set(key, [entry]);
    }
  }

  return Array.from(grouped.entries())
    .map(([brandKey, models]) => {
      const sorted = [...models].sort((a, b) => {
        const secA = SECONDARY_MODEL_IDS.has(a.model.id) ? 1 : 0;
        const secB = SECONDARY_MODEL_IDS.has(b.model.id) ? 1 : 0;
        if (secA !== secB) return secA - secB;
        const aRanked = a.model.benchmark?.status === 'ranked' && a.model.benchmark.compositeElo !== null;
        const bRanked = b.model.benchmark?.status === 'ranked' && b.model.benchmark.compositeElo !== null;
        if (aRanked !== bRanked) return aRanked ? -1 : 1;
        if (aRanked && bRanked) {
          const eloDiff = b.model.benchmark!.compositeElo! - a.model.benchmark!.compositeElo!;
          if (eloDiff !== 0) return eloDiff;
        }
        return a.model.popularityRank - b.model.popularityRank;
      });
      const minRank = models.reduce(
        (best, entry) => Math.min(best, entry.model.popularityRank),
        Number.MAX_SAFE_INTEGER,
      );
      const bestArenaElo = getBestArenaLlmElo(models);
      const brandStrength = computeLlmBrandStrength(models);
      return {
        brandKey,
        meta: BRAND_META[brandKey],
        models: sorted,
        minRank,
        bestArenaElo,
        brandStrength,
      };
    })
    .sort((a, b) => {
      const aRanked = a.bestArenaElo !== null;
      const bRanked = b.bestArenaElo !== null;
      if (aRanked !== bRanked) return aRanked ? -1 : 1;
      if (aRanked && bRanked && a.bestArenaElo !== b.bestArenaElo) {
        return b.bestArenaElo! - a.bestArenaElo!;
      }
      if (b.brandStrength !== a.brandStrength) return b.brandStrength - a.brandStrength;
      return a.minRank - b.minRank;
    })
    .map(({ brandKey, meta, models, minRank }) => ({
      brandKey,
      meta,
      models,
      minRank,
    }));
}

