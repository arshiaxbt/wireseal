#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wireseal Daily Free-Model Catalog Scanner ($0.00 cost)
 *
 * Polls public /v1/models endpoints of zero-card recurring providers (plus optional
 * BYOK providers when env keys are configured in GitHub Actions Secrets) and diffs
 * live upstream free catalogs against `@wireseal/shared`:
 *   1. NEW free models available upstream that are not yet in Wireseal
 *   2. RETIRED routes currently in Wireseal that disappeared upstream
 *   3. PAID-FLIP TRAPS where a Wireseal-routed model is no longer $0.00
 *
 * Usage:
 *   node scripts/scan-free-models.mjs [--json] [--markdown] [--out <file>]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const USER_AGENT = 'Wireseal-Catalog-Scanner/1.0 (+https://wireseal.dev)';
const FETCH_TIMEOUT_MS = 15_000;

/** Known retired/low-signal or legacy prefixes to skip from noisy new-model suggestions. */
const NOISE_MODEL_PATTERNS = [
  /\/auto$/i,
  /^openrouter\//i,
  /^kilo-auto\//i,
  /:extended$/i,
  /guard|moderation|shield/i,
  /llama-3\.0|llama-3\.1|llama-3\.2|qwen-2|qwen2\.5|mistral-7b|gemma-2|gemma-3-|deepseek-r1-0528|deepseek-v3-0324/i,
];

function isZeroPrice(val) {
  if (val === 0 || val === '0' || val === '0.0' || val === '0.00') return true;
  if (typeof val === 'string') {
    const parsed = Number.parseFloat(val);
    return Number.isFinite(parsed) && parsed === 0;
  }
  return false;
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...headers,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  return res.json();
}

function isNoisySuggestion(modelId) {
  return NOISE_MODEL_PATTERNS.some((re) => re.test(modelId));
}

async function loadCurrentCatalog() {
  const modelsModPath = path.join(ROOT, 'packages/shared/dist/models.js');
  const mediaModPath = path.join(ROOT, 'packages/shared/dist/media-models.js');
  const modelsMod = await import(pathToFileURL(modelsModPath).href);
  const mediaMod = await import(pathToFileURL(mediaModPath).href);
  const routesByProvider = new Map();
  const zdrMismatches = [];
  for (const model of modelsMod.ALL_MODELS) {
    for (const route of model.routes) {
      const providerPolicy = modelsMod.PROVIDER_METADATA?.[route.provider]?.privacyPolicy;
      if (providerPolicy && route.privacyPolicy !== providerPolicy) {
        zdrMismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          routePolicy: route.privacyPolicy,
          providerPolicy,
        });
      }
      const list = routesByProvider.get(route.provider) ?? [];
      list.push({
        wiresealId: model.id,
        name: model.name,
        upstreamModelId: route.upstreamModelId,
        kind: 'llm',
      });
      routesByProvider.set(route.provider, list);
    }
  }
  for (const model of mediaMod.MEDIA_MODELS) {
    for (const route of model.routes) {
      const providerPolicy = modelsMod.PROVIDER_METADATA?.[route.provider]?.privacyPolicy;
      if (providerPolicy && route.privacyPolicy !== providerPolicy) {
        zdrMismatches.push({
          wiresealId: model.id,
          provider: route.provider,
          routePolicy: route.privacyPolicy,
          providerPolicy,
        });
      }
      const list = routesByProvider.get(route.provider) ?? [];
      list.push({
        wiresealId: model.id,
        name: model.name,
        upstreamModelId: route.upstreamModelId,
        kind: model.modality,
      });
      routesByProvider.set(route.provider, list);
    }
  }
  return {
    llmCount: modelsMod.ALL_MODELS.length,
    mediaCount: mediaMod.MEDIA_MODELS.length,
    providerCount: modelsMod.PROVIDER_LIST.length,
    routesByProvider,
    zdrMismatches,
  };
}

async function scanOpenRouter(existingRoutes) {
  const payload = await fetchJson('https://openrouter.ai/api/v1/models');
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    const promptZero = isZeroPrice(row?.pricing?.prompt);
    const compZero = isZeroPrice(row?.pricing?.completion);
    const reqFree = !row?.pricing?.request || isZeroPrice(row?.pricing?.request);
    if (promptZero && compZero && (id.endsWith(':free') || reqFree)) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const paidFlips = [];
  const retired = [];

  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (!row) {
      retired.push(route);
      continue;
    }
    const promptZero = isZeroPrice(row?.pricing?.prompt);
    const compZero = isZeroPrice(row?.pricing?.completion);
    const reqFree = !row?.pricing?.request || isZeroPrice(row?.pricing?.request);
    if (!promptZero || !compZero || !reqFree) {
      paidFlips.push({
        ...route,
        promptPrice: row?.pricing?.prompt,
        completionPrice: row?.pricing?.completion,
      });
    }
  }

  const newModels = [];
  for (const id of liveFreeIds) {
    if (existingSet.has(id)) continue;
    if (isNoisySuggestion(id)) continue;
    const row = byId.get(id);
    newModels.push({
      id,
      name: String(row?.name ?? id),
      contextLength: Number(row?.context_length ?? 0),
      created: row?.created ? new Date(Number(row.created) * 1000).toISOString().slice(0, 10) : null,
    });
  }
  newModels.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? '') || b.contextLength - a.contextLength);

  return {
    provider: 'openrouter',
    ok: true,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanKiloGateway(existingRoutes) {
  const payload = await fetchJson('https://ai-gateway.kilo.ai/api/v1/models');
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    const promptZero = isZeroPrice(row?.pricing?.prompt);
    const compZero = isZeroPrice(row?.pricing?.completion);
    if (id.endsWith(':free') || (row?.pricing && promptZero && compZero)) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const paidFlips = [];
  for (const route of existingRoutes) {
    const row = byId.get(route.upstreamModelId);
    if (row?.pricing && (!isZeroPrice(row.pricing.prompt) || !isZeroPrice(row.pricing.completion))) {
      paidFlips.push({
        ...route,
        promptPrice: row.pricing.prompt,
        completionPrice: row.pricing.completion,
      });
    }
  }

  const newModels = [];
  for (const id of liveFreeIds) {
    if (existingSet.has(id) || isNoisySuggestion(id)) continue;
    const row = byId.get(id);
    newModels.push({
      id,
      name: String(row?.name ?? id),
      contextLength: Number(row?.context_length ?? 0),
      created: null,
    });
  }

  return {
    provider: 'kilo-gateway',
    ok: true,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips,
  };
}

async function scanBlockRun(existingRoutes) {
  const payload = await fetchJson('https://blockrun.ai/api/v1/models');
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));

  const liveFreeIds = new Set();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (
      id.includes('free') ||
      (row?.pricing && isZeroPrice(row.pricing.prompt) && isZeroPrice(row.pricing.completion))
    ) {
      liveFreeIds.add(id);
    }
  }

  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const newModels = [...liveFreeIds]
    .filter((id) => !existingSet.has(id) && !isNoisySuggestion(id))
    .map((id) => ({ id, name: id, contextLength: 0, created: null }));

  return {
    provider: 'blockrun',
    ok: true,
    liveFreeCount: liveFreeIds.size,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips: [],
  };
}

async function scanOptionalKeyedProvider(providerId, url, envVar, existingRoutes, filterFn) {
  const key = process.env[envVar]?.trim();
  if (!key) {
    return null;
  }
  const payload = await fetchJson(url, { Authorization: `Bearer ${key}` });
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const newModels = rows
    .map((r) => String(r.id ?? ''))
    .filter((id) => id && !existingSet.has(id) && !isNoisySuggestion(id) && (!filterFn || filterFn(id)))
    .slice(0, 25)
    .map((id) => ({ id, name: id, contextLength: 0, created: null }));

  return {
    provider: providerId,
    ok: true,
    liveFreeCount: rows.length,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips: [],
  };
}

async function scanPublicOpenAiProvider(providerId, url, existingRoutes, extraHeaders = {}) {
  const payload = await fetchJson(url, extraHeaders);
  const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  const byId = new Map(rows.map((r) => [String(r?.id ?? r), r]));
  const existingSet = new Set(existingRoutes.map((r) => r.upstreamModelId));
  const retired = existingRoutes.filter((r) => !byId.has(r.upstreamModelId));
  const isFreeCandidateRow = (row) => {
    if (!row || typeof row !== 'object') return true;
    const pricing = row.pricing;
    if (pricing && typeof pricing === 'object') {
      return (
        isZeroPrice(pricing.prompt ?? pricing.input) &&
        isZeroPrice(pricing.completion ?? pricing.output) &&
        isZeroPrice(pricing.request)
      );
    }
    if ('input_cost' in row || 'output_cost' in row) {
      return isZeroPrice(row.input_cost) && isZeroPrice(row.output_cost);
    }
    return true;
  };
  const freeRows = rows.filter(isFreeCandidateRow);
  const newModels = freeRows
    .map((r) => String(r?.id ?? r ?? ''))
    .filter((id) => id && !existingSet.has(id) && !isNoisySuggestion(id))
    .slice(0, 15)
    .map((id) => ({ id, name: id, contextLength: 0, created: null }));

  return {
    provider: providerId,
    ok: true,
    liveFreeCount: freeRows.length,
    trackedCount: existingRoutes.length,
    newModels,
    retired,
    paidFlips: [],
  };
}

function formatMarkdown(summary) {
  const lines = [
    `# Wireseal Free Model Catalog Scan (${summary.scannedAt.slice(0, 10)})`,
    '',
    `- **Current catalog:** ${summary.catalog.llmCount} LLMs + ${summary.catalog.mediaCount} multimodal/decision models across ${summary.catalog.providerCount} providers`,
    `- **Providers scanned:** ${summary.results.filter((r) => r.ok).length}/${summary.results.length}`,
    `- **Paid-flip alerts:** ${summary.totals.paidFlips}`,
    `- **Retired upstream routes:** ${summary.totals.retired}`,
    `- **ZDR policy mismatches:** ${summary.zdrMismatches?.length ?? 0}`,
    `- **Candidate new free models:** ${summary.totals.newModels}`,
    '',
  ];

  if (Array.isArray(summary.zdrMismatches) && summary.zdrMismatches.length > 0) {
    lines.push(
      '## ZDR Policy Parity Warnings',
      '',
      '| Wireseal ID | Provider | Route Policy | Provider Metadata Policy |',
      '| :--- | :--- | :--- | :--- |',
      ...summary.zdrMismatches.map(
        (m) => `| \`${m.wiresealId}\` | \`${m.provider}\` | \`${m.routePolicy}\` | \`${m.providerPolicy}\` |`,
      ),
      '',
    );
  }

  const paidFlipRows = summary.results.flatMap((r) =>
    r.paidFlips.map((item) => `| \`${r.provider}\` | \`${item.wiresealId}\` | \`${item.upstreamModelId}\` | prompt=${item.promptPrice}, completion=${item.completionPrice} |`),
  );
  if (paidFlipRows.length > 0) {
    lines.push('## Paid-Flip Traps (Action Required)', '', '| Provider | Wireseal ID | Upstream ID | Live Pricing |', '| :--- | :--- | :--- | :--- |', ...paidFlipRows, '');
  }

  const retiredRows = summary.results.flatMap((r) =>
    r.retired.map((item) => `| \`${r.provider}\` | \`${item.wiresealId}\` | \`${item.upstreamModelId}\` |`),
  );
  if (retiredRows.length > 0) {
    lines.push('## Retired / Missing Upstream Routes', '', '| Provider | Wireseal ID | Upstream ID |', '| :--- | :--- | :--- |', ...retiredRows, '');
  }

  const newRows = summary.results.flatMap((r) =>
    r.newModels.slice(0, 20).map((item) => `| \`${r.provider}\` | \`${item.id}\` | ${item.contextLength ? `${Math.round(item.contextLength / 1000)}K` : '—'} | ${item.created ?? '—'} |`),
  );
  if (newRows.length > 0) {
    lines.push('## Candidate New Free Models', '', '| Provider | Upstream Model ID | Context | Created |', '| :--- | :--- | :---: | :---: |', ...newRows, '');
  }

  const errors = summary.results.filter((r) => !r.ok);
  if (errors.length > 0) {
    lines.push('## Scan Errors', ...errors.map((e) => `- \`${e.provider}\`: ${e.error}`), '');
  }

  lines.push(
    '---',
    '_Generated automatically by `scripts/scan-free-models.mjs`. Review against `.agents/skills/wireseal-api-discovery-verification/SKILL.md` before updating `packages/shared/src/models.ts`._',
  );
  return lines.join('\n') + '\n';
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const outIdx = process.argv.indexOf('--out');
  const outPath = outIdx > -1 ? process.argv[outIdx + 1] : null;
  const catalog = await loadCurrentCatalog();

  const tasks = [
    { provider: 'openrouter', run: () => scanOpenRouter(catalog.routesByProvider.get('openrouter') ?? []) },
    { provider: 'kilo-gateway', run: () => scanKiloGateway(catalog.routesByProvider.get('kilo-gateway') ?? []) },
    { provider: 'blockrun', run: () => scanBlockRun(catalog.routesByProvider.get('blockrun') ?? []) },
    {
      provider: 'nvidia-nim',
      run: () =>
        scanPublicOpenAiProvider(
          'nvidia-nim',
          'https://integrate.api.nvidia.com/v1/models',
          catalog.routesByProvider.get('nvidia-nim') ?? [],
        ),
    },
    {
      provider: 'requesty',
      run: () =>
        scanPublicOpenAiProvider(
          'requesty',
          'https://router.requesty.ai/v1/models',
          catalog.routesByProvider.get('requesty') ?? [],
        ),
    },
    {
      provider: 'orcarouter',
      run: () =>
        scanPublicOpenAiProvider(
          'orcarouter',
          'https://api.orcarouter.ai/v1/models',
          catalog.routesByProvider.get('orcarouter') ?? [],
        ),
    },
    {
      provider: 'bazaarlink',
      run: () =>
        scanPublicOpenAiProvider(
          'bazaarlink',
          'https://api.bazaarlink.ai/v1/models',
          catalog.routesByProvider.get('bazaarlink') ?? [],
        ),
    },
    {
      provider: 'aihorde',
      run: () =>
        scanPublicOpenAiProvider(
          'aihorde',
          'https://oai.aihorde.net/v1/models',
          catalog.routesByProvider.get('aihorde') ?? [],
          { 'Client-Agent': 'wireseal-scanner:1.0:https://wireseal.dev' },
        ),
    },
    {
      provider: 'waterfall',
      run: () =>
        scanPublicOpenAiProvider(
          'waterfall',
          'https://api.getwaterfall.org/v1/models',
          catalog.routesByProvider.get('waterfall') ?? [],
        ),
    },
    {
      provider: 'llmtr',
      run: () =>
        scanPublicOpenAiProvider(
          'llmtr',
          'https://llmtr.com/v1/models',
          catalog.routesByProvider.get('llmtr') ?? [],
        ),
    },
    {
      provider: 'routeway',
      run: () =>
        scanPublicOpenAiProvider(
          'routeway',
          'https://api.routeway.ai/v1/models',
          catalog.routesByProvider.get('routeway') ?? [],
        ),
    },
    {
      provider: 'groq',
      run: () =>
        scanOptionalKeyedProvider(
          'groq',
          'https://api.groq.com/openai/v1/models',
          'GROQ_API_KEY',
          catalog.routesByProvider.get('groq') ?? [],
          (id) => !id.includes('whisper'),
        ),
    },
  ];

  const results = [];
  for (const task of tasks) {
    try {
      const r = await task.run();
      if (r) results.push(r);
    } catch (err) {
      results.push({
        provider: task.provider,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        liveFreeCount: 0,
        trackedCount: (catalog.routesByProvider.get(task.provider) ?? []).length,
        newModels: [],
        retired: [],
        paidFlips: [],
      });
    }
  }

  const summary = {
    scannedAt: new Date().toISOString(),
    catalog: {
      llmCount: catalog.llmCount,
      mediaCount: catalog.mediaCount,
      providerCount: catalog.providerCount,
    },
    zdrMismatches: catalog.zdrMismatches,
    totals: {
      paidFlips: results.reduce((s, r) => s + r.paidFlips.length, 0),
      retired: results.reduce((s, r) => s + r.retired.length, 0),
      newModels: results.reduce((s, r) => s + r.newModels.length, 0),
    },
    results,
  };

  const output = args.has('--json') ? JSON.stringify(summary, null, 2) + '\n' : formatMarkdown(summary);
  if (outPath) {
    await fs.writeFile(outPath, output, 'utf8');
  }
  process.stdout.write(output);
}

main().catch((err) => {
  console.error('[scan-free-models] FATAL:', err);
  process.exit(1);
});
