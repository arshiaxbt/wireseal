// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { getPublicAppUrl } from './public-env';
import { localizePath } from './i18n/routing';
import type { Locale } from './i18n/types';

export const TRUST_BADGE_SLUGS = ['zdr.svg', 'verified.svg', 'status.svg'] as const;
export type TrustBadgeSlug = (typeof TRUST_BADGE_SLUGS)[number];

const TRUST_BADGE_SLUG_SET: ReadonlySet<string> = new Set<string>(TRUST_BADGE_SLUGS);

export const RECEIPT_PERMALINK_ID_RE = /^rcpt_[A-Za-z0-9_-]{8,64}$/;

export const TRUST_BADGE_CSP = "default-src 'none'; style-src 'unsafe-inline'";

export const TRUST_BADGE_HEADERS = {
  'Content-Type': 'image/svg+xml; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': TRUST_BADGE_CSP,
  'Cache-Control': 'public, max-age=300, s-maxage=300',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Access-Control-Allow-Origin': '*',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export interface StaticBadgeDefinition {
  readonly slug: TrustBadgeSlug;
  readonly title: string;
  readonly label: string;
  readonly message: string;
  readonly color: string;
  readonly alt: string;
  readonly href: string;
}

export const STATIC_TRUST_BADGES: readonly StaticBadgeDefinition[] = [
  {
    slug: 'zdr.svg',
    title: 'ZDR Fail-Closed',
    label: 'Wireseal',
    message: ':zdr fail-closed · Ed25519',
    color: '#059669',
    alt: 'Wireseal :zdr fail-closed Ed25519',
    href: 'https://wireseal.dev/verify',
  },
  {
    slug: 'verified.svg',
    title: 'Ed25519 · C2SP Merkle',
    label: 'Wireseal',
    message: 'Ed25519 · C2SP Merkle',
    color: '#059669',
    alt: 'Wireseal Ed25519 C2SP Merkle Verified',
    href: 'https://wireseal.dev/verify',
  },
  {
    slug: 'status.svg',
    title: 'Live Gateway Status',
    label: 'Wireseal',
    message: 'operational · Ed25519',
    color: '#059669',
    alt: 'Wireseal Gateway Status',
    href: 'https://wireseal.dev/status',
  },
] as const;

export function isAllowedBadgeSlug(raw: string): raw is TrustBadgeSlug {
  return TRUST_BADGE_SLUG_SET.has(raw);
}

export function isValidReceiptPermalinkId(raw: string): boolean {
  return RECEIPT_PERMALINK_ID_RE.test(raw);
}

export function buildReceiptPermalinkPath(receiptId: string, locale: Locale = 'en'): string {
  const basePath = `/verify/${encodeURIComponent(receiptId)}`;
  return locale === 'en' ? basePath : localizePath('/verify', locale) + `/${encodeURIComponent(receiptId)}`;
}

export function buildReceiptPermalinkUrl(
  receiptId: string,
  locale: Locale = 'en',
  originOverride?: string,
): string {
  const origin = (originOverride ?? getPublicAppUrl()).replace(/\/+$/, '');
  return `${origin}${buildReceiptPermalinkPath(receiptId, locale)}`;
}

export function buildReceiptBadgeMarkdown(
  receiptId: string,
  originOverride?: string,
): string {
  const origin = (originOverride ?? getPublicAppUrl()).replace(/\/+$/, '');
  const permalink = `${origin}/verify/${encodeURIComponent(receiptId)}`;
  return `[Inspect Wireseal receipt](${permalink})`;
}

export function buildTrustBadgeMarkdown(
  slug: TrustBadgeSlug,
  originOverride?: string,
): string {
  const origin = (originOverride ?? getPublicAppUrl()).replace(/\/+$/, '');
  const def = STATIC_TRUST_BADGES.find((b) => b.slug === slug) ?? STATIC_TRUST_BADGES[1]!;
  return `[![${def.alt}](${origin}/api/badge/${def.slug})](${def.href})`;
}

export function escapeSvgXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function estimateSegmentWidth(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (ch === 'i' || ch === 'l' || ch === 'j' || ch === '!' || ch === ':' || ch === '.' || ch === ' ') {
      units += 3.6;
    } else if (ch === '·') {
      units += 4.2;
    } else if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') {
      units += 8.6;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += 7.2;
    } else {
      units += 6.1;
    }
  }
  return Math.ceil(units + 16);
}

/**
 * Renders a minimal, shields-compatible flat SVG badge using strictly allowlisted
 * static label/message strings (escaped again as defense-in-depth).
 */
export function renderTrustBadgeSvg(options: {
  readonly label: string;
  readonly message: string;
  readonly color: string;
}): string {
  const safeLabel = escapeSvgXml(options.label);
  const safeMessage = escapeSvgXml(options.message);
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(options.color) ? options.color : '#52525b';
  const leftWidth = Math.max(54, estimateSegmentWidth(options.label));
  const rightWidth = Math.max(66, estimateSegmentWidth(options.message));
  const totalWidth = leftWidth + rightWidth;
  const leftCenterX = (leftWidth / 2).toFixed(1);
  const rightCenterX = (leftWidth + rightWidth / 2).toFixed(1);
  const ariaLabel = `${safeLabel}: ${safeMessage}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${ariaLabel}">`,
    `<title>${ariaLabel}</title>`,
    `<linearGradient id="ws-g" x2="0" y2="100%">`,
    `<stop offset="0" stop-color="#fff" stop-opacity=".08"/>`,
    `<stop offset="1" stop-opacity=".12"/>`,
    `</linearGradient>`,
    `<clipPath id="ws-r"><rect width="${totalWidth}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#ws-r)">`,
    `<rect width="${leftWidth}" height="20" fill="#18181b"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="20" fill="${safeColor}"/>`,
    `<rect width="${totalWidth}" height="20" fill="url(#ws-g)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">`,
    `<text x="${leftCenterX}" y="15" fill="#010101" fill-opacity=".3">${safeLabel}</text>`,
    `<text x="${leftCenterX}" y="14" fill="#fafafa">${safeLabel}</text>`,
    `<text x="${rightCenterX}" y="15" fill="#010101" fill-opacity=".3">${safeMessage}</text>`,
    `<text x="${rightCenterX}" y="14" fill="#ffffff">${safeMessage}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export function buildReceiptPermalinkMetadata(
  receiptId: string,
  locale: Locale = 'en',
): Metadata {
  const validFormat = isValidReceiptPermalinkId(receiptId);
  const proofCard = validFormat
    ? `${getPublicAppUrl().replace(/\/+$/, '')}/api/og/receipt/${encodeURIComponent(receiptId)}`
    : undefined;
  const displayId = validFormat ? receiptId : 'Invalid Receipt';
  const title = validFormat
    ? `Receipt ${receiptId.slice(0, 18)}… — Verifier`
    : 'Receipt Verification';
  const description = validFormat
    ? `Public Ed25519 signature and RFC 6962 C2SP Merkle verification permalink for Wireseal receipt ${displayId}.`
    : 'Verify a Wireseal Ed25519 cryptographic receipt and C2SP Merkle inclusion proof.';
  const canonicalPath = validFormat
    ? buildReceiptPermalinkPath(receiptId, locale)
    : locale === 'en'
      ? '/verify'
      : localizePath('/verify', locale);

  return {
    title,
    description,
    robots: {
      index: false,
      follow: true,
    },
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: 'website',
      url: canonicalPath,
      images: proofCard
        ? [{ url: proofCard, width: 1200, height: 630, type: 'image/svg+xml', alt: description }]
        : undefined,
      siteName: 'Wireseal',
      title: `${title} · Wireseal`,
      description,
    },
    twitter: {
      card: 'summary_large_image',
      images: proofCard ? [proofCard] : undefined,
      site: '@Wireseal',
      creator: '@Wireseal',
      title: `${title} · Wireseal`,
      description,
    },
  };
}
