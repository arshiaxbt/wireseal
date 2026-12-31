// SPDX-License-Identifier: Apache-2.0
import arenaBenchmarksRaw from './arena-benchmarks.json' with { type: 'json' };

export type ArenaBenchmarkKind = 'llm' | 'image' | 'video';

export type ArenaBoardKey = 'text' | 'webdev' | 'vision' | 'text_to_image' | 'text_to_video';

export interface ArenaOlsFit {
  readonly slope: number;
  readonly intercept: number;
  readonly r2: number;
  readonly sampleSize: number;
}

export interface ArenaBenchmarkCeilings {
  readonly textElo: number;
  readonly codingElo: number;
  readonly webdevElo: number;
  readonly visionElo: number;
  readonly imageElo: number;
  readonly videoElo: number;
}

export interface ArenaBenchmarkMeta {
  readonly source: string;
  readonly dataset: string;
  readonly datasetUrl: string;
  readonly attributionUrl: string;
  readonly license: string;
  readonly publishedAt: string;
  readonly syncedAt: string;
  readonly boardPublishedAt: Readonly<Record<ArenaBoardKey, string>>;
  readonly ceilings: ArenaBenchmarkCeilings;
  readonly olsFits: Readonly<Record<'hardToText' | 'codeToText' | 'webToText' | 'webToCode', ArenaOlsFit>>;
}

export interface ArenaBenchmarkRecord {
  readonly kind: ArenaBenchmarkKind;
  readonly arenaName: string;
  readonly webdevArenaName?: string;
  readonly textElo: number | null;
  readonly textRank: number | null;
  readonly hardElo: number | null;
  readonly textCodingElo: number | null;
  readonly webdevElo: number | null;
  readonly webdevRank: number | null;
  readonly visionElo: number | null;
  readonly visionRank: number | null;
  readonly imageElo: number | null;
  readonly imageRank: number | null;
  readonly videoElo: number | null;
  readonly videoRank: number | null;
  readonly compositeElo: number | null;
  readonly derivedReasoning: number | null;
  readonly derivedCoding: number | null;
}

export interface ModelBenchmark {
  readonly status: 'ranked' | 'unranked';
  readonly source: string;
  readonly dataset: string;
  readonly license: string;
  readonly publishedAt: string;
  readonly arenaName: string | null;
  readonly webdevArenaName?: string;
  readonly textElo: number | null;
  readonly textRank: number | null;
  readonly hardElo: number | null;
  readonly textCodingElo: number | null;
  readonly webdevElo: number | null;
  readonly webdevRank: number | null;
  readonly visionElo: number | null;
  readonly visionRank: number | null;
  readonly imageElo: number | null;
  readonly imageRank: number | null;
  readonly videoElo: number | null;
  readonly videoRank: number | null;
  readonly compositeElo: number | null;
  readonly derivedReasoning: number | null;
  readonly derivedCoding: number | null;
}

/** Maximum fallback reasoning/coding score allowed for unbenchmarked models so they never outrank Arena-rated models. */
export const UNRANKED_SCORE_CAP = 70;

const parsedPayload = arenaBenchmarksRaw as unknown as {
  readonly meta: ArenaBenchmarkMeta;
  readonly models: Readonly<Record<string, ArenaBenchmarkRecord>>;
};

export const ARENA_BENCHMARK_META: ArenaBenchmarkMeta = parsedPayload.meta;

export const ARENA_BENCHMARKS: Readonly<Record<string, ArenaBenchmarkRecord>> = parsedPayload.models;

const UNRANKED_BENCHMARK_TEMPLATE: ModelBenchmark = {
  status: 'unranked',
  source: ARENA_BENCHMARK_META.source,
  dataset: ARENA_BENCHMARK_META.dataset,
  license: ARENA_BENCHMARK_META.license,
  publishedAt: ARENA_BENCHMARK_META.publishedAt,
  arenaName: null,
  textElo: null,
  textRank: null,
  hardElo: null,
  textCodingElo: null,
  webdevElo: null,
  webdevRank: null,
  visionElo: null,
  visionRank: null,
  imageElo: null,
  imageRank: null,
  videoElo: null,
  videoRank: null,
  compositeElo: null,
  derivedReasoning: null,
  derivedCoding: null,
};

/**
 * Returns official Arena (`lmarena.ai`, CC BY 4.0) benchmark metadata for a canonical Wireseal model ID,
 * or an explicit `status: 'unranked'` record when the model is not yet listed on Arena leaderboards.
 */
export function getModelBenchmark(modelId: string): ModelBenchmark {
  const record = Object.prototype.hasOwnProperty.call(ARENA_BENCHMARKS, modelId)
    ? ARENA_BENCHMARKS[modelId]
    : undefined;
  if (!record) {
    return UNRANKED_BENCHMARK_TEMPLATE;
  }
  return {
    status: 'ranked',
    source: ARENA_BENCHMARK_META.source,
    dataset: ARENA_BENCHMARK_META.dataset,
    license: ARENA_BENCHMARK_META.license,
    publishedAt: ARENA_BENCHMARK_META.publishedAt,
    arenaName: record.arenaName,
    ...(record.webdevArenaName ? { webdevArenaName: record.webdevArenaName } : {}),
    textElo: record.textElo,
    textRank: record.textRank,
    hardElo: record.hardElo,
    textCodingElo: record.textCodingElo,
    webdevElo: record.webdevElo,
    webdevRank: record.webdevRank,
    visionElo: record.visionElo,
    visionRank: record.visionRank,
    imageElo: record.imageElo,
    imageRank: record.imageRank,
    videoElo: record.videoElo,
    videoRank: record.videoRank,
    compositeElo: record.compositeElo,
    derivedReasoning: record.derivedReasoning,
    derivedCoding: record.derivedCoding,
  };
}
