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
  Shield,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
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
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { authClient, signIn, signOut, useSession } from '@/lib/auth-client';
import type { AccountTelemetryPayload } from '@/app/api/keys/telemetry/route';
import type { CredentialBalancesPayload } from '@/app/api/credentials/balances/route';
import { useWireseal } from './app-providers';
import { AnimatedNumber } from './animated-number';
import { BrandIcon, type BrandKey } from './brand-icon';
import { CopyButton } from './copy-button';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { PoolResetHud } from './pool-reset-hud';
import { ComboBuilder } from './combo-builder';
import { TurnstileWidget } from './turnstile-widget';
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

interface ApiKeyItem {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly prefix: string;
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly zdrOnly: boolean;
}

interface StoredCredentialItem {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType: 'oauth-openrouter' | 'oauth-pollinations' | 'byok';
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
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

type ConsoleTab = 'keys' | 'sources' | 'combos';
type ByokFilter = 'all' | 'connected' | 'daily' | 'specialist' | 'optin' | 'media';

const OAUTH_PROVIDER_IDS: readonly UpstreamProviderId[] = ['openrouter'];

const DAILY_CLOUD_BYOK_IDS: readonly UpstreamProviderId[] = [
  'google-ai-studio',
  'groq',
  'cloudflare-workers-ai',
  'nvidia-nim',
  'kilo-gateway',
  'requesty',
  'cohere',
];

const SPECIALIST_BYOK_IDS: readonly UpstreamProviderId[] = [
  'vaaya',
  'clod',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
];

const OPTIN_BYOK_IDS: readonly UpstreamProviderId[] = [
  'freeinference',
  'amd-token-factory',
  'modelscope',
];

const DAILY_CLOUD_BYOK_PROVIDERS: readonly ProviderMetadata[] = DAILY_CLOUD_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const SPECIALIST_BYOK_PROVIDERS: readonly ProviderMetadata[] = SPECIALIST_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const OPTIN_BYOK_PROVIDERS: readonly ProviderMetadata[] = OPTIN_BYOK_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const MEDIA_BYOK_PROVIDERS: readonly ProviderMetadata[] = MEDIA_ONLY_PROVIDER_IDS.map(
  (id) => PROVIDER_METADATA[id],
);
const ALL_BYOK_PROVIDERS: readonly ProviderMetadata[] = [
  ...DAILY_CLOUD_BYOK_PROVIDERS,
  ...SPECIALIST_BYOK_PROVIDERS,
  ...OPTIN_BYOK_PROVIDERS,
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
  'kilo-gateway': 'Free-model request allowance · Rolling 24h',
  cohere: '1,000 req/mo + north-mini-code $0 · Monthly',
  vaaya: '30 RPM · 200K TPD chat + 1M embed · 18:30 UTC',
  clod: '50 RPD · 200K TPD self-hosted ZDR · 00:00 UTC',
  freeinference: 'Harvard SEAS 1M-ctx daily flagship · 00:00 UTC',
  orcarouter: '10 RPM · 50 RPD workspace hard stop · 00:00 UTC',
  bazaarlink: '10 RPM · 60 weighted units/day · 00:00 UTC',
  'nous-portal': '~50 RPM · 500K TPM :free ZDR · Rolling 24h',
  'amd-token-factory': 'AMD ROCm daily points · 20–30 RPM · 00:00 CST',
  modelscope: '2,000 req/day · 500/model · CN KYC',
  elevenlabs: '10,000 credits/mo (~10m TTS / 4.5h STT)',
  cartesia: '20,000 credits/mo Sonic 3.6 & Ink-2',
  inworld: '70 min/mo TTS + 400 min/mo STT · Monthly',
};

const PROVIDER_BRAND_KEY_MAP: Partial<Record<UpstreamProviderId, BrandKey>> = {
  openrouter: 'openrouter',
  'google-ai-studio': 'google',
  'nvidia-nim': 'nvidia',
  'cloudflare-workers-ai': 'cloudflare',
  cohere: 'cohere',
  vaaya: 'vaaya',
  clod: 'clod',
  freeinference: 'freeinference',
  orcarouter: 'orcarouter',
  bazaarlink: 'bazaarlink',
  'nous-portal': 'nous-portal',
  'amd-token-factory': 'amd-token-factory',
  elevenlabs: 'elevenlabs',
  cartesia: 'cartesia',
  inworld: 'inworld',
};

function formatCompliancePill(
  gate: ComplianceGate | undefined,
): { readonly label: string; readonly highlight: boolean } | null {
  switch (gate) {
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
      return { label: 'Non-Commercial', highlight: false };
    case 'google-geo':
      return { label: 'Regional', highlight: false };
    default:
      return null;
  }
}

const CUSTOM_PROVIDER_SVG_PATHS: Partial<
  Record<UpstreamProviderId, { readonly d: string; readonly fillRule?: 'evenodd' | 'nonzero' }>
> = {
  groq: {
    d: 'M12 3a9 9 0 1 0 9 9v-1.2h-8.5v2.8h5.3A5.8 5.8 0 1 1 12 6.2c1.7 0 3.2.7 4.3 1.9l2.1-2.1A8.9 8.9 0 0 0 12 3Z',
  },
  requesty: {
    fillRule: 'evenodd',
    d: 'M5 5h8.5a4.5 4.5 0 0 1 2.2 8.4L19.5 19h-3.6l-3.3-5H8.2v5H5V5Zm3.2 2.8v3.6h5a1.8 1.8 0 1 0 0-3.6h-5Z',
  },
  'kilo-gateway': {
    d: 'M5 4h3.2v6.9L15.1 4H19l-6.8 7.3L19.5 20h-4l-5.6-6.7-1.7 1.8V20H5V4Z',
  },
  modelscope: {
    fillRule: 'evenodd',
    d: 'M12 2.5 21 12l-9 9.5L3 12l9-9.5Zm0 4.3L7.2 12 12 17.2 16.8 12 12 6.8Zm0 2.7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  },
};

function ProviderMark({
  providerId,
  size = 15,
  className,
}: {
  readonly providerId: UpstreamProviderId;
  readonly size?: number;
  readonly className?: string;
}) {
  const brandKey = PROVIDER_BRAND_KEY_MAP[providerId];
  if (brandKey) {
    return <BrandIcon brandKey={brandKey} size={size} className={className} />;
  }
  const customPath = CUSTOM_PROVIDER_SVG_PATHS[providerId];
  if (customPath) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={cn('shrink-0', className)}
      >
        <path fill="currentColor" fillRule={customPath.fillRule} d={customPath.d} />
      </svg>
    );
  }
  return <BrandIcon brandKey="openrouter" size={size} className={className} />;
}

interface ComplianceItem {
  readonly title: string;
  readonly body: string;
  readonly checkbox: string;
}

interface KeysUiStrings {
  readonly heroSignedOutSummary: string;
  readonly activeKeysUnit: string;
  readonly freeSourcesUnit: string;
  readonly newApiKey: string;
  readonly copyBaseUrl: string;
  readonly baseUrlLabel: string;
  readonly noCardTag: string;
  readonly oneClickDescPrefix: string;
  readonly oneClickDescSuffix: string;
  readonly orDivider: string;
  readonly emailAria: string;
  readonly previewTag: string;
  readonly magicLinkSentPrefix: string;
  readonly magicLinkExpires: string;
  readonly localPreviewSession: string;
  readonly connectedNotice: string;
  readonly cancelledNotice: string;
  readonly oauthGenericError: string;
  readonly tabKeys: string;
  readonly tabSources: string;
  readonly autoMintedHeadline: string;
  readonly createdKeyHeadline: string;
  readonly dismiss: string;
  readonly copyKey: string;
  readonly openConnectGuide: string;
  readonly keyLabelPlaceholder: string;
  readonly createKeyBtn: string;
  readonly zdrToggleShort: string;
  readonly verifiedBadge: string;
  readonly verifyReceipt: string;
  readonly details: string;
  readonly gatewayReady: string;
  readonly connectSourceFirst: string;
  readonly quickPasteHint: string;
  readonly vaultModeShort: string;
  readonly statelessModeShort: string;
  readonly statelessDescPrefix: string;
  readonly statelessDescSuffix: string;
  readonly connectVerb: string;
  readonly reconnectVerb: string;
  readonly backupKey: string;
  readonly filterAll: string;
  readonly filterConnected: string;
  readonly filterDaily: string;
  readonly filterSpecialist: string;
  readonly filterOptIn: string;
  readonly filterMedia: string;
  readonly slotsUnit: string;
  readonly addKeyInline: string;
  readonly keySingular: string;
  readonly keyPlural: string;
  readonly modelSingular: string;
  readonly modelPlural: string;
  readonly getFreeKey: string;
  readonly testBtn: string;
  readonly testingBtn: string;
  readonly saveBtn: string;
  readonly savingBtn: string;
  readonly addSlotPlaceholder: string;
  readonly noConnectedByok: string;
  readonly showAllSources: string;
  readonly expiredReconnect: string;
  readonly expiresInDays: string;
  readonly expiresInHours: string;
  readonly testingEndpoint: string;
  readonly keyAuthenticated: string;
  readonly validationFailed: string;
  readonly networkErrorTest: string;
  readonly networkErrorSave: string;
  readonly saveFailed: string;
  readonly savedSlotMsg: string;
  readonly savedQuickMsg: string;
  readonly confirmComplianceFirst: string;
  readonly errGithubNotConfigured: string;
  readonly errGithubNotConfiguredLocal: string;
  readonly errGithubFailed: string;
  readonly errDbNotConfigured: string;
  readonly errDbNotConfiguredLocal: string;
  readonly errMagicLinkFailed: string;
  readonly errMagicLinkRequest: string;
  readonly errMintGeneric: string;
  readonly errMintNetwork: string;
  readonly errPingFailed: string;
  readonly errPingNetwork: string;
  readonly oauthErrors: Readonly<Record<string, string>>;
  readonly compliance: Partial<Record<UpstreamProviderId, ComplianceItem>>;
}

const KEYS_UI_STRINGS: Readonly<Record<Locale, KeysUiStrings>> = {
  en: {
    heroSignedOutSummary: 'One key · {models} verified models · {providers} free sources',
    activeKeysUnit: 'Active Keys',
    freeSourcesUnit: 'Free Sources',
    newApiKey: 'New API Key',
    copyBaseUrl: 'Copy Base URL',
    baseUrlLabel: 'Base URL',
    noCardTag: '$0 · No card',
    oneClickDescPrefix: 'One click creates your account and free',
    oneClickDescSuffix: 'key.',
    orDivider: 'or',
    emailAria: 'Developer email',
    previewTag: '(Preview)',
    magicLinkSentPrefix: 'Sign-in link sent to',
    magicLinkExpires: 'Expires in 10 minutes.',
    localPreviewSession: 'Enter Local Preview Session',
    connectedNotice: '{provider} connected.',
    cancelledNotice: '{provider} sign-in was cancelled.',
    oauthGenericError: 'Sign-in could not complete ({code}).',
    tabKeys: 'Wireseal Keys',
    tabSources: 'Free Sources',
    autoMintedHeadline: 'Your free API key is ready — copy it now',
    createdKeyHeadline: 'API key created — copy it once (pre-filled in Connect)',
    dismiss: 'Dismiss',
    copyKey: 'Copy Key',
    openConnectGuide: 'Open Connect Guide',
    keyLabelPlaceholder: 'Key label (e.g. Cursor, Claude Code)',
    createKeyBtn: 'Create Key',
    zdrToggleShort: 'ZDR-Only',
    verifiedBadge: 'Verified',
    verifyReceipt: 'Verify receipt',
    details: 'Details',
    gatewayReady: 'Ready · {count} free sources connected.',
    connectSourceFirst: 'Connect at least 1 free source first',
    quickPasteHint: 'Paste any free API key — auto-detects provider',
    vaultModeShort: 'Vault',
    statelessModeShort: 'Stateless Header',
    statelessDescPrefix: 'Pass any provider key in',
    statelessDescSuffix: 'per request without saving it.',
    connectVerb: 'Connect',
    reconnectVerb: 'Reconnect',
    backupKey: '+ Backup key',
    filterAll: 'All',
    filterConnected: 'Connected',
    filterDaily: 'Daily Cloud',
    filterSpecialist: 'Specialist',
    filterOptIn: 'Opt-In',
    filterMedia: 'Audio Media',
    slotsUnit: 'slots',
    addKeyInline: '+ Add key',
    keySingular: 'key',
    keyPlural: 'keys',
    modelSingular: 'model',
    modelPlural: 'models',
    getFreeKey: 'Get free key',
    testBtn: 'Test',
    testingBtn: 'Testing...',
    saveBtn: 'Save',
    savingBtn: 'Saving...',
    addSlotPlaceholder: 'Add {label} ({hint})',
    noConnectedByok: 'No BYOK sources connected yet.',
    showAllSources: 'Show all sources',
    expiredReconnect: 'Expired · Reconnect',
    expiresInDays: 'Expires in {n}d',
    expiresInHours: 'Expires in {n}h',
    testingEndpoint: 'Testing against auth-enforcing endpoint...',
    keyAuthenticated: 'Key authenticated live.',
    validationFailed: 'Validation failed (HTTP {status}).',
    networkErrorTest: 'Network error while testing credential.',
    networkErrorSave: 'Network error while encrypting credential.',
    saveFailed: 'Failed to encrypt & save credential.',
    savedSlotMsg: 'Saved slot "{label}" encrypted with AES-256-GCM (429 rotation enabled).',
    savedQuickMsg: 'Saved {provider} ({label}) encrypted with AES-256-GCM.',
    confirmComplianceFirst: 'Please confirm the provider compliance attestation before saving.',
    errGithubNotConfigured: 'GitHub OAuth credentials are not configured in this environment.',
    errGithubNotConfiguredLocal:
      'GitHub OAuth credentials are not configured here. Use Local Preview Session below.',
    errGithubFailed: 'Unable to initiate GitHub OAuth flow.',
    errDbNotConfigured: 'Email sign-in is unavailable because DATABASE_URL is not configured.',
    errDbNotConfiguredLocal:
      'DATABASE_URL is not configured here. Use Local Preview Session below.',
    errMagicLinkFailed: 'Could not send magic link.',
    errMagicLinkRequest: 'Failed to request email magic link.',
    errMintGeneric: 'Could not create key (HTTP {status}).',
    errMintNetwork: 'Network error while creating API key.',
    errPingFailed: 'Live Gateway test ping failed (HTTP {status}).',
    errPingNetwork: 'Network error while executing live Gateway test ping.',
    oauthErrors: {
      auth_required: 'Session verification expired. Please try 1-click sign-in again.',
      session_failed: 'Could not start your Wireseal session right now. Please try again.',
      state_mismatch: 'OAuth security state check failed or expired. Please try connecting again.',
      vault_unavailable:
        'Encrypted vault unavailable: WIRESEAL_BYOK_MASTER_KEY must be configured on the server.',
      account_already_linked:
        'This provider account is already linked to another Wireseal account. Sign out and sign in with that provider directly, or use a different account.',
      missing_code: 'Provider did not return an authorization code. Please retry.',
      exchange_failed: 'Could not complete server-side OAuth token exchange. Please try again.',
      invalid_token: 'Provider returned an empty credential. Please retry.',
    },
    compliance: {
      'google-ai-studio': {
        title: 'Google AI Studio Free Tier Notice',
        body: 'Forwarded via header-only x-goog-api-key (never in URL). Subject to regional eligibility and Google free-tier prompt training terms.',
        checkbox: 'I confirm regional eligibility and Google AI Studio free-tier terms.',
      },
      'nvidia-nim': {
        title: 'NVIDIA NIM Non-Commercial Attestation',
        body: 'NVIDIA API Trial credits are licensed for non-commercial development, research, and prototyping only (de-identified logs may improve NIM).',
        checkbox: 'I attest this NVIDIA NIM key is used strictly for non-commercial development.',
      },
      cohere: {
        title: 'Cohere Trial Non-Commercial Attestation',
        body: 'Cohere Trial keys (20 RPM / 1,000 req/mo, zero card) are licensed strictly for non-commercial evaluation, research, and prototyping.',
        checkbox: 'I attest this Cohere Trial key is used strictly for non-commercial development.',
      },
      freeinference: {
        title: 'Harvard FreeInference Research Notice',
        body: 'Hosted by Harvard SEAS MadSys Lab for academic research. Requests may be logged for research analysis — never send sensitive PII or secrets.',
        checkbox: 'I acknowledge Harvard FreeInference research logging terms and will not send private PII.',
      },
      'amd-token-factory': {
        title: 'AMD Token Factory Regional Opt-In',
        body: 'Routes to developer.amd.com.cn/radeon (no training, daily ROCm points resetting 00:00 CST) using your AMD developer SSO token.',
        checkbox: 'I opt in to AMD Token Factory regional routing and confirm account eligibility.',
      },
      elevenlabs: {
        title: 'ElevenLabs Free Tier Attestation',
        body: 'ElevenLabs Free tier (10,000 credits/mo on eleven_v3, zero card) is licensed for non-commercial development and prototyping.',
        checkbox: 'I attest this ElevenLabs free key is used for non-commercial development.',
      },
      cartesia: {
        title: 'Cartesia Sonic Free Tier Attestation',
        body: 'Cartesia Sonic 3.6 Free tier (20,000 credits/mo, zero card) is licensed for non-commercial voice-agent prototyping.',
        checkbox: 'I attest this Cartesia free key is used for non-commercial development.',
      },
      modelscope: {
        title: 'ModelScope Regional CN KYC Notice',
        body: 'ModelScope Inference routes to api-inference.modelscope.cn (2,000 req/d) and requires an Alibaba/ModelScope verified account.',
        checkbox: 'I opt in to ModelScope CN regional routing and confirm account eligibility.',
      },
    },
  },
  fa: {
    heroSignedOutSummary: 'یک کلید · {models} مدل تأییدشده · {providers} منبع رایگان',
    activeKeysUnit: 'کلید فعال',
    freeSourcesUnit: 'منبع رایگان',
    newApiKey: 'کلید API جدید',
    copyBaseUrl: 'کپی نشانی پایه',
    baseUrlLabel: 'نشانی پایه',
    noCardTag: 'رایگان · بدون کارت',
    oneClickDescPrefix: 'با یک کلیک حساب شما و کلید رایگان',
    oneClickDescSuffix: 'ساخته می‌شود.',
    orDivider: 'یا',
    emailAria: 'ایمیل توسعه‌دهنده',
    previewTag: '(پیش‌نمایش)',
    magicLinkSentPrefix: 'لینک ورود به نشانی زیر ارسال شد:',
    magicLinkExpires: 'تا ۱۰ دقیقه معتبر است.',
    localPreviewSession: 'ورود به نشست پیش‌نمایش محلی',
    connectedNotice: '{provider} متصل شد.',
    cancelledNotice: 'ورود با {provider} لغو شد.',
    oauthGenericError: 'ورود کامل نشد ({code}).',
    tabKeys: 'کلیدهای Wireseal',
    tabSources: 'منابع رایگان',
    autoMintedHeadline: 'کلید رایگان شما آماده است — همین حالا کپی کنید',
    createdKeyHeadline: 'کلید ساخته شد — یک‌بار کپی کنید (در بخش اتصال آماده است)',
    dismiss: 'بستن',
    copyKey: 'کپی کلید',
    openConnectGuide: 'باز کردن راهنمای اتصال',
    keyLabelPlaceholder: 'نام کلید (مثلاً Cursor، Claude Code)',
    createKeyBtn: 'ساخت کلید',
    zdrToggleShort: 'فقط ZDR',
    verifiedBadge: 'تأییدشده',
    verifyReceipt: 'بررسی رسید',
    details: 'جزئیات',
    gatewayReady: 'آماده · {count} منبع رایگان متصل است.',
    connectSourceFirst: 'ابتدا حداقل یک منبع رایگان متصل کنید',
    quickPasteHint: 'کلید رایگان هر سرویس‌دهنده را جای‌گذاری کنید — تشخیص خودکار',
    vaultModeShort: 'گاوصندوق',
    statelessModeShort: 'هدر بدون ذخیره',
    statelessDescPrefix: 'کلید هر سرویس‌دهنده را بدون ذخیره در هدر',
    statelessDescSuffix: 'در هر درخواست ارسال کنید.',
    connectVerb: 'اتصال',
    reconnectVerb: 'اتصال مجدد',
    backupKey: '+ کلید پشتیبان',
    filterAll: 'همه',
    filterConnected: 'متصل',
    filterDaily: 'ابری روزانه',
    filterSpecialist: 'تخصصی',
    filterOptIn: 'اختیاری/پژوهشی',
    filterMedia: 'صوت و رسانه',
    slotsUnit: 'جایگاه',
    addKeyInline: '+ افزودن کلید',
    keySingular: 'کلید',
    keyPlural: 'کلید',
    modelSingular: 'مدل',
    modelPlural: 'مدل',
    getFreeKey: 'دریافت کلید رایگان',
    testBtn: 'تست',
    testingBtn: 'در حال تست...',
    saveBtn: 'ذخیره',
    savingBtn: 'در حال ذخیره...',
    addSlotPlaceholder: 'افزودن {label} ({hint})',
    noConnectedByok: 'هنوز هیچ منبع BYOK متصل نشده است.',
    showAllSources: 'نمایش همه منابع',
    expiredReconnect: 'منقضی · اتصال مجدد',
    expiresInDays: 'انقضا تا {n} روز',
    expiresInHours: 'انقضا تا {n} ساعت',
    testingEndpoint: 'در حال بررسی اعتبار کلید در نقطه پایانی...',
    keyAuthenticated: 'کلید به‌صورت زنده تأیید شد.',
    validationFailed: 'اعتبارسنجی ناموفق بود (HTTP {status}).',
    networkErrorTest: 'خطای شبکه هنگام تست کلید.',
    networkErrorSave: 'خطای شبکه هنگام رمزنگاری کلید.',
    saveFailed: 'ذخیره و رمزنگاری کلید ناموفق بود.',
    savedSlotMsg: 'جایگاه «{label}» با رمزنگاری AES-256-GCM ذخیره شد (چرخش خودکار ۴۲۹ فعال است).',
    savedQuickMsg: 'کلید {provider} ({label}) با رمزنگاری AES-256-GCM ذخیره شد.',
    confirmComplianceFirst: 'لطفاً پیش از ذخیره، تأییدیه شرایط استفاده سرویس‌دهنده را تیک بزنید.',
    errGithubNotConfigured: 'تنظیمات GitHub OAuth در این محیط پیکربندی نشده است.',
    errGithubNotConfiguredLocal:
      'GitHub OAuth در این محیط فعال نیست. از نشست پیش‌نمایش محلی در پایین استفاده کنید.',
    errGithubFailed: 'شروع فرآیند ورود با گیت‌هاب ناموفق بود.',
    errDbNotConfigured: 'ورود ایمیلی در دسترس نیست زیرا DATABASE_URL پیکربندی نشده است.',
    errDbNotConfiguredLocal:
      'DATABASE_URL پیکربندی نشده است. از نشست پیش‌نمایش محلی در پایین استفاده کنید.',
    errMagicLinkFailed: 'ارسال لینک ورود ایمیلی ناموفق بود.',
    errMagicLinkRequest: 'درخواست لینک ورود ایمیلی با خطا مواجه شد.',
    errMintGeneric: 'ساخت کلید ناموفق بود (HTTP {status}).',
    errMintNetwork: 'خطای شبکه هنگام ساخت کلید API.',
    errPingFailed: 'پینگ زنده درگاه ناموفق بود (HTTP {status}).',
    errPingNetwork: 'خطای شبکه هنگام اجرای پینگ زنده درگاه.',
    oauthErrors: {
      auth_required: 'نشست تأیید منقضی شد. لطفاً دوباره ورود یک‌کلیکی را امتحان کنید.',
      session_failed: 'امکان شروع نشست Wireseal وجود نداشت. لطفاً دوباره تلاش کنید.',
      state_mismatch: 'بررسی امنیتی OAuth منقضی یا نامعتبر شد. لطفاً دوباره متصل شوید.',
      vault_unavailable:
        'گاوصندوق رمزنگاری در دسترس نیست: WIRESEAL_BYOK_MASTER_KEY باید روی سرور تنظیم شود.',
      account_already_linked:
        'این حساب سرویس‌دهنده قبلاً به حساب Wireseal دیگری متصل شده است. خارج شوید و مستقیم با آن وارد شوید یا از حساب دیگری استفاده کنید.',
      missing_code: 'سرویس‌دهنده کد مجوز برنگرداند. لطفاً دوباره تلاش کنید.',
      exchange_failed: 'تبدیل توکن OAuth در سرور ناموفق بود. لطفاً دوباره تلاش کنید.',
      invalid_token: 'سرویس‌دهنده کلید خالی برگرداند. لطفاً دوباره تلاش کنید.',
    },
    compliance: {
      'google-ai-studio': {
        title: 'نکته پلن رایگان Google AI Studio',
        body: 'کلید فقط از طریق هدر x-goog-api-key ارسال می‌شود (هرگز در URL). مشمول محدودیت منطقه‌ای و شرایط پلن رایگان گوگل است.',
        checkbox: 'واجد شرایط بودن منطقه‌ای و قوانین پلن رایگان Google AI Studio را تأیید می‌کنم.',
      },
      'nvidia-nim': {
        title: 'تأییدیه استفاده غیرتجاری NVIDIA NIM',
        body: 'اعتبار آزمایشی NVIDIA NIM صرفاً برای توسعه غیرتجاری، پژوهش و نمونه‌سازی مجاز است.',
        checkbox: 'تأیید می‌کنم این کلید NVIDIA NIM صرفاً برای توسعه غیرتجاری استفاده می‌شود.',
      },
      cohere: {
        title: 'تأییدیه استفاده غیرتجاری Cohere Trial',
        body: 'کلید آزمایشی Cohere (۲۰ درخواست/دقیقه و ۱٬۰۰۰ درخواست/ماه، بدون کارت) صرفاً برای ارزیابی و پژوهش غیرتجاری است.',
        checkbox: 'تأیید می‌کنم این کلید Cohere Trial صرفاً برای توسعه غیرتجاری استفاده می‌شود.',
      },
      freeinference: {
        title: 'اطلاعیه پژوهشی Harvard FreeInference',
        body: 'توسط آزمایشگاه MadSys دانشگاه هاروارد برای پژوهش دانشگاهی میزبانی می‌شود و درخواست‌ها ممکن است برای تحلیل پژوهشی ثبت شوند (اطلاعات حساس یا محرمانه ارسال نکنید).',
        checkbox: 'شرایط ثبت پژوهشی Harvard FreeInference را می‌پذیرم و داده خصوصی حساس ارسال نمی‌کنم.',
      },
      'amd-token-factory': {
        title: 'تأییدیه منطقه‌ای AMD Token Factory',
        body: 'درخواست‌ها به developer.amd.com.cn/radeon (بدون آموزش روی داده، امتیاز روزانه ROCm با بازنشانی 00:00 CST) هدایت می‌شوند.',
        checkbox: 'مسیریابی منطقه‌ای AMD Token Factory را می‌پذیرم و واجد شرایط بودن حساب را تأیید می‌کنم.',
      },
      elevenlabs: {
        title: 'تأییدیه پلن رایگان ElevenLabs',
        body: 'پلن رایگان ElevenLabs (۱۰٬۰۰۰ اعتبار ماهانه روی eleven_v3، بدون کارت) برای توسعه و نمونه‌سازی غیرتجاری است.',
        checkbox: 'تأیید می‌کنم این کلید رایگان ElevenLabs برای توسعه غیرتجاری استفاده می‌شود.',
      },
      cartesia: {
        title: 'تأییدیه پلن رایگان Cartesia Sonic',
        body: 'پلن رایگان Cartesia Sonic 3.6 (۲۰٬۰۰۰ اعتبار ماهانه، بدون کارت) برای نمونه‌سازی غیرتجاری عامل صوتی است.',
        checkbox: 'تأیید می‌کنم این کلید رایگان Cartesia برای توسعه غیرتجاری استفاده می‌شود.',
      },
      modelscope: {
        title: 'اطلاعیه منطقه‌ای ModelScope (چین)',
        body: 'درخواست‌های ModelScope به api-inference.modelscope.cn (۲٬۰۰۰ درخواست/روز) هدایت می‌شوند و نیاز به حساب تأییدشده Alibaba/ModelScope دارند.',
        checkbox: 'مسیریابی منطقه‌ای ModelScope را می‌پذیرم و واجد شرایط بودن حساب را تأیید می‌کنم.',
      },
    },
  },
  zh: {
    heroSignedOutSummary: '一把密钥 · {models} 个验证模型 · {providers} 个免费来源',
    activeKeysUnit: '个活跃密钥',
    freeSourcesUnit: '个免费来源',
    newApiKey: '新建 API 密钥',
    copyBaseUrl: '复制 Base URL',
    baseUrlLabel: 'Base URL',
    noCardTag: '$0 · 免绑卡',
    oneClickDescPrefix: '一键创建账户并签发免费',
    oneClickDescSuffix: '密钥。',
    orDivider: '或',
    emailAria: '开发者邮箱',
    previewTag: '(预览)',
    magicLinkSentPrefix: '登录链接已发送至',
    magicLinkExpires: '10 分钟内有效。',
    localPreviewSession: '进入本地预览会话',
    connectedNotice: '{provider} 已连接。',
    cancelledNotice: '已取消 {provider} 登录。',
    oauthGenericError: '登录未能完成 ({code})。',
    tabKeys: 'Wireseal 密钥',
    tabSources: '免费来源',
    autoMintedHeadline: '你的免费 API 密钥已就绪 — 请立即复制',
    createdKeyHeadline: '密钥已创建 — 仅显示一次（已自动填入接入指南）',
    dismiss: '关闭',
    copyKey: '复制密钥',
    openConnectGuide: '打开接入指南',
    keyLabelPlaceholder: '密钥标签（如 Cursor、Claude Code）',
    createKeyBtn: '创建密钥',
    zdrToggleShort: '仅限 ZDR',
    verifiedBadge: '已验证',
    verifyReceipt: '验证回执',
    details: '详情',
    gatewayReady: '就绪 · 已连接 {count} 个免费来源。',
    connectSourceFirst: '请先连接至少 1 个免费来源',
    quickPasteHint: '粘贴任意免费 API 密钥 — 自动识别供应商',
    vaultModeShort: '保险库',
    statelessModeShort: '无状态请求头',
    statelessDescPrefix: '每次请求通过',
    statelessDescSuffix: '传入供应商密钥，无需保存。',
    connectVerb: '连接',
    reconnectVerb: '重新连接',
    backupKey: '+ 备用密钥',
    filterAll: '全部',
    filterConnected: '已连接',
    filterDaily: '每日云池',
    filterSpecialist: '社区专池',
    filterOptIn: '可选/研究',
    filterMedia: '音频媒体',
    slotsUnit: '个槽位',
    addKeyInline: '+ 添加密钥',
    keySingular: '个密钥',
    keyPlural: '个密钥',
    modelSingular: '个模型',
    modelPlural: '个模型',
    getFreeKey: '获取免费密钥',
    testBtn: '测试',
    testingBtn: '测试中...',
    saveBtn: '保存',
    savingBtn: '保存中...',
    addSlotPlaceholder: '添加 {label} ({hint})',
    noConnectedByok: '尚未连接任何 BYOK 来源。',
    showAllSources: '显示全部来源',
    expiredReconnect: '已过期 · 重新连接',
    expiresInDays: '{n} 天后过期',
    expiresInHours: '{n} 小时后过期',
    testingEndpoint: '正在向鉴权端点验证密钥...',
    keyAuthenticated: '密钥实时认证通过。',
    validationFailed: '验证失败 (HTTP {status})。',
    networkErrorTest: '测试密钥时发生网络错误。',
    networkErrorSave: '加密保存密钥时发生网络错误。',
    saveFailed: '加密并保存凭证失败。',
    savedSlotMsg: '已使用 AES-256-GCM 加密保存槽位「{label}」（已启用 429 轮询）。',
    savedQuickMsg: '已加密保存 {provider} ({label})。',
    confirmComplianceFirst: '保存前请先勾选供应商合规声明。',
    errGithubNotConfigured: '当前环境未配置 GitHub OAuth 凭证。',
    errGithubNotConfiguredLocal: '当前环境未配置 GitHub OAuth，请使用下方本地预览会话。',
    errGithubFailed: '无法发起 GitHub OAuth 登录流程。',
    errDbNotConfigured: '未配置 DATABASE_URL，暂不可用邮箱登录。',
    errDbNotConfiguredLocal: '未配置 DATABASE_URL，请使用下方本地预览会话。',
    errMagicLinkFailed: '无法发送登录链接。',
    errMagicLinkRequest: '请求邮箱登录链接失败。',
    errMintGeneric: '创建密钥失败 (HTTP {status})。',
    errMintNetwork: '创建 API 密钥时发生网络错误。',
    errPingFailed: '网关实时连通测试失败 (HTTP {status})。',
    errPingNetwork: '执行网关实时测试时发生网络错误。',
    oauthErrors: {
      auth_required: '会话验证已过期，请重试一键登录。',
      session_failed: '暂时无法启动 Wireseal 会话，请重试。',
      state_mismatch: 'OAuth 安全校验失败或已过期，请重新连接。',
      vault_unavailable: '加密保险库不可用：服务端必须配置 WIRESEAL_BYOK_MASTER_KEY。',
      account_already_linked:
        '该供应商账号已绑定至其他 Wireseal 账号。请退出后直接使用该供应商登录，或换用其他账号。',
      missing_code: '供应商未返回授权码，请重试。',
      exchange_failed: '无法完成服务端 OAuth 令牌交换，请重试。',
      invalid_token: '供应商返回了空凭证，请重试。',
    },
    compliance: {
      'google-ai-studio': {
        title: 'Google AI Studio 免费层提示',
        body: '仅通过 x-goog-api-key 请求头转发（绝不出现在 URL 中），需遵守地区资格与 Google 免费层条款。',
        checkbox: '我确认符合地区资格并同意 Google AI Studio 免费层条款。',
      },
      'nvidia-nim': {
        title: 'NVIDIA NIM 非商业用途声明',
        body: 'NVIDIA API 试用额度仅限非商业开发、研究与原型验证使用。',
        checkbox: '我声明此 NVIDIA NIM 密钥仅用于非商业开发。',
      },
      cohere: {
        title: 'Cohere Trial 非商业用途声明',
        body: 'Cohere Trial 密钥（20 RPM / 1,000 次/月，免绑卡）仅限非商业评估与研究。',
        checkbox: '我声明此 Cohere Trial 密钥仅用于非商业开发。',
      },
      freeinference: {
        title: 'Harvard FreeInference 学术研究提示',
        body: '由哈佛 SEAS MadSys 实验室托管用于学术研究，请求可能被记录用于科研分析（请勿发送敏感个人隐私或机密数据）。',
        checkbox: '我知晓 Harvard FreeInference 的科研日志条款且不会发送敏感隐私数据。',
      },
      'amd-token-factory': {
        title: 'AMD Token Factory 区域路由声明',
        body: '路由至 developer.amd.com.cn/radeon（不用于模型训练，每日 00:00 CST 重置 ROCm 积分），需使用 AMD 开发者账号令牌。',
        checkbox: '我选择开启 AMD Token Factory 区域路由并确认账号资格。',
      },
      elevenlabs: {
        title: 'ElevenLabs 免费层声明',
        body: 'ElevenLabs 免费层（eleven_v3 每月 10,000 额度，免绑卡）仅限非商业开发与原型测试。',
        checkbox: '我声明此 ElevenLabs 免费密钥用于非商业开发。',
      },
      cartesia: {
        title: 'Cartesia Sonic 免费层声明',
        body: 'Cartesia Sonic 3.6 免费层（每月 20,000 额度，免绑卡）仅限非商业语音代理原型。',
        checkbox: '我声明此 Cartesia 免费密钥用于非商业开发。',
      },
      modelscope: {
        title: 'ModelScope 中国区实名路由提示',
        body: 'ModelScope 推理路由至 api-inference.modelscope.cn（每日 2,000 次），需要阿里云/魔搭实名账号。',
        checkbox: '我选择开启 ModelScope 中国区路由并确认账号资格。',
      },
    },
  },
  es: {
    heroSignedOutSummary: 'Una clave · {models} modelos verificados · {providers} fuentes gratis',
    activeKeysUnit: 'Claves Activas',
    freeSourcesUnit: 'Fuentes Gratis',
    newApiKey: 'Nueva Clave API',
    copyBaseUrl: 'Copiar Base URL',
    baseUrlLabel: 'Base URL',
    noCardTag: '$0 · Sin tarjeta',
    oneClickDescPrefix: 'Un clic crea tu cuenta y clave gratis',
    oneClickDescSuffix: '',
    orDivider: 'o',
    emailAria: 'Correo de desarrollador',
    previewTag: '(Vista previa)',
    magicLinkSentPrefix: 'Enlace enviado a',
    magicLinkExpires: 'Expira en 10 minutos.',
    localPreviewSession: 'Entrar en sesión local de vista previa',
    connectedNotice: '{provider} conectado.',
    cancelledNotice: 'Inicio de sesión con {provider} cancelado.',
    oauthGenericError: 'No se pudo completar el inicio de sesión ({code}).',
    tabKeys: 'Claves Wireseal',
    tabSources: 'Fuentes Gratis',
    autoMintedHeadline: 'Tu clave API gratis está lista — cópiala ahora',
    createdKeyHeadline: 'Clave API creada — cópiala una vez (prellenada en Conectar)',
    dismiss: 'Cerrar',
    copyKey: 'Copiar clave',
    openConnectGuide: 'Abrir guía de conexión',
    keyLabelPlaceholder: 'Etiqueta (ej. Cursor, Claude Code)',
    createKeyBtn: 'Crear clave',
    zdrToggleShort: 'Solo ZDR',
    verifiedBadge: 'Verificado',
    verifyReceipt: 'Verificar recibo',
    details: 'Detalles',
    gatewayReady: 'Listo · {count} fuentes gratis conectadas.',
    connectSourceFirst: 'Conecta al menos 1 fuente gratis primero',
    quickPasteHint: 'Pega cualquier clave API gratis — detecta el proveedor',
    vaultModeShort: 'Bóveda',
    statelessModeShort: 'Cabecera sin estado',
    statelessDescPrefix: 'Envía cualquier clave de proveedor en',
    statelessDescSuffix: 'en cada petición sin guardarla.',
    connectVerb: 'Conectar',
    reconnectVerb: 'Reconectar',
    backupKey: '+ Clave de respaldo',
    filterAll: 'Todas',
    filterConnected: 'Conectadas',
    filterDaily: 'Nube Diaria',
    filterSpecialist: 'Especialistas',
    filterOptIn: 'Opt-In',
    filterMedia: 'Audio Media',
    slotsUnit: 'ranuras',
    addKeyInline: '+ Añadir clave',
    keySingular: 'clave',
    keyPlural: 'claves',
    modelSingular: 'modelo',
    modelPlural: 'modelos',
    getFreeKey: 'Obtener clave gratis',
    testBtn: 'Probar',
    testingBtn: 'Probando...',
    saveBtn: 'Guardar',
    savingBtn: 'Guardando...',
    addSlotPlaceholder: 'Añadir {label} ({hint})',
    noConnectedByok: 'Aún no hay fuentes BYOK conectadas.',
    showAllSources: 'Mostrar todas las fuentes',
    expiredReconnect: 'Expirado · Reconectar',
    expiresInDays: 'Expira en {n}d',
    expiresInHours: 'Expira en {n}h',
    testingEndpoint: 'Probando contra el endpoint autenticado...',
    keyAuthenticated: 'Clave autenticada en vivo.',
    validationFailed: 'Validación fallida (HTTP {status}).',
    networkErrorTest: 'Error de red al probar la credencial.',
    networkErrorSave: 'Error de red al cifrar la credencial.',
    saveFailed: 'No se pudo cifrar y guardar la credencial.',
    savedSlotMsg: 'Ranura "{label}" guardada con AES-256-GCM (rotación 429 activa).',
    savedQuickMsg: '{provider} ({label}) guardado con AES-256-GCM.',
    confirmComplianceFirst: 'Confirma la declaración del proveedor antes de guardar.',
    errGithubNotConfigured: 'GitHub OAuth no está configurado en este entorno.',
    errGithubNotConfiguredLocal:
      'GitHub OAuth no está configurado aquí. Usa la sesión local de vista previa abajo.',
    errGithubFailed: 'No se pudo iniciar GitHub OAuth.',
    errDbNotConfigured: 'Inicio por correo no disponible porque DATABASE_URL no está configurado.',
    errDbNotConfiguredLocal:
      'DATABASE_URL no está configurado aquí. Usa la sesión local de vista previa abajo.',
    errMagicLinkFailed: 'No se pudo enviar el enlace mágico.',
    errMagicLinkRequest: 'Error al solicitar enlace por correo.',
    errMintGeneric: 'No se pudo crear la clave (HTTP {status}).',
    errMintNetwork: 'Error de red al crear la clave API.',
    errPingFailed: 'Falló el ping al Gateway (HTTP {status}).',
    errPingNetwork: 'Error de red al ejecutar el ping en vivo.',
    oauthErrors: {
      auth_required: 'La verificación de sesión expiró. Reintenta el inicio en 1 clic.',
      session_failed: 'No se pudo iniciar tu sesión de Wireseal ahora. Intenta de nuevo.',
      state_mismatch: 'La verificación de estado OAuth falló o expiró. Intenta conectar de nuevo.',
      vault_unavailable:
        'Bóveda cifrada no disponible: WIRESEAL_BYOK_MASTER_KEY debe configurarse en el servidor.',
      account_already_linked:
        'Esta cuenta de proveedor ya está vinculada a otra cuenta Wireseal. Cierra sesión e inicia con ese proveedor o usa otra cuenta.',
      missing_code: 'El proveedor no devolvió un código de autorización. Reintenta.',
      exchange_failed: 'No se pudo completar el intercambio OAuth en servidor. Reintenta.',
      invalid_token: 'El proveedor devolvió una credencial vacía. Reintenta.',
    },
    compliance: {
      'google-ai-studio': {
        title: 'Aviso Nivel Gratis de Google AI Studio',
        body: 'Se reenvía solo por cabecera x-goog-api-key (nunca en URL). Sujeto a elegibilidad regional y términos gratuitos de Google.',
        checkbox: 'Confirmo elegibilidad regional y los términos gratuitos de Google AI Studio.',
      },
      'nvidia-nim': {
        title: 'Declaración No Comercial NVIDIA NIM',
        body: 'Los créditos de prueba NVIDIA NIM son solo para desarrollo, investigación y prototipado no comercial.',
        checkbox: 'Declaro que esta clave NVIDIA NIM se usa solo para desarrollo no comercial.',
      },
      cohere: {
        title: 'Declaración No Comercial Cohere Trial',
        body: 'Las claves Cohere Trial (20 RPM / 1,000 pet./mes, sin tarjeta) son solo para evaluación e investigación no comercial.',
        checkbox: 'Declaro que esta clave Cohere Trial se usa solo para desarrollo no comercial.',
      },
      freeinference: {
        title: 'Aviso de Investigación Harvard FreeInference',
        body: 'Alojado por Harvard SEAS MadSys Lab para investigación académica. Las peticiones pueden registrarse para análisis (no envíes PII ni secretos).',
        checkbox: 'Acepto el registro académico de Harvard FreeInference y no enviaré datos sensibles.',
      },
      'amd-token-factory': {
        title: 'Opt-In Regional AMD Token Factory',
        body: 'Enruta a developer.amd.com.cn/radeon (sin entrenamiento, puntos ROCm diarios reiniciados 00:00 CST) con token de desarrollador AMD.',
        checkbox: 'Acepto el enrutamiento regional de AMD Token Factory y confirmo elegibilidad.',
      },
      elevenlabs: {
        title: 'Declaración Nivel Gratis ElevenLabs',
        body: 'El nivel gratis de ElevenLabs (10,000 créditos/mes en eleven_v3, sin tarjeta) es para desarrollo y prototipado no comercial.',
        checkbox: 'Declaro que esta clave gratis de ElevenLabs es para desarrollo no comercial.',
      },
      cartesia: {
        title: 'Declaración Nivel Gratis Cartesia Sonic',
        body: 'El nivel gratis Cartesia Sonic 3.6 (20,000 créditos/mes, sin tarjeta) es para prototipado no comercial de voz.',
        checkbox: 'Declaro que esta clave gratis de Cartesia es para desarrollo no comercial.',
      },
      modelscope: {
        title: 'Aviso Regional CN KYC de ModelScope',
        body: 'ModelScope enruta a api-inference.modelscope.cn (2,000 pet./día) y requiere una cuenta verificada de Alibaba/ModelScope.',
        checkbox: 'Acepto el enrutamiento regional CN de ModelScope y confirmo elegibilidad.',
      },
    },
  },
};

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
  const ui = KEYS_UI_STRINGS[locale];
  const { data: session, isPending: sessionPending } = useSession();
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const tabParam = searchParams.get('tab')?.trim() ?? null;
  const connectedParam = searchParams.get('connected')?.trim() ?? null;
  const cancelledParam = searchParams.get('oauth_cancelled')?.trim() ?? null;
  const oauthErrorParam = searchParams.get('oauth_error')?.trim() ?? null;
  const noticeParam = searchParams.get('notice')?.trim() ?? null;
  const focusedProviderParam = searchParams.get('provider')?.trim() ?? null;
  const autoKeyParam = searchParams.get('auto_key')?.trim() ?? null;
  const modelParam = searchParams.get('model')?.trim() ?? null;
  const [noticeDismissed, setNoticeDismissed] = React.useState(false);

  const [consoleTab, setConsoleTab] = React.useState<ConsoleTab>(() => {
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

  // Unified Free-Pool Telemetry HUD
  const [telemetry, setTelemetry] = React.useState<AccountTelemetryPayload | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  // Real Gateway Verification Ping state
  const [pinging, setPinging] = React.useState(false);
  const [pingState, setPingState] = React.useState<GatewayPingState>({ connected: false });

  // Provider Vault & Multi-Key Rotation
  const [byokMode, setByokMode] = React.useState<'vault' | 'stateless'>('vault');
  const [byokFilter, setByokFilter] = React.useState<ByokFilter>('all');
  const [expandedProviderId, setExpandedProviderId] = React.useState<UpstreamProviderId | null>(
    () => (isByokProviderId(focusedProviderParam) ? focusedProviderParam : null),
  );
  const [oauthBackupOpen, setOauthBackupOpen] = React.useState<Record<string, boolean>>({});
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
  const totalCatalogModels = directory.models.length + MEDIA_MODELS.length;
  const modelQuerySuffix = modelParam ? `?model=${encodeURIComponent(modelParam)}` : '';
  const connectGuideHref =
    autoMintedModel || modelParam
      ? `/connect?model=${encodeURIComponent(autoMintedModel || modelParam || '')}`
      : '/connect';

  React.useEffect(() => {
    return () => {
      if (baseUrlTimerRef.current) clearTimeout(baseUrlTimerRef.current);
    };
  }, []);

  // Refresh clock once a minute for reset/expiry countdowns
  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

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

  const activeConnectedProviderIds = React.useMemo(() => {
    const out: string[] = [];
    for (const provider of PROVIDER_LIST) {
      const list = credsByProvider.get(provider.id) ?? [];
      const hasValid = list.some((c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs);
      if (hasValid) out.push(provider.id);
    }
    return out;
  }, [credsByProvider, nowMs]);

  const activeConnectedProviderCount = activeConnectedProviderIds.length;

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
      case 'daily':
        return DAILY_CLOUD_BYOK_PROVIDERS;
      case 'specialist':
        return SPECIALIST_BYOK_PROVIDERS;
      case 'optin':
        return OPTIN_BYOK_PROVIDERS;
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
      const [keysRes, credsRes, telemetryRes] = await Promise.all([
        fetch('/api/keys', { headers: authHeaders() }),
        fetch('/api/credentials', { headers: authHeaders() }),
        fetch('/api/keys/telemetry', { headers: authHeaders() }).catch(() => null),
      ]);
      if (keysRes.ok) {
        const data = (await keysRes.json()) as { keys: ApiKeyItem[] };
        setKeys(data.keys);
        if (data.keys.some((k) => k.requestCount > 0)) {
          setPingState((prev) => (prev.error ? prev : { ...prev, connected: true }));
        }
      }
      if (credsRes.ok) {
        const data = (await credsRes.json()) as { credentials: StoredCredentialItem[] };
        setCredentials(data.credentials);
      }
      if (telemetryRes?.ok) {
        const data = (await telemetryRes.json()) as AccountTelemetryPayload;
        setTelemetry(data);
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
    if (comboParam || tabParam === 'combos') {
      setConsoleTab('combos');
    } else if (focusedProviderParam || tabParam === 'sources') {
      setConsoleTab('sources');
      if (isByokProviderId(focusedProviderParam)) {
        setByokFilter('all');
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

  async function handleMintKey(event?: React.FormEvent) {
    event?.preventDefault();
    setMinting(true);
    setMintError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          action: 'create',
          name: newKeyName.trim() || 'Wireseal Key',
          zdrOnly: newKeyZdrOnly,
          ...(mintTurnstileToken ? { turnstileToken: mintTurnstileToken } : {}),
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as {
          id: string;
          name: string;
          start: string;
          prefix: string;
          zdrOnly: boolean;
          plaintextKey: string;
          createdAt: string;
        };
        setAutoMintedBanner(false);
        setRevealedKey(created.plaintextKey);
        setLastMintedKey(created.plaintextKey);
        setCreateBarOpen(false);
        setKeys((prev) => [
          {
            id: created.id,
            name: created.name,
            start: created.start,
            prefix: created.prefix,
            createdAt: created.createdAt,
            lastRequest: null,
            requestCount: 0,
            zdrOnly: Boolean(created.zdrOnly),
          },
          ...prev,
        ]);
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

  async function handleSaveProviderKey(provider: UpstreamProviderId) {
    const rawKey = (providerInputs[provider] ?? '').trim();
    if (!rawKey) return;

    const existingList = credsByProvider.get(provider) ?? [];
    const effectiveLabel =
      (providerLabels[provider] ?? '').trim() || suggestNextKeyLabel(existingList);

    setProviderSaving((prev) => ({ ...prev, [provider]: true }));
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider,
          keyLabel: effectiveLabel,
          credentialType: 'byok',
          apiKey: rawKey,
          complianceAttested: Boolean(providerAttested[provider]),
        }),
      });
      const data = (await res.json()) as { error?: string };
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
          message: formatMessage(ui.savedSlotMsg, { label: effectiveLabel }),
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
    ? ui.compliance[quickEffectiveProvider]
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

    setQuickSaving(true);
    setQuickFeedback(null);
    try {
      const res = await fetch('/api/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          provider: quickEffectiveProvider,
          keyLabel: effectiveLabel,
          credentialType: 'byok',
          apiKey: trimmed,
          complianceAttested: Boolean(quickAttested),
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
    setBalances({});
    setPingState({ connected: false });
    setRevealedKey(null);
    setLastMintedKey(null);
    setAutoMintedBanner(false);
  }

  const showCreateBar = createBarOpen || (hasLoadedKeys && keys.length === 0);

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
                  {session?.user?.email ?? 'local-preview@wireseal.dev'}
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

      {/* OAuth & Policy Notices */}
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

        {oauthErrorParam && (
          <motion.div
            key={`oauth-error-${oauthErrorParam}`}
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
            <span>
              {ui.oauthErrors[oauthErrorParam] ??
                formatMessage(ui.oauthGenericError, { code: oauthErrorParam })}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Signed-Out Gate — Clean, Breathable 2-Column Split (Zero Gray Box Slop) */}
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

            <div className="space-y-3.5">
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
                      GLM-5.3 · Nemotron 550B · Gemma 4 · Works at $0
                    </p>
                  </div>
                </div>
                <ArrowRight className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
              </a>

              <div className="flex items-start gap-3 rounded-xl border border-verified-border/60 bg-verified-bg/30 px-4 py-3.5 text-xs">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-verified" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-verified">{t.keys.zeroDollarPledgeBadge}</div>
                  <p className="leading-relaxed text-secondary-foreground">
                    {t.keys.zeroDollarPledgeBody}
                  </p>
                </div>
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
              {/* Prominent Single-Use Revealed Key Banner (Auto-Minted or Freshly Created) */}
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

              {/* Collapsible Create New Key Bar (Auto-Open when keys.length === 0) */}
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
                            onChange={(e) => setNewKeyZdrOnly(e.target.checked)}
                            className="sr-only"
                          />
                          <Shield className="size-3 shrink-0" aria-hidden="true" />
                          <span>{ui.zdrToggleShort}</span>
                        </label>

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
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-foreground">{key.name}</span>
                                  {key.zdrOnly && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified">
                                      <Shield className="size-2.5" aria-hidden="true" />
                                      {t.common.zdrOnly}
                                    </span>
                                  )}
                                </div>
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
            </div>
          )}

          {/* TAB 2: FREE SOURCES */}
          {consoleTab === 'sources' && (
            <div className="space-y-7">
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
                        <p>
                          {ui.statelessDescPrefix}{' '}
                          <code dir="ltr" className="font-mono text-foreground">
                            X-Provider-Key
                          </code>{' '}
                          {ui.statelessDescSuffix}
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
                          className="h-9 w-44 shrink-0 border-b border-border bg-background px-1 text-xs text-foreground focus:border-foreground focus:outline-none"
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
                            !quickKey.trim() || !quickEffectiveProvider || quickTesting || quickSaving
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

              {/* Recommended 1-Click OAuth (OpenRouter Free) + 100% Truly $0.00 Recurring Pledge */}
              <section className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2
                    className={cn(
                      'text-xs font-semibold text-muted-foreground',
                      locale === 'en' && 'uppercase tracking-[0.06em]',
                    )}
                  >
                    {t.keys.oauthProvidersTitle}
                  </h2>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 text-[10.5px] font-semibold text-verified">
                    <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
                    <span>{t.keys.zeroDollarPledgeBadge}</span>
                  </span>
                </div>

                <div className="grid gap-4 md:grid-cols-12">
                  {OAUTH_PROVIDER_IDS.map((providerId) => {
                    const meta = PROVIDER_METADATA[providerId];
                    const storedList = openrouterCreds;
                    const isConnected = storedList.length > 0;
                    const hasActiveSlot = storedList.some(
                      (c) => !c.expiresAt || Date.parse(c.expiresAt) > nowMs,
                    );
                    const oauthStartHref = '/api/oauth/openrouter/start';
                    const backupOpen = Boolean(oauthBackupOpen[providerId]);
                    const feedback = providerFeedback[providerId];
                    const testing = feedback?.status === 'testing';
                    const saving = Boolean(providerSaving[providerId]);
                    const inputVal = providerInputs[providerId] ?? '';
                    const labelVal = providerLabels[providerId] ?? '';
                    const suggestedLabel = suggestNextKeyLabel(storedList);
                    const modelCount = modelCountsByProvider.get(providerId) ?? 0;
                    const liveBalance = balances.openrouter;

                    return (
                      <div
                        key={providerId}
                        data-provider-row={providerId}
                        className={cn(
                          'flex min-w-0 flex-col justify-between gap-4 rounded-xl border p-5 transition-colors duration-150 md:col-span-7',
                          focusedProviderParam === providerId
                            ? 'border-verified/65 bg-verified-bg/20'
                            : 'border-border bg-transparent hover:border-border-strong',
                        )}
                      >
                        <div className="space-y-3">
                          {/* Top Row */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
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
                                size={16}
                                className="text-foreground"
                              />
                              <span className="truncate text-sm font-semibold text-foreground">
                                {meta.name}
                              </span>
                              <span className="inline-flex shrink-0 items-baseline gap-1 text-[11px] text-muted-foreground">
                                <span dir="ltr" className="font-mono tabular-nums">
                                  {modelCount}
                                </span>
                                <span>{modelCount === 1 ? ui.modelSingular : ui.modelPlural}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[10.5px] text-verified">
                                ZDR
                              </span>
                            </div>

                            {isConnected && liveBalance && (
                              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-verified">
                                <span dir="ltr">{liveBalance.label}</span>
                                <button
                                  type="button"
                                  onClick={() => void loadBalances()}
                                  disabled={balancesLoading}
                                  aria-label={t.keys.refreshBalances}
                                  className="inline-flex size-4 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-45"
                                >
                                  <RefreshCw
                                    className={cn('size-2.5', balancesLoading && 'animate-spin')}
                                  />
                                </button>
                              </span>
                            )}
                            {isConnected && !liveBalance && balancesLoading && (
                              <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
                            )}
                          </div>

                          <div className="space-y-1">
                            <p dir="ltr" className="text-xs text-muted-foreground">
                              {SHORT_FREE_LIMITS[providerId]}
                            </p>
                            {providerId === 'openrouter' && (
                              <p className="text-[11px] text-secondary-foreground">
                                {t.keys.openrouterTip}
                              </p>
                            )}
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
                                    if (inputVal.trim() && !testing && !saving) {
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

                                  <AnimatePresence initial={false}>
                                    {feedback && (
                                      <motion.div
                                        key={`${providerId}-oauth-fb-${feedback.status}-${feedback.message}`}
                                        initial={
                                          reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                        }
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
                                      </motion.div>
                                    )}
                                  </AnimatePresence>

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
                                      disabled={!inputVal.trim() || testing || saving}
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

                        <div className="flex flex-wrap items-center gap-4 pt-1">
                          <a
                            href={oauthStartHref}
                            className={cn(
                              'inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-xs font-semibold instrument-press',
                              isConnected
                                ? 'border border-border-strong bg-transparent text-foreground hover:bg-surface-hover'
                                : 'cta-glint bg-primary text-primary-foreground hover:opacity-90',
                            )}
                          >
                            <span>
                              {isConnected ? ui.reconnectVerb : ui.connectVerb} {meta.shortName}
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
                      </div>
                    );
                  })}

                  {/* 100% Truly $0.00 Recurring Pledge Panel */}
                  <div className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-verified-border/65 bg-verified-bg/25 p-5 md:col-span-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-verified">
                        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                        <span>{t.keys.zeroDollarPledgeBadge}</span>
                      </div>
                      <p className="text-xs leading-relaxed text-secondary-foreground">
                        {t.keys.zeroDollarPledgeBody}
                      </p>
                    </div>
                    <div
                      dir="ltr"
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-verified-border/40 pt-3 font-mono text-[11px] text-muted-foreground"
                    >
                      <span className="text-foreground">{PROVIDER_LIST.length} recurring pools</span>
                      <span>·</span>
                      <span className="text-foreground">{totalCatalogModels} models</span>
                      <span>·</span>
                      <span className="text-verified">Hard-stop $0</span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Flat Collapsible 3C · Inline Ledger for ALL 18 Free Recurring BYOK Providers */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
                  <LayoutGroup id="keys-byok-filter-pills">
                    <div
                      role="group"
                      aria-label={t.keys.byokProvidersTitle}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {(
                        [
                          { id: 'all' as const, label: ui.filterAll, count: ALL_BYOK_PROVIDERS.length },
                          {
                            id: 'connected' as const,
                            label: ui.filterConnected,
                            count: connectedByokCount,
                          },
                          {
                            id: 'daily' as const,
                            label: ui.filterDaily,
                            count: DAILY_CLOUD_BYOK_PROVIDERS.length,
                          },
                          {
                            id: 'specialist' as const,
                            label: ui.filterSpecialist,
                            count: SPECIALIST_BYOK_PROVIDERS.length,
                          },
                          {
                            id: 'optin' as const,
                            label: ui.filterOptIn,
                            count: OPTIN_BYOK_PROVIDERS.length,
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
                      <div className="space-y-6">
                        {(
                          [
                            {
                              key: 'daily',
                              title: t.keys.dailyCloudPools,
                              providers: DAILY_CLOUD_BYOK_PROVIDERS,
                            },
                            {
                              key: 'specialist',
                              title: t.keys.specialistCommunityPools,
                              providers: SPECIALIST_BYOK_PROVIDERS,
                            },
                            {
                              key: 'optin',
                              title: t.keys.optInRegionalResearchPools,
                              providers: OPTIN_BYOK_PROVIDERS,
                            },
                            {
                              key: 'media',
                              title: t.keys.audioMediaPools,
                              providers: MEDIA_BYOK_PROVIDERS,
                            },
                          ]
                        ).map((group) => (
                          <div key={group.key} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 px-1 pb-1">
                              <h3
                                className={cn(
                                  'text-[11px] font-semibold text-muted-foreground',
                                  locale === 'en' && 'uppercase tracking-[0.06em]',
                                )}
                              >
                                {group.title}
                              </h3>
                              <span
                                dir="ltr"
                                className="font-mono text-[10.5px] text-muted-foreground/80 tabular-nums"
                              >
                                {group.providers.length}
                              </span>
                            </div>
                            <div role="list" className="border-t border-border/80">
                              {group.providers.map((providerMeta) => {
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
                                    compliance={ui.compliance[providerMeta.id]}
                                    ui={ui}
                                    removeLabel={t.common.remove}
                                    reduceMotion={reduceMotion}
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
                        ))}
                      </div>
                    ) : (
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
                              compliance={ui.compliance[providerMeta.id]}
                              ui={ui}
                              removeLabel={t.common.remove}
                              reduceMotion={reduceMotion}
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
                              onRemove={(label) => void handleRemoveCredential(providerMeta.id, label)}
                            />
                          );
                        })}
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
                            <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                              {cred.keyLabel}
                            </span>
                            <code dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground">
                              {cred.keyHint}
                            </code>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCredential(cred.provider, cred.keyLabel)}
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
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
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

  return (
    <div
      role="listitem"
      data-provider-row={providerMeta.id}
      data-open={isOpen ? 'true' : 'false'}
      className={cn(
        'precision-row border-b transition-colors duration-150',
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
          className="group flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 px-2.5 py-3 text-start sm:gap-4 sm:px-3"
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
                className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline"
              >
                {shortLimit}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3 sm:gap-4">
            <span className="hidden items-baseline gap-1 text-[11px] text-muted-foreground md:inline-flex">
              <span dir="ltr" className="font-mono tabular-nums">
                {modelCount}
              </span>
              <span>{modelCount === 1 ? ui.modelSingular : ui.modelPlural}</span>
            </span>

            {(() => {
              const compliancePill = formatCompliancePill(providerMeta.complianceGate);
              return compliancePill ? (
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
              ) : null;
            })()}

            {providerMeta.privacyPolicy === 'zdr' && (
              <span className="hidden font-mono text-[10.5px] text-verified sm:inline">ZDR</span>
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

      {/* Expanded 3C · Inline Drawer (Zero Gray Box Slop) */}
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
            <div className="space-y-4 border-t border-dashed border-border px-3 pb-5 pt-4 sm:px-4">
              {/* Full Provider Limits & Get Free Key Link */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p dir="ltr" className="text-muted-foreground">
                  {providerMeta.freeLimits}
                </p>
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
                            <span dir="ltr" className="font-mono text-[11px] font-medium text-verified">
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
                      storedList.length > 0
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
