import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  ELITE_MODELS,
  InMemoryReceiptStore,
  isCardFreeCloudflareSlug,
  listPublicModels,
  OPTIONAL_BYOK_MODELS,
  resolveModelOrAlias,
  SEMANTIC_ALIASES,
  WIRESEAL_HEADERS,
} from '../index.js';

describe('Elite 8 Zero-KYC catalog, aliases, and InMemoryReceiptStore', () => {
  it('strictly caps ELITE_MODELS at 8 models with expected canonical slugs', () => {
    expect(ELITE_MODELS).toHaveLength(8);
    expect(ELITE_MODELS.map((m) => m.id)).toEqual([
      'openai/gpt-oss-120b',
      'gemma-4-26b-a4b-it',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
      'nvidia/nemotron-3-120b-a12b',
      'deepseek-v4.1-flash',
      'z-ai/glm-5.3',
      'meta/llama-4-scout-17b-16e-instruct',
    ]);
  });

  it('never assigns paid-gated Cloudflare Workers AI slugs (e.g. deepseek-v4, glm-5.3) to free CF routes', () => {
    for (const model of ALL_MODELS) {
      for (const route of model.routes) {
        if (route.provider === 'cloudflare-workers-ai') {
          expect(isCardFreeCloudflareSlug(route.upstreamModelId)).toBe(true);
          expect(route.upstreamModelId).not.toMatch(/deepseek-v4/i);
          expect(route.upstreamModelId).not.toMatch(/glm-5\.3/i);
        }
      }
    }

    const deepseek = resolveModelOrAlias('deepseek-v4.1-flash');
    expect(deepseek?.model.routes.some((r) => r.provider === 'cloudflare-workers-ai')).toBe(false);
    const glm53 = resolveModelOrAlias('z-ai/glm-5.3');
    expect(glm53?.model.routes.some((r) => r.provider === 'cloudflare-workers-ai')).toBe(false);
  });

  it('resolves all 3 semantic aliases and optional BYOK models with compliance gates', () => {
    expect(SEMANTIC_ALIASES).toHaveLength(3);
    expect(resolveModelOrAlias('wireseal/reasoning')?.resolvedModelId).toBe('deepseek-v4.1-flash');
    expect(resolveModelOrAlias('wireseal/coding')?.resolvedModelId).toBe('openai/gpt-oss-120b');
    expect(resolveModelOrAlias('wireseal/fast')?.resolvedModelId).toBe('openai/gpt-oss-20b');
    expect(resolveModelOrAlias('nonexistent/model')).toBeNull();

    expect(OPTIONAL_BYOK_MODELS.map((m) => m.id)).toEqual([
      'gemini-4-hydrogen',
      'nvidia/nemotron-3-ultra-550b-a55b',
      'gemma-4-31b-it',
    ]);

    const gemini = resolveModelOrAlias('gemini-4-hydrogen')?.model;
    expect(gemini?.privacyPolicy).toBe('upstream-trains');
    expect(gemini?.complianceGate).toBe('google-geo');

    const ultra = resolveModelOrAlias('nvidia/nemotron-3-ultra-550b-a55b')?.model;
    expect(ultra?.complianceGate).toBe('nim-non-commercial');
  });

  it('filters listPublicModels by zdrOnly, includeOptionalByok, and category', () => {
    expect(listPublicModels()).toHaveLength(8);
    expect(listPublicModels({ includeOptionalByok: true })).toHaveLength(11);
    expect(
      listPublicModels({ includeOptionalByok: true, zdrOnly: true }).some(
        (m) => m.id === 'gemini-4-hydrogen',
      ),
    ).toBe(false);
    expect(listPublicModels({ category: 'fast' }).map((m) => m.id)).toEqual(['openai/gpt-oss-20b']);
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
