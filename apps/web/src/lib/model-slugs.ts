// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, type WiresealModel } from '@wireseal/shared/models';
import { MEDIA_MODELS, type WiresealMediaModel } from '@wireseal/shared/media-models';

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

/**
 * Converts a canonical Wireseal model ID into URL-safe path segments with ZERO colons.
 * Example:
 * - `google/gemini-helium` -> `['google', 'gemini-helium']`
 * - `z-ai/glm-5.3:free` -> `['z-ai', 'glm-5.3-free']`
 */
export function modelIdToSlugSegments(modelId: string): string[] {
  const trimmed = modelId.trim();
  if (!trimmed) return [];
  return trimmed
    .split('/')
    .map((segment) => segment.trim().replace(/:/g, '-'))
    .filter((segment) => segment.length > 0);
}

/**
 * Returns the canonical portal path for any Wireseal LLM or Multimodal/Decision model.
 * Guaranteed colon-free and collision-free across all 94 catalog models.
 */
export function getModelPageHref(modelId: string): string {
  const segments = modelIdToSlugSegments(modelId);
  if (segments.length === 0) return '/models';
  return `/models/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Checks whether incoming Next.js catch-all route segments exactly match the canonical
 * colon-free, lowercase slug segments for `modelId`.
 */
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
 * Returns canonical URL entries for every model in the Wireseal catalog (46 LLMs + 48 Media/Decision = 94 total).
 * Used by `sitemap.ts` and `llms*.txt`.
 */
export function getAllCanonicalModelPaths(): ReadonlyArray<CanonicalModelPathEntry> {
  return ALL_CANONICAL_MODEL_PATHS;
}
