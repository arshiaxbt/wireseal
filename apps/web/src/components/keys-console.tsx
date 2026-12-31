'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { Accordion } from './animated-panels';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import type { MaskedApiKeyRecord } from '@/lib/credentials-store';
import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  ExternalLink,
  FileUp,
  FlaskConical,
  Github,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ALL_MODELS,
  detectProviderFromKeyPrefix,
  MAX_CREDENTIALS_PER_USER,
  MEDIA_ONLY_PROVIDER_IDS,
  parseDisabledZeroSignupPools,
  parseModelSlugModifiers,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  SEARCH_TOOL_PROVIDER_IDS,
  UPSTREAM_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ProviderMetadata,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { MEDIA_MODELS, type MediaModality } from '@wireseal/shared/media-models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import { trackFunnelEvent } from '@/lib/analytics';
import { localizePath } from '@/lib/i18n/routing';
import { WIRESEAL_GITHUB_URL } from '@/lib/social-links';
import { createSpotlightHandlers } from '@/lib/pointer-spotlight';
import {
  canonicalSlotLabel, removeVaultCredential, saveVaultCredential, testVaultCredential,
  updatePoolPreferences,
} from './keys-console/vault-client';
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { readAccountJson } from '@/lib/account-json';
import { clearChatTabSessionKey, readChatTabSessionKey, readRoutingPrefs } from '@/lib/routing-prefs';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import { BALANCE_PROVIDERS, currentDailyCounter } from '@/lib/credential-balances';
import { useWireseal } from './app-providers';
import { BrandIcon, getModelBrandKey } from './brand-icon';
import { CopyButton } from './copy-button';
import { WorkspaceHeaderStrip, ConsoleSkeleton, StripActionLabel } from './workspace-header-strip';
import { workspaceLayout, workspaceAction } from '@/lib/page-layout';
import { PoolResetHud } from './pool-reset-hud';
import { GoogleAuthIcon, XAuthIcon } from './social-auth-icons';
import {
  invalidateAccountQuotas,
  resetAccountQuotas,
  syncAccountQuotaSessionUser,
  useAccountBalances,
} from '@/hooks/use-account-quotas';
const ObservabilityPanel = dynamic(
  () => import('./keys-console/observability-panel').then((m) => m.ObservabilityPanel),
  { ssr: false },
);
import {
  CoArenaDataLicensingNotice,
  PrivacyPolicyPill,
  ProviderMark,
} from './keys-console/provider-badges';

const EnvImportModal = dynamic(
  () => import('./keys-console/env-import-modal').then((m) => m.EnvImportModal),
  { ssr: false },
);

const KeyEditModal = dynamic(
  () => import('./keys-console/key-edit-modal').then((m) => m.KeyEditModal),
  { ssr: false },
);

const ComboBuilder = dynamic(
  () => import('./combo-builder').then((m) => ({ default: m.ComboBuilder })),
  { ssr: false },
);

const UsageDashboard = dynamic(
  () => import('./usage-dashboard').then((m) => ({ default: m.UsageDashboard })),
  { ssr: false },
);

const TurnstileWidget = dynamic(
  () => import('./turnstile-widget').then((m) => ({ default: m.TurnstileWidget })),
  { ssr: false },
);
import type { ComplianceItem, KeysUiStrings } from './keys-console-locales/types';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL, accordionMotion, fadeMotion } from '@/lib/motion';
import { formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatRelativeTime, isRetiredCredential } from '@/lib/utils';
import { formatProviderName, formatProviderShort } from '@/lib/catalog-utils';
import { computeSmartPoolAdvice, type SmartPoolAdvice } from '@/lib/smart-pool-advisor';
import { isKeyCreationReply, matchesMintedRow } from '@/lib/key-mint-reply';

type KeyScopePreset = 'all' | 'zdr' | 'fast' | 'flagship' | 'custom';
type KeyExpiryDays = 1 | 7 | 30 | 90 | null;
type KeyRateLimitRpm = 10 | 30 | 60 | 120;

function snapshotKey(key: ApiKeyItem): MaskedApiKeyRecord {
  return {
    ...key,
    enabled: key.enabled ?? true,
    expiresAt: key.expiresAt ?? null,
    rateLimitMax: key.rateLimitMax ?? 120,
    scopePreset: key.scopePreset ?? 'all',
    allowedModels: [...(key.allowedModels ?? [])],
    redactSecrets: Boolean(key.redactSecrets),
    compactContext: Boolean(key.compactContext),
    cacheEnabled: Boolean(key.cacheEnabled),
  };
}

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
  readonly rateLimitRpd?: number | null;
  readonly rateLimitTpd?: number | null;
  readonly zdrOnly: boolean;
  readonly scopePreset?: KeyScopePreset | null;
  readonly allowedModels?: readonly string[] | null;
  readonly redactSecrets?: boolean;
  readonly compactContext?: boolean;
  readonly cacheEnabled?: boolean;
}

function isKeyList(rows: ApiKeyItem[] | undefined): rows is ApiKeyItem[] {
  return Array.isArray(rows) && rows.every((row) =>
    row && typeof row.id === 'string' && row.id.trim() && typeof row.name === 'string' &&
    typeof row.start === 'string' && Number.isSafeInteger(row.requestCount) &&
    (row.enabled === undefined || typeof row.enabled === 'boolean') &&
    (row.zdrOnly === undefined || typeof row.zdrOnly === 'boolean') &&
    (row.expiresAt == null || (typeof row.expiresAt === 'string' && Number.isFinite(Date.parse(row.expiresAt)))) &&
    (row.allowedModels == null || (Array.isArray(row.allowedModels) && row.allowedModels.every(id => typeof id === 'string'))));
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
  readonly googleLinked: boolean;
  readonly twitterLinked: boolean;
  readonly oauthProviders: readonly string[];
}

interface VaultAction {
  kind: 'test' | 'save' | 'remove' | 'pools' | 'revoke' | 'link' | 'sign-out';
  controller: AbortController;
  edited: boolean;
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
  readonly receipt?: WiresealReceipt;
  readonly receiptVerified?: boolean;
  readonly error?: string;
}

function formatPingLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export interface KeysConsoleProps {
  readonly ui: KeysUiStrings;
  readonly isDatabaseConfigured: boolean;
  readonly isGithubOAuthConfigured: boolean;
  readonly isGoogleOAuthConfigured?: boolean;
  readonly isTwitterOAuthConfigured?: boolean;
  readonly isMagicLinkEmailConfigured: boolean;
  readonly localDemoAllowed?: boolean;
  readonly initialDemoSignedIn?: boolean;
  readonly hasInitialSessionCookie?: boolean;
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
    subtitle: '$0 · Instant key',
    availabilityKey: 'openrouter',
  },
  {
    providerId: 'kilo-gateway',
    startPath: '/api/oauth/kilo/start',
    subtitle: 'Auto-refresh',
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
    subtitle: '50/day · 90d TTL',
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
  readonly providerId: (typeof ZERO_SIGNUP_CLOUD_PROVIDER_IDS)[number];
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
    subtitle: 'Remote volunteer GPUs · 90 RPM',
    specs: '90 RPM · Anonymous 0000000000',
    supportsPersonalKey: true,
    personalKeyPlaceholder: 'Optional personal AI Horde API key',
  },
  {
    providerId: 'blockrun',
    defaultSecret: 'keyless',
    defaultLabel: 'HF0/NVIDIA Remote Pool · keyless',
    subtitle: 'HF0/NVIDIA keyless pool · 10 RPM',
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
  'inpherio',
  'llm-kiwi',
];

const OPTIN_REGIONAL_BYOK_IDS: readonly UpstreamProviderId[] = [
  'amd-token-factory',
  'modelscope',
  'siliconflow',
  'z-ai',
];

const CORE_CLOUD_BYOK_PROVIDERS: readonly ProviderMetadata[] = CORE_CLOUD_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
).filter((p) => !p.suspendedReason);
const NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS: readonly ProviderMetadata[] =
  NON_ZDR_HIGH_QUOTA_BYOK_IDS.map((id) => PROVIDER_METADATA[id]).filter((p) => !p.suspendedReason);
const OPTIN_REGIONAL_BYOK_PROVIDERS: readonly ProviderMetadata[] = OPTIN_REGIONAL_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
).filter((p) => !p.suspendedReason);
const MEDIA_BYOK_PROVIDERS: readonly ProviderMetadata[] = [
  ...MEDIA_ONLY_PROVIDER_IDS,
  ...SEARCH_TOOL_PROVIDER_IDS,
]
  .map((id) => PROVIDER_METADATA[id])
  .filter((p) => !p.suspendedReason);

const ALL_BYOK_PROVIDERS: readonly ProviderMetadata[] = [
  ...CORE_CLOUD_BYOK_PROVIDERS,
  ...NON_ZDR_HIGH_QUOTA_BYOK_PROVIDERS,
  ...OPTIN_REGIONAL_BYOK_PROVIDERS,
  ...MEDIA_BYOK_PROVIDERS,
];

const ALL_BYOK_ID_SET: ReadonlySet<string> = new Set(ALL_BYOK_PROVIDERS.map((p) => p.id));

const SHORT_FREE_LIMITS: Readonly<Record<UpstreamProviderId, string>> = {
  openrouter: PROVIDER_METADATA.openrouter.freeLimits,
  'google-ai-studio': '~250–1,500 RPD + 10K Decisions · Midnight PT',
  groq: '100 RPD/model · 8K TPM (Qwen 3.8, GPT-OSS) + 2h/d Whisper & Orpheus',
  'cloudflare-workers-ai': '10,000 Neurons/day ZDR · Free account only · 00:00 UTC',
  requesty: '200 RPD · 20 RPM · 00:00 UTC',
  'nvidia-nim': '~40 RPM shared eval pool · SMS verify',
  'kilo-gateway': 'OAuth 2.1 CIMD · Auto-refresh · Rolling 24h',
  cohere: '1,000 req/mo + north-mini-code $0 · Monthly',
  vaaya: '30 RPM · 200K TPD chat + 1M embed + Kokoro TTS · 18:30 UTC',
  clod: '50 RPD · 200K TPD + 5 img & 3 vid/day · 00:00 UTC',
  freeinference: 'Harvard SEAS 1M-ctx daily flagship · 00:00 UTC',
  orcarouter: 'PKCE OAuth (90d) · 10 RPM · 50 RPD · 00:00 UTC',
  bazaarlink: 'PKCE OAuth · 10 RPM · 60 weighted units/day · 00:00 UTC',
  'nous-portal': '~50 RPM · 500K TPM :free (Non-ZDR) · Rolling 24h',
  'amd-token-factory': 'AMD ROCm daily points · 20–30 RPM · 2d retention, non-ZDR · 00:00 CST',
  modelscope: '2,000 req/day · 500/model · CN KYC',
  coarena: 'Suspended — requires written approval for non-personal API use',
  kado: '60 RPM · 1,000 RPD / 2M TPD · Ad-Funded $0 · 00:00 UTC',
  aihorde: '90 RPM · Remote volunteer GPUs · Anonymous 0000000000',
  blockrun: '10 RPM · 100 RPH · HF0/NVIDIA keyless',
  munito: 'Paris EU ZDR · 1M TPD DeepSeek V4.1 & 400 RPM Decisions · 00:00 UTC',
  tokenrouter: 'PaleBlueDot GPU Cloud · $0/$0 routes (Logs · No Train) · 00:00 UTC',
  'dl-new': '10M tok/week DeepSeek V4.1 (1M ctx) · Mon 00:00 UTC',
  kitani: 'Bittensor SN132 · 20 RPM · 200 RPD · 00:00 UTC',
  tokenharbor: '60 RPM · 1,800 RPH · Rolling 7d :free pool',
  zro: 'MoonMath bare-metal · 256K ctx daily · 00:00 UTC',
  waterfall: 'Community daily limits · 00:00 UTC',
  llmtr: 'Daily per-model limits · 00:00 UTC',
  gonka: '1M–1.2M chat tok/mo · Monthly reset',
  runcrate: 'Suspended — live catalog lists paid pricing',
  routeway: 'Suspended — upstream alias mismatch',
  merkium: 'EU Lab · 30 RPM · Charon 1.2 (1M) & Neptune 1.1',
  opentyphoon: 'SCB 10X Lab · 200 RPM · Typhoon v2.5 & OCR v1.5',
  plugsky: 'Suspended — opaque branded aliases & training terms',
  malibu: 'Community Apple Silicon · 1M TPD · 00:00 UTC',
  synap402: 'Suspended — upstream model-identity mismatch',
  moondream: 'Vision/OCR ZDR · $5/mo recurring credits (Never trains)',
  elevenlabs: '10,000 credits/mo (~10m TTS / 4.5h STT)',
  cartesia: '20,000 credits/mo Sonic 3.6 & Ink-2',
  inworld: '70 min/mo TTS + 400 min/mo STT · Monthly',
  'fish-audio': PROVIDER_METADATA['fish-audio'].badgeLabel,
  'ocr-space': '25,000 req/mo · 500/day/IP · Engines 1/2 plain OCR (1 MB max)',
  openalex: '$1/day (~1,000 scholarly searches/day) · :online + MCP (non-ZDR)',
  tavily: '1,000 Researcher credits/mo (basic search, PAYG off) · :online + MCP (non-ZDR)',
  inpherio: '25 RPD · 20K TPD Free* open grid · Email + 2FA · 00:00 UTC',
  'llm-kiwi': 'Recurring free access · Fair-use throttling',
  'z-ai': 'Permanent $0 input and output · Regional opt-in',
  siliconflow: 'Permanent ¥0 / $0.00 free open-weight & VLM pool · CN KYC',
};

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

const KEY_EXPIRY_OPTIONS: readonly {
  readonly value: KeyExpiryDays;
  readonly uiKey:
    | 'ruleExpiryNever'
    | 'ruleExpiry24h'
    | 'ruleExpiry7d'
    | 'ruleExpiry30d'
    | 'ruleExpiry90d';
}[] = [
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
  if (
    (MEDIA_ONLY_PROVIDER_IDS as readonly string[]).includes(providerId) ||
    (SEARCH_TOOL_PROVIDER_IDS as readonly string[]).includes(providerId)
  ) {
    return 'media';
  }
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

function setupQuery(model: string | null, zdrOnly: boolean): string {
  const params = new URLSearchParams();
  if (model && /^[a-zA-Z0-9._:/,-]{1,512}$/.test(model)) params.set('model', model);
  if (zdrOnly) params.set('zdr', '1');
  return params.size ? `?${params}` : '';
}

const subscribeToHydration = () => () => {};

export function KeysConsole({
  ui,
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isGoogleOAuthConfigured = false,
  isTwitterOAuthConfigured = false,
  isMagicLinkEmailConfigured,
  localDemoAllowed = false,
  initialDemoSignedIn = false,
  hasInitialSessionCookie = false,
}: KeysConsoleProps) {
  const searchParams = useSearchParams();
  const { directory, apiBaseUrl, openProofForModel, lastMintedKey, setLastMintedKey, zdrOnly, turnstileSiteKey } =
    useWireseal();
  const { t, locale, isRtl } = useI18n();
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
  const zdrParamRaw = searchParams.get('zdr')?.trim().toLowerCase() ?? null;
  const modelParam = searchParams.get('model')?.trim() ?? null;
  const localZdr = React.useSyncExternalStore(subscribeToHydration, () => zdrOnly, () => false);
  const requestedZdrOnly = Boolean(
    localZdr || zdrParamRaw === '1' || zdrParamRaw === 'true' ||
    modelParam?.split(',').some((id) => parseModelSlugModifiers(id).modifiers.zdr),
  );
  const modelQuerySuffix = setupQuery(modelParam, requestedZdrOnly);
  const authCallbackUrl = localizePath(`/keys${modelQuerySuffix}`, locale);
  const [noticeDismissed, setNoticeDismissed] = React.useState(false);
  const [linkBannerDismissed, setLinkBannerDismissed] = React.useState(false);
  const [focusedProviderDismissed, setFocusedProviderDismissed] = React.useState(false);

  const linkBannerKey = `${linkedParam ?? ''}|${linkErrorParam ?? ''}`;
  const [prevLinkBannerKey, setPrevLinkBannerKey] = React.useState(linkBannerKey);
  if (prevLinkBannerKey !== linkBannerKey) {
    setPrevLinkBannerKey(linkBannerKey);
    setLinkBannerDismissed(false);
  }

  const [prevFocusedProviderParam, setPrevFocusedProviderParam] = React.useState(focusedProviderParam);
  if (prevFocusedProviderParam !== focusedProviderParam) {
    setPrevFocusedProviderParam(focusedProviderParam);
    setFocusedProviderDismissed(false);
  }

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
  const [authBusyProvider, setAuthBusyProvider] = React.useState<
    'github' | 'google' | 'twitter' | null
  >(null);
  const [magicTurnstileToken, setMagicTurnstileToken] = React.useState('');
  const [magicTurnstileNonce, setMagicTurnstileNonce] = React.useState(0);
  const [mintTurnstileToken, setMintTurnstileToken] = React.useState('');
  const challengeRequired = Boolean(
    (turnstileSiteKey || process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim(),
  );
  const mintChallengePending = challengeRequired && !mintTurnstileToken;
  const emailChallengePending = challengeRequired && !magicTurnstileToken;
  const magicPending = React.useRef(false);
  const [mintTurnstileNonce, setMintTurnstileNonce] = React.useState(0);

  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [keyListStatus, setKeyListStatus] = React.useState<'loading' | 'ready' | 'failed'>('loading');
  const loadingKeys = keyListStatus === 'loading';
  const [createBarOpen, setCreateBarOpen] = React.useState(false);
  const [moreSignInOpen, setMoreSignInOpen] = React.useState(false);
  const [newKeyName, setNewKeyName] = React.useState('Default Key');
  const [keyRulesOpen, setKeyRulesOpen] = React.useState(false);
  const [newKeyExpiryDays, setNewKeyExpiryDays] = React.useState<KeyExpiryDays>(null);
  const [newKeyRateLimit, setNewKeyRateLimit] = React.useState<KeyRateLimitRpm>(120);
  const [scopeOverride, setScopeOverride] = React.useState<KeyScopePreset | null>(null);
  const newKeyScopePreset = requestedZdrOnly && (!scopeOverride || scopeOverride === 'all')
    ? 'zdr'
    : scopeOverride ?? 'all';
  const [newKeyAllowedModels, setNewKeyAllowedModels] = React.useState<string[]>([]);
  const [customModelSearch, setCustomModelSearch] = React.useState('');
  const [newKeyRedactSecrets, setNewKeyRedactSecrets] = React.useState(false);
  const [newKeyCompactContext, setNewKeyCompactContext] = React.useState(false);
  const [newKeyCacheEnabled, setNewKeyCacheEnabled] = React.useState(false);
  const [usageRefreshSignal, setUsageRefreshSignal] = React.useState(0);
  const [minting, setMinting] = React.useState(false);
  const pendingMint = React.useRef<symbol | null>(null);
  const [mintError, setMintError] = React.useState<string | null>(null);
  const [signOutState, setSignOutState] = React.useState<'idle' | 'pending' | 'failed'>('idle');
  const [revealedKey, setRevealedKey] = React.useState<string | null>(null);
  const [autoMintedBanner, setAutoMintedBanner] = React.useState(false);
  const [autoMintedModel, setAutoMintedModel] = React.useState<string | null>(null);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [revokeNotice, setRevokeNotice] = React.useState<'unconfirmed' | 'cache' | null>(null);
  const [editingKey, setEditingKey] = React.useState<MaskedApiKeyRecord | null>(null);
  const [envImportOpen, setEnvImportOpen] = React.useState(false);
  const revealRequestedRef = React.useRef(false);
  const autoMintAttemptedRef = React.useRef(false);
  const newKeyTrigger = React.useRef<HTMLButtonElement | null>(null);

  // Unified Free-Pool Telemetry HUD & Account Identities
  const [telemetry, setTelemetry] = React.useState<AccountTelemetryPayload | null>(null);
  const [identities, setIdentities] = React.useState<AccountIdentities | null>(null);
  const [linkSocialBusy, setLinkSocialBusy] = React.useState<
    'github' | 'google' | 'twitter' | null
  >(null);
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
  const [oauthAvailability, setOauthAvailability] = React.useState<OAuthAvailability>(
    DEFAULT_OAUTH_AVAILABILITY,
  );
  const [byokFilter, setByokFilter] = React.useState<ByokFilter>('all');
  const [openGroups, setOpenGroups] = React.useState<Record<ByokGroupKey, boolean>>(() => {
    const focusedGroup = isByokProviderId(focusedProviderParam)
      ? getGroupForByokProvider(focusedProviderParam)
      : null;
    return {
      core: true,
      nonzdr: focusedGroup === 'nonzdr',
      optin: focusedGroup === 'optin',
      media: focusedGroup === 'media',
    };
  });
  const [expandedProviderId, setExpandedProviderId] = React.useState<UpstreamProviderId | null>(
    () => (isByokProviderId(focusedProviderParam) ? focusedProviderParam : null),
  );
  const pendingConnectionRef = React.useRef<UpstreamProviderId | null>(null);
  const [oauthBackupOpen, setOauthBackupOpen] = React.useState<Record<string, boolean>>({});
  const [hordePersonalKeyOpen, setHordePersonalKeyOpen] = React.useState(false);
  const [credentials, setCredentials] = React.useState<StoredCredentialItem[]>([]);
  const [vaultReady, setVaultReady] = React.useState(false);
  const [poolStatus, setPoolStatus] = React.useState<'loading' | 'ready' | 'failed'>('loading');
  const poolReady = poolStatus === 'ready';
  const poolVersion = React.useRef(0);
  const [disabledZeroSignupPools, setDisabledZeroSignupPools] = React.useState<
    UpstreamProviderId[]
  >([]);
  const [poolPrefsSaving, setPoolPrefsSaving] = React.useState<UpstreamProviderId | null>(null);
  const poolActionsDisabled = !poolReady || poolPrefsSaving !== null;
  const [providerInputs, setProviderInputs] = React.useState<Record<string, string>>({});
  const [providerLabels, setProviderLabels] = React.useState<Record<string, string>>({});
  const [providerAttested, setProviderAttested] = React.useState<Record<string, boolean>>({});
  const [removals, setRemovals] = React.useState<Record<string, 'pending' | 'error'>>({});
  const [providerSaving, setProviderSaving] = React.useState<Record<string, boolean>>({});
  const [providerFeedback, setProviderFeedback] = React.useState<
    Record<string, ProviderTestFeedback>
  >({});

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
  const focusedProviderMeta: ProviderMetadata | null =
    focusedProviderParam &&
    !focusedProviderDismissed &&
    Object.prototype.hasOwnProperty.call(PROVIDER_METADATA, focusedProviderParam)
      ? PROVIDER_METADATA[focusedProviderParam as UpstreamProviderId]
      : null;
  const currentKey = revealedKey ?? lastMintedKey;
  const currentKeyPolicy = currentKey
    ? keys.find((key) => key.start && currentKey.startsWith(key.start))
    : keys.find((key) => key.enabled !== false && (!key.expiresAt || Date.parse(key.expiresAt) > nowMs));
  const strictTest = requestedZdrOnly || Boolean(currentKeyPolicy?.zdrOnly) || currentKeyPolicy?.scopePreset === 'zdr';
  const connectGuideHref = localizePath(`/connect${setupQuery(autoMintedModel || modelParam, strictTest)}`, locale);

  // Refresh clock once a minute for reset/expiry countdowns (authenticated console only)
  React.useEffect(() => {
    if (!isAuthenticated) return;
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [isAuthenticated]);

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
      if (isRetiredCredential(cred)) continue;
      const list = map.get(cred.provider) ?? [];
      list.push(cred);
      map.set(cred.provider, list);
    }
    return map;
  }, [credentials]);

  const disabledZeroSignupSet = React.useMemo(
    () => new Set<UpstreamProviderId>(disabledZeroSignupPools),
    [disabledZeroSignupPools],
  );

  const activeConnectedProviderIds = React.useMemo<readonly UpstreamProviderId[]>(() => {
    const out: UpstreamProviderId[] = [];
    for (const provider of PROVIDER_LIST) {
      const list = credsByProvider.get(provider.id) ?? [];
      const hasValid = list.some((c) => c.credentialType !== 'zero-signup-cloud' &&
        (!c.expiresAt || Date.parse(c.expiresAt) > nowMs));
      const isDefaultEnabledZeroSignup =
        poolReady && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider.id) && !disabledZeroSignupSet.has(provider.id);
      if (hasValid || isDefaultEnabledZeroSignup) out.push(provider.id);
    }
    return out;
  }, [credsByProvider, disabledZeroSignupSet, nowMs, poolReady]);

  const activeConnectedProviderCount = activeConnectedProviderIds.length;

  const oauthProviderIds = React.useMemo(
    () =>
      new Set(
        visibleOAuthCards
          .filter((card) => oauthAvailability[card.availabilityKey])
          .map((card) => card.providerId),
      ),
    [visibleOAuthCards, oauthAvailability],
  );

  const poolAdvice = React.useMemo(
    () =>
      poolReady && vaultReady
        ? computeSmartPoolAdvice(activeConnectedProviderIds, {
            models: directory.models,
            offlineProviders: directory.offlineProviders,
            oauthProviders: oauthProviderIds,
          })
        : null,
    [
      poolReady,
      vaultReady,
      activeConnectedProviderIds,
      directory.models,
      directory.offlineProviders,
      oauthProviderIds,
    ],
  );

  const connectedByokCount = React.useMemo(() => {
    let count = 0;
    for (const p of ALL_BYOK_PROVIDERS) {
      if ((credsByProvider.get(p.id)?.length ?? 0) > 0) count++;
    }
    return count;
  }, [credsByProvider]);

  const retiredCredentials = React.useMemo(
    () => credentials.filter(isRetiredCredential),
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

  const useDemoHeaders = demoSignedIn && !session?.user;
  const authHeaders = React.useCallback((): HeadersInit => {
    return useDemoHeaders ? { 'x-wireseal-demo-session': '1' } : {};
  }, [useDemoHeaders]);

  const effectiveQuotaUserId = session?.user?.id ?? (demoSignedIn ? '__wireseal_demo__' : null);
  React.useEffect(() => {
    syncAccountQuotaSessionUser(effectiveQuotaUserId, {
      isPending: sessionPending && !demoSignedIn,
      authHeaders: demoSignedIn && !session?.user ? { 'x-wireseal-demo-session': '1' } : undefined,
    });
  }, [demoSignedIn, effectiveQuotaUserId, session?.user, sessionPending]);

  const refreshRef = React.useRef<AbortController | null>(null);
  const keyRevision = React.useRef(0);
  const pingRef = React.useRef<AbortController | null>(null);
  const activeAccount = React.useRef<string | null>(null);
  const vaultActions = React.useRef(new Map<string, VaultAction>());
  const [viewOwner, setViewOwner] = React.useState(effectiveQuotaUserId);
  const resetPing = React.useCallback(() => {
    pingRef.current?.abort();
    pingRef.current = null;
    setPinging(false);
    setPingState({ connected: false });
  }, []);

  // A test only describes the credential and privacy policy that the user chose.
  const testPolicyId = currentKey ? undefined : currentKeyPolicy?.id;
  const pingContextKey = `${currentKey ?? ''}|${testPolicyId ?? ''}|${strictTest}`;
  const [prevPingContextKey, setPrevPingContextKey] = React.useState(pingContextKey);
  if (prevPingContextKey !== pingContextKey) {
    setPrevPingContextKey(pingContextKey);
    setPingState({ connected: false });
    setPinging(false);
  }
  React.useEffect(() => {
    pingRef.current?.abort();
    pingRef.current = null;
  }, [currentKey, testPolicyId, strictTest]);

  const resetKeyRules = React.useCallback(() => {
    setNewKeyExpiryDays(null);
    setNewKeyRateLimit(120);
    setScopeOverride(null);
    setNewKeyAllowedModels([]);
    setCustomModelSearch('');
    setNewKeyRedactSecrets(false);
    setNewKeyCompactContext(false);
    setNewKeyCacheEnabled(false);
    setMintError(null);
  }, []);

  const clearAccountViews = React.useCallback(() => {
    setSignOutState('idle');
    keyRevision.current++;
    pendingMint.current = null;
    setMinting(false);
    setKeys([]);
    setKeyListStatus('loading');
    setCredentials([]);
    setDisabledZeroSignupPools([]);
    setVaultReady(false);
    setPoolStatus('loading');
    poolVersion.current++;
    setTelemetry(null);
    setIdentities(null);
    setEditingKey(null);
    setEnvImportOpen(false);
    setCreateBarOpen(false);
    setKeyRulesOpen(false);
    resetKeyRules();
    setNewKeyName('Default Key');
    setMintTurnstileToken('');
    setMintTurnstileNonce((n) => n + 1);
    setRevokingId(null);
    setRevokeNotice(null);
    setLinkSocialBusy(null);
    setLinkEmailInput('');
    setLinkEmailBusy(false);
    setHordePersonalKeyOpen(false);
    setOauthBackupOpen({});
    setProviderInputs({});
    setProviderLabels({});
    setProviderAttested({});
    setProviderSaving({});
    setRemovals({});
    setProviderFeedback({});
    setPoolPrefsSaving(null);
    setQuickKey('');
    setQuickManualProvider('');
    setQuickAttested(false);
    setQuickFeedback(null);
    setQuickTesting(false);
    setQuickSaving(false);
    setLinkInlineFeedback(null);
    setRevealedKey(null);
    setLastMintedKey(null);
    clearChatTabSessionKey();
    setAutoMintedBanner(false);
    setAutoMintedModel(null);
    resetPing();
  }, [resetKeyRules, resetPing, setEditingKey, setEnvImportOpen, setLastMintedKey, setRevealedKey]);

  React.useLayoutEffect(() => {
    activeAccount.current = effectiveQuotaUserId;
    const actions = vaultActions.current;
    return () => {
      activeAccount.current = null;
      for (const { controller } of actions.values()) controller.abort();
      actions.clear();
      refreshRef.current?.abort();
      pingRef.current?.abort();
    };
  }, [effectiveQuotaUserId]);

  React.useLayoutEffect(() => {
    if (viewOwner === effectiveQuotaUserId) return;
    autoMintAttemptedRef.current = false;
    revealRequestedRef.current = false;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (viewOwner) clearAccountViews();
      setViewOwner(effectiveQuotaUserId);
    });
    return () => {
      cancelled = true;
    };
  }, [clearAccountViews, effectiveQuotaUserId, viewOwner]);

  const revealFirstKey = React.useCallback((key: string, model?: string | null) => {
    if (!effectiveQuotaUserId || activeAccount.current !== effectiveQuotaUserId) return;
    resetPing();
    setRevealedKey(key);
    setLastMintedKey(key, session?.user?.id ?? null);
    setAutoMintedBanner(true);
    setAutoMintedModel(model ?? null);
    setConsoleTab('keys');
  }, [effectiveQuotaUserId, resetPing, session?.user?.id, setLastMintedKey, setRevealedKey]);

  const loadPoolSettings = React.useCallback(async () => {
    const signal = refreshRef.current?.signal;
    if (!signal || signal.aborted || vaultActions.current.has('pools')) return;
    const version = ++poolVersion.current;
    setPoolStatus((state) => state === 'failed' ? 'loading' : state);
    const prefs = await readAccountJson<{ disabledZeroSignupPools?: unknown }>(
      '/api/account/pool-preferences', authHeaders(), signal,
    );
    if (signal.aborted || version !== poolVersion.current) return;
    const disabled = parseDisabledZeroSignupPools(prefs?.disabledZeroSignupPools);
    if (disabled) setDisabledZeroSignupPools(disabled);
    setPoolStatus(disabled ? 'ready' : 'failed');
  }, [authHeaders]);

  const loadConsoleData = React.useCallback(async () => {
    if (!effectiveQuotaUserId || activeAccount.current !== effectiveQuotaUserId) return;
    refreshRef.current?.abort();
    const controller = new AbortController();
    refreshRef.current = controller;
    const { signal } = controller;
    const revision = keyRevision.current;

    function read<T>(path: string) {
      return readAccountJson<T>(path, authHeaders(), signal);
    }

    // Only the key list gates first-key creation. Each auxiliary panel can fail independently.
    setKeyListStatus('loading');
    const listing = read<{ keys: ApiKeyItem[]; mode?: string }>('/api/keys');
    void loadPoolSettings();
    void read<{ credentials: StoredCredentialItem[]; oauthAvailability?: Partial<OAuthAvailability> }>(
      '/api/credentials',
    ).then((data) => {
      if (signal.aborted) return;
      if (Array.isArray(data?.credentials)) setCredentials(data.credentials);
      if (data?.oauthAvailability) {
        setOauthAvailability({
          openrouter: data.oauthAvailability.openrouter ?? true,
          bazaarlink: data.oauthAvailability.bazaarlink ?? true,
          orcarouter: data.oauthAvailability.orcarouter ?? true,
          kilo: data.oauthAvailability.kilo ?? true,
          cloudflare: Boolean(data.oauthAvailability.cloudflare),
          kado: Boolean(data.oauthAvailability.kado),
        });
      }
      setVaultReady(Array.isArray(data?.credentials));
    });
    void read<AccountTelemetryPayload>('/api/keys/telemetry?days=7').then((data) => {
      if (!signal.aborted && data) setTelemetry(data);
    });
    void read<AccountIdentities>('/api/account/identities').then((data) => {
      if (!signal.aborted && typeof data?.userId === 'string') setIdentities(data);
    });

    let autoMint: symbol | undefined;
    let confirmedList = false;
    try {
      const data = await listing;
      if (signal.aborted || revision !== keyRevision.current || !isKeyList(data?.keys)) return;
      confirmedList = true;
      setKeys(data.keys);
      if (
        data.keys.length ||
        data.mode !== 'neon' ||
        autoMintAttemptedRef.current ||
        pendingMint.current ||
        autoKeyParam === '1'
      ) return;
      autoMintAttemptedRef.current = true;
      autoMint = Symbol();
      pendingMint.current = autoMint;
      setMinting(true);
      const strict = requestedZdrOnly || readRoutingPrefs().zdrOnly;
      // A routine refresh must not cancel an in-flight one-time reveal.
      const res = await fetch('/api/keys', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'auto_mint_first',
          ...(strict ? { zdrOnly: true, scopePreset: 'zdr' } : {}),
        }),
      });
      if (!res.ok) return;
      const minted = (await res.json()) as { keys?: ApiKeyItem[]; autoMintedPlaintextKey?: string };
      if (activeAccount.current !== effectiveQuotaUserId || revision !== keyRevision.current ||
          pendingMint.current !== autoMint || !isKeyList(minted?.keys)) return;
      const plaintext = minted.autoMintedPlaintextKey;
      if (plaintext !== undefined && !minted.keys.some(row => matchesMintedRow(row, plaintext, strict))) {
        setMintError(t.getKeyModal.errNetworkMint);
        return;
      }
      if (!signal.aborted || plaintext) setKeys(minted.keys);
      if (plaintext) {
        keyRevision.current++;
        revealFirstKey(plaintext);
      }
    } catch {
      // The manual create action remains available if automatic provisioning fails.
    } finally {
      if (autoMint && pendingMint.current === autoMint) {
        pendingMint.current = null;
        setMinting(false);
      }
      if (!signal.aborted) {
        setKeyListStatus(confirmedList || revision !== keyRevision.current ? 'ready' : 'failed');
      }
    }
  }, [authHeaders, autoKeyParam, effectiveQuotaUserId, loadPoolSettings, requestedZdrOnly, revealFirstKey, t.getKeyModal.errNetworkMint]);

  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadConsoleData();
    });
    return () => {
      cancelled = true;
    };
  }, [loadConsoleData]);

  const openByokRow = React.useCallback((id: UpstreamProviderId) => {
    const group = getGroupForByokProvider(id);
    if (!group) return;
    setByokFilter('all');
    setOpenGroups((prev) => ({ ...prev, [group]: true }));
    setExpandedProviderId(id);
  }, []);

  function handleAdvisorConnect(id: UpstreamProviderId) {
    pendingConnectionRef.current = id;
    setFocusedProviderDismissed(true);
    if (!oauthProviderIds.has(id)) openByokRow(id);
    setConsoleTab('sources');
  }

  // The sources panel mounts only after the previous tab's exit animation finishes.
  const focusPendingConnection = React.useCallback(
    (panel: HTMLDivElement | null) => {
      const id = pendingConnectionRef.current;
      if (!panel || !id) return;
      pendingConnectionRef.current = null;
      const control = panel.querySelector<HTMLElement>(`[data-provider-connect="${id}"]`);
      control?.focus({ preventScroll: true });
      control?.closest('[data-provider-row]')?.scrollIntoView?.({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'center',
      });
    },
    [reduceMotion],
  );

  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (tabParam === 'usage') {
        setConsoleTab('usage');
      } else if (comboParam || tabParam === 'combos') {
        setConsoleTab('combos');
      } else if (focusedProviderParam || tabParam === 'sources') {
        setConsoleTab('sources');
        if (isByokProviderId(focusedProviderParam)) openByokRow(focusedProviderParam);
      } else if (tabParam === 'keys') {
        setConsoleTab('keys');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [comboParam, focusedProviderParam, tabParam, openByokRow]);

  React.useEffect(() => {
    if (
      !isAuthenticated ||
      consoleTab !== 'sources' ||
      !focusedProviderParam ||
      focusedProviderDismissed ||
      typeof window === 'undefined'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(focusedProviderParam)
          : focusedProviderParam.replace(/["\\]/g, '\\$&');
      document
        .querySelector<HTMLElement>(`[data-provider-row="${escaped}"]`)
        ?.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [consoleTab, focusedProviderDismissed, focusedProviderParam, isAuthenticated, reduceMotion]);

  React.useEffect(() => {
    const useDemo = Boolean(localDemoAllowed && !session?.user && connectedParam);
    let cancelled = false;
    if (useDemo) {
      queueMicrotask(() => {
        if (!cancelled) setDemoSignedIn(true);
      });
    }
    if (connectedParam) {
      void invalidateAccountQuotas({
        includeBalances: true,
        force: true,
        ...(useDemo ? { authHeaders: { 'x-wireseal-demo-session': '1' } } : {}),
      });
    }
    return () => {
      cancelled = true;
    };
  }, [connectedParam, localDemoAllowed, session?.user]);

  // Consume one-time AES-256-GCM reveal cookie once when arriving with `?auto_key=1`
  React.useEffect(() => {
    if (!isAuthenticated || autoKeyParam !== '1' || revealRequestedRef.current) return;
    revealRequestedRef.current = true;
    const revision = keyRevision.current;

    void fetch('/api/keys/consume-reveal', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: '{}',
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          key?: string | null;
          model?: string | null;
        };
        if (typeof data.key === 'string' && data.key.trim() && revision === keyRevision.current) {
          revealFirstKey(data.key, typeof data.model === 'string' ? data.model : null);
        }
      })
      .catch(() => {
        // Ignore silent reveal errors
      });
  }, [authHeaders, autoKeyParam, isAuthenticated, revealFirstKey]);

  function handleHeroNewKeyClick() {
    const opening = consoleTab !== 'keys' || !createBarOpen;
    setConsoleTab('keys');
    setCreateBarOpen(opening);
    if (!opening) newKeyTrigger.current?.focus();
  }

  async function handleSocialSignIn(provider: 'github' | 'google' | 'twitter') {
    setAuthError(null);
    const isConfigured =
      provider === 'github'
        ? isGithubOAuthConfigured
        : provider === 'google'
          ? isGoogleOAuthConfigured
          : isTwitterOAuthConfigured;
    const notConfiguredMsg =
      provider === 'github'
        ? localDemoAllowed
          ? ui.errGithubNotConfiguredLocal
          : ui.errGithubNotConfigured
        : provider === 'google'
          ? localDemoAllowed
            ? ui.errGoogleNotConfiguredLocal
            : ui.errGoogleNotConfigured
          : localDemoAllowed
            ? ui.errTwitterNotConfiguredLocal
            : ui.errTwitterNotConfigured;
    const failedMsg =
      provider === 'github'
        ? ui.errGithubFailed
        : provider === 'google'
          ? ui.errGoogleFailed
          : ui.errTwitterFailed;

    if (!isConfigured) {
      setAuthError(notConfiguredMsg);
      return;
    }
    setAuthBusy(true);
    setAuthBusyProvider(provider);
    void trackFunnelEvent('wireseal_oauth_started', {
      source: 'keys-console',
      provider,
      zdrOnly: requestedZdrOnly || zdrOnly,
    });
    try {
      const result = (await signIn.social({
        provider,
        callbackURL: authCallbackUrl,
      })) as { error?: { message?: string } | null } | undefined;
      if (result?.error) {
        setAuthError(result.error.message || failedMsg);
        setAuthBusy(false);
        setAuthBusyProvider(null);
      }
    } catch {
      setAuthError(failedMsg);
      setAuthBusy(false);
      setAuthBusyProvider(null);
    }
  }

  async function handleMagicLinkSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim() || emailChallengePending || magicPending.current || authBusy) return;
    setAuthError(null);
    if (!isDatabaseConfigured) {
      setAuthError(localDemoAllowed ? ui.errDbNotConfiguredLocal : ui.errDbNotConfigured);
      return;
    }
    magicPending.current = true;
    setAuthBusy(true);
    try {
      const result = await authClient.signIn.magicLink({
        email: email.trim(),
        callbackURL: authCallbackUrl,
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
      magicPending.current = false;
      setAuthBusy(false);
      setMagicTurnstileToken('');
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

  function handleSelectScopePreset(preset: KeyScopePreset) {
    setMintError(null);
    setScopeOverride(preset);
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
    if (pendingMint.current || vaultActions.current.has('revoke') || mintChallengePending || !effectiveQuotaUserId ||
        activeAccount.current !== effectiveQuotaUserId) return;
    if (newKeyScopePreset === 'custom' && newKeyAllowedModels.length === 0) {
      setKeyRulesOpen(true);
      setMintError(ui.ruleCustomEmptyHint);
      return;
    }
    const operation = Symbol();
    pendingMint.current = operation;
    setMinting(true);
    setMintError(null);
    const effectiveZdrOnly = requestedZdrOnly || newKeyScopePreset === 'zdr';
    const effectiveAllowedModels = newKeyScopePreset === 'custom' ? newKeyAllowedModels : [];
    const isCurrent = () => activeAccount.current === effectiveQuotaUserId && pendingMint.current === operation;
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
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
        if (!isCurrent()) return;
        if (!isKeyCreationReply(created, effectiveZdrOnly) ||
            created.scopePreset !== newKeyScopePreset ||
            (newKeyRedactSecrets && !created.redactSecrets) ||
            (newKeyScopePreset === 'custom' && (
              !Array.isArray(created.allowedModels) ||
              created.allowedModels.length !== effectiveAllowedModels.length ||
              !effectiveAllowedModels.every(id => created.allowedModels!.includes(id))
            ))) {
          setMintError(t.getKeyModal.errNetworkMint);
          return;
        }
        keyRevision.current++;
        autoMintAttemptedRef.current = true;
        resetPing();
        setAutoMintedBanner(false);
        setRevealedKey(created.plaintextKey);
        setLastMintedKey(created.plaintextKey, session?.user?.id ?? null);
        void trackFunnelEvent('wireseal_key_minted', {
          source: 'keys-console',
          zdrOnly: Boolean(created.zdrOnly ?? effectiveZdrOnly),
          scopePreset: created.scopePreset ?? newKeyScopePreset,
        });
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
        if (isCurrent()) setMintError(typeof errData?.error === 'string'
          ? errData.error : formatMessage(ui.errMintGeneric, { status: res.status }));
      }
    } catch {
      if (isCurrent()) setMintError(t.getKeyModal.errNetworkMint);
    } finally {
      if (pendingMint.current === operation) {
        pendingMint.current = null;
        setMinting(false);
        setMintTurnstileToken('');
        setMintTurnstileNonce((n) => n + 1);
      }
    }
  }

  async function handleRevokeKey(id: string) {
    const target = keys.find((key) => key.id === id);
    if (!target || pendingMint.current) return;
    const action = beginVaultAction('revoke', 'revoke');
    if (!action) return;
    const { signal } = action.controller;
    setRevokingId(id);
    setRevokeNotice(null);
    try {
      const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/keys', {
        method: 'DELETE', signal,
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ id }),
      }, { timeoutMs: 20_000, maxBytes: 16_384 });
      if (signal.aborted) return;
      const result = response.ok ? JSON.parse(rawResponseBody) : null;
      if (result?.revoked !== true || result.id !== id) {
        setRevokeNotice('unconfirmed');
        return;
      }
      if (result.kvPurged !== true) setRevokeNotice('cache');
      keyRevision.current++;
      resetPing();
      setKeys((prev) => prev.filter((k) => k.id !== id));
      if (target.start && revealedKey?.startsWith(target.start)) {
        setRevealedKey(null);
        setAutoMintedBanner(false);
        setAutoMintedModel(null);
      }
      if (target.start) {
        if (lastMintedKey?.startsWith(target.start)) setLastMintedKey(null);
        if (readChatTabSessionKey(session?.user?.id ?? null)?.startsWith(target.start)) clearChatTabSessionKey();
      }
    } catch {
      if (!signal.aborted) setRevokeNotice('unconfirmed');
    } finally {
      if (vaultActions.current.get('revoke') === action) {
        vaultActions.current.delete('revoke');
        setRevokingId(null);
      }
    }
  }

  const retryListing = !currentKey && keyListStatus === 'failed';
  const pingDisabled = pinging || minting || (!currentKey && loadingKeys);
  const pingLabel = retryListing ? ui.reloadKeys
    : currentKey ? ui.testBtn
    : currentKeyPolicy || loadingKeys ? ui.usageEmptyRunPingBtn : ui.testAccountRouting;

  async function handleTestPing(options?: { readonly firstRequest?: boolean }) {
    if (pingDisabled || pingRef.current || !effectiveQuotaUserId ||
        activeAccount.current !== effectiveQuotaUserId || pendingMint.current) return;
    if (retryListing) return loadConsoleData();
    const isFirstRequest = options?.firstRequest === true;
    const controller = new AbortController();
    pingRef.current = controller;
    setPinging(true);
    setPingState({ connected: false });
    if (isFirstRequest) {
      void trackFunnelEvent('wireseal_first_test_started', { zdrEnforced: strictTest });
    }
    try {
      const { response: res, rawResponseBody } = await fetchBoundedText(fetch, '/api/keys', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'ping',
          ...(isFirstRequest ? { firstRequest: true } : {}),
          ...(currentKey ? { apiKey: currentKey } : { keyId: currentKeyPolicy?.id }),
          ...(strictTest ? { zdrOnly: true } : {}),
        }),
      }, { timeoutMs: isFirstRequest ? 25_000 : 60_000, maxBytes: 512 * 1024, readErrorBody: true });
      if (controller.signal.aborted) return;
      const data = rawResponseBody ? JSON.parse(rawResponseBody) as GatewayPingState : null;
      if (!res.ok || data?.connected !== true || (strictTest && data.zdrEnforced !== true) ||
          [data.upstreamProvider, data.modelServed, data.receiptId].some(v => v != null && typeof v !== 'string') ||
          (data.latencyMs !== undefined && (!Number.isFinite(data.latencyMs) || data.latencyMs < 0))) {
        setPingState({
          connected: false,
          error: typeof data?.error === 'string' && data.error.trim()
            ? data.error : formatMessage(ui.errPingFailed, { status: res.ok ? 502 : res.status }),
        });
        return;
      }
      const verifiedReceipt = data.receiptId && data.receipt?.receiptId === data.receiptId &&
        typeof data.receipt.modelServed === 'string' ? data.receipt : undefined;
      let receiptVerified = false;
      if (verifiedReceipt) {
        try {
          const { verifyReceiptProofInBrowser } = await import('@/lib/verify-client');
          const proof = await verifyReceiptProofInBrowser(
            verifiedReceipt,
            directory.jwks,
            apiBaseUrl,
          );
          if (controller.signal.aborted) return;
          receiptVerified = proof.signature.signatureValid === true;
        } catch {
          receiptVerified = false;
        }
      }
      setPingState({
        connected: true,
        latencyMs: data.latencyMs,
        upstreamProvider: data.upstreamProvider,
        modelServed: data.modelServed,
        toolCallSafety: data.toolCallSafety,
        zdrEnforced: data.zdrEnforced,
        receiptId: data.receiptId,
        receipt: verifiedReceipt,
        receiptVerified,
      });
      if (isFirstRequest) {
        void trackFunnelEvent('wireseal_first_gateway_completed', {
          zdrEnforced: Boolean(data.zdrEnforced),
          receiptVerified,
          ...(data.latencyMs !== undefined ? { latencyMs: Math.round(data.latencyMs) } : {}),
        });
      }
      void loadConsoleData();
      void invalidateAccountQuotas();
      setUsageRefreshSignal((n) => n + 1);
    } catch {
      if (controller.signal.aborted) return;
      setPingState({
        connected: false,
        error: ui.errPingNetwork,
      });
    } finally {
      if (pingRef.current === controller) {
        pingRef.current = null;
        setPinging(false);
      }
    }
  }

  function beginVaultAction(id: string, kind: VaultAction['kind']) {
    if (!effectiveQuotaUserId || activeAccount.current !== effectiveQuotaUserId ||
        vaultActions.current.has(id)) return null;
    const action: VaultAction = { kind, controller: new AbortController(), edited: false };
    vaultActions.current.set(id, action);
    return action;
  }

  function showVaultFeedback(id: string, feedback: ProviderTestFeedback | null) {
    if (id === 'quick') setQuickFeedback(feedback);
    else setProviderFeedback((prev) => {
      const next = { ...prev };
      if (feedback) next[id] = feedback;
      else delete next[id];
      return next;
    });
  }

  // A test only describes the exact input it checked. A write may already have
  // committed, so let it finish and preserve edits made while it was pending.
  function editVaultForm(id: string) {
    const action = vaultActions.current.get(id);
    if (action) {
      action.edited = true;
      if (action.kind === 'test') {
        action.controller.abort();
        vaultActions.current.delete(id);
        if (id === 'quick') setQuickTesting(false);
      }
    }
    showVaultFeedback(id, null);
  }

  function editProviderInput(id: string, value: string) {
    editVaultForm(id);
    setProviderInputs((prev) => ({ ...prev, [id]: value }));
  }
  function editProviderLabel(id: string, label: string) {
    editVaultForm(id);
    setProviderLabels((prev) => ({ ...prev, [id]: label }));
  }

  const handleToggleProviderRow = React.useCallback((id: UpstreamProviderId) => {
    setExpandedProviderId((prev) => (prev === id ? null : id));
  }, []);
  const handleProviderInputChange = React.useCallback((id: UpstreamProviderId, val: string) => {
    editProviderInput(id, val);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const handleProviderLabelChange = React.useCallback((id: UpstreamProviderId, val: string) => {
    editProviderLabel(id, val);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const handleProviderAttestChange = React.useCallback(
    (id: UpstreamProviderId, checked: boolean) => {
      setProviderAttested((prev) => ({ ...prev, [id]: checked }));
    },
    [],
  );
  const testProviderRef = React.useRef(handleTestProviderKey);
  const saveProviderRef = React.useRef(handleSaveProviderKey);
  React.useEffect(() => {
    testProviderRef.current = handleTestProviderKey;
    saveProviderRef.current = handleSaveProviderKey;
  });
  const handleProviderTestCb = React.useCallback((id: UpstreamProviderId) => {
    void testProviderRef.current(id);
  }, []);
  const handleProviderSaveCb = React.useCallback((id: UpstreamProviderId) => {
    void saveProviderRef.current(id);
  }, []);

  async function handleTestProviderKey(provider: UpstreamProviderId, quick = false) {
    const rawKey = (quick ? quickKey : providerInputs[provider] ?? '').trim();
    if (!rawKey) return;
    const id = quick ? 'quick' : provider;
    const action = beginVaultAction(id, 'test');
    if (!action) return;
    const { signal } = action.controller;
    if (quick) setQuickTesting(true);
    showVaultFeedback(id, { status: 'testing', message: ui.testingEndpoint });
    try {
      const result = await testVaultCredential(provider, rawKey, authHeaders(), signal);
      if (signal.aborted) return;
      showVaultFeedback(id, result.valid ? {
        status: result.limited ? 'warning' : 'valid',
        message: result.detail || ui.keyAuthenticated,
      } : {
        status: 'error',
        message: result.error || formatMessage(ui.validationFailed, { status: result.status }),
      });
    } catch {
      if (!signal.aborted) showVaultFeedback(id, { status: 'error', message: ui.networkErrorTest });
    } finally {
      if (vaultActions.current.get(id) === action) {
        vaultActions.current.delete(id);
        if (quick) setQuickTesting(false);
      }
    }
  }

  async function handleSaveProviderKey(provider: UpstreamProviderId, quick = false) {
    const apiKey = (quick ? quickKey : providerInputs[provider] ?? '').trim();
    if (!apiKey) return;
    const id = quick ? 'quick' : provider;
    const complianceAccepted = quick ? quickAttested : Boolean(providerAttested[provider]);
    if (getComplianceForProvider(provider, ui) && !complianceAccepted) {
      showVaultFeedback(id, { status: 'error', message: ui.confirmComplianceFirst });
      return;
    }
    const action = beginVaultAction(id, 'save');
    if (!action) return;
    const { signal } = action.controller;
    const existing = credsByProvider.get(provider) ?? [];
    const explicit = quick ? '' : providerLabels[provider]?.trim();
    const keyLabel = explicit || suggestNextKeyLabel(existing);
    const createOnly = !explicit || !existing.some((slot) => slot.keyLabel === canonicalSlotLabel(keyLabel));
    if (quick) setQuickSaving(true);
    else setProviderSaving((prev) => ({ ...prev, [provider]: true }));
    showVaultFeedback(id, null);
    try {
      const result = await saveVaultCredential({
        provider, keyLabel, apiKey, createOnly, complianceAccepted,
      }, authHeaders(), signal);
      if (signal.aborted) return;
      if (!result.saved) {
        if (!action.edited) showVaultFeedback(id, { status: 'error', message: result.error || ui.saveFailed });
        return;
      }
      if (!action.edited) {
        if (quick) {
          setQuickKey('');
          setQuickManualProvider('');
          setQuickAttested(false);
        } else {
          setProviderInputs((prev) => ({ ...prev, [provider]: '' }));
          setProviderLabels((prev) => ({ ...prev, [provider]: '' }));
          setProviderAttested((prev) => ({ ...prev, [provider]: false }));
        }
        showVaultFeedback(id, {
          status: 'valid',
          message: formatMessage(quick ? ui.savedQuickMsg : ui.savedSlotMsg, {
            provider: PROVIDER_METADATA[provider].name, label: canonicalSlotLabel(keyLabel),
          }),
        });
      }
      invalidateAccountQuotas({ includeBalances: true });
      await loadConsoleData();
    } catch {
      if (!signal.aborted && !action.edited) showVaultFeedback(id, { status: 'error', message: ui.networkErrorSave });
    } finally {
      if (vaultActions.current.get(id) === action) {
        vaultActions.current.delete(id);
        if (quick) setQuickSaving(false);
        else setProviderSaving((prev) => ({ ...prev, [provider]: false }));
      }
    }
  }

  async function handleRemoveCredential(slot: StoredCredentialItem) {
    const { provider, keyLabel, id } = slot;
    const operationId = `remove:${id}`;
    const action = beginVaultAction(operationId, 'remove');
    if (!action) return;
    const { signal } = action.controller;
    setRemovals((prev) => ({ ...prev, [id]: 'pending' }));
    try {
      const confirmed = await removeVaultCredential(provider, keyLabel, authHeaders(), signal).catch(() => false);
      if (signal.aborted) return;
      if (!confirmed) {
        setRemovals((prev) => ({ ...prev, [id]: 'error' }));
        return;
      }
      setRemovals((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setCredentials((prev) => prev.filter((credential) => credential.id !== id));
      if (!vaultActions.current.has(provider)) showVaultFeedback(provider, null);
      invalidateAccountQuotas({ includeBalances: true });
      await loadConsoleData();
    } finally {
      if (vaultActions.current.get(operationId) === action) vaultActions.current.delete(operationId);
    }
  }

  function renderRemove(slot: StoredCredentialItem) {
    const state = removals[slot.id];
    return (
      <div className="flex min-w-0 flex-col items-end gap-1 text-end text-[11px]">
        <button
          type="button"
          disabled={state === 'pending'}
          aria-label={`${t.common.remove} ${slot.keyLabel}`}
          aria-busy={state === 'pending'}
          onClick={() => void handleRemoveCredential(slot)}
          className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground transition-colors hover:text-failed disabled:opacity-50 instrument-press"
        >
          {state === 'pending' && <Loader2 className="size-3 motion-safe:animate-spin" aria-hidden="true" />}
          <span>{t.common.remove}</span>
        </button>
        {state === 'error' && <span role="alert" className="text-failed">{ui.removeFailed}</span>}
      </div>
    );
  }

  async function handleToggleZeroSignupPool(providerId: UpstreamProviderId, enable: boolean) {
    if (poolActionsDisabled) return;
    // PUT replaces all settings. Never issue concurrent writes with different stale snapshots.
    const action = beginVaultAction('pools', 'pools');
    if (!action) return;
    const { signal } = action.controller;
    poolVersion.current++;
    setPoolPrefsSaving(providerId);
    const disabled = enable
      ? disabledZeroSignupPools.filter((id) => id !== providerId)
      : [...new Set([...disabledZeroSignupPools, providerId])];
    try {
      const confirmed = await updatePoolPreferences(disabled, authHeaders(), signal).catch(() => null);
      if (signal.aborted) return;
      if (!confirmed) {
        setPoolStatus('failed');
        return;
      }
      setDisabledZeroSignupPools(confirmed);
      invalidateAccountQuotas();
    } finally {
      if (vaultActions.current.get('pools') === action) {
        vaultActions.current.delete('pools');
        setPoolPrefsSaving(null);
      }
    }
  }

  function poolSwitchProps(provider: UpstreamProviderId) {
    return {
      role: poolReady ? 'switch' : undefined,
      'aria-checked': poolReady ? !disabledZeroSignupSet.has(provider) : undefined,
      'aria-label': `${PROVIDER_METADATA[provider].shortName} · ${ui.remoteCloudTitle}`,
      'aria-busy': poolStatus === 'loading' || poolPrefsSaving === provider,
      disabled: poolActionsDisabled,
    };
  }

  function poolButtonLabel(provider: UpstreamProviderId) {
    if (!poolReady) return poolStatus === 'loading' ? t.common.loading : ui.poolUnknown;
    if (poolPrefsSaving === provider) return ui.poolUpdatingBtn;
    return disabledZeroSignupSet.has(provider) ? ui.poolEnableBtn : ui.poolDisableBtn;
  }

  const hasActiveOAuthBalanceTarget = BALANCE_PROVIDERS.some((id) =>
    (credsByProvider.get(id) ?? []).some((slot) => slot.credentialType !== 'zero-signup-cloud' &&
      (!slot.expiresAt || Date.parse(slot.expiresAt) > nowMs)),
  );
  const { balances, loading: balancesLoading, refresh: loadBalances } = useAccountBalances(
    consoleTab === 'sources' && !demoSignedIn && hasActiveOAuthBalanceTarget ? effectiveQuotaUserId : null,
  );

  const quickDetectedProvider = React.useMemo(
    () => detectProviderFromKeyPrefix(quickKey),
    [quickKey],
  );
  const quickEffectiveProvider: UpstreamProviderId | '' =
    quickDetectedProvider ?? quickManualProvider;
  const quickCompliance = quickEffectiveProvider
    ? getComplianceForProvider(quickEffectiveProvider, ui)
    : undefined;

  function handleQuickSaveKey(event: React.FormEvent) {
    event.preventDefault();
    if (quickEffectiveProvider) return handleSaveProviderKey(quickEffectiveProvider, true);
  }

  async function handleLinkSocial(provider: 'github' | 'google' | 'twitter') {
    const isConfigured =
      provider === 'github'
        ? isGithubOAuthConfigured
        : provider === 'google'
          ? isGoogleOAuthConfigured
          : isTwitterOAuthConfigured;
    if (!isConfigured || linkSocialBusy || linkEmailBusy) return;
    const action = beginVaultAction('link-account', 'link');
    if (!action) return;
    const fallbackError =
      provider === 'github'
        ? ui.linkErrorGithub
        : provider === 'google'
          ? ui.linkErrorGoogle
          : ui.linkErrorTwitter;
    setLinkSocialBusy(provider);
    setLinkInlineFeedback(null);
    try {
      const res = await authClient.linkSocial({
        provider,
        callbackURL: localizePath(`/keys?linked=${provider}`, locale),
        errorCallbackURL: localizePath(`/keys?link_error=${provider}`, locale),
      });
      if (action.controller.signal.aborted) return;
      if (res?.error) {
        setLinkInlineFeedback({
          status: 'error',
          message: res.error.message ?? fallbackError,
        });
      }
    } catch {
      if (!action.controller.signal.aborted) {
        setLinkInlineFeedback({ status: 'error', message: fallbackError });
      }
    } finally {
      if (vaultActions.current.get('link-account') === action) {
        vaultActions.current.delete('link-account');
        setLinkSocialBusy(null);
      }
    }
  }

  async function handleLinkEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = linkEmailInput.trim();
    if (!trimmed || linkEmailBusy || linkSocialBusy) return;
    const action = beginVaultAction('link-account', 'link');
    if (!action) return;
    const { signal } = action.controller;
    setLinkEmailBusy(true);
    setLinkInlineFeedback(null);
    try {
      const { response, rawResponseBody } = await fetchBoundedText(fetch, '/api/account/link-email', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ email: trimmed }),
      }, { timeoutMs: 20_000, maxBytes: 16_384, readErrorBody: true });
      if (signal.aborted || action.edited) return;
      const data = JSON.parse(rawResponseBody);
      if (!response.ok) {
        const message = data?.error === 'email_already_in_use' ? ui.linkErrorEmailInUse
          : typeof data?.message === 'string' && data.message.trim() ? data.message
          : formatMessage(ui.linkErrorGeneric, { code: String(response.status) });
        setLinkInlineFeedback({ status: 'error', message });
        return;
      }
      const preview = data?.demo === true || typeof data?.previewUrl === 'string';
      const linked = data?.alreadyLinked === true;
      if (data?.ok !== true || data.email !== trimmed.toLowerCase() ||
          (!linked && !preview && data.sent !== true) || (linked && (preview || data.sent === true))) {
        setLinkInlineFeedback({ status: 'error', message: formatMessage(ui.linkErrorGeneric, { code: 'response' }) });
        return;
      }
      setLinkEmailInput('');
      setLinkInlineFeedback({
        status: 'ok',
        message: linked ? ui.linkEmailAlreadyLinked : preview ? ui.linkEmailPreview : ui.linkEmailSentNotice,
      });
      if (linked) void loadConsoleData();
    } catch {
      if (signal.aborted || action.edited) return;
      setLinkInlineFeedback({
        status: 'error',
        message: formatMessage(ui.linkErrorGeneric, { code: 'network' }),
      });
    } finally {
      if (vaultActions.current.get('link-account') === action) {
        vaultActions.current.delete('link-account');
        setLinkEmailBusy(false);
      }
    }
  }

  async function handleSignOut() {
    const action = beginVaultAction('sign-out', 'sign-out');
    if (!action) return;
    const { signal } = action.controller;
    setSignOutState('pending');
    try {
      if (session?.user) {
        const result = await signOut({ fetchOptions: { signal } });
        if (result?.error) throw new Error('Sign-out failed');
      }
      if (demoSignedIn && !signal.aborted) {
        const response = await fetch('/api/keys', {
          method: 'POST', redirect: 'manual', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'demo_signout' }),
        });
        if (!response.ok) throw new Error('Demo sign-out failed');
      }
      if (signal.aborted) return;
      activeAccount.current = null;
      refreshRef.current?.abort();
      setDemoSignedIn(false);
      clearAccountViews();
      resetAccountQuotas();
    } catch {
      if (!signal.aborted) setSignOutState('failed');
    } finally {
      if (!signal.aborted) vaultActions.current.delete('sign-out');
    }
  }

  const showCreateBar = createBarOpen;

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
    if (linkedParam === 'google') {
      return { tone: 'ok' as const, text: ui.linkedGoogleNotice };
    }
    if (linkedParam === 'twitter') {
      return { tone: 'ok' as const, text: ui.linkedTwitterNotice };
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
      if (linkErrorParam === 'google') {
        return { tone: 'error' as const, text: ui.linkErrorGoogle };
      }
      if (linkErrorParam === 'twitter') {
        return { tone: 'error' as const, text: ui.linkErrorTwitter };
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
    ui.linkedGoogleNotice,
    ui.linkedTwitterNotice,
    ui.linkErrorEmailInUse,
    ui.linkErrorExpired,
    ui.linkErrorGeneric,
    ui.linkErrorGithub,
    ui.linkErrorGoogle,
    ui.linkErrorTwitter,
  ]);

  const oauthErrorMessage = React.useMemo(() => {
    if (!oauthErrorParam) return null;
    const base =
      ui.oauthErrors[oauthErrorParam] ??
      (oauthErrorParam === 'cloudflare_multiple_accounts'
        ? 'Multiple Cloudflare accounts detected. Wireseal refuses to auto-pick accounts[0] because Paid accounts incur Workers AI overage above 10,000 Neurons/day (Workers spend limits exclude Workers AI). Paste "<freeAccountId>:<apiToken>" for a Free account below, or pass ?account_id=<32-hex-free-account-id> to Cloudflare OAuth.'
        : oauthErrorParam === 'invalid_account_id'
          ? 'Invalid Cloudflare account_id. Provide a 32-character lowercase hex Account ID from a Free Cloudflare account.'
          : formatMessage(ui.oauthGenericError, { code: oauthErrorParam }));
    if (focusedProviderParam && oauthErrorParam === 'oauth_not_configured') {
      return `${formatProviderName(focusedProviderParam)}: ${base}`;
    }
    return base;
  }, [focusedProviderParam, oauthErrorParam, ui.oauthErrors, ui.oauthGenericError]);

  // Hide the old tree, including exit animations and open dialogs, until its
  // drafts, challenge and telemetry have been cleared for the new session.
  if (viewOwner !== effectiveQuotaUserId) return <ConsoleSkeleton />;

  const testResult = (
    <div role="status" aria-atomic="true" className="min-w-0 text-xs [overflow-wrap:anywhere] empty:sr-only">
      {pinging ? (
        <span className="text-muted-foreground">{t.keys.callingGateway}</span>
      ) : pingState.error ? (
        <span className="text-failed">{pingState.error}</span>
      ) : pingState.connected ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-verified">
            <span
              className="size-1.5 rounded-full bg-verified"
              aria-hidden="true"
            />
            <span>{ui.filterConnected}</span>
            {pingState.latencyMs !== undefined && (
              <span dir="ltr" className="font-mono text-[11px] tabular-nums">
                {pingState.latencyMs}ms
              </span>
            )}
          </span>
          {(pingState.modelServed || pingState.upstreamProvider) && (
            <span
              dir="ltr"
              className="max-w-full truncate font-mono text-[11px] text-secondary-foreground"
            >
              {pingState.modelServed ?? 'wireseal/auto'} ·{' '}
              {pingState.upstreamProvider
                ? formatProviderShort(pingState.upstreamProvider)
                : 'gateway'}
            </span>
          )}
          {pingState.receiptId && (
            <Link
              href={localizePath(`/verify?receipt=${encodeURIComponent(pingState.receiptId)}`, locale)}
              rel="nofollow"
              prefetch={false}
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
              className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
            >
              {ui.details}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className={workspaceLayout}>
      <WorkspaceHeaderStrip
        seed={2.4}
        title={t.keys.title}
        metadata={
          <div className="hidden max-w-64 lg:flex">
            <CopyButton
              value={baseEndpoint}
              label={baseEndpoint}
              ariaLabel={`${baseEndpoint} — ${ui.copyBaseUrl}`}
              className="min-h-7 max-w-full rounded-full border-border-strong/75 bg-background/72 px-3 font-mono text-[11.5px] text-secondary-foreground backdrop-blur-md"
            />
          </div>
        }
      >
        {isAuthenticated && (
          <button
            type="button"
            ref={newKeyTrigger}
            onClick={handleHeroNewKeyClick}
            aria-controls="new-key-form"
            aria-expanded={consoleTab === 'keys' && createBarOpen}
            className={workspaceAction}
          >
            <Plus className="size-3.5 shrink-0" aria-hidden="true" />
            <StripActionLabel short={t.workspace.newKey}>{ui.newApiKey}</StripActionLabel>
          </button>
        )}
      </WorkspaceHeaderStrip>
      {isAuthenticated && (
        <div className="flex min-w-0 items-center justify-end gap-2 text-xs text-secondary-foreground">
          <span dir="ltr" className="min-w-0 max-w-[220px] truncate font-mono">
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
            disabled={signOutState === 'pending'}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
          >
            <LogOut className="size-3" aria-hidden="true" />
            <span>{t.keys.signOut}</span>
          </button>
        </div>
      )}
      {signOutState === 'failed' && <p role="alert" className="text-end text-xs text-failed">{t.keys.signOutFailed}</p>}
      {sessionPending && hasInitialSessionCookie && !isAuthenticated && <ConsoleSkeleton />}

      {/* OAuth & Policy Notices (All 6 OAuth Providers Handled Cleanly) */}
      <AnimatePresence initial={false}>
        {noticeParam === 'zero_dollar_only' && !noticeDismissed && (
          <motion.div
            key="zero-dollar-only-notice"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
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
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}

        {connectedParam && (
          <motion.div
            key={`oauth-connected-${connectedParam}`}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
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
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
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
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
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
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(5px)' }}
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
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground instrument-press"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Signed-Out Gate — Clean, Breathable 2-Column Split (All 4 Zero-Reg 1-Click OAuth Providers!) */}
      {(!sessionPending || !hasInitialSessionCookie) && !isAuthenticated && (
        <div className="space-y-6 pt-2">
          {focusedProviderMeta && (
            <section
              data-focused-provider-handoff={focusedProviderMeta.id}
              aria-label={formatMessage(ui.focusedProviderTitle, {
                provider: focusedProviderMeta.name,
              })}
              className="space-y-3 rounded-xl border border-verified-border/70 bg-verified-bg/25 px-4 py-4 sm:px-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-background/70">
                    <ProviderMark
                      providerId={focusedProviderMeta.id}
                      size={16}
                      className="text-foreground"
                    />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-foreground">
                        {formatMessage(ui.focusedProviderTitle, {
                          provider: focusedProviderMeta.name,
                        })}
                      </h2>
                      <PrivacyPolicyPill policy={focusedProviderMeta.privacyPolicy} />
                      <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                        {modelCountsByProvider.get(focusedProviderMeta.id) ?? 0}{' '}
                        {(modelCountsByProvider.get(focusedProviderMeta.id) ?? 0) === 1
                          ? ui.modelSingular
                          : ui.modelPlural}
                      </span>
                    </div>
                    <p dir="ltr" className="text-[11.5px] text-secondary-foreground">
                      {focusedProviderMeta.freeLimits}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatMessage(ui.focusedProviderSignInHint, {
                        provider: focusedProviderMeta.shortName,
                      })}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {(() => {
                    const oauthCard = visibleOAuthCards.find(
                      (c) => c.providerId === focusedProviderMeta.id,
                    );
                    if (oauthCard) {
                      return (
                        <a
                          href={`${oauthCard.startPath}${modelQuerySuffix}`}
                          rel="nofollow"
                          className="cta-glint inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                        >
                          <Zap className="size-3 shrink-0" aria-hidden="true" />
                          <span>
                            {ui.connectVerb} {focusedProviderMeta.shortName}
                          </span>
                          <ArrowRight
                            className="size-3 shrink-0 rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </a>
                      );
                    }
                    return (
                      <a
                        href={focusedProviderMeta.signupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-background/70 px-3.5 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                      >
                        <span>{ui.getFreeKey}</span>
                        <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                      </a>
                    );
                  })()}
                </div>
              </div>

              {focusedProviderMeta.id === 'coarena' && (
                <CoArenaDataLicensingNotice message={ui.coarenaPreSelectWarning} />
              )}
            </section>
          )}

          <section className="grid gap-10 lg:grid-cols-12">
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
                  rel="nofollow"
                  className="cta-glint group flex w-full items-center justify-between gap-4 rounded-xl bg-primary px-5 py-4 text-start text-primary-foreground transition-opacity hover:opacity-92 instrument-press"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-foreground/10">
                      <ProviderMark providerId="openrouter" size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{t.keys.continueWithOpenRouter}</div>
                      <p dir="auto" className="mt-0.5 truncate font-mono text-[11.5px] opacity-80">
                        {ui.oauthOpenRouterSub}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                </a>

                {/* 3 Additional Zero-Reg 1-Click OAuth Providers (Kilo, BazaarLink, OrcaRouter) */}
                <div className="grid gap-2.5 sm:grid-cols-3">
                  {ZERO_REG_OAUTH_CARDS.slice(1).map((card) => {
                    const meta = PROVIDER_METADATA[card.providerId];
                    const dynamicSubtitle =
                      card.providerId === 'kilo-gateway' ? (
                        <>
                          <bdi dir="ltr">{modelCountsByProvider.get('kilo-gateway') ?? 0}</bdi>{' '}
                          {ui.modelPlural} · {ui.autoRefreshLabel}
                        </>
                      ) : card.providerId === 'bazaarlink' ? (
                        ui.oauthBazaarLinkSub
                      ) : card.providerId === 'orcarouter' ? (
                        ui.oauthOrcaRouterSub
                      ) : (
                        card.subtitle
                      );
                    return (
                      <a
                        key={card.providerId}
                        href={`${card.startPath}${modelQuerySuffix}`}
                        rel="nofollow"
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
                          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-verified rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                        </div>
                        <p
                          dir="auto"
                          className="line-clamp-2 font-mono text-[10.5px] text-muted-foreground"
                        >
                          {dynamicSubtitle}
                        </p>
                      </a>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Secondary Hairline Divider — Social OAuth & Email */}
            <div className="min-w-0 space-y-5 lg:col-span-5 lg:border-s lg:border-border lg:ps-10">
              <h2 className="text-xs font-medium text-muted-foreground">
                {t.keys.orSignInEmailGithub}
              </h2>

              {isGithubOAuthConfigured && (
                <button
                  type="button"
                  onClick={() => void handleSocialSignIn('github')}
                  disabled={authBusy}
                  className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  {authBusyProvider === 'github' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Github className="size-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{t.keys.continueWithGithub}</span>
                </button>
              )}

              {!isGithubOAuthConfigured && isGoogleOAuthConfigured && (
                <button
                  type="button"
                  onClick={() => void handleSocialSignIn('google')}
                  disabled={authBusy}
                  aria-label={t.keys.continueWithGoogle}
                  className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  {authBusyProvider === 'google' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <GoogleAuthIcon className="size-4 shrink-0" />
                  )}
                  <span>{t.keys.continueWithGoogle}</span>
                </button>
              )}

              {!isGithubOAuthConfigured && !isGoogleOAuthConfigured && isTwitterOAuthConfigured && (
                <button
                  type="button"
                  onClick={() => void handleSocialSignIn('twitter')}
                  disabled={authBusy}
                  aria-label={t.keys.continueWithTwitter}
                  className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                >
                  {authBusyProvider === 'twitter' ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <XAuthIcon className="size-3.5 shrink-0" />
                  )}
                  <span>{t.keys.continueWithTwitter}</span>
                </button>
              )}

              <button
                type="button"
                aria-expanded={moreSignInOpen || magicLinkSent}
                onClick={() => setMoreSignInOpen((v) => !v)}
                className="inline-flex w-full cursor-pointer items-center justify-between rounded-lg py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t.keys.moreSignIn}</span>
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-150',
                    (moreSignInOpen || magicLinkSent) && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence initial={false}>
                {(moreSignInOpen || magicLinkSent) && (
                  <motion.div
                    key="more-signin-options"
                    initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    animate={
                      reduceMotion
                        ? { opacity: 1, transition: { duration: 0.08 } }
                        : {
                            height: 'auto',
                            opacity: 1,
                            transition: { duration: 0.2, ease: EASE_OUT },
                          }
                    }
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0.06 } }
                        : { height: 0, opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }
                    }
                    className="overflow-hidden"
                  >
                    <div className="space-y-3 pt-1">
                      {isGithubOAuthConfigured &&
                        (isGoogleOAuthConfigured || isTwitterOAuthConfigured) && (
                          <div
                            className={cn(
                              'grid gap-2.5',
                              isGoogleOAuthConfigured && isTwitterOAuthConfigured
                                ? 'grid-cols-2'
                                : 'grid-cols-1',
                            )}
                          >
                            {isGoogleOAuthConfigured && (
                              <button
                                type="button"
                                onClick={() => void handleSocialSignIn('google')}
                                disabled={authBusy}
                                aria-label={t.keys.continueWithGoogle}
                                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                              >
                                {authBusyProvider === 'google' ? (
                                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <GoogleAuthIcon className="size-4 shrink-0" />
                                )}
                                <span>
                                  {isTwitterOAuthConfigured ? 'Google' : t.keys.continueWithGoogle}
                                </span>
                              </button>
                            )}

                            {isTwitterOAuthConfigured && (
                              <button
                                type="button"
                                onClick={() => void handleSocialSignIn('twitter')}
                                disabled={authBusy}
                                aria-label={t.keys.continueWithTwitter}
                                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                              >
                                {authBusyProvider === 'twitter' ? (
                                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <XAuthIcon className="size-3.5 shrink-0" />
                                )}
                                <span>
                                  {isGoogleOAuthConfigured ? 'X' : t.keys.continueWithTwitter}
                                </span>
                              </button>
                            )}
                          </div>
                        )}

                      {!isGithubOAuthConfigured &&
                        isGoogleOAuthConfigured &&
                        isTwitterOAuthConfigured && (
                          <button
                            type="button"
                            onClick={() => void handleSocialSignIn('twitter')}
                            disabled={authBusy}
                            aria-label={t.keys.continueWithTwitter}
                            className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                          >
                            {authBusyProvider === 'twitter' ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <XAuthIcon className="size-3.5 shrink-0" />
                            )}
                            <span>{t.keys.continueWithTwitter}</span>
                          </button>
                        )}

                      <AnimatePresence mode="wait" initial={false}>
                        {magicLinkSent ? (
                          <motion.div
                            key="magic-link-sent"
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(5px)' }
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
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(5px)' }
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
                              readOnly={authBusy}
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
                                  <TurnstileWidget
                                    onToken={setMagicTurnstileToken}
                                    resetNonce={magicTurnstileNonce}
                                  />
                                </motion.div>
                              )}
                            </AnimatePresence>

                            <button
                              type="submit"
                              disabled={authBusy || emailChallengePending}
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
                    </div>
                  </motion.div>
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
                        : {
                            height: 'auto',
                            opacity: 1,
                            transition: { duration: 0.2, ease: EASE_OUT },
                          }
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
                    onClick={() => {
                      setDemoSignedIn(true);
                      void invalidateAccountQuotas({
                        includeBalances: true,
                        force: true,
                        authHeaders: { 'x-wireseal-demo-session': '1' },
                      });
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    <span>{ui.localPreviewSession}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Authenticated Console — 3 Focused Top-Level Tabs */}
      {isAuthenticated && (
        <div className="space-y-7">
          <div className="border-b border-border">
            <LayoutGroup id="keys-console-tabs">
              <div
                role="tablist"
                aria-label={t.keys.title}
                onKeyDown={(event) => {
                  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
                  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
                  const index = tabs.findIndex((tab) => tab === event.target);
                  if (index < 0) return;
                  event.preventDefault();
                  const step = (event.key === 'ArrowRight') !== isRtl ? 1 : -1;
                  const next = event.key === 'Home' ? 0 : event.key === 'End'
                    ? tabs.length - 1 : (index + step + tabs.length) % tabs.length;
                  tabs[next]?.focus();
                  tabs[next]?.click();
                }}
                className="no-scrollbar flex items-center gap-6 overflow-x-auto overflow-y-hidden text-xs"
              >
                {[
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
                ].map((tab) => {
                  const active = consoleTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      id={`keys-tab-${tab.id}`}
                      tabIndex={active ? 0 : -1}
                      aria-controls={active ? `keys-panel-${tab.id}` : undefined}
                      aria-selected={active}
                      onClick={() => setConsoleTab(tab.id)}
                      className={cn(
                        'relative inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150 instrument-press',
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
                                : 'text-muted-foreground',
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
              id={`keys-panel-${consoleTab}`}
              aria-labelledby={`keys-tab-${consoleTab}`}
              tabIndex={0}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }}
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
                        <section className="relative overflow-hidden space-y-3 rounded-xl border border-verified-border bg-verified-bg/45 px-5 py-4">
                          {pinging && !reduceMotion && (
                            <span
                              aria-hidden="true"
                              className="verify-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-emerald-400/25 to-transparent"
                            />
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-verified">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'inline-block size-2 rounded-[1px] bg-verified',
                                  !reduceMotion && 'diamond-verified-flash',
                                )}
                              />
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
                              className="cursor-pointer text-[11px] font-medium text-verified underline underline-offset-4 opacity-80 hover:opacity-100 instrument-press"
                            >
                              {ui.dismiss}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-verified-border/60 bg-background/60 px-3.5 py-2.5">
                            <code
                              dir="ltr"
                              className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all"
                            >
                              {revealedKey}
                            </code>
                            <div className="flex shrink-0 items-center gap-2">
                              <CopyButton
                                value={revealedKey}
                                variant="primary"
                                label={ui.copyKey}
                                copiedLabel={t.common.copied}
                                className="shrink-0 rounded-full px-3"
                              />
                            </div>
                          </div>

                          {/* First Verified Request (<15s) — User-initiated & tool-neutral */}
                          <div
                            data-first-verified-request="true"
                            className="flex flex-col gap-2.5 border-t border-verified-border/45 pt-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            {pingState.connected ? (
                              <>
                                <div
                                  role="status"
                                  aria-atomic="true"
                                  className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs"
                                >
                                  <span className="inline-flex items-center gap-1.5 font-semibold text-verified">
                                    <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>{ui.firstRequestConnected}</span>
                                  </span>
                                  {pingState.latencyMs !== undefined && (
                                    <span
                                      dir="ltr"
                                      className="font-mono text-[11px] text-secondary-foreground tabular-nums"
                                    >
                                      {formatPingLatency(pingState.latencyMs)}
                                    </span>
                                  )}
                                  {pingState.upstreamProvider && (
                                    <span
                                      dir="ltr"
                                      className="font-mono text-[11px] text-muted-foreground"
                                    >
                                      {formatProviderShort(pingState.upstreamProvider)}
                                    </span>
                                  )}
                                  {pingState.receiptVerified && (
                                    <span className="inline-flex items-center gap-1 font-medium text-verified text-[11px]">
                                      <span>{ui.firstRequestReceiptVerified}</span>
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                                  <Link
                                    href={connectGuideHref}
                                    prefetch={false}
                                    className="font-medium text-foreground hover:underline underline-offset-4"
                                  >
                                    {ui.firstRequestConnectApp}
                                  </Link>
                                  <Link
                                    href={localizePath(
                                      pingState.receiptId
                                        ? `/verify?receipt=${encodeURIComponent(pingState.receiptId)}`
                                        : '/verify',
                                      locale,
                                    )}
                                    rel={pingState.receiptId ? 'nofollow' : undefined}
                                    prefetch={false}
                                    className="font-medium text-verified hover:underline underline-offset-4"
                                  >
                                    {ui.firstRequestViewProof}
                                  </Link>
                                  <a
                                    href={WIRESEAL_GITHUB_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => {
                                      void trackFunnelEvent('wireseal_github_outbound', {
                                        source: 'keys_console',
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
                                  >
                                    <Github className="size-3 shrink-0" aria-hidden="true" />
                                    <span>{t.common.starOnGithub}</span>
                                  </a>
                                </div>
                              </>
                            ) : (
                              <>
                                <div
                                  role="status"
                                  aria-atomic="true"
                                  className="min-w-0 text-[11px] text-muted-foreground [overflow-wrap:anywhere]"
                                >
                                  {pinging ? (
                                    <span>{ui.firstRequestRunning}</span>
                                  ) : pingState.error ? (
                                    <span className="text-failed">{pingState.error}</span>
                                  ) : (
                                    <span>{ui.firstRequestHint}</span>
                                  )}
                                </div>
                                <div className="flex shrink-0 flex-wrap items-center gap-3">
                                  <button
                                    type="button"
                                    disabled={pingDisabled}
                                    onClick={() => void handleTestPing({ firstRequest: true })}
                                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 instrument-press"
                                  >
                                    {pinging ? (
                                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <Zap className="size-3.5" aria-hidden="true" />
                                    )}
                                    <span>{pinging ? ui.testingBtn : ui.firstRequestRunBtn}</span>
                                  </button>
                                  <Link
                                    href={connectGuideHref}
                                    prefetch={false}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline underline-offset-4"
                                  >
                                    <span>{ui.firstRequestConnectApp}</span>
                                    <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                                  </Link>
                                </div>
                              </>
                            )}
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
                        {...accordionMotion(reduceMotion)}
                        className="overflow-hidden"
                      >
                        <form
                          id="new-key-form"
                          onSubmit={handleMintKey}
                          className="space-y-3 rounded-xl border border-border bg-surface px-5 py-4"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            {requestedZdrOnly && (
                              <span className="text-xs font-medium text-verified">{ui.zdrToggleShort}</span>
                            )}
                            <input
                              autoFocus
                              type="text"
                              value={newKeyName}
                              onChange={(e) => setNewKeyName(e.target.value)}
                              placeholder={ui.keyLabelPlaceholder}
                              aria-label={t.keys.createKey}
                              className="h-9 min-w-48 flex-1 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                            />

                            <button
                              type="button"
                              aria-expanded={keyRulesOpen}
                              aria-controls="key-rules"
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
                              disabled={minting || revokingId !== null || mintChallengePending}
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
                                onClick={handleHeroNewKeyClick}
                                className="cursor-pointer text-xs text-muted-foreground hover:text-foreground instrument-press"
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
                                id="key-rules"
                                {...accordionMotion(reduceMotion)}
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
                                                'relative isolate cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors instrument-press',
                                                active
                                                  ? 'border-primary text-primary-foreground'
                                                  : 'border-border bg-background/50 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                              )}
                                            >
                                              {active && (
                                                <motion.span
                                                  layoutId="key-expiry-preset"
                                                  transition={SPRING_CONTROL}
                                                  aria-hidden="true"
                                                  className="absolute -inset-px -z-10 rounded-full bg-primary"
                                                />
                                              )}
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
                                                'relative isolate cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors instrument-press',
                                                active
                                                  ? 'border-primary text-primary-foreground'
                                                  : 'border-border bg-background/50 text-secondary-foreground hover:border-border-strong hover:text-foreground',
                                              )}
                                            >
                                              {active && (
                                                <motion.span
                                                  layoutId="key-rpm-preset"
                                                  transition={SPRING_CONTROL}
                                                  aria-hidden="true"
                                                  className="absolute -inset-px -z-10 rounded-full bg-primary"
                                                />
                                              )}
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
                                          className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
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
                                        if (requestedZdrOnly && opt.value === 'all') return null;
                                        const active = newKeyScopePreset === opt.value;
                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            aria-pressed={active}
                                            aria-controls={
                                              opt.value === 'custom'
                                                ? 'custom-allowlist'
                                                : undefined
                                            }
                                            aria-expanded={
                                              opt.value === 'custom' ? active : undefined
                                            }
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
                                              <Shield
                                                className="size-3 shrink-0"
                                                aria-hidden="true"
                                              />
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
                                          id="custom-allowlist"
                                          initial={
                                            reduceMotion
                                              ? { opacity: 0 }
                                              : { height: 0, opacity: 0 }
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
                                                    className="cursor-pointer text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                                                  >
                                                    {ui.ruleCustomClearAll}
                                                  </button>
                                                )}
                                              </div>
                                            </div>

                                            {/* Selected Model Chips */}
                                            <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
                                              <AnimatePresence initial={false}>
                                                {newKeyAllowedModels.map((modelId) => (
                                                  <motion.button
                                                    layout="position"
                                                    {...fadeMotion(reduceMotion, 0.16, 0.11)}
                                                    key={modelId}
                                                    type="button"
                                                    onClick={() =>
                                                      handleToggleAllowedModel(modelId)
                                                    }
                                                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-verified hover:opacity-85"
                                                  >
                                                    <span dir="ltr" className="truncate">
                                                      {modelId}
                                                    </span>
                                                    <X
                                                      className="size-2.5 shrink-0"
                                                      aria-hidden="true"
                                                    />
                                                  </motion.button>
                                                ))}
                                              </AnimatePresence>
                                            </div>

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
                                              dir="ltr"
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
                                                  'size-2.5 rounded-full motion-safe:transition-transform duration-150',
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
                        prefetch={false}
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                      >
                        <span>{t.keys.setupGuide}</span>
                        <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                      </Link>
                    </div>

                    {revokeNotice && (
                      <p role="alert" className="mb-2 text-xs text-failed">
                        {revokeNotice === 'cache' ? ui.revokeCachePending : ui.revokeUnconfirmed}
                      </p>
                    )}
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
                            <th className="px-3 py-2.5 text-start font-medium">
                              {t.keys.colPrefix}
                            </th>
                            <th className="px-3 py-2.5 text-end font-medium">
                              {t.keys.colRequests}
                            </th>
                            <th className="px-3 py-2.5 text-end font-medium">
                              {t.keys.colLastUsed}
                            </th>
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
                                {keyListStatus === 'failed' ? ui.keysUnavailable : t.keys.noActiveKeys}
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
                                      const hasNonDefaultRules =
                                        rpmCap < 120 ||
                                        (key.rateLimitRpd != null && key.rateLimitRpd > 0) ||
                                        (key.rateLimitTpd != null && key.rateLimitTpd > 0) ||
                                        key.enabled === false ||
                                        Boolean(expiryBadge) ||
                                        Boolean(key.redactSecrets) ||
                                        Boolean(key.compactContext) ||
                                        Boolean(key.cacheEnabled);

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

                                          {hasNonDefaultRules && (
                                            <div className="flex flex-wrap items-center gap-1">
                                              {rpmCap < 120 && (
                                                <span
                                                  dir="ltr"
                                                  className="inline-flex items-center rounded-full border border-border bg-background/55 px-2 py-px font-mono text-[10px] text-secondary-foreground tabular-nums"
                                                >
                                                  {rpmCap} RPM
                                                </span>
                                              )}
                                              {key.rateLimitRpd != null && key.rateLimitRpd > 0 && (
                                                <span
                                                  dir="ltr"
                                                  className="inline-flex items-center rounded-full border border-border bg-background/55 px-2 py-px font-mono text-[10px] text-secondary-foreground tabular-nums"
                                                >
                                                  {key.rateLimitRpd.toLocaleString()} RPD
                                                </span>
                                              )}
                                              {key.rateLimitTpd != null && key.rateLimitTpd > 0 && (
                                                <span
                                                  dir="ltr"
                                                  className="inline-flex items-center rounded-full border border-border bg-background/55 px-2 py-px font-mono text-[10px] text-secondary-foreground tabular-nums"
                                                >
                                                  {Math.round(
                                                    key.rateLimitTpd / 1000,
                                                  ).toLocaleString()}
                                                  K TPD
                                                </span>
                                              )}
                                              {key.enabled === false && (
                                                <span className="inline-flex items-center rounded-full border border-degraded-border bg-degraded-bg px-2 py-px font-mono text-[10px] text-degraded">
                                                  {ui.keyBadgePaused}
                                                </span>
                                              )}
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
                                          )}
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
                                        ? formatRelativeTime(key.lastRequest, locale)
                                        : t.keys.never}
                                    </span>
                                  </td>
                                  <td className="py-3.5 ps-4 text-end">
                                    <div className="inline-flex items-center gap-3">
                                      <button
                                        type="button"
                                        aria-haspopup="dialog"
                                        disabled={revokingId !== null}
                                        onClick={(event) => {
                                          event.currentTarget.focus({ preventScroll: true });
                                          setEditingKey(snapshotKey(key));
                                        }}
                                        className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
                                      >
                                        <Pencil className="size-3" />
                                        <span>{ui.editKeyBtn}</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={minting || revokingId !== null}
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
                                    </div>
                                  </td>
                                </motion.tr>
                              ))}
                            </AnimatePresence>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {!revealedKey && (
                    <section
                      aria-label={t.keys.liveGatewayTest}
                      className="flex flex-wrap items-center justify-between gap-2 pt-1 sm:gap-4"
                    >
                      <div
                        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs"
                      >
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

                        {(pinging || pingState.error || pingState.connected) && (
                          <span aria-hidden="true" className="hidden text-border-strong sm:inline">
                            ·
                          </span>
                        )}

                        {testResult}
                        {!pinging && !pingState.error && !pingState.connected && activeConnectedProviderCount === 0 ? (
                          <button
                            type="button"
                            onClick={() => setConsoleTab('sources')}
                            className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                          >
                            <span>{ui.connectSourceFirst}</span>
                            <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleTestPing()}
                        disabled={pingDisabled}
                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-transparent px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 instrument-press"
                      >
                        {pinging ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Radio className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{pinging ? ui.testingBtn : pingLabel}</span>
                      </button>
                    </section>
                  )}

                  {poolAdvice ? (
                    <SmartPoolAdvisor
                      advice={poolAdvice}
                      ui={ui}
                      locale={locale}
                      onConnect={handleAdvisorConnect}
                    />
                  ) : (
                    <Link
                      href={localizePath('/models?tab=my-access', locale)}
                      rel="nofollow"
                      prefetch={false}
                      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {loadingKeys ? ui.unlockedLoadingLabel : ui.unlockedOpenCatalogLink}
                      <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                    </Link>
                  )}

                  {/* Sign-In & Recovery: Full Card Only When Missing Recovery, Else Collapsed one-line disclosure */}
                  {identities &&
                    (() => {
                      const hasVerifiedEmail = Boolean(
                        !identities.isSyntheticEmail &&
                        identities.emailVerified &&
                        identities.email,
                      );
                      const anySocialConfigured =
                        isGithubOAuthConfigured ||
                        isGoogleOAuthConfigured ||
                        isTwitterOAuthConfigured;
                      const hasAnySocialLinked =
                        identities.githubLinked ||
                        identities.googleLinked ||
                        identities.twitterLinked;
                      const allRecoveryLinked =
                        hasVerifiedEmail && (hasAnySocialLinked || !anySocialConfigured);

                      const recoveryContent = (
                        <div className="space-y-2">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex flex-wrap items-center gap-2.5">
                              {!allRecoveryLinked && (
                                <span className="text-xs font-semibold text-foreground">
                                  {ui.signInMethodsLabel}
                                </span>
                              )}

                              {identities.githubLinked ? (
                                <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 text-[11px] font-medium text-verified">
                                  <Github className="size-3 shrink-0" aria-hidden="true" />
                                  <span>GitHub</span>
                                  <Check className="size-3 shrink-0" aria-hidden="true" />
                                </span>
                              ) : isGithubOAuthConfigured ? (
                                <button
                                  type="button"
                                  onClick={() => void handleLinkSocial('github')}
                                  disabled={linkSocialBusy !== null || linkEmailBusy}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/60 px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                                >
                                  {linkSocialBusy === 'github' ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Github className="size-3 shrink-0" aria-hidden="true" />
                                  )}
                                  <span>{ui.linkGithubBtn}</span>
                                </button>
                              ) : null}

                              {identities.googleLinked ? (
                                <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 text-[11px] font-medium text-verified">
                                  <GoogleAuthIcon className="size-3 shrink-0" />
                                  <span>Google</span>
                                  <Check className="size-3 shrink-0" aria-hidden="true" />
                                </span>
                              ) : isGoogleOAuthConfigured ? (
                                <button
                                  type="button"
                                  onClick={() => void handleLinkSocial('google')}
                                  disabled={linkSocialBusy !== null || linkEmailBusy}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/60 px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                                >
                                  {linkSocialBusy === 'google' ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <GoogleAuthIcon className="size-3 shrink-0" />
                                  )}
                                  <span>{ui.linkGoogleBtn}</span>
                                </button>
                              ) : null}

                              {identities.twitterLinked ? (
                                <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 text-[11px] font-medium text-verified">
                                  <XAuthIcon className="size-2.5 shrink-0" />
                                  <span>X</span>
                                  <Check className="size-3 shrink-0" aria-hidden="true" />
                                </span>
                              ) : isTwitterOAuthConfigured ? (
                                <button
                                  type="button"
                                  onClick={() => void handleLinkSocial('twitter')}
                                  disabled={linkSocialBusy !== null || linkEmailBusy}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/60 px-3 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-surface-hover disabled:opacity-50 instrument-press"
                                >
                                  {linkSocialBusy === 'twitter' ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <XAuthIcon className="size-2.5 shrink-0" />
                                  )}
                                  <span>{ui.linkTwitterBtn}</span>
                                </button>
                              ) : null}
                            </div>

                            {hasVerifiedEmail ? (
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
                                    const action = vaultActions.current.get('link-account');
                                    if (action) action.edited = true;
                                    setLinkEmailInput(e.target.value);
                                    if (linkInlineFeedback) setLinkInlineFeedback(null);
                                  }}
                                  placeholder={ui.linkEmailPlaceholder}
                                  aria-label={ui.emailAria}
                                  className="h-7 min-w-44 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none sm:w-52 sm:flex-none"
                                />
                                <button
                                  type="submit"
                                  disabled={linkEmailBusy || linkSocialBusy !== null || !linkEmailInput.trim()}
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
                              role={linkInlineFeedback.status === 'ok' ? 'status' : 'alert'}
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
                                className="cursor-pointer text-muted-foreground hover:text-foreground instrument-press"
                              >
                                <X className="size-3" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );

                      if (allRecoveryLinked) {
                        return (
                          <MinimalDisclosure
                            compact
                            className="group border-t border-border/70 pt-3"
                            summaryClassName="flex cursor-pointer list-none items-center justify-between gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden"
                            title={
                              <>
                                <span>{ui.signInMethodsLabel}</span>
                              </>
                            }
                          >
                            <div className="mt-3">{recoveryContent}</div>
                          </MinimalDisclosure>
                        );
                      }

                      return (
                        <section
                          aria-label={ui.signInMethodsLabel}
                          className="rounded-xl border border-border bg-surface px-4 py-3"
                        >
                          {recoveryContent}
                        </section>
                      );
                    })()}
                </div>
              )}

              {/* TAB 2: FREE SOURCES */}
              {consoleTab === 'sources' && (
                <div ref={focusPendingConnection} className="space-y-8">
                  {focusedProviderMeta && (
                    <section
                      data-focused-provider-handoff={focusedProviderMeta.id}
                      aria-label={formatMessage(ui.focusedProviderTitle, {
                        provider: focusedProviderMeta.name,
                      })}
                      className="space-y-3 rounded-xl border border-verified-border/70 bg-verified-bg/25 px-4 py-3.5 sm:px-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-background/70">
                            <ProviderMark
                              providerId={focusedProviderMeta.id}
                              size={16}
                              className="text-foreground"
                            />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-sm font-semibold text-foreground">
                                {formatMessage(ui.focusedProviderTitle, {
                                  provider: focusedProviderMeta.name,
                                })}
                              </h2>
                              <PrivacyPolicyPill policy={focusedProviderMeta.privacyPolicy} />
                              <span
                                dir="ltr"
                                className="font-mono text-[11px] text-muted-foreground"
                              >
                                {modelCountsByProvider.get(focusedProviderMeta.id) ?? 0}{' '}
                                {(modelCountsByProvider.get(focusedProviderMeta.id) ?? 0) === 1
                                  ? ui.modelSingular
                                  : ui.modelPlural}
                              </span>
                            </div>
                            <p dir="ltr" className="text-[11.5px] text-secondary-foreground">
                              {focusedProviderMeta.freeLimits}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {(() => {
                            const oauthCard = visibleOAuthCards.find(
                              (c) =>
                                c.providerId === focusedProviderMeta.id &&
                                oauthAvailability[c.availabilityKey],
                            );
                            if (oauthCard) {
                              const isConnected =
                                (credsByProvider.get(focusedProviderMeta.id)?.length ?? 0) > 0;
                              return (
                                <a
                                  href={`${oauthCard.startPath}${modelQuerySuffix}`}
                                  rel="nofollow"
                                  className="cta-glint inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                                >
                                  <Zap className="size-3 shrink-0" aria-hidden="true" />
                                  <span>
                                    {isConnected ? ui.reconnectVerb : ui.connectVerb}{' '}
                                    {focusedProviderMeta.shortName}
                                  </span>
                                  <ArrowRight
                                    className="size-3 shrink-0 rtl:rotate-180"
                                    aria-hidden="true"
                                  />
                                </a>
                              );
                            }
                            if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(focusedProviderMeta.id)) {
                              const poolId = focusedProviderMeta.id;
                              const isDisabled = disabledZeroSignupSet.has(poolId);
                              const toggling = poolPrefsSaving === poolId;
                              return (
                                <button
                                  type="button"
                                  {...poolSwitchProps(poolId)}
                                  onClick={() =>
                                    void handleToggleZeroSignupPool(poolId, isDisabled)
                                  }
                                  className={cn(
                                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-opacity disabled:opacity-40 instrument-press',
                                    !isDisabled
                                      ? 'border border-border-strong bg-background/70 text-foreground hover:border-failed/50 hover:text-failed'
                                      : 'bg-primary text-primary-foreground hover:opacity-90',
                                  )}
                                >
                                  {toggling ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Cloud className="size-3" aria-hidden="true" />
                                  )}
                                  <span>
                                    {poolButtonLabel(poolId)}
                                  </span>
                                </button>
                              );
                            }
                            return (
                              <a
                                href={focusedProviderMeta.signupUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-8 items-center gap-1 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                              >
                                <span>{ui.getFreeKey}</span>
                                <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                              </a>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => {
                              openByokRow(focusedProviderMeta.id);
                              const escaped =
                                typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                                  ? CSS.escape(focusedProviderMeta.id)
                                  : focusedProviderMeta.id.replace(/["\\]/g, '\\$&');
                              document
                                .querySelector<HTMLElement>(`[data-provider-row="${escaped}"]`)
                                ?.scrollIntoView?.({
                                  behavior: reduceMotion ? 'auto' : 'smooth',
                                  block: 'center',
                                });
                            }}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border-strong bg-background/70 px-3 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
                          >
                            <span>
                              {formatMessage(ui.focusedProviderJumpBtn, {
                                provider: focusedProviderMeta.shortName,
                              })}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFocusedProviderDismissed(true)}
                            className="cursor-pointer px-2 text-xs text-muted-foreground hover:text-foreground instrument-press"
                          >
                            {ui.focusedProviderDismissBtn}
                          </button>
                        </div>
                      </div>

                      {focusedProviderMeta.id === 'coarena' && (
                        <CoArenaDataLicensingNotice message={ui.coarenaPreSelectWarning} compact />
                      )}
                    </section>
                  )}

                  {/* Compact Single-Line PoolResetHud Strip */}
                  <PoolResetHud
                    connectedProviderCount={activeConnectedProviderCount}
                    totalProviders={UPSTREAM_PROVIDER_IDS.length}
                    credentials={credentials}
                    telemetry={telemetry}
                    telemetryAvailable={Boolean(telemetry?.available)}
                    authHeaders={authHeaders}
                    onCooldownsCleared={() => {
                      invalidateAccountQuotas();
                      void loadConsoleData();
                    }}
                    onRefreshBalances={() => void loadBalances()}
                    balancesLoading={balancesLoading}
                    hasOAuthBalances={hasActiveOAuthBalanceTarget && !demoSignedIn}
                  />

                  {/* Quick Paste Any Key Bar */}
                  <section className="space-y-3 border-b border-border pb-6">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-xs font-medium text-foreground">
                        {t.keys.quickAddTitle}
                      </span>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={(event) => {
                          event.currentTarget.focus({ preventScroll: true });
                          setEnvImportOpen(true);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:border-foreground/40 hover:bg-surface-hover instrument-press"
                      >
                        <FileUp className="size-3 text-verified" />
                        <span>{ui.importEnvBtn}</span>
                      </button>
                      <AnimatePresence initial={false}>
                        {quickDetectedProvider && (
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

                    <form onSubmit={handleQuickSaveKey} className="space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          type="password"
                          dir="ltr"
                          value={quickKey}
                          onChange={(e) => {
                            const val = e.target.value;
                            editVaultForm('quick');
                            setQuickKey(val);
                            const auto = detectProviderFromKeyPrefix(val);
                            if (auto) setQuickManualProvider('');
                            if ((auto ?? quickManualProvider) !== quickEffectiveProvider) setQuickAttested(false);
                          }}
                          placeholder={ui.quickPasteHint}
                          aria-label={t.keys.quickAddTitle}
                          className="h-9 min-w-52 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                        />

                        <select
                          aria-label={t.keys.quickAddSelectProvider}
                          value={quickEffectiveProvider}
                          disabled={Boolean(quickDetectedProvider)}
                          onChange={(e) => {
                            editVaultForm('quick');
                            setQuickManualProvider(e.target.value as UpstreamProviderId | '');
                            setQuickAttested(false);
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
                          onClick={() => quickEffectiveProvider && void handleTestProviderKey(quickEffectiveProvider, true)}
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
                        {quickCompliance &&
                          (quickKey.trim().length > 0 || quickEffectiveProvider === 'coarena') && (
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
                              className="space-y-2 overflow-hidden"
                            >
                              {quickEffectiveProvider === 'coarena' && (
                                <CoArenaDataLicensingNotice
                                  message={quickCompliance.body}
                                  compact
                                />
                              )}
                              <label className="flex cursor-pointer items-start gap-2 border-s-2 border-degraded ps-3 text-xs text-foreground">
                                <input
                                  type="checkbox"
                                  checked={quickAttested}
                                  onChange={(e) => setQuickAttested(e.target.checked)}
                                  className="mt-0.5 size-3.5 shrink-0 accent-current"
                                />
                                <span className="leading-snug">
                                  <strong className="text-degraded">
                                    {quickCompliance.title}:
                                  </strong>{' '}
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
                              role={quickFeedback.status === 'error' ? 'alert' : 'status'}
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
                    </form>
                  </section>

                  {/* SECTION 1 — 1-CLICK OAUTH CONNECT (Zero Key Copy-Paste!) */}
                  <section className="scroll-mt-6 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2
                        className={cn(
                          'text-xs font-semibold text-muted-foreground',
                          locale === 'en' && 'uppercase tracking-[0.06em]',
                        )}
                      >
                        {t.keys.oauthProvidersTitle} ({visibleOAuthCards.length})
                      </h2>
                    </div>

                    <div className="grid gap-3.5 md:grid-cols-2">
                      {visibleOAuthCards.map((card) => {
                        const providerId = card.providerId;
                        const meta = PROVIDER_METADATA[providerId];
                        const storedList = credsByProvider.get(providerId) ?? [];
                        const isConnected = storedList.some((c) => c.credentialType !== 'zero-signup-cloud');
                        const hasActiveSlot = storedList.some(
                          (c) => c.credentialType !== 'zero-signup-cloud' &&
                            (!c.expiresAt || Date.parse(c.expiresAt) > nowMs),
                        );
                        const backupOpen = Boolean(oauthBackupOpen[providerId]);
                        const feedback = providerFeedback[providerId];
                        const testing = feedback?.status === 'testing';
                        const saving = Boolean(providerSaving[providerId]);
                        const inputVal = providerInputs[providerId] ?? '';
                        const labelVal = providerLabels[providerId] ?? '';
                        const suggestedLabel = suggestNextKeyLabel(storedList);
                        const modelCount = modelCountsByProvider.get(providerId) ?? 0;
                        const observed = balances?.[providerId];
                        const liveBalance = observed?.freeModelDailyRequests &&
                          !currentDailyCounter(observed, nowMs) ? null : observed;
                        const balanceStatus = !liveBalance?.ok ? 'unavailable'
                          : liveBalance.catalogOnly ? 'catalog'
                          : liveBalance.freeModelDailyRequests?.remaining === 0 ||
                            (providerId === 'elevenlabs' && liveBalance.limitRemaining === 0)
                            ? 'exhausted' : 'reported';
                        const compliance = getComplianceForProvider(providerId, ui);
                        const attested = Boolean(providerAttested[providerId]);

                        const isKiloKeylessPool = providerId === 'kilo-gateway';
                        const isKiloKeylessDisabled =
                          isKiloKeylessPool && disabledZeroSignupSet.has('kilo-gateway');
                        const isKiloKeylessActive =
                          poolReady && isKiloKeylessPool && !isConnected && !isKiloKeylessDisabled;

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
                                      hasActiveSlot || isKiloKeylessActive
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
                                  {isKiloKeylessPool &&
                                    !isConnected &&
                                    poolReady && (isKiloKeylessActive ? (
                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                        <CheckCircle2 className="size-2.5" aria-hidden="true" />
                                        {ui.poolEnabledByDefault}
                                      </span>
                                    ) : (
                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                        {ui.poolDisabled}
                                      </span>
                                    ))}
                                  <PrivacyPolicyPill policy={meta.privacyPolicy} />
                                  {isConnected && liveBalance && (
                                    <span
                                      data-balance-status={balanceStatus}
                                      className={cn(
                                        'inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px]',
                                        balanceStatus === 'reported' ? 'text-verified'
                                          : balanceStatus === 'catalog' ? 'text-muted-foreground' : 'text-degraded',
                                      )}
                                    >
                                      <span dir="auto">
                                        {balanceStatus === 'unavailable' ? ui.poolUnknown
                                          : balanceStatus === 'catalog' ? ui.catalogReachable : liveBalance.label}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => void loadBalances()}
                                        disabled={balancesLoading}
                                        aria-label={t.keys.refreshBalances}
                                        className="inline-flex size-4 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-45 instrument-press"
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

                              <p dir="ltr" className="text-[11.5px] text-muted-foreground">
                                {SHORT_FREE_LIMITS[providerId]}
                              </p>

                              {/* Saved Labeled Slots */}
                              <div className="divide-y divide-border/70 empty:hidden border-y border-border/70">
                                <AnimatePresence initial={false}>
                                  {storedList.map((cred) => {
                                    const expiry = formatExpiryCountdown(cred.expiresAt, nowMs, ui);
                                    return (
                                      <motion.div
                                        {...fadeMotion(reduceMotion)}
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
                                                · {ui.autoRefreshLabel}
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
                                        {renderRemove(cred)}
                                      </motion.div>
                                    );
                                  })}
                                </AnimatePresence>
                              </div>

                              {/* Collapsible + Backup Key Form */}
                              <AnimatePresence initial={false}>
                                {backupOpen && (
                                  <motion.div
                                    key={`${providerId}-backup`}
                                    initial={
                                      reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                    }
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
                                            editProviderLabel(providerId, e.target.value)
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
                                            editProviderInput(providerId, e.target.value)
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
                                          <span className="leading-snug">
                                            {compliance.checkbox}
                                          </span>
                                        </label>
                                      )}

                                      <AnimatePresence initial={false}>
                                        {feedback && (
                                          <motion.div
                                            key={feedback.message}
                                            role={feedback.status === 'error' ? 'alert' : 'status'}
                                            {...fadeMotion(reduceMotion)}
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
                                          </motion.div>
                                        )}
                                      </AnimatePresence>

                                      <div className="flex items-center gap-3 text-xs">
                                        <button
                                          type="button"
                                          onClick={() => void handleTestProviderKey(providerId)}
                                          disabled={!inputVal.trim() || testing || saving}
                                          className="cursor-pointer font-medium text-muted-foreground hover:text-foreground disabled:opacity-45 instrument-press"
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
                                          className="cursor-pointer font-semibold text-verified hover:underline underline-offset-4 disabled:opacity-45 instrument-press"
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
                                  href={`${card.startPath}${modelQuerySuffix}`}
                                  rel="nofollow"
                                  data-provider-connect={providerId}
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
                                {isKiloKeylessPool && !isConnected && (
                                  <button
                                    type="button"
                                    {...poolSwitchProps('kilo-gateway')}
                                    onClick={() =>
                                      void handleToggleZeroSignupPool(
                                        'kilo-gateway',
                                        isKiloKeylessDisabled,
                                      )
                                    }
                                    className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline underline-offset-4 disabled:opacity-40 instrument-press"
                                  >
                                    {poolButtonLabel('kilo-gateway')}
                                  </button>
                                )}
                              </div>

                              {card.ttlNote && (
                                <span
                                  dir="ltr"
                                  className="font-mono text-[10px] text-muted-foreground"
                                >
                                  {card.ttlNote}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* SECTION 2 — ZERO-SIGNUP REMOTE CLOUD POOLS (AI Horde & BlockRun — Remote GPUs) */}
                  <section className="scroll-mt-6 space-y-3 border-t border-border pt-6">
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

                    {poolStatus === 'failed' && (
                      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-failed">
                        {ui.poolSettingsError}
                        <button
                          type="button"
                          className="cursor-pointer underline underline-offset-4 instrument-press"
                          onClick={() => void loadPoolSettings()}
                        >
                          {ui.reloadPools}
                        </button>
                      </div>
                    )}

                    <div className="grid gap-3.5 md:grid-cols-2">
                      {ZERO_SIGNUP_REMOTE_POOLS.map((pool) => {
                        const meta = PROVIDER_METADATA[pool.providerId];
                        const storedList = credsByProvider.get(pool.providerId) ?? [];
                        const isDisabled = disabledZeroSignupSet.has(pool.providerId);
                        const hasPersonalKey = storedList.some((slot) => slot.credentialType !== 'zero-signup-cloud' &&
                          (!slot.expiresAt || Date.parse(slot.expiresAt) > nowMs));
                        const isEnabled = hasPersonalKey || (poolReady && !isDisabled);
                        const saving = Boolean(providerSaving[pool.providerId]);
                        const togglingPool = poolPrefsSaving === pool.providerId;
                        const feedback = providerFeedback[pool.providerId];
                        const modelCount = modelCountsByProvider.get(pool.providerId) ?? 0;
                        const personalVal = providerInputs[pool.providerId] ?? '';
                        const personalGate = getComplianceForProvider(pool.providerId, ui);
                        const personalAttested = Boolean(providerAttested[pool.providerId]);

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
                                {hasPersonalKey ? (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                    <CheckCircle2 className="size-2.5" aria-hidden="true" />
                                    {ui.poolPersonalKeyActive}
                                  </span>
                                ) : !poolReady ? null : isEnabled ? (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                    <CheckCircle2 className="size-2.5" aria-hidden="true" />
                                    {ui.poolEnabledByDefault}
                                  </span>
                                ) : (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    {ui.poolDisabled}
                                  </span>
                                )}
                              </div>

                              <p dir="ltr" className="text-[11px] text-muted-foreground">
                                {pool.subtitle}
                              </p>

                              {/* Optional stored personal slots */}
                              <div className="divide-y divide-border/70 empty:hidden border-y border-border/70">
                                <AnimatePresence initial={false}>
                                  {storedList.map((cred) => (
                                    <motion.div
                                      {...fadeMotion(reduceMotion)}
                                      key={cred.id}
                                      className="flex items-center justify-between gap-2 py-1.5 text-xs"
                                    >
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span
                                          dir="ltr"
                                          className="font-mono text-[11px] text-foreground"
                                        >
                                          {cred.keyLabel}
                                        </span>
                                        <code
                                          dir="ltr"
                                          className="truncate font-mono text-[10.5px] text-muted-foreground"
                                        >
                                          {cred.keyHint}
                                        </code>
                                      </div>
                                      {renderRemove(cred)}
                                    </motion.div>
                                  ))}
                                </AnimatePresence>
                              </div>

                              {/* Optional personal AI Horde API key input */}
                              {pool.supportsPersonalKey && (
                                <Accordion
                                  id="horde-key"
                                  open={hordePersonalKeyOpen}
                                >
                                  <form
                                    id="horde-key-form"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      if (personalVal.trim() && !saving) {
                                        void handleSaveProviderKey(pool.providerId);
                                      }
                                    }}
                                    className="flex flex-wrap items-center gap-2 border-t border-dashed border-border pt-2.5"
                                  >
                                    <input
                                      type="password"
                                      dir="ltr"
                                      autoFocus
                                      value={personalVal}
                                      onChange={(e) =>
                                        editProviderInput(pool.providerId, e.target.value)
                                      }
                                      placeholder={pool.personalKeyPlaceholder}
                                      aria-label={ui.usePersonalHordeKey}
                                      className="h-8 min-w-44 flex-1 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                                    />
                                    <button
                                      type="submit"
                                      disabled={!personalVal.trim() || saving || Boolean(personalGate && !personalAttested)}
                                      className="cursor-pointer text-xs font-semibold text-verified hover:underline underline-offset-4 disabled:opacity-45 instrument-press"
                                    >
                                      {saving ? ui.savingBtn : ui.saveBtn}
                                    </button>
                                    {personalGate && (
                                      <label className="flex w-full items-start gap-2 text-[11px] text-muted-foreground">
                                        <input
                                          id="horde-key-consent"
                                          type="checkbox"
                                          checked={personalAttested}
                                          disabled={saving}
                                          onChange={(e) => {
                                            const checked = e.target.checked;
                                            setProviderAttested((prev) => ({ ...prev, [pool.providerId]: checked }));
                                          }}
                                          className="mt-0.5 size-3.5 shrink-0 accent-current"
                                        />
                                        {personalGate.checkbox}
                                      </label>
                                    )}
                                  </form>
                                </Accordion>
                              )}

                              <AnimatePresence initial={false}>
                                {feedback && (
                                  <motion.div
                                    key={feedback.message}
                                    role={feedback.status === 'error' ? 'alert' : 'status'}
                                    {...fadeMotion(reduceMotion)}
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
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <button
                                type="button"
                                data-provider-connect={pool.providerId}
                                {...poolSwitchProps(pool.providerId)}
                                onClick={() =>
                                  void handleToggleZeroSignupPool(pool.providerId, isDisabled)
                                }
                                className={cn(
                                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-40 instrument-press',
                                  !isDisabled
                                    ? 'border border-border-strong bg-transparent text-foreground hover:border-failed/50 hover:text-failed'
                                    : 'bg-primary text-primary-foreground hover:opacity-90',
                                )}
                              >
                                {togglingPool ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Cloud className="size-3" />
                                )}
                                <span>
                                  {poolButtonLabel(pool.providerId)}
                                </span>
                              </button>

                              {pool.supportsPersonalKey && (
                                <button
                                  type="button"
                                  aria-expanded={hordePersonalKeyOpen}
                                  aria-controls="horde-key"
                                  disabled={saving}
                                  onClick={() => {
                                    if (hordePersonalKeyOpen) {
                                      editProviderInput(pool.providerId, '');
                                      setProviderAttested((prev) => ({ ...prev, [pool.providerId]: false }));
                                    }
                                    setHordePersonalKeyOpen((v) => !v);
                                  }}
                                  className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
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
                  <section className="scroll-mt-6 space-y-4 border-t border-border pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
                      <LayoutGroup id="keys-byok-filter-pills">
                        <div
                          role="group"
                          aria-label={t.keys.byokProvidersTitle}
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {[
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
                          ].map((pill) => {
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
                                    active ? 'text-verified' : 'text-muted-foreground',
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
                              className="mt-2.5 cursor-pointer font-medium text-foreground underline underline-offset-4 instrument-press"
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
                                      {group.amberNotice && (
                                        <span className="hidden text-[11px] text-degraded/80 sm:inline">
                                          · {group.amberNotice}
                                        </span>
                                      )}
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
                                                renderRemove={renderRemove}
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
                                                onToggle={handleToggleProviderRow}
                                                onInputChange={handleProviderInputChange}
                                                onKeyLabelChange={handleProviderLabelChange}
                                                onAttestChange={handleProviderAttestChange}
                                                onTest={handleProviderTestCb}
                                                onSave={handleProviderSaveCb}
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
                                    renderRemove={renderRemove}
                                    reduceMotion={reduceMotion}
                                    inlineOAuthHref={
                                      providerMeta.id === 'cloudflare-workers-ai' &&
                                      oauthAvailability.cloudflare
                                        ? '/api/oauth/cloudflare/start'
                                        : providerMeta.id === 'kado' && oauthAvailability.kado
                                          ? '/api/oauth/kado/start'
                                          : undefined
                                    }
                                    onToggle={handleToggleProviderRow}
                                    onInputChange={handleProviderInputChange}
                                    onKeyLabelChange={handleProviderLabelChange}
                                    onAttestChange={handleProviderAttestChange}
                                    onTest={handleProviderTestCb}
                                    onSave={handleProviderSaveCb}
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
                              {renderRemove(cred)}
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
                <div className="space-y-6">
                  <UsageDashboard
                    key={effectiveQuotaUserId}
                    keys={keys}
                    initialTelemetry={telemetry}
                    authHeaders={authHeaders}
                    ui={ui}
                    locale={locale}
                    connectedProviderCount={activeConnectedProviderCount}
                    connectGuideHref={connectGuideHref}
                    pinging={pinging}
                    pingDisabled={pingDisabled}
                    pingLabel={pingLabel}
                    refreshSignal={usageRefreshSignal}
                    onRunTestPing={() => void handleTestPing()}
                    onOpenSources={() => setConsoleTab('sources')}
                  >
                    {testResult}
                  </UsageDashboard>
                  {Boolean(session?.user) && !demoSignedIn && (
                    <ObservabilityPanel
                      signedIn={Boolean(session?.user) && !demoSignedIn}
                      authHeaders={authHeaders}
                    />
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence initial={false}>
        {envImportOpen && (
          <EnvImportModal
            key="env-import"
            existingSlots={credentials}
            onClose={() => setEnvImportOpen(false)}
            authHeaders={authHeaders}
            ui={ui}
            onImported={async () => {
              if (activeAccount.current !== effectiveQuotaUserId) return;
              await loadConsoleData();
              if (activeAccount.current !== effectiveQuotaUserId) return;
              invalidateAccountQuotas({ includeBalances: true });
            }}
          />
        )}

        {editingKey && (
          <KeyEditModal
            key={editingKey.id}
            apiKeyRecord={editingKey}
            onClose={() => setEditingKey(null)}
            authHeaders={authHeaders}
            ui={ui}
            onUpdated={async (newPlaintextKey) => {
              if (activeAccount.current !== effectiveQuotaUserId) return;
              keyRevision.current++;
              resetPing();
              if (newPlaintextKey) {
                // The rotated secret is revealed in the editor only.
                setRevealedKey((current) =>
                  current?.startsWith(editingKey.start) ? null : current,
                );
                setLastMintedKey(newPlaintextKey, session?.user?.id ?? null);
              }
              await loadConsoleData();
            }}
          />
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}

function SmartPoolAdvisor({
  advice,
  ui,
  locale,
  onConnect,
}: {
  readonly advice: SmartPoolAdvice;
  readonly ui: KeysUiStrings;
  readonly locale: Locale;
  readonly onConnect: (id: UpstreamProviderId) => void;
}) {
  const { connectedProviders, unlockedModels, dailyRequests, recommendations } = advice;
  const { format } = React.useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const modelUnit = (count: number) => (count === 1 ? ui.modelSingular : ui.modelPlural);

  return (
    <section
      aria-label={ui.advisorTitle}
      className="@container min-w-0 rounded-xl border border-border text-xs tabular-nums"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex w-full items-center justify-between gap-3 @2xl:w-auto">
          <h2 className="text-sm font-semibold text-foreground">{ui.advisorTitle}</h2>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground @2xl:text-xs">
          <span>
            <bdi dir="ltr">{format(connectedProviders)}</bdi>{' '}
            {connectedProviders === 1 ? ui.advisorProviderSingular : ui.advisorProviderPlural}
          </span>
          <Link
            href={localizePath('/models?tab=my-access', locale)}
            rel="nofollow"
            prefetch={false}
            title={ui.unlockedOpenCatalogLink}
            className="inline-flex items-center gap-1 text-secondary-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            <bdi dir="ltr">{format(unlockedModels)}</bdi>
            <span className="@2xl:hidden">{modelUnit(unlockedModels)}</span>
            <span className="hidden @2xl:inline">
              {unlockedModels === 1 ? ui.modelSingular : ui.heroModelsUnlocked}
            </span>
            <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
          </Link>
          <span title={ui.advisorQuotaHint}>
            <bdi dir="ltr">≈{format(dailyRequests)}</bdi> {ui.advisorRequestsPerDay}
          </span>
        </div>
      </header>
      {recommendations.length > 0 && (
        <ol className="grid divide-y divide-border border-t border-border @[56rem]:auto-cols-fr @[56rem]:grid-flow-col @[56rem]:divide-x @[56rem]:divide-y-0">
          {recommendations.map(({ provider, newModels, dailyRequests: gain }) => (
            <li key={provider.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onConnect(provider.id)}
                className="group flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-verified"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                    <ProviderMark providerId={provider.id} size={16} className="shrink-0" />
                    <bdi dir="ltr">{provider.shortName}</bdi>
                  </span>
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted-foreground">
                    <span>
                      <bdi dir="ltr" className="font-medium text-verified">
                        +{format(newModels)}
                      </bdi>{' '}
                      {modelUnit(newModels)}
                    </span>
                    <span>
                      <bdi dir="ltr" className="font-medium text-verified">
                        +{format(gain)}
                      </bdi>{' '}
                      {ui.advisorRequestsPerDay}
                    </span>
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 font-medium text-secondary-foreground group-hover:text-foreground">
                  {ui.connectVerb}
                  <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ol>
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
  readonly renderRemove: (slot: StoredCredentialItem) => React.ReactNode;
  readonly reduceMotion: boolean | null;
  readonly inlineOAuthHref?: string;
  readonly onToggle: (providerId: UpstreamProviderId) => void;
  readonly onInputChange: (providerId: UpstreamProviderId, val: string) => void;
  readonly onKeyLabelChange: (providerId: UpstreamProviderId, val: string) => void;
  readonly onAttestChange: (providerId: UpstreamProviderId, checked: boolean) => void;
  readonly onTest: (providerId: UpstreamProviderId) => void;
  readonly onSave: (providerId: UpstreamProviderId) => void;
}

const ProviderLedgerRow = React.memo(function ProviderLedgerRow({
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
  renderRemove,
  reduceMotion,
  inlineOAuthHref,
  onToggle,
  onInputChange,
  onKeyLabelChange,
  onAttestChange,
  onTest,
  onSave,
}: ProviderLedgerRowProps) {
  const needsCompliance = Boolean(compliance);
  const testing = feedback?.status === 'testing';
  const hasInput = inputValue.trim().length > 0;
  const isConnected = storedList.length > 0;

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
        {...createSpotlightHandlers(reduceMotion)}
        className={cn(
          'precision-row-header transition-colors duration-150',
          isOpen ? 'bg-surface' : 'hover:bg-surface-hover',
        )}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => onToggle(providerMeta.id)}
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

            {providerMeta.privacyPolicy === 'zdr' && (
              <span className="hidden sm:inline-flex">
                <PrivacyPolicyPill policy={providerMeta.privacyPolicy} />
              </span>
            )}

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
              {providerMeta.id === 'coarena' && (
                <CoArenaDataLicensingNotice message={ui.coarenaPreSelectWarning} compact />
              )}

              {/* Full Provider Limits & Get Free Key Link */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p dir="ltr" className="text-muted-foreground">
                  {providerMeta.freeLimits}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {inlineOAuthHref && (
                    <a
                      href={inlineOAuthHref}
                      rel="nofollow"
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

              {/* Special 1-Click Cloudflare API Token Template Helper + Free-Account Safeguard */}
              {providerMeta.id === 'cloudflare-workers-ai' && (
                <div className="space-y-2">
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
                  <div
                    role="note"
                    className="flex items-start gap-2 rounded-lg border border-degraded-border/70 bg-degraded-bg/30 px-3 py-2 text-[11px] leading-snug text-degraded"
                  >
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Free-account safeguard: Cloudflare Workers spend limits do not cover Workers AI — Paid accounts can be billed above 10,000 Neurons/day. Multi-account OAuth/tokens fail closed unless you target a Free account via <code dir="ltr" className="font-mono">&lt;freeAccountId&gt;:&lt;apiToken&gt;</code>.
                    </span>
                  </div>
                </div>
              )}

              {/* Saved Credential Slots */}
              <div className="divide-y divide-border/70 border-y border-border/70 empty:hidden">
                {storedList.length > 0 && (
                  <div className="flex items-center justify-between py-1.5 text-[10.5px] text-muted-foreground">
                    <span>
                      {formatMessage(ui.multiKeyRotation, {
                        count: storedList.length,
                        unit: storedList.length === 1 ? ui.keySingular : ui.keyPlural,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => onKeyLabelChange(providerMeta.id, suggestedLabel)}
                      className="cursor-pointer font-mono text-verified hover:underline instrument-press"
                    >
                      + {suggestedLabel}
                    </button>
                  </div>
                )}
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
                          <code
                            dir="ltr"
                            className="truncate font-mono text-[11px] text-foreground"
                          >
                            {stored.keyHint}
                          </code>
                        </div>
                        {renderRemove(stored)}
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {/* Add / Rotate Key Slot Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (hasInput && !saving && !testing && (!needsCompliance || attested)) {
                    onSave(providerMeta.id);
                  }
                }}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    dir="ltr"
                    value={keyLabelValue}
                    onChange={(e) => onKeyLabelChange(providerMeta.id, e.target.value)}
                    placeholder={suggestedLabel}
                    aria-label={`${providerMeta.name} key slot label`}
                    className="h-8 w-24 shrink-0 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                  />
                  <input
                    type="password"
                    dir="ltr"
                    data-provider-connect={providerMeta.id}
                    value={inputValue}
                    onChange={(e) => onInputChange(providerMeta.id, e.target.value)}
                    placeholder={
                      providerMeta.id === 'cloudflare-workers-ai'
                        ? ui.cfTokenPlaceholder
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
                      onClick={() => onTest(providerMeta.id)}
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
                        onChange={(e) => onAttestChange(providerMeta.id, e.target.checked)}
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
                        role={feedback.status === 'error' ? 'alert' : 'status'}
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
});
