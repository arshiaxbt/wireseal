// SPDX-License-Identifier: AGPL-3.0-only
import {
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelCategory,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import {
  type MediaTabGroup,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { BRAND_META, getModelBrandKey, type BrandKey, type BrandMeta } from '../brand-icon';
import type { Locale } from '@/lib/i18n';
import { formatProviderShort } from '@/lib/catalog-utils';

export type CategoryFilter = 'all' | 'my-access' | 'flagship' | 'subagent' | ModelCategory | MediaTabGroup;
export type AccessFilter = 'no-signup' | 'oauth' | 'api-key';
export type CodeLang = 'any' | 'python' | 'js' | 'curl';
export type SortKey = 'name' | 'pools' | 'context' | 'speed';
export type SortDir = 'asc' | 'desc';

export const VALID_UPSTREAM_PROVIDER_SET: ReadonlySet<string> = new Set<string>(UPSTREAM_PROVIDER_IDS);

export const ZERO_SIGNUP_PROVIDERS: ReadonlySet<UpstreamProviderId> = ZERO_SIGNUP_CLOUD_PROVIDER_SET;

export const ONE_CLICK_OAUTH_PROVIDERS: ReadonlySet<UpstreamProviderId> = new Set<UpstreamProviderId>([
  'openrouter',
  'kilo-gateway',
  'bazaarlink',
  'orcarouter',
  'cloudflare-workers-ai',
  'kado',
]);

export function matchesAccessFilter(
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

/**
 * Explicit global real-world brand popularity order for LLM brand sections.
 * Universally recognized frontier AI labs always appear first.
 */
export const BRAND_POPULARITY_ORDER: readonly BrandKey[] = [
  'openai',
  'google',
  'deepseek',
  'qwen',
  'nvidia',
  'z-ai',
  'moonshotai',
  'minimax',
  'xiaomi',
  'tencent',
  'cohere',
  'thinkingmachines',
];

export const BRAND_POPULARITY_RANK = new Map<BrandKey, number>(
  BRAND_POPULARITY_ORDER.map((brand, idx) => [brand, idx]),
);

/**
 * Explicit mainstream-first brand popularity order for Media & Decision tabs.
 * (`black-forest-labs` resolves to BrandKey `'bfl'` in `getModelBrandKey`.)
 */
export const MEDIA_BRAND_POPULARITY_ORDER: readonly BrandKey[] = [
  'openai',
  'google',
  'bfl',
  'elevenlabs',
  'cloudflare',
  'nvidia',
  'perplexity',
  'deepgram',
  'microsoft',
  'cartesia',
  'inworld',
  'fish-audio',
  'cohere',
  'qwen',
  'moondream',
  'langchain',
  'baai',
  'vaaya',
  'canopylabs',
  'opentyphoon',
  'antdigital',
  'respan',
];

export const MEDIA_BRAND_POPULARITY_RANK = new Map<BrandKey, number>(
  MEDIA_BRAND_POPULARITY_ORDER.map((brand, idx) => [brand, idx]),
);

/**
 * Lesser-known / niche / specialist LLM brands cleanly tucked behind the bottom
 * "Show more" toggle on the default unfiltered All view, while always appearing
 * when searching, toggling Show more, or using My Access / active filters.
 */
export const NICHE_LLM_BRANDS: ReadonlySet<string> = new Set([
  'poolside',
  'stepfun',
  'stepfun-ai',
  'prime-intellect',
  'reflection',
  'recursive',
  'upstage',
  'liquid',
  'scaledown',
  'particle-ai',
  'merkium',
  'opentyphoon',
]);

export function isNicheLlmEntry(entry: EnrichedModelEntry): boolean {
  const brandKey = getModelBrandKey(entry.model);
  if (NICHE_LLM_BRANDS.has(brandKey)) return true;
  if (BRAND_POPULARITY_RANK.has(brandKey)) return false;
  return !entry.model.isFeaturedTop;
}

export function getLlmBrandOrder(brandKey: BrandKey): number {
  const idx = BRAND_POPULARITY_RANK.get(brandKey);
  if (idx !== undefined) return idx;
  if (NICHE_LLM_BRANDS.has(brandKey)) return 1000;
  return 500;
}

export function getMediaBrandOrder(brandKey: BrandKey): number {
  const idx = MEDIA_BRAND_POPULARITY_RANK.get(brandKey);
  return idx !== undefined ? idx : 1000;
}

export interface ModelsUiCopy {
  readonly myAccessTab: string;
  readonly unlockedBadge: string;
  readonly filterNoSignup: string;
  readonly filterNoSignupTitle: string;
  readonly filterOAuth: string;
  readonly filterOAuthTitle: string;
  readonly filterApiKey: string;
  readonly filterApiKeyTitle: string;
  readonly filterAccessGroupLabel: string;
  readonly myAccessEmptyTitle: string;
  readonly myAccessEmptyBeforeKey: string;
  readonly myAccessEmptyAfterKey: string;
  readonly connectFreeSources: string;
  readonly unlockMoreSources: string;
  readonly stripBeforeKey: string;
  readonly stripBetweenKeyAndCount: string;
  readonly stripOf: string;
  readonly stripAcross: string;
  readonly stripSourceSingular: string;
  readonly stripSourcePlural: string;
  readonly sectionLlms: string;
  readonly sectionMedia: string;
  readonly catalogLiveSigned: string;
  readonly trafficObservedSigned: string;
  readonly dataSaleBadge: string;
  readonly dataSaleWarning: string;
}

export const MODELS_UI_COPY: Readonly<Record<Locale, ModelsUiCopy>> = {
  en: {
    myAccessTab: 'My Access',
    unlockedBadge: 'Unlocked',
    filterNoSignup: 'No Signup',
    filterNoSignupTitle: 'Zero-signup remote cloud pools (AI Horde, BlockRun, Kilo Gateway)',
    filterOAuth: '1-Click OAuth',
    filterOAuthTitle:
      '1-Click OAuth providers (OpenRouter, Kilo, BazaarLink, OrcaRouter, Cloudflare Workers AI, Kado)',
    filterApiKey: 'API Key',
    filterApiKeyTitle: 'Bring your own free API key (zero-card BYOK providers)',
    filterAccessGroupLabel: 'Filter models by access method and privacy',
    myAccessEmptyTitle: 'No unlocked models yet',
    myAccessEmptyBeforeKey: 'Connect 1 free source to unlock models for ',
    myAccessEmptyAfterKey: '.',
    connectFreeSources: 'Connect Free Sources',
    unlockMoreSources: 'Unlock more sources',
    stripBeforeKey: 'Your ',
    stripBetweenKeyAndCount: ' key unlocks ',
    stripOf: ' of ',
    stripAcross: ' models across ',
    stripSourceSingular: ' connected source',
    stripSourcePlural: ' connected sources',
    sectionLlms: 'Language Models',
    sectionMedia: 'Decision & Multimodal',
    catalogLiveSigned: 'Catalog Live · Ed25519 Signed',
    trafficObservedSigned: 'Traffic Observed · Ed25519 Signed',
    dataSaleBadge: 'Data Licensed',
    dataSaleWarning: 'Dataset licensed · avoid private code (use :redact or ZDR).',
  },
  fa: {
    myAccessTab: 'دسترسی من',
    unlockedBadge: 'فعال',
    filterNoSignup: 'بدون ثبت‌نام',
    filterNoSignupTitle: 'استخرهای ابری بدون ثبت‌نام (AI Horde، BlockRun، Kilo Gateway)',
    filterOAuth: 'اتصال یک‌کلیکی',
    filterOAuthTitle:
      'اتصال یک‌کلیکی OAuth (OpenRouter، Kilo، BazaarLink، OrcaRouter، Cloudflare Workers AI، Kado)',
    filterApiKey: 'کلید API',
    filterApiKeyTitle: 'استفاده از کلید API رایگان شخصی (بدون کارت بانکی)',
    filterAccessGroupLabel: 'فیلتر مدل‌ها بر اساس روش دسترسی و حریم خصوصی',
    myAccessEmptyTitle: 'هنوز مدلی فعال نشده است',
    myAccessEmptyBeforeKey: '۱ منبع رایگان متصل کنید تا مدل‌های کلید ',
    myAccessEmptyAfterKey: ' نمایش داده شود.',
    connectFreeSources: 'اتصال منابع رایگان',
    unlockMoreSources: 'افزودن منابع بیشتر',
    stripBeforeKey: 'کلید ',
    stripBetweenKeyAndCount: ' شما ',
    stripOf: ' از ',
    stripAcross: ' مدل را از طریق ',
    stripSourceSingular: ' منبع متصل باز کرده است',
    stripSourcePlural: ' منبع متصل باز کرده است',
    sectionLlms: 'مدل‌های زبانی',
    sectionMedia: 'تصمیم‌گیری و چندرسانه‌ای',
    catalogLiveSigned: 'کاتالوگ زنده · امضای Ed25519',
    trafficObservedSigned: 'ترافیک رصدشده · امضای Ed25519',
    dataSaleBadge: 'داده آموزشی',
    dataSaleWarning:
      'مسیر دیتاست CoArena — کد خصوصی ارسال نکنید. از :redact یا مدل ZDR استفاده کنید.',
  },
  zh: {
    myAccessTab: '我的可用',
    unlockedBadge: '已解锁',
    filterNoSignup: '免注册',
    filterNoSignupTitle: '免注册远程云池（AI Horde、BlockRun、Kilo Gateway）',
    filterOAuth: '一键 OAuth',
    filterOAuthTitle:
      '一键 OAuth 服务商（OpenRouter、Kilo、BazaarLink、OrcaRouter、Cloudflare Workers AI、Kado）',
    filterApiKey: 'API 密钥',
    filterApiKeyTitle: '自带免费 API 密钥（免卡 BYOK 渠道）',
    filterAccessGroupLabel: '按接入方式与隐私策略筛选模型',
    myAccessEmptyTitle: '暂无已解锁模型',
    myAccessEmptyBeforeKey: '连接 1 个免费来源即可查看 ',
    myAccessEmptyAfterKey: ' 解锁的模型。',
    connectFreeSources: '连接免费源',
    unlockMoreSources: '解锁更多免费源',
    stripBeforeKey: '你的 ',
    stripBetweenKeyAndCount: ' 密钥已解锁 ',
    stripOf: ' / ',
    stripAcross: ' 个模型，来自 ',
    stripSourceSingular: ' 个已连接源',
    stripSourcePlural: ' 个已连接源',
    sectionLlms: '语言模型',
    sectionMedia: '决策与多模态',
    catalogLiveSigned: '目录在线 · Ed25519 签名',
    trafficObservedSigned: '已观测流量 · Ed25519 签名',
    dataSaleBadge: '数据授权',
    dataSaleWarning:
      'CoArena 数据授权通道——切勿发送私有代码，请用 :redact 或 ZDR 模型。',
  },
  es: {
    myAccessTab: 'Mi Acceso',
    unlockedBadge: 'Disponible',
    filterNoSignup: 'Sin Registro',
    filterNoSignupTitle: 'Pools remotos sin registro (AI Horde, BlockRun, Kilo Gateway)',
    filterOAuth: 'OAuth 1-Clic',
    filterOAuthTitle:
      'Proveedores OAuth 1-Clic (OpenRouter, Kilo, BazaarLink, OrcaRouter, Cloudflare Workers AI, Kado)',
    filterApiKey: 'Clave API',
    filterApiKeyTitle: 'Usa tu propia clave API gratis (proveedores BYOK sin tarjeta)',
    filterAccessGroupLabel: 'Filtrar modelos por método de acceso y privacidad',
    myAccessEmptyTitle: 'Aún no hay modelos desbloqueados',
    myAccessEmptyBeforeKey: 'Conecta 1 fuente gratis para ver modelos de ',
    myAccessEmptyAfterKey: '.',
    connectFreeSources: 'Conectar fuentes gratis',
    unlockMoreSources: 'Desbloquear más fuentes',
    stripBeforeKey: 'Tu clave ',
    stripBetweenKeyAndCount: ' desbloquea ',
    stripOf: ' de ',
    stripAcross: ' modelos en ',
    stripSourceSingular: ' fuente conectada',
    stripSourcePlural: ' fuentes conectadas',
    sectionLlms: 'Modelos de Lenguaje',
    sectionMedia: 'Decisión y Multimodal',
    catalogLiveSigned: 'Catálogo vivo · Firma Ed25519',
    trafficObservedSigned: 'Tráfico observado · Firma Ed25519',
    dataSaleBadge: 'Licencia de datos',
    dataSaleWarning:
      'Licencia de datos CoArena — no envíes código privado. Usa :redact o un modelo ZDR.',
  },
};

export const VALID_TAB_PARAMS: ReadonlySet<string> = new Set([
  'all',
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
 * Secondary models tucked behind a per-brand "+N more" toggle ONLY for genuinely
 * lightweight/open-weight subagent models inside large brands:
 * Google Gemma 4 (+2), NVIDIA (+3), and Qwen (+2).
 * All flagship tiers (all Gemini models, all DeepSeek models, GLM-5.3, Inkling-2)
 * stay immediately visible — and no brand ever shows an awkward "+1 more".
 */
export const SECONDARY_MODEL_IDS: ReadonlySet<string> = new Set([
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'nvidia/nemotron-3.5-bolt-e4b',
  'qwen/qwen3.8-27b',
  'qwen/qwen3.8-flash-next',
]);

export function countUniquePools(entry: EnrichedModelEntry): number {
  return new Set(entry.model.routes.map((r) => formatProviderShort(r.provider))).size;
}

export const LLM_CATEGORIES: readonly { readonly id: CategoryFilter }[] = [
  { id: 'all' },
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

export function hashSeed(id: string): number {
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
): string {
  const peerChain = fallbackPeers.length > 0 ? fallbackPeers.join(' → ') : '';
  if (lang === 'python') {
    const comment = peerChain ? `# Never-Stop peers: ${peerChain}\n` : '';
    return `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${baseUrl}",\n    api_key="${apiKey}",\n)\n\n${comment}res = client.chat.completions.create(\n    model="${modelId}",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(res.choices[0].message.content)`;
  }
  if (lang === 'js') {
    const comment = peerChain ? `// Never-Stop peers: ${peerChain}\n` : '';
    return `import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: "${baseUrl}",\n  apiKey: "${apiKey}",\n});\n\n${comment}const res = await client.chat.completions.create({\n  model: "${modelId}",\n  messages: [{ role: "user", content: "Hello" }],\n});`;
  }
  if (lang === 'curl') {
    const comment = peerChain ? `# Never-Stop peers: ${peerChain}\n` : '';
    return `${comment}curl ${baseUrl}/chat/completions \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${modelId}","messages":[{"role":"user","content":"Hello"}]}'`;
  }
  const comment = peerChain ? `\n# Fallback peers: ${peerChain}` : '';
  return `Base URL   ${baseUrl}\nAPI Key    ${apiKey}\nModel ID   ${modelId}${comment}`;
}

export function buildMediaSnippet(
  media: WiresealMediaModel,
  lang: CodeLang,
  baseUrl: string,
  apiKey: string,
): string {
  const fullEndpoint = `${baseUrl.replace(/\/v1$/, '')}${media.endpoint}`;
  if (lang === 'any') {
    return `Endpoint   POST ${fullEndpoint}\nAPI Key    ${apiKey}\nModel ID   ${media.id}`;
  }
  if (media.endpoint === '/v1/decisions') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"},\n    json={\n        "model": "${media.id}",\n        "input": "User asks to refund an order placed 4 days ago.",\n        "questions": {\n            "eligible": {\n                "type": "noul",\n                "criteria": {"true": "Within 30-day window", "false": "Outside window"},\n            }\n        },\n    },\n).json()\nprint(res)`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json" },\n  body: JSON.stringify({\n    model: "${media.id}",\n    input: "User asks to refund an order placed 4 days ago.",\n    questions: {\n      eligible: {\n        type: "noul",\n        criteria: { true: "Within 30-day window", false: "Outside window" },\n      },\n    },\n  }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","input":"User asks to refund an order placed 4 days ago.","questions":{"eligible":{"type":"noul","criteria":{"true":"Within 30-day window","false":"Outside window"}}}}'`;
  }
  if (media.endpoint === '/v1/images/generations') {
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}")\nimg = client.images.generate(\n    model="${media.id}",\n    prompt="Minimal emerald prism on obsidian glass",\n    size="1024x1024",\n)\nprint(img.data[0].b64_json[:48])`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}" });\nconst img = await client.images.generate({\n  model: "${media.id}",\n  prompt: "Minimal emerald prism on obsidian glass",\n  size: "1024x1024",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","prompt":"Minimal emerald prism","size":"1024x1024"}'`;
  }
  if (media.endpoint === '/v1/audio/speech') {
    const voice = media.defaultVoice ?? 'alloy';
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}")\nwith client.audio.speech.with_streaming_response.create(\n    model="${media.id}",\n    voice="${voice}",\n    input="Hello from Wireseal verified free TTS.",\n) as res:\n    res.stream_to_file("speech.mp3")`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}" });\nconst audio = await client.audio.speech.create({\n  model: "${media.id}",\n  voice: "${voice}",\n  input: "Hello from Wireseal verified free TTS.",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","voice":"${voice}","input":"Hello from Wireseal."}' \\\n  --output speech.mp3`;
  }
  if (media.endpoint === '/v1/audio/transcriptions') {
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}")\nwith open("audio.mp3", "rb") as f:\n    res = client.audio.transcriptions.create(model="${media.id}", file=f)\nprint(res.text)`;
    }
    if (lang === 'js') {
      return `const form = new FormData();\nform.append("model", "${media.id}");\nform.append("file", audioBlob, "audio.mp3");\nconst res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}" },\n  body: form,\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -F "model=${media.id}" \\\n  -F "file=@audio.mp3"`;
  }
  if (media.endpoint === '/v1/embeddings') {
    if (lang === 'python') {
      return `from openai import OpenAI\n\nclient = OpenAI(base_url="${baseUrl}", api_key="${apiKey}")\nres = client.embeddings.create(model="${media.id}", input="Wireseal receipts")\nprint(len(res.data[0].embedding))`;
    }
    if (lang === 'js') {
      return `import OpenAI from "openai";\n\nconst client = new OpenAI({ baseURL: "${baseUrl}", apiKey: "${apiKey}" });\nconst res = await client.embeddings.create({\n  model: "${media.id}",\n  input: "Wireseal receipts",\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","input":"Wireseal receipts"}'`;
  }
  if (media.endpoint === '/v1/rerank') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"},\n    json={"model": "${media.id}", "query": "Ed25519 receipts", "documents": ["doc A", "Ed25519 signed receipts"]},\n).json()\nprint(res["results"][0])`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json" },\n  body: JSON.stringify({ model: "${media.id}", query: "Ed25519 receipts", documents: ["doc A", "Ed25519 signed receipts"] }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","query":"Ed25519 receipts","documents":["doc A","Ed25519 signed receipts"]}'`;
  }
  if (media.endpoint === '/v1/ocr') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"},\n    json={"model": "${media.id}", "image_url": "https://example.com/invoice.png"},\n).json()\nprint(res)`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json" },\n  body: JSON.stringify({ model: "${media.id}", image_url: "https://example.com/invoice.png" }),\n}).then((r) => r.json());`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","image_url":"https://example.com/invoice.png"}'`;
  }
  if (media.endpoint === '/v1/3d/generations' || media.endpoint === '/v1/videos/generations') {
    if (lang === 'python') {
      return `import requests\n\nres = requests.post(\n    "${fullEndpoint}",\n    headers={"Authorization": "Bearer ${apiKey}"},\n    json={"model": "${media.id}", "prompt": "Futuristic emerald crystal prism"},\n)\nprint(res.status_code, res.headers.get("Content-Type"))`;
    }
    if (lang === 'js') {
      return `const res = await fetch("${fullEndpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${apiKey}", "Content-Type": "application/json" },\n  body: JSON.stringify({ model: "${media.id}", prompt: "Futuristic emerald crystal prism" }),\n});`;
    }
    return `curl ${fullEndpoint} \\\n  -H "Authorization: Bearer ${apiKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${media.id}","prompt":"Futuristic emerald crystal prism"}'`;
  }
  return buildUniversalSnippet(media.id, lang, baseUrl, apiKey);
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
      return {
        brandKey,
        meta: BRAND_META[brandKey],
        models: sorted,
        minRank: sorted[0]?.popularityRank ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => {
      const rankA = getMediaBrandOrder(a.brandKey);
      const rankB = getMediaBrandOrder(b.brandKey);
      if (rankA !== rankB) return rankA - rankB;
      return a.minRank - b.minRank;
    });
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
      const sorted = [...models].sort((a, b) => a.model.popularityRank - b.model.popularityRank);
      return {
        brandKey,
        meta: BRAND_META[brandKey],
        models: sorted,
        minRank: sorted[0]?.model.popularityRank ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => {
      const rankA = getLlmBrandOrder(a.brandKey);
      const rankB = getLlmBrandOrder(b.brandKey);
      if (rankA !== rankB) return rankA - rankB;
      return a.minRank - b.minRank;
    });
}

