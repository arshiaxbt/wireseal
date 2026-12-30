// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, type WiresealModel } from '@wireseal/shared/models';
import { MEDIA_MODELS, type WiresealMediaModel } from '@wireseal/shared/media-models';
import { getModelPageHref, isCanonicalSlugSegments, modelIdToSlugSegments } from './model-href';

export { getModelPageHref, isCanonicalSlugSegments, modelIdToSlugSegments };

export type ResolvedCatalogModel =
  | { readonly kind: 'llm'; readonly model: WiresealModel }
  | { readonly kind: 'media'; readonly model: WiresealMediaModel };

export interface CanonicalModelPathEntry {
  readonly id: string;
  readonly path: string;
  readonly kind: 'llm' | 'media';
  readonly isFlagship: boolean;
  readonly releasedAt: string;
}

const DEFAULT_RELEASED_AT = '2026-01-01';

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const MODEL_LOOKUP_BY_KEY = new Map<string, ResolvedCatalogModel>();

function registerCatalogModel(entry: ResolvedCatalogModel): void {
  const canonicalKey = modelIdToSlugSegments(entry.model.id).join('/').toLowerCase();
  const rawKey = entry.model.id.trim().toLowerCase();

  if (canonicalKey && !MODEL_LOOKUP_BY_KEY.has(canonicalKey)) {
    MODEL_LOOKUP_BY_KEY.set(canonicalKey, entry);
  }
  if (rawKey && !MODEL_LOOKUP_BY_KEY.has(rawKey)) {
    MODEL_LOOKUP_BY_KEY.set(rawKey, entry);
  }
}

for (const model of ALL_MODELS) {
  registerCatalogModel({ kind: 'llm', model });
}

for (const model of MEDIA_MODELS) {
  registerCatalogModel({ kind: 'media', model });
}

/**
 * Resolves Next.js `[...slug]` segments back to a Wireseal LLM or Media/Decision model.
 * Accepts canonical colon-free slugs (`['z-ai', 'glm-5.3-free']`), raw colon IDs
 * (`['z-ai', 'glm-5.3:free']`), URL-encoded colon IDs (`['z-ai', 'glm-5.3%3Afree']`),
 * and case variants so callers can `permanentRedirect` non-canonical requests cleanly.
 */
export function resolveModelFromSlugSegments(
  segments: readonly string[],
): ResolvedCatalogModel | null {
  if (!Array.isArray(segments) || segments.length === 0) {
    return null;
  }

  const decodedParts = segments
    .map((segment) => safeDecodeSegment(segment).trim())
    .filter((segment) => segment.length > 0);

  if (decodedParts.length === 0) {
    return null;
  }

  const directKey = decodedParts.join('/').toLowerCase();
  const directHit = MODEL_LOOKUP_BY_KEY.get(directKey);
  if (directHit) {
    return directHit;
  }

  // Also support mixed colon/encoded forms by normalizing `:` -> `-`
  const normalizedKey = decodedParts.map((part) => part.replace(/:/g, '-')).join('/').toLowerCase();
  return MODEL_LOOKUP_BY_KEY.get(normalizedKey) ?? null;
}

const ALL_CANONICAL_MODEL_PATHS: readonly CanonicalModelPathEntry[] = [
  ...ALL_MODELS.map((model): CanonicalModelPathEntry => ({
    id: model.id,
    path: getModelPageHref(model.id),
    kind: 'llm',
    isFlagship: Boolean(model.isFlagship),
    releasedAt: model.releasedAt ?? DEFAULT_RELEASED_AT,
  })),
  ...MEDIA_MODELS.map((model): CanonicalModelPathEntry => ({
    id: model.id,
    path: getModelPageHref(model.id),
    kind: 'media',
    isFlagship: Boolean(model.isFlagship),
    releasedAt: model.releasedAt ?? DEFAULT_RELEASED_AT,
  })),
];

/**
 * Returns canonical URL entries for every model in the Wireseal catalog.
 * Used by `sitemap.ts` and `llms*.txt`.
 */
export function getAllCanonicalModelPaths(): ReadonlyArray<CanonicalModelPathEntry> {
  return ALL_CANONICAL_MODEL_PATHS;
}
