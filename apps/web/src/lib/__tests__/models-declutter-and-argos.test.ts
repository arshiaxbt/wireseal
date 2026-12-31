// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { groupModelsByBrand } from '@/components/beam-split-models/catalog-helpers';
import { deriveQuotaInfo } from '@/lib/directory-quota';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';

const REPO_ROOT = resolve(import.meta.dirname, '../../../../..');
const WEB_ROOT = resolve(import.meta.dirname, '../../..');

function readRepo(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

function readWeb(relPath: string): string {
  return readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
}

describe('/models declutter, unified provider privacy pills, Argos CI OIDC & benchmark sync guards', () => {
  it('removes inline Arena badges, expanded Arena detail, and bottom Arena strip from /models while preserving CC BY 4.0 attribution in shared/API/docs', () => {
    const modelsSrc = readWeb('src/components/beam-split-models.tsx');
    expect(modelsSrc).not.toContain('data-arena-badge');
    expect(modelsSrc).not.toContain('data-arena-detail');
    expect(modelsSrc).not.toContain('data-arena-attribution');
    expect(modelsSrc).not.toContain('formatArenaRowBadge');
    expect(modelsSrc).not.toContain('formatArenaDetailSummary');
    expect(modelsSrc).not.toContain('ARENA_BENCHMARK_META');

    // CC-BY-4.0 attribution remains intact in shared data, llms.txt, openapi.json, and model detail pages
    const sharedBenchmarks = readRepo('packages/shared/src/arena-benchmarks.json');
    expect(sharedBenchmarks).toContain('CC-BY-4.0');
    expect(readWeb('src/app/llms.txt/route.ts')).toContain('ARENA_BENCHMARK_META');
    expect(readWeb('src/app/openapi.json/route.ts')).toContain('ARENA_BENCHMARK_META');
    expect(readWeb('src/app/models/[...slug]/page.tsx')).toContain('ARENA_BENCHMARK_META');
  });

  it('keeps official Arena Elo ordering active under the hood in groupModelsByBrand', () => {
    const entries: EnrichedModelEntry[] = ALL_MODELS.map((model) => {
      const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model);
      return {
        id: model.id,
        modelId: model.id,
        model,
        aliasIds: [],
        activeProvider,
        quotaBadge,
        quotaSource,
        liveAvailable: true,
        verificationState: 'catalog-live',
        trustScore: null,
        passive: {
          observedCalls24h: 0,
          successCount24h: 0,
          rateLimit429Count24h: 0,
          p50TtftMs: null,
          p50TokPerSec: null,
          modelMatchPct: null,
          toolSafetyPct: null,
          silentSwapCount24h: 0,
          toolBlockCount24h: 0,
          lastObservedAt: null,
        },
        hourly24h: [],
        quantization: null,
        latestReceiptId: null,
        latestReceiptAt: null,
        latestReceipt: null,
      };
    });

    const grouped = groupModelsByBrand(entries);
    expect(grouped.length).toBeGreaterThan(5);

    // Every ranked brand appears ahead of unranked brands, ordered by highest Arena composite Elo
    let seenUnrankedBrand = false;
    let prevBestElo = Number.POSITIVE_INFINITY;
    for (const group of grouped) {
      const bestElo = group.models.reduce<number | null>((best, entry) => {
        const b = entry.model.benchmark;
        if (b?.status === 'ranked' && b.compositeElo !== null) {
          return best === null || b.compositeElo > best ? b.compositeElo : best;
        }
        return best;
      }, null);

      if (bestElo === null) {
        seenUnrankedBrand = true;
      } else {
        expect(seenUnrankedBrand).toBe(false);
        expect(bestElo).toBeLessThanOrEqual(prevBestElo);
        prevBestElo = bestElo;
      }
    }
  });

  it('removes duplicate header privacy pills next to Auto-failover pools and uses one uniform right-aligned privacy pill per provider across all 12 locales', () => {
    const modelsSrc = readWeb('src/components/beam-split-models.tsx');
    expect(modelsSrc).not.toContain('renderPrivacy(');
    expect(modelsSrc).not.toContain('renderMixedZdrHint(');
    expect(modelsSrc).not.toContain('data-mixed-zdr-hint');
    expect(modelsSrc).toContain('ui.routePrivacyNoTrain');
    expect(modelsSrc).toContain('ui.routePrivacyTrains');
    expect(modelsSrc).toContain('data-route-privacy={route.privacyPolicy}');
    // ZDR filter toggle remains wired cleanly
    expect(modelsSrc).toContain('setZdrOnly');

    for (const locale of SUPPORTED_LOCALES) {
      const ui = getServerMessages(locale).extras.modelsUi;
      expect(ui.routePrivacyNoTrain.trim().length, `${locale}.routePrivacyNoTrain`).toBeGreaterThan(0);
      expect(ui.routePrivacyTrains.trim().length, `${locale}.routePrivacyTrains`).toBeGreaterThan(0);
      // Never stack "Not ZDR" / "Non-ZDR" alongside training status
      expect(ui.routePrivacyNoTrain, `${locale}.routePrivacyNoTrain`).not.toMatch(/non-zdr|not zdr|بدون zdr|غير zdr/i);
      expect(ui.routePrivacyTrains, `${locale}.routePrivacyTrains`).not.toMatch(/non-zdr|not zdr|بدون zdr|غير zdr/i);
      expect(ui.routePrivacyTrains, `${locale}.routePrivacyTrains`).not.toContain('/');
    }
  });

  it('wires Argos CI OIDC tokenlessly in CI/Playwright and fetches existing PR branch before force-with-lease in sync-benchmarks.yml', () => {
    const ciYml = readRepo('.github/workflows/ci.yml');
    const e2eSection = ciYml.split('\n  e2e:\n')[1] ?? '';
    expect(e2eSection).toContain('id-token: write');
    expect(e2eSection).toContain('.github/ci-e2e/node_modules/@argos-ci');
    expect(ciYml).not.toContain('ARGOS_TOKEN');

    const pwConfig = readWeb('playwright.config.ts');
    expect(pwConfig).toContain("'@argos-ci/playwright/reporter'");
    expect(pwConfig).toContain('uploadToArgos: isCI');
    expect(pwConfig).toContain('--disable-lcd-text');
    expect(pwConfig).toContain('--font-render-hinting=none');

    const syncYml = readRepo('.github/workflows/sync-benchmarks.yml');
    const fetchIdx = syncYml.indexOf('git fetch origin "${BRANCH}" || true');
    const pushIdx = syncYml.indexOf('git push --force-with-lease origin "${BRANCH}"');
    expect(fetchIdx).toBeGreaterThan(-1);
    expect(pushIdx).toBeGreaterThan(fetchIdx);
  });
});
