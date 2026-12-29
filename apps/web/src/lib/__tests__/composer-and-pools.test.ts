// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import { foldChainPools } from '../chain-pools';
import { buildWiresealChatHeaders, DEFAULT_CHAT_MODIFIERS } from '../chat-stream';
import { createEmptyAccountQuotaSnapshot } from '../model-quota';
import { estimateCompactSavings, previewPrompt } from '../prompt-xray';

describe('Fold by pool', () => {
  const groq = {
    provider: 'groq',
    upstreamModelId: 'a',
    privacyPolicy: 'zdr',
    priority: 1,
  } as const;
  const nvidia = {
    provider: 'nvidia-nim',
    upstreamModelId: 'b',
    privacyPolicy: 'upstream-logs-no-train',
    priority: 2,
  } as const;
  const entries = [
    { model: { id: 'm1', name: 'One', routes: [groq, { ...groq, upstreamModelId: 'alias' }] } },
    { model: { id: 'm2', name: 'Two', routes: [groq, nvidia] } },
  ];
  const snapshot = {
    ...createEmptyAccountQuotaSnapshot(100),
    signedIn: true,
    credentialCounts: { groq: 3, 'nvidia-nim': 1 },
    activeCooldowns: [
      {
        provider: 'groq',
        keyLabel: 'key-1',
        reason: 'limited',
        cooldownUntilMs: 200,
        remainingSeconds: 1,
      },
    ],
  };

  it('counts healthy slots per provider once across aliases and shared models', () => {
    const result = foldChainPools(entries, new Set(), false, snapshot, 100);
    expect(result).toMatchObject({
      modelCount: 2,
      poolCount: 3,
      zdrPools: 2,
      singleProvider: undefined,
    });
    expect(result.providers).toMatchObject([
      { id: 'groq', models: ['One', 'Two'], pools: 2 },
      { id: 'nvidia-nim', models: ['Two'], pools: 1 },
    ]);
    expect(foldChainPools(entries, new Set(), false, snapshot, 201).poolCount).toBe(4);
  });

  it('excludes offline, pruned and non-ZDR routes and flags a shared provider even with multiple keys', () => {
    for (const result of [
      foldChainPools(entries, new Set(), true, snapshot, 100),
      foldChainPools(entries, new Set(['nvidia-nim']), false, snapshot, 100),
      foldChainPools(
        entries.map((entry) => ({ ...entry, offlineRouteKeys: ['nvidia-nim:b'] })),
        new Set(),
        false,
        snapshot,
        100,
      ),
    ]) {
      expect(result.providers).toHaveLength(1);
      expect(result).toMatchObject({ poolCount: 2, singleProvider: 'groq' });
    }
    expect(foldChainPools(entries, new Set(['groq']), true, snapshot, 100).poolCount).toBe(0);
    expect(
      foldChainPools(entries, new Set(), false, createEmptyAccountQuotaSnapshot(), 100).poolCount,
    ).toBe(0);
  });
});

describe('Composer X-ray', () => {
  it('folds platform keys, a bearer token, environment values and email without changing surrounding text', () => {
    const suffix = 'aB2'.repeat(12);
    const keys = ['sk-', 'wsl_live_', 'ghp_', 'AIza'].map((prefix) => prefix + suffix);
    const aws = 'AKIA' + 'A1'.repeat(8);
    const draft = `京都 ${keys.join(' ')} ${aws} Bearer ${suffix}\nSECRET=long-value TOKEN='${keys[0]}' DB_PASSWORD="quoted value" Zürich me+demo@example.org`;
    const parts = previewPrompt(draft);
    expect(parts.filter((p) => p === null)).toHaveLength(10);
    expect(parts.map((p) => p ?? '*').join('')).toBe(
      `京都 * * * * * Bearer *\nSECRET=* TOKEN='*' DB_PASSWORD="*" Zürich *`,
    );
    expect(draft).toContain(suffix);
    expect(parts.join('')).not.toContain(suffix);
  });

  it('preserves placeholders, ordinary prose and literal marker text', () => {
    const draft = 'TOKEN=$MY_TOKEN SECRET=example_value PASSWORD=****** [REDACTED_KEY] keep 京都';
    expect(previewPrompt(draft)).toEqual([draft]);
    expect(previewPrompt('')).toEqual([]);
  });

  it('estimates compact savings only in eligible history and opts in through the real request header', () => {
    const dump = { content: 'a1'.repeat(800) };
    const recent = [dump, dump, dump];
    expect(estimateCompactSavings(recent)).toBe(0);
    expect(estimateCompactSavings([dump, ...recent])).toBeGreaterThan(300);
    expect(estimateCompactSavings([{ content: 'ordinary prose' }, ...recent])).toBe(0);
    const headers = (compact: boolean) =>
      buildWiresealChatHeaders({
        threadId: 'test',
        apiKey: 'fixture',
        modifiers: { ...DEFAULT_CHAT_MODIFIERS, compact },
      });
    expect(headers(false)[WIRESEAL_HEADERS.COMPACT]).toBeUndefined();
    expect(headers(true)[WIRESEAL_HEADERS.COMPACT]).toBe('true');
  });
});
