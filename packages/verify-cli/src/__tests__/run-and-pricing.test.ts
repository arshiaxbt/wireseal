// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { estimateListPriceEquivalent } from '@wireseal/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../run-cli.js';
import {
  formatRunSessionReport,
  prepareManagedRunEnvironment,
  runManagedClient,
  type RunSpawnRequest,
} from '../commands/run.js';
import { formatUsageResult } from '../commands/usage.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('unified honest pricing utility and usage formatting', () => {
  it('excludes unpriced/unknown models from coverage % instead of treating them as $0.00', () => {
    const partial = estimateListPriceEquivalent([
      { modelId: 'deepseek/deepseek-v4.1-flash-1214', promptTokens: 1_000, completionTokens: 500 },
      { modelId: 'unknown/unpriced-model', promptTokens: 1_500, completionTokens: 0 },
    ]);
    expect(partial.hasKnownPricing).toBe(true);
    expect(partial.totalTokens).toBe(3_000);
    expect(partial.pricedTokens).toBe(1_500);
    expect(partial.unpricedTokens).toBe(1_500);
    expect(partial.coveragePct).toBe(50);
    expect(partial.unpricedModels).toEqual(['unknown/unpriced-model']);
    expect(partial.methodology).toBe('list-price-equivalent');
    expect(partial.estimatedUsd).toBeGreaterThan(0);

    const allUnknown = estimateListPriceEquivalent([
      { modelId: 'custom/no-price', promptTokens: 500, completionTokens: 500 },
    ]);
    expect(allUnknown.hasKnownPricing).toBe(false);
    expect(allUnknown.estimatedUsd).toBe(0);
    expect(allUnknown.coveragePct).toBe(0);
    expect(allUnknown.unpricedModels).toEqual(['custom/no-price']);

    const empty = estimateListPriceEquivalent([]);
    expect(empty.coveragePct).toBeNull();
  });

  it('formats usage output honestly with Completed After Failover and pricing coverage %', () => {
    const out = formatUsageResult(
      {
        ok: true,
        apiBaseUrl: 'https://api.wireseal.dev',
        window: '24h',
        telemetry: {
          totalsInWindow: { requests: 10, promptTokens: 1000, completionTokens: 500, failovers: 3 },
          byModel: [
            { modelId: 'deepseek/deepseek-v4.1-flash-1214', promptTokens: 500, completionTokens: 250 },
            { modelId: 'vendor/unknown-model', promptTokens: 500, completionTokens: 250 },
          ],
          activeCooldowns: [],
        },
        error: null,
      },
      true,
    );
    expect(out).toContain('Completed After Failover');
    expect(out).not.toContain('Failovers Dodged');
    expect(out).toContain('List-Price Equiv.');
    expect(out).toContain('50% priced');
    expect(out).toContain('1 unpriced model excluded');
  });
});

describe('wireseal run -- <claude|codex|opencode> (zero permanent mutation)', () => {
  it('prepares isolated env/temp configs with X-Wireseal-Session-Id for claude, codex, and opencode', async () => {
    const apiKey = 'wsl_live_' + 'run_test_key_0001';
    const sessionId = 'wsl_run_deadbeef0123456789abcdef';

    const claude = await prepareManagedRunEnvironment({
      client: 'claude',
      clientArgs: ['-p', 'hello'],
      apiKey,
      apiBaseUrl: 'https://api.wireseal.dev',
      model: 'wireseal/never-stop:zdr',
      zdrOnly: true,
      neverStop: true,
      redact: true,
      sessionId,
      baseEnv: { ANTHROPIC_CUSTOM_HEADERS: 'X-Custom-Existing: keep' },
    });
    expect(claude.tempDir).toBeNull();
    expect(claude.env['ANTHROPIC_BASE_URL']).toBe('https://api.wireseal.dev');
    expect(claude.env['ANTHROPIC_AUTH_TOKEN']).toBe(apiKey);
    expect(claude.env['ANTHROPIC_CUSTOM_HEADERS']).toContain('X-Custom-Existing: keep');
    expect(claude.env['ANTHROPIC_CUSTOM_HEADERS']).toContain(`X-Wireseal-Session-Id: ${sessionId}`);
    expect(claude.env['ANTHROPIC_CUSTOM_HEADERS']).toContain('X-Wireseal-Redact: true');
    expect(claude.args).toEqual(['-p', 'hello']);

    const opencode = await prepareManagedRunEnvironment({
      client: 'opencode',
      clientArgs: ['--prompt', 'hi'],
      apiKey,
      apiBaseUrl: 'https://api.wireseal.dev',
      model: 'wireseal/never-stop',
      zdrOnly: false,
      neverStop: true,
      redact: false,
      sessionId,
      baseEnv: {},
    });
    try {
      expect(opencode.tempDir).not.toBeNull();
      expect(opencode.env['OPENCODE_CONFIG']).toBe(opencode.configPath);
      expect((await fs.stat(opencode.tempDir!)).mode & 0o777).toBe(0o700);
      expect((await fs.stat(opencode.configPath!)).mode & 0o777).toBe(0o600);
      const parsed = JSON.parse(await fs.readFile(opencode.configPath!, 'utf8')) as {
        provider: { wireseal: { options: { headers: Record<string, string> } } };
      };
      expect(parsed.provider.wireseal.options.headers['X-Wireseal-Session-Id']).toBe(sessionId);
    } finally {
      if (opencode.tempDir) await fs.rm(opencode.tempDir, { recursive: true, force: true });
    }

    const codex = await prepareManagedRunEnvironment({
      client: 'codex',
      clientArgs: ['exec', 'fix bug'],
      apiKey,
      apiBaseUrl: 'https://api.wireseal.dev',
      model: 'wireseal/never-stop:zdr',
      zdrOnly: true,
      neverStop: true,
      redact: false,
      sessionId,
      baseEnv: {},
    });
    try {
      expect(codex.tempDir).not.toBeNull();
      expect(codex.env['CODEX_HOME']).toBe(codex.tempDir);
      expect((await fs.stat(codex.tempDir!)).mode & 0o777).toBe(0o700);
      expect((await fs.stat(codex.configPath!)).mode & 0o777).toBe(0o600);
      const toml = await fs.readFile(codex.configPath!, 'utf8');
      expect(toml).toContain(`"X-Wireseal-Session-Id" = "${sessionId}"`);
      expect(toml).toContain('"X-Wireseal-Zdr-Only" = "true"');
    } finally {
      if (codex.tempDir) await fs.rm(codex.tempDir, { recursive: true, force: true });
    }
  });

  it('preserves exit code, cleans up temp config dir, leaves user files untouched, and prints honest session report', async () => {
    const cwd = await makeTempDir('wireseal-run-cwd-');
    const capturedReports: string[] = [];
    let spawnReq: RunSpawnRequest | null = null;
    let fetchCount = 0;

    const mockFetch = async () => {
      fetchCount++;
      if (fetchCount === 1) {
        return Response.json({
          totalsInWindow: { requests: 5, promptTokens: 100, completionTokens: 50, failovers: 1 },
          byModel: [{ modelId: 'deepseek/deepseek-v4.1-flash-1214', promptTokens: 100, completionTokens: 50 }],
        });
      }
      return Response.json({
        totalsInWindow: { requests: 8, promptTokens: 1100, completionTokens: 550, failovers: 3 },
        byModel: [
          { modelId: 'deepseek/deepseek-v4.1-flash-1214', promptTokens: 600, completionTokens: 300 },
          { modelId: 'mystery/unpriced', promptTokens: 500, completionTokens: 250 },
        ],
      });
    };

    const result = await runManagedClient({
      client: 'codex',
      clientArgs: ['--model', 'wireseal/auto-code'],
      apiKey: 'wsl_live_' + 'run_e2e_key_1234',
      apiBaseUrl: 'https://api.wireseal.dev',
      cwd,
      env: {},
      fetchFn: mockFetch,
      sessionId: 'wsl_run_session_test_1',
      noColor: true,
      reportStream: (text) => capturedReports.push(text),
      spawnFn: async (req) => {
        spawnReq = req;
        // Temp CODEX_HOME exists while child is running
        expect(req.stdio).toBe('inherit');
        await fs.access(req.env['CODEX_HOME']!);
        return { exitCode: 42, signal: null };
      },
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(42);
    expect(spawnReq).not.toBeNull();
    // Temp dir MUST be cleaned up after child exits (even on non-zero exit code!)
    await expect(fs.access(spawnReq!.env['CODEX_HOME']!)).rejects.toThrow();
    expect(await fs.readdir(cwd)).toEqual([]);

    const reportText = capturedReports.join('\n');
    expect(reportText).toContain('EXIT 42');
    expect(reportText).toContain('3 req');
    expect(reportText).toContain('2 completed after failover');
    expect(reportText).toContain('50% priced');
    expect(reportText).toContain('no permanent client config was modified');
    expect(reportText.toLowerCase()).not.toContain('star wireseal');
  });

  it('rejects unsupported clients cleanly in CLI dispatch without spawning', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(['run', '--', 'unknown-cli'], {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
      env: { WIRESEAL_API_KEY: 'wsl_live_' + 'dummy_key_0001' },
    });
    expect(code).toBe(1);
    expect(err.join('\n')).toContain('usage: wireseal run');
    expect(formatRunSessionReport({
      client: 'claude',
      sessionId: 'wsl_run_x',
      model: 'wireseal/never-stop',
      zdrOnly: false,
      neverStop: true,
      durationMs: 1200,
      exitCode: 0,
      signal: null,
      telemetryAvailable: false,
      requestsDelta: null,
      failoversDelta: null,
      promptTokensDelta: null,
      completionTokensDelta: null,
      pricing: null,
    }, true)).toContain('Telemetry unavailable');
  });
});
