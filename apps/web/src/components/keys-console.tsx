'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  ExternalLink,
  FlaskConical,
  Github,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ALL_MODELS,
  detectProviderFromKeyPrefix,
  MAX_CREDENTIALS_PER_USER,
  MEDIA_ONLY_PROVIDER_IDS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type ComplianceGate,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { MEDIA_MODELS, type MediaModality } from '@wireseal/shared/media-models';
import type { PrivacyPolicy, WiresealReceipt } from '@wireseal/shared/headers';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import type { CredentialBalancesPayload } from '@/app/api/credentials/balances/route';
import { useWireseal } from './app-providers';
import { AnimatedNumber } from './animated-number';
import { BrandIcon, getModelBrandKey, type BrandKey } from './brand-icon';
import { CopyButton } from './copy-button';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { PoolResetHud } from './pool-reset-hud';
import { ComboBuilder } from './combo-builder';
import { UsageDashboard } from './usage-dashboard';
import { TurnstileWidget } from './turnstile-widget';
import { EN_KEYS_UI } from './keys-console-locales/en';
import type { ComplianceItem, KeysUiStrings } from './keys-console-locales/types';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import {
  cn,
  formatProviderName,
  formatProviderShort,
  formatRelativeTime,
  isRetiredProvider,
} from '@/lib/utils';

type KeyScopePreset = 'all' | 'zdr' | 'fast' | 'flagship' | 'custom';
type KeyExpiryDays = 1 | 7 | 30 | 90 | null;
type KeyRateLimitRpm = 10 | 30 | 60 | 120;

interface ApiKeyItem {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly prefix: string;
  readonly enabled?: boolean;
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly expiresAt?: string | null;
  readonly rateLimitMax?: number | null;
  readonly zdrOnly: boolean;
  readonly scopePreset?: KeyScopePreset | null;
  readonly allowedModels?: readonly string[] | null;
  readonly redactSecrets?: boolean;
  readonly compactContext?: boolean;
  readonly cacheEnabled?: boolean;
}

type StoredCredentialType =
  | 'oauth-openrouter'
  | 'oauth-bazaarlink'
  | 'oauth-orcarouter'
  | 'oauth-kilo'
  | 'oauth-cloudflare'
  | 'oauth-kado'
  | 'oauth-pollinations'
  | 'zero-signup-cloud'
  | 'byok';

interface StoredCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType: StoredCredentialType;
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
}

interface OAuthAvailability {
  readonly openrouter: boolean;
  readonly bazaarlink: boolean;
  readonly orcarouter: boolean;
  readonly kilo: boolean;
  readonly cloudflare: boolean;
  readonly kado: boolean;
}

const DEFAULT_OAUTH_AVAILABILITY: OAuthAvailability = {
  openrouter: true,
  bazaarlink: true,
  orcarouter: true,
  kilo: true,
  cloudflare: false,
  kado: false,
};

interface AccountIdentities {
  readonly userId: string;
  readonly email: string | null;
  readonly isSyntheticEmail: boolean;
  readonly emailVerified: boolean;
  readonly githubLinked: boolean;
  readonly oauthProviders: readonly string[];
}

interface ProviderTestFeedback {
  readonly status: 'testing' | 'valid' | 'warning' | 'error';
  readonly message: string;
}

interface GatewayPingState {
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly upstreamProvider?: string | null;
  readonly modelServed?: string | null;
  readonly toolCallSafety?: string | null;
  readonly zdrEnforced?: boolean;
  readonly receiptId?: string | null;
  readonly verifyUrl?: string;
  readonly receipt?: WiresealReceipt;
  readonly error?: string;
}

export interface KeysConsoleProps {
  readonly isDatabaseConfigured: boolean;
  readonly isGithubOAuthConfigured: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed?: boolean;
  readonly initialDemoSignedIn?: boolean;
}

type ConsoleTab = 'keys' | 'sources' | 'combos' | 'usage';
type ByokFilter = 'all' | 'connected' | 'core' | 'nonzdr' | 'optin' | 'media';
type ByokGroupKey = 'core' | 'nonzdr' | 'optin' | 'media';

interface OAuthCardDef {
  readonly providerId: UpstreamProviderId;
  readonly startPath: string;
  readonly subtitle: string;
  readonly availabilityKey: keyof OAuthAvailability;
  readonly autoRefresh?: boolean;
  readonly ttlNote?: string;
}

const ZERO_REG_OAUTH_CARDS: readonly OAuthCardDef[] = [
  {
    providerId: 'openrouter',
    startPath: '/api/oauth/openrouter/start',
    subtitle: 'GLM-5.3 · Nemotron · Works at $0',
    availabilityKey: 'openrouter',
  },
  {
    providerId: 'kilo-gateway',
    startPath: '/api/oauth/kilo/start',
    subtitle: '18+ models · Auto-refresh',
    availabilityKey: 'kilo',
    autoRefresh: true,
  },
  {
    providerId: 'bazaarlink',
    startPath: '/api/oauth/bazaarlink/start',
    subtitle: '60/day · DeepSeek',
    availabilityKey: 'bazaarlink',
  },
  {
    providerId: 'orcarouter',
    startPath: '/api/oauth/orcarouter/start',
    subtitle: '50/day · GLM-5.3',
    availabilityKey: 'orcarouter',
    ttlNote: '90d TTL',
  },
];

const ENV_GATED_OAUTH_CARDS: readonly OAuthCardDef[] = [
  {
    providerId: 'cloudflare-workers-ai',
    startPath: '/api/oauth/cloudflare/start',
    subtitle: '10K Neurons/day · ZDR',
    availabilityKey: 'cloudflare',
    autoRefresh: true,
  },
  {
    providerId: 'kado',
    startPath: '/api/oauth/kado/start',
    subtitle: '1,000/day · Ad-funded $0',
    availabilityKey: 'kado',
    autoRefresh: true,
  },
];

interface ZeroSignupCloudPoolDef {
  readonly providerId: 'aihorde' | 'blockrun';
  readonly defaultSecret: string;
  readonly defaultLabel: string;
  readonly subtitle: string;
  readonly specs: string;
  readonly supportsPersonalKey: boolean;
  readonly personalKeyPlaceholder: string;
}

const ZERO_SIGNUP_REMOTE_POOLS: readonly ZeroSignupCloudPoolDef[] = [
  {
    providerId: 'aihorde',
    defaultSecret: '0000000000',
    defaultLabel: 'Remote Volunteer GPUs · 0000000000',
    subtitle: 'Haidra remote GPUs · 90 RPM',
    specs: '90 RPM · Anonymous 0000000000',
    supportsPersonalKey: true,
    personalKeyPlaceholder: 'Optional personal AI Horde API key',
  },
  {
    providerId: 'blockrun',
    defaultSecret: 'keyless',
    defaultLabel: 'HF0/NVIDIA Remote Pool · keyless',
    subtitle: 'HF0/NVIDIA pool · 9 free models',
    specs: '10 RPM · 100 RPH · Keyless',
    supportsPersonalKey: false,
    personalKeyPlaceholder: 'Optional BlockRun API key',
  },
];

const CLOUDFLARE_TOKEN_TEMPLATE_URL =
  'https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_ai%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_ai%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&name=Wireseal+Workers+AI';

const CORE_CLOUD_BYOK_IDS: readonly UpstreamProviderId[] = [
  'cloudflare-workers-ai',
  'google-ai-studio',
  'nvidia-nim',
  'groq',
  'requesty',
  'cohere',
  'vaaya',
  'clod',
  'nous-portal',
  'munito',
  'tokenrouter',
  'merkium',
  'synap402',
  'moondream',
];

const NON_ZDR_HIGH_QUOTA_BYOK_IDS: readonly UpstreamProviderId[] = [
  'coarena',
  'kado',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'opentyphoon',
  'plugsky',
  'malibu',
  'freeinference',
];

const OPTIN_REGIONAL_BYOK_IDS: readonly UpstreamProviderId[] = [
  'amd-token-factory',
  'modelscope',
];

const CORE_CLOUD_BYOK_PROVIDERS: readonly ProviderMetadata[] = CORE_CLOUD_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS: readonly ProviderMetadata[] =
  NON_ZDR_HIGH_QUOTA_BYOK_IDS.map((id) => PROVIDER_METADATA[id]);
const OPTIN_REGIONAL_BYOK_PROVIDERS: readonly ProviderMetadata[] = OPTIN_REGIONAL_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const MEDIA_BYOK_PROVIDERS: readonly ProviderMetadata[] = MEDIA_ONLY_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);

const ALL_BYOK_PROVIDERS: readonly ProviderMetadata[] = [
  ...CORE_CLOUD_BYOK_PROVIDERS,
  ...NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS,
  ...OPTIN_REGIONAL_BYOK_PROVIDERS,
  ...MEDIA_BYOK_PROVIDERS,
];

const ALL_BYOK_ID_SET: ReadonlySet<string> = new Set(ALL_BYOK_PROVIDERS.map((p) => p.id));

const SHORT_FREE_LIMITS: Readonly<Record<UpstreamProviderId, string>> = {
  openrouter: '50 RPD ($0) · 1,000 RPD (≥$10 balance) · 00:00 UTC',
  'google-ai-studio': '~250–1,500 RPD + 10K Decisions · Midnight PT',
  groq: '100 RPD/model · 8K TPM + 2h/d Whisper & Orpheus',
  'cloudflare-workers-ai': '10,000 Neurons/day (~750K tok) · 00:00 UTC',
  requesty: '200 RPD · 20 RPM · 00:00 UTC',
  'nvidia-nim': '~40 RPM shared eval pool · SMS verify',
  'kilo-gateway': 'OAuth 2.1 CIMD · 18+ Free Models · Rolling 24h',
  cohere: '1,000 req/mo + north-mini-code $0 · Monthly',
  vaaya: '30 RPM · 200K TPD chat + 1M embed + Kokoro TTS · 18:30 UTC',
  clod: '50 RPD · 200K TPD ZDR + 5 img & 3 vid/day · 00:00 UTC',
  freeinference: 'Harvard SEAS 1M-ctx daily flagship · 00:00 UTC',
  orcarouter: 'PKCE OAuth (90d) · 10 RPM · 50 RPD · 00:00 UTC',
  bazaarlink: 'PKCE OAuth · 10 RPM · 60 weighted units/day · 00:00 UTC',
  'nous-portal': '~50 RPM · 500K TPM :free ZDR · Rolling 24h',
  'amd-token-factory': 'AMD ROCm daily points · 20–30 RPM · 00:00 CST',
  modelscope: '2,000 req/day · 500/model · CN KYC',
  coarena: '30 RPM · 2 conc · 4 Free GPT-6 models · Google sign-in',
  kado: '60 RPM · 1,000 RPD / 2M TPD · Ad-Funded $0 · 00:00 UTC',
  aihorde: '90 RPM · Remote volunteer GPUs · Anonymous 0000000000',
  blockrun: '10 RPM · 100 RPH · 9 models · HF0/NVIDIA keyless',
  munito: 'Paris EU ZDR · 1M TPD DeepSeek V4.1 · 00:00 UTC',
  tokenrouter: 'PaleBlueDot ZDR GPU Cloud · $0/$0 routes · 00:00 UTC',
  'dl-new': '10M tok/week DeepSeek V4.1 (1M ctx) · Mon 00:00 UTC',
  kitani: 'Bittensor SN132 · 20 RPM · 200 RPD · 00:00 UTC',
  tokenharbor: '60 RPM · 1,800 RPH · Rolling 7d :free pool',
  zro: 'MoonMath bare-metal · 256K ctx daily · 00:00 UTC',
  waterfall: '16 recurring -free models · Community daily · 00:00 UTC',
  llmtr: 'ISO 27001 · 14 standing $0 models · 00:00 UTC',
  gonka: '1M–1.2M chat tok/mo + 6M embed · Monthly reset',
  runcrate: 'Weekly recurring free workspace · Mon 00:00 UTC',
  routeway: '5–20 RPM · 200 RPD :free router · 00:00 UTC',
  merkium: 'EU Lab ZDR · 30 RPM · Charon 1.2 (1M) & Neptune 1.1',
  opentyphoon: 'SCB 10X Lab · 200 RPM · Typhoon v2.5 & OCR v1.5',
  plugsky: '30 RPM · 100–500 RPD permanent $0 · 00:00 UTC',
  malibu: 'Community Apple Silicon · 1M TPD · 00:00 UTC',
  synap402: 'US self-hosted ZDR · 10 RPM · 30K–100K TPD · 00:00 UTC',
  moondream: 'HIPAA ZDR Vision/OCR · $5/mo recurring credits',
  elevenlabs: '10,000 credits/mo (~10m TTS / 4.5h STT)',
  cartesia: '20,000 credits/mo Sonic 3.6 & Ink-2',
  inworld: '70 min/mo TTS + 400 min/mo STT · Monthly',
  'fish-audio': '8,000 credits/mo (~7m S3 Pro Free TTS) · Monthly',
};

const PROVIDER_BRAND_KEY_MAP: Readonly<Record<UpstreamProviderId, BrandKey>> = {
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
};

const ROW_HIGHLIGHT_BADGES: Partial<
  Record<UpstreamProviderId, { readonly label: string; readonly accent: 'emerald' | 'amber' | 'neutral' }>
> = {
  coarena: { label: '4 Free GPT-6 Models', accent: 'emerald' },
  kado: { label: '1,000 RPD · Ad-Funded', accent: 'amber' },
  'dl-new': { label: '10M tok/wk', accent: 'neutral' },
  kitani: { label: 'Bittensor · 200 RPD', accent: 'neutral' },
  tokenharbor: { label: '60 RPM · 7d Pool', accent: 'neutral' },
  waterfall: { label: '16 Free Models', accent: 'neutral' },
  llmtr: { label: '14 Free Models', accent: 'neutral' },
  gonka: { label: '1.2M tok/mo', accent: 'neutral' },
  runcrate: { label: 'Weekly Free', accent: 'neutral' },
  routeway: { label: '200 RPD', accent: 'neutral' },
  opentyphoon: { label: '200 RPM Lab', accent: 'neutral' },
  malibu: { label: '1M TPD', accent: 'neutral' },
  freeinference: { label: 'Harvard 1M Ctx', accent: 'amber' },
};

function formatCompliancePill(
  gate: ComplianceGate | undefined,
): { readonly label: string; readonly highlight: boolean } | null {
  switch (gate) {
    case 'data-sale-optin':
      return { label: 'Dataset Licensing', highlight: true };
    case 'ad-funded-non-zdr':
      return { label: 'Ad-Funded', highlight: true };
    case 'volunteer-gpu-non-zdr':
      return { label: 'Volunteer GPUs', highlight: true };
    case 'decentralized-miner-non-zdr':
      return { label: 'Decentralized', highlight: true };
    case 'prompt-archive-non-zdr':
      return { label: 'Prompt Archive', highlight: true };
    case 'free-tier-non-zdr':
      return { label: 'Free Non-ZDR', highlight: true };
    case 'upstream-free-non-zdr':
      return { label: 'Upstream Non-ZDR', highlight: false };
    case 'research-data-non-zdr':
      return { label: 'Research Data', highlight: true };
    case 'harvard-research-logging':
      return { label: 'Academic Logging', highlight: true };
    case 'amd-rocm-optin':
      return { label: 'ROCm Opt-In', highlight: true };
    case 'modelscope-cn-kyc':
      return { label: 'CN KYC', highlight: true };
    case 'nim-non-commercial':
    case 'cohere-non-commercial':
    case 'elevenlabs-non-commercial':
    case 'cartesia-non-commercial':
    case 'fish-non-commercial':
      return { label: 'Non-Commercial', highlight: false };
    case 'google-geo':
      return { label: 'Regional', highlight: false };
    default:
      return null;
  }
}

function PrivacyPolicyPill({ policy }: { readonly policy: PrivacyPolicy }) {
  if (policy === 'zdr') {
    return (
      <span
        dir="ltr"
        title="Zero Data Retention — eligible for :zdr routing"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10px] font-medium text-verified"
      >
        ZDR
      </span>
    );
  }
  if (policy === 'upstream-logs-no-train') {
    return (
      <span
        dir="ltr"
        title="Upstream may log or relay prompts (no model training); auto-blocked (422) under :zdr"
        className="inline-flex shrink-0 items-center rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-secondary-foreground"
      >
        Logs · No Train
      </span>
    );
  }
  return (
    <span
      dir="ltr"
      title="Non-ZDR: prompts may be logged, archived, or used for training — auto-blocked (422) under :zdr"
      className="inline-flex shrink-0 items-center rounded-full border border-degraded/45 bg-degraded/10 px-2 py-0.5 font-mono text-[10px] font-medium text-degraded"
    >
      Non-ZDR / Trains
    </span>
  );
}

function ProviderMark({
  providerId,
  size = 15,
  className,
}: {
  readonly providerId: UpstreamProviderId;
  readonly size?: number;
  readonly className?: string;
}) {
  return <BrandIcon brandKey={PROVIDER_BRAND_KEY_MAP[providerId]} size={size} className={className} />;
}

const keysUiLocaleCache = new Map<Locale, KeysUiStrings>([['en', EN_KEYS_UI]]);

async function loadKeysUiStrings(locale: Locale): Promise<KeysUiStrings> {
  const cached = keysUiLocaleCache.get(locale);
  if (cached) return cached;
  let loaded: KeysUiStrings;
  switch (locale) {
    case 'fa':
      loaded = (await import('./keys-console-locales/fa')).FA_KEYS_UI;
      break;
    case 'zh':
      loaded = (await import('./keys-console-locales/zh')).ZH_KEYS_UI;
      break;
    case 'es':
      loaded = (await import('./keys-console-locales/es')).ES_KEYS_UI;
      break;
    case 'en':
    default:
      loaded = EN_KEYS_UI;
      break;
  }
  keysUiLocaleCache.set(locale, loaded);
  return loaded;
}

const TOTAL_CATALOG_MODELS = new Set([
  ...ALL_MODELS.map((m) => m.id),
  ...MEDIA_MODELS.map((m) => m.id),
]).size;

interface UnlockedModelItem {
  readonly id: string;
  readonly name: string;
  readonly kind: 'llm' | 'media';
  readonly tagLabel: string;
  readonly isFlagship: boolean;
  readonly popularityRank: number;
  readonly matchedProviders: readonly UpstreamProviderId[];
}

interface ConnectedSourceSummary {
  readonly providerId: UpstreamProviderId;
  readonly shortName: string;
  readonly count: number;
}

function formatMediaModalityTag(modality: MediaModality): string {
  switch (modality) {
    case 'image':
      return 'Image';
    case 'audio-tts':
      return 'TTS';
    case 'audio-s2s':
      return 'Voice';
    case 'audio-stt':
      return 'STT';
    case 'music-midi':
      return 'Music';
    case '3d':
      return '3D';
    case 'video':
      return 'Video';
    case 'embeddings':
      return 'Embed';
    case 'rerank':
      return 'Rerank';
    case 'ocr':
      return 'OCR';
    case 'decision':
      return 'Decision';
  }
}

interface ScopableModelOption {
  readonly id: string;
  readonly name: string;
  readonly kind: 'llm' | 'media';
  readonly tagLabel: string;
  readonly isZdr: boolean;
  readonly isFlagship: boolean;
}

const SCOPABLE_CATALOG_MODELS: readonly ScopableModelOption[] = (() => {
  const seen = new Set<string>();
  const out: ScopableModelOption[] = [];
  for (const m of [...ALL_MODELS].sort((a, b) => a.popularityRank - b.popularityRank)) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({
      id: m.id,
      name: m.name,
      kind: 'llm',
      tagLabel: 'LLM',
      isZdr: m.privacyPolicy === 'zdr',
      isFlagship: Boolean(m.isFlagship),
    });
  }
  for (const m of [...MEDIA_MODELS].sort((a, b) => a.popularityRank - b.popularityRank)) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({
      id: m.id,
      name: m.name,
      kind: 'media',
      tagLabel: formatMediaModalityTag(m.modality),
      isZdr: m.privacyPolicy === 'zdr',
      isFlagship: Boolean(m.isFlagship),
    });
  }
  return out;
})();

const KEY_EXPIRY_OPTIONS: readonly { readonly value: KeyExpiryDays; readonly uiKey: 'ruleExpiryNever' | 'ruleExpiry24h' | 'ruleExpiry7d' | 'ruleExpiry30d' | 'ruleExpiry90d' }[] = [
  { value: null, uiKey: 'ruleExpiryNever' },
  { value: 1, uiKey: 'ruleExpiry24h' },
  { value: 7, uiKey: 'ruleExpiry7d' },
  { value: 30, uiKey: 'ruleExpiry30d' },
  { value: 90, uiKey: 'ruleExpiry90d' },
];

const KEY_RATE_LIMIT_OPTIONS: readonly KeyRateLimitRpm[] = [10, 30, 60, 120];

const KEY_SCOPE_OPTIONS: readonly {
  readonly value: KeyScopePreset;
  readonly uiKey:
    | 'ruleScopeAll'
    | 'ruleScopeZdr'
    | 'ruleScopeFast'
    | 'ruleScopeFlagship'
    | 'ruleScopeCustom';
}[] = [
  { value: 'all', uiKey: 'ruleScopeAll' },
  { value: 'zdr', uiKey: 'ruleScopeZdr' },
  { value: 'fast', uiKey: 'ruleScopeFast' },
  { value: 'flagship', uiKey: 'ruleScopeFlagship' },
  { value: 'custom', uiKey: 'ruleScopeCustom' },
];

function formatKeyExpiryBadge(
  expiresAtIso: string | null | undefined,
  nowMs: number,
  ui: KeysUiStrings,
): {
  readonly label: string;
  readonly tone: 'neutral' | 'urgent' | 'expired';
} | null {
  if (!expiresAtIso) return null;
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return null;
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) {
    return { label: ui.keyBadgeExpired, tone: 'expired' };
  }
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days >= 1) {
    return {
      label: formatMessage(ui.expiresInDays, { n: days }),
      tone: days <= 3 ? 'urgent' : 'neutral',
    };
  }
  return {
    label: formatMessage(ui.expiresInHours, { n: Math.max(1, hours) }),
    tone: 'urgent',
  };
}

function getComplianceForProvider(
  providerId: UpstreamProviderId,
  ui: KeysUiStrings,
): ComplianceItem | undefined {
  const gate = PROVIDER_METADATA[providerId]?.complianceGate;
  return gate ? ui.complianceByGate[gate] : undefined;
}

function getGroupForByokProvider(providerId: UpstreamProviderId): ByokGroupKey | null {
  if (CORE_CLOUD_BYOK_IDS.includes(providerId)) return 'core';
  if (NON_ZDR_HIGH_QUOTA_BYOK_IDS.includes(providerId)) return 'nonzdr';
  if (OPTIN_REGIONAL_BYOK_IDS.includes(providerId)) return 'optin';
  if ((MEDIA_ONLY_PROVIDER_IDS as readonly string[]).includes(providerId)) return 'media';
  return null;
}

function formatExpiryCountdown(
  expiresAtIso: string | null,
  nowMs: number,
  ui: KeysUiStrings,
): {
  readonly label: string;
  readonly urgent: boolean;
  readonly expired: boolean;
} | null {
  if (!expiresAtIso) return null;
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return null;
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) {
    return { label: ui.expiredReconnect, urgent: true, expired: true };
  }
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days >= 1) {
    return {
      label: formatMessage(ui.expiresInDays, { n: days }),
      urgent: days <= 5,
      expired: false,
    };
  }
  return {
    label: formatMessage(ui.expiresInHours, { n: Math.max(1, hours) }),
    urgent: true,
    expired: false,
  };
}

function suggestNextKeyLabel(existing: readonly StoredCredentialItem[]): string {
  const labels = new Set(existing.map((c) => c.keyLabel));
  if (!labels.has('primary')) return 'primary';
  let idx = 2;
  while (labels.has(`backup-${idx}`)) idx++;
  return `backup-${idx}`;
}

function isByokProviderId(id: string | null): id is UpstreamProviderId {
  return Boolean(id && ALL_BYOK_ID_SET.has(id));
}

export function KeysConsole({
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
  localDemoAllowed = false,
  initialDemoSignedIn = false,
}: KeysConsoleProps) {
  const searchParams = useSearchParams();
  const {
    directory,
    apiBaseUrl,
    openProofForModel,
    openCalculator,
    lastMintedKey,
    setLastMintedKey,
  } = useWireseal();
  const { t, locale } = useI18n();
  const [uiByLocale, setUiByLocale] = React.useState<Partial<Record<Locale, KeysUiStrings>>>(
    () => ({
      en: EN_KEYS_UI,
      ...(keysUiLocaleCache.has(locale) ? { [locale]: keysUiLocaleCache.get(locale) } : {}),
    }),
  );

  React.useEffect(() => {
    if (locale === 'en' || uiByLocale[locale]) return;
    let cancelled = false;
    void loadKeysUiStrings(locale).then((loaded) => {
      if (cancelled) return;
      setUiByLocale((prev) => (prev[locale] === loaded ? prev : { ...prev, [locale]: loaded }));
    });
    return () => {
      cancelled = true;
    };
  }, [locale, uiByLocale]);

  const ui = uiByLocale[locale] ?? EN_KEYS_UI;
  const { data: session, isPending: sessionPending } = useSession();
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const tabParam = searchParams.get('tab')?.trim() ?? null;
  const connectedParam = searchParams.get('connected')?.trim() ?? null;
  const cancelledParam = searchParams.get('oauth_cancelled')?.trim() ?? null;
  const oauthErrorParam = searchParams.get('oauth_error')?.trim() ?? null;
  const linkedParam = searchParams.get('linked')?.trim() ?? null;
  const linkErrorParam = searchParams.get('link_error')?.trim() ?? null;
  const noticeParam = searchParams.get('notice')?.trim() ?? null;
  const focusedProviderParam = searchParams.get('provider')?.trim() ?? null;
  const autoKeyParam = searchParams.get('auto_key')?.trim() ?? null;
  const modelParam = searchParams.get('model')?.trim() ?? null;
  const [noticeDismissed, setNoticeDismissed] = React.useState(false);
  const [linkBannerDismissed, setLinkBannerDismissed] = React.useState(false);

  React.useEffect(() => {
    setLinkBannerDismissed(false);
  }, [linkedParam, linkErrorParam]);

  const [consoleTab, setConsoleTab] = React.useState<ConsoleTab>(() => {
    if (tabParam === 'usage') return 'usage';
    if (comboParam || tabParam === 'combos') return 'combos';
    if (focusedProviderParam || tabParam === 'sources') return 'sources';
    return 'keys';
  });

  const [demoSignedIn, setDemoSignedIn] = React.useState(initialDemoSignedIn);
  const [email, setEmail] = React.useState('');
  const [emailFormEngaged, setEmailFormEngaged] = React.useState(false);
  const [magicLinkSent, setMagicLinkSent] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [authBusy, setAuthBusy] = React.useState(false);
  const [magicTurnstileToken, setMagicTurnstileToken] = React.useState('');
  const [magicTurnstileNonce, setMagicTurnstileNonce] = React.useState(0);
  const [mintTurnstileToken, setMintTurnstileToken] = React.useState('');
  const [mintTurnstileNonce, setMintTurnstileNonce] = React.useState(0);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [hasLoadedKeys, setHasLoadedKeys] = React.useState(false);
  const [createBarOpen, setCreateBarOpen] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default Key');
  const [newKeyZdrOnly, setNewKeyZdrOnly] = React.useState(false);
  const [keyRulesOpen, setKeyRulesOpen] = React.useState(false);
  const [newKeyExpiryDays, setNewKeyExpiryDays] = React.useState<KeyExpiryDays>(null);
  const [newKeyRateLimit, setNewKeyRateLimit] = React.useState<KeyRateLimitRpm>(120);
  const [newKeyScopePreset, setNewKeyScopePreset] = React.useState<KeyScopePreset>('all');
  const [newKeyAllowedModels, setNewKeyAllowedModels] = React.useState<string[]>([]);
  const [customModelSearch, setCustomModelSearch] = React.useState('');
  const [newKeyRedactSecrets, setNewKeyRedactSecrets] = React.useState(false);
  const [newKeyCompactContext, setNewKeyCompactContext] = React.useState(false);
  const [newKeyCacheEnabled, setNewKeyCacheEnabled] = React.useState(false);
  const [usageRefreshSignal, setUsageRefreshSignal] = React.useState(0);
  const [minting, setMinting] = React.useState(false);
  const [mintError, setMintError] = React.useState<string | null>(null);
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [autoMintedBanner, setAutoMintedBanner] = React.useState(false);
  const [autoMintedModel, setAutoMintedModel] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [baseUrlCopied, setBaseUrlCopied] = React.useState(false);
  const revealRequestedRef = React.useRef(false);
  const createKeyInputRef = React.useRef<HTMLInputElement | null>(null);
  const baseUrlTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockedPanelRef = React.useRef<HTMLElement | null>(null);
  const oauthSectionRef = React.useRef<HTMLElement | null>(null);
  const zeroSignupSectionRef = React.useRef<HTMLElement | null>(null);
  const byokSectionRef = React.useRef<HTMLElement | null>(null);
  const [quickStartDismissed, setQuickStartDismissed] = React.useState(false);

  // Unified Free-Pool Telemetry HUD & Account Identities
  const [telemetry, setTelemetry] = React.useState<AccountTelemetryPayload | null>(null);
  const [identities, setIdentities] = React.useState<AccountIdentities | null>(null);
  const [linkGithubBusy, setLinkGithubBusy] = React.useState(false);
  const [linkEmailInput, setLinkEmailInput] = React.useState('');
  const [linkEmailBusy, setLinkEmailBusy] = React.useState(false);
  const [linkInlineFeedback, setLinkInlineFeedback] = React.useState<{
    readonly status: 'ok' | 'error';
    readonly message: string;
  } | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  // Real Gateway Verification Ping state
  const [pinging, setPinging] = React.useState(false);
  const [pingState, setPingState] = React.useState<GatewayPingState>({ connected: false });

  // Provider Vault, OAuth Availability, Remote Cloud Pools & Collapsible Grouped BYOK
  const [oauthAvailability, setOauthAvailability] =
    React.useState<OAuthAvailability>(DEFAULT_OAUTH_AVAILABILITY);
  const [byokMode, setByokMode] = React.useState<'vault' | 'stateless'>('vault');
  const [byokFilter, setByokFilter] = React.useState<ByokFilter>('all');
  const [openGroups, setOpenGroups] = React.useState<Record<ByokGroupKey, boolean>>(() => {
    const focusedGroup = isByokProviderId(focusedProviderParam)
      ? getGroupForByokProvider(focusedProviderParam)
      : null;
    return {
      core: true,
      nonzdr: true,
      optin: focusedGroup === 'optin',
      media: focusedGroup === 'media',
    };
  });
  const [expandedProviderId, setExpandedProviderId] = React.useState<UpstreamProviderId | null>(
    () => (isByokProviderId(focusedProviderParam) ? focusedProviderParam : null),
  );
  const [oauthBackupOpen, setOauthBackupOpen] = React.useState<Record<string, boolean>>({});
  const [hordePersonalKeyOpen, setHordePersonalKeyOpen] = React.useState(false);
  const [credentials, setCredentials] = React.useState<StoredCredentialItem[]>([]);
  const [providerInputs, setProviderInputs] = React.useState<Record<string, string>>({});
  const [providerLabels, setProviderLabels] = React.useState<Record<string, string>>({});
  const [providerAttested, setProviderAttested] = React.useState<Record<string, boolean>>({});
  const [providerSaving, setProviderSaving] = React.useState<Record<string, boolean>>({});
  const [providerFeedback, setProviderFeedback] = React.useState<
    Record<string, ProviderTestFeedback>
  >({});

  // Live OAuth Provider Balances (OpenRouter Free)
  const [balances, setBalances] = React.useState<CredentialBalancesPayload['balances']>({});
  const [balancesLoading, setBalancesLoading] = React.useState(false);

  // Quick Add Any Key (Auto-Detect)
  const [quickKey, setQuickKey] = React.useState('');
  const [quickManualProvider, setQuickManualProvider] = React.useState<UpstreamProviderId | ''>('');
  const [quickAttested, setQuickAttested] = React.useState(false);
  const [quickSaving, setQuickSaving] = React.useState(false);
  const [quickTesting, setQuickTesting] = React.useState(false);
  const [quickFeedback, setQuickFeedback] = React.useState<ProviderTestFeedback | null>(null);

  const isAuthenticated = Boolean(session?.user) || demoSignedIn;
  const apiBase = apiBaseUrl;
  const baseEndpoint = `${apiBase}/v1`;
  const totalCatalogModels = TOTAL_CATALOG_MODELS;
  const modelQuerySuffix = modelParam ? `?model=${encodeURIComponent(modelParam)}` : '';
  const connectGuideHref =
    autoMintedModel || modelParam
      ? `/connect?model=${encodeURIComponent(autoMintedModel || modelParam || '')}`
      : '/connect';

  React.useEffect(() => {
    return () => {
      if (baseUrlTimerRef.current) clearTimeout(baseUrlTimerRef.current);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // Refresh clock once a minute for reset/expiry countdowns
  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const visibleOAuthCards = React.useMemo<readonly OAuthCardDef[]>(() => {
    const extras = ENV_GATED_OAUTH_CARDS.filter((card) => oauthAvailability[card.availabilityKey]);
    return [...ZERO_REG_OAUTH_CARDS, ...extras];
  }, [oauthAvailability]);

  const modelCountsByProvider = React.useMemo(() => {
    const counts = new Map<UpstreamProviderId, number>();
    for (const p of PROVIDER_LIST) {
      const llmCount = directory.models.filter((entry) =>
        entry.model.routes.some((r) => r.provider === p.id),
      ).length;
      const mediaCount = MEDIA_MODELS.filter((m) =>
        m.routes.some((r) => r.provider === p.id),
      ).length;
      counts.set(p.id, llmCount + mediaCount);
    }
    return counts;
  }, [directory.models]);

  const credsByProvider = React.useMemo(() => {
    const map = new Map<string, StoredCredentialItem[]>();
    for (const cred of credentials) {
      const list = map.get(cred.provider) ?? [];
      list.push(cred);
      map.set(cred.provider, list);
    }
    return map;
  }, [credentials]);

  const activeConnectedProviderIds = React.useMemo<readonly UpstreamProviderId[]>(() => {
    const out: UpstreamProviderId[] = [];
    for (const provider of PROVIDER_LIST) {
      const list = credsByProvider.get(provider.id) ?? [];
      const hasValid = list.some((c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs);
      if (hasValid) out.push(provider.id);
    }
    return out;
  }, [credsByProvider, nowMs]);

  const activeConnectedProviderCount = activeConnectedProviderIds.length;

  const { unlockedModels, unlockedLlmCount, unlockedMediaCount, connectedSourceSummaries } =
    React.useMemo(() => {
      if (activeConnectedProviderIds.length === 0) {
        return {
          unlockedModels: [] as readonly UnlockedModelItem[],
          unlockedLlmCount: 0,
          unlockedMediaCount: 0,
          connectedSourceSummaries: [] as readonly ConnectedSourceSummary[],
        };
      }

      const activeSet = new Set<UpstreamProviderId>(activeConnectedProviderIds);
      const seenIds = new Set<string>();
      const llms: UnlockedModelItem[] = [];
      const media: UnlockedModelItem[] = [];
      const countByProvider = new Map<UpstreamProviderId, number>();

      const sortedLlms = [...ALL_MODELS].sort((a, b) => a.popularityRank - b.popularityRank);
      for (const m of sortedLlms) {
        if (seenIds.has(m.id)) continue;
        const matched: UpstreamProviderId[] = [];
        for (const route of m.routes) {
          if (activeSet.has(route.provider) && !matched.includes(route.provider)) {
            matched.push(route.provider);
          }
        }
        if (matched.length > 0) {
          seenIds.add(m.id);
          llms.push({
            id: m.id,
            name: m.name,
            kind: 'llm',
            tagLabel: 'LLM',
            isFlagship: Boolean(m.isFlagship),
            popularityRank: m.popularityRank,
            matchedProviders: matched,
          });
          for (const p of matched) {
            countByProvider.set(p, (countByProvider.get(p) ?? 0) + 1);
          }
        }
      }

      const sortedMedia = [...MEDIA_MODELS].sort((a, b) => a.popularityRank - b.popularityRank);
      for (const m of sortedMedia) {
        if (seenIds.has(m.id)) continue;
        const matched: UpstreamProviderId[] = [];
        for (const route of m.routes) {
          if (activeSet.has(route.provider) && !matched.includes(route.provider)) {
            matched.push(route.provider);
          }
        }
        if (matched.length > 0) {
          seenIds.add(m.id);
          media.push({
            id: m.id,
            name: m.name,
            kind: 'media',
            tagLabel: formatMediaModalityTag(m.modality),
            isFlagship: Boolean(m.isFlagship),
            popularityRank: m.popularityRank,
            matchedProviders: matched,
          });
          for (const p of matched) {
            countByProvider.set(p, (countByProvider.get(p) ?? 0) + 1);
          }
        }
      }

      const summaries: ConnectedSourceSummary[] = activeConnectedProviderIds
        .map((providerId) => ({
          providerId,
          shortName: PROVIDER_METADATA[providerId].shortName,
          count: countByProvider.get(providerId) ?? 0,
        }))
        .sort((a, b) => b.count - a.count);

      return {
        unlockedModels: [...llms, ...media],
        unlockedLlmCount: llms.length,
        unlockedMediaCount: media.length,
        connectedSourceSummaries: summaries,
      };
    }, [activeConnectedProviderIds]);

  const unlockedTotal = unlockedModels.length;

  const connectedByokCount = React.useMemo(() => {
    let count = 0;
    for (const p of ALL_BYOK_PROVIDERS) {
      if ((credsByProvider.get(p.id)?.length ?? 0) > 0) count++;
    }
    return count;
  }, [credsByProvider]);

  const retiredCredentials = React.useMemo(
    () => credentials.filter((c) => isRetiredProvider(c.provider)),
    [credentials],
  );

  const filteredByokProviders = React.useMemo(() => {
    switch (byokFilter) {
      case 'connected':
        return ALL_BYOK_PROVIDERS.filter((p) => (credsByProvider.get(p.id)?.length ?? 0) > 0);
      case 'core':
        return CORE_CLOUD_BYOK_PROVIDERS;
      case 'nonzdr':
        return NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS;
      case 'optin':
        return OPTIN_REGIONAL_BYOK_PROVIDERS;
      case 'media':
        return MEDIA_BYOK_PROVIDERS;
      case 'all':
      default:
        return ALL_BYOK_PROVIDERS;
    }
  }, [byokFilter, credsByProvider]);

  const authHeaders = React.useCallback((): HeadersInit => {
    return demoSignedIn && !session?.user ? { 'x-wireseal-demo-session': '1' } : {};
  }, [demoSignedIn, session?.user]);

  const loadConsoleData = React.useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingKeys(true);
    try {
      const [keysRes, credsRes, telemetryRes, identitiesRes] = await Promise.all([
        fetch('/api/keys', { headers: authHeaders() }),
        fetch('/api/credentials', { headers: authHeaders() }),
        fetch('/api/keys/telemetry?days=7', { headers: authHeaders() }).catch(() => null),
        fetch('/api/account/identities', { headers: authHeaders() }).catch(() => null),
      ]);
      if (keysRes.ok) {
        const data = (await keysRes.json()) as { keys: ApiKeyItem[] };
        setKeys(data.keys);
        if (data.keys.some((k) => k.requestCount > 0)) {
          setPingState((prev) => (prev.error ? prev : { ...prev, connected: true }));
        }
      }
      if (credsRes.ok) {
        const data = (await credsRes.json()) as {
          credentials: StoredCredentialItem[];
          oauthAvailability?: Partial<OAuthAvailability>;
        };
        setCredentials(data.credentials);
        if (data.oauthAvailability) {
          setOauthAvailability({
            openrouter: data.oauthAvailability.openrouter ?? true,
            bazaarlink: data.oauthAvailability.bazaarlink ?? true,
            orcarouter: data.oauthAvailability.orcarouter ?? true,
            kilo: data.oauthAvailability.kilo ?? true,
            cloudflare: Boolean(data.oauthAvailability.cloudflare),
            kado: Boolean(data.oauthAvailability.kado),
          });
        }
      }
      if (telemetryRes?.ok) {
        const data = (await telemetryRes.json()) as AccountTelemetryPayload;
        setTelemetry(data);
      }
      if (identitiesRes?.ok) {
        const data = (await identitiesRes.json()) as AccountIdentities;
        if (data && typeof data.userId === 'string') {
          setIdentities(data);
        }
      }
    } finally {
      setLoadingKeys(false);
      setHasLoadedKeys(true);
    }
  }, [authHeaders, isAuthenticated]);

  React.useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  React.useEffect(() => {
    if (tabParam === 'usage') {
      setConsoleTab('usage');
    } else if (comboParam || tabParam === 'combos') {
      setConsoleTab('combos');
    } else if (focusedProviderParam || tabParam === 'sources') {
      setConsoleTab('sources');
      if (isByokProviderId(focusedProviderParam)) {
        setByokFilter('all');
        const targetGroup = getGroupForByokProvider(focusedProviderParam);
        if (targetGroup) {
          setOpenGroups((prev) => ({ ...prev, [targetGroup]: true }));
        }
        setExpandedProviderId(focusedProviderParam);
      }
      if (focusedProviderParam && typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(
              `[data-provider-row="${CSS.escape(focusedProviderParam)}"]`,
            )
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      }
    } else if (tabParam === 'keys') {
      setConsoleTab('keys');
    }
  }, [comboParam, focusedProviderParam, tabParam]);

  React.useEffect(() => {
    if (localDemoAllowed && !session?.user && connectedParam) {
      setDemoSignedIn(true);
    }
  }, [connectedParam, localDemoAllowed, session?.user]);

  // Consume one-time AES-256-GCM reveal cookie once when arriving with `?auto_key=1`
  React.useEffect(() => {
    if (!isAuthenticated || autoKeyParam !== '1' || revealRequestedRef.current) return;
    revealRequestedRef.current = true;

    void fetch('/api/keys/consume-reveal', {
      method: 'POST',
      headers: authHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          key?: string | null;
          model?: string | null;
        };
        if (data.key) {
          setRevealedKey(data.key);
          setLastMintedKey(data.key);
          setAutoMintedBanner(true);
          if (data.model) {
            setAutoMintedModel(data.model);
          }
          void loadConsoleData();
        }
      })
      .catch(() => {
        // Ignore silent reveal errors
      });
  }, [authHeaders, autoKeyParam, isAuthenticated, loadConsoleData, setLastMintedKey]);

  function handleCopyBaseUrl() {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(baseEndpoint).catch(() => {});
    }
    setBaseUrlCopied(true);
    if (baseUrlTimerRef.current) clearTimeout(baseUrlTimerRef.current);
    baseUrlTimerRef.current = setTimeout(() => setBaseUrlCopied(false), 1500);
  }

  function handleHeroNewKeyClick() {
    if (consoleTab !== 'keys') {
      setConsoleTab('keys');
      setCreateBarOpen(true);
    } else {
      setCreateBarOpen((prev) => (keys.length === 0 ? true : !prev));
    }
    window.requestAnimationFrame(() => {
      createKeyInputRef.current?.focus();
    });
  }

  function handleJumpToUnlockedModels() {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    const behavior: ScrollBehavior = reduceMotion ? 'auto' : 'smooth';
    if (consoleTab !== 'keys') {
      setConsoleTab('keys');
      scrollTimerRef.current = setTimeout(() => {
        unlockedPanelRef.current?.scrollIntoView({ behavior, block: 'start' });
      }, 180);
    } else {
      unlockedPanelRef.current?.scrollIntoView({ behavior, block: 'start' });
    }
  }

  function handleConnectOAuthFromInspector() {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    const behavior: ScrollBehavior = reduceMotion ? 'auto' : 'smooth';
    setConsoleTab('sources');
    scrollTimerRef.current = setTimeout(() => {
      oauthSectionRef.current?.scrollIntoView({ behavior, block: 'start' });
    }, 180);
  }

  async function handleGithubSignIn() {
    setAuthError(null);
    if (!isGithubOAuthConfigured) {
      setAuthError(
        localDemoAllowed ? ui.errGithubNotConfiguredLocal : ui.errGithubNotConfigured,
      );
      return;
    }
    setAuthBusy(true);
    try {
      await signIn.social({ provider: 'github', callbackURL: '/keys' });
    } catch {
      setAuthError(ui.errGithubFailed);
      setAuthBusy(false);
    }
  }

  async function handleMagicLinkSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim()) return;
    setAuthError(null);
    if (!isDatabaseConfigured) {
      setAuthError(localDemoAllowed ? ui.errDbNotConfiguredLocal : ui.errDbNotConfigured);
      return;
    }
    setAuthBusy(true);
    try {
      const result = await authClient.signIn.magicLink({
        email: email.trim(),
        callbackURL: '/keys',
        ...(magicTurnstileToken
          ? {
              fetchOptions: {
                headers: {
                  'X-Turnstile-Token': magicTurnstileToken,
                },
              },
            }
          : {}),
      });
      if (result.error) {
        setAuthError(result.error.message ?? ui.errMagicLinkFailed);
      } else {
        setMagicLinkSent(true);
      }
    } catch {
      setAuthError(ui.errMagicLinkRequest);
    } finally {
      setAuthBusy(false);
      setMagicTurnstileNonce((n) => n + 1);
    }
  }

  const filteredCustomModels = React.useMemo(() => {
    const q = customModelSearch.trim().toLowerCase();
    if (!q) return SCOPABLE_CATALOG_MODELS;
    return SCOPABLE_CATALOG_MODELS.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.tagLabel.toLowerCase().includes(q),
    );
  }, [customModelSearch]);

  const activeCustomRuleCount = React.useMemo(() => {
    let count = 0;
    if (newKeyExpiryDays !== null) count++;
    if (newKeyRateLimit !== 120) count++;
    if (newKeyScopePreset !== 'all') count++;
    if (newKeyRedactSecrets) count++;
    if (newKeyCompactContext) count++;
    if (newKeyCacheEnabled) count++;
    return count;
  }, [
    newKeyCacheEnabled,
    newKeyCompactContext,
    newKeyExpiryDays,
    newKeyRateLimit,
    newKeyRedactSecrets,
    newKeyScopePreset,
  ]);

  function resetKeyRules() {
    setNewKeyZdrOnly(false);
    setNewKeyExpiryDays(null);
    setNewKeyRateLimit(120);
    setNewKeyScopePreset('all');
    setNewKeyAllowedModels([]);
    setCustomModelSearch('');
    setNewKeyRedactSecrets(false);
    setNewKeyCompactContext(false);
    setNewKeyCacheEnabled(false);
    setMintError(null);
  }

  function handleSelectScopePreset(preset: KeyScopePreset) {
    setMintError(null);
    setNewKeyScopePreset((prev) => {
      if (preset === 'zdr') {
        setNewKeyZdrOnly(true);
      } else if (preset === 'all') {
        setNewKeyZdrOnly(false);
      } else if (prev === 'zdr') {
        setNewKeyZdrOnly(false);
      }
      return preset;
    });
  }

  function handleToggleZdrPill(checked: boolean) {
    setNewKeyZdrOnly(checked);
    if (checked && newKeyScopePreset === 'all') {
      setNewKeyScopePreset('zdr');
    } else if (!checked && newKeyScopePreset === 'zdr') {
      setNewKeyScopePreset('all');
    }
  }

  function handleToggleAllowedModel(modelId: string) {
    setMintError(null);
    setNewKeyAllowedModels((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= 50) return prev;
      return [...prev, modelId];
    });
  }

  async function handleMintKey(event?: React.FormEvent) {
    event?.preventDefault();
    if (newKeyScopePreset === 'custom' && newKeyAllowedModels.length === 0) {
      setKeyRulesOpen(true);
      setMintError(ui.ruleCustomEmptyHint);
      return;
    }
    setMinting(true);
    setMintError(null);
    const effectiveZdrOnly = newKeyZdrOnly || newKeyScopePreset === 'zdr';
    const effectiveAllowedModels = newKeyScopePreset === 'custom' ? newKeyAllowedModels : [];
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'create',
          name: newKeyName.trim() || 'Wireseal Key',
          zdrOnly: effectiveZdrOnly,
          expiresInDays: newKeyExpiryDays,
          rateLimitMax: newKeyRateLimit,
          scopePreset: newKeyScopePreset,
          allowedModels: effectiveAllowedModels,
          redactSecrets: newKeyRedactSecrets,
          compactContext: newKeyCompactContext,
          cacheEnabled: newKeyCacheEnabled,
          ...(mintTurnstileToken ? { turnstileToken: mintTurnstileToken } : {}),
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as {
          id: string;
          name: string;
          start: string;
          prefix: string;
          enabled?: boolean;
          zdrOnly: boolean;
          expiresAt?: string | null;
          rateLimitMax?: number | null;
          scopePreset?: KeyScopePreset | null;
          allowedModels?: readonly string[] | null;
          redactSecrets?: boolean;
          compactContext?: boolean;
          cacheEnabled?: boolean;
          plaintextKey: string;
          createdAt: string;
        };
        const fallbackExpiresAt =
          newKeyExpiryDays !== null
            ? new Date(Date.now() + newKeyExpiryDays * 86_400_000).toISOString()
            : null;
        setAutoMintedBanner(false);
        setRevealedKey(created.plaintextKey);
        setLastMintedKey(created.plaintextKey);
        setCreateBarOpen(false);
        setKeyRulesOpen(false);
        setKeys((prev) => [
          {
            id: created.id,
            name: created.name,
            start: created.start,
            prefix: created.prefix,
            enabled: created.enabled ?? true,
            createdAt: created.createdAt,
            lastRequest: null,
            requestCount: 0,
            expiresAt: created.expiresAt !== undefined ? created.expiresAt : fallbackExpiresAt,
            rateLimitMax: created.rateLimitMax ?? newKeyRateLimit,
            zdrOnly: Boolean(created.zdrOnly ?? effectiveZdrOnly),
            scopePreset: created.scopePreset ?? newKeyScopePreset,
            allowedModels: created.allowedModels ?? effectiveAllowedModels,
            redactSecrets: created.redactSecrets ?? newKeyRedactSecrets,
            compactContext: created.compactContext ?? newKeyCompactContext,
            cacheEnabled: created.cacheEnabled ?? newKeyCacheEnabled,
          },
          ...prev,
        ]);
        resetKeyRules();
      } else {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setMintError(errData.error ?? formatMessage(ui.errMintGeneric, { status: res.status }));
      }
    } catch {
      setMintError(ui.errMintNetwork);
    } finally {
      setMinting(false);
      setMintTurnstileNonce((n) => n + 1);
    }
  }

  async function handleRevokeKey(id: string) {
    setRevokingId(id);
    try {
      const revokedTarget = keys.find((k) => k.id === id);
      const res = await fetch('/api/keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setKeys((prev) => prev.filter((k) => k.id !== id));
        if (revokedTarget?.start) {
          if (revealedKey?.startsWith(revokedTarget.start)) {
            setRevealedKey(null);
          }
          if (lastMintedKey?.startsWith(revokedTarget.start)) {
            setLastMintedKey(null);
          }
        }
      }
    } finally {
      setRevokingId(null);
    }
  }

  async function handleTestPing() {
    setPinging(true);
    setPingState((prev) => ({ ...prev, error: undefined }));
    try {
      const inMemoryKey = revealedKey ?? lastMintedKey ?? undefined;
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'ping',
          keyId: keys[0]?.id,
          ...(inMemoryKey ? { apiKey: inMemoryKey } : {}),
        }),
      });
      const data = (await res.json()) as GatewayPingState;
      if (!res.ok || !data.connected) {
        setPingState({
          connected: false,
          error: data.error ?? formatMessage(ui.errPingFailed, { status: res.status }),
        });
        return;
      }
      setPingState({
        connected: true,
        latencyMs: data.latencyMs,
        upstreamProvider: data.upstreamProvider,
        modelServed: data.modelServed,
        toolCallSafety: data.toolCallSafety,
        zdrEnforced: data.zdrEnforced,
        receiptId: data.receiptId,
        verifyUrl: data.verifyUrl,
        receipt: data.receipt,
      });
      await loadConsoleData();
      setUsageRefreshSignal((n) => n + 1);
    } catch {
      setPingState({
        connected: false,
        error: ui.errPingNetwork,
      });
    } finally {
      setPinging(false);
    }
  }

  async function handleTestProviderKey(provider: UpstreamProviderId) {
    const rawKey = (providerInputs[provider] ?? '').trim();
    if (!rawKey) return;

    setProviderFeedback((prev) => ({
      ...prev,
      [provider]: { status: 'testing', message: ui.testingEndpoint },
    }));

    try {
      const res = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider, apiKey: rawKey }),
      });
      const json = (await res.json()) as {
        valid?: boolean;
        warning?: 'rate_limited';
        detail?: string;
        error?: string;
      };
      if (json.valid) {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: json.warning === 'rate_limited' ? 'warning' : 'valid',
            message: json.detail ?? ui.keyAuthenticated,
          },
        }));
      } else {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: 'error',
            message: json.error ?? formatMessage(ui.validationFailed, { status: res.status }),
          },
        }));
      }
    } catch {
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: {
          status: 'error',
          message: ui.networkErrorTest,
        },
      }));
    }
  }

  async function handleSaveProviderKey(
    provider: UpstreamProviderId,
    options?: {
      readonly secretOverride?: string;
      readonly credentialType?: StoredCredentialType;
      readonly complianceOverride?: boolean;
    },
  ) {
    const rawKey = (options?.secretOverride ?? providerInputs[provider] ?? '').trim();
    if (!rawKey) return;

    const existingList = credsByProvider.get(provider) ?? [];
    const effectiveLabel =
      (providerLabels[provider] ?? '').trim() || suggestNextKeyLabel(existingList);
    const attested = options?.complianceOverride ?? Boolean(providerAttested[provider]);
    const credType: StoredCredentialType = options?.credentialType ?? 'byok';

    setProviderSaving((prev) => ({ ...prev, [provider]: true }));
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider,
          keyLabel: effectiveLabel,
          credentialType: credType,
          apiKey: rawKey,
          secret: rawKey,
          complianceAttested: attested,
          complianceAccepted: attested,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setProviderFeedback((prev) => ({
          ...prev,
          [provider]: {
            status: 'error',
            message: data.error ?? ui.saveFailed,
          },
        }));
        return;
      }

      setProviderInputs((prev) => ({ ...prev, [provider]: '' }));
      setProviderLabels((prev) => ({ ...prev, [provider]: '' }));
      setProviderAttested((prev) => ({ ...prev, [provider]: false }));
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: {
          status: 'valid',
          message:
            credType === 'zero-signup-cloud'
              ? formatMessage(ui.enabledRemotePoolMsg, {
                  provider: PROVIDER_METADATA[provider].shortName,
                })
              : formatMessage(ui.savedSlotMsg, { label: effectiveLabel }),
        },
      }));
      await loadConsoleData();
      if (provider === 'openrouter') {
        void loadBalances();
      }
    } catch {
      setProviderFeedback((prev) => ({
        ...prev,
        [provider]: { status: 'error', message: ui.networkErrorSave },
      }));
    } finally {
      setProviderSaving((prev) => ({ ...prev, [provider]: false }));
    }
  }

  async function handleRemoveCredential(provider: string, keyLabel?: string) {
    await fetch('/api/credentials', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ provider, ...(keyLabel ? { keyLabel } : {}) }),
    });
    setProviderFeedback((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    await loadConsoleData();
  }

  const openrouterCreds = credsByProvider.get('openrouter') ?? [];

  const hasActiveOAuthBalanceTarget = React.useMemo(() => {
    return openrouterCreds.some((c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs);
  }, [openrouterCreds, nowMs]);

  const loadBalances = React.useCallback(async () => {
    if (!isAuthenticated || demoSignedIn || !hasActiveOAuthBalanceTarget) return;
    setBalancesLoading(true);
    try {
      const res = await fetch('/api/credentials/balances', { headers: authHeaders() });
      if (res.ok) {
        const data = (await res.json()) as CredentialBalancesPayload;
        setBalances(data.balances ?? {});
      }
    } catch {
      // Non-fatal balance check error
    } finally {
      setBalancesLoading(false);
    }
  }, [authHeaders, demoSignedIn, hasActiveOAuthBalanceTarget, isAuthenticated]);

  React.useEffect(() => {
    if (isAuthenticated && !demoSignedIn && hasActiveOAuthBalanceTarget) {
      void loadBalances();
    } else {
      setBalances({});
    }
  }, [demoSignedIn, hasActiveOAuthBalanceTarget, isAuthenticated, loadBalances]);

  const quickDetectedProvider = React.useMemo(
    () => detectProviderFromKeyPrefix(quickKey),
    [quickKey],
  );
  const quickEffectiveProvider: UpstreamProviderId | '' =
    quickDetectedProvider ?? quickManualProvider;
  const quickCompliance = quickEffectiveProvider
    ? getComplianceForProvider(quickEffectiveProvider, ui)
    : undefined;

  async function handleQuickTestKey() {
    const trimmed = quickKey.trim();
    if (!trimmed || !quickEffectiveProvider) return;
    setQuickTesting(true);
    setQuickFeedback({ status: 'testing', message: ui.testingEndpoint });
    try {
      const res = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ provider: quickEffectiveProvider, apiKey: trimmed }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        valid?: boolean;
        warning?: 'rate_limited';
        detail?: string;
        error?: string;
      };
      if (json.valid) {
        setQuickFeedback({
          status: json.warning === 'rate_limited' ? 'warning' : 'valid',
          message: json.detail ?? ui.keyAuthenticated,
        });
      } else {
        setQuickFeedback({
          status: 'error',
          message: json.error ?? formatMessage(ui.validationFailed, { status: res.status }),
        });
      }
    } catch {
      setQuickFeedback({ status: 'error', message: ui.networkErrorTest });
    } finally {
      setQuickTesting(false);
    }
  }

  async function handleQuickSaveKey(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = quickKey.trim();
    if (!trimmed || !quickEffectiveProvider) return;
    if (quickCompliance && !quickAttested) {
      setQuickFeedback({
        status: 'error',
        message: ui.confirmComplianceFirst,
      });
      return;
    }

    const existingList = credsByProvider.get(quickEffectiveProvider) ?? [];
    const effectiveLabel = suggestNextKeyLabel(existingList);
    const isZeroSignup =
      (quickEffectiveProvider === 'aihorde' && trimmed === '0000000000') ||
      (quickEffectiveProvider === 'blockrun' && trimmed === 'keyless');

    setQuickSaving(true);
    setQuickFeedback(null);
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider: quickEffectiveProvider,
          keyLabel: effectiveLabel,
          credentialType: isZeroSignup ? 'zero-signup-cloud' : 'byok',
          apiKey: trimmed,
          secret: trimmed,
          complianceAttested: Boolean(quickAttested),
          complianceAccepted: Boolean(quickAttested),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setQuickFeedback({
          status: 'error',
          message: data.error ?? ui.saveFailed,
        });
        return;
      }

      const savedProvider = quickEffectiveProvider;
      const savedMeta = PROVIDER_METADATA[savedProvider];
      setQuickKey('');
      setQuickManualProvider('');
      setQuickAttested(false);
      setQuickFeedback({
        status: 'valid',
        message: formatMessage(ui.savedQuickMsg, {
          provider: savedMeta.name,
          label: effectiveLabel,
        }),
      });
      await loadConsoleData();
      if (savedProvider === 'openrouter') {
        void loadBalances();
      }
    } catch {
      setQuickFeedback({ status: 'error', message: ui.networkErrorSave });
    } finally {
      setQuickSaving(false);
    }
  }

  async function handleLinkGithub() {
    if (!isGithubOAuthConfigured || linkGithubBusy) return;
    setLinkGithubBusy(true);
    setLinkInlineFeedback(null);
    try {
      const res = await authClient.linkSocial({
        provider: 'github',
        callbackURL: '/keys?linked=github',
        errorCallbackURL: '/keys?link_error=github',
      });
      if (res?.error) {
        setLinkInlineFeedback({
          status: 'error',
          message: res.error.message ?? ui.linkErrorGithub,
        });
        setLinkGithubBusy(false);
      }
    } catch {
      setLinkInlineFeedback({ status: 'error', message: ui.linkErrorGithub });
      setLinkGithubBusy(false);
    }
  }

  async function handleLinkEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = linkEmailInput.trim();
    if (!trimmed || linkEmailBusy) return;
    setLinkEmailBusy(true);
    setLinkInlineFeedback(null);
    try {
      const res = await fetch('/api/account/link-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyLinked?: boolean;
        error?: string;
        message?: string;
      };
      if (res.status === 409 || data.error === 'email_already_in_use') {
        setLinkInlineFeedback({ status: 'error', message: ui.linkErrorEmailInUse });
        return;
      }
      if (!res.ok) {
        setLinkInlineFeedback({
          status: 'error',
          message:
            data.message ??
            formatMessage(ui.linkErrorGeneric, { code: data.error ?? String(res.status) }),
        });
        return;
      }
      setLinkEmailInput('');
      if (data.alreadyLinked) {
        setLinkInlineFeedback({ status: 'ok', message: ui.linkEmailAlreadyLinked });
        void loadConsoleData();
      } else {
        setLinkInlineFeedback({ status: 'ok', message: ui.linkEmailSentNotice });
      }
    } catch {
      setLinkInlineFeedback({
        status: 'error',
        message: formatMessage(ui.linkErrorGeneric, { code: 'network' }),
      });
    } finally {
      setLinkEmailBusy(false);
    }
  }

  async function handleSignOut() {
    if (session?.user) await signOut();
    if (demoSignedIn) {
      await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'demo_signout' }),
      }).catch(() => {});
    }
    setDemoSignedIn(false);
    setKeys([]);
    setHasLoadedKeys(false);
    setCreateBarOpen(false);
    setCredentials([]);
    setTelemetry(null);
    setIdentities(null);
    setLinkInlineFeedback(null);
    setBalances({});
    setPingState({ connected: false });
    setRevealedKey(null);
    setLastMintedKey(null);
    setAutoMintedBanner(false);
  }

  const showCreateBar = createBarOpen || (hasLoadedKeys && keys.length === 0);

  const byokGroups: readonly {
    readonly key: ByokGroupKey;
    readonly title: string;
    readonly providers: readonly ProviderMetadata[];
    readonly amberNotice?: string;
  }[] = [
    {
      key: 'core',
      title: ui.groupCoreTitle,
      providers: CORE_CLOUD_BYOK_PROVIDERS,
    },
    {
      key: 'nonzdr',
      title: ui.groupNonZdrTitle,
      providers: NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS,
      amberNotice: ui.groupNonZdrNotice,
    },
    {
      key: 'optin',
      title: ui.groupOptInTitle,
      providers: OPTIN_REGIONAL_BYOK_PROVIDERS,
    },
    {
      key: 'media',
      title: ui.groupMediaTitle,
      providers: MEDIA_BYOK_PROVIDERS,
    },
  ];

  const linkBannerMessage = React.useMemo(() => {
    if (linkBannerDismissed) return null;
    if (linkedParam === 'github') {
      return { tone: 'ok' as const, text: ui.linkedGithubNotice };
    }
    if (linkedParam === 'email') {
      return { tone: 'ok' as const, text: ui.linkedEmailNotice };
    }
    if (linkErrorParam) {
      if (linkErrorParam === 'invalid_or_expired') {
        return { tone: 'error' as const, text: ui.linkErrorExpired };
      }
      if (linkErrorParam === 'email_already_in_use') {
        return { tone: 'error' as const, text: ui.linkErrorEmailInUse };
      }
      if (linkErrorParam === 'github') {
        return { tone: 'error' as const, text: ui.linkErrorGithub };
      }
      return {
        tone: 'error' as const,
        text: formatMessage(ui.linkErrorGeneric, { code: linkErrorParam }),
      };
    }
    return null;
  }, [
    linkBannerDismissed,
    linkedParam,
    linkErrorParam,
    ui.linkedEmailNotice,
    ui.linkedGithubNotice,
    ui.linkErrorEmailInUse,
    ui.linkErrorExpired,
    ui.linkErrorGeneric,
    ui.linkErrorGithub,
  ]);

  const oauthErrorMessage = React.useMemo(() => {
    if (!oauthErrorParam) return null;
    const base =
      ui.oauthErrors[oauthErrorParam] ??
      formatMessage(ui.oauthGenericError, { code: oauthErrorParam });
    if (focusedProviderParam && oauthErrorParam === 'oauth_not_configured') {
      return `${formatProviderName(focusedProviderParam)}: ${base}`;
    }
    return base;
  }, [focusedProviderParam, oauthErrorParam, ui.oauthErrors, ui.oauthGenericError]);

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-7 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Signature Compact OpticalSilkCanvas Hero Strip */}
      <section
        aria-label={t.keys.title}
        className="relative overflow-hidden rounded-2xl border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      >
        <OpticalSilkCanvas
          seed={isAuthenticated ? 2.4 : 1.7}
          className="absolute inset-0 block h-full w-full"
        />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-5 px-6 py-5">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
              {t.keys.title}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              {isAuthenticated ? (
                <>
                  <span className="flex items-baseline gap-1.5">
                    <AnimatedNumber
                      value={keys.length}
                      className="font-mono font-semibold text-foreground tabular-nums"
                    />
                    <span className="text-muted-foreground">{ui.activeKeysUnit}</span>
                  </span>
                  <span className="flex items-baseline gap-1.5">
                    <span
                      dir="ltr"
                      className={cn(
                        'font-mono font-semibold tabular-nums',
                        activeConnectedProviderCount > 0 ? 'text-verified' : 'text-foreground',
                      )}
                    >
                      {activeConnectedProviderCount}/{PROVIDER_LIST.length}
                    </span>
                    <span className="text-muted-foreground">{ui.freeSourcesUnit}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleJumpToUnlockedModels}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-md transition-colors instrument-press',
                      !hasLoadedKeys
                        ? 'border-border-strong bg-background/45 text-muted-foreground'
                        : unlockedTotal > 0
                          ? 'border-verified-border bg-verified-bg/80 text-verified hover:bg-verified-bg'
                          : 'border-degraded-border bg-degraded-bg/75 text-degraded hover:bg-degraded-bg',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        !hasLoadedKeys
                          ? 'bg-muted-foreground/60'
                          : unlockedTotal > 0
                            ? 'bg-verified'
                            : 'bg-degraded',
                      )}
                    />
                    <span dir="ltr" className="font-mono font-semibold tabular-nums">
                      {hasLoadedKeys
                        ? `${unlockedTotal} / ${totalCatalogModels}`
                        : `— / ${totalCatalogModels}`}
                    </span>
                    <span>{ui.heroModelsUnlocked}</span>
                  </button>
                </>
              ) : (
                <span className="text-secondary-foreground">
                  {formatMessage(ui.heroSignedOutSummary, {
                    models: totalCatalogModels,
                    providers: PROVIDER_LIST.length,
                  })}
                </span>
              )}

              <button
                type="button"
                onClick={handleCopyBaseUrl}
                aria-label={ui.copyBaseUrl}
                className={cn(
                  'inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border bg-background/45 px-2.5 py-0.5 font-mono text-[11px] backdrop-blur-md transition-colors instrument-press',
                  baseUrlCopied
                    ? 'border-verified-border text-verified'
                    : 'border-border-strong text-secondary-foreground hover:border-foreground/35 hover:text-foreground',
                )}
              >
                <span dir="ltr" className="truncate">
                  {baseEndpoint}
                </span>
                {baseUrlCopied ? (
                  <Check className="size-3 shrink-0 text-verified" />
                ) : (
                  <Copy className="size-3 shrink-0 opacity-70" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={openCalculator}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/45 px-3.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:border-verified/60 hover:text-verified instrument-press"
              >
                <Calculator className="size-3.5 text-verified" aria-hidden="true" />
                <span>{t.keys.quotaCalculatorBtn}</span>
              </button>

              {isAuthenticated && (
                <button
                  type="button"
                  onClick={handleHeroNewKeyClick}
                  className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{ui.newApiKey}</span>
                </button>
              )}
            </div>

            {isAuthenticated && (
              <div className="flex items-center gap-2.5 text-[11px] text-muted-foreground">
                <span dir="ltr" className="max-w-[220px] truncate font-mono">
                  {identities && !identities.isSyntheticEmail && identities.email
                    ? identities.email
                    : (session?.user?.email ?? 'local-preview@wireseal.dev')}
                </span>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
                >
                  <LogOut className="size-3" aria-hidden="true" />
                  <span>{t.keys.signOut}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* OAuth & Policy Notices (All 6 OAuth Providers Handled Cleanly) */}
      <AnimatePresence initial={false}>
        {noticeParam === 'zero_dollar_only' && !noticeDismissed && (
          <motion.div
            key="zero-dollar-only-notice"
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0.01 : 0.11 } }}
            className="flex items-start justify-between gap-3 rounded-xl border border-verified-border bg-verified-bg/45 px-4 py-3 text-xs text-foreground"
          >
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-verified" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-semibold text-verified">{t.keys.zeroDollarPledgeBadge}</div>
                <p className="text-secondary-foreground">{t.keys.zeroDollarNoticeBanner}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              aria-label={ui.dismiss}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}

        {connectedParam && (
          <motion.div
            key={`oauth-connected-${connectedParam}`}
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0.01 : 0.11 } }}
            className="flex items-center gap-2 border-s-2 border-verified ps-3 text-xs text-verified"
          >
            <CheckCircle2 className="size-4 shrink-0" />
            <span>
              {formatMessage(ui.connectedNotice, {
                provider: formatProviderName(connectedParam),
              })}
            </span>
          </motion.div>
        )}

        {cancelledParam && (
          <motion.div
            key={`oauth-cancelled-${cancelledParam}`}
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0.01 : 0.11 } }}
            className="flex items-center gap-2 border-s-2 border-degraded ps-3 text-xs text-degraded"
          >
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              {formatMessage(ui.cancelledNotice, {
                provider: formatProviderName(cancelledParam),
              })}
            </span>
          </motion.div>
        )}

        {oauthErrorMessage && (
          <motion.div
            key={`oauth-error-${oauthErrorParam}-${focusedProviderParam ?? ''}`}
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0.01 : 0.11 } }}
            className="flex items-center gap-2 border-s-2 border-failed ps-3 text-xs text-failed"
          >
            <AlertTriangle className="size-4 shrink-0" />
            <span>{oauthErrorMessage}</span>
          </motion.div>
        )}

        {linkBannerMessage && (
          <motion.div
            key={`account-link-${linkedParam ?? linkErrorParam}`}
            initial={
              reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
            }
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
            }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0.01 : 0.11 } }}
            className={cn(
              'flex items-center justify-between gap-3 border-s-2 ps-3 text-xs',
              linkBannerMessage.tone === 'ok'
                ? 'border-verified text-verified'
                : 'border-failed text-failed',
            )}
          >
            <div className="flex items-center gap-2">
              {linkBannerMessage.tone === 'ok' ? (
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span>{linkBannerMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setLinkBannerDismissed(true)}
              aria-label={ui.dismiss}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Signed-Out Gate — Clean, Breathable 2-Column Split (All 4 Zero-Reg 1-Click OAuth Providers!) */}
      {!sessionPending && !isAuthenticated && (
        <section className="grid gap-10 pt-2 lg:grid-cols-12">
          {/* Left: Primary 1-Click Instant Free Key */}
          <div className="min-w-0 space-y-5 lg:col-span-7">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base font-semibold tracking-[-0.015em] text-foreground">
                  {t.keys.instantFreeKey}
                </h2>
                <span className="text-[11px] font-medium text-verified">{ui.noCardTag}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {ui.oneClickDescPrefix}{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  wsl_live_
                </code>
                {ui.oneClickDescSuffix ? ` ${ui.oneClickDescSuffix}` : ''}
              </p>
            </div>

            <div className="space-y-3">
              {/* Primary 1-Click CTA: OpenRouter */}
              <a
                href={`/api/oauth/openrouter/start${modelQuerySuffix}`}
                className="cta-glint group flex w-full items-center justify-between gap-4 rounded-xl bg-primary px-5 py-4 text-start text-primary-foreground transition-opacity hover:opacity-92 instrument-press"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-foreground/10">
                    <ProviderMark providerId="openrouter" size={18} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{t.keys.continueWithOpenRouter}</div>
                    <p dir="ltr" className="mt-0.5 truncate font-mono text-[11.5px] opacity-80">
                      {ZERO_REG_OAUTH_CARDS[0]!.subtitle}
                    </p>
                  </div>
                </div>
                <ArrowRight className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
              </a>

              {/* 3 Additional Zero-Reg 1-Click OAuth Providers (Kilo, BazaarLink, OrcaRouter) */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                {ZERO_REG_OAUTH_CARDS.slice(1).map((card) => {
                  const meta = PROVIDER_METADATA[card.providerId];
                  return (
                    <a
                      key={card.providerId}
                      href={`${card.startPath}${modelQuerySuffix}`}
                      className="group flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-border-strong bg-transparent p-3.5 text-start transition-colors hover:border-verified/60 hover:bg-surface-hover instrument-press"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <ProviderMark
                            providerId={card.providerId}
                            size={15}
                            className="text-foreground"
                          />
                          <span className="truncate text-xs font-semibold text-foreground">
                            {meta.shortName}
                          </span>
                        </span>
                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-verified" />
                      </div>
                      <p dir="ltr" className="line-clamp-2 font-mono text-[10.5px] text-muted-foreground">
                        {card.subtitle}
                      </p>
                    </a>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Secondary Hairline Divider — GitHub & Email */}
          <div className="min-w-0 space-y-5 lg:col-span-5 lg:border-s lg:border-border lg:ps-10">
            <h2 className="text-xs font-medium text-muted-foreground">
              {t.keys.orSignInEmailGithub}
            </h2>

            <button
              type="button"
              onClick={() => void handleGithubSignIn()}
              disabled={authBusy}
              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
            >
              <Github className="size-4 shrink-0" aria-hidden="true" />
              <span>{t.keys.continueWithGithub}</span>
            </button>

            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="h-px flex-1 bg-border" aria-hidden="true" />
              <span>{ui.orDivider}</span>
              <span className="h-px flex-1 bg-border" aria-hidden="true" />
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {magicLinkSent ? (
                <motion.div
                  key="magic-link-sent"
                  initial={
                    reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
                  }
                  animate={{
                    opacity: 1,
                    transform: 'translateY(0px)',
                    transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
                  }}
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.01 } }
                      : {
                          opacity: 0,
                          transform: 'translateY(4px)',
                          transition: { duration: 0.11, ease: EASE_OUT },
                        }
                  }
                  className="border-s-2 border-verified ps-3 text-xs text-verified"
                >
                  {ui.magicLinkSentPrefix}{' '}
                  <span dir="ltr" className="font-mono font-medium">
                    {email}
                  </span>
                  . {ui.magicLinkExpires}
                </motion.div>
              ) : (
                <motion.form
                  key="magic-link-form"
                  initial={
                    reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }
                  }
                  animate={{
                    opacity: 1,
                    transform: 'translateY(0px)',
                    transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
                  }}
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.01 } }
                      : {
                          opacity: 0,
                          transform: 'translateY(4px)',
                          transition: { duration: 0.11, ease: EASE_OUT },
                        }
                  }
                  onSubmit={handleMagicLinkSubmit}
                  className="space-y-3.5"
                >
                  <input
                    type="email"
                    required
                    dir="ltr"
                    aria-label={ui.emailAria}
                    value={email}
                    onFocus={() => setEmailFormEngaged(true)}
                    onChange={(e) => {
                      setEmailFormEngaged(true);
                      setEmail(e.target.value);
                    }}
                    placeholder="you@domain.com"
                    className="h-10 w-full border-b border-border bg-transparent px-1 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                  />

                  <AnimatePresence initial={false}>
                    {(emailFormEngaged || email.trim().length > 0) && (
                      <motion.div
                        key="magic-turnstile"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.01 } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.2, ease: EASE_DRAWER },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.01 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.14, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <TurnstileWidget
                          onToken={setMagicTurnstileToken}
                          resetNonce={magicTurnstileNonce}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 instrument-press"
                  >
                    <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {t.keys.emailMagicLink}
                      {isMagicLinkEmailConfigured ? '' : ` ${ui.previewTag}`}
                    </span>
                  </button>
                </motion.form>
              )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {authError && (
                <motion.div
                  key="keys-auth-error"
                  initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  animate={
                    reduceMotion
                      ? { opacity: 1, transition: { duration: 0.1 } }
                      : { height: 'auto', opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } }
                  }
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.08 } }
                      : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
                  }
                  className="overflow-hidden"
                >
                  <div className="border-s-2 border-degraded ps-3 text-xs text-degraded">
                    {authError}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {localDemoAllowed && (
              <div className="border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setDemoSignedIn(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  <span>{ui.localPreviewSession}</span>
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Authenticated Console — 3 Focused Top-Level Tabs */}
      {isAuthenticated && (
        <div className="space-y-7">
          {/* Flush Underline 3-Tab Switcher (Matches /models) */}
          <div className="border-b border-border">
            <LayoutGroup id="keys-console-tabs">
              <div
                role="tablist"
                aria-label={t.keys.title}
                className="no-scrollbar flex items-center gap-6 overflow-x-auto overflow-y-hidden text-xs"
              >
                {(
                  [
                    {
                      id: 'keys' as const,
                      label: ui.tabKeys,
                      badge: String(keys.length),
                      highlight: false,
                    },
                    {
                      id: 'sources' as const,
                      label: ui.tabSources,
                      badge: `${activeConnectedProviderCount}/${PROVIDER_LIST.length}`,
                      highlight: activeConnectedProviderCount > 0,
                    },
                    {
                      id: 'combos' as const,
                      label: t.keys.tabFailoverCombos,
                      badge: null,
                      highlight: false,
                    },
                    {
                      id: 'usage' as const,
                      label: ui.tabUsage,
                      badge: (() => {
                        const totalCount =
                          telemetry?.totalsInWindow?.requests ?? telemetry?.requestsToday ?? 0;
                        return totalCount > 0 ? String(totalCount) : null;
                      })(),
                      highlight:
                        (telemetry?.totalsInWindow?.requests ?? telemetry?.requestsToday ?? 0) > 0,
                    },
                  ]
                ).map((tab) => {
                  const active = consoleTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setConsoleTab(tab.id)}
                      className={cn(
                        'relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150',
                        active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>{tab.label}</span>
                      {tab.badge !== null && (
                        <span
                          dir="ltr"
                          className={cn(
                            'font-mono text-[11px] tabular-nums',
                            tab.highlight
                              ? 'text-verified'
                              : active
                                ? 'text-secondary-foreground'
                                : 'text-muted-foreground/80',
                          )}
                        >
                          {tab.badge}
                        </span>
                      )}
                      {active && (
                        <motion.span
                          layoutId="keys-console-tab-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          </div>

          {/* Top-Level Tab Panels with Crisp Exit -> Enter Choreography */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={consoleTab}
              role="tabpanel"
              initial={
                reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }
              }
              animate={{
                opacity: 1,
                transform: 'translateY(0px)',
                transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      opacity: 0,
                      transform: 'translateY(4px)',
                      transition: { duration: 0.11, ease: EASE_OUT },
                    }
              }
            >
              {/* TAB 1: WIRESEAL KEYS */}
              {consoleTab === 'keys' && (
                <div className="space-y-6">
                  {/* Prominent Single-Use Revealed Key Banner */}
                  <AnimatePresence initial={false}>
                    {revealedKey && (
                      <motion.div
                        key="revealed-key-banner"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.12, ease: EASE_OUT } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.24, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.18, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <section className="space-y-3 rounded-xl border border-verified-border bg-verified-bg/50 px-5 py-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-verified">
                              <CheckCircle2 className="size-4 shrink-0" />
                              <span>
                                {autoMintedBanner ? ui.autoMintedHeadline : ui.createdKeyHeadline}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setAutoMintedBanner(false);
                                setRevealedKey(null);
                              }}
                              className="cursor-pointer text-[11px] font-medium text-verified underline underline-offset-4 opacity-80 hover:opacity-100"
                            >
                              {ui.dismiss}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-verified-border/60 bg-background/60 px-3.5 py-2.5">
                            <code
                              dir="ltr"
                              className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all"
                            >
                              {revealedKey}
                            </code>
                            <CopyButton
                              value={revealedKey}
                              label={ui.copyKey}
                              copiedLabel={t.common.copied}
                              className="shrink-0 rounded-full border-transparent bg-primary px-3 text-primary-foreground hover:opacity-90"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <span>
                              {ui.baseUrlLabel}:{' '}
                              <code dir="ltr" className="font-mono text-foreground">
                                {baseEndpoint}
                              </code>
                            </span>
                            <Link
                              href={connectGuideHref}
                              className="inline-flex items-center gap-1 font-medium text-foreground hover:underline underline-offset-4"
                            >
                              <span>{ui.openConnectGuide}</span>
                              <ArrowRight className="size-3" />
                            </Link>
                          </div>
                        </section>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Collapsible Create New Key Bar */}
                  <AnimatePresence initial={false}>
                    {showCreateBar && (
                      <motion.div
                        key="create-key-bar"
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.1 } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.22, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.08 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.16, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <form
                          onSubmit={handleMintKey}
                          className="space-y-3 rounded-xl border border-border bg-surface px-5 py-4"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <input
                              ref={createKeyInputRef}
                              type="text"
                              value={newKeyName}
                              onChange={(e) => setNewKeyName(e.target.value)}
                              placeholder={ui.keyLabelPlaceholder}
                              aria-label={t.keys.createKey}
                              className="h-9 min-w-48 flex-1 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                            />

                            <label
                              title={t.keys.enforceZdrKey}
                              className={cn(
                                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-colors',
                                newKeyZdrOnly
                                  ? 'border-verified-border bg-verified-bg text-verified'
                                  : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={newKeyZdrOnly}
                                onChange={(e) => handleToggleZdrPill(e.target.checked)}
                                className="sr-only"
                              />
                              <Shield className="size-3 shrink-0" aria-hidden="true" />
                              <span>{ui.zdrToggleShort}</span>
                            </label>

                            <button
                              type="button"
                              aria-expanded={keyRulesOpen}
                              onClick={() => setKeyRulesOpen((prev) => !prev)}
                              className={cn(
                                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-colors instrument-press',
                                keyRulesOpen || activeCustomRuleCount > 0
                                  ? 'border-border-strong bg-background/70 text-foreground'
                                  : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                              )}
                            >
                              <SlidersHorizontal
                                className={cn(
                                  'size-3 shrink-0',
                                  activeCustomRuleCount > 0 ? 'text-verified' : 'opacity-80',
                                )}
                                aria-hidden="true"
                              />
                              <span>{ui.keyRulesToggle}</span>
                              {activeCustomRuleCount > 0 && (
                                <span
                                  dir="ltr"
                                  className="rounded-full border border-verified-border bg-verified-bg px-1.5 py-px font-mono text-[9.5px] font-semibold text-verified tabular-nums"
                                >
                                  {activeCustomRuleCount}
                                </span>
                              )}
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-3 shrink-0 text-muted-foreground motion-reduce:transition-none',
                                  !reduceMotion && 'transition-transform duration-200',
                                )}
                                style={{
                                  transform: keyRulesOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                }}
                              />
                            </button>

                            <button
                              type="submit"
                              disabled={minting}
                              className="cta-glint inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                            >
                              {minting ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <Plus className="size-3.5" />
                              )}
                              <span>{ui.createKeyBtn}</span>
                            </button>

                            {keys.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setCreateBarOpen(false)}
                                className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                              >
                                {t.common.cancel}
                              </button>
                            )}
                          </div>

                          {/* Collapsible "Key Rules & Scope" Panel */}
                          <AnimatePresence initial={false}>
                            {keyRulesOpen && (
                              <motion.div
                                key="key-rules-scope-panel"
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.01 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.22, ease: EASE_DRAWER },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.01 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.16, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <div className="space-y-4 border-t border-dashed border-border pt-3.5">
                                  {/* Row 1: Expiry + Rate Limit */}
                                  <div className="grid gap-4 sm:grid-cols-2">
                                    {/* Expiry Chips */}
                                    <div className="min-w-0 space-y-2">
                                      <div className="text-[11px] font-medium text-muted-foreground">
                                        {ui.ruleExpiryLabel}
                                      </div>
                                      <div
                                        role="group"
                                        aria-label={ui.ruleExpiryLabel}
                                        className="flex flex-wrap items-center gap-1.5"
                                      >
                                        {KEY_EXPIRY_OPTIONS.map((opt) => {
                                          const active = newKeyExpiryDays === opt.value;
                                          return (
                                            <button
                                              key={String(opt.value)}
                                              type="button"
                                              aria-pressed={active}
                                              onClick={() => setNewKeyExpiryDays(opt.value)}
                                              className={cn(
                                                'cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors instrument-press',
                                                active
                                                  ? 'border-primary bg-primary text-primary-foreground'
                                                  : 'border-border bg-background/50 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                              )}
                                            >
                                              {ui[opt.uiKey]}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    {/* Rate Limit Chips */}
                                    <div className="min-w-0 space-y-2">
                                      <div className="text-[11px] font-medium text-muted-foreground">
                                        {ui.ruleRateLimitLabel}
                                      </div>
                                      <div
                                        role="group"
                                        aria-label={ui.ruleRateLimitLabel}
                                        className="flex flex-wrap items-center gap-1.5"
                                      >
                                        {KEY_RATE_LIMIT_OPTIONS.map((rpm) => {
                                          const active = newKeyRateLimit === rpm;
                                          return (
                                            <button
                                              key={rpm}
                                              type="button"
                                              aria-pressed={active}
                                              onClick={() => setNewKeyRateLimit(rpm)}
                                              dir="ltr"
                                              className={cn(
                                                'cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors instrument-press',
                                                active
                                                  ? 'border-primary bg-primary text-primary-foreground'
                                                  : 'border-border bg-background/50 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                              )}
                                            >
                                              {rpm} RPM
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Row 2: Model Scope + Custom Allowlist Multi-Select */}
                                  <div className="space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[11px] font-medium text-muted-foreground">
                                        {ui.ruleScopeLabel}
                                      </span>
                                      {activeCustomRuleCount > 0 && (
                                        <button
                                          type="button"
                                          onClick={resetKeyRules}
                                          className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                                        >
                                          {ui.keyRulesReset}
                                        </button>
                                      )}
                                    </div>

                                    <div
                                      role="group"
                                      aria-label={ui.ruleScopeLabel}
                                      className="flex flex-wrap items-center gap-1.5"
                                    >
                                      {KEY_SCOPE_OPTIONS.map((opt) => {
                                        const active = newKeyScopePreset === opt.value;
                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => handleSelectScopePreset(opt.value)}
                                            className={cn(
                                              'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors instrument-press',
                                              active
                                                ? opt.value === 'zdr'
                                                  ? 'border-verified-border bg-verified-bg text-verified'
                                                  : 'border-primary bg-primary text-primary-foreground'
                                                : 'border-border bg-background/50 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                            )}
                                          >
                                            {opt.value === 'zdr' && (
                                              <Shield className="size-3 shrink-0" aria-hidden="true" />
                                            )}
                                            <span>{ui[opt.uiKey]}</span>
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {/* Searchable Custom Model Allowlist Picker */}
                                    <AnimatePresence initial={false}>
                                      {newKeyScopePreset === 'custom' && (
                                        <motion.div
                                          key="custom-allowlist-picker"
                                          initial={
                                            reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                          }
                                          animate={
                                            reduceMotion
                                              ? { opacity: 1, transition: { duration: 0.01 } }
                                              : {
                                                  height: 'auto',
                                                  opacity: 1,
                                                  transition: { duration: 0.2, ease: EASE_DRAWER },
                                                }
                                          }
                                          exit={
                                            reduceMotion
                                              ? { opacity: 0, transition: { duration: 0.01 } }
                                              : {
                                                  height: 0,
                                                  opacity: 0,
                                                  transition: { duration: 0.14, ease: EASE_OUT },
                                                }
                                          }
                                          className="overflow-hidden"
                                        >
                                          <div className="space-y-2.5 rounded-xl border border-border bg-background/55 p-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                              <div className="relative min-w-0 flex-1 sm:max-w-xs">
                                                <Search
                                                  className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                                                  aria-hidden="true"
                                                />
                                                <input
                                                  type="text"
                                                  value={customModelSearch}
                                                  onChange={(e) =>
                                                    setCustomModelSearch(e.target.value)
                                                  }
                                                  placeholder={ui.ruleCustomSearchPlaceholder}
                                                  aria-label={ui.ruleCustomSearchPlaceholder}
                                                  className="h-8 w-full rounded-lg border border-border bg-background/80 pe-7 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                                                />
                                                {customModelSearch && (
                                                  <button
                                                    type="button"
                                                    onClick={() => setCustomModelSearch('')}
                                                    aria-label={ui.unlockedClearFilter}
                                                    className="absolute end-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                                                  >
                                                    <X className="size-3" aria-hidden="true" />
                                                  </button>
                                                )}
                                              </div>

                                              <div className="flex items-center gap-2.5 text-[11px]">
                                                <span
                                                  dir="ltr"
                                                  className={cn(
                                                    'font-mono tabular-nums',
                                                    newKeyAllowedModels.length > 0
                                                      ? 'font-semibold text-verified'
                                                      : 'text-muted-foreground',
                                                  )}
                                                >
                                                  {formatMessage(ui.ruleCustomSelectedCount, {
                                                    count: newKeyAllowedModels.length,
                                                  })}
                                                </span>
                                                {newKeyAllowedModels.length > 0 && (
                                                  <button
                                                    type="button"
                                                    onClick={() => setNewKeyAllowedModels([])}
                                                    className="cursor-pointer text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                                                  >
                                                    {ui.ruleCustomClearAll}
                                                  </button>
                                                )}
                                              </div>
                                            </div>

                                            {/* Selected Model Chips */}
                                            {newKeyAllowedModels.length > 0 && (
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                {newKeyAllowedModels.map((modelId) => (
                                                  <button
                                                    key={modelId}
                                                    type="button"
                                                    onClick={() => handleToggleAllowedModel(modelId)}
                                                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-verified hover:opacity-85"
                                                  >
                                                    <span dir="ltr" className="truncate">
                                                      {modelId}
                                                    </span>
                                                    <X className="size-2.5 shrink-0" aria-hidden="true" />
                                                  </button>
                                                ))}
                                              </div>
                                            )}

                                            {/* Searchable Multi-Select Model Chips */}
                                            {filteredCustomModels.length === 0 ? (
                                              <div className="py-4 text-center text-xs text-muted-foreground">
                                                {ui.ruleCustomNoMatch}
                                              </div>
                                            ) : (
                                              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pe-1">
                                                {filteredCustomModels.map((model) => {
                                                  const selected = newKeyAllowedModels.includes(
                                                    model.id,
                                                  );
                                                  const limitReached =
                                                    !selected && newKeyAllowedModels.length >= 50;
                                                  return (
                                                    <button
                                                      key={model.id}
                                                      type="button"
                                                      aria-pressed={selected}
                                                      disabled={limitReached}
                                                      onClick={() =>
                                                        handleToggleAllowedModel(model.id)
                                                      }
                                                      title={model.id}
                                                      className={cn(
                                                        'inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-start text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 instrument-press',
                                                        selected
                                                          ? 'border-verified-border bg-verified-bg/65 text-foreground'
                                                          : 'border-border bg-surface text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                                      )}
                                                    >
                                                      <BrandIcon
                                                        brandKey={getModelBrandKey(model.id)}
                                                        size={12}
                                                        className="shrink-0"
                                                      />
                                                      <span className="max-w-[160px] truncate font-medium">
                                                        {model.name}
                                                      </span>
                                                      <span
                                                        dir="ltr"
                                                        className="shrink-0 rounded border border-border/80 px-1 py-px font-mono text-[9px] text-muted-foreground"
                                                      >
                                                        {model.tagLabel}
                                                      </span>
                                                      {selected && (
                                                        <Check
                                                          className="size-3 shrink-0 text-verified"
                                                          aria-hidden="true"
                                                        />
                                                      )}
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            )}
                                          </div>
                                        </motion.div>
                                      )}
                                    </AnimatePresence>
                                  </div>

                                  {/* Row 3: Auto-Modifiers Toggles */}
                                  <div className="space-y-2">
                                    <div className="text-[11px] font-medium text-muted-foreground">
                                      {ui.ruleModifiersLabel}
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-3">
                                      {(
                                        [
                                          {
                                            id: 'redact',
                                            checked: newKeyRedactSecrets,
                                            onToggle: () => setNewKeyRedactSecrets((v) => !v),
                                            title: ui.ruleModRedactTitle,
                                            tag: ':redact',
                                            desc: ui.ruleModRedactDesc,
                                          },
                                          {
                                            id: 'compact',
                                            checked: newKeyCompactContext,
                                            onToggle: () => setNewKeyCompactContext((v) => !v),
                                            title: ui.ruleModCompactTitle,
                                            tag: ':compact',
                                            desc: ui.ruleModCompactDesc,
                                          },
                                          {
                                            id: 'cache',
                                            checked: newKeyCacheEnabled,
                                            onToggle: () => setNewKeyCacheEnabled((v) => !v),
                                            title: ui.ruleModCacheTitle,
                                            tag: ':cache',
                                            desc: ui.ruleModCacheDesc,
                                          },
                                        ] as const
                                      ).map((mod) => (
                                        <button
                                          key={mod.id}
                                          type="button"
                                          role="switch"
                                          aria-checked={mod.checked}
                                          onClick={mod.onToggle}
                                          className={cn(
                                            'flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border p-3 text-start transition-colors instrument-press',
                                            mod.checked
                                              ? 'border-verified-border bg-verified-bg/45'
                                              : 'border-border bg-background/45 hover:border-border-strong',
                                          )}
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <div className="flex min-w-0 items-center gap-1.5">
                                              <span className="truncate text-xs font-medium text-foreground">
                                                {mod.title}
                                              </span>
                                              <code
                                                dir="ltr"
                                                className={cn(
                                                  'shrink-0 font-mono text-[10px]',
                                                  mod.checked
                                                    ? 'font-semibold text-verified'
                                                    : 'text-muted-foreground',
                                                )}
                                              >
                                                {mod.tag}
                                              </code>
                                            </div>
                                            <span
                                              aria-hidden="true"
                                              className={cn(
                                                'inline-flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors',
                                                mod.checked
                                                  ? 'border-verified-border bg-verified'
                                                  : 'border-border-strong bg-surface',
                                              )}
                                            >
                                              <span
                                                className={cn(
                                                  'size-2.5 rounded-full transition-transform duration-150',
                                                  mod.checked
                                                    ? 'translate-x-3 bg-primary-foreground'
                                                    : 'translate-x-0 bg-muted-foreground',
                                                )}
                                              />
                                            </span>
                                          </div>
                                          <p className="text-[11px] leading-snug text-muted-foreground">
                                            {mod.desc}
                                          </p>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          <TurnstileWidget
                            onToken={setMintTurnstileToken}
                            resetNonce={mintTurnstileNonce}
                          />

                          <AnimatePresence initial={false}>
                            {mintError && (
                              <motion.div
                                key="mint-key-error"
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.01 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.18, ease: EASE_OUT },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.01 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.13, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <div className="border-s-2 border-failed ps-3 text-xs text-failed">
                                  {mintError}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </form>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Crisp Active Keys Ledger */}
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2
                        className={cn(
                          'text-xs font-semibold text-muted-foreground',
                          locale === 'en' && 'uppercase tracking-[0.06em]',
                        )}
                      >
                        {t.keys.activeKeys}
                      </h2>
                      <Link
                        href={connectGuideHref}
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                      >
                        <span>{t.keys.setupGuide}</span>
                        <ArrowRight className="size-3" />
                      </Link>
                    </div>

                    <div
                      tabIndex={0}
                      role="region"
                      aria-label={t.keys.activeKeys}
                      className="overflow-x-auto border-y border-border"
                    >
                      <table className="w-full min-w-[540px] border-collapse text-start text-xs">
                        <thead>
                          <tr className="border-b border-border text-[11px] text-muted-foreground">
                            <th className="py-2.5 pe-4 text-start font-medium">
                              {t.keys.colLabelPolicy}
                            </th>
                            <th className="px-3 py-2.5 text-start font-medium">{t.keys.colPrefix}</th>
                            <th className="px-3 py-2.5 text-end font-medium">{t.keys.colRequests}</th>
                            <th className="px-3 py-2.5 text-end font-medium">{t.keys.colLastUsed}</th>
                            <th className="py-2.5 ps-4 text-end font-medium">{t.keys.colAction}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/80">
                          {loadingKeys && keys.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-8 text-center text-muted-foreground">
                                {t.common.loading}
                              </td>
                            </tr>
                          ) : keys.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-8 text-center text-muted-foreground">
                                {t.keys.noActiveKeys}
                              </td>
                            </tr>
                          ) : (
                            <AnimatePresence initial={false}>
                              {keys.map((key) => (
                                <motion.tr
                                  key={key.id}
                                  initial={
                                    reduceMotion
                                      ? { opacity: 0 }
                                      : { opacity: 0, transform: 'translateY(4px)' }
                                  }
                                  animate={{
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: reduceMotion ? 0.01 : 0.18,
                                      ease: EASE_OUT,
                                    },
                                  }}
                                  exit={
                                    reduceMotion
                                      ? { opacity: 0, transition: { duration: 0.01 } }
                                      : {
                                          opacity: 0,
                                          transform: 'translateY(-3px)',
                                          transition: { duration: 0.11, ease: EASE_OUT },
                                        }
                                  }
                                  className="transition-colors duration-150 hover:bg-surface-hover"
                                >
                                  <td className="py-3.5 pe-4">
                                    {(() => {
                                      const expiryBadge = formatKeyExpiryBadge(
                                        key.expiresAt,
                                        nowMs,
                                        ui,
                                      );
                                      const rpmCap = key.rateLimitMax ?? 120;
                                      const isZdrBadge = key.zdrOnly || key.scopePreset === 'zdr';
                                      const allowedCount = key.allowedModels?.length ?? 0;

                                      return (
                                        <div className="space-y-1.5">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-medium text-foreground">
                                              {key.name}
                                            </span>
                                            {isZdrBadge && (
                                              <span
                                                dir="ltr"
                                                className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10px] font-medium text-verified"
                                              >
                                                <Shield className="size-2.5" aria-hidden="true" />
                                                <span>ZDR</span>
                                              </span>
                                            )}
                                            {key.scopePreset === 'fast' && (
                                              <span className="inline-flex items-center rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-foreground">
                                                {ui.keyBadgeFastOnly}
                                              </span>
                                            )}
                                            {key.scopePreset === 'flagship' && (
                                              <span className="inline-flex items-center rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-foreground">
                                                {ui.keyBadgeFlagship}
                                              </span>
                                            )}
                                            {key.scopePreset === 'custom' && allowedCount > 0 && (
                                              <span
                                                title={key.allowedModels?.join(', ')}
                                                className="inline-flex items-center rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-foreground"
                                              >
                                                {allowedCount === 1
                                                  ? ui.keyBadgeModelSingle
                                                  : formatMessage(ui.keyBadgeModelsCount, {
                                                      count: allowedCount,
                                                    })}
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex flex-wrap items-center gap-1">
                                            <span
                                              dir="ltr"
                                              className="inline-flex items-center rounded-full border border-border bg-background/55 px-2 py-px font-mono text-[10px] text-secondary-foreground tabular-nums"
                                            >
                                              {rpmCap} RPM
                                            </span>
                                            {expiryBadge && (
                                              <span
                                                className={cn(
                                                  'inline-flex items-center rounded-full border px-2 py-px font-mono text-[10px] tabular-nums',
                                                  expiryBadge.tone === 'expired'
                                                    ? 'border-failed-border bg-failed-bg text-failed'
                                                    : expiryBadge.tone === 'urgent'
                                                      ? 'border-degraded-border bg-degraded-bg text-degraded'
                                                      : 'border-border bg-background/55 text-muted-foreground',
                                                )}
                                              >
                                                {expiryBadge.label}
                                              </span>
                                            )}
                                            {key.redactSecrets && (
                                              <span
                                                dir="ltr"
                                                title={ui.ruleModRedactDesc}
                                                className="inline-flex items-center rounded-full border border-verified-border/80 bg-verified-bg/60 px-2 py-px font-mono text-[10px] font-medium text-verified"
                                              >
                                                :redact
                                              </span>
                                            )}
                                            {key.compactContext && (
                                              <span
                                                dir="ltr"
                                                title={ui.ruleModCompactDesc}
                                                className="inline-flex items-center rounded-full border border-border-strong bg-surface px-2 py-px font-mono text-[10px] font-medium text-secondary-foreground"
                                              >
                                                :compact
                                              </span>
                                            )}
                                            {key.cacheEnabled && (
                                              <span
                                                dir="ltr"
                                                title={ui.ruleModCacheDesc}
                                                className="inline-flex items-center rounded-full border border-verified-border/80 bg-verified-bg/60 px-2 py-px font-mono text-[10px] font-medium text-verified"
                                              >
                                                :cache
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono text-[11.5px] text-secondary-foreground">
                                    <span dir="ltr">{key.start}••••••••</span>
                                  </td>
                                  <td className="px-3 py-3.5 text-end font-mono text-foreground tabular-nums">
                                    <span dir="ltr">{key.requestCount}</span>
                                  </td>
                                  <td className="px-3 py-3.5 text-end font-mono text-[11px] text-muted-foreground tabular-nums">
                                    <span suppressHydrationWarning>
                                      {key.lastRequest
                                        ? formatRelativeTime(key.lastRequest)
                                        : t.keys.never}
                                    </span>
                                  </td>
                                  <td className="py-3.5 ps-4 text-end">
                                    <button
                                      type="button"
                                      disabled={revokingId === key.id}
                                      onClick={() => void handleRevokeKey(key.id)}
                                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-failed disabled:opacity-50 instrument-press"
                                    >
                                      {revokingId === key.id ? (
                                        <Loader2 className="size-3 animate-spin" />
                                      ) : (
                                        <Trash2 className="size-3" />
                                      )}
                                      <span>{t.keys.revoke}</span>
                                    </button>
                                  </td>
                                </motion.tr>
                              ))}
                            </AnimatePresence>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {/* Compact 1-Row Live Gateway Check Hairline Footer Strip */}
                  <section
                    aria-label={t.keys.liveGatewayTest}
                    className="flex flex-wrap items-center justify-between gap-4 pt-1"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <Radio
                          className={cn(
                            'size-3.5 shrink-0',
                            pingState.error
                              ? 'text-failed'
                              : pingState.connected
                                ? 'text-verified'
                                : 'text-muted-foreground',
                          )}
                          aria-hidden="true"
                        />
                        <span>{t.keys.liveGatewayTest}</span>
                      </span>

                      <span aria-hidden="true" className="text-border-strong">
                        ·
                      </span>

                      {pingState.error ? (
                        <span className="text-failed">{pingState.error}</span>
                      ) : pingState.connected ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="inline-flex items-center gap-1.5 font-medium text-verified">
                            <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                            <span>{ui.verifiedBadge}</span>
                            {pingState.latencyMs !== undefined && (
                              <span dir="ltr" className="font-mono text-[11px] tabular-nums">
                                {pingState.latencyMs}ms
                              </span>
                            )}
                          </span>
                          {(pingState.modelServed || pingState.upstreamProvider) && (
                            <span
                              dir="ltr"
                              className="truncate font-mono text-[11px] text-secondary-foreground"
                            >
                              {pingState.modelServed ?? 'wireseal/auto'} ·{' '}
                              {pingState.upstreamProvider
                                ? formatProviderShort(pingState.upstreamProvider)
                                : 'gateway'}
                            </span>
                          )}
                          {pingState.receiptId && (
                            <Link
                              href={
                                pingState.verifyUrl ??
                                `/verify?receipt=${encodeURIComponent(pingState.receiptId)}`
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-verified hover:underline underline-offset-4"
                            >
                              <ShieldCheck className="size-3" aria-hidden="true" />
                              <span>{ui.verifyReceipt}</span>
                            </Link>
                          )}
                          {pingState.receipt && (
                            <button
                              type="button"
                              onClick={() =>
                                openProofForModel(pingState.receipt!.modelServed, pingState.receipt)
                              }
                              className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                            >
                              {ui.details}
                            </button>
                          )}
                        </div>
                      ) : activeConnectedProviderCount > 0 ? (
                        <span className="text-muted-foreground">
                          {formatMessage(ui.gatewayReady, { count: activeConnectedProviderCount })}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConsoleTab('sources')}
                          className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                        >
                          <span>{ui.connectSourceFirst}</span>
                          <ArrowRight className="size-3" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleTestPing()}
                      disabled={pinging}
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 instrument-press"
                    >
                      {pinging ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="size-3.5 text-verified" />
                      )}
                      <span>{pinging ? t.keys.callingGateway : t.keys.sendTestPing}</span>
                    </button>
                  </section>

                  {/* Compact Single-Row Sign-In & Recovery Strip */}
                  {identities && (
                    <section
                      aria-label={ui.signInMethodsLabel}
                      className="space-y-2 rounded-xl border border-border bg-surface px-4 py-3"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-xs font-semibold text-foreground">
                            {ui.signInMethodsLabel}
                          </span>

                          {identities.githubLinked ? (
                            <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 text-[11px] font-medium text-verified">
                              <Github className="size-3 shrink-0" aria-hidden="true" />
                              <span>GitHub</span>
                              <Check className="size-3 shrink-0" aria-hidden="true" />
                            </span>
                          ) : isGithubOAuthConfigured ? (
                            <button
                              type="button"
                              onClick={() => void handleLinkGithub()}
                              disabled={linkGithubBusy}
                              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/60 px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                            >
                              {linkGithubBusy ? (
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Github className="size-3 shrink-0" aria-hidden="true" />
                              )}
                              <span>{ui.linkGithubBtn}</span>
                            </button>
                          ) : null}
                        </div>

                        {!identities.isSyntheticEmail &&
                        identities.emailVerified &&
                        identities.email ? (
                          <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 font-mono text-[11px] font-medium text-verified">
                            <Mail className="size-3 shrink-0" aria-hidden="true" />
                            <span dir="ltr" className="truncate">
                              {identities.email}
                            </span>
                            <Check className="size-3 shrink-0" aria-hidden="true" />
                          </span>
                        ) : (
                          <form
                            onSubmit={handleLinkEmailSubmit}
                            className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap"
                          >
                            <input
                              type="email"
                              required
                              dir="ltr"
                              value={linkEmailInput}
                              onChange={(e) => {
                                setLinkEmailInput(e.target.value);
                                if (linkInlineFeedback) setLinkInlineFeedback(null);
                              }}
                              placeholder={ui.linkEmailPlaceholder}
                              aria-label={ui.emailAria}
                              className="h-7 min-w-44 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none sm:w-52 sm:flex-none"
                            />
                            <button
                              type="submit"
                              disabled={linkEmailBusy || !linkEmailInput.trim()}
                              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/60 px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-surface-hover disabled:opacity-45 instrument-press"
                            >
                              {linkEmailBusy ? (
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Mail className="size-3 shrink-0" aria-hidden="true" />
                              )}
                              <span>{linkEmailBusy ? ui.linkingBtn : ui.linkEmailBtn}</span>
                            </button>
                          </form>
                        )}
                      </div>

                      {linkInlineFeedback && (
                        <div
                          className={cn(
                            'flex items-center justify-between gap-2 border-s-2 ps-2.5 text-[11.5px]',
                            linkInlineFeedback.status === 'ok'
                              ? 'border-verified text-verified'
                              : 'border-failed text-failed',
                          )}
                        >
                          <span>{linkInlineFeedback.message}</span>
                          <button
                            type="button"
                            onClick={() => setLinkInlineFeedback(null)}
                            aria-label={ui.dismiss}
                            className="cursor-pointer text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </section>
                  )}

                  {/* Accessible Models for Your wsl_live_ Key Inspector */}
                  <UnlockedModelsInspector
                    panelRef={unlockedPanelRef}
                    hasLoaded={hasLoadedKeys}
                    unlockedModels={unlockedModels}
                    unlockedLlmCount={unlockedLlmCount}
                    unlockedMediaCount={unlockedMediaCount}
                    totalCatalogModels={totalCatalogModels}
                    connectedSourceSummaries={connectedSourceSummaries}
                    ui={ui}
                    reduceMotion={reduceMotion}
                    onConnectOAuth={handleConnectOAuthFromInspector}
                    onOpenSources={() => setConsoleTab('sources')}
                  />
                </div>
              )}

              {/* TAB 2: FREE SOURCES */}
              {consoleTab === 'sources' && (
                <div className="space-y-8">
                  {/* Compact Single-Line PoolResetHud Strip */}
                  <PoolResetHud
                    connectedProviderCount={activeConnectedProviderCount}
                    totalProviders={UPSTREAM_PROVIDER_IDS.length}
                    credentials={credentials}
                    telemetry={telemetry}
                    telemetryAvailable={Boolean(telemetry?.available)}
                    authHeaders={authHeaders}
                  />

                  {/* Quick Paste Any Key Bar + Vault | Stateless Segmented Toggle */}
                  <section className="space-y-3 border-b border-border pb-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-medium text-foreground">
                          {t.keys.quickAddTitle}
                        </span>
                        <AnimatePresence initial={false}>
                          {quickDetectedProvider && byokMode === 'vault' && (
                            <motion.span
                              key={quickDetectedProvider}
                              initial={
                                reduceMotion
                                  ? { opacity: 0 }
                                  : { opacity: 0, transform: 'translateY(3px)' }
                              }
                              animate={{
                                opacity: 1,
                                transform: 'translateY(0px)',
                                transition: { duration: reduceMotion ? 0.01 : 0.15, ease: EASE_OUT },
                              }}
                              exit={
                                reduceMotion
                                  ? { opacity: 0, transition: { duration: 0.01 } }
                                  : {
                                      opacity: 0,
                                      transform: 'translateY(2px)',
                                      transition: { duration: 0.1, ease: EASE_OUT },
                                    }
                              }
                              className="inline-flex items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10.5px] font-medium text-verified"
                            >
                              <ProviderMark providerId={quickDetectedProvider} size={11} />
                              <span>{t.keys.quickAddDetected}:</span>
                              <span dir="ltr" className="font-mono">
                                {PROVIDER_METADATA[quickDetectedProvider].shortName}
                              </span>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Subtle Vault | Stateless Header Segmented Control */}
                      <LayoutGroup id="keys-byok-mode-toggle">
                        <div
                          role="group"
                          aria-label={t.keys.byokProvidersTitle}
                          className="inline-flex items-center rounded-full border border-border bg-surface p-0.5 text-[11px]"
                        >
                          {(
                            [
                              { id: 'vault' as const, label: ui.vaultModeShort },
                              { id: 'stateless' as const, label: ui.statelessModeShort },
                            ]
                          ).map((mode) => {
                            const active = byokMode === mode.id;
                            return (
                              <button
                                key={mode.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setByokMode(mode.id)}
                                className={cn(
                                  'relative cursor-pointer rounded-full px-3 py-1 font-medium transition-colors duration-150 instrument-press',
                                  active
                                    ? 'text-primary-foreground'
                                    : 'text-muted-foreground hover:text-foreground',
                                )}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="keys-byok-mode-pill"
                                    aria-hidden="true"
                                    transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                                    className="pointer-events-none absolute inset-0 z-0 rounded-full bg-primary"
                                  />
                                )}
                                <span className="relative z-10">{mode.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </LayoutGroup>
                    </div>

                    <AnimatePresence mode="wait" initial={false}>
                      {byokMode === 'stateless' ? (
                        <motion.div
                          key="byok-mode-stateless"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'translateY(5px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'translateY(0px)',
                            transition: { duration: reduceMotion ? 0.01 : 0.17, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : {
                                  opacity: 0,
                                  transform: 'translateY(4px)',
                                  transition: { duration: 0.1, ease: EASE_OUT },
                                }
                          }
                          className="space-y-2.5 pt-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <p className="flex items-center gap-1.5">
                              <code dir="ltr" className="font-mono text-foreground">
                                X-Provider-Key
                              </code>
                              <span aria-hidden="true">·</span>
                              <span>{ui.statelessDesc}</span>
                            </p>
                            <CopyButton
                              value={`curl ${baseEndpoint}/chat/completions \\\n  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\\n  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\\n  -d '{"model":"google/gemini-helium","messages":[{"role":"user","content":"Hi"}]}'`}
                              label={t.common.copy}
                              copiedLabel={t.common.copied}
                            />
                          </div>
                          <pre
                            dir="ltr"
                            className="overflow-x-auto rounded-lg border border-border bg-inset p-4 font-mono text-xs text-foreground"
                          >{`curl ${baseEndpoint}/chat/completions \\
  -H "Authorization: Bearer ${revealedKey || 'wsl_live_YOUR_KEY'}" \\
  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\
  -d '{"model":"google/gemini-helium","messages":[{"role":"user","content":"Hi"}]}'`}</pre>
                        </motion.div>
                      ) : (
                        <motion.form
                          key="byok-mode-vault"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'translateY(5px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'translateY(0px)',
                            transition: { duration: reduceMotion ? 0.01 : 0.17, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : {
                                  opacity: 0,
                                  transform: 'translateY(4px)',
                                  transition: { duration: 0.1, ease: EASE_OUT },
                                }
                          }
                          onSubmit={handleQuickSaveKey}
                          className="space-y-3"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <input
                              type="password"
                              dir="ltr"
                              value={quickKey}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQuickKey(val);
                                setQuickFeedback(null);
                                const auto = detectProviderFromKeyPrefix(val);
                                if (auto && auto !== quickEffectiveProvider) {
                                  setQuickAttested(false);
                                }
                              }}
                              placeholder={ui.quickPasteHint}
                              aria-label={t.keys.quickAddTitle}
                              className="h-9 min-w-52 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                            />

                            <select
                              aria-label={t.keys.quickAddSelectProvider}
                              value={quickEffectiveProvider}
                              onChange={(e) => {
                                setQuickManualProvider(e.target.value as UpstreamProviderId | '');
                                setQuickAttested(false);
                                setQuickFeedback(null);
                              }}
                              className="h-9 w-48 shrink-0 border-b border-border bg-background px-1 text-xs text-foreground focus:border-foreground focus:outline-none"
                            >
                              <option value="">{t.keys.quickAddSelectProvider}…</option>
                              {PROVIDER_LIST.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={() => void handleQuickTestKey()}
                              disabled={
                                !quickKey.trim() ||
                                !quickEffectiveProvider ||
                                quickTesting ||
                                quickSaving
                              }
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
                            >
                              {quickTesting ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <FlaskConical className="size-3" />
                              )}
                              <span>{quickTesting ? ui.testingBtn : ui.testBtn}</span>
                            </button>

                            <button
                              type="submit"
                              disabled={
                                !quickKey.trim() ||
                                !quickEffectiveProvider ||
                                quickSaving ||
                                quickTesting ||
                                Boolean(quickCompliance && !quickAttested)
                              }
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
                            >
                              {quickSaving ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Lock className="size-3" />
                              )}
                              <span>{quickSaving ? ui.savingBtn : t.keys.quickAddSave}</span>
                            </button>
                          </div>

                          <AnimatePresence initial={false}>
                            {quickCompliance && quickKey.trim().length > 0 && (
                              <motion.div
                                key={`quick-compliance-${quickEffectiveProvider}`}
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.01 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.18, ease: EASE_DRAWER },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.01 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.13, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <label className="flex cursor-pointer items-start gap-2 border-s-2 border-degraded ps-3 text-xs text-foreground">
                                  <input
                                    type="checkbox"
                                    checked={quickAttested}
                                    onChange={(e) => setQuickAttested(e.target.checked)}
                                    className="mt-0.5 size-3.5 shrink-0 accent-current"
                                  />
                                  <span className="leading-snug">
                                    <strong className="text-degraded">{quickCompliance.title}:</strong>{' '}
                                    {quickCompliance.checkbox}
                                  </span>
                                </label>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          <AnimatePresence initial={false}>
                            {quickFeedback && (
                              <motion.div
                                key={`quick-fb-${quickFeedback.status}-${quickFeedback.message}`}
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.01 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.18, ease: EASE_OUT },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.01 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.13, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <div
                                  className={cn(
                                    'border-s-2 ps-3 text-xs',
                                    quickFeedback.status === 'valid'
                                      ? 'border-verified text-verified'
                                      : quickFeedback.status === 'warning'
                                        ? 'border-degraded text-degraded'
                                        : quickFeedback.status === 'error'
                                          ? 'border-failed text-failed'
                                          : 'border-border text-muted-foreground',
                                  )}
                                >
                                  {quickFeedback.message}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.form>
                      )}
                    </AnimatePresence>
                  </section>

                  {/* Minimal 1-Row Quick-Start Strip (Auto-hides once user connects ≥1 provider) */}
                  {credentials.length === 0 && !quickStartDismissed && (
                    <div
                      aria-label="Quick start"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-surface/50 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                          {locale === 'fa' ? 'شروع سریع:' : locale === 'zh' ? '快速开始：' : locale === 'es' ? 'Inicio rápido:' : 'Quick start:'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            zeroSignupSectionRef.current?.scrollIntoView({
                              behavior: reduceMotion ? 'auto' : 'smooth',
                              block: 'start',
                            })
                          }
                          className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border bg-background px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-border-strong instrument-press"
                        >
                          {locale === 'fa' ? 'تست فوری (بدون کلید)' : locale === 'zh' ? '免密钥试用' : locale === 'es' ? 'Probar sin claves' : 'Try now (0 keys)'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            oauthSectionRef.current?.scrollIntoView({
                              behavior: reduceMotion ? 'auto' : 'smooth',
                              block: 'start',
                            })
                          }
                          className="inline-flex h-7 cursor-pointer items-center rounded-full border border-verified-border bg-verified-bg/60 px-3 text-[11.5px] font-medium text-verified transition-colors hover:bg-verified-bg instrument-press"
                        >
                          {locale === 'fa' ? 'پیشنهادی کدنویسی (OAuth)' : locale === 'zh' ? '编程推荐（一键 OAuth）' : locale === 'es' ? 'Código (OAuth 1-clic)' : 'Coding (1-click OAuth)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setByokFilter('core');
                            byokSectionRef.current?.scrollIntoView({
                              behavior: reduceMotion ? 'auto' : 'smooth',
                              block: 'start',
                            });
                          }}
                          className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border bg-background px-3 text-[11.5px] font-medium text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground instrument-press"
                        >
                          {locale === 'fa' ? 'کد خصوصی (ZDR)' : locale === 'zh' ? '隐私代码（ZDR）' : locale === 'es' ? 'Código privado (ZDR)' : 'Private code (ZDR)'}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setQuickStartDismissed(true)}
                        aria-label={ui.dismiss}
                        className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {/* SECTION 1 — 1-CLICK OAUTH CONNECT (Zero Key Copy-Paste!) */}
                  <section ref={oauthSectionRef} className="scroll-mt-6 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2
                          className={cn(
                            'text-xs font-semibold text-muted-foreground',
                            locale === 'en' && 'uppercase tracking-[0.06em]',
                          )}
                        >
                          {t.keys.oauthProvidersTitle} ({visibleOAuthCards.length})
                        </h2>
                        <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                          {ui.oauthSectionSub}
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-3.5 md:grid-cols-2">
                      {visibleOAuthCards.map((card) => {
                        const providerId = card.providerId;
                        const meta = PROVIDER_METADATA[providerId];
                        const storedList = credsByProvider.get(providerId) ?? [];
                        const isConnected = storedList.length > 0;
                        const hasActiveSlot = storedList.some(
                          (c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs,
                        );
                        const backupOpen = Boolean(oauthBackupOpen[providerId]);
                        const feedback = providerFeedback[providerId];
                        const testing = feedback?.status === 'testing';
                        const saving = Boolean(providerSaving[providerId]);
                        const inputVal = providerInputs[providerId] ?? '';
                        const labelVal = providerLabels[providerId] ?? '';
                        const suggestedLabel = suggestNextKeyLabel(storedList);
                        const modelCount = modelCountsByProvider.get(providerId) ?? 0;
                        const liveBalance = providerId === 'openrouter' ? balances.openrouter : null;
                        const compliance = getComplianceForProvider(providerId, ui);
                        const attested = Boolean(providerAttested[providerId]);

                        return (
                          <div
                            key={providerId}
                            data-provider-row={providerId}
                            className={cn(
                              'flex min-w-0 flex-col justify-between gap-3.5 rounded-xl border p-4 transition-colors duration-150',
                              focusedProviderParam === providerId
                                ? 'border-verified/65 bg-verified-bg/20'
                                : 'border-border bg-transparent hover:border-border-strong',
                            )}
                          >
                            <div className="space-y-2.5">
                              {/* Card Header */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <span
                                    className={cn(
                                      'size-1.5 shrink-0 rounded-full',
                                      hasActiveSlot
                                        ? 'bg-verified'
                                        : isConnected
                                          ? 'bg-degraded'
                                          : 'bg-border-strong',
                                    )}
                                    aria-hidden="true"
                                  />
                                  <ProviderMark
                                    providerId={providerId}
                                    size={15}
                                    className="text-foreground"
                                  />
                                  <span className="truncate text-sm font-semibold text-foreground">
                                    {meta.name}
                                  </span>
                                  <span className="inline-flex shrink-0 items-baseline gap-1 text-[11px] text-muted-foreground">
                                    <span dir="ltr" className="font-mono tabular-nums">
                                      {modelCount}
                                    </span>
                                    <span>
                                      {modelCount === 1 ? ui.modelSingular : ui.modelPlural}
                                    </span>
                                  </span>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  <PrivacyPolicyPill policy={meta.privacyPolicy} />
                                  {isConnected && liveBalance && (
                                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-verified">
                                      <span dir="ltr">{liveBalance.label}</span>
                                      <button
                                        type="button"
                                        onClick={() => void loadBalances()}
                                        disabled={balancesLoading}
                                        aria-label={t.keys.refreshBalances}
                                        className="inline-flex size-4 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-45"
                                      >
                                        <RefreshCw
                                          className={cn(
                                            'size-2.5',
                                            balancesLoading && 'animate-spin',
                                          )}
                                        />
                                      </button>
                                    </span>
                                  )}
                                  {providerId === 'openrouter' &&
                                    isConnected &&
                                    !liveBalance &&
                                    balancesLoading && (
                                      <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                                    )}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <p dir="ltr" className="font-mono text-[11.5px] text-secondary-foreground">
                                  {card.subtitle}
                                </p>
                                <p dir="ltr" className="text-[11px] text-muted-foreground">
                                  {SHORT_FREE_LIMITS[providerId]}
                                </p>
                              </div>

                              {/* Saved Labeled Slots */}
                              {storedList.length > 0 && (
                                <div className="divide-y divide-border/70 border-y border-border/70">
                                  {storedList.map((cred) => {
                                    const expiry = formatExpiryCountdown(cred.expiresAt, nowMs, ui);
                                    return (
                                      <div
                                        key={cred.id}
                                        className="flex items-center justify-between gap-2 py-2 text-xs"
                                      >
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                          <span
                                            dir="ltr"
                                            className="font-mono text-[11px] font-medium text-verified"
                                          >
                                            {cred.keyLabel}
                                          </span>
                                          <code
                                            dir="ltr"
                                            className="truncate font-mono text-[11px] text-foreground"
                                          >
                                            {cred.keyHint}
                                          </code>
                                          {card.autoRefresh &&
                                            cred.credentialType.startsWith('oauth-') && (
                                              <span className="font-mono text-[10px] text-verified">
                                                · Auto-Refresh
                                              </span>
                                            )}
                                          {expiry && (
                                            <span
                                              className={cn(
                                                'text-[10.5px] tabular-nums',
                                                expiry.expired
                                                  ? 'text-failed'
                                                  : expiry.urgent
                                                    ? 'text-degraded'
                                                    : 'text-muted-foreground',
                                              )}
                                            >
                                              · {expiry.label}
                                            </span>
                                          )}
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleRemoveCredential(providerId, cred.keyLabel)
                                          }
                                          className="shrink-0 cursor-pointer text-[11px] text-muted-foreground transition-colors hover:text-failed"
                                        >
                                          {t.common.remove}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Collapsible + Backup Key Form */}
                              <AnimatePresence initial={false}>
                                {backupOpen && (
                                  <motion.div
                                    key={`${providerId}-backup`}
                                    initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                    animate={
                                      reduceMotion
                                        ? { opacity: 1, transition: { duration: 0.1 } }
                                        : {
                                            height: 'auto',
                                            opacity: 1,
                                            transition: { duration: 0.2, ease: EASE_OUT },
                                          }
                                    }
                                    exit={
                                      reduceMotion
                                        ? { opacity: 0, transition: { duration: 0.08 } }
                                        : {
                                            height: 0,
                                            opacity: 0,
                                            transition: { duration: 0.15, ease: EASE_OUT },
                                          }
                                    }
                                    className="overflow-hidden"
                                  >
                                    <form
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        if (
                                          inputVal.trim() &&
                                          !testing &&
                                          !saving &&
                                          (!compliance || attested)
                                        ) {
                                          void handleSaveProviderKey(providerId);
                                        }
                                      }}
                                      className="space-y-2.5 border-t border-dashed border-border pt-3"
                                    >
                                      <div className="flex items-center gap-2">
                                        <input
                                          type="text"
                                          dir="ltr"
                                          value={labelVal}
                                          onChange={(e) =>
                                            setProviderLabels((prev) => ({
                                              ...prev,
                                              [providerId]: e.target.value,
                                            }))
                                          }
                                          placeholder={suggestedLabel}
                                          aria-label={`${meta.name} key label`}
                                          className="h-8 w-24 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                                        />
                                        <input
                                          type="password"
                                          dir="ltr"
                                          value={inputVal}
                                          onChange={(e) =>
                                            setProviderInputs((prev) => ({
                                              ...prev,
                                              [providerId]: e.target.value,
                                            }))
                                          }
                                          placeholder={meta.keyPrefixHint}
                                          aria-label={`${meta.name} backup API key`}
                                          className="h-8 min-w-0 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                                        />
                                      </div>

                                      {compliance && (
                                        <label className="flex cursor-pointer items-start gap-2 border-s-2 border-degraded ps-2.5 text-[11px] text-foreground">
                                          <input
                                            type="checkbox"
                                            checked={attested}
                                            onChange={(e) =>
                                              setProviderAttested((prev) => ({
                                                ...prev,
                                                [providerId]: e.target.checked,
                                              }))
                                            }
                                            className="mt-0.5 size-3.5 shrink-0 accent-current"
                                          />
                                          <span className="leading-snug">{compliance.checkbox}</span>
                                        </label>
                                      )}

                                      {feedback && (
                                        <div
                                          className={cn(
                                            'text-[11px]',
                                            feedback.status === 'valid'
                                              ? 'text-verified'
                                              : feedback.status === 'warning'
                                                ? 'text-degraded'
                                                : feedback.status === 'error'
                                                  ? 'text-failed'
                                                  : 'text-muted-foreground',
                                          )}
                                        >
                                          {feedback.message}
                                        </div>
                                      )}

                                      <div className="flex items-center gap-3 text-xs">
                                        <button
                                          type="button"
                                          onClick={() => void handleTestProviderKey(providerId)}
                                          disabled={!inputVal.trim() || testing || saving}
                                          className="cursor-pointer font-medium text-muted-foreground hover:text-foreground disabled:opacity-45"
                                        >
                                          {testing ? ui.testingBtn : ui.testBtn}
                                        </button>
                                        <button
                                          type="submit"
                                          disabled={
                                            !inputVal.trim() ||
                                            testing ||
                                            saving ||
                                            Boolean(compliance && !attested)
                                          }
                                          className="cursor-pointer font-semibold text-verified hover:underline underline-offset-4 disabled:opacity-45"
                                        >
                                          {saving ? ui.savingBtn : ui.saveBtn}
                                        </button>
                                      </div>
                                    </form>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <div className="flex flex-wrap items-center gap-3">
                                <a
                                  href={card.startPath}
                                  className={cn(
                                    'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold instrument-press',
                                    isConnected
                                      ? 'border border-border-strong bg-transparent text-foreground hover:bg-surface-hover'
                                      : 'cta-glint bg-primary text-primary-foreground hover:opacity-90',
                                  )}
                                >
                                  <Zap className="size-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    {isConnected ? ui.reconnectVerb : ui.connectVerb}{' '}
                                    {meta.shortName}
                                  </span>
                                  <ExternalLink className="size-3" aria-hidden="true" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOauthBackupOpen((prev) => ({
                                      ...prev,
                                      [providerId]: !prev[providerId],
                                    }))
                                  }
                                  className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                                >
                                  {backupOpen ? t.common.cancel : ui.backupKey}
                                </button>
                              </div>

                              {card.ttlNote && (
                                <span dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                                  {card.ttlNote}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* SECTION 2 — ZERO-SIGNUP REMOTE CLOUD POOLS (AI Horde & BlockRun — Remote GPUs, NOT local!) */}
                  <section ref={zeroSignupSectionRef} className="scroll-mt-6 space-y-3 border-t border-border pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Cloud className="size-3.5 text-degraded" aria-hidden="true" />
                          <h2
                            className={cn(
                              'text-xs font-semibold text-foreground',
                              locale === 'en' && 'uppercase tracking-[0.06em]',
                            )}
                          >
                            {ui.remoteCloudTitle}
                          </h2>
                        </div>
                        <p className="text-[11.5px] text-muted-foreground">
                          {ui.remoteCloudSubtitle}
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-3.5 md:grid-cols-2">
                      {ZERO_SIGNUP_REMOTE_POOLS.map((pool) => {
                        const meta = PROVIDER_METADATA[pool.providerId];
                        const storedList = credsByProvider.get(pool.providerId) ?? [];
                        const isEnabled = storedList.length > 0;
                        const compliance = getComplianceForProvider(pool.providerId, ui);
                        const attested = Boolean(providerAttested[pool.providerId]);
                        const saving = Boolean(providerSaving[pool.providerId]);
                        const feedback = providerFeedback[pool.providerId];
                        const modelCount = modelCountsByProvider.get(pool.providerId) ?? 0;
                        const personalVal = providerInputs[pool.providerId] ?? '';

                        return (
                          <div
                            key={pool.providerId}
                            data-provider-row={pool.providerId}
                            className={cn(
                              'flex min-w-0 flex-col justify-between gap-3 rounded-xl border p-4 transition-colors',
                              focusedProviderParam === pool.providerId
                                ? 'border-verified/65 bg-verified-bg/20'
                                : 'border-border bg-transparent hover:border-border-strong',
                            )}
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <span
                                    className={cn(
                                      'size-1.5 shrink-0 rounded-full',
                                      isEnabled ? 'bg-verified' : 'bg-border-strong',
                                    )}
                                    aria-hidden="true"
                                  />
                                  <ProviderMark
                                    providerId={pool.providerId}
                                    size={15}
                                    className="text-foreground"
                                  />
                                  <span className="text-sm font-semibold text-foreground">
                                    {meta.shortName}
                                  </span>
                                  <span className="font-mono text-[10.5px] text-muted-foreground">
                                    {modelCount}{' '}
                                    {modelCount === 1 ? ui.modelSingular : ui.modelPlural}
                                  </span>
                                </div>
                                <PrivacyPolicyPill policy={meta.privacyPolicy} />
                              </div>

                              <div className="space-y-0.5">
                                <p dir="ltr" className="font-mono text-[11px] text-secondary-foreground">
                                  {pool.defaultLabel}
                                </p>
                                <p dir="ltr" className="text-[11px] text-muted-foreground">
                                  {pool.subtitle}
                                </p>
                              </div>

                              {/* Enabled slot strip */}
                              {storedList.length > 0 && (
                                <div className="divide-y divide-border/70 border-y border-border/70">
                                  {storedList.map((cred) => (
                                    <div
                                      key={cred.id}
                                      className="flex items-center justify-between gap-2 py-1.5 text-xs"
                                    >
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                          <CheckCircle2 className="size-2.5" />
                                          {ui.enabledBadge}
                                        </span>
                                        <span dir="ltr" className="font-mono text-[11px] text-foreground">
                                          {cred.keyLabel}
                                        </span>
                                        <code
                                          dir="ltr"
                                          className="truncate font-mono text-[10.5px] text-muted-foreground"
                                        >
                                          {cred.keyHint}
                                        </code>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleRemoveCredential(pool.providerId, cred.keyLabel)
                                        }
                                        className="shrink-0 cursor-pointer text-[11px] text-muted-foreground hover:text-failed"
                                      >
                                        {t.common.remove}
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Transparent Non-ZDR Notice Checkbox */}
                              {compliance && (
                                <label className="flex cursor-pointer items-start gap-2 border-s-2 border-degraded ps-2.5 text-[11px] text-foreground">
                                  <input
                                    type="checkbox"
                                    checked={attested}
                                    onChange={(e) =>
                                      setProviderAttested((prev) => ({
                                        ...prev,
                                        [pool.providerId]: e.target.checked,
                                      }))
                                    }
                                    className="mt-0.5 size-3.5 shrink-0 accent-current"
                                  />
                                  <span className="leading-snug text-secondary-foreground">
                                    <strong className="text-degraded">{compliance.title}:</strong>{' '}
                                    {compliance.checkbox}
                                  </span>
                                </label>
                              )}

                              {/* Optional personal AI Horde API key input */}
                              {pool.supportsPersonalKey && hordePersonalKeyOpen && (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    if (personalVal.trim() && attested && !saving) {
                                      void handleSaveProviderKey(pool.providerId, {
                                        secretOverride: personalVal.trim(),
                                        credentialType: 'byok',
                                        complianceOverride: attested,
                                      });
                                    }
                                  }}
                                  className="flex flex-wrap items-center gap-2 border-t border-dashed border-border pt-2.5"
                                >
                                  <input
                                    type="password"
                                    dir="ltr"
                                    value={personalVal}
                                    onChange={(e) =>
                                      setProviderInputs((prev) => ({
                                        ...prev,
                                        [pool.providerId]: e.target.value,
                                      }))
                                    }
                                    placeholder={pool.personalKeyPlaceholder}
                                    aria-label="Personal AI Horde API key"
                                    className="h-8 min-w-44 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!personalVal.trim() || !attested || saving}
                                    className="cursor-pointer text-xs font-semibold text-verified hover:underline underline-offset-4 disabled:opacity-45"
                                  >
                                    {saving ? ui.savingBtn : ui.saveBtn}
                                  </button>
                                </form>
                              )}

                              {feedback && (
                                <div
                                  className={cn(
                                    'border-s-2 ps-2.5 text-[11px]',
                                    feedback.status === 'valid'
                                      ? 'border-verified text-verified'
                                      : feedback.status === 'error'
                                        ? 'border-failed text-failed'
                                        : 'border-degraded text-degraded',
                                  )}
                                >
                                  {feedback.message}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <button
                                type="button"
                                disabled={!attested || saving}
                                onClick={() =>
                                  void handleSaveProviderKey(pool.providerId, {
                                    secretOverride: pool.defaultSecret,
                                    credentialType: 'zero-signup-cloud',
                                    complianceOverride: true,
                                  })
                                }
                                className={cn(
                                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-40 instrument-press',
                                  isEnabled
                                    ? 'border border-border-strong bg-transparent text-foreground hover:bg-surface-hover'
                                    : 'bg-primary text-primary-foreground hover:opacity-90',
                                )}
                              >
                                {saving ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Cloud className="size-3" />
                                )}
                                <span>
                                  {saving ? ui.enablingRemotePool : ui.enableRemotePool}
                                </span>
                              </button>

                              {pool.supportsPersonalKey && (
                                <button
                                  type="button"
                                  onClick={() => setHordePersonalKeyOpen((v) => !v)}
                                  className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                                >
                                  {hordePersonalKeyOpen ? t.common.cancel : ui.usePersonalHordeKey}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* SECTION 3 — ORGANIZED RECURRING $0.00 BYOK POOLS (Grouped & Collapsible) */}
                  <section ref={byokSectionRef} className="scroll-mt-6 space-y-4 border-t border-border pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
                      <LayoutGroup id="keys-byok-filter-pills">
                        <div
                          role="group"
                          aria-label={t.keys.byokProvidersTitle}
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {(
                            [
                              {
                                id: 'all' as const,
                                label: ui.filterAll,
                                count: ALL_BYOK_PROVIDERS.length,
                              },
                              {
                                id: 'connected' as const,
                                label: ui.filterConnected,
                                count: connectedByokCount,
                              },
                              {
                                id: 'core' as const,
                                label: ui.filterCore,
                                count: CORE_CLOUD_BYOK_PROVIDERS.length,
                              },
                              {
                                id: 'nonzdr' as const,
                                label: ui.filterNonZdr,
                                count: NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS.length,
                              },
                              {
                                id: 'optin' as const,
                                label: ui.filterOptIn,
                                count: OPTIN_REGIONAL_BYOK_PROVIDERS.length,
                              },
                              {
                                id: 'media' as const,
                                label: ui.filterMedia,
                                count: MEDIA_BYOK_PROVIDERS.length,
                              },
                            ]
                          ).map((pill) => {
                            const active = byokFilter === pill.id;
                            return (
                              <button
                                key={pill.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setByokFilter(pill.id)}
                                className={cn(
                                  'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-medium transition-colors duration-150 instrument-press',
                                  active
                                    ? 'border-transparent text-foreground'
                                    : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                                )}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="keys-byok-filter-pill"
                                    aria-hidden="true"
                                    transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                                    className="pointer-events-none absolute -inset-px z-0 rounded-full border border-verified/55 bg-verified/12"
                                  />
                                )}
                                <span className="relative z-10">{pill.label}</span>
                                <span
                                  dir="ltr"
                                  className={cn(
                                    'relative z-10 font-mono text-[10.5px] tabular-nums',
                                    active ? 'text-verified' : 'text-muted-foreground/80',
                                  )}
                                >
                                  ({pill.count})
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </LayoutGroup>

                      <span className="inline-flex items-baseline gap-1 text-[11px] text-muted-foreground">
                        <span dir="ltr" className="font-mono tabular-nums">
                          {credentials.length}/{MAX_CREDENTIALS_PER_USER}
                        </span>
                        <span>{ui.slotsUnit}</span>
                      </span>
                    </div>

                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={byokFilter}
                        initial={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, transform: 'translateY(5px)' }
                        }
                        animate={{
                          opacity: 1,
                          transform: 'translateY(0px)',
                          transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                        }}
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.01 } }
                            : {
                                opacity: 0,
                                transform: 'translateY(4px)',
                                transition: { duration: 0.1, ease: EASE_OUT },
                              }
                        }
                      >
                        {filteredByokProviders.length === 0 ? (
                          <div className="py-10 text-center text-xs text-muted-foreground">
                            <p>{ui.noConnectedByok}</p>
                            <button
                              type="button"
                              onClick={() => setByokFilter('all')}
                              className="mt-2.5 cursor-pointer font-medium text-foreground underline underline-offset-4"
                            >
                              {ui.showAllSources}
                            </button>
                          </div>
                        ) : byokFilter === 'all' ? (
                          <div className="space-y-5">
                            {byokGroups.map((group) => {
                              const groupOpen = openGroups[group.key];
                              const connectedInGroup = group.providers.filter(
                                (p) => (credsByProvider.get(p.id)?.length ?? 0) > 0,
                              ).length;

                              return (
                                <div
                                  key={group.key}
                                  className="rounded-xl border border-border/80 bg-transparent"
                                >
                                  <button
                                    type="button"
                                    aria-expanded={groupOpen}
                                    onClick={() =>
                                      setOpenGroups((prev) => ({
                                        ...prev,
                                        [group.key]: !prev[group.key],
                                      }))
                                    }
                                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-surface-hover"
                                  >
                                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                                      <h3
                                        className={cn(
                                          'text-xs font-semibold',
                                          group.key === 'nonzdr'
                                            ? 'text-degraded'
                                            : 'text-foreground',
                                        )}
                                      >
                                        {group.title}
                                      </h3>
                                      <span
                                        dir="ltr"
                                        className="font-mono text-[10.5px] text-muted-foreground tabular-nums"
                                      >
                                        {group.providers.length}
                                      </span>
                                      {connectedInGroup > 0 && (
                                        <span className="rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10px] font-medium text-verified tabular-nums">
                                          {connectedInGroup} {ui.filterConnected.toLowerCase()}
                                        </span>
                                      )}
                                    </div>
                                    <ChevronDown
                                      aria-hidden="true"
                                      className={cn(
                                        'size-3.5 shrink-0 text-muted-foreground motion-reduce:transition-none',
                                        !reduceMotion && 'transition-transform duration-200',
                                      )}
                                      style={{
                                        transform: groupOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                      }}
                                    />
                                  </button>

                                  <AnimatePresence initial={false}>
                                    {groupOpen && (
                                      <motion.div
                                        key={`byok-group-${group.key}`}
                                        initial={
                                          reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                        }
                                        animate={
                                          reduceMotion
                                            ? { opacity: 1, transition: { duration: 0.01 } }
                                            : {
                                                height: 'auto',
                                                opacity: 1,
                                                transition: { duration: 0.22, ease: EASE_DRAWER },
                                              }
                                        }
                                        exit={
                                          reduceMotion
                                            ? { opacity: 0, transition: { duration: 0.01 } }
                                            : {
                                                height: 0,
                                                opacity: 0,
                                                transition: { duration: 0.15, ease: EASE_OUT },
                                              }
                                        }
                                        className="overflow-hidden"
                                      >
                                        {group.amberNotice && (
                                          <div className="flex items-start gap-2 border-t border-degraded/30 bg-degraded/8 px-4 py-2.5 text-[11.5px] text-degraded">
                                            <AlertTriangle
                                              className="mt-0.5 size-3.5 shrink-0"
                                              aria-hidden="true"
                                            />
                                            <span>{group.amberNotice}</span>
                                          </div>
                                        )}

                                        <div role="list" className="border-t border-border/80">
                                          {group.providers.map((providerMeta) => {
                                            const storedList =
                                              credsByProvider.get(providerMeta.id) ?? [];
                                            const isOpen = expandedProviderId === providerMeta.id;
                                            return (
                                              <ProviderLedgerRow
                                                key={providerMeta.id}
                                                providerMeta={providerMeta}
                                                displayName={
                                                  providerMeta.id === 'cloudflare-workers-ai'
                                                    ? 'Cloudflare Workers AI'
                                                    : providerMeta.name
                                                }
                                                shortLimit={SHORT_FREE_LIMITS[providerMeta.id]}
                                                modelCount={
                                                  modelCountsByProvider.get(providerMeta.id) ?? 0
                                                }
                                                storedList={storedList}
                                                isOpen={isOpen}
                                                highlighted={
                                                  focusedProviderParam === providerMeta.id
                                                }
                                                inputValue={providerInputs[providerMeta.id] ?? ''}
                                                keyLabelValue={
                                                  providerLabels[providerMeta.id] ?? ''
                                                }
                                                suggestedLabel={suggestNextKeyLabel(storedList)}
                                                attested={Boolean(
                                                  providerAttested[providerMeta.id],
                                                )}
                                                saving={Boolean(providerSaving[providerMeta.id])}
                                                feedback={providerFeedback[providerMeta.id]}
                                                compliance={getComplianceForProvider(
                                                  providerMeta.id,
                                                  ui,
                                                )}
                                                ui={ui}
                                                removeLabel={t.common.remove}
                                                reduceMotion={reduceMotion}
                                                inlineOAuthHref={
                                                  providerMeta.id === 'cloudflare-workers-ai' &&
                                                  oauthAvailability.cloudflare
                                                    ? '/api/oauth/cloudflare/start'
                                                    : providerMeta.id === 'kado' &&
                                                        oauthAvailability.kado
                                                      ? '/api/oauth/kado/start'
                                                      : undefined
                                                }
                                                onToggle={() =>
                                                  setExpandedProviderId((prev) =>
                                                    prev === providerMeta.id
                                                      ? null
                                                      : providerMeta.id,
                                                  )
                                                }
                                                onInputChange={(val) =>
                                                  setProviderInputs((prev) => ({
                                                    ...prev,
                                                    [providerMeta.id]: val,
                                                  }))
                                                }
                                                onKeyLabelChange={(val) =>
                                                  setProviderLabels((prev) => ({
                                                    ...prev,
                                                    [providerMeta.id]: val,
                                                  }))
                                                }
                                                onAttestChange={(checked) =>
                                                  setProviderAttested((prev) => ({
                                                    ...prev,
                                                    [providerMeta.id]: checked,
                                                  }))
                                                }
                                                onTest={() =>
                                                  void handleTestProviderKey(providerMeta.id)
                                                }
                                                onSave={() =>
                                                  void handleSaveProviderKey(providerMeta.id)
                                                }
                                                onRemove={(label) =>
                                                  void handleRemoveCredential(
                                                    providerMeta.id,
                                                    label,
                                                  )
                                                }
                                              />
                                            );
                                          })}
                                        </div>
                                      </motion.div>
                                    )}
                                  </AnimatePresence>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {byokFilter === 'nonzdr' && (
                              <div className="flex items-start gap-2 rounded-xl border border-degraded/35 bg-degraded/10 px-4 py-2.5 text-xs text-degraded">
                                <AlertTriangle
                                  className="mt-0.5 size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{ui.groupNonZdrNotice}</span>
                              </div>
                            )}

                            <div role="list" className="border-t border-border/80">
                              {filteredByokProviders.map((providerMeta) => {
                                const storedList = credsByProvider.get(providerMeta.id) ?? [];
                                const isOpen = expandedProviderId === providerMeta.id;
                                return (
                                  <ProviderLedgerRow
                                    key={providerMeta.id}
                                    providerMeta={providerMeta}
                                    displayName={
                                      providerMeta.id === 'cloudflare-workers-ai'
                                        ? 'Cloudflare Workers AI'
                                        : providerMeta.name
                                    }
                                    shortLimit={SHORT_FREE_LIMITS[providerMeta.id]}
                                    modelCount={modelCountsByProvider.get(providerMeta.id) ?? 0}
                                    storedList={storedList}
                                    isOpen={isOpen}
                                    highlighted={focusedProviderParam === providerMeta.id}
                                    inputValue={providerInputs[providerMeta.id] ?? ''}
                                    keyLabelValue={providerLabels[providerMeta.id] ?? ''}
                                    suggestedLabel={suggestNextKeyLabel(storedList)}
                                    attested={Boolean(providerAttested[providerMeta.id])}
                                    saving={Boolean(providerSaving[providerMeta.id])}
                                    feedback={providerFeedback[providerMeta.id]}
                                    compliance={getComplianceForProvider(providerMeta.id, ui)}
                                    ui={ui}
                                    removeLabel={t.common.remove}
                                    reduceMotion={reduceMotion}
                                    inlineOAuthHref={
                                      providerMeta.id === 'cloudflare-workers-ai' &&
                                      oauthAvailability.cloudflare
                                        ? '/api/oauth/cloudflare/start'
                                        : providerMeta.id === 'kado' && oauthAvailability.kado
                                          ? '/api/oauth/kado/start'
                                          : undefined
                                    }
                                    onToggle={() =>
                                      setExpandedProviderId((prev) =>
                                        prev === providerMeta.id ? null : providerMeta.id,
                                      )
                                    }
                                    onInputChange={(val) =>
                                      setProviderInputs((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: val,
                                      }))
                                    }
                                    onKeyLabelChange={(val) =>
                                      setProviderLabels((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: val,
                                      }))
                                    }
                                    onAttestChange={(checked) =>
                                      setProviderAttested((prev) => ({
                                        ...prev,
                                        [providerMeta.id]: checked,
                                      }))
                                    }
                                    onTest={() => void handleTestProviderKey(providerMeta.id)}
                                    onSave={() => void handleSaveProviderKey(providerMeta.id)}
                                    onRemove={(label) =>
                                      void handleRemoveCredential(providerMeta.id, label)
                                    }
                                  />
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>

                    {/* Legacy Retired Credentials — 1-Click Cleanup Row */}
                    {retiredCredentials.length > 0 && (
                      <div className="space-y-2.5 border-t border-dashed border-border pt-6">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3
                            className={cn(
                              'text-[11px] font-semibold text-muted-foreground',
                              locale === 'en' && 'uppercase tracking-[0.06em]',
                            )}
                          >
                            {t.keys.retiredLegacyTitle}
                          </h3>
                          <p className="text-[11px] text-muted-foreground">
                            {t.keys.retiredLegacyHint}
                          </p>
                        </div>
                        <div className="divide-y divide-border/70 border-y border-border/70">
                          {retiredCredentials.map((cred) => (
                            <div
                              key={cred.id}
                              className="flex items-center justify-between gap-3 px-2 py-2.5 text-xs"
                            >
                              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                                <span className="rounded-full border border-border-strong px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  {t.keys.retiredBadge}
                                </span>
                                <span className="font-medium text-secondary-foreground">
                                  {formatProviderName(cred.provider)}
                                </span>
                                <span
                                  dir="ltr"
                                  className="font-mono text-[11px] text-muted-foreground"
                                >
                                  {cred.keyLabel}
                                </span>
                                <code
                                  dir="ltr"
                                  className="truncate font-mono text-[11px] text-muted-foreground"
                                >
                                  {cred.keyHint}
                                </code>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRemoveCredential(cred.provider, cred.keyLabel)
                                }
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-failed instrument-press"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                                <span>{t.common.remove}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* TAB 3: FAILOVER COMBOS */}
              {consoleTab === 'combos' && <ComboBuilder authHeaders={authHeaders} />}

              {/* TAB 4: USAGE & ANALYTICS */}
              {consoleTab === 'usage' && (
                <UsageDashboard
                  keys={keys}
                  initialTelemetry={telemetry}
                  authHeaders={authHeaders}
                  ui={ui}
                  locale={locale}
                  connectedProviderCount={activeConnectedProviderCount}
                  connectGuideHref={connectGuideHref}
                  pinging={pinging}
                  refreshSignal={usageRefreshSignal}
                  onRunTestPing={() => void handleTestPing()}
                  onOpenSources={() => setConsoleTab('sources')}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

interface UnlockedModelsInspectorProps {
  readonly panelRef: React.RefObject<HTMLElement | null>;
  readonly hasLoaded: boolean;
  readonly unlockedModels: readonly UnlockedModelItem[];
  readonly unlockedLlmCount: number;
  readonly unlockedMediaCount: number;
  readonly totalCatalogModels: number;
  readonly connectedSourceSummaries: readonly ConnectedSourceSummary[];
  readonly ui: KeysUiStrings;
  readonly reduceMotion: boolean | null;
  readonly onConnectOAuth: () => void;
  readonly onOpenSources: () => void;
}

function UnlockedModelsInspector({
  panelRef,
  hasLoaded,
  unlockedModels,
  unlockedLlmCount,
  unlockedMediaCount,
  totalCatalogModels,
  connectedSourceSummaries,
  ui,
  reduceMotion,
  onConnectOAuth,
  onOpenSources,
}: UnlockedModelsInspectorProps) {
  const [selectedSource, setSelectedSource] = React.useState<UpstreamProviderId | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [kindFilter, setKindFilter] = React.useState<'all' | 'llm' | 'media'>('all');
  const [copiedModelId, setCopiedModelId] = React.useState<string | null>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const effectiveSource =
    selectedSource && connectedSourceSummaries.some((s) => s.providerId === selectedSource)
      ? selectedSource
      : null;

  const filteredBySource = React.useMemo(() => {
    if (!effectiveSource) return unlockedModels;
    return unlockedModels.filter((m) => m.matchedProviders.includes(effectiveSource));
  }, [effectiveSource, unlockedModels]);

  const previewFlagshipModels = React.useMemo(() => {
    const sorted = [...filteredBySource].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'llm' ? -1 : 1;
      if (a.isFlagship !== b.isFlagship) return a.isFlagship ? -1 : 1;
      return a.popularityRank - b.popularityRank;
    });
    return sorted.slice(0, 6);
  }, [filteredBySource]);

  const hasBothKindsInScope = React.useMemo(() => {
    let hasLlm = false;
    let hasMedia = false;
    for (const m of filteredBySource) {
      if (m.kind === 'llm') hasLlm = true;
      else hasMedia = true;
      if (hasLlm && hasMedia) return true;
    }
    return false;
  }, [filteredBySource]);

  const effectiveKindFilter = hasBothKindsInScope ? kindFilter : 'all';

  const drawerModels = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredBySource.filter((m) => {
      if (effectiveKindFilter !== 'all' && m.kind !== effectiveKindFilter) return false;
      if (!q) return true;
      if (m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) return true;
      if (m.tagLabel.toLowerCase().includes(q)) return true;
      return m.matchedProviders.some((p) => {
        const meta = PROVIDER_METADATA[p];
        return (
          p.toLowerCase().includes(q) ||
          meta.shortName.toLowerCase().includes(q) ||
          meta.name.toLowerCase().includes(q)
        );
      });
    });
  }, [effectiveKindFilter, filteredBySource, searchQuery]);

  async function handleCopyModelSlug(modelId: string) {
    try {
      await navigator.clipboard.writeText(modelId);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = modelId;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedModelId(modelId);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedModelId(null), 1500);
  }

  const unlockedTotal = unlockedModels.length;
  const remainingModels = Math.max(0, totalCatalogModels - unlockedTotal);

  return (
    <section
      ref={panelRef}
      id="unlocked-models-inspector"
      aria-label={formatMessage(ui.unlockedReadyTitle, {
        count: unlockedTotal,
        total: totalCatalogModels,
      })}
      className="scroll-mt-6"
    >
      {!hasLoaded ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-5 py-4 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>{ui.unlockedLoadingLabel}</span>
        </div>
      ) : unlockedTotal === 0 ? (
        <div className="space-y-4 rounded-xl border border-degraded-border/80 bg-surface px-5 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-degraded-border bg-degraded-bg text-degraded">
                <Lock className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {ui.unlockedCardEyebrowPrefix}{' '}
                  <code dir="ltr" className="font-mono text-foreground">
                    wsl_live_
                  </code>
                  {ui.unlockedCardEyebrowSuffix ? ` ${ui.unlockedCardEyebrowSuffix}` : ''}
                </p>
                <h2 className="text-sm font-semibold tracking-[-0.015em] text-foreground">
                  {formatMessage(ui.unlockedEmptyTitle, { total: totalCatalogModels })}
                </h2>
                <p className="text-xs text-secondary-foreground">{ui.unlockedEmptyBody}</p>
              </div>
            </div>

            <span
              dir="ltr"
              className="inline-flex shrink-0 items-center rounded-full border border-degraded-border bg-degraded-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-degraded tabular-nums"
            >
              0 / {totalCatalogModels}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={onConnectOAuth}
              className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <Zap className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{ui.unlockedConnectOAuthBtn}</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
            <Link
              href="/models"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
            >
              <span>{ui.unlockedBrowseCatalogBtn}</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4 rounded-xl border border-border bg-surface px-5 py-5">
          {/* Header Row */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                {ui.unlockedCardEyebrowPrefix}{' '}
                <code dir="ltr" className="font-mono text-foreground">
                  wsl_live_
                </code>
                {ui.unlockedCardEyebrowSuffix ? ` ${ui.unlockedCardEyebrowSuffix}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold tracking-[-0.015em] text-foreground">
                  {formatMessage(ui.unlockedReadyTitle, {
                    count: unlockedTotal,
                    total: totalCatalogModels,
                  })}
                </h2>
                <span
                  dir="ltr"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10.5px] font-semibold text-verified tabular-nums"
                >
                  <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                  <span>
                    {unlockedTotal}/{totalCatalogModels}
                  </span>
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {formatMessage(ui.unlockedBreakdown, {
                  llms: unlockedLlmCount,
                  media: unlockedMediaCount,
                })}
              </p>
            </div>

            <Link
              href="/models?tab=my-access"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-verified hover:underline underline-offset-4 instrument-press"
            >
              <span>{ui.unlockedOpenCatalogLink}</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </div>

          {/* Per-Connected-Source Filter Chips */}
          {connectedSourceSummaries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group">
              {connectedSourceSummaries.length > 1 && (
                <button
                  type="button"
                  aria-pressed={effectiveSource === null}
                  onClick={() => setSelectedSource(null)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                    effectiveSource === null
                      ? 'border-verified-border bg-verified-bg text-verified'
                      : 'border-border bg-background/40 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  <span>{ui.unlockedAllSourcesChip}</span>
                  <span dir="ltr" className="font-mono text-[10.5px] tabular-nums opacity-85">
                    {unlockedTotal}
                  </span>
                </button>
              )}

              {connectedSourceSummaries.map((source) => {
                const active = effectiveSource === source.providerId;
                return (
                  <button
                    key={source.providerId}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedSource((prev) =>
                        prev === source.providerId ? null : source.providerId,
                      )
                    }
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                      active
                        ? 'border-verified-border bg-verified-bg text-verified'
                        : 'border-border bg-background/40 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    <ProviderMark providerId={source.providerId} size={12} />
                    <span dir="ltr">{source.shortName}</span>
                    <span aria-hidden="true" className="opacity-45">
                      ·
                    </span>
                    <span dir="ltr" className="font-mono text-[10.5px] tabular-nums">
                      {source.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Top Unlocked Flagship Copy-on-Click Chips */}
          {previewFlagshipModels.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-medium">{ui.unlockedFlagshipLabel}</span>
                <span>{ui.unlockedTapToCopyHint}</span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {previewFlagshipModels.map((model) => {
                  const isCopied = copiedModelId === model.id;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => void handleCopyModelSlug(model.id)}
                      title={model.id}
                      className={cn(
                        'group flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-start transition-colors instrument-press',
                        isCopied
                          ? 'border-verified-border bg-verified-bg/60'
                          : 'border-border bg-background/45 hover:border-border-strong hover:bg-surface-hover',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <BrandIcon
                          brandKey={getModelBrandKey(model.id)}
                          size={14}
                          className="shrink-0 text-foreground"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-foreground">
                              {model.name}
                            </span>
                            {model.kind === 'media' && (
                              <span
                                dir="ltr"
                                className="shrink-0 rounded border border-border px-1 py-px font-mono text-[9.5px] text-muted-foreground"
                              >
                                {model.tagLabel}
                              </span>
                            )}
                          </div>
                          <code
                            dir="ltr"
                            className="block truncate font-mono text-[11px] text-muted-foreground group-hover:text-secondary-foreground"
                          >
                            {model.id}
                          </code>
                        </div>
                      </div>

                      <span className="shrink-0">
                        {isCopied ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-verified">
                            <Check className="size-3 shrink-0" aria-hidden="true" />
                            <span>{ui.unlockedCopiedToast}</span>
                          </span>
                        ) : (
                          <Copy
                            className="size-3.5 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Expandable Full Unlocked Model Drawer + Instant Search Filter */}
          <div className="space-y-3 border-t border-border/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-foreground transition-colors hover:text-verified instrument-press"
              >
                <span>
                  {drawerOpen
                    ? ui.unlockedHideAllBtn
                    : formatMessage(ui.unlockedShowAllBtn, { count: filteredBySource.length })}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground motion-reduce:transition-none',
                    !reduceMotion && 'transition-transform duration-200',
                  )}
                  style={{ transform: drawerOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                />
              </button>

              {effectiveSource && filteredBySource.length < unlockedTotal && (
                <button
                  type="button"
                  onClick={() => setSelectedSource(null)}
                  className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                >
                  {ui.unlockedAllSourcesChip} ({unlockedTotal})
                </button>
              )}
            </div>

            <AnimatePresence initial={false}>
              {drawerOpen && (
                <motion.div
                  key="unlocked-models-drawer"
                  initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  animate={
                    reduceMotion
                      ? { opacity: 1, transition: { duration: 0.01 } }
                      : {
                          height: 'auto',
                          opacity: 1,
                          transition: { duration: 0.22, ease: EASE_DRAWER },
                        }
                  }
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.01 } }
                      : {
                          height: 0,
                          opacity: 0,
                          transition: { duration: 0.16, ease: EASE_OUT },
                        }
                  }
                  className="overflow-hidden"
                >
                  <div className="space-y-3 pt-1">
                    {/* Instant Search + Optional LLM / Media Type Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="relative min-w-0 flex-1 sm:max-w-sm">
                        <Search
                          className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          aria-label={ui.unlockedSearchAria}
                          placeholder={ui.unlockedSearchPlaceholder}
                          className="h-8 w-full rounded-lg border border-border bg-background/60 pe-7 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label={ui.unlockedClearFilter}
                            className="absolute end-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {hasBothKindsInScope && (
                        <div className="inline-flex items-center rounded-full border border-border bg-background/50 p-0.5 text-[11px]">
                          {(
                            [
                              { id: 'all' as const, label: ui.unlockedTypeAll },
                              { id: 'llm' as const, label: ui.unlockedTypeLlm },
                              { id: 'media' as const, label: ui.unlockedTypeMedia },
                            ]
                          ).map((tab) => {
                            const active = effectiveKindFilter === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setKindFilter(tab.id)}
                                className={cn(
                                  'cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition-colors',
                                  active
                                    ? 'bg-primary text-primary-foreground'
                                    : 'text-muted-foreground hover:text-foreground',
                                )}
                              >
                                {tab.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Full Searchable Unlocked Model Ledger */}
                    {drawerModels.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border/80 bg-background/35 py-7 text-center text-xs text-muted-foreground">
                        <span>{ui.unlockedNoSearchMatch}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setKindFilter('all');
                          }}
                          className="cursor-pointer font-medium text-foreground underline underline-offset-4"
                        >
                          {ui.unlockedClearFilter}
                        </button>
                      </div>
                    ) : (
                      <div className="max-h-[340px] divide-y divide-border/70 overflow-y-auto rounded-lg border border-border/80 bg-background/35">
                        {drawerModels.map((model) => {
                          const isCopied = copiedModelId === model.id;
                          const primaryProvider =
                            effectiveSource && model.matchedProviders.includes(effectiveSource)
                              ? effectiveSource
                              : model.matchedProviders[0];
                          const primaryProviderName = primaryProvider
                            ? PROVIDER_METADATA[primaryProvider].shortName
                            : '';
                          const extraProviderCount = Math.max(0, model.matchedProviders.length - 1);

                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() => void handleCopyModelSlug(model.id)}
                              className={cn(
                                'group flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-start transition-colors',
                                isCopied ? 'bg-verified-bg/45' : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <BrandIcon
                                  brandKey={getModelBrandKey(model.id)}
                                  size={14}
                                  className="shrink-0 text-foreground"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-medium text-foreground">
                                      {model.name}
                                    </span>
                                    <span
                                      dir="ltr"
                                      className="shrink-0 rounded border border-border px-1.5 py-px font-mono text-[9.5px] text-muted-foreground"
                                    >
                                      {model.tagLabel}
                                    </span>
                                  </div>
                                  <code
                                    dir="ltr"
                                    className="block truncate font-mono text-[11px] text-muted-foreground group-hover:text-secondary-foreground"
                                  >
                                    {model.id}
                                  </code>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  dir="ltr"
                                  className="hidden rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-secondary-foreground sm:inline-flex"
                                >
                                  {primaryProviderName}
                                  {extraProviderCount > 0 ? ` +${extraProviderCount}` : ''}
                                </span>

                                {isCopied ? (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-verified">
                                    <Check className="size-3 shrink-0" aria-hidden="true" />
                                    <span>{ui.unlockedCopiedToast}</span>
                                  </span>
                                ) : (
                                  <Copy
                                    className="size-3.5 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Subtle Footnote */}
          <div className="border-t border-border/70 pt-3 text-[11.5px] text-muted-foreground">
            {remainingModels > 0 ? (
              <p className="leading-relaxed">
                {ui.unlockedFootnoteRemainingPrefix}{' '}
                <button
                  type="button"
                  onClick={onOpenSources}
                  className="cursor-pointer font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:text-verified hover:decoration-verified"
                >
                  {ui.unlockedFootnoteSourcesLink}
                </button>{' '}
                {formatMessage(ui.unlockedFootnoteRemainingSuffix, {
                  remaining: remainingModels,
                })}
              </p>
            ) : (
              <p className="leading-relaxed text-verified">
                {formatMessage(ui.unlockedFootnoteComplete, {
                  total: totalCatalogModels,
                })}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

interface ProviderLedgerRowProps {
  readonly providerMeta: ProviderMetadata;
  readonly displayName: string;
  readonly shortLimit: string;
  readonly modelCount: number;
  readonly storedList: readonly StoredCredentialItem[];
  readonly isOpen: boolean;
  readonly highlighted: boolean;
  readonly inputValue: string;
  readonly keyLabelValue: string;
  readonly suggestedLabel: string;
  readonly attested: boolean;
  readonly saving: boolean;
  readonly feedback: ProviderTestFeedback | undefined;
  readonly compliance: ComplianceItem | undefined;
  readonly ui: KeysUiStrings;
  readonly removeLabel: string;
  readonly reduceMotion: boolean | null;
  readonly inlineOAuthHref?: string;
  readonly onToggle: () => void;
  readonly onInputChange: (val: string) => void;
  readonly onKeyLabelChange: (val: string) => void;
  readonly onAttestChange: (checked: boolean) => void;
  readonly onTest: () => void;
  readonly onSave: () => void;
  readonly onRemove: (keyLabel: string) => void;
}

function ProviderLedgerRow({
  providerMeta,
  displayName,
  shortLimit,
  modelCount,
  storedList,
  isOpen,
  highlighted,
  inputValue,
  keyLabelValue,
  suggestedLabel,
  attested,
  saving,
  feedback,
  compliance,
  ui,
  removeLabel,
  reduceMotion,
  inlineOAuthHref,
  onToggle,
  onInputChange,
  onKeyLabelChange,
  onAttestChange,
  onTest,
  onSave,
  onRemove,
}: ProviderLedgerRowProps) {
  const needsCompliance = Boolean(compliance);
  const testing = feedback?.status === 'testing';
  const hasInput = inputValue.trim().length > 0;
  const isConnected = storedList.length > 0;
  const highlightBadge = ROW_HIGHLIGHT_BADGES[providerMeta.id];
  const compliancePill = formatCompliancePill(providerMeta.complianceGate);

  return (
    <div
      role="listitem"
      data-provider-row={providerMeta.id}
      data-open={isOpen ? 'true' : 'false'}
      className={cn(
        'precision-row border-b transition-colors duration-150 last:border-b-0',
        isOpen || highlighted ? 'border-border-strong' : 'border-border/80',
      )}
    >
      {/* Collapsed 52px Precision Row Header */}
      <div
        onPointerMove={(e) => {
          if (reduceMotion) return;
          const rect = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
          e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
        }}
        className={cn(
          'precision-row-header transition-colors duration-150',
          isOpen ? 'bg-surface' : 'hover:bg-surface-hover',
        )}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={onToggle}
          className="group flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 px-3 py-3 text-start sm:gap-4 sm:px-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                isConnected ? 'bg-verified' : 'bg-border-strong',
              )}
              aria-hidden="true"
            />
            <ProviderMark
              providerId={providerMeta.id}
              size={15}
              className={cn(
                'transition-colors',
                isOpen || isConnected ? 'text-foreground' : 'text-secondary-foreground',
              )}
            />
            <div className="flex min-w-0 flex-1 items-baseline gap-2.5 sm:gap-3">
              <span
                dir="ltr"
                className={cn(
                  'shrink-0 text-[13.5px] tracking-[-0.01em] text-foreground',
                  isOpen ? 'font-semibold' : 'font-medium',
                )}
              >
                {displayName}
              </span>
              {highlightBadge && (
                <span
                  dir="ltr"
                  className={cn(
                    'hidden shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold sm:inline-flex',
                    highlightBadge.accent === 'emerald'
                      ? 'border-verified-border bg-verified-bg text-verified'
                      : highlightBadge.accent === 'amber'
                        ? 'border-degraded/45 bg-degraded/10 text-degraded'
                        : 'border-border bg-surface text-secondary-foreground',
                  )}
                >
                  {providerMeta.id === 'coarena' && (
                    <Sparkles className="size-2.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{highlightBadge.label}</span>
                </span>
              )}
              <span
                dir="ltr"
                className="hidden min-w-0 truncate text-xs text-muted-foreground xl:inline"
              >
                {shortLimit}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
            <span className="hidden items-baseline gap-1 text-[11px] text-muted-foreground md:inline-flex">
              <span dir="ltr" className="font-mono tabular-nums">
                {modelCount}
              </span>
              <span>{modelCount === 1 ? ui.modelSingular : ui.modelPlural}</span>
            </span>

            {!highlightBadge && compliancePill && (
              <span
                className={cn(
                  'hidden shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium lg:inline-flex',
                  compliancePill.highlight
                    ? 'border-degraded/45 bg-degraded/10 text-degraded'
                    : 'border-border text-muted-foreground',
                )}
              >
                {compliancePill.label}
              </span>
            )}

            <span className="hidden sm:inline-flex">
              <PrivacyPolicyPill policy={providerMeta.privacyPolicy} />
            </span>

            {isConnected ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 text-[11px] font-medium text-verified">
                <span dir="ltr" className="font-mono tabular-nums">
                  {storedList.length}
                </span>
                <span>{storedList.length === 1 ? ui.keySingular : ui.keyPlural}</span>
              </span>
            ) : (
              <span className="text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                {ui.addKeyInline}
              </span>
            )}

            <ChevronDown
              aria-hidden="true"
              className={cn(
                'size-3.5 shrink-0 motion-reduce:transition-none',
                !reduceMotion && 'transition-transform duration-200',
                isOpen ? 'text-verified' : 'text-muted-foreground',
              )}
              style={{
                transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
              }}
            />
          </div>
        </button>
      </div>

      {/* Expanded 3C · Inline Drawer */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key={`${providerMeta.id}-drawer`}
            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={
              reduceMotion
                ? { opacity: 1, transition: { duration: 0.01 } }
                : {
                    height: 'auto',
                    opacity: 1,
                    transition: {
                      duration: 0.22,
                      ease: EASE_DRAWER,
                    },
                  }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : {
                    height: 0,
                    opacity: 0,
                    transition: { duration: 0.16, ease: EASE_OUT },
                  }
            }
            className="overflow-hidden"
          >
            <div className="space-y-4 border-t border-dashed border-border px-4 pb-5 pt-4">
              {/* Full Provider Limits & Get Free Key Link */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p dir="ltr" className="text-muted-foreground">
                  {providerMeta.freeLimits}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {inlineOAuthHref && (
                    <a
                      href={inlineOAuthHref}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                    >
                      <Zap className="size-3" aria-hidden="true" />
                      <span>1-Click OAuth</span>
                    </a>
                  )}
                  <a
                    href={providerMeta.signupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline underline-offset-4 instrument-press"
                  >
                    <span>{ui.getFreeKey}</span>
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                </div>
              </div>

              {/* Special 1-Click Cloudflare API Token Template Helper */}
              {providerMeta.id === 'cloudflare-workers-ai' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-verified-border/60 bg-verified-bg/30 px-3.5 py-2.5 text-xs">
                  <span className="text-secondary-foreground">{ui.cfAutoDiscoverHint}</span>
                  <a
                    href={CLOUDFLARE_TOKEN_TEMPLATE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-verified hover:underline underline-offset-4 instrument-press"
                  >
                    <Zap className="size-3 shrink-0" aria-hidden="true" />
                    <span>{ui.cfTokenTemplateLink}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                </div>
              )}

              {/* Saved Credential Slots */}
              {storedList.length > 0 && (
                <div className="divide-y divide-border/60 border-y border-border/60">
                  <AnimatePresence initial={false}>
                    {storedList.map((stored) => (
                      <motion.div
                        key={stored.id}
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={
                          reduceMotion
                            ? { opacity: 1, transition: { duration: 0.01 } }
                            : {
                                height: 'auto',
                                opacity: 1,
                                transition: { duration: 0.18, ease: EASE_OUT },
                              }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.01 } }
                            : {
                                height: 0,
                                opacity: 0,
                                transition: { duration: 0.13, ease: EASE_OUT },
                              }
                        }
                        className="overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-3 py-2 text-xs">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] font-medium text-verified"
                            >
                              {stored.keyLabel}
                            </span>
                            <code dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                              {stored.keyHint}
                            </code>
                          </div>
                          <button
                            type="button"
                            onClick={() => onRemove(stored.keyLabel)}
                            className="shrink-0 cursor-pointer text-[11px] text-muted-foreground transition-colors hover:text-failed"
                          >
                            {removeLabel}
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}

              {/* Add / Rotate Key Slot Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (hasInput && !saving && !testing && (!needsCompliance || attested)) {
                    onSave();
                  }
                }}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    dir="ltr"
                    value={keyLabelValue}
                    onChange={(e) => onKeyLabelChange(e.target.value)}
                    placeholder={suggestedLabel}
                    aria-label={`${providerMeta.name} key slot label`}
                    className="h-8 w-24 shrink-0 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                  />
                  <input
                    type="password"
                    dir="ltr"
                    value={inputValue}
                    onChange={(e) => onInputChange(e.target.value)}
                    placeholder={
                      providerMeta.id === 'cloudflare-workers-ai'
                        ? 'Cloudflare API Token (or accountId:apiToken)'
                        : storedList.length > 0
                          ? formatMessage(ui.addSlotPlaceholder, {
                              label: suggestedLabel,
                              hint: providerMeta.keyPrefixHint,
                            })
                          : providerMeta.keyPrefixHint
                    }
                    aria-label={`${providerMeta.name} API key`}
                    className="h-8 min-w-44 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                  />

                  <div className="flex shrink-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={onTest}
                      disabled={!hasInput || testing || saving}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
                    >
                      {testing ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <FlaskConical className="size-3" />
                      )}
                      <span>{testing ? ui.testingBtn : ui.testBtn}</span>
                    </button>
                    <button
                      type="submit"
                      disabled={!hasInput || saving || testing || (needsCompliance && !attested)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 instrument-press"
                    >
                      {saving ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Lock className="size-3" />
                      )}
                      <span>{saving ? ui.savingBtn : ui.saveBtn}</span>
                    </button>
                  </div>
                </div>

                {/* Mandatory Compliance Attestation (Only visible when this row is expanded!) */}
                {compliance && (
                  <div className="space-y-1.5 border-s-2 border-degraded ps-3 text-[11px] text-degraded">
                    <div className="leading-snug">
                      <strong>{compliance.title}:</strong> {compliance.body}
                    </div>
                    <label className="flex cursor-pointer items-start gap-2 text-foreground">
                      <input
                        type="checkbox"
                        checked={attested}
                        onChange={(e) => onAttestChange(e.target.checked)}
                        className="mt-0.5 size-3.5 shrink-0 accent-current"
                      />
                      <span className="leading-snug">{compliance.checkbox}</span>
                    </label>
                  </div>
                )}

                {/* Live Validation / Save Feedback */}
                <AnimatePresence initial={false}>
                  {feedback && (
                    <motion.div
                      key={`${providerMeta.id}-${feedback.status}-${feedback.message}`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.1 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.2, ease: EASE_OUT },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.15, ease: EASE_OUT },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <div
                        className={cn(
                          'border-s-2 ps-2.5 text-[11px]',
                          feedback.status === 'valid'
                            ? 'border-verified text-verified'
                            : feedback.status === 'warning'
                              ? 'border-degraded text-degraded'
                              : feedback.status === 'error'
                                ? 'border-failed text-failed'
                                : 'border-border text-muted-foreground',
                        )}
                      >
                        {feedback.message}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
