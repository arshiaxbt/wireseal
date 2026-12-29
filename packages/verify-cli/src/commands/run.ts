// SPDX-License-Identifier: Apache-2.0
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  estimateListPriceEquivalent,
  type ListPriceModelUsageEntry,
} from '@wireseal/shared';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';
import {
  buildClaudeCodeConfig,
  buildCodexConfigToml,
  buildOpenCodeConfig,
  detectGitRepository,
  resolveInitModel,
} from './init.js';

export const SUPPORTED_RUN_CLIENTS = ['claude', 'codex', 'opencode'] as const;
export type RunClientTarget = (typeof SUPPORTED_RUN_CLIENTS)[number];

export function isSupportedRunClient(value: string): value is RunClientTarget {
  return (SUPPORTED_RUN_CLIENTS as readonly string[]).includes(value);
}

export interface RunSpawnRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly stdio: 'inherit';
}

export interface RunSpawnOutcome {
  readonly exitCode: number;
  readonly signal: NodeJS.Signals | null;
}

export type RunSpawnFn = (request: RunSpawnRequest) => Promise<RunSpawnOutcome>;

export interface RunTelemetrySnapshot {
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly failovers: number;
  readonly byModel: ReadonlyMap<string, { readonly promptTokens: number; readonly completionTokens: number }>;
}

export interface RunPricingSummary {
  readonly estimatedUsd: number;
  readonly hasKnownPricing: boolean;
  readonly totalTokens: number;
  readonly pricedTokens: number;
  readonly unpricedTokens: number;
  readonly coveragePct: number | null;
  readonly unpricedModels: readonly string[];
  readonly methodology: 'list-price-equivalent';
}

export interface RunSessionReport {
  readonly client: RunClientTarget;
  readonly sessionId: string;
  readonly model: string;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly signal: NodeJS.Signals | null;
  readonly telemetryAvailable: boolean;
  readonly requestsDelta: number | null;
  readonly failoversDelta: number | null;
  readonly promptTokensDelta: number | null;
  readonly completionTokensDelta: number | null;
  readonly pricing: RunPricingSummary | null;
}

export interface RunCommandOptions {
  readonly client: RunClientTarget;
  readonly clientArgs?: readonly string[];
  readonly apiKey?: string;
  readonly apiBaseUrl?: string;
  readonly model?: string;
  readonly zdr?: boolean;
  readonly neverStop?: boolean;
  readonly redact?: boolean;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
  readonly spawnFn?: RunSpawnFn;
  readonly sessionId?: string;
  readonly now?: () => number;
  readonly reportStream?: (text: string) => void;
  readonly noColor?: boolean;
}

export interface RunPreparedEnvironment {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly tempDir: string | null;
  readonly configPath: string | null;
  readonly sessionId: string;
  readonly model: string;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
}

export interface RunCommandResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly report: RunSessionReport | null;
  readonly error: string | null;
}

function appendCustomHeader(existing: string | undefined, headerLine: string): string {
  const headerName = headerLine.split(':', 1)[0]!.trim().toLowerCase();
  const kept = (existing ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.toLowerCase().startsWith(`${headerName}:`));
  kept.push(headerLine);
  return kept.join('\n');
}

function injectCodexSessionHeader(toml: string, sessionId: string): string {
  const pair = `"X-Wireseal-Session-Id" = ${JSON.stringify(sessionId)}`;
  if (/^http_headers\s*=\s*\{([^}]*)\}/m.test(toml)) {
    return toml.replace(/^http_headers\s*=\s*\{([^}]*)\}/m, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return `http_headers = { ${pair} }`;
      return `http_headers = { ${trimmed}, ${pair} }`;
    });
  }
  const lines = toml.split('\n');
  const sectionIdx = lines.findIndex((line) => line.trim() === '[model_providers.wireseal]');
  if (sectionIdx === -1) return toml;
  lines.splice(sectionIdx + 1, 0, `http_headers = { ${pair} }`);
  return lines.join('\n');
}

export function generateRunSessionId(): string {
  return `wsl_run_${randomBytes(12).toString('hex')}`;
}

export async function prepareManagedRunEnvironment(options: {
  readonly client: RunClientTarget;
  readonly clientArgs: readonly string[];
  readonly apiKey: string;
  readonly apiBaseUrl: string;
  readonly model: string;
  readonly zdrOnly: boolean;
  readonly neverStop: boolean;
  readonly redact: boolean;
  readonly sessionId: string;
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
}): Promise<RunPreparedEnvironment> {
  const env: NodeJS.ProcessEnv = { ...options.baseEnv };
  env['WIRESEAL_SESSION_ID'] = options.sessionId;
  env['WIRESEAL_ZDR_ONLY'] = options.zdrOnly ? 'true' : 'false';
  env['WIRESEAL_NEVER_STOP'] = options.neverStop ? 'true' : 'false';
  if (options.redact) {
    env['WIRESEAL_REDACT'] = 'true';
  }

  let tempDir: string | null = null;
  let configPath: string | null = null;

  if (options.client === 'claude') {
    const claudeCfg = buildClaudeCodeConfig(
      {},
      options.apiBaseUrl,
      options.apiKey,
      options.zdrOnly,
      options.neverStop,
      options.model,
    );
    const claudeEnv = claudeCfg['env'] as Record<string, string>;
    for (const [k, v] of Object.entries(claudeEnv)) {
      env[k] = v;
    }
    env['ANTHROPIC_CUSTOM_HEADERS'] = appendCustomHeader(
      env['ANTHROPIC_CUSTOM_HEADERS'],
      `X-Wireseal-Session-Id: ${options.sessionId}`,
    );
    if (options.redact) {
      env['ANTHROPIC_CUSTOM_HEADERS'] = appendCustomHeader(
        env['ANTHROPIC_CUSTOM_HEADERS'],
        'X-Wireseal-Redact: true',
      );
    }
  } else if (options.client === 'opencode') {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-run-opencode-'));
    await fs.chmod(tempDir, 0o700);
    const cfg = buildOpenCodeConfig(
      {},
      options.apiBaseUrl,
      options.zdrOnly,
      options.neverStop,
      options.model,
    );
    const providerMap = cfg['provider'] as Record<string, Record<string, unknown>>;
    const wsProvider = providerMap['wireseal']!;
    const wsOptions = wsProvider['options'] as Record<string, unknown>;
    const existingHeaders =
      wsOptions['headers'] && typeof wsOptions['headers'] === 'object'
        ? (wsOptions['headers'] as Record<string, string>)
        : {};
    wsOptions['headers'] = {
      ...existingHeaders,
      'X-Wireseal-Session-Id': options.sessionId,
      ...(options.redact ? { 'X-Wireseal-Redact': 'true' } : {}),
    };
    configPath = path.join(tempDir, 'opencode.json');
    await fs.writeFile(configPath, `${JSON.stringify(cfg, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.chmod(configPath, 0o600);
    env['OPENCODE_CONFIG'] = configPath;
    env['WIRESEAL_API_KEY'] = options.apiKey;
  } else if (options.client === 'codex') {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-run-codex-'));
    await fs.chmod(tempDir, 0o700);
    let toml = buildCodexConfigToml(
      null,
      options.apiBaseUrl,
      options.model,
      options.zdrOnly,
      options.neverStop,
    );
    toml = injectCodexSessionHeader(toml, options.sessionId);
    configPath = path.join(tempDir, 'config.toml');
    await fs.writeFile(configPath, toml, { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(configPath, 0o600);
    env['CODEX_HOME'] = tempDir;
    env['WIRESEAL_API_KEY'] = options.apiKey;
  }

  return {
    command: options.client,
    args: [...options.clientArgs],
    env,
    tempDir,
    configPath,
    sessionId: options.sessionId,
    model: options.model,
    zdrOnly: options.zdrOnly,
    neverStop: options.neverStop,
  };
}

function defaultSpawn(request: RunSpawnRequest): Promise<RunSpawnOutcome> {
  return new Promise<RunSpawnOutcome>((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(request.command, [...request.args], {
        env: request.env,
        cwd: request.cwd,
        stdio: request.stdio,
      });
    } catch {
      resolve({ exitCode: 127, signal: null });
      return;
    }

    const forwardSigint = () => {
      try {
        child.kill('SIGINT');
      } catch {
        // ignore if already exited
      }
    };
    const forwardSigterm = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore if already exited
      }
    };
    process.on('SIGINT', forwardSigint);
    process.on('SIGTERM', forwardSigterm);

    const cleanup = () => {
      process.removeListener('SIGINT', forwardSigint);
      process.removeListener('SIGTERM', forwardSigterm);
    };

    child.once('error', () => {
      cleanup();
      resolve({ exitCode: 127, signal: null });
    });

    child.once('close', (code, signal) => {
      cleanup();
      if (typeof code === 'number') {
        resolve({ exitCode: code, signal });
      } else if (signal === 'SIGINT') {
        resolve({ exitCode: 130, signal });
      } else if (signal === 'SIGTERM') {
        resolve({ exitCode: 143, signal });
      } else {
        resolve({ exitCode: 1, signal });
      }
    });
  });
}

function parseTelemetrySnapshot(payload: unknown): RunTelemetrySnapshot | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const t = payload as Record<string, unknown>;
  const totals =
    t['totalsInWindow'] && typeof t['totalsInWindow'] === 'object'
      ? (t['totalsInWindow'] as Record<string, unknown>)
      : null;

  const byModel = new Map<string, { promptTokens: number; completionTokens: number }>();
  if (Array.isArray(t['byModel'])) {
    for (const row of t['byModel']) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const modelId = typeof rec['modelId'] === 'string' ? rec['modelId'].trim() : '';
      if (!modelId) continue;
      const prev = byModel.get(modelId) ?? { promptTokens: 0, completionTokens: 0 };
      byModel.set(modelId, {
        promptTokens: prev.promptTokens + Math.max(0, Number(rec['promptTokens'] ?? 0) || 0),
        completionTokens: prev.completionTokens + Math.max(0, Number(rec['completionTokens'] ?? 0) || 0),
      });
    }
  }

  return {
    requests: Math.max(0, Number(totals?.['requests'] ?? t['requestsToday'] ?? 0) || 0),
    promptTokens: Math.max(0, Number(totals?.['promptTokens'] ?? t['promptTokensToday'] ?? 0) || 0),
    completionTokens: Math.max(
      0,
      Number(totals?.['completionTokens'] ?? t['completionTokensToday'] ?? 0) || 0,
    ),
    failovers: Math.max(
      0,
      Number(totals?.['failovers'] ?? totals?.['failoversDodged'] ?? t['failoversDodgedToday'] ?? 0) || 0,
    ),
    byModel,
  };
}

async function fetchTelemetrySnapshot(
  fetchFn: FetchLike,
  apiBaseUrl: string,
  apiKey: string,
): Promise<RunTelemetrySnapshot | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetchFn(`${apiBaseUrl}/v1/account/telemetry?window=24h`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as unknown;
    return parseTelemetrySnapshot(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildPricingDelta(
  before: RunTelemetrySnapshot,
  after: RunTelemetrySnapshot,
): RunPricingSummary | null {
  const entries: ListPriceModelUsageEntry[] = [];
  for (const [modelId, afterCounts] of after.byModel.entries()) {
    const prev = before.byModel.get(modelId) ?? { promptTokens: 0, completionTokens: 0 };
    const promptDelta = Math.max(0, afterCounts.promptTokens - prev.promptTokens);
    const completionDelta = Math.max(0, afterCounts.completionTokens - prev.completionTokens);
    if (promptDelta > 0 || completionDelta > 0) {
      entries.push({ modelId, promptTokens: promptDelta, completionTokens: completionDelta });
    }
  }
  if (entries.length === 0) return null;
  return estimateListPriceEquivalent(entries);
}

export async function runManagedClient(options: RunCommandOptions): Promise<RunCommandResult> {
  const env = options.env ?? process.env;
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim() ?? '';
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const spawnFn = options.spawnFn ?? defaultSpawn;
  const now = options.now ?? (() => Date.now());
  const sessionId = options.sessionId?.trim() || generateRunSessionId();

  if (!apiKey) {
    return {
      ok: false,
      exitCode: 1,
      report: null,
      error:
        'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
    };
  }

  const inGitRepo = await detectGitRepository(cwd);
  const resolved = resolveInitModel(
    {
      model: options.model,
      zdr: options.zdr,
      neverStop: options.neverStop,
      redact: options.redact,
    },
    inGitRepo,
  );
  if (resolved.errors.length > 0) {
    return {
      ok: false,
      exitCode: 1,
      report: null,
      error: resolved.errors.join(' '),
    };
  }

  const prepared = await prepareManagedRunEnvironment({
    client: options.client,
    clientArgs: options.clientArgs ?? [],
    apiKey,
    apiBaseUrl,
    model: resolved.model,
    zdrOnly: resolved.zdrOnly,
    neverStop: resolved.neverStop,
    redact: options.redact === true,
    sessionId,
    baseEnv: env,
  });

  const before = await fetchTelemetrySnapshot(fetchFn, apiBaseUrl, apiKey);
  const startedAtMs = now();
  let outcome: RunSpawnOutcome;
  try {
    outcome = await spawnFn({
      command: prepared.command,
      args: prepared.args,
      env: prepared.env,
      cwd,
      stdio: 'inherit',
    });
  } finally {
    if (prepared.tempDir) {
      await fs.rm(prepared.tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  const durationMs = Math.max(0, now() - startedAtMs);
  const after = before ? await fetchTelemetrySnapshot(fetchFn, apiBaseUrl, apiKey) : null;

  const telemetryAvailable = Boolean(before && after);
  const requestsDelta = before && after ? Math.max(0, after.requests - before.requests) : null;
  const failoversDelta = before && after ? Math.max(0, after.failovers - before.failovers) : null;
  const promptTokensDelta =
    before && after ? Math.max(0, after.promptTokens - before.promptTokens) : null;
  const completionTokensDelta =
    before && after ? Math.max(0, after.completionTokens - before.completionTokens) : null;
  const pricing = before && after ? buildPricingDelta(before, after) : null;

  const report: RunSessionReport = {
    client: options.client,
    sessionId,
    model: resolved.model,
    zdrOnly: resolved.zdrOnly,
    neverStop: resolved.neverStop,
    durationMs,
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    telemetryAvailable,
    requestsDelta,
    failoversDelta,
    promptTokensDelta,
    completionTokensDelta,
    pricing,
  };

  if (options.reportStream) {
    options.reportStream(formatRunSessionReport(report, options.noColor));
  }

  return {
    ok: outcome.exitCode === 0,
    exitCode: outcome.exitCode,
    report,
    error: outcome.exitCode === 127 ? `Failed to execute "${options.client}". Is it installed on PATH?` : null,
  };
}

export function formatRunSessionReport(report: RunSessionReport, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    formatDivider(s),
    `${s.bold(`wireseal run (${report.client})`)}  ${report.exitCode === 0 ? s.passBadge('EXIT 0') : s.failBadge(`EXIT ${report.exitCode}`)}`,
    formatKvLine(s, 'Session ID', report.sessionId),
    formatKvLine(s, 'Model', report.model),
    formatKvLine(s, 'Duration', `${(report.durationMs / 1000).toFixed(1)}s`),
  ];

  if (report.telemetryAvailable) {
    lines.push(
      formatKvLine(
        s,
        'Account 24h Delta',
        `${report.requestsDelta ?? 0} req, ${report.failoversDelta ?? 0} completed after failover, ${(report.promptTokensDelta ?? 0).toLocaleString('en-US')}/${(report.completionTokensDelta ?? 0).toLocaleString('en-US')} tokens`,
      ),
    );
    if (report.pricing) {
      if (!report.pricing.hasKnownPricing && report.pricing.totalTokens > 0) {
        lines.push(formatKvLine(s, 'List-Price Equiv.', s.amber('unknown (no reference prices)')));
      } else {
        const cov =
          report.pricing.coveragePct === null
            ? ''
            : report.pricing.coveragePct < 100
              ? ` (${report.pricing.coveragePct}% priced)`
              : ' (100% priced)';
        lines.push(
          formatKvLine(
            s,
            'List-Price Equiv.',
            `${s.emerald(`$${report.pricing.estimatedUsd.toFixed(4)}`)}${cov}`,
          ),
        );
      }
    }
    lines.push(
      s.dim('Note: account-window deltas may include concurrent sessions; no permanent client config was modified.'),
    );
  } else {
    lines.push(
      s.dim('Telemetry unavailable for session summary; no permanent client config was modified.'),
    );
  }
  lines.push(formatDivider(s));
  return lines.join('\n');
}
