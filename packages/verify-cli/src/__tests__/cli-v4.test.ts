// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isCliMainModule, runCli } from '../cli.js';
import { formatUsageResult } from '../commands/usage.js';
import type { FetchLike } from '../lib/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const builtBinPath = path.resolve(__dirname, '../../dist/cli.js');

const tempDirs: string[] = [];

async function makeTempEnv() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-cli-v4-test-'));
  tempDirs.push(root);
  const cwd = path.join(root, 'work');
  const homeDir = path.join(root, 'home');
  await fs.mkdir(cwd, { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  return { root, cwd, homeDir };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (t: string) => out.push(t),
      stderr: (t: string) => err.push(t),
    },
  };
}

describe('wireseal CLI v4 subcommands & expanded init targets', () => {
  it('wireseal login validates key against /v1/models and saves ~/.wireseal/config.json with 0600 permissions', async () => {
    const { cwd, homeDir } = await makeTempEnv();

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('Authorization');
      if (url.endsWith('/v1/models?connected_only=false') && auth === 'Bearer wsl_live_login_secret_12345') {
        return new Response(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'openai/gpt-6.2-sol', x_accessible: true },
              { id: 'deepseek/deepseek-v3', x_accessible: false },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 });
    };

    const cap = capture();
    const code = await runCli(
      ['login', '--key', 'wsl_live_login_secret_12345', '--no-open', '--json'],
      { ...cap.io, cwd, homeDir, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(cap.out.join('\n')) as {
      ok: boolean;
      configPath: string;
      connectedModelsCount: number;
      totalModelsCount: number;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.connectedModelsCount).toBe(1);
    expect(parsed.totalModelsCount).toBe(2);

    const cfgPath = path.join(homeDir, '.wireseal', 'config.json');
    expect(parsed.configPath).toBe(cfgPath);
    const stat = await fs.stat(cfgPath);
    expect(stat.mode & 0o777).toBe(0o600);
    const saved = JSON.parse(await fs.readFile(cfgPath, 'utf8')) as { apiKey: string };
    expect(saved.apiKey).toBe('wsl_live_login_secret_12345');
  });

  it('wireseal models filters by --zdr and --modality', async () => {
    const { cwd, homeDir } = await makeTempEnv();
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'm/chat-zdr', modality: 'chat', privacy: { zdr: true }, x_accessible: true },
            { id: 'm/chat-non-zdr', modality: 'chat', privacy: { zdr: false } },
            { id: 'm/img-zdr', modality: 'image', privacy: { zdr: true } },
          ],
        }),
        { status: 200 },
      );

    const cap = capture();
    const code = await runCli(['models', '--zdr', '--modality', 'image', '--json'], {
      ...cap.io,
      cwd,
      homeDir,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });

    expect(code).toBe(0);
    const parsed = JSON.parse(cap.out.join('\n')) as {
      ok: boolean;
      count: number;
      models: Array<{ id: string }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.count).toBe(1);
    expect(parsed.models[0]?.id).toBe('m/img-zdr');
  });

  it('wireseal usage, chat, combos, and cooldowns clear work end-to-end using saved ~/.wireseal/config.json', async () => {
    const { cwd, homeDir } = await makeTempEnv();
    await fs.mkdir(path.join(homeDir, '.wireseal'), { recursive: true });
    await fs.writeFile(
      path.join(homeDir, '.wireseal', 'config.json'),
      JSON.stringify({ apiKey: 'wsl_live_saved_cfg_999' }),
      { mode: 0o600 },
    );

    const clearedProviders: string[] = [];
    let chatReqBody: Record<string, unknown> | null = null;
    let chatHeaders: Headers | null = null;

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('Authorization');
      expect(auth).toBe('Bearer wsl_live_saved_cfg_999');

      if (url.includes('/v1/account/telemetry')) {
        return new Response(
          JSON.stringify({
            userId: 'u_1',
            requestsToday: 24,
            promptTokensToday: 3000,
            completionTokensToday: 1200,
            failoversDodgedToday: 3,
            estimatedUsdSavedToday: 1.25,
            byProvider: { groq: 20, openrouter: 4 },
            activeCooldowns: [{ provider: 'groq' }, { provider: 'openrouter' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/v1/chat/completions')) {
        chatHeaders = new Headers(init?.headers);
        chatReqBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'Verified CLI answer.' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          {
            status: 200,
            headers: {
              'X-Wireseal-Receipt-Id': 'rcpt_cli_chat_1',
              'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
              'X-Wireseal-Upstream-Provider': 'groq',
              'X-Wireseal-Redacted-Count': '1',
            },
          },
        );
      }

      if (url.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'openai/gpt-6.2-sol', owned_by: 'openai' },
              {
                id: 'wireseal/combo/my-coding-stack',
                owned_by: 'wireseal-combo',
                name: 'My Coding Stack',
                best_for: 'Custom Combo (3 steps)',
                x_accessible: true,
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/v1/account/cooldowns/clear')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { provider: string };
        clearedProviders.push(body.provider);
        return new Response(
          JSON.stringify({
            ok: true,
            userId: 'u_1',
            cleared: true,
            provider: body.provider,
            keyLabel: null,
            clearedCount: 1,
          }),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    };

    // 1. usage
    const usageCap = capture();
    expect(
      await runCli(['usage', '--window', '7d', '--json'], {
        ...usageCap.io,
        cwd,
        homeDir,
        fetchFn: mockFetch,
        env: { NO_COLOR: '1' },
      }),
    ).toBe(0);
    const usageJson = JSON.parse(usageCap.out.join('\n')) as {
      ok: boolean;
      window: string;
      telemetry: { requestsToday: number };
    };
    expect(usageJson.ok).toBe(true);
    expect(usageJson.window).toBe('7d');
    expect(usageJson.telemetry.requestsToday).toBe(24);

    // 2. chat
    const chatCap = capture();
    expect(
      await runCli(
        ['chat', 'Hello Wireseal', '--model', 'wireseal/never-stop', '--zdr', '--redact', '--online', '--json'],
        { ...chatCap.io, cwd, homeDir, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      ),
    ).toBe(0);
    const chatJson = JSON.parse(chatCap.out.join('\n')) as {
      ok: boolean;
      content: string;
      receiptId: string;
      redactedCount: number;
    };
    expect(chatJson.ok).toBe(true);
    expect(chatJson.content).toBe('Verified CLI answer.');
    expect(chatJson.receiptId).toBe('rcpt_cli_chat_1');
    expect(chatJson.redactedCount).toBe(1);
    expect((chatReqBody as unknown as { model: string })?.model).toBe(
      'wireseal/never-stop:zdr:redact:online',
    );
    expect((chatHeaders as unknown as Headers)?.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect((chatHeaders as unknown as Headers)?.get('X-Wireseal-Redact')).toBe('true');
    expect((chatHeaders as unknown as Headers)?.get('X-Wireseal-Online')).toBe('true');

    // 3. combos
    const combosCap = capture();
    expect(
      await runCli(['combos', '--json'], {
        ...combosCap.io,
        cwd,
        homeDir,
        fetchFn: mockFetch,
        env: { NO_COLOR: '1' },
      }),
    ).toBe(0);
    const combosJson = JSON.parse(combosCap.out.join('\n')) as {
      ok: boolean;
      count: number;
      combos: Array<{ id: string }>;
    };
    expect(combosJson.ok).toBe(true);
    expect(combosJson.count).toBe(1);
    expect(combosJson.combos[0]?.id).toBe('wireseal/combo/my-coding-stack');

    // 4. cooldowns clear (all active providers discovered from telemetry)
    const cdAllCap = capture();
    expect(
      await runCli(['cooldowns', 'clear', '--json'], {
        ...cdAllCap.io,
        cwd,
        homeDir,
        fetchFn: mockFetch,
        env: { NO_COLOR: '1' },
      }),
    ).toBe(0);
    expect(clearedProviders).toEqual(['groq', 'openrouter']);

    // 5. cooldowns clear --provider groq
    clearedProviders.length = 0;
    const cdOneCap = capture();
    expect(
      await runCli(['cooldowns', 'clear', '--provider', 'groq', '--json'], {
        ...cdOneCap.io,
        cwd,
        homeDir,
        fetchFn: mockFetch,
        env: { NO_COLOR: '1' },
      }),
    ).toBe(0);
    expect(clearedProviders).toEqual(['groq']);
  });

  it('wireseal init supports codex, windsurf, zed, continue, aider, roo-code, and openwebui', async () => {
    const { cwd, homeDir } = await makeTempEnv();

    for (const target of ['codex', 'zed', 'continue', 'aider']) {
      const cap = capture();
      const code = await runCli(
        ['init', '--client', target, '--key', 'wsl_live_init_extra', '--dry-run', '--json'],
        { ...cap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
      );
      expect(code).toBe(0);
      const parsed = JSON.parse(cap.out.join('\n')) as {
        ok: boolean;
        files: Array<{ client: string; content: string }>;
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.files[0]?.client).toBe(target);
      expect(parsed.files[0]?.content).toContain('https://api.wireseal.dev/v1');
    }

    for (const target of ['windsurf', 'roo-code', 'openwebui']) {
      const cap = capture();
      const code = await runCli(
        ['init', '--client', target, '--key', 'wsl_live_init_extra', '--dry-run', '--json'],
        { ...cap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
      );
      expect(code).toBe(0);
      const parsed = JSON.parse(cap.out.join('\n')) as {
        ok: boolean;
        instructions: Array<{ client: string; snippet: string }>;
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.instructions[0]?.client).toBe(target);
      expect(parsed.instructions[0]?.snippet).toContain('https://api.wireseal.dev/v1');
    }
  });

  it('detects CLI main execution via symlinks (P0-1)', async () => {
    const { root } = await makeTempEnv();
    const cliSourcePath = path.resolve(__dirname, '../cli.ts');
    const symlinkPath = path.join(root, 'wireseal-verify-link');
    await fs.symlink(cliSourcePath, symlinkPath);

    const metaUrl = pathToFileURL(cliSourcePath).href;
    expect(isCliMainModule(metaUrl, cliSourcePath)).toBe(true);
    expect(isCliMainModule(metaUrl, symlinkPath)).toBe(true);
    expect(isCliMainModule(metaUrl, path.join(root, 'unrelated.js'))).toBe(false);
    expect(isCliMainModule(metaUrl, undefined)).toBe(false);

    if (existsSync(builtBinPath)) {
      const binLink = path.join(root, 'wireseal-verify');
      await fs.symlink(builtBinPath, binLink);
      const out = execFileSync(process.execPath, [binLink, '--version'], {
        encoding: 'utf8',
      }).trim();
      expect(out).toBe('4.8.0');
    }
  });

  it('wireseal models reads x_privacy/x_zdr/x_zdr_capable/x_live_ttft_ms and normalizes chat & embedding modalities (P1-9)', async () => {
    const { cwd, homeDir } = await makeTempEnv();
    const requestedUrls: string[] = [];

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('modality=embeddings')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'wireseal/embed',
                modality: 'embeddings',
                routes: [{ privacy_policy: 'zdr' }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'openai/gpt-6.2-sol',
              owned_by: 'openai',
              x_zdr: true,
              x_zdr_capable: true,
              x_live_ttft_ms: 145,
              x_privacy: { policy: 'zdr', zdr: true, zdr_capable: true },
              x_verification: { median_ttft_ms: 160 },
              x_accessible: true,
            },
            {
              id: 'deepseek/deepseek-v3',
              owned_by: 'deepseek',
              x_zdr: false,
              x_zdr_capable: true,
              x_privacy: { policy: 'zdr-capable', zdr: false, zdr_capable: true },
              x_verification: { median_ttft_ms: 210 },
            },
            {
              id: 'non-zdr/model',
              owned_by: 'other',
              x_zdr: false,
              x_zdr_capable: false,
              x_privacy: { policy: 'upstream-trains', zdr: false, zdr_capable: false },
            },
            {
              id: 'wireseal/image',
              modality: 'image',
              x_zdr: true,
            },
          ],
        }),
        { status: 200 },
      );
    };

    // 1. --zdr --modality chat must NOT send modality=chat to /v1/models and must see x_zdr & x_zdr_capable chat models
    const chatCap = capture();
    const chatCode = await runCli(['models', '--zdr', '--modality', 'chat', '--json'], {
      ...chatCap.io,
      cwd,
      homeDir,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });
    expect(chatCode).toBe(0);
    expect(requestedUrls[0]).not.toContain('modality=chat');
    const chatParsed = JSON.parse(chatCap.out.join('\n')) as {
      ok: boolean;
      count: number;
      models: Array<{ id: string; zdr: boolean; zdrCapable: boolean; p50TtftMs: number | null }>;
    };
    expect(chatParsed.ok).toBe(true);
    expect(chatParsed.count).toBe(2);
    expect(chatParsed.models.map((m) => m.id)).toEqual([
      'openai/gpt-6.2-sol',
      'deepseek/deepseek-v3',
    ]);
    expect(chatParsed.models[0]?.p50TtftMs).toBe(145);
    expect(chatParsed.models[1]?.p50TtftMs).toBe(210);

    // 2. --modality embedding normalizes to modality=embeddings in API query
    const embCap = capture();
    const embCode = await runCli(['models', '--modality', 'embedding', '--json'], {
      ...embCap.io,
      cwd,
      homeDir,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });
    expect(embCode).toBe(0);
    expect(requestedUrls[1]).toContain('modality=embeddings');
    const embParsed = JSON.parse(embCap.out.join('\n')) as {
      ok: boolean;
      count: number;
      models: Array<{ id: string; modality: string }>;
    };
    expect(embParsed.ok).toBe(true);
    expect(embParsed.count).toBe(1);
    expect(embParsed.models[0]?.id).toBe('wireseal/embed');
  });

  it('wireseal usage reads totalsInWindow.failovers for 7d/30d windows instead of falling back to failoversDodgedToday (P1-9)', () => {
    const formatted = formatUsageResult(
      {
        ok: true,
        apiBaseUrl: 'https://api.wireseal.dev',
        window: '7d',
        telemetry: {
          requestsToday: 2,
          promptTokensToday: 100,
          completionTokensToday: 50,
          failoversDodgedToday: 1,
          estimatedUsdSavedToday: 0.1,
          totalsInWindow: {
            requests: 42,
            promptTokens: 8000,
            completionTokens: 2500,
            failovers: 17,
            estimatedUsdSaved: 3.45,
          },
          activeCooldowns: [],
        },
        error: null,
      },
      true,
    );
    expect(formatted).toContain('Completed After Failover');
    expect(formatted).toContain('17');
    expect(formatted).toContain('42');
    expect(formatted).toContain('List-Price Equiv.');
  });

  it('ships 100% self-contained .d.ts files in packages/verify-cli/dist with zero @wireseal/shared or zod imports', async () => {
    const distDir = path.resolve(__dirname, '../../dist');
    if (!existsSync(distDir)) return;
    const collectDts = async (dir: string): Promise<string[]> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...(await collectDts(full)));
        else if (entry.name.endsWith('.d.ts')) files.push(full);
      }
      return files;
    };
    const dtsFiles = await collectDts(distDir);
    expect(dtsFiles.length).toBeGreaterThan(0);
    for (const dtsPath of dtsFiles) {
      const content = await fs.readFile(dtsPath, 'utf8');
      expect(content, dtsPath).not.toMatch(/from\s+['"]@wireseal\//);
      expect(content, dtsPath).not.toMatch(/from\s+['"]zod/);
      expect(content, dtsPath).not.toContain('@wireseal/shared');
      expect(content, dtsPath).not.toContain("from 'zod'");
    }
  });
});
