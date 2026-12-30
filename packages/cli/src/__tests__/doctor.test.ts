// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { signCheckpoint } from '@wireseal/shared/crypto/merkle';
import { exportPublicJwk, generateEd25519KeyPair, type WiresealJwks } from '@wireseal/shared/crypto/receipt';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { runCli, runDoctor, type DoctorResult, type FetchLike } from '../index.js';

const origin = 'https://api.wireseal.dev';
const jwksPath = '/.well-known/wireseal-jwks.json';
const checkpointPath = '/v1/transparency/checkpoint';
let jwks: WiresealJwks;
let note: string;

beforeAll(async () => {
  const active = await generateEd25519KeyPair();
  const previous = await generateEd25519KeyPair();
  jwks = {
    keys: [
      await exportPublicJwk(previous.publicKey, 'previous'),
      await exportPublicJwk(active.publicKey, 'untrusted-key-id'),
    ],
  };
  const checkpoint = await signCheckpoint(
    { origin: 'wireseal.dev/tlog/v1', treeSize: 12, rootHash: new Uint8Array(32) },
    active.privateKey,
    'wireseal.dev+ed25519',
  );
  note = checkpoint.note;
});

function healthy(input: Parameters<FetchLike>[0]) {
  const url = String(input);
  if (url.endsWith('/health')) return Response.json({ ok: true });
  if (url.endsWith(jwksPath)) return Response.json(jwks);
  if (url.endsWith(checkpointPath)) return new Response(note);
  throw new Error('Unexpected request');
}

function setup(fetch: FetchLike = async (input) => healthy(input), project = 'project') {
  const homeDir = mkdtempSync(join(tmpdir(), 'wireseal-doctor-'));
  onTestFinished(() => rmSync(homeDir, { recursive: true, force: true }));
  const cwd = join(homeDir, project);
  mkdirSync(cwd);
  const env: Record<string, string> = { NO_COLOR: '1' };
  const fetchFn = vi.fn<FetchLike>(fetch);
  const options = { cwd, homeDir, env, fetchFn };
  const invoke = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(argv, {
      ...options,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    });
    expect(err).toEqual([]);
    return { code, stdout: out.join('\n') };
  };
  return { ...options, invoke };
}

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

describe('wireseal doctor', () => {
  it('keeps --report offline and counts configuration without emitting hostnames, file paths or values', async () => {
    const { invoke, fetchFn, cwd } = setup();
    const hidden = crypto.randomUUID();
    write(join(cwd, 'opencode.json'), JSON.stringify({ provider: { wireseal: { options: {
      baseURL: 'https://private.test/v1', apiKey: hidden,
    } } } }));
    const first = await invoke('doctor', '--report', '--api', 'https://private.test/v1');
    const second = await invoke('doctor', '--report', '--api', 'https://private.test/v1', '--json', '--client', 'opencode');
    expect(fetchFn).not.toHaveBeenCalled();
    expect(first.code).toBe(0);
    expect(first.stdout === second.stdout).toBe(true);
    expect([hidden, cwd, 'opencode.json', 'private.test', 'https:'].some(text => first.stdout.includes(text))).toBe(false);
    expect(JSON.parse(first.stdout)).toMatchObject({
      schema: 'wireseal.doctor/v1', client: 'opencode', mode: 'offline',
      local: { fixtures: 'pass', protocols: ['chat'], configuration: { matched: 1, warnings: 0 } },
      verification: { receipt: 'not_run', checkpoint: 'not_run' },
    });
  });

  it.each(['opencode', 'cline'])('does not claim a match for %s without an explicit endpoint', async client => {
    const { invoke, fetchFn, cwd, homeDir } = setup();
    write(join(cwd, 'opencode.json'), JSON.stringify({ provider: { wireseal: {} } }));
    write(join(homeDir, '.cline/settings.json'), JSON.stringify({
      mcpServers: { wireseal: { command: 'wireseal' } },
    }));
    const result = await invoke('doctor', '--report', '--client', client, '--url', 'https://gateway.test/project');
    expect(JSON.parse(result.stdout).local.configuration).toEqual({ matched: 0, warnings: 1 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('counts an OpenCode configuration once when running from its settings directory', async () => {
    const { invoke, env, cwd, homeDir } = setup(undefined, 'opencode');
    env.XDG_CONFIG_HOME = homeDir;
    write(join(cwd, 'opencode.json'), JSON.stringify({
      provider: { wireseal: { options: { baseURL: 'https://gateway.test/v1' } } },
    }));
    const result = await invoke('doctor', '--report', '--url', 'https://gateway.test');
    expect(JSON.parse(result.stdout).local.configuration).toEqual({ matched: 1, warnings: 0 });
  });

  it('does not count a rules file as a configured Cline gateway or inspect another profile', async () => {
    const { invoke, fetchFn, cwd } = setup();
    write(join(cwd, '.clinerules'), 'local rules');
    write(join(cwd, 'opencode.json'), '{}');
    const result = await invoke('doctor', '--report', '--client', 'cline');
    expect(JSON.parse(result.stdout).local.configuration).toEqual({ matched: 0, warnings: 0 });
    const unsupported = await invoke('doctor', '--report', '--client', 'cursor');
    expect(JSON.parse(unsupported.stdout).local.configuration).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(['--live=false', '--live=0', '--live=invalid', '--client'])(
    'does not fall back to online diagnostics for %s', async flag => {
      const { invoke, fetchFn } = setup();
      const result = await invoke('doctor', '--json', flag);
      expect(fetchFn.mock.calls.length).toBe(0);
      if (flag === '--live=false' || flag === '--live=0') {
        expect(JSON.parse(result.stdout).mode).toBe('offline');
      } else {
        expect(result.code).toBe(1);
      }
    },
  );

  it('advertises public checks and --key / --api-key options in help without making requests', async () => {
    const { invoke, fetchFn } = setup();
    for (const args of [[], ['--help'], ['doctor', '-h']]) {
      const { code, stdout } = await invoke(...args);
      expect(code).toBe(0);
      expect(stdout).toContain('wireseal doctor [--api <url>] [--api-key <key> | --key <key>] [--json]');
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('resolves API keys from --key, --api-key, ./.env, and ~/.wireseal/config.json without exposing secrets', async () => {
    // 1. --key and --api-key flags
    const flagSetup = setup();
    for (const flag of ['--key', '--api-key']) {
      const { code, stdout } = await flagSetup.invoke('doctor', flag, 'wsl_live_flag_secret', '--json');
      expect(code).toBe(0);
      expect(stdout).not.toContain('wsl_live_flag_secret');
      const report: DoctorResult = JSON.parse(stdout);
      expect(report).toMatchObject({ ok: true, hasApiKey: true, apiKeySource: 'flag' });
      expect(report.checks[0]).toEqual({
        name: 'WIRESEAL_API_KEY',
        status: 'pass',
        detail: 'Set (****)',
      });
    }

    // 2. ./.env file
    const dotenvSetup = setup();
    write(join(dotenvSetup.cwd, '.env'), 'WIRESEAL_API_KEY="wsl_live_dotenv_secret"\n');
    const dotenvRes = await dotenvSetup.invoke('doctor', '--json');
    expect(dotenvRes.code).toBe(0);
    expect(dotenvRes.stdout).not.toContain('wsl_live_dotenv_secret');
    const dotenvReport: DoctorResult = JSON.parse(dotenvRes.stdout);
    expect(dotenvReport).toMatchObject({ ok: true, hasApiKey: true, apiKeySource: 'dotenv' });
    expect(dotenvReport.checks[0]).toEqual({
      name: 'WIRESEAL_API_KEY',
      status: 'pass',
      detail: 'Set (****)',
    });

    // 3. ~/.wireseal/config.json saved login config
    const cfgSetup = setup();
    write(
      join(cfgSetup.homeDir, '.wireseal/config.json'),
      JSON.stringify({ apiKey: 'wsl_live_config_secret', apiBaseUrl: 'https://custom.gateway.test/v1' }),
    );
    const cfgRes = await cfgSetup.invoke('doctor', '--json');
    expect(cfgRes.code).toBe(0);
    expect(cfgRes.stdout).not.toContain('wsl_live_config_secret');
    const cfgReport: DoctorResult = JSON.parse(cfgRes.stdout);
    expect(cfgReport).toMatchObject({
      ok: true,
      apiBaseUrl: 'https://custom.gateway.test',
      hasApiKey: true,
      apiKeySource: 'config',
    });
    expect(cfgReport.checks[0]).toEqual({
      name: 'WIRESEAL_API_KEY',
      status: 'pass',
      detail: 'Set (****)',
    });

    // Cross-origin --api override still checks the target public endpoint cleanly without crashing
    const crossRes = await cfgSetup.invoke('doctor', '--api', 'http://localhost:8080', '--json');
    expect(crossRes.code).toBe(0);
    expect(JSON.parse(crossRes.stdout)).toMatchObject({
      ok: true,
      apiBaseUrl: 'http://localhost:8080',
      hasApiKey: false,
      apiKeySource: 'none',
    });
  });

  it('verifies a rotated signing key and uses only the three public endpoints', async () => {
    const { invoke, env, fetchFn } = setup();
    env.WIRESEAL_API_KEY = 'short-key';
    const { code, stdout } = await invoke('doctor', '--json');
    expect(code).toBe(0);
    expect(stdout).not.toMatch(/short-key|untrusted-key-id|\x1b/);
    const report: DoctorResult = JSON.parse(stdout);
    expect(report).toMatchObject({
      ok: true, apiBaseUrl: origin, hasApiKey: true, apiKeySource: 'env', treeSize: 12,
    });
    expect(report.checks.map((check) => check.status)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/health`, `${origin}${jwksPath}`, `${origin}${checkpointPath}`,
    ]);
    for (const [, init] of fetchFn.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    }
  });

  it('honors --api over the environment, strips /v1/ and accepts JSON checkpoint notes', async () => {
    const { invoke, env, fetchFn } = setup(async (input) =>
      String(input).endsWith(checkpointPath) ? Response.json({ note }) : healthy(input),
    );
    env.WIRESEAL_API_URL = 'https://ignored.test';
    env.WIRESEAL_API_KEY = '  ';
    const { code, stdout } = await invoke('doctor', '--api', 'http://localhost:8080/v1/');
    expect(code).toBe(0);
    expect(stdout).toContain('[WARN] WIRESEAL_API_KEY');
    expect(stdout).toContain('[PASS] Gateway Health');
    expect(stdout).toContain('[PASS] Ed25519 JWKS');
    expect(stdout).toContain('[PASS] C2SP Merkle Checkpoint');
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:8080/health', `http://localhost:8080${jwksPath}`, `http://localhost:8080${checkpointPath}`,
    ]);
  });

  it('reports the local setup without showing even key prefixes, config values or paths', async () => {
    const { cwd, homeDir, env, invoke } = setup();
    env.WIRESEAL_API_KEY = 'env-secret-that-must-never-be-shown';
    write(join(cwd, 'opencode.json'), JSON.stringify({
      provider: { wireseal: { options: { apiKey: 'opencode-secret' } } },
    }));
    write(join(homeDir, '.claude/settings.json'), JSON.stringify({
      env: { ANTHROPIC_BASE_URL: origin, ANTHROPIC_AUTH_TOKEN: 'claude-secret' },
    }));
    write(join(homeDir, '.cline/settings.json'), JSON.stringify({
      openAiBaseUrl: `${origin}/v1`, openAiApiKey: 'cline-secret',
    }));
    write(join(cwd, '.clinerules'), 'rules-secret');
    const { code, stdout } = await invoke('doctor');
    expect(code).toBe(0);
    expect(stdout).toContain('[PASS] WIRESEAL_API_KEY  Set (****)');
    for (const client of ['OpenCode', 'Claude Code', 'Cline']) {
      expect(stdout).toContain(`[PASS] ${client}`);
    }
    const json = await invoke('doctor', '--json', '--key', 'flag-secret');
    expect(JSON.parse(json.stdout).checks).toHaveLength(8);
    expect(stdout + json.stdout).not.toContain('secret');
    expect(stdout + json.stdout).not.toContain(homeDir);
  });

  it('warns for absent keys, malformed or unrelated config and symlinks without failing', async () => {
    const options = setup();
    write(join(options.homeDir, '.config/opencode/opencode.json'), '{ "key": "parse-secret", }');
    write(join(options.cwd, '.claude/settings.json'), '{"env":{"ANTHROPIC_AUTH_TOKEN":"other-secret"}}');
    symlinkSync(join(options.cwd, '.claude/settings.json'), join(options.cwd, '.clinerules'));
    const result = await runDoctor(options);
    expect(result).toMatchObject({ ok: true, hasApiKey: false, apiKeySource: 'none' });
    expect(result.checks.filter((c) => c.status === 'warn').map((c) => c.name)).toEqual([
      'WIRESEAL_API_KEY', 'OpenCode (user opencode.json)',
      'Claude Code (./.claude/settings.json)', 'Cline (./.clinerules)',
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('uses the selected endpoint for client checks and never echoes a private URL path', async () => {
    const { env, cwd, homeDir, invoke, fetchFn } = setup();
    env.WIRESEAL_API_URL = 'https://gateway.test/private-prefix/v1';
    env.XDG_CONFIG_HOME = join(homeDir, 'custom-config');
    write(join(env.XDG_CONFIG_HOME, 'opencode/opencode.json'), JSON.stringify({
      provider: { wireseal: { options: { baseURL: origin } } },
    }));
    write(join(cwd, '.claude/settings.local.json'), JSON.stringify({
      env: { ANTHROPIC_BASE_URL: 'https://gateway.test/private-prefix/' },
    }));
    write(join(homeDir, '.cline/data/settings/cline_mcp_settings.json'), JSON.stringify({
      mcpServers: { wireseal: { env: { WIRESEAL_API_KEY: 'private-key' } } },
    }));
    const { code, stdout } = await invoke('doctor');
    expect(code).toBe(0);
    expect(stdout).not.toContain('private-');
    expect(stdout).toContain('[WARN] OpenCode');
    expect(stdout).toContain('[PASS] Claude Code');
    expect(stdout).toContain('[PASS] Cline MCP');
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(
      ['/health', jwksPath, checkpointPath].map((path) => `https://gateway.test/private-prefix${path}`),
    );
  });

  it.each([
    [{ url: 'https://gateway.test/project/mcp/' }, 'pass'],
    [{ url: 'https://elsewhere.test/project/mcp' }, 'warn'],
    [{ url: 'https://gateway.test/project/docs/mcp' }, 'warn'],
    [{ url: 'https://gateway.test/project/mcp', disabled: true }, 'warn'],
    [{ command: 'wireseal', env: { WIRESEAL_API_URL: 'https://elsewhere.test' } }, 'warn'],
  ] as const)('checks the configured Cline MCP endpoint for %o', async (wireseal, status) => {
    const options = setup();
    write(join(options.homeDir, '.cline/data/settings/cline_mcp_settings.json'),
      JSON.stringify({ mcpServers: { wireseal } }));
    const result = await runDoctor({ ...options, apiBaseUrl: 'https://gateway.test/project/v1' });
    expect(result.checks.find(c => c.name === 'Cline MCP')?.status).toBe(status);
    expect(JSON.stringify(result)).not.toContain('project/mcp');
    expect(options.fetchFn).toHaveBeenCalledTimes(3);
  });

  it('discards a failed response without waiting for its body to finish', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const result = await runDoctor(setup(async input => String(input).endsWith('/health')
      ? new Response(new ReadableStream({ cancel }), { status: 503 }) : healthy(input)));
    expect(result.ok).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['/health', jwksPath, checkpointPath])('rejects redirects from %s without following or echoing them', async (path) => {
    const { invoke, fetchFn } = setup(async (input) => String(input).endsWith(path)
      ? Response.redirect('https://redirect.test/?token=redirect-secret', 302)
      : healthy(input));
    const { code, stdout } = await invoke('doctor', '--json');
    expect(code).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(stdout).not.toContain('redirect-secret');
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false,
      checks: expect.arrayContaining([expect.objectContaining({ status: 'fail', detail: 'HTTP 302 redirect refused' })]),
    });
  });

  it('keeps network errors, server payloads and malformed signing keys out of the report', async () => {
    const { invoke } = setup(async (input) => {
      if (String(input).endsWith('/health')) throw new Error('connection-secret');
      if (String(input).endsWith(jwksPath)) return Response.json({ keys: [{ crv: 'jwks-secret' }] });
      return new Response('body-secret', { status: 503 });
    });
    const { code, stdout } = await invoke('doctor');
    expect(code).toBe(1);
    expect(stdout).toContain('[FAIL] Gateway Health');
    expect(stdout).toContain('[FAIL] Ed25519 JWKS');
    expect(stdout).toContain('[FAIL] C2SP Merkle Checkpoint  HTTP 503');
    expect(stdout).not.toContain('secret');
  });

  it('fails on a bad signature without blaming JWKS', async () => {
    const options = setup(async (input) => String(input).endsWith(checkpointPath)
      ? new Response(note.replace('\n12\n', '\n13\n'))
      : healthy(input));
    const result = await runDoctor(options);
    expect(result.ok).toBe(false);
    expect(result.treeSize).toBeNull();
    expect(result.checks.filter((c) => c.status === 'fail')).toEqual([
      { name: 'C2SP Merkle Checkpoint', status: 'fail', detail: 'Invalid checkpoint signature' },
    ]);
  });

  it('still checks checkpoint reachability when JWKS has no keys', async () => {
    const options = setup(async (input) =>
      String(input).endsWith(jwksPath) ? Response.json({ keys: [] }) : healthy(input),
    );
    const result = await runDoctor(options);
    expect(result.ok).toBe(false);
    expect(result.treeSize).toBeNull();
    expect(result.checks).toContainEqual(expect.objectContaining({ name: 'Ed25519 JWKS', status: 'fail' }));
    expect(result.checks).toContainEqual(expect.objectContaining({
      name: 'C2SP Merkle Checkpoint', status: 'warn', detail: expect.stringContaining('unable to verify'),
    }));
    expect(options.fetchFn).toHaveBeenCalledTimes(3);
  });

  it('warns when a new gateway has not yet published a checkpoint', async () => {
    const { invoke } = setup(async (input) => String(input).endsWith(checkpointPath)
      ? Response.json({ error: { code: 'checkpoint_not_found' } }, { status: 404 })
      : healthy(input));
    const { code, stdout } = await invoke('doctor');
    expect(code).toBe(0);
    expect(stdout).toContain('[WARN] C2SP Merkle Checkpoint');
  });

  it('bounds concurrent requests and stalled response bodies, then clears the deadlines', async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const options = setup(async (input) => String(input).endsWith('/health')
      ? new Promise<Response>(() => {})
      : new Response(new ReadableStream()));
    const pending = runDoctor(options);
    expect(options.fetchFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.checks.filter((c) => c.detail.includes('Timed out'))).toHaveLength(3);
    for (const [, init] of options.fetchFn.mock.calls) expect(init?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['', 'invalid-secret', 'file:///secret', 'https://user:secret@api.test', 'https://api.test/?key=secret'])(
    'rejects invalid or credential-bearing --api values without leaking them (%s)',
    async (url) => {
      const { invoke, fetchFn } = setup();
      const { code, stdout } = await invoke('doctor', '--json', '--api', url);
      expect(code).toBe(1);
      expect(JSON.parse(stdout).ok).toBe(false);
      expect(stdout).not.toContain('secret');
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );

  it('refuses an empty doctor target before any network request', async () => {
    const { invoke, fetchFn } = setup();
    const { code } = await invoke('doctor', '--url', '--live', '--json', '--key', crypto.randomUUID());
    expect(code).toBe(1);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([false, true])('binds authorized client probes to the saved endpoint (override %s)', async override => {
    const targets = new Set<string>();
    const { invoke, homeDir } = setup(async (input, init) => {
      if (new Headers(init?.headers).has('Authorization')) targets.add(new URL(String(input)).origin);
      return Response.json({}, { status: 503 });
    });
    write(join(homeDir, '.wireseal/config.json'), JSON.stringify({
      apiKey: crypto.randomUUID(), apiBaseUrl: 'https://saved.test/v1',
    }));
    await invoke('doctor', '--client', 'opencode', '--live', '--json', ...(override ? ['--url', 'https://other.test'] : []));
    expect([...targets]).toEqual(override ? [] : ['https://saved.test']);
  });

  it('supports Idea #5 --client offline checks via @wireseal/cli wrapper with zero secret leakage', async () => {
    const { invoke, fetchFn } = setup();
    const { code, stdout } = await invoke('doctor', '--client', 'grok-build', '--json');
    expect(code).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
    const parsed = JSON.parse(stdout) as { ok: boolean; mode: string; client: string; protocolsRequired: string[] };
    expect(parsed).toMatchObject({
      ok: true,
      mode: 'offline',
      client: 'grok-build',
      protocolsRequired: ['responses', 'chat'],
    });
    const bad = await (async () => {
      const out: string[] = [];
      const err: string[] = [];
      const c = await runCli(['doctor', '--client', 'bad-client'], {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
      });
      return { c, err: err.join('\n') };
    })();
    expect(bad.c).toBe(1);
    expect(bad.err).toContain('grok-build');
  });
});
