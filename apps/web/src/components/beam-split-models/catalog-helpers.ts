// SPDX-License-Identifier: AGPL-3.0-only
import {
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelCategory,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import {
  type MediaTabGroup,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import {
  routeMatchesLiveFilters,
  type EvaluableRoute,
} from '@/lib/live-availability';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { BRAND_META, getModelBrandKey, type BrandKey, type BrandMeta } from '../brand-icon';
import type { Locale } from '@/lib/i18n';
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

export interface SingleRouteFilterOptions {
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
 * Explicit global real-world brand popularity order for LLM brand sections.
 * Universally recognized frontier AI labs always appear first.
 */
export const BRAND_POPULARITY_ORDER: readonly BrandKey[] = [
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
];

/**
 * Curated cross-lab Trending leaderboard ordered by late-2026 developer demand,
 * release recency, capability benchmarks, and live zero-card route depth.
 * Offline models are automatically omitted by live availability filtering.
 */
export const TRENDING_MODEL_ORDER: readonly string[] = [
  'google/gemini-helium',
  'deepseek/deepseek-v4.1-flash-1214',
  'z-ai/glm-5.3:free',
  'qwen/qwen4-35b-a3b',
  'openai/gpt-6.2-sol',
  'moonshotai/kimi-k3.1-pro',
  'google/gemini-4-hydrogen',
  'minimaxai/minimax-m3.1-flash',
  'thinkingmachines/inkling-2-small',
  'prime-intellect/intellect-4:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'meta/muse-glimmer-30b',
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
  readonly challengeVerifiedSigned: string;
  readonly dataSaleBadge: string;
  readonly dataSaleWarning: string;
  readonly modelSingular: string;
  readonly modelPlural: string;
  readonly noSignupZdrEmptyTitle: string;
  readonly noSignupZdrEmptyBody: string;
  readonly relaxNoSignupBtn: string;
  readonly turnOffZdrBtn: string;
  readonly hiddenOfflineSearchBanner: (count: number) => string;
  readonly showOfflineModelsBtn: string;
  readonly hideOfflineModelsBtn: string;
  readonly showingOfflineNotice: string;
  readonly lastCheckedPrefix: string;
  readonly retryFeedBtn: string;
  readonly catalogScopeLabel: (total: number, llms: number, media: number) => string;
  readonly matchingCountLabel: (count: number) => string;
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
    challengeVerifiedSigned: 'Challenge Verified · Ed25519 Signed',
    dataSaleBadge: 'Data Licensed',
    dataSaleWarning: 'Dataset licensed · avoid private code (use :redact or ZDR).',
    modelSingular: 'Model',
    modelPlural: 'Models',
    noSignupZdrEmptyTitle: '0 live routes satisfy both No Signup and ZDR simultaneously',
    noSignupZdrEmptyBody:
      'Zero-signup cloud pools (AI Horde, BlockRun, Kilo Gateway) currently log or train on prompts and do not offer Zero Data Retention. ZDR remains ON so non-ZDR routes stay hidden.',
    relaxNoSignupBtn: 'Relax No Signup',
    turnOffZdrBtn: 'Turn off ZDR',
    hiddenOfflineSearchBanner: (count) =>
      `${count} offline or pruned ${count === 1 ? 'model matches' : 'models match'} your search and ${count === 1 ? 'is' : 'are'} hidden by live availability filtering.`,
    showOfflineModelsBtn: 'Show offline models',
    hideOfflineModelsBtn: 'Hide offline models',
    showingOfflineNotice: 'Showing offline/pruned models',
    lastCheckedPrefix: 'Checked',
    retryFeedBtn: 'Retry',
    catalogScopeLabel: (total, llms, media) =>
      `${total} total (${llms} LLMs + ${media} Multimodal & Decision)`,
    matchingCountLabel: (count) => `${count} ${count === 1 ? 'Model' : 'Models'} matching`,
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
    challengeVerifiedSigned: 'تأییدشده با چالش · امضای Ed25519',
    dataSaleBadge: 'داده آموزشی',
    dataSaleWarning:
      'مسیر دیتاست CoArena — کد خصوصی ارسال نکنید. از :redact یا مدل ZDR استفاده کنید.',
    modelSingular: 'مدل',
    modelPlural: 'مدل',
    noSignupZdrEmptyTitle: 'هیچ مسیر زنده‌ای هم‌زمان «بدون ثبت‌نام» و «ZDR» نیست',
    noSignupZdrEmptyBody:
      'استخرهای ابری بدون ثبت‌نام (AI Horde، BlockRun، Kilo Gateway) سیاست ZDR ارائه نمی‌دهند. فیلتر ZDR همچنان روشن است تا مسیرهای غیر-ZDR پنهان بمانند.',
    relaxNoSignupBtn: 'برداشتن فیلتر بدون ثبت‌نام',
    turnOffZdrBtn: 'خاموش کردن ZDR',
    hiddenOfflineSearchBanner: (count) =>
      `${count} مدل آفلاین یا غیرفعال با جستجوی شما مطابقت دارد که به دلیل فیلتر زنده پنهان شده است.`,
    showOfflineModelsBtn: 'نمایش مدل‌های آفلاین',
    hideOfflineModelsBtn: 'پنهان کردن مدل‌های آفلاین',
    showingOfflineNotice: 'در حال نمایش مدل‌های آفلاین',
    lastCheckedPrefix: 'بررسی:',
    retryFeedBtn: 'تلاش مجدد',
    catalogScopeLabel: (total, llms, media) =>
      `${total} مدل کل (${llms} مدل زبانی + ${media} چندرسانه‌ای و تصمیم‌گیری)`,
    matchingCountLabel: (count) => `${count} مدل منطبق`,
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
    challengeVerifiedSigned: '挑战验证通过 · Ed25519 签名',
    dataSaleBadge: '数据授权',
    dataSaleWarning:
      'CoArena 数据授权通道——切勿发送私有代码，请用 :redact 或 ZDR 模型。',
    modelSingular: '个模型',
    modelPlural: '个模型',
    noSignupZdrEmptyTitle: '暂无同时满足“免注册”和“ZDR”的在线路由',
    noSignupZdrEmptyBody:
      '免注册远程云池（AI Horde、BlockRun、Kilo Gateway）不提供零数据留存 (ZDR)。已保持 ZDR 开启以继续屏蔽非 ZDR 路由。',
    relaxNoSignupBtn: '放宽免注册筛选',
    turnOffZdrBtn: '关闭 ZDR',
    hiddenOfflineSearchBanner: (count) =>
      `有 ${count} 个离线或已摘除的模型匹配当前搜索，已被实时可用性筛选隐藏。`,
    showOfflineModelsBtn: '显示离线模型',
    hideOfflineModelsBtn: '隐藏离线模型',
    showingOfflineNotice: '当前包含离线模型',
    lastCheckedPrefix: '检查时间',
    retryFeedBtn: '重试',
    catalogScopeLabel: (total, llms, media) =>
      `共 ${total} 个模型（${llms} 个语言模型 + ${media} 个多模态与决策）`,
    matchingCountLabel: (count) => `${count} 个匹配模型`,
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
    challengeVerifiedSigned: 'Verificado por reto · Firma Ed25519',
    dataSaleBadge: 'Licencia de datos',
    dataSaleWarning:
      'Licencia de datos CoArena — no envíes código privado. Usa :redact o un modelo ZDR.',
    modelSingular: 'Modelo',
    modelPlural: 'Modelos',
    noSignupZdrEmptyTitle: '0 rutas activas cumplen Sin Registro y ZDR a la vez',
    noSignupZdrEmptyBody:
      'Los pools sin registro (AI Horde, BlockRun, Kilo Gateway) no ofrecen retención cero (ZDR). ZDR sigue activado para ocultar rutas no-ZDR.',
    relaxNoSignupBtn: 'Quitar Sin Registro',
    turnOffZdrBtn: 'Desactivar ZDR',
    hiddenOfflineSearchBanner: (count) =>
      `${count} ${count === 1 ? 'modelo sin conexión coincide' : 'modelos sin conexión coinciden'} con tu búsqueda y ${count === 1 ? 'está oculto' : 'están ocultos'} por el filtro en vivo.`,
    showOfflineModelsBtn: 'Mostrar modelos offline',
    hideOfflineModelsBtn: 'Ocultar modelos offline',
    showingOfflineNotice: 'Mostrando modelos sin conexión',
    lastCheckedPrefix: 'Comprobado',
    retryFeedBtn: 'Reintentar',
    catalogScopeLabel: (total, llms, media) =>
      `${total} en total (${llms} LLMs + ${media} Multimodal y Decisión)`,
    matchingCountLabel: (count) => `${count} ${count === 1 ? 'Modelo' : 'Modelos'} coincidentes`,
  },
};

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
  // OpenAI — older 6.1 Sol & 6 Luna when live/offline-shown (+2 more)
  'openai/gpt-6.1-sol',
  'openai/gpt-6-luna',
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
      const sorted = [...models].sort((a, b) => {
        const secA = SECONDARY_MODEL_IDS.has(a.model.id) ? 1 : 0;
        const secB = SECONDARY_MODEL_IDS.has(b.model.id) ? 1 : 0;
        if (secA !== secB) return secA - secB;
        const trendA = getTrendingRank(a.model.id);
        const trendB = getTrendingRank(b.model.id);
        if (trendA !== trendB) return trendA - trendB;
        return a.model.popularityRank - b.model.popularityRank;
      });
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

