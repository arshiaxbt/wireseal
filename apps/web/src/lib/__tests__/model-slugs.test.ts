// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  getAllCanonicalModelPaths,
  getModelPageHref,
  isCanonicalSlugSegments,
  modelIdToSlugSegments,
  resolveModelFromSlugSegments,
} from '../model-slugs';

describe('model-slugs canonical SEO routing', () => {
  const totalExpected = ALL_MODELS.length + MEDIA_MODELS.length;

  it('covers all 83 models (38 LLMs + 45 Media/Decision) with zero collisions and zero colons', () => {
    const entries = getAllCanonicalModelPaths();
    expect(ALL_MODELS.length).toBe(38);
    expect(MEDIA_MODELS.length).toBe(45);
    expect(entries.length).toBe(totalExpected);
    expect(entries.length).toBe(83);

    const seenPaths = new Set<string>();
    const seenIds = new Set<string>();

    for (const entry of entries) {
      expect(entry.path.startsWith('/models/')).toBe(true);
      expect(entry.path).not.toContain(':');
      expect(entry.path).not.toContain('%3A');
      expect(entry.path).not.toContain('%3a');
      expect(entry.releasedAt).toMatch(/^202[4-6]-\d{2}-\d{2}$/);
      expect(seenPaths.has(entry.path)).toBe(false);
      expect(seenIds.has(entry.id)).toBe(false);
      seenPaths.add(entry.path);
      seenIds.add(entry.id);
    }
  });

  it('round-trips every single LLM model bidirectionally', () => {
    for (const model of ALL_MODELS) {
      const segments = modelIdToSlugSegments(model.id);
      const href = getModelPageHref(model.id);

      expect(segments.length).toBeGreaterThanOrEqual(2);
      expect(segments.join('/')).not.toContain(':');
      expect(href).toBe(`/models/${segments.join('/')}`);
      expect(isCanonicalSlugSegments(segments, model.id)).toBe(true);

      const resolved = resolveModelFromSlugSegments(segments);
      expect(resolved).not.toBeNull();
      expect(resolved?.kind).toBe('llm');
      expect(resolved?.model.id).toBe(model.id);
    }
  });

  it('round-trips every single Media & Decision model bidirectionally', () => {
    for (const model of MEDIA_MODELS) {
      const segments = modelIdToSlugSegments(model.id);
      const href = getModelPageHref(model.id);

      expect(segments.length).toBeGreaterThanOrEqual(2);
      expect(segments.join('/')).not.toContain(':');
      expect(href).toBe(`/models/${segments.join('/')}`);
      expect(isCanonicalSlugSegments(segments, model.id)).toBe(true);

      const resolved = resolveModelFromSlugSegments(segments);
      expect(resolved).not.toBeNull();
      expect(resolved?.kind).toBe('media');
      expect(resolved?.model.id).toBe(model.id);
    }
  });

  it('replaces colons cleanly in canonical hrefs and accepts raw/encoded colon slugs for permanentRedirect', () => {
    expect(modelIdToSlugSegments('google/gemini-helium')).toEqual(['google', 'gemini-helium']);
    expect(getModelPageHref('google/gemini-helium')).toBe('/models/google/gemini-helium');

    expect(modelIdToSlugSegments('z-ai/glm-5.3:free')).toEqual(['z-ai', 'glm-5.3-free']);
    expect(getModelPageHref('z-ai/glm-5.3:free')).toBe('/models/z-ai/glm-5.3-free');

    // Raw colon slug resolves to the exact model, and is flagged non-canonical for 308 redirect
    const rawResolved = resolveModelFromSlugSegments(['z-ai', 'glm-5.3:free']);
    expect(rawResolved?.kind).toBe('llm');
    expect(rawResolved?.model.id).toBe('z-ai/glm-5.3:free');
    expect(isCanonicalSlugSegments(['z-ai', 'glm-5.3:free'], 'z-ai/glm-5.3:free')).toBe(false);

    // URL-encoded %3A colon slug resolves cleanly as well
    const encodedResolved = resolveModelFromSlugSegments(['z-ai', 'glm-5.3%3Afree']);
    expect(encodedResolved?.kind).toBe('llm');
    expect(encodedResolved?.model.id).toBe('z-ai/glm-5.3:free');
    expect(isCanonicalSlugSegments(['z-ai', 'glm-5.3%3Afree'], 'z-ai/glm-5.3:free')).toBe(false);

    // Decision model with :free suffix
    const decisionRaw = resolveModelFromSlugSegments(['perplexity', 'pplx-decider-v1.3:free']);
    expect(decisionRaw?.kind).toBe('media');
    expect(decisionRaw?.model.id).toBe('perplexity/pplx-decider-v1.3:free');
    expect(getModelPageHref('perplexity/pplx-decider-v1.3:free')).toBe(
      '/models/perplexity/pplx-decider-v1.3-free',
    );
    expect(
      isCanonicalSlugSegments(
        ['perplexity', 'pplx-decider-v1.3%3Afree'],
        'perplexity/pplx-decider-v1.3:free',
      ),
    ).toBe(false);

    // Case variants resolve and trigger canonical redirect
    const upperResolved = resolveModelFromSlugSegments(['Google', 'Gemini-Helium']);
    expect(upperResolved?.kind).toBe('llm');
    expect(upperResolved?.model.id).toBe('google/gemini-helium');
    expect(isCanonicalSlugSegments(['Google', 'Gemini-Helium'], 'google/gemini-helium')).toBe(
      false,
    );
  });

  it('returns null for unknown, empty, or malformed segments', () => {
    expect(resolveModelFromSlugSegments([])).toBeNull();
    expect(resolveModelFromSlugSegments([''])).toBeNull();
    expect(resolveModelFromSlugSegments(['nonexistent', 'model'])).toBeNull();
    expect(resolveModelFromSlugSegments(['google', 'gemini-helium', 'extra'])).toBeNull();
    expect(resolveModelFromSlugSegments(['%E0%A4%A'])).toBeNull();
  });
});
