// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildJwks,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_NEVER_STOP,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_ZDR_ONLY,
  sha256Hex,
  signReceipt,
  type WiresealReceipt,
} from '@wireseal/shared';
import { CLI_VERSION, runCli } from '../cli.js';
import { deriveWebBaseUrl, runInit } from '../commands/init.js';
import type { FetchLike } from '../lib/http.js';

const tempDirs: string[] = [];

async function makeTempSandbox(options?: { readonly withGit?: boolean }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-init-test-'));
  tempDirs.push(root);
  const cwd = path.join(root, 'project');
  const homeDir = path.join(root, 'home');
  await fs.mkdir(cwd, { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  if (options?.withGit) {
    await fs.mkdir(path.join(cwd, '.git'), { recursive: true });
  }
  return { root, cwd, homeDir };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function captureCli() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
    },
  };
}

describe('wireseal init', () => {
  it('auto-enables --zdr inside a git repo and previews all configs in --dry-run without writing files or making network calls', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: true });
    let networkCalls = 0;
    const mockFetch: FetchLike = async () => {
      networkCalls++;
      return new Response('unexpected', { status: 500 });
    };

    const cap = captureCli();
    const code = await runCli(
      [
        'init',
        '--key',
        'wsl_live_dryrun_key_123456',
        '--base-url',
        'https://api.wireseal.dev',
        '--client',
        'all',
        '--non-interactive',
        '--dry-run',
        '--json',
      ],
      { ...cap.io, cwd, homeDir, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    expect(networkCalls).toBe(0);

    const parsed = JSON.parse(cap.out.join('\n')) as {
      ok: boolean;
      dryRun: boolean;
      inGitRepo: boolean;
      zdrOnly: boolean;
      neverStop: boolean;
      model: string;
      files: Array<{ client: string; filePath: string; written: boolean; content: string }>;
      instructions: Array<{ client: string; snippet: string }>;
      smokeTest: { ran: boolean; skippedReason: string };
    };

    expect(parsed.ok).toBe(true);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.inGitRepo).toBe(true);
    expect(parsed.zdrOnly).toBe(true);
    expect(parsed.neverStop).toBe(true);
    expect(parsed.model).toBe('wireseal/never-stop');
    expect(parsed.smokeTest.ran).toBe(false);
    expect(parsed.files.every((f) => f.written === false)).toBe(true);
    expect(parsed.files.map((f) => f.client)).toEqual(['claude-code', 'opencode', 'env']);
    expect(parsed.instructions.map((i) => i.client)).toEqual(['cursor', 'cline']);

    // Verify zero files were written to disk in dry-run
    await expect(fs.access(path.join(cwd, '.env'))).rejects.toThrow();
    await expect(fs.access(path.join(cwd, 'opencode.json'))).rejects.toThrow();
    await expect(fs.access(path.join(homeDir, '.claude', 'settings.json'))).rejects.toThrow();

    // Verify generated contents (Never-Stop ON by default when no --model is pinned)
    const claudePreview = JSON.parse(
      parsed.files.find((f) => f.client === 'claude-code')!.content,
    ) as { env: Record<string, string> };
    expect(claudePreview.env['ANTHROPIC_BASE_URL']).toBe('https://api.wireseal.dev');
    expect(claudePreview.env['ANTHROPIC_AUTH_TOKEN']).toBe('wsl_live_dryrun_key_123456');
    expect(claudePreview.env['ANTHROPIC_MODEL']).toBe('wireseal/never-stop');
    expect(claudePreview.env['ANTHROPIC_SMALL_FAST_MODEL']).toBe('wireseal/fast');
    expect(claudePreview.env['WIRESEAL_ZDR_ONLY']).toBe('true');
    expect(claudePreview.env['WIRESEAL_NEVER_STOP']).toBe('true');

    const opencodePreview = JSON.parse(
      parsed.files.find((f) => f.client === 'opencode')!.content,
    ) as {
      model: string;
      provider: {
        wireseal: {
          options: { baseURL: string; apiKey: string; headers?: Record<string, string> };
          models: Record<string, unknown>;
        };
      };
    };
    expect(opencodePreview.model).toBe('wireseal/wireseal/never-stop');
    expect(opencodePreview.provider.wireseal.models['wireseal/never-stop']).toBeDefined();
    expect(opencodePreview.provider.wireseal.models['wireseal/auto-code']).toBeDefined();
    expect(opencodePreview.provider.wireseal.options.baseURL).toBe('https://api.wireseal.dev/v1');
    expect(opencodePreview.provider.wireseal.options.apiKey).toBe('{env:WIRESEAL_API_KEY}');
    expect(opencodePreview.provider.wireseal.options.headers?.[HEADER_WIRESEAL_ZDR_ONLY]).toBe('true');
    expect(opencodePreview.provider.wireseal.options.headers?.[HEADER_WIRESEAL_NEVER_STOP]).toBe('true');

    const envPreview = parsed.files.find((f) => f.client === 'env')!.content;
    expect(envPreview).toContain('OPENAI_BASE_URL=https://api.wireseal.dev/v1');
    expect(envPreview).toContain('OPENAI_API_KEY=wsl_live_dryrun_key_123456');
    expect(envPreview).toContain('OPENAI_MODEL=wireseal/never-stop');
    expect(envPreview).toContain('ANTHROPIC_BASE_URL=https://api.wireseal.dev');
    expect(envPreview).toContain('ANTHROPIC_AUTH_TOKEN=wsl_live_dryrun_key_123456');
    expect(envPreview).toContain('ANTHROPIC_MODEL=wireseal/never-stop');
    expect(envPreview).toContain('WIRESEAL_ZDR_ONLY=true');
    expect(envPreview).toContain('WIRESEAL_NEVER_STOP=true');

    const cursorSnippet = JSON.parse(
      parsed.instructions.find((i) => i.client === 'cursor')!.snippet,
    ) as { 'cursor.customModels': string[]; 'wireseal.neverStop'?: boolean };
    expect(cursorSnippet['cursor.customModels']).toContain('wireseal/never-stop');
    expect(cursorSnippet['cursor.customModels']).toContain('wireseal/auto-code');
    expect(cursorSnippet['wireseal.neverStop']).toBe(true);

    const clineSnippet = JSON.parse(
      parsed.instructions.find((i) => i.client === 'cline')!.snippet,
    ) as { openAiModelId: string; openAiHeaders?: Record<string, string> };
    expect(clineSnippet.openAiModelId).toBe('wireseal/never-stop');
    expect(clineSnippet.openAiHeaders?.[HEADER_WIRESEAL_NEVER_STOP]).toBe('true');
  });

  it('merges into existing Claude Code, OpenCode, and .env files cleanly and runs a verified 4-token smoke test', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: true });

    // Pre-populate existing configs to verify non-destructive merging
    await fs.mkdir(path.join(homeDir, '.claude'), { recursive: true });
    await fs.writeFile(
      path.join(homeDir, '.claude', 'settings.json'),
      JSON.stringify({ theme: 'dark', env: { EXISTING_VAR: 'keep-me' } }, null, 2),
      'utf8',
    );
    await fs.writeFile(
      path.join(cwd, 'opencode.json'),
      JSON.stringify({ provider: { other: { name: 'Other' } } }, null, 2),
      'utf8',
    );
    await fs.writeFile(
      path.join(cwd, '.env'),
      '# Local app config\nAPP_PORT=3000\nOPENAI_BASE_URL=https://old.example/v1\n',
      'utf8',
    );

    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-init-key-1';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);
    const receipts = new Map<string, WiresealReceipt>();
    let smokeRequestBody: Record<string, unknown> | null = null;
    let smokeHeaders: Record<string, string> = {};

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        const bodyText = String(init?.body ?? '');
        smokeRequestBody = JSON.parse(bodyText) as Record<string, unknown>;
        const h = new Headers(init?.headers);
        h.forEach((v, k) => {
          smokeHeaders[k.toLowerCase()] = v;
        });

        const receiptId = generateReceiptId();
        const responseText = JSON.stringify({
          id: 'chatcmpl-smoke-1',
          model: 'openai/gpt-oss-120b',
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }],
        });
        const receipt = await signReceipt(
          {
            version: '1',
            receiptId,
            issuedAt: new Date().toISOString(),
            keyId: kid,
            modelRequested: 'wireseal/fast',
            modelServed: 'openai/gpt-oss-120b',
            upstreamProvider: 'groq',
            upstreamRequestId: 'groq-smoke-1',
            proofTier: 'T1-Audited',
            quotaSource: 'byok',
            stream: false,
            requestSha256: await sha256Hex(bodyText),
            responseSha256: await sha256Hex(responseText),
            promptTokens: 6,
            completionTokens: 1,
            ttftMs: 42,
            latencyMs: 68,
            upstreamOrigin: 'https://api.groq.com',
            upstreamModelRequested: 'openai/gpt-oss-120b',
            upstreamModelReturned: 'openai/gpt-oss-120b',
            silentSwapDetected: false,
            zdrEnforced: true,
            privacyPolicy: 'zdr',
          },
          keyPair.privateKey,
        );
        receipts.set(receiptId, receipt);

        return new Response(responseText, {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            [HEADER_WIRESEAL_RECEIPT_ID]: receiptId,
            [HEADER_WIRESEAL_MODEL_SERVED]: 'openai/gpt-oss-120b',
            [HEADER_WIRESEAL_UPSTREAM_PROVIDER]: 'groq',
          },
        });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        const found = receipts.get(id);
        return found
          ? new Response(JSON.stringify(found), { status: 200 })
          : new Response('Not found', { status: 404 });
      }
      return new Response('Not found', { status: 404 });
    };

    const cap = captureCli();
    const code = await runCli(
      [
        'init',
        '--key',
        'wsl_live_real_test_key_99999',
        '--base-url',
        'https://api.wireseal.dev',
        '--non-interactive',
      ],
      { ...cap.io, cwd, homeDir, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    const output = cap.out.join('\n');
    expect(output).toContain('[READY]');
    expect(output).toContain('Ed25519 VALID');
    expect(output).toMatch(/https:\/\/wireseal\.dev\/verify\?receipt=rcpt_/);

    // Confirm 4-token smoke test payload & headers
    expect(smokeRequestBody?.['max_tokens']).toBe(4);
    expect(smokeHeaders['authorization']).toBe('Bearer wsl_live_real_test_key_99999');
    expect(smokeHeaders[HEADER_WIRESEAL_PERSIST_RECEIPT.toLowerCase()]).toBe('true');
    expect(smokeHeaders[HEADER_WIRESEAL_ZDR_ONLY.toLowerCase()]).toBe('true');

    // Verify merged files preserved existing unrelated keys
    const claudeSaved = JSON.parse(
      await fs.readFile(path.join(homeDir, '.claude', 'settings.json'), 'utf8'),
    ) as { theme: string; env: Record<string, string> };
    expect(claudeSaved.theme).toBe('dark');
    expect(claudeSaved.env['EXISTING_VAR']).toBe('keep-me');
    expect(claudeSaved.env['ANTHROPIC_MODEL']).toBe('wireseal/never-stop');
    expect(claudeSaved.env['WIRESEAL_NEVER_STOP']).toBe('true');

    const opencodeSaved = JSON.parse(
      await fs.readFile(path.join(cwd, 'opencode.json'), 'utf8'),
    ) as { provider: Record<string, unknown> };
    expect(opencodeSaved.provider['other']).toEqual({ name: 'Other' });
    expect(opencodeSaved.provider['wireseal']).toBeDefined();

    const envSaved = await fs.readFile(path.join(cwd, '.env'), 'utf8');
    expect(envSaved).toContain('# Local app config');
    expect(envSaved).toContain('APP_PORT=3000');
    expect(envSaved).toContain('OPENAI_BASE_URL=https://api.wireseal.dev/v1');
    expect(envSaved).not.toContain('https://old.example/v1');
  });

  it('respects --no-zdr inside a git repo and rejects unknown --client targets', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: true });

    const cap = captureCli();
    const code = await runCli(
      ['init', '--client', 'env', '--no-zdr', '--dry-run', '--json'],
      { ...cap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(cap.out.join('\n')) as { inGitRepo: boolean; zdrOnly: boolean };
    expect(parsed.inGitRepo).toBe(true);
    expect(parsed.zdrOnly).toBe(false);

    const badCap = captureCli();
    const badCode = await runCli(
      ['init', '--client', 'unsupported-ide', '--dry-run'],
      { ...badCap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );
    expect(badCode).toBe(1);
    expect(badCap.err.join('\n')).toMatch(/invalid --client/i);
  });

  it('refuses to overwrite existing ~/.claude/settings.json or ./.env with placeholder key when --key is missing (BUG-HIGH-01)', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: true });

    const claudePath = path.join(homeDir, '.claude', 'settings.json');
    const envPath = path.join(cwd, '.env');
    const originalClaude = JSON.stringify(
      { env: { ANTHROPIC_AUTH_TOKEN: 'wsl_live_existing_real_secret_key' } },
      null,
      2,
    );
    const originalEnv =
      'WIRESEAL_API_KEY=wsl_live_existing_real_secret_key\nOPENAI_API_KEY=wsl_live_existing_real_secret_key\n';

    await fs.mkdir(path.dirname(claudePath), { recursive: true });
    await fs.writeFile(claudePath, originalClaude, 'utf8');
    await fs.writeFile(envPath, originalEnv, 'utf8');

    const cap = captureCli();
    const code = await runCli(
      ['init', '--non-interactive', '--base-url', 'https://api.wireseal.dev'],
      { ...cap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(1);
    const output = cap.out.join('\n');
    expect(output).toContain('--key wsl_live_');
    expect(output).toContain('--dry-run');

    // Existing credentials MUST remain 100% intact on disk!
    expect(await fs.readFile(claudePath, 'utf8')).toBe(originalClaude);
    expect(await fs.readFile(envPath, 'utf8')).toBe(originalEnv);
  });

  it('prompts interactively when TTY is attached and --non-interactive is not set', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: false });

    const mockFetch: FetchLike = async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 });

    let prompted = false;
    const result = await runInit({
      client: 'env',
      apiBaseUrl: 'https://wireseal-gateway-staging.example.workers.dev',
      cwd,
      homeDir,
      env: { NO_COLOR: '1' },
      fetchFn: mockFetch,
      stdinIsTTY: true,
      promptForApiKey: async () => {
        prompted = true;
        return 'wsl_live_prompted_key_12345';
      },
    });

    expect(prompted).toBe(true);
    expect(result.keyConfigured).toBe(true);
    expect(result.webBaseUrl).toBe('https://wireseal-web-staging.example.workers.dev');
    const savedEnv = await fs.readFile(path.join(cwd, '.env'), 'utf8');
    expect(savedEnv).toContain('WIRESEAL_API_KEY=wsl_live_prompted_key_12345');
  });

  it('maps Workers gateway URLs cleanly in deriveWebBaseUrl and exposes --web-url + v3.1.0 in CLI help/version', async () => {
    expect(deriveWebBaseUrl('https://wireseal-gateway-staging.example.workers.dev')).toBe(
      'https://wireseal-web-staging.example.workers.dev',
    );
    expect(deriveWebBaseUrl('https://wireseal-gateway.example.workers.dev')).toBe(
      'https://wireseal-web.example.workers.dev',
    );
    expect(deriveWebBaseUrl('https://api.wireseal.dev')).toBe('https://wireseal.dev');

    expect(CLI_VERSION).toBe('3.4.0');
    const verCap = captureCli();
    expect(await runCli(['--version'], verCap.io)).toBe(0);
    expect(verCap.out.join('\n')).toBe('3.4.0');

    const helpCap = captureCli();
    expect(await runCli(['--help'], helpCap.io)).toBe(0);
    expect(helpCap.out.join('\n')).toContain('--web-url');
    expect(helpCap.out.join('\n')).toContain('--never-stop');
    expect(helpCap.out.join('\n')).toContain('--model');
    expect(helpCap.out.join('\n')).toContain('v3.4.0');
  });

  it('supports --no-never-stop, pinned --model (strict zero-swap default), and --model + --never-stop peer chain expansion', async () => {
    const { cwd, homeDir } = await makeTempSandbox({ withGit: false });

    // 1. --no-never-stop falls back to wireseal/auto-code with WIRESEAL_NEVER_STOP=false
    const noNsCap = captureCli();
    const noNsCode = await runCli(
      ['init', '--client', 'env', '--no-never-stop', '--dry-run', '--json'],
      { ...noNsCap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );
    expect(noNsCode).toBe(0);
    const noNsParsed = JSON.parse(noNsCap.out.join('\n')) as {
      neverStop: boolean;
      model: string;
      files: Array<{ content: string }>;
    };
    expect(noNsParsed.neverStop).toBe(false);
    expect(noNsParsed.model).toBe('wireseal/auto-code');
    expect(noNsParsed.files[0]?.content).toContain('OPENAI_MODEL=wireseal/auto-code');
    expect(noNsParsed.files[0]?.content).toContain('WIRESEAL_NEVER_STOP=false');

    // 2. Pinned --model without --never-stop keeps strict pinned model (neverStop=false)
    const pinCap = captureCli();
    const pinCode = await runCli(
      ['init', '--client', 'env', '--model', 'openai/gpt-6.2-astra', '--dry-run', '--json'],
      { ...pinCap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );
    expect(pinCode).toBe(0);
    const pinParsed = JSON.parse(pinCap.out.join('\n')) as {
      neverStop: boolean;
      model: string;
      files: Array<{ content: string }>;
    };
    expect(pinParsed.neverStop).toBe(false);
    expect(pinParsed.model).toBe('openai/gpt-6.2-astra');
    expect(pinParsed.files[0]?.content).toContain('OPENAI_MODEL=openai/gpt-6.2-astra');
    expect(pinParsed.files[0]?.content).toContain('WIRESEAL_NEVER_STOP=false');

    // 3. Pinned --model WITH --never-stop expands to the deterministic 4-model peer chain!
    const chainCap = captureCli();
    const chainCode = await runCli(
      [
        'init',
        '--client',
        'env',
        '--model',
        'openai/gpt-6.2-astra',
        '--never-stop',
        '--no-zdr',
        '--dry-run',
        '--json',
      ],
      { ...chainCap.io, cwd, homeDir, env: { NO_COLOR: '1' } },
    );
    expect(chainCode).toBe(0);
    const chainParsed = JSON.parse(chainCap.out.join('\n')) as {
      neverStop: boolean;
      model: string;
      files: Array<{ content: string }>;
    };
    expect(chainParsed.neverStop).toBe(true);
    expect(chainParsed.model).toBe(
      'openai/gpt-6.2-astra,google/gemini-helium,moonshotai/kimi-k3.1-pro,nvidia/nemotron-3-ultra-550b-a55b:free',
    );
    expect(chainParsed.files[0]?.content).toContain(`OPENAI_MODEL=${chainParsed.model}`);
    expect(chainParsed.files[0]?.content).toContain('WIRESEAL_NEVER_STOP=true');
  });
});
