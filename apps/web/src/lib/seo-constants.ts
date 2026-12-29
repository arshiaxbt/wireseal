// SPDX-License-Identifier: AGPL-3.0-only

export const OG_IMAGE_URL = '/og-image.png?v=53';

const FALLBACK_BUILD_DATE_ISO = '2026-12-26';
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function resolveBuildUpdatedDate(): { readonly iso: string; readonly date: Date } {
  // Baked at build time by next.config.ts (never module-scope new Date() in Cloudflare Workers, which freezes at epoch 0).
  const raw = process.env.NEXT_PUBLIC_BUILD_DATE?.trim() ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return { iso: raw, date: parsed };
    }
  }
  return {
    iso: FALLBACK_BUILD_DATE_ISO,
    date: new Date(`${FALLBACK_BUILD_DATE_ISO}T00:00:00Z`),
  };
}

const RESOLVED_BUILD_UPDATED = resolveBuildUpdatedDate();

export const BUILD_UPDATED_ISO = RESOLVED_BUILD_UPDATED.iso;
export const BUILD_UPDATED_DATE = RESOLVED_BUILD_UPDATED.date;
export const BUILD_UPDATED_ISO_FULL = RESOLVED_BUILD_UPDATED.date.toISOString();
export const BUILD_UPDATED_LABEL = `${MONTH_NAMES[BUILD_UPDATED_DATE.getUTCMonth()]!} ${BUILD_UPDATED_DATE.getUTCDate()}, ${BUILD_UPDATED_DATE.getUTCFullYear()}`;
