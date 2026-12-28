// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  MEDIA_ONLY_PROVIDER_IDS,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ComplianceGate,
  type ProviderMetadata,
  type QuotaResetSchedule,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type MediaModality,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { BrandKey } from '@/components/brand-icon';
import type { ProviderLiveStatus } from '@/lib/live-availability';
import { BUILD_UPDATED_ISO, BUILD_UPDATED_LABEL } from '@/lib/seo-constants';

export const SEO_LAST_UPDATED_LABEL = BUILD_UPDATED_LABEL;
export const SEO_LAST_UPDATED_ISO = BUILD_UPDATED_ISO;

export type ProviderGroup =
  | 'oauth'
  | 'zero-signup'
  | 'zdr-byok'
  | 'non-zdr-byok'
  | 'regional'
  | 'media';

export interface ProviderGroupMeta {
  readonly id: ProviderGroup;
  readonly anchor: string;
  readonly title: string;
  readonly shortTitle: string;
  readonly description: string;
  readonly tone: 'verified' | 'neutral' | 'warning';
}

export const PROVIDER_GROUP_ORDER: readonly ProviderGroup[] = [
  'oauth',
  'zero-signup',
  'zdr-byok',
  'non-zdr-byok',
  'regional',
  'media',
] as const;

export const PROVIDER_GROUP_META: Readonly<Record<ProviderGroup, ProviderGroupMeta>> = {
  oauth: {
    id: 'oauth',
    anchor: 'tier-oauth',
    title: '1-Click OAuth Providers',
    shortTitle: '1-Click OAuth',
    description:
      'Instant PKCE/OAuth connection — zero manual key copy-paste and zero credit card.',
    tone: 'verified',
  },
  'zero-signup': {
    id: 'zero-signup',
    anchor: 'tier-zero-signup',
    title: 'Zero-Signup Remote Cloud Pools',
    shortTitle: 'Zero-Signup Cloud',
    description:
      'Immediate remote cloud execution without creating an upstream account (non-ZDR; auto-blocked under :zdr).',
    tone: 'warning',
  },
  'zdr-byok': {
    id: 'zdr-byok',
    anchor: 'tier-zdr-byok',
    title: 'Zero Data Retention (ZDR) Free BYOK',
    shortTitle: 'ZDR BYOK',
    description:
      'Recurring $0.00 BYOK providers with zero prompt retention and zero model training (:zdr eligible).',
    tone: 'verified',
  },
  'non-zdr-byok': {
    id: 'non-zdr-byok',
    anchor: 'tier-non-zdr-byok',
    title: 'High-Quota Free BYOK (Non-ZDR)',
    shortTitle: 'High-Quota Non-ZDR',
    description:
      'High-quota free tiers that may log or train on prompts (blocked under :zdr; pair with :redact).',
    tone: 'warning',
  },
  regional: {
    id: 'regional',
    anchor: 'tier-regional',
    title: 'Opt-In Regional Free BYOK',
    shortTitle: 'Regional BYOK',
    description:
      'Regional free inference pools requiring local SSO or account verification with zero credit card.',
    tone: 'neutral',
  },
  media: {
    id: 'media',
    anchor: 'tier-media',
    title: 'Free Audio & Speech BYOK',
    shortTitle: 'Audio & Media',
    description:
      'Recurring monthly free tiers for neural TTS (/v1/audio/speech) and STT (/v1/audio/transcriptions).',
    tone: 'neutral',
  },
};

export interface ProviderModelsSummary {
  readonly llms: WiresealModel[];
  readonly media: WiresealMediaModel[];
  readonly total: number;
  readonly hasZdr: boolean;
  readonly flagshipCount: number;
}

export type ProviderAccessLabel =
  | '1-Click OAuth'
  | 'Zero-Signup Remote Cloud'
  | 'Free BYOK (No Card)';

export interface ProviderAccessSummary {
  readonly accessLabel: ProviderAccessLabel;
  readonly accessDetail: string;
  readonly resetSchedule: QuotaResetSchedule;
  readonly isZdr: boolean;
  readonly privacyPosture: 'Zero Data Retention (ZDR)' | 'Non-ZDR · Auto-blocked on :zdr';
  readonly privacyShortLabel: 'ZDR' | 'Logs · No Train' | 'Non-ZDR / Trains';
  readonly privacyDetail: string;
  readonly complianceTitle: string | null;
  readonly complianceNote: string | null;
  readonly oauthStartPath: string | null;
  readonly isZeroSignup: boolean;
}

export interface ProviderCodeSnippets {
  readonly endpoint: string;
  readonly primaryModelId: string;
  readonly primaryModelName: string;
  readonly isMediaOnly: boolean;
  readonly allOffline: boolean;
  readonly curlSnippet: string;
  readonly sdkSnippet: string;
  readonly sdkLabel: string;
  readonly failoverPeers: readonly UpstreamProviderId[];
}

const VALID_PROVIDER_SET: ReadonlySet<string> = new Set<string>(UPSTREAM_PROVIDER_IDS);
const MEDIA_ONLY_SET: ReadonlySet<string> = new Set<string>(MEDIA_ONLY_PROVIDER_IDS);
const ZERO_SIGNUP_SET: ReadonlySet<UpstreamProviderId> = ZERO_SIGNUP_CLOUD_PROVIDER_SET;
const REGIONAL_SET: ReadonlySet<string> = new Set<string>([
  'amd-token-factory',
  'modelscope',
  'siliconflow',
  'z-ai',
]);

const OAUTH_START_PATHS: Readonly<Partial<Record<UpstreamProviderId, string>>> = {
  openrouter: '/api/oauth/openrouter/start',
  'cloudflare-workers-ai': '/api/oauth/cloudflare/start',
  'kilo-gateway': '/api/oauth/kilo/start',
  orcarouter: '/api/oauth/orcarouter/start',
  bazaarlink: '/api/oauth/bazaarlink/start',
  kado: '/api/oauth/kado/start',
};

const PROVIDER_BRAND_KEYS: Readonly<Record<UpstreamProviderId, BrandKey>> = {
  openrouter: 'openrouter',
  'google-ai-studio': 'google',
  'nvidia-nim': 'nvidia',
  groq: 'groq',
  'cloudflare-workers-ai': 'cloudflare',
  'kilo-gateway': 'kilo-gateway',
  requesty: 'requesty',
  cohere: 'cohere',
  vaaya: 'vaaya',
  clod: 'clod',
  freeinference: 'freeinference',
  orcarouter: 'orcarouter',
  bazaarlink: 'bazaarlink',
  'nous-portal': 'nous-portal',
  'amd-token-factory': 'amd-token-factory',
  modelscope: 'modelscope',
  coarena: 'coarena',
  kado: 'kado',
  aihorde: 'aihorde',
  blockrun: 'blockrun',
  munito: 'munito',
  tokenrouter: 'tokenrouter',
  'dl-new': 'dl-new',
  kitani: 'kitani',
  tokenharbor: 'tokenharbor',
  zro: 'zro',
  waterfall: 'waterfall',
  llmtr: 'llmtr',
  gonka: 'gonka',
  runcrate: 'runcrate',
  routeway: 'routeway',
  merkium: 'merkium',
  opentyphoon: 'opentyphoon',
  plugsky: 'plugsky',
  malibu: 'malibu',
  synap402: 'synap402',
  moondream: 'moondream',
  elevenlabs: 'elevenlabs',
  cartesia: 'cartesia',
  inworld: 'inworld',
  'fish-audio': 'fish-audio',
  inpherio: 'inpherio',
  siliconflow: 'siliconflow',
  'llm-kiwi': 'llm-kiwi',
  'z-ai': 'z-ai',
};

const COMPLIANCE_DISCLOSURES: Readonly<
  Record<ComplianceGate, { readonly title: string; readonly note: string }>
> = {
  'google-geo': {
    title: 'Google AI Studio Free Tier Terms',
    note: 'Credentials are sent via x-goog-api-key only. Subject to Google regional eligibility and free-tier prompt training terms; auto-blocked (HTTP 422) under :zdr.',
  },
  'nim-non-commercial': {
    title: 'NVIDIA NIM Non-Commercial Evaluation',
    note: 'NVIDIA NIM free developer tier requires phone SMS verification (zero credit card) and is licensed for non-commercial development and evaluation.',
  },
  'cohere-non-commercial': {
    title: 'Cohere Trial Non-Commercial License',
    note: 'Cohere Trial keys (1,000 req/mo recurring) are licensed strictly for non-commercial evaluation and research.',
  },
  'harvard-research-logging': {
    title: 'Harvard MadSys Lab Academic Logging',
    note: 'Hosted by Harvard SEAS MadSys Lab; prompts may be logged for academic systems research. Never transmit secrets or PII without :redact.',
  },
  'amd-rocm-optin': {
    title: 'AMD Token Factory Regional Opt-In',
    note: 'Routes to developer.amd.com.cn/radeon using your personal single-user AMD developer token (2-day rolling retention, no training, excluded from :zdr) with daily ROCm points.',
  },
  'modelscope-cn-kyc': {
    title: 'ModelScope CN Account Verification',
    note: 'Routes to api-inference.modelscope.cn (2,000 req/day) and requires a verified ModelScope account.',
  },
  'z-ai-regional-non-zdr': {
    title: 'Z AI Regional Opt-In',
    note: 'Confirm regional eligibility before routing to api.z.ai. Z AI may retain prompts and outputs for training. Blocked under :zdr.',
  },
  'elevenlabs-non-commercial': {
    title: 'ElevenLabs Free Non-Commercial Tier',
    note: 'Recurring 10,000 credits/month free tier is licensed for non-commercial prototyping only.',
  },
  'cartesia-non-commercial': {
    title: 'Cartesia Sonic Free Non-Commercial Tier',
    note: 'Recurring 20,000 credits/month free tier is licensed for non-commercial prototyping only.',
  },
  'fish-non-commercial': {
    title: 'Fish Audio Free Non-Commercial Tier',
    note: 'Recurring 8,000 credits/month free tier is non-commercial and auto-blocked (HTTP 422) under :zdr.',
  },
  'data-sale-optin': {
    title: 'Explicit Data-for-Inference Opt-In (Non-ZDR)',
    note: 'Funds free GPT-6 inference by licensing anonymized prompts for training datasets; auto-blocked (HTTP 422) under :zdr.',
  },
  'ad-funded-non-zdr': {
    title: 'Ad-Funded Contextual Tier (Non-ZDR)',
    note: 'Inspects prompts in-flight to fund 1,000 RPD free via contextual offers (no training); auto-blocked (HTTP 422) under :zdr.',
  },
  'volunteer-gpu-non-zdr': {
    title: 'Remote Volunteer GPUs (Non-ZDR)',
    note: 'Executes on remote Haidra non-profit volunteer GPUs where node operators can inspect plaintext in memory; auto-blocked (HTTP 422) under :zdr.',
  },
  'decentralized-miner-non-zdr': {
    title: 'Decentralized GPU Network (Non-ZDR)',
    note: 'Routes to independent remote GPU miners/nodes where operators observe plaintext; auto-blocked (HTTP 422) under :zdr.',
  },
  'prompt-archive-non-zdr': {
    title: 'Free-Tier Prompt Archiving (Non-ZDR)',
    note: 'Free-tier prompts and completions may be archived to evaluate or improve models; auto-blocked (HTTP 422) under :zdr.',
  },
  'free-tier-non-zdr': {
    title: 'Free-Tier Non-ZDR Retention',
    note: 'Zero Data Retention applies to paid plans only; free-tier prompts may be logged or trained on and are auto-blocked (HTTP 422) under :zdr.',
  },
  'upstream-free-non-zdr': {
    title: 'Upstream Free Pool (Non-ZDR)',
    note: 'Routes through upstream free inference tiers that may log or train on prompts; auto-blocked (HTTP 422) under :zdr.',
  },
  'research-data-non-zdr': {
    title: 'Research Lab Evaluation Logging (Non-ZDR)',
    note: 'Hosted by an AI research lab; prompts may be retained for evaluation and model improvement and are auto-blocked (HTTP 422) under :zdr.',
  },
};

export const MEDIA_MODALITY_LABELS: Readonly<Record<MediaModality, string>> = {
  decision: 'Decision',
  image: 'Image',
  'audio-tts': 'Audio TTS',
  'audio-s2s': 'Speech-to-Speech',
  'audio-stt': 'Audio STT',
  'music-midi': 'Music / MIDI',
  '3d': '3D Mesh',
  video: 'Video',
  embeddings: 'Embeddings',
  rerank: 'RAG Rerank',
  ocr: 'Document OCR',
};

export function isValidUpstreamProviderId(value: string): value is UpstreamProviderId {
  return VALID_PROVIDER_SET.has(value);
}

export function getProviderPageHref(providerId: UpstreamProviderId): string {
  return `/providers/${providerId}`;
}

export function getProviderBrandKey(providerId: UpstreamProviderId): BrandKey {
  return PROVIDER_BRAND_KEYS[providerId];
}

export function getProviderGroup(provider: ProviderMetadata): ProviderGroup {
  if (provider.oauthSupported) {
    return 'oauth';
  }
  if (ZERO_SIGNUP_SET.has(provider.id)) {
    return 'zero-signup';
  }
  if (MEDIA_ONLY_SET.has(provider.id)) {
    return 'media';
  }
  if (REGIONAL_SET.has(provider.id)) {
    return 'regional';
  }
  if (provider.privacyPolicy === 'zdr') {
    return 'zdr-byok';
  }
  return 'non-zdr-byok';
}

export function getProviderModels(providerId: UpstreamProviderId): ProviderModelsSummary {
  const llms = ALL_MODELS.filter((model) =>
    model.routes.some((route) => route.provider === providerId),
  ).sort((a, b) => {
    const flagDiff = Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship));
    return flagDiff !== 0 ? flagDiff : a.popularityRank - b.popularityRank;
  });

  const media = MEDIA_MODELS.filter((model) =>
    model.routes.some((route) => route.provider === providerId),
  ).sort((a, b) => {
    const flagDiff = Number(Boolean(b.isFlagship)) - Number(Boolean(a.isFlagship));
    return flagDiff !== 0 ? flagDiff : a.popularityRank - b.popularityRank;
  });

  const providerMeta = PROVIDER_METADATA[providerId];
  const hasZdr =
    providerMeta.privacyPolicy === 'zdr' ||
    llms.some((m) =>
      m.routes.some((r) => r.provider === providerId && r.privacyPolicy === 'zdr'),
    ) ||
    media.some((m) =>
      m.routes.some((r) => r.provider === providerId && r.privacyPolicy === 'zdr'),
    );

  const flagshipCount =
    llms.filter((m) => Boolean(m.isFlagship)).length +
    media.filter((m) => Boolean(m.isFlagship)).length;

  return {
    llms,
    media,
    total: llms.length + media.length,
    hasZdr,
    flagshipCount,
  };
}

export function getProviderAccessSummary(provider: ProviderMetadata): ProviderAccessSummary {
  const oauthStartPath = OAUTH_START_PATHS[provider.id] ?? null;
  const isZeroSignup = ZERO_SIGNUP_SET.has(provider.id);

  const accessLabel: ProviderAccessLabel = isZeroSignup
    ? 'Zero-Signup Remote Cloud'
    : provider.oauthSupported
      ? '1-Click OAuth'
      : 'Free BYOK (No Card)';

  const accessDetail = isZeroSignup
    ? provider.oauthSupported
      ? 'Enabled by default for zero-signup remote cloud execution; optional 1-Click OAuth PKCE or personal key.'
      : 'Enabled by default for instant remote cloud execution with zero upstream signup; optional personal key supported.'
    : provider.oauthSupported
      ? provider.tokenExpiryDays
        ? `1-Click OAuth PKCE (${provider.tokenExpiryDays}-day token TTL) or encrypted BYOK vault key.`
        : '1-Click OAuth PKCE directly inside Wireseal or encrypted BYOK vault key.'
      : 'Store your free upstream key in Wireseal AES-256-GCM vault or send statelessly via X-Provider-Key.';

  const isZdr = provider.privacyPolicy === 'zdr';
  const privacyPosture = isZdr
    ? 'Zero Data Retention (ZDR)'
    : 'Non-ZDR · Auto-blocked on :zdr';

  const privacyShortLabel = isZdr
    ? 'ZDR'
    : provider.privacyPolicy === 'upstream-logs-no-train'
      ? 'Logs · No Train'
      : 'Non-ZDR / Trains';

  const privacyDetail = isZdr
    ? 'Zero prompt retention and zero model training. Passes fail-closed :zdr checks.'
    : provider.privacyPolicy === 'upstream-logs-no-train'
      ? 'Upstream may log prompts without training; automatically blocked (HTTP 422) under :zdr. Pair with :redact for secrets.'
      : 'Upstream free tier may log or train on prompts; automatically blocked (HTTP 422) under :zdr. Pair with :redact for secrets.';

  const disclosure = provider.complianceGate
    ? COMPLIANCE_DISCLOSURES[provider.complianceGate]
    : null;

  return {
    accessLabel,
    accessDetail,
    resetSchedule: provider.resetSchedule,
    isZdr,
    privacyPosture,
    privacyShortLabel,
    privacyDetail,
    complianceTitle: disclosure?.title ?? null,
    complianceNote: disclosure?.note ?? null,
    oauthStartPath,
    isZeroSignup,
  };
}

export function getRelatedProviders(
  providerId: UpstreamProviderId,
  limit = 6,
): ProviderMetadata[] {
  const current = PROVIDER_METADATA[providerId];
  const currentGroup = getProviderGroup(current);
  const currentModels = getProviderModels(providerId);
  const currentModelIds = new Set<string>([
    ...currentModels.llms.map((m) => m.id),
    ...currentModels.media.map((m) => m.id),
  ]);

  const scored = UPSTREAM_PROVIDER_IDS.filter((id) => id !== providerId).map((otherId) => {
    const other = PROVIDER_METADATA[otherId];
    const otherGroup = getProviderGroup(other);
    const otherModels = getProviderModels(otherId);

    let overlapCount = 0;
    for (const m of otherModels.llms) {
      if (currentModelIds.has(m.id)) overlapCount++;
    }
    for (const m of otherModels.media) {
      if (currentModelIds.has(m.id)) overlapCount++;
    }

    let score = 0;
    score += overlapCount * 5;
    if (otherGroup === currentGroup) score += 7;
    if (other.privacyPolicy === current.privacyPolicy) score += 3;
    if (other.oauthSupported === current.oauthSupported) score += 2;
    score += Math.min(otherModels.total, 12) * 0.25;
    score += Math.min(other.estimatedDailyRequests, 1000) / 1000;

    return { provider: other, score, totalModels: otherModels.total };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.totalModels !== a.totalModels) return b.totalModels - a.totalModels;
    return a.provider.name.localeCompare(b.provider.name);
  });

  return scored.slice(0, limit).map((entry) => entry.provider);
}

export function formatDailyEstimate(provider: ProviderMetadata): string {
  const reqs = provider.estimatedDailyRequests;
  const tokens = provider.estimatedDailyTokens;
  const reqPart = reqs > 0 ? `~${reqs.toLocaleString('en-US')} req/d` : null;
  const tokPart =
    tokens >= 1_000_000
      ? `~${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M tok/d`
      : tokens >= 1_000
        ? `~${Math.round(tokens / 1_000)}K tok/d`
        : null;

  if (reqPart && tokPart) return `${reqPart} · ${tokPart}`;
  if (reqPart) return reqPart;
  if (tokPart) return tokPart;
  return 'Recurring free quota';
}

function trimToMaxChars(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  const sliced = input.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace > maxChars - 28 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[.,;:\s-]+$/, '')}.`;
}

export function buildProviderMetaDescription(
  provider: ProviderMetadata,
  totalModels: number,
): string {
  const modelWord = totalModels === 1 ? 'model' : 'models';
  const candidates = [
    `Use ${provider.name} free (${provider.badgeLabel}, $0.00 recurring, no credit card) across ${totalModels} ${modelWord} via Wireseal with 0% BYOK markup, failover & Ed25519 receipts.`,
    `Use ${provider.name} free (${provider.badgeLabel}, $0.00 recurring, no card) across ${totalModels} ${modelWord} via Wireseal with 0% BYOK markup, failover & Ed25519 receipts.`,
    `Use ${provider.name} free ($0.00 recurring, no credit card) across ${totalModels} ${modelWord} via Wireseal with 0% BYOK markup, failover & Ed25519 receipts.`,
    `Use ${provider.shortName} free (${provider.badgeLabel}, $0.00 recurring, no card) across ${totalModels} ${modelWord} on Wireseal with 0% BYOK markup & Ed25519 receipts.`,
    `Use ${provider.shortName} free ($0.00 recurring, no card) across ${totalModels} ${modelWord} on Wireseal with 0% BYOK markup & Ed25519 receipts.`,
    `Use ${provider.shortName} free ($0.00, no card) for ${totalModels} ${modelWord} on Wireseal: 0% BYOK & Ed25519 receipts.`,
  ];

  const fit = candidates.find((c) => c.length <= 155);
  return fit ?? trimToMaxChars(candidates[candidates.length - 1]!, 155);
}

export function buildProviderCodeSnippets(
  provider: ProviderMetadata,
  models: ProviderModelsSummary,
  apiBaseUrl: string,
  liveStatus?: ProviderLiveStatus | null,
): ProviderCodeSnippets {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
  const isZdr = provider.privacyPolicy === 'zdr';

  const eligibleLlms = liveStatus ? liveStatus.liveLlms : models.llms;
  const eligibleMedia = liveStatus ? liveStatus.liveMedia : models.media;
  const allOffline = Boolean(
    liveStatus && (liveStatus.isProviderOffline || !liveStatus.hasAnyLiveRoute),
  );

  if (eligibleLlms.length > 0) {
    const primary = eligibleLlms[0]!;
    const peerProviders = Array.from(
      new Set(primary.routes.map((r) => r.provider).filter((id) => id !== provider.id)),
    );
    const failoverOrder: UpstreamProviderId[] = [
      provider.id,
      ...(peerProviders.length > 0 ? peerProviders.slice(0, 2) : ['openrouter' as const]),
    ].filter((id, idx, arr) => arr.indexOf(id) === idx);

    const effectiveModelId = isZdr ? primary.id : `${primary.id}:redact`;

    const curlSnippet = `curl ${normalizedBase}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${effectiveModelId}",
    "provider": { "only": ["${provider.id}"] },
    "messages": [{ "role": "user", "content": "Summarize Wireseal Ed25519 receipts." }]
  }'`;

    const modifierEntry = isZdr ? 'zdr: true' : 'redact: true';

    const sdkSnippet = `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { ${modifierEntry} },
});

const { data, meta } = await client.chat.completions.create({
  model: "${primary.id}",
  provider: { order: [${failoverOrder.map((id) => `"${id}"`).join(', ')}], allow_fallbacks: true },
  messages: [{ role: "user", content: "Summarize Wireseal Ed25519 receipts." }],
});
console.log(meta.servedProvider, meta.receiptId, data.choices[0]?.message.content);`;

    return {
      endpoint: '/v1/chat/completions',
      primaryModelId: primary.id,
      primaryModelName: primary.name,
      isMediaOnly: false,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Failover)',
      failoverPeers: peerProviders,
    };
  }

  const primaryMedia = eligibleMedia[0] ?? models.media[0];
  if (allOffline) {
    const offlineFallbackModel = models.llms[0] ?? models.media[0];
    const fallbackId = offlineFallbackModel?.id ?? 'wireseal/never-stop';
    const fallbackName = offlineFallbackModel?.name ?? provider.name;
    const isMediaOnlyOffline = models.llms.length === 0 && Boolean(primaryMedia);
    const peerProvidersForMedia = primaryMedia
      ? Array.from(
          new Set(primaryMedia.routes.map((r) => r.provider).filter((id) => id !== provider.id)),
        )
      : [];

    if (isMediaOnlyOffline && primaryMedia && peerProvidersForMedia.length > 0) {
      // Media provider is offline, but the model has healthy peer providers: drop offline provider & X-Wireseal-Provider-Only
      const healthyOrder = `[${peerProvidersForMedia.slice(0, 2).map((id) => `"${id}"`).join(', ')}]`;
      const modBlock = isZdr ? 'defaultModifiers: { zdr: true },' : 'defaultModifiers: { redact: true },';

      if (primaryMedia.endpoint === '/v1/audio/speech') {
        const voice = primaryMedia.defaultVoice ?? 'alloy';
        return {
          endpoint: primaryMedia.endpoint,
          primaryModelId: primaryMedia.id,
          primaryModelName: primaryMedia.name,
          isMediaOnly: true,
          allOffline: true,
          curlSnippet: `# ${provider.name} is currently offline — routing ${primaryMedia.id} without provider pinning to healthy peers\ncurl ${normalizedBase}/v1/audio/speech \\\n  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${primaryMedia.id}","voice":"${voice}","input":"Hello from Wireseal verified free speech API."}' --output speech.mp3`,
          sdkSnippet: `// ${provider.name} is currently offline — routing to healthy peer providers\nimport { writeFile } from "node:fs/promises";\nimport { createWiresealClient } from "@wireseal/sdk";\n\nconst client = createWiresealClient({\n  apiKey: process.env.WIRESEAL_API_KEY!,\n  ${modBlock}\n});\n\nconst audio = await client.audio.speech({\n  model: "${primaryMedia.id}",\n  voice: "${voice}",\n  input: "Verified free TTS.",\n  provider: { order: ${healthyOrder}, allow_fallbacks: true },\n});\nawait writeFile("speech.mp3", audio.data);\nconsole.log("Receipt:", audio.meta.receiptId, "Bytes:", audio.data.byteLength);`,
          sdkLabel: '@wireseal/sdk (Active Failover)',
          failoverPeers: peerProvidersForMedia,
        };
      }
    }

    return {
      endpoint: '/v1/chat/completions',
      primaryModelId: fallbackId,
      primaryModelName: fallbackName,
      isMediaOnly: Boolean(models.llms.length === 0),
      allOffline: true,
      curlSnippet: `# ${provider.name} routes are currently offline — omit provider pinning to fail over via wireseal/never-stop\ncurl ${normalizedBase}/v1/chat/completions \\\n  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"wireseal/never-stop","messages":[{"role":"user","content":"Hello"}]}'`,
      sdkSnippet: `// ${provider.name} routes are currently offline — use wireseal/never-stop for active pools\nimport { createWiresealClient } from "@wireseal/sdk";\n\nconst client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });\nconst { data, meta } = await client.chat.completions.create({\n  model: "wireseal/never-stop",\n  messages: [{ role: "user", content: "Hello" }],\n});\nconsole.log(meta.servedProvider, meta.receiptId, data.choices[0]?.message.content);`,
      sdkLabel: '@wireseal/sdk (Active Failover)',
      failoverPeers: [],
    };
  }

  const endpoint = primaryMedia?.endpoint ?? '/v1/audio/speech';
  const modelId = primaryMedia?.id ?? 'wireseal/tts';
  const modelName = primaryMedia?.name ?? provider.name;
  const peerProviders = primaryMedia
    ? Array.from(
        new Set(primaryMedia.routes.map((r) => r.provider).filter((id) => id !== provider.id)),
      )
    : [];
  const failoverOrder: UpstreamProviderId[] = [
    provider.id,
    ...(peerProviders.length > 0 ? peerProviders.slice(0, 2) : []),
  ].filter((id, idx, arr) => arr.indexOf(id) === idx);
  const modifierBlock = isZdr
    ? 'defaultModifiers: { zdr: true },'
    : 'defaultModifiers: { redact: true },';
  const providerOrderArray = `[${failoverOrder.map((id) => `"${id}"`).join(', ')}]`;
  const offlinePrefix = allOffline
    ? `# Note: ${provider.name} is currently offline; allow_fallbacks routes to healthy peers.\n`
    : '';
  const sdkOfflinePrefix = allOffline
    ? `// Note: ${provider.name} is currently offline; allow_fallbacks routes to healthy peers.\n`
    : '';

  if (endpoint === '/v1/ocr') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/ocr \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "image_url": "https://wireseal.dev/samples/invoice-sample.png"
  }'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.ocr.create({
  model: "${modelId}",
  image_url: "https://wireseal.dev/samples/invoice-sample.png",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.markdown ?? data.text);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (OCR)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/images/generations') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/images/generations \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "prompt": "Minimal obsidian glass prism, studio lighting",
    "size": "1024x1024"
  }'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.images.generate({
  model: "${modelId}",
  prompt: "Minimal obsidian glass prism, studio lighting",
  size: "1024x1024",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.data[0]?.url ?? data.data[0]?.b64_json?.slice(0, 40));`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Images)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/audio/transcriptions') {
    const curlSnippet = `${offlinePrefix}curl -sLO https://wireseal.dev/samples/speech-sample.wav && \\
curl ${normalizedBase}/v1/audio/transcriptions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -F "model=${modelId}" \\
  -F "file=@speech-sample.wav"`;

    const sdkSnippet = `${sdkOfflinePrefix}import { readFile } from "node:fs/promises";
import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const file = await readFile("speech-sample.wav");
const { data, meta } = await client.audio.transcriptions({
  model: "${modelId}",
  file,
  filename: "speech-sample.wav",
  contentType: "audio/wav",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.text);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (STT)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/embeddings') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/embeddings \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "input": "Ed25519 cryptographic receipts"
  }'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.embeddings.create({
  model: "${modelId}",
  input: "Ed25519 cryptographic receipts",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.data[0]?.embedding.length);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Embeddings)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/rerank') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/rerank \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "query": "Ed25519 receipts",
    "documents": ["Unverified proxy", "Signed Ed25519 receipt in C2SP Merkle log"]
  }'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.rerank.create({
  model: "${modelId}",
  query: "Ed25519 receipts",
  documents: ["Unverified proxy", "Signed Ed25519 receipt in C2SP Merkle log"],
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.results[0]);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Rerank)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/decisions') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/decisions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "input": "Customer asks for a refund 4 days after delivery.",
    "questions": {"eligible": {"type": "noul", "criteria": {"true": "Within 30d", "false": "Expired"}}}
  }'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.decisions.create({
  model: "${modelId}",
  input: "Customer asks for a refund 4 days after delivery.",
  questions: {
    eligible: { type: "noul", criteria: { true: "Within 30d", false: "Expired" } },
  },
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data.answers);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Decisions)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/3d/generations') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/3d/generations \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Minimal emerald crystal prism"}'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.threeD.generate({
  model: "${modelId}",
  prompt: "Minimal emerald crystal prism",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (3D)',
      failoverPeers: peerProviders,
    };
  }

  if (endpoint === '/v1/videos/generations') {
    const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/videos/generations \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald prism rotating in studio light"}'`;

    const sdkSnippet = `${sdkOfflinePrefix}import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const { data, meta } = await client.videos.generate({
  model: "${modelId}",
  prompt: "Emerald prism rotating in studio light",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
console.log(meta.receiptId, data);`;

    return {
      endpoint,
      primaryModelId: modelId,
      primaryModelName: modelName,
      isMediaOnly: true,
      allOffline,
      curlSnippet,
      sdkSnippet,
      sdkLabel: '@wireseal/sdk (Video)',
      failoverPeers: peerProviders,
    };
  }

  const voice = primaryMedia?.defaultVoice ?? 'alloy';
  const curlSnippet = `${offlinePrefix}curl ${normalizedBase}/v1/audio/speech \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Provider-Only: ${provider.id}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "voice": "${voice}",
    "input": "Hello from Wireseal verified free speech API."
  }' --output speech.mp3`;

  const sdkSnippet = `${sdkOfflinePrefix}import { writeFile } from "node:fs/promises";
import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  ${modifierBlock}
});

const audio = await client.audio.speech({
  model: "${modelId}",
  voice: "${voice}",
  input: "Verified free TTS.",
  provider: { order: ${providerOrderArray}, allow_fallbacks: true },
});
await writeFile("speech.mp3", audio.data);
console.log("Receipt:", audio.meta.receiptId, "Bytes:", audio.data.byteLength);`;

  return {
    endpoint,
    primaryModelId: modelId,
    primaryModelName: modelName,
    isMediaOnly: true,
    allOffline,
    curlSnippet,
    sdkSnippet,
    sdkLabel: '@wireseal/sdk (TTS)',
    failoverPeers: peerProviders,
  };
}
