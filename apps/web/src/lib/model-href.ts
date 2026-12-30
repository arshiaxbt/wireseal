// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Pure string helpers for canonical Wireseal model URLs.
 * Intentionally imports zero catalog data so lightweight client views like
 * `/observatory` do not pull `models.ts` / `media-models.ts` into their bundle.
 */

export function modelIdToSlugSegments(modelId: string): string[] {
  const trimmed = modelId.trim();
  if (!trimmed) return [];
  return trimmed
    .split('/')
    .map((segment) => segment.trim().replace(/:/g, '-'))
    .filter((segment) => segment.length > 0);
}

export function getModelPageHref(modelId: string): string {
  const segments = modelIdToSlugSegments(modelId);
  if (segments.length === 0) return '/models';
  return `/models/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

export function isCanonicalSlugSegments(
  segments: readonly string[],
  modelId: string,
): boolean {
  const canonical = modelIdToSlugSegments(modelId);
  if (segments.length !== canonical.length) return false;
  for (let i = 0; i < canonical.length; i++) {
    if (segments[i] !== canonical[i]) {
      return false;
    }
  }
  return true;
}
