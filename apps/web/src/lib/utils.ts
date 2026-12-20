import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { UpstreamProviderId } from '@wireseal/shared';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatContextLength(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_048_576;
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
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
  'cloudflare-workers-ai': 'Cloudflare Workers AI',
  groq: 'Groq Free',
  openrouter: 'OpenRouter PKCE',
  pollinations: 'Pollinations',
  'google-ai-studio': 'Google AI Studio',
  'nvidia-nim': 'NVIDIA NIM',
};

export function formatProviderName(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

export function formatProviderShort(provider: string): string {
  switch (provider) {
    case 'cloudflare-workers-ai':
      return 'CF Edge';
    case 'groq':
      return 'Groq';
    case 'openrouter':
      return 'OpenRouter';
    case 'pollinations':
      return 'Pollinations';
    case 'google-ai-studio':
      return 'Google AI';
    case 'nvidia-nim':
      return 'NVIDIA NIM';
    default:
      return provider;
  }
}

export function getPublicApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://api.wireseal.dev';
}

export function getPublicAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://wireseal.dev';
}
