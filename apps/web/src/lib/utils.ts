// SPDX-License-Identifier: AGPL-3.0-only
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { WiresealModel } from '@wireseal/shared/models';
import type { Messages } from './i18n/types';
import type { PrivacyPolicy } from '@wireseal/shared/headers';

export {
  getPublicApiBaseUrl,
  getPublicAppUrl,
} from './public-env';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatContextLength(tokens: number): string {
  if (tokens >= 1_000_000) {
    if (Math.abs(tokens - 4_194_304) <= 262_144 || Math.abs(tokens - 4_000_000) <= 262_144) {
      return '4M';
    }
    if (Math.abs(tokens - 2_097_152) <= 131_072 || Math.abs(tokens - 2_000_000) <= 131_072) {
      return '2M';
    }
    if (Math.abs(tokens - 1_048_576) <= 65_536 || Math.abs(tokens - 1_000_000) <= 65_536) {
      return '1M';
    }
    const roundedMillions = Math.round((tokens / 1_000_000) * 10) / 10;
    return Number.isInteger(roundedMillions)
      ? `${roundedMillions}M`
      : `${roundedMillions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    if (Math.abs(tokens - 524_288) <= 8_192) return '512K';
    if (Math.abs(tokens - 500_000) <= 8_192) return '500K';
    if (Math.abs(tokens - 400_000) <= 8_192) return '400K';
    if (Math.abs(tokens - 262_144) <= 8_192 || Math.abs(tokens - 256_000) <= 8_192) {
      return '256K';
    }
    if (Math.abs(tokens - 200_000) <= 4_096) return '200K';
    if (Math.abs(tokens - 131_072) <= 4_096 || Math.abs(tokens - 128_000) <= 4_096) {
      return '128K';
    }
    if (Math.abs(tokens - 65_536) <= 2_048) return '64K';
    if (Math.abs(tokens - 32_768) <= 1_024) return '32K';
    if (Math.abs(tokens - 16_384) <= 512) return '16K';
    if (Math.abs(tokens - 8_192) <= 256) return '8K';
    return `${Math.round(tokens / 1_024)}K`;
  }
  return String(tokens);
}

const relativeFormatters = new Map<string, Intl.RelativeTimeFormat>();

export function formatRelativeTime(timestamp: string | number | null | undefined, locale?: string): string {
  const deltaMs = timestamp == null ? NaN : Date.now() - new Date(timestamp).getTime();
  if (!Number.isFinite(deltaMs)) return locale ? '—' : 'pending';
  if (locale) {
    const elapsed = Math.max(0, deltaMs / 1000);
    let rtf = relativeFormatters.get(locale);
    if (!rtf) {
      rtf = new Intl.RelativeTimeFormat(locale, { style: 'short' });
      relativeFormatters.set(locale, rtf);
    }
    if (elapsed < 60) return rtf.format(-Math.max(1, Math.floor(elapsed)), 'second');
    if (elapsed < 3600) return rtf.format(-Math.floor(elapsed / 60), 'minute');
    if (elapsed < 86400) return rtf.format(-Math.floor(elapsed / 3600), 'hour');
    return rtf.format(-Math.floor(elapsed / 86400), 'day');
  }
  if (deltaMs < 0) return 'just now';
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return `${Math.max(1, seconds)}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function truncateMiddle(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export const RETIRED_PROVIDER_IDS = [
  'pollinations-byop',
  'sambanova',
  'tripo3d',
  'assemblyai',
  'jina',
  'inferaft',
] as const;

export type RetiredProviderId = (typeof RETIRED_PROVIDER_IDS)[number];

const RETIRED_PROVIDER_SET = new Set<string>(RETIRED_PROVIDER_IDS);

export function isRetiredProvider(provider: string): provider is RetiredProviderId {
  return RETIRED_PROVIDER_SET.has(provider);
}

// Before Z AI was reintroduced, keys could be stored without regional consent.
export function isRetiredCredential(row: {
  readonly provider: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | Date | null;
}): boolean {
  return isRetiredProvider(row.provider) ||
    (row.provider === 'z-ai' && (row.complianceGate !== 'z-ai-regional-non-zdr' || !row.complianceAttestedAt));
}

export function formatModelMaker(model: Pick<WiresealModel, 'id'>): string {
  const prefix = model.id.split('/')[0]?.toLowerCase() ?? '';
  switch (prefix) {
    case 'prime-intellect':
      return 'Prime Intellect';
    case 'nvidia':
      return 'NVIDIA';
    case 'z-ai':
      return 'Z.ai';
    case 'google':
      return 'Google';
    case 'openai':
      return 'OpenAI';
    case 'xiaomi':
      return 'Xiaomi';
    case 'merkium':
      return 'Merkium';
    case 'opentyphoon':
      return 'OpenTyphoon';
    case 'fish-audio':
      return 'Fish Audio';
    case 'ocr-space':
      return 'OCR.space';
    case 'openalex':
      return 'OpenAlex';
    case 'tavily':
      return 'Tavily';
    case 'vaaya':
      return 'Vaaya AI';
    case 'kokoro':
      return 'Kokoro';
    case 'coarena':
      return 'CoArena';
    case 'kado':
      return 'Kado';
    case 'aihorde':
      return 'AI Horde';
    case 'blockrun':
      return 'BlockRun';
    case 'munito':
      return 'Munito';
    case 'tokenrouter':
      return 'TokenRouter';
    case 'dl-new':
      return 'DL.new';
    case 'kitani':
      return 'Kitani';
    case 'tokenharbor':
      return 'TokenHarbor';
    case 'zro':
      return 'Zro';
    case 'waterfall':
      return 'Waterfall';
    case 'llmtr':
      return 'LLMTR';
    case 'gonka':
      return 'Gonka';
    case 'runcrate':
      return 'Runcrate';
    case 'routeway':
      return 'Routeway';
    case 'plugsky':
      return 'Plugsky';
    case 'malibu':
      return 'Malibu';
    case 'synap402':
      return 'Synap402';
    case 'inpherio':
      return 'Inpherio';
    case 'llm-kiwi':
      return 'LLM.kiwi';
    case 'siliconflow':
      return 'SiliconFlow';
    case 'x-ai':
      return 'xAI';
    case 'mistralai':
      return 'Mistral AI';
    case 'meta':
      return 'Meta';
    case 'deepseek':
      return 'DeepSeek';
    case 'minimax':
    case 'minimaxai':
      return 'MiniMax';
    case 'moonshotai':
      return 'Moonshot AI';
    case 'stepfun-ai':
      return 'StepFun';
    case 'qwen':
      return 'Qwen';
    case 'reflection':
      return 'Reflection AI';
    case 'recursive':
      return 'Recursive';
    case 'cohere':
      return 'Cohere';
    case 'upstage':
      return 'Upstage';
    case 'microsoft':
      return 'Microsoft';
    case 'tencent':
      return 'Tencent';
    case 'scaledown':
      return 'ScaleDown';
    case 'particle-ai':
      return 'Particle AI';
    case 'liquid':
      return 'Liquid AI';
    case 'thinkingmachines':
      return 'Thinking Machines';
    case 'poolside':
      return 'Poolside';
    case 'moondream':
      return 'Moondream';
    case 'deepgram':
      return 'Deepgram';
    case 'canopylabs':
      return 'Canopy Labs';
    case 'baai':
      return 'BAAI';
    case 'black-forest-labs':
      return 'Black Forest Labs';
    case 'elevenlabs':
      return 'ElevenLabs';
    case 'cartesia':
      return 'Cartesia';
    case 'inworld':
      return 'Inworld AI';
    case 'cloudflare':
      return 'Cloudflare';
    case 'perplexity':
      return 'Perplexity';
    case 'langchain':
      return 'LangChain';
    case 'respan':
      return 'Respan';
    case 'antdigital':
      return 'Ant Digital';
    default:
      return prefix ? prefix.charAt(0).toUpperCase() + prefix.slice(1) : 'Open Weights';
  }
}

export interface PrivacyPolicyBadgeInfo {
  readonly policy: PrivacyPolicy;
  readonly label: string;
  readonly shortLabel: string;
  readonly detail: string;
  readonly tone: 'verified' | 'neutral' | 'warning';
}

/** @internal Reference labels for provider policy tests. */
export function formatPrivacyPolicyBadge(policy: PrivacyPolicy): PrivacyPolicyBadgeInfo {
  switch (policy) {
    case 'zdr':
      return {
        policy: 'zdr',
        label: 'Zero Data Retention',
        shortLabel: 'ZDR',
        detail: 'Supports fail-closed :zdr (zero training & zero retention)',
        tone: 'verified',
      };
    case 'upstream-logs-no-train':
      return {
        policy: 'upstream-logs-no-train',
        label: 'Logs · No Train',
        shortLabel: 'Logs · No Train',
        detail: 'Upstream logs prompts without training (auto-blocked by :zdr)',
        tone: 'neutral',
      };
    case 'upstream-trains':
      return {
        policy: 'upstream-trains',
        label: 'Non-ZDR / Trains',
        shortLabel: 'Trains / Logs',
        detail: 'Upstream free tier may log or train on prompts (auto-blocked by :zdr)',
        tone: 'warning',
      };
  }
}

export function formatModalitiesLabel(
  model: WiresealModel,
  labels?: Messages['compareDrawer'],
): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video') && mods.includes('image')) {
    return labels?.omni ?? 'Omni (T·I·V·A)';
  }
  if (mods.includes('video') && mods.includes('image')) {
    return labels?.video ?? 'Text · Image · Video';
  }
  if (mods.includes('image')) {
    return labels?.image ?? 'Text · Image';
  }
  return model.supportsTools ? (labels?.tools ?? 'Text · Tools') : (labels?.code ?? 'Text · Code');
}

function formatModalitiesCompact(model: WiresealModel): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video')) return 'Omni';
  if (mods.includes('video')) return 'Vision+';
  if (mods.includes('image')) return 'Vision';
  return model.supportsTools ? 'Text+' : 'Text';
}
