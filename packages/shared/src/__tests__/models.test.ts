import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  CURATED_MODELS,
  ELITE_MODELS,
  InMemoryReceiptStore,
  listPublicModels,
  OPTIONAL_BYOK_MODELS,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  WIRESEAL_HEADERS,
} from '../index.js';

describe('Dec-2026 Curated Top 12 Catalog, Zero-Operator-AI-Spend & Aliases', () => {
  it('curates exact 8 OpenRouter :free models + 4 Free BYOK superchargers (Top 12 total)', () => {
    expect(ELITE_MODELS).toHaveLength(8);
    expect(OPTIONAL_BYOK_MODELS).toHaveLength(4);
    expect(ALL_MODELS).toHaveLength(12);
    expect(CURATED_MODELS).toBe(ALL_MODELS);

    expect(ELITE_MODELS.map((m) => m.id)).toEqual([
      'prime-intellect/intellect-4:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
      'recursive/flint-v1.1:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ]);

    expect(OPTIONAL_BYOK_MODELS.map((m) => m.id)).toEqual([
      'moonshotai/kimi-k3.1-pro',
      'google/gemini-4-hydrogen',
      'opencode/deepseek-v4.1-flash-free',
      'qwen/qwen4-35b-a3b',
    ]);
  });

  it('structurally enforces 100% Zero-Operator-AI-Spend (every route requires user credential, zero dead slugs)', () => {
    const deadSlugs = new Set([
      'openai/gpt-oss-120b:free',
      'qwen/qwen3.8-27b:free',
      'nvidia/nemotron-3-120b-a12b:free',
      'deepseek/deepseek-v4.1-flash:free',
      'meta-llama/llama-4-scout:free',
    ]);

    for (const model of ALL_MODELS) {
      expect(model.routes.length).toBeGreaterThan(0);
      for (const route of model.routes) {
        expect(route.requiresUserCredential).toBe(true);
        expect(deadSlugs.has(route.upstreamModelId)).toBe(false);
        expect(['openrouter', 'nvidia-nim', 'opencode-zen', 'google-ai-studio', 'groq']).toContain(
          route.provider,
        );
      }

      // Comparison metadata for Beam Split B UI must be populated cleanly
      expect(model.bestFor.length).toBeGreaterThanOrEqual(4);
      expect(['reasoning', 'coding', 'vision', 'fast']).toContain(model.category);
      expect(['openrouter-free', 'free-byok']).toContain(model.accessMode);
      expect(model.typicalTokPerSec).toBeGreaterThan(0);
      for (const score of [model.scores.reasoning, model.scores.coding, model.scores.speed]) {
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    }
  });

  it('assigns Track A logprob probing exclusively to intellect-4 and flint-v1.1 and Track B to all others', () => {
    const trackAModels = ALL_MODELS.filter((m) => m.probeTrack === 'track-a-logprob').map((m) => m.id);
    expect(trackAModels).toEqual([
      'prime-intellect/intellect-4:free',
      'recursive/flint-v1.1:free',
    ]);

    for (const model of ALL_MODELS) {
      if (model.probeTrack === 'track-a-logprob') {
        expect(model.supportsLogprobs).toBe(true);
      } else {
        expect(model.supportsLogprobs).toBe(false);
      }
    }
  });

  it('resolves all 6 semantic aliases and Free BYOK compliance gates cleanly', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(6);
    expect(resolveModelOrAlias('wireseal/auto')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/flagship')?.resolvedModelId).toBe(
      'prime-intellect/intellect-4:free',
    );
    expect(resolveModelOrAlias('wireseal/reasoning')?.resolvedModelId).toBe(
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(resolveModelOrAlias('wireseal/coding')?.resolvedModelId).toBe('z-ai/glm-5.3:free');
    expect(resolveModelOrAlias('wireseal/vision')?.resolvedModelId).toBe(
      'nvidia/nemotron-3.5-super-vl:free',
    );
    expect(resolveModelOrAlias('wireseal/fast')?.resolvedModelId).toBe(
      'nvidia/nemotron-3.5-lightning:free',
    );
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    const gemini = resolveModelOrAlias('google/gemini-4-hydrogen')?.model;
    expect(gemini?.privacyPolicy).toBe('upstream-trains');
    expect(gemini?.complianceGate).toBe('google-geo');

    const kimi = resolveModelOrAlias('moonshotai/kimi-k3.1-pro')?.model;
    expect(kimi?.complianceGate).toBe('nim-non-commercial');

    const deepseek = resolveModelOrAlias('opencode/deepseek-v4.1-flash-free')?.model;
    expect(deepseek?.routes[0]?.provider).toBe('opencode-zen');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, accessMode, and category', () => {
    expect(listPublicModels()).toHaveLength(8);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(12);
    expect(listPublicModels({ accessMode: 'openrouter-free' })).toHaveLength(8);
    expect(listPublicModels({ accessMode: 'free-byok' })).toHaveLength(4);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'google/gemini-4-hydrogen',
      ),
    ).toBe(false);
    expect(listPublicModels({ category: 'fast' }).map((m) => m.id)).toEqual([
      'nvidia/nemotron-3.5-lightning:free',
    ]);
    expect(listPublicModels({ includeOptionalByok: true, category: 'fast' }).map((m) => m.id)).toEqual([
      'nvidia/nemotron-3.5-lightning:free',
      'qwen/qwen4-35b-a3b',
    ]);
  });

  it('exposes all canonical X-Wireseal-* headers and works with InMemoryReceiptStore', async () => {
    expect(WIRESEAL_HEADERS.RECEIPT_ID).toBe('X-Wireseal-Receipt-Id');
    expect(WIRESEAL_HEADERS.ALLOW_FALLBACK).toBe('X-Wireseal-Allow-Fallback');
    expect(WIRESEAL_HEADERS.PROVIDER_KEY).toBe('X-Provider-Key');

    const store = new InMemoryReceiptStore();
    expect(await store.getTreeSize()).toBe(0);
    const entry = await store.appendLogEntry({
      receiptId: 'rcpt_abcdefghijklmnopqrstuvwx',
      leafHashHex: 'a'.repeat(64),
      payloadJson: '{"v":1}',
    });
    expect(entry.merkleIndex).toBe(0);
    expect(await store.getTreeSize()).toBe(1);
    expect((await store.getLogEntry(0))?.receiptId).toBe('rcpt_abcdefghijklmnopqrstuvwx');
  });
});
