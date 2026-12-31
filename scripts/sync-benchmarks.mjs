#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Syncs official Arena (lmarena.ai) leaderboard scores from HuggingFace's CC BY 4.0
 * `lmarena-ai/leaderboard-dataset` Parquet snapshots into `packages/shared/src/arena-benchmarks.json`.
 *
 * Uses `hyparquet` + `hyparquet-compressors` strictly as root devDependencies (never bundled
 * into `@wireseal/shared` runtime or Cloudflare Workers).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(REPO_ROOT, 'packages/shared/src/arena-benchmarks.json');

const DATASET_ID = 'lmarena-ai/leaderboard-dataset';
const DATASET_BASE_URL = `https://huggingface.co/datasets/${DATASET_ID}/resolve/main`;
const FETCH_TIMEOUT_MS = 30_000;

const BOARDS = [
  { id: 'text', minRows: 100 },
  { id: 'webdev', minRows: 30 },
  { id: 'vision', minRows: 30 },
  { id: 'text_to_image', minRows: 20 },
  { id: 'text_to_video', minRows: 10 },
];

/**
 * Verified 1:1 mapping from Wireseal canonical model IDs to official Arena `model_name` entries.
 * Strings map identically across all boards; objects allow per-board Arena naming overrides.
 */
const LLM_ARENA_MAP = {
  'google/gemini-4-hydrogen': 'Gemini 4 Hydrogen (xHigh)',
  'google/gemini-helium': 'Gemini Helium (xHigh)',
  'google/gemini-3.8-flash': 'Gemini 3.8 Flash (High)',
  'google/gemini-3.6-flash': 'Gemini 3.6 Flash (High)',
  'google/gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'google/gemma-4-31b-it:free': 'Gemma 4 31B',
  'google/gemma-4-26b-a4b-it:free': 'Gemma 4 26B A4B',
  'deepseek/deepseek-v4.1-flash-1214': 'DeepSeek-V4.1-Flash-20261214 (Max)',
  'deepseek/deepseek-v4.1-flash-1017': 'DeepSeek-V4.1-Flash-20261017 (Max)',
  'deepseek/deepseek-v4-pro': 'DeepSeek-V4-Pro (High, 20260813)',
  'z-ai/glm-5.3:free': 'GLM-5.3 (Max)',
  'z-ai/glm-5.3-flash': 'GLM-5.3-Flash',
  'z-ai/glm-4.7-flash': 'GLM-4.7-Flash',
  'moonshotai/kimi-k3.1-pro': 'Kimi K3.1 Pro (Max)',
  'xiaomi/mimo-v2.6-flash:free': 'MiMo-V2.6-Flash',
  'nvidia/nemotron-3-ultra-550b-a55b:free': 'NVIDIA-Nemotron-3-Ultra-550B-A55B (NVFP4)',
  'nvidia/nemotron-3.5-super-vl:free': 'NVIDIA-Nemotron-3.5-Super-VL-120B-A12B (NVFP4)',
  'nvidia/nemotron-3.5-lightning:free': 'NVIDIA-Nemotron-3.5-Lightning-30B-A3B (NVFP4)',
  'stepfun-ai/step-5-preview': {
    default: 'Step 5 Preview',
    webdev: 'Step 5 Preview (High)',
  },
  'qwen/qwen3.8-flash-next': 'Qwen3.8-Flash-Next',
  'qwen/qwen3.8-27b': 'Qwen3.8-27B',
  'qwen/qwen4-35b-a3b': 'Qwen4-35B-A3B',
  'qwen/qwen3.5-397b-a17b': 'Qwen3.5-397B-A17B',
  'tencent/hy4-flash': 'Hy4 Flash',
  'minimaxai/minimax-m3.1-flash': 'MiniMax-M3.1-Flash',
  'minimax/minimax-m3': 'MiniMax-M3',
  'reflection/beam-contributor': 'Beam 1.0 501B A23B',
  'thinkingmachines/inkling-2-small': 'Inkling 2 Small',
  'thinkingmachines/inkling-2-mini': 'Inkling 2 Mini',
  'openai/gpt-6-luna': 'GPT-6 Luna (Max)',
  'openai/gpt-oss-120b': 'gpt-oss-120b',
  'openai/gpt-oss-20b': 'gpt-oss-20b',
  'meta-llama/llama-4-scout-17b-16e-instruct': 'Llama 4 Scout 17B 16E Instruct',
  'mistralai/mistral-small-3.1-24b-instruct': 'Mistral Small 3.1 24B Instruct (2503)',
};

const MEDIA_IMAGE_ARENA_MAP = {
  'black-forest-labs/flux-2-dev': 'FLUX.2 [dev]',
  'black-forest-labs/flux-2-klein-9b': 'FLUX.2 [klein] 9B',
  'black-forest-labs/flux.2-klein-4b': 'FLUX.2 [klein] 4B',
};

function assertValidElo(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 500 || value > 3000) {
    throw new Error(`[sync-benchmarks] Invalid Elo rating (${String(value)}) for ${label}`);
  }
}

function toSafeInt(value, label) {
  const n = typeof value === 'bigint' ? Number(value) : Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw new Error(`[sync-benchmarks] Invalid integer field (${String(value)}) for ${label}`);
  }
  return n;
}

function clamp(min, max, val) {
  return Math.min(max, Math.max(min, val));
}

function round1(val) {
  return Math.round(val * 10) / 10;
}

function round6(val) {
  return Math.round(val * 1_000_000) / 1_000_000;
}

async function fetchBoardRows(boardId, minRows) {
  const url = `${DATASET_BASE_URL}/${boardId}/latest-00000-of-00001.parquet`;
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'User-Agent': 'wireseal-benchmark-sync/1.0 (+https://wireseal.dev)' },
  });
  if (!response.ok) {
    throw new Error(`[sync-benchmarks] Failed to fetch ${url}: HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength < 1024) {
    throw new Error(
      `[sync-benchmarks] Parquet payload too small (${arrayBuffer.byteLength} bytes) for ${boardId}`,
    );
  }
  const rows = await parquetReadObjects({ file: arrayBuffer, compressors });
  if (!Array.isArray(rows) || rows.length < minRows) {
    throw new Error(
      `[sync-benchmarks] Unexpected row count for ${boardId}: got ${rows?.length ?? 0}, expected >= ${minRows}`,
    );
  }
  return rows;
}

function indexBoardCategory(rows, boardId, category) {
  const byName = new Map();
  let latestDate = '';
  let maxRating = 0;

  for (const row of rows) {
    if (row.category !== category) continue;
    const modelName = typeof row.model_name === 'string' ? row.model_name.trim() : '';
    if (!modelName) continue;

    const rating = Number(row.rating);
    assertValidElo(rating, `${boardId}/${category}/${modelName}`);
    const rank = toSafeInt(row.rank, `${boardId}/${category}/${modelName}.rank`);
    const voteCount = toSafeInt(row.vote_count ?? 0, `${boardId}/${category}/${modelName}.vote_count`);
    const publishDate =
      typeof row.leaderboard_publish_date === 'string' ? row.leaderboard_publish_date.trim() : '';
    if (publishDate > latestDate) latestDate = publishDate;
    if (rating > maxRating) maxRating = rating;

    const existing = byName.get(modelName);
    // Keep highest rating deterministically when duplicate model_name rows exist (e.g., Qwen3.8-27B).
    if (!existing || rating > existing.rating || (rating === existing.rating && rank < existing.rank)) {
      byName.set(modelName, {
        modelName,
        rating,
        rank,
        voteCount,
        publishDate,
      });
    }
  }

  if (byName.size < 10) {
    throw new Error(
      `[sync-benchmarks] Too few distinct models in ${boardId}/${category}: ${byName.size}`,
    );
  }

  return { byName, latestDate, maxRating };
}

function fitOls(pairs, label) {
  if (pairs.length < 20) {
    throw new Error(`[sync-benchmarks] Insufficient overlap for OLS ${label}: ${pairs.length} pairs`);
  }
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of pairs) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / pairs.length;
  const meanY = sumY / pairs.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of pairs) {
    const dx = x - meanX;
    const dy = y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) {
    throw new Error(`[sync-benchmarks] Degenerate variance in OLS ${label}`);
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const r2 = (sxy * sxy) / (sxx * syy);

  if (
    !Number.isFinite(slope) ||
    !Number.isFinite(intercept) ||
    slope <= 0.05 ||
    slope >= 5.0 ||
    r2 < 0.2
  ) {
    throw new Error(
      `[sync-benchmarks] Sanity check failed for OLS ${label}: slope=${slope}, intercept=${intercept}, r2=${r2}`,
    );
  }

  return {
    slope,
    intercept,
    r2,
    sampleSize: pairs.length,
    apply(x) {
      return intercept + slope * x;
    },
  };
}

function collectOverlap(sourceMap, targetMap) {
  const pairs = [];
  for (const [name, src] of sourceMap.entries()) {
    const dst = targetMap.get(name);
    if (dst) {
      pairs.push([src.rating, dst.rating]);
    }
  }
  return pairs;
}

function resolveArenaName(spec, board) {
  if (typeof spec === 'string') return spec;
  return spec[board] ?? spec.default;
}

async function main() {
  const fetched = await Promise.all(
    BOARDS.map(async ({ id, minRows }) => [id, await fetchBoardRows(id, minRows)]),
  );
  const rawBoards = Object.fromEntries(fetched);

  const textOverall = indexBoardCategory(rawBoards.text, 'text', 'overall');
  const textHard = indexBoardCategory(rawBoards.text, 'text', 'hard_prompts');
  const textCoding = indexBoardCategory(rawBoards.text, 'text', 'coding');
  const webdevOverall = indexBoardCategory(rawBoards.webdev, 'webdev', 'overall');
  const visionOverall = indexBoardCategory(rawBoards.vision, 'vision', 'overall');
  const imageOverall = indexBoardCategory(rawBoards.text_to_image, 'text_to_image', 'overall');
  const videoOverall = indexBoardCategory(rawBoards.text_to_video, 'text_to_video', 'overall');

  const boardPublishedAt = {
    text: textOverall.latestDate,
    webdev: webdevOverall.latestDate,
    vision: visionOverall.latestDate,
    text_to_image: imageOverall.latestDate,
    text_to_video: videoOverall.latestDate,
  };
  const publishedAt = Object.values(boardPublishedAt)
    .filter(Boolean)
    .sort()
    .at(-1);
  if (!publishedAt || !/^\d{4}-\d{2}-\d{2}$/.test(publishedAt)) {
    throw new Error(`[sync-benchmarks] Invalid Arena leaderboard publish date: "${publishedAt}"`);
  }

  // Empirical OLS cross-board regressions across all overlapping official Arena models.
  const hardToText = fitOls(collectOverlap(textHard.byName, textOverall.byName), 'hardToText');
  const codeToText = fitOls(collectOverlap(textCoding.byName, textOverall.byName), 'codeToText');
  const webToText = fitOls(collectOverlap(webdevOverall.byName, textOverall.byName), 'webToText');
  const webToCode = fitOls(collectOverlap(webdevOverall.byName, textCoding.byName), 'webToCode');

  const topTextElo = textOverall.maxRating;
  const topCodeElo = textCoding.maxRating;

  const models = {};
  const missingModels = [];

  for (const modelId of Object.keys(LLM_ARENA_MAP).sort()) {
    const spec = LLM_ARENA_MAP[modelId];
    const textName = resolveArenaName(spec, 'text');
    const webdevName = resolveArenaName(spec, 'webdev');
    const visionName = resolveArenaName(spec, 'vision');

    const textRow = textOverall.byName.get(textName) ?? null;
    const hardRow = textHard.byName.get(textName) ?? null;
    const codeRow = textCoding.byName.get(textName) ?? null;
    const webdevRow = webdevOverall.byName.get(webdevName) ?? null;
    const visionRow = visionOverall.byName.get(visionName) ?? null;

    if (!textRow && !webdevRow) {
      missingModels.push(`${modelId} -> ${textName}`);
      continue;
    }

    const equivTextElo =
      textRow && hardRow
        ? 0.6 * textRow.rating + 0.4 * hardToText.apply(hardRow.rating)
        : textRow
          ? textRow.rating
          : webToText.apply(webdevRow.rating);

    let equivCodeElo;
    let compositeElo;
    if (webdevRow && codeRow) {
      equivCodeElo = 0.6 * webToCode.apply(webdevRow.rating) + 0.4 * codeRow.rating;
      compositeElo = 0.5 * equivTextElo + 0.5 * codeToText.apply(equivCodeElo);
    } else if (webdevRow) {
      equivCodeElo = webToCode.apply(webdevRow.rating);
      compositeElo = 0.5 * equivTextElo + 0.5 * codeToText.apply(equivCodeElo);
    } else if (codeRow) {
      equivCodeElo = codeRow.rating;
      compositeElo = 0.5 * equivTextElo + 0.5 * codeToText.apply(equivCodeElo);
    } else {
      equivCodeElo = equivTextElo;
      compositeElo = equivTextElo;
    }

    const derivedReasoning = clamp(50, 99, Math.round(99 - (topTextElo - equivTextElo) * 0.1));
    const derivedCoding = clamp(50, 99, Math.round(99 - (topCodeElo - equivCodeElo) * 0.1));

    models[modelId] = {
      kind: 'llm',
      arenaName: textRow ? textName : webdevName,
      ...(webdevRow && webdevName !== textName ? { webdevArenaName: webdevName } : {}),
      textElo: textRow ? Math.round(textRow.rating) : null,
      textRank: textRow ? textRow.rank : null,
      hardElo: hardRow ? Math.round(hardRow.rating) : null,
      textCodingElo: codeRow ? Math.round(codeRow.rating) : null,
      webdevElo: webdevRow ? Math.round(webdevRow.rating) : null,
      webdevRank: webdevRow ? webdevRow.rank : null,
      visionElo: visionRow ? Math.round(visionRow.rating) : null,
      visionRank: visionRow ? visionRow.rank : null,
      imageElo: null,
      imageRank: null,
      videoElo: null,
      videoRank: null,
      compositeElo: round1(compositeElo),
      derivedReasoning,
      derivedCoding,
    };
  }

  for (const modelId of Object.keys(MEDIA_IMAGE_ARENA_MAP).sort()) {
    const arenaName = MEDIA_IMAGE_ARENA_MAP[modelId];
    const imageRow = imageOverall.byName.get(arenaName) ?? null;
    if (!imageRow) {
      missingModels.push(`${modelId} -> ${arenaName} (text_to_image)`);
      continue;
    }
    models[modelId] = {
      kind: 'image',
      arenaName,
      textElo: null,
      textRank: null,
      hardElo: null,
      textCodingElo: null,
      webdevElo: null,
      webdevRank: null,
      visionElo: null,
      visionRank: null,
      imageElo: Math.round(imageRow.rating),
      imageRank: imageRow.rank,
      videoElo: null,
      videoRank: null,
      compositeElo: null,
      derivedReasoning: null,
      derivedCoding: null,
    };
  }

  if (missingModels.length > 0) {
    throw new Error(
      `[sync-benchmarks] Missing ${missingModels.length} mapped Arena model(s):\n  - ${missingModels.join('\n  - ')}`,
    );
  }

  // Sort final models dictionary deterministically by model ID.
  const sortedModels = Object.fromEntries(
    Object.keys(models)
      .sort()
      .map((id) => [id, models[id]]),
  );

  const canonicalCore = {
    meta: {
      source: 'Arena (lmarena.ai)',
      dataset: DATASET_ID,
      datasetUrl: `https://huggingface.co/datasets/${DATASET_ID}`,
      attributionUrl: 'https://arena.ai',
      license: 'CC-BY-4.0',
      publishedAt,
      boardPublishedAt,
      ceilings: {
        textElo: round1(topTextElo),
        codingElo: round1(topCodeElo),
        webdevElo: round1(webdevOverall.maxRating),
        visionElo: round1(visionOverall.maxRating),
        imageElo: round1(imageOverall.maxRating),
        videoElo: round1(videoOverall.maxRating),
      },
      olsFits: {
        hardToText: {
          slope: round6(hardToText.slope),
          intercept: round6(hardToText.intercept),
          r2: round6(hardToText.r2),
          sampleSize: hardToText.sampleSize,
        },
        codeToText: {
          slope: round6(codeToText.slope),
          intercept: round6(codeToText.intercept),
          r2: round6(codeToText.r2),
          sampleSize: codeToText.sampleSize,
        },
        webToText: {
          slope: round6(webToText.slope),
          intercept: round6(webToText.intercept),
          r2: round6(webToText.r2),
          sampleSize: webToText.sampleSize,
        },
        webToCode: {
          slope: round6(webToCode.slope),
          intercept: round6(webToCode.intercept),
          r2: round6(webToCode.r2),
          sampleSize: webToCode.sampleSize,
        },
      },
    },
    models: sortedModels,
  };

  // Preserve previous syncedAt timestamp when benchmark payload is byte-identical so daily CI runs do not emit no-op PRs.
  let syncedAt = new Date().toISOString();
  if (existsSync(OUTPUT_PATH)) {
    try {
      const prev = JSON.parse(readFileSync(OUTPUT_PATH, 'utf8'));
      const prevSyncedAt = prev?.meta?.syncedAt;
      if (typeof prevSyncedAt === 'string') {
        const prevCore = {
          meta: { ...prev.meta },
          models: prev.models,
        };
        delete prevCore.meta.syncedAt;
        if (JSON.stringify(prevCore) === JSON.stringify(canonicalCore)) {
          syncedAt = prevSyncedAt;
        }
      }
    } catch {
      // Overwrite corrupted file cleanly.
    }
  }

  const output = {
    meta: {
      source: canonicalCore.meta.source,
      dataset: canonicalCore.meta.dataset,
      datasetUrl: canonicalCore.meta.datasetUrl,
      attributionUrl: canonicalCore.meta.attributionUrl,
      license: canonicalCore.meta.license,
      publishedAt: canonicalCore.meta.publishedAt,
      syncedAt,
      boardPublishedAt: canonicalCore.meta.boardPublishedAt,
      ceilings: canonicalCore.meta.ceilings,
      olsFits: canonicalCore.meta.olsFits,
    },
    models: canonicalCore.models,
  };

  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  const rankedLlms = Object.entries(output.models)
    .filter(([, m]) => m.kind === 'llm')
    .sort(([, a], [, b]) => (b.compositeElo ?? 0) - (a.compositeElo ?? 0));
  const rankedMedia = Object.entries(output.models).filter(([, m]) => m.kind !== 'llm');

  console.log(
    `[sync-benchmarks] Synced ${rankedLlms.length} LLMs + ${rankedMedia.length} media models from ${DATASET_ID} (published ${publishedAt}).`,
  );
  for (let i = 0; i < rankedLlms.length; i++) {
    const [id, rec] = rankedLlms[i];
    console.log(
      `  #${String(i + 1).padStart(2, ' ')} ${id.padEnd(44, ' ')} comp=${String(rec.compositeElo).padStart(6, ' ')} text=${String(rec.textElo ?? '-').padStart(4, ' ')} web=${String(rec.webdevElo ?? '-').padStart(4, ' ')} R=${rec.derivedReasoning} C=${rec.derivedCoding}`,
    );
  }
}

await main();
