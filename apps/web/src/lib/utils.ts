import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { UpstreamProviderId, WiresealModel } from '@wireseal/shared';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatContextLength(tokens: number): string {
  if (tokens >= 1_000_000) {
    const roundedMillions = Math.round((tokens / 1_000_000) * 10) / 10;
    if (Math.abs(tokens - 1_048_576) <= 65_536 || Math.abs(tokens - 1_000_000) <= 65_536) {
      return '1M';
    }
    if (Math.abs(tokens - 2_097_152) <= 131_072 || Math.abs(tokens - 2_000_000) <= 131_072) {
      return '2M';
    }
    return Number.isInteger(roundedMillions) ? `${roundedMillions}M` : `${roundedMillions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    if (Math.abs(tokens - 262_144) <= 8_192 || Math.abs(tokens - 256_000) <= 8_192) {
      return '256K';
    }
    if (Math.abs(tokens - 200_000) <= 4_096) {
      return '200K';
    }
    return `${Math.round(tokens / 1_024)}K`;
  }
  return String(tokens);
}

export function formatRelativeTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return 'pending';
  const deltaMs = Date.now() - new Date(isoTimestamp).getTime();
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return 'just now';
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 45) return `${Math.max(1, seconds)}s ago`;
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

const PROVIDER_LABELS: Record<UpstreamProviderId | string, string> = {
  openrouter: 'OpenRouter Free',
  'nvidia-nim': 'NVIDIA NIM',
  'opencode-zen': 'OpenCode Zen',
  'google-ai-studio': 'Google AI Studio',
  groq: 'Groq Free',
};

export function formatProviderName(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

export function formatProviderShort(provider: string): string {
  switch (provider) {
    case 'openrouter':
      return 'OpenRouter';
    case 'nvidia-nim':
      return 'NVIDIA NIM';
    case 'opencode-zen':
      return 'OpenCode Zen';
    case 'google-ai-studio':
      return 'Google AI';
    case 'groq':
      return 'Groq';
    default:
      return provider;
  }
}

export function formatModelMaker(model: WiresealModel): string {
  const prefix = model.id.split('/')[0]?.toLowerCase() ?? '';
  switch (prefix) {
    case 'prime-intellect':
      return 'Prime Intellect';
    case 'nvidia':
      return 'NVIDIA';
    case 'z-ai':
      return 'Z.ai';
    case 'recursive':
      return 'Recursive';
    case 'google':
      return 'Google';
    case 'moonshotai':
      return 'Moonshot AI';
    case 'opencode':
      return 'DeepSeek · Zen';
    case 'qwen':
      return 'Qwen';
    default:
      return prefix ? prefix.charAt(0).toUpperCase() + prefix.slice(1) : 'Open Weights';
  }
}

export function formatModalitiesLabel(model: WiresealModel): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video') && mods.includes('image')) {
    return 'Omni (T·I·V·A)';
  }
  if (mods.includes('video') && mods.includes('image')) {
    return 'Text · Image · Video';
  }
  if (mods.includes('image')) {
    return 'Text · Image';
  }
  return model.supportsTools ? 'Text · Tools' : 'Text · Code';
}

export function formatModalitiesCompact(model: WiresealModel): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video')) return 'Omni';
  if (mods.includes('video')) return 'Vision+';
  if (mods.includes('image')) return 'Vision';
  return model.supportsTools ? 'Text+' : 'Text';
}

export function getPublicApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://api.wireseal.dev';
}

export function getPublicApiHostDisplay(): string {
  return getPublicApiBaseUrl().replace(/^https?:\/\//, '');
}

export function getPublicAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://wireseal.dev';
}
