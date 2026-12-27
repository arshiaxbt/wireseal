// SPDX-License-Identifier: AGPL-3.0-only
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface ScannerModule {
  diffGenericRows(
    providerId: string,
    mode: string,
    rows: readonly Record<string, unknown>[],
    existingRoutes: readonly { readonly upstreamModelId: string; readonly kind?: string }[],
  ): {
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
});
