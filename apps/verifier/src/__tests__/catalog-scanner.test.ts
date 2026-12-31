// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

interface ScannerModule {
  STRICT_ZDR_PROVIDER_ALLOWLIST: ReadonlySet<string>;
  detectModelIdentityMismatches(
    allModels: readonly Record<string, unknown>[],
    mediaModels?: readonly Record<string, unknown>[],
  ): Array<{ wiresealId: string; provider: string; upstreamModelId: string; reason: string }>;
  detectPricingEntitlementDrift(
    htmlOrText: string,
    providerId: string,
  ): { provider: string; matchedPhrase: string; snippet: string } | null;
  diffBlockRunRows(payload: unknown, routes: unknown[]): { paidFlips: unknown[]; retired: unknown[]; liveFreeCount: number };
  shouldHoldScannerIssue(summary: unknown): boolean;
  loadCurrentCatalog(): Promise<{
    schemaIssues: string[];
    zdrMismatches: unknown[];
    identityMismatches: unknown[];
    excludedZdrRoutes: Array<{ provider: string; reason: string }>;
  }>;
  validReleaseDate(value: unknown): boolean;
  formatMarkdown(summary: Record<string, unknown>): string;
  probePublicReachability(meta: { signupUrl: string }): Promise<{ kind: string; error?: string }>;
  reconcileZdr(route: Record<string, string>, inventory: Record<string, unknown>[], providerPolicy?: string): string | null;
  diffGenericRows(
    providerId: string,
    mode: string,
    rows: readonly Record<string, unknown>[],
    existingRoutes: readonly { readonly upstreamModelId: string; readonly kind?: string }[],
    filterSuggestion?: (id: string) => boolean,
    filterFree?: (row: unknown, id: string) => boolean,
  ): {
    readonly liveFreeCount: number;
    readonly paidFlips: readonly { readonly upstreamModelId: string }[];
    readonly newModels: readonly {
      readonly id: string;
      readonly contextLength: number;
      readonly created: string | null;
    }[];
  };
  extractRowPricingFields(row: Record<string, unknown>): { readonly isFree: boolean } | null;
  summarizeDiscoveryGaps(
    catalog: {
      readonly allModels: readonly {
        readonly id: string;
        readonly routes: readonly { readonly provider: string; readonly upstreamModelId: string }[];
      }[];
    },
    results: readonly {
      readonly provider: string;
      readonly newModels: readonly {
        readonly id: string;
        readonly contextLength?: number;
        readonly created?: string | null;
      }[];
    }[],
  ): {
    readonly missingRoutesForExistingModels: readonly {
      readonly wiresealModelId: string;
      readonly provider: string;
      readonly upstreamModelId: string;
      readonly contextLength: number;
      readonly created: string | null;
    }[];
    readonly brandNewModels: readonly {
      readonly normalizedKey: string;
      readonly providers: readonly string[];
      readonly latestCreated: string | null;
    }[];
  };
}

async function loadScanner(): Promise<ScannerModule> {
  const scannerUrl = pathToFileURL(
    resolve(process.cwd(), '../../scripts/scan-free-models.mjs'),
  ).href;
  return (await import(scannerUrl)) as ScannerModule;
}

describe('Free-model catalog scanner discovery & tier filtering', () => {
  it('does not retire or flag unavailable free BlockRun models and holds incomplete all-clear scans', async () => {
    const { diffBlockRunRows, shouldHoldScannerIssue } = await loadScanner();
    const diff = diffBlockRunRows({ data: [{ id: 'm', billing_mode: 'free', available: false }] },
      [{ upstreamModelId: 'm' }]);
    expect(diff).toMatchObject({ paidFlips: [], retired: [], liveFreeCount: 0 });
    const base = { zdrMismatches: [], schemaIssues: [] };
    expect(shouldHoldScannerIssue({ ...base, totals: { unreachable: 1 } })).toBe(true);
    expect(shouldHoldScannerIssue({ ...base, totals: { unreachable: 0 } })).toBe(false);
    expect(shouldHoldScannerIssue({ ...base, totals: { unreachable: 1, paidFlips: 1 } })).toBe(false);
  });

  it('accepts GLM-4.6V-Flash, rejects impossible calendar dates and identifies offending models', async () => {
    const { validReleaseDate, formatMarkdown } = await loadScanner();
    expect(validReleaseDate('2025-12-08')).toBe(true);
    expect(validReleaseDate('2024-02-29')).toBe(true);
    for (const bad of ['2025-02-29', '2026-04-31', '2026', '2026-01-01T00:00:00Z', null]) {
      expect(validReleaseDate(bad)).toBe(false);
    }
    expect(formatMarkdown({
      scannedAt: '2026-05-01', catalog: {}, results: [], totals: {}, schemaIssues: ['Invalid date for vendor/model'],
    })).toContain('vendor/model');
  });

  it('reconciles the built catalog against live inventory without admitting a paid sibling', async () => {
    const { loadCurrentCatalog } = await loadScanner();
    const probe = vi.fn(async () => Response.json({
      data: [{ model_id: 'google/gemma-4-31b-it', status: 0, safety_retention: false }],
    }));
    vi.stubGlobal('fetch', probe);
    try {
      const catalog = await loadCurrentCatalog();
      expect(probe).toHaveBeenCalledWith('https://openrouter.ai/api/v1/endpoints/zdr', expect.anything());
      expect(catalog.schemaIssues).toEqual([]);
      expect(catalog.zdrMismatches).toEqual([]);
      expect(catalog.excludedZdrRoutes).toContainEqual(expect.objectContaining({
        wiresealId: 'google/gemma-4-31b-it:free', provider: 'openrouter', reason: 'no-live-strict-endpoint',
      }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a missing documentation page even when its host is reachable', async () => {
    const { probePublicReachability } = await loadScanner();
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    try {
      expect(await probePublicReachability({ signupUrl: 'https://example.test/missing' }))
        .toMatchObject({ kind: 'unreachable', error: expect.stringContaining('404') });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('checks exact active ZDR endpoints, safety retention and separate account requirements', async () => {
    const { reconcileZdr } = await loadScanner();
    const route = { provider: 'openrouter', upstreamModelId: 'vendor/model:free', privacyPolicy: 'zdr' };
    const endpoint = { model_id: route.upstreamModelId, status: 0, safety_retention: false };
    for (const mismatch of [{ status: 1 }, { safety_retention: true }, { model_id: 'vendor/model' }]) {
      expect(reconcileZdr(route, [{ ...endpoint, ...mismatch }])).toBe('no-live-strict-endpoint');
    }
    expect(reconcileZdr(route, [endpoint])).toBe('account-policy-unverified');
    expect(reconcileZdr({ ...route, provider: 'groq' }, [])).toBe('organization-opt-in-required');
    expect(reconcileZdr({ ...route, privacyPolicy: 'upstream-trains' }, [])).toBeNull();
  });

  it('never truncates new models alphabetically at 15 and sorts newest-first', async () => {
    const { diffGenericRows } = await loadScanner();
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: `aaa-org/older-model-${String(i).padStart(2, '0')}`,
      created: 1_700_000_000 + i * 60,
      context_length: 32_768,
    }));
    rows.push(
      { id: 'tencent/hy4.1-flash', created: 1_798_084_902, context_length: 1_048_576 },
      { id: 'meta/muse-glimmer-30b', created: 1_793_404_800, context_length: 131_072 },
    );

    const result = diffGenericRows('test-provider', 'public-catalog', rows, []);
    expect(result.newModels).toHaveLength(27);
    expect(result.newModels[0]).toMatchObject({
      id: 'tencent/hy4.1-flash',
      contextLength: 1_048_576,
      created: '2026-12-24',
    });
    expect(result.newModels[1]).toMatchObject({
      id: 'meta/muse-glimmer-30b',
      contextLength: 131_072,
    });
  });

  it('lets explicit charges veto stale free tiers and provider suffix rules', async () => {
    const { diffGenericRows, extractRowPricingFields } = await loadScanner();
    const rows = [
      { id: 'sample/previous-free', tier: 'free', pricing: { prompt: 1, completion: 0 } },
      { id: 'sample/removed-free', is_free: false },
      { id: 'sample/metered-free', tier: 'free', pricing: { rate: 1 } },
      { id: 'sample/hidden-free', pricing: [{ prompt: 0, completion: 0 }, { per_image: 0.1 }] },
      { id: 'sample/current-free', tier: 'free', pricing: { prompt: 0, completion: 0 } },
      { id: 'sample/private', pricing: { prompt: 0, completion: 0 } },
    ];
    for (const row of rows.slice(0, 4)) expect(extractRowPricingFields(row)?.isFree).toBe(false);
    const tracked = rows.slice(0, 2).map(row => ({ upstreamModelId: row.id }));
    const result = diffGenericRows('malibu', 'public-catalog', rows, tracked, undefined,
      (_row, id) => id.endsWith('-free'));
    expect(result.liveFreeCount).toBe(1);
    expect(result.newModels.map(row => row.id)).toEqual(['sample/current-free']);
    expect(result.paidFlips.map(row => row.upstreamModelId)).toEqual(tracked.map(row => row.upstreamModelId));
  });

  it('uses the runtime Requesty eligibility rule for new models without reporting unknown prices as paid', async () => {
    const { diffGenericRows } = await loadScanner();
    const rows = [
      { id: 'sample/existing' },
      { id: 'sample/incomplete', pricing: { prompt: 0 } },
      { id: 'sample/current', pricing: { prompt: 0, completion: 0 } },
      { id: 'sample/legacy', pricing: [0, '0'] },
    ];
    const result = diffGenericRows('requesty', 'public-catalog', rows, [{ upstreamModelId: 'sample/existing' }]);
    expect(result.newModels.map(row => row.id)).toEqual(['sample/current', 'sample/legacy']);
    expect(result.paidFlips).toEqual([]);
  });

  it('recognizes explicit paid tiers, per-million pricing, and ZenMux pricings', async () => {
    const { extractRowPricingFields } = await loadScanner();
    expect(extractRowPricingFields({ id: 'plugsky-micro', tier: 'free' })?.isFree).toBe(true);
    expect(extractRowPricingFields({ id: 'plugsky-glimmer-30b', tier: 'paid' })?.isFree).toBe(false);
    expect(
      extractRowPricingFields({
        id: 'meta/muse-glimmer-30b',
        pricing: { prompt_per_million: 0.24, completion_per_million: 1.1 },
      })?.isFree,
    ).toBe(false);
    expect(
      extractRowPricingFields({
        id: 'z-ai/glm-4.7-flash-free',
        pricings: { prompt: [{ value: 0 }], completion: [{ value: 0 }] },
      })?.isFree,
    ).toBe(true);
  });

  it('matches -free routes to existing canonical models and groups unmapped models newest-first', async () => {
    const { summarizeDiscoveryGaps } = await loadScanner();
    const catalog = {
      allModels: [
        {
          id: 'openai/gpt-6-luna',
          routes: [{ provider: 'coarena', upstreamModelId: 'gpt-6-luna' }],
        },
      ],
    };
    const results = [
      {
        provider: 'malibu',
        newModels: [{ id: 'gpt-6-luna-free', contextLength: 131_072, created: '2026-12-27' }],
      },
      {
        provider: 'synap402',
        newModels: [{ id: 'meta/muse-glimmer-30b', contextLength: 131_072, created: '2026-10-31' }],
      },
      {
        provider: 'runcrate',
        newModels: [{ id: 'meta-models/Muse-Glimmer-30B', contextLength: 131_072, created: '2026-10-31' }],
      },
    ];

    const { missingRoutesForExistingModels, brandNewModels } = summarizeDiscoveryGaps(catalog, results);
    expect(missingRoutesForExistingModels).toEqual([
      {
        wiresealModelId: 'openai/gpt-6-luna',
        provider: 'malibu',
        upstreamModelId: 'gpt-6-luna-free',
        contextLength: 131_072,
        created: '2026-12-27',
      },
    ]);
    expect(brandNewModels).toHaveLength(1);
    expect(brandNewModels[0]).toMatchObject({
      normalizedKey: 'museglimmer30b',
      providers: ['synap402', 'runcrate'],
      latestCreated: '2026-10-31',
    });
  });

  it('enforces strict ZDR allowlist, catches cross-family model-identity mismatches, detects pricing drift, and ensures workflow always alerts on partial scans', async () => {
    const {
      STRICT_ZDR_PROVIDER_ALLOWLIST,
      detectModelIdentityMismatches,
      detectPricingEntitlementDrift,
      reconcileZdr,
      shouldHoldScannerIssue,
      loadCurrentCatalog,
      formatMarkdown,
    } = await loadScanner();

    // 1. Strict ZDR allowlist permits ONLY documented ZDR providers (cloudflare-workers-ai, munito, moondream)
    expect([...STRICT_ZDR_PROVIDER_ALLOWLIST]).toEqual([
      'cloudflare-workers-ai',
      'munito',
      'moondream',
    ]);
    expect(
      reconcileZdr(
        { provider: 'vaaya', upstreamModelId: 'm', privacyPolicy: 'zdr' },
        [],
        'zdr',
      ),
    ).toBe('not-in-strict-zdr-allowlist');
    expect(
      reconcileZdr(
        { provider: 'cloudflare-workers-ai', upstreamModelId: '@cf/openai/gpt-oss-120b', privacyPolicy: 'zdr' },
        [],
        'zdr',
      ),
    ).toBeNull();
    expect(
      reconcileZdr(
        { provider: 'munito', upstreamModelId: 'deepseek-ai/deepseek-v4.1-flash-1214', privacyPolicy: 'zdr' },
        [],
        'zdr',
      ),
    ).toBeNull();
    expect(
      reconcileZdr(
        { provider: 'moondream', upstreamModelId: 'moondream/moondream3-preview', privacyPolicy: 'zdr' },
        [],
        'zdr',
      ),
    ).toBeNull();

    // 2. Cross-family model-identity mismatch detector catches BAAI/bge-m3 under qwen & VL->text swaps
    const badMismatches = detectModelIdentityMismatches(
      [
        {
          id: 'nvidia/nemotron-3.5-super-vl:free',
          routes: [{ provider: 'blockrun', upstreamModelId: 'nvidia/nemotron-3-super-120b' }],
        },
        {
          id: 'deepseek/deepseek-v4.1-flash-1214',
          routes: [{ provider: 'mock', upstreamModelId: 'qwen/qwen3-32b' }],
        },
      ],
      [
        {
          id: 'qwen/qwen3-embedding-8b:free',
          routes: [{ provider: 'gonka', upstreamModelId: 'BAAI/bge-m3' }],
        },
      ],
    );
    expect(badMismatches).toHaveLength(3);
    expect(badMismatches.map((m) => m.wiresealId)).toEqual([
      'nvidia/nemotron-3.5-super-vl:free',
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3-embedding-8b:free',
    ]);

    // 3. Pricing/entitlement drift detector flags shutdown notices and ignores "no credit card required"
    expect(
      detectPricingEntitlementDrift(
        '<html><body><p>Notice: Our free tier has ended as of today.</p></body></html>',
        'example',
      ),
    ).toMatchObject({ provider: 'example' });
    expect(
      detectPricingEntitlementDrift(
        '<html><body><p>Get started free — no credit card required. Paid plans available.</p></body></html>',
        'example',
      ),
    ).toBeNull();

    // 4. Current live catalog has zero identity mismatches & zero ZDR mismatches
    vi.stubGlobal('fetch', async () => Response.json({ data: [{ model_id: 'x', status: 0, safety_retention: false }] }));
    try {
      const catalog = await loadCurrentCatalog();
      expect(catalog.identityMismatches).toEqual([]);
      expect(catalog.zdrMismatches).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }

    // 5. Partial-coverage issue hold respects identityMismatches & pricingDrifts, and Markdown renders warnings
    expect(
      shouldHoldScannerIssue({
        totals: { unreachable: 2, paidFlips: 0, retired: 0 },
        zdrMismatches: [],
        identityMismatches: [{ wiresealId: 'qwen/a', provider: 'p', upstreamModelId: 'bge-m3', reason: 'cross-family-upstream-mismatch' }],
        pricingDrifts: [],
        schemaIssues: [],
      }),
    ).toBe(false);
    const md = formatMarkdown({
      scannedAt: '2026-12-30',
      catalog: { llmCount: 54, mediaCount: 51, providerCount: 48 },
      results: [],
      totals: { unreachable: 1, paidFlips: 0, retired: 0, newModels: 0 },
      zdrMismatches: [],
      identityMismatches: [{ wiresealId: 'qwen/a', provider: 'p', upstreamModelId: 'bge-m3', reason: 'cross-family-upstream-mismatch' }],
      pricingDrifts: [{ provider: 'p', url: 'https://example.test/pricing', matchedPhrase: 'free tier has ended' }],
      schemaIssues: [],
    });
    expect(md).toContain('## Model-Identity Mismatch Alerts');
    expect(md).toContain('## Pricing & Entitlement Drift Alerts');
    expect(md).toContain('## Partial Coverage Warning');

    // 6. GitHub Actions workflow runs publish/issue step with if: always() and checks identityMismatches
    const workflow = readFileSync(
      resolve(process.cwd(), '../../.github/workflows/free-model-scanner.yml'),
      'utf8',
    );
    expect(workflow).toContain('if: always()');
    expect(workflow).toContain('identityMismatches');
    expect(workflow).toContain('pricingDrifts');
  });
});
