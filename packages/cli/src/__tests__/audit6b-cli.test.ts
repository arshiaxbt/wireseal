// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ALL_MODELS, parseModelSlugModifiers } from '@wireseal/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { runCli, runDoctor, type CliIo, type FetchLike } from '../index.js';

async function setup() {
  const cwd = await mkdtemp(join(tmpdir(), 'audit6b-cli-'));
  onTestFinished(() => rm(cwd, { force: true, recursive: true }));
  const options = { cwd, homeDir: cwd, env: {} };
  const invoke = async (argv: string[], io: Partial<CliIo> = {}) => {
    const out: string[] = [];
    const code = await runCli([...argv, '--json'], {
      ...options, ...io, stdout: (line) => out.push(line), stderr: (line) => out.push(line),
    });
    return { code, result: JSON.parse(out.join('\n')) };
  };
  return { options, invoke };
}

describe('wireseal doctor health semantics (#44)', () => {
  it.each([
    ['{"ok":false}', 'fail'], ['invalid JSON', 'fail'], ['<html>Unavailable</html>', 'fail'],
    ['{"ok":"true"}', 'fail'], ['{"ok":null}', 'fail'], ['{}', 'fail'], ['{"ok":true}', 'pass'],
  ])('checks the actual HTTP 200 body %s', async (body, status) => {
    const { options } = await setup();
    const fetchFn: FetchLike = async (input) => {
      if (String(input).endsWith('/health')) return new Response(body);
      if (String(input).endsWith('jwks.json')) {
        return Response.json({ keys: [{
          kty: 'OKP', crv: 'Ed25519', kid: 'fixture', x: Buffer.alloc(32, 1).toString('base64url'),
        }] });
      }
      return Response.json({ error: { code: 'checkpoint_not_found' } }, { status: 404 });
    };
    const result = await runDoctor({ ...options, fetchFn });
    expect(result.checks.find((c) => c.name === 'Gateway Health')?.status).toBe(status);
    expect(result.ok).toBe(status === 'pass');
    expect(JSON.stringify(result)).not.toContain('Unavailable');
  });
});

describe('published CLI delegation (#3, #6, #38)', () => {
  it('retains the effective privacy policy and modifiers through the public entry point', async () => {
    const { invoke } = await setup();
    const model = ALL_MODELS.find((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'))!;
    const { result, code } = await invoke([
      'init', '--client', 'env', '--dry-run', '--never-stop', '--model', model.id + ':redact:zdr',
      '--compact', '--cache',
    ]);
    expect(code).toBe(0);
    expect(result.zdrOnly).toBe(true);
    expect(parseModelSlugModifiers(result.model).modifiers)
      .toMatchObject({ zdr: true, redact: true, compact: true, cache: true });
    expect(result.files[0].content).toContain('WIRESEAL_ZDR_ONLY=true');
    expect((await invoke(['init', '--dry-run', '--zdr', '--online'])).code).toBe(1);
  });

  it('routes models to the login origin and blocks a mismatched environment override', async () => {
    const { invoke } = await setup();
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ data: [] }));
    const base = 'https://acme.example.test/proxy';
    const key = 'wsl_live_saved_custom_gateway';
    expect((await invoke(['login', '--key', key, '--api-base', base], { fetchFn })).code).toBe(0);
    expect((await invoke(['models'], { fetchFn })).result.apiBaseUrl).toBe(base);
    expect((await invoke(['models'], {
      env: { WIRESEAL_API_BASE: 'https://different.example.test' }, fetchFn,
    })).code).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchFn.mock.calls) {
      expect(String(url)).toMatch(/^https:\/\/acme\.example\.test\/proxy\/v1\/models/);
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + key);
    }
  });

  it('sends the prompt and full stdin in either argument order', async () => {
    const { invoke } = await setup();
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ choices: [{ message: { content: 'done' } }] }));
    for (const args of [['--stdin', 'summarize'], ['summarize', '--stdin']]) {
      const { code } = await invoke(['chat', ...args], {
        stdin: Readable.from(['one', ' two']), env: { WIRESEAL_API_KEY: 'test-key' }, fetchFn,
      });
      expect(code).toBe(0);
    }
    const prompts = fetchFn.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).messages[0].content);
    expect(prompts).toEqual(['summarize\n\none two', 'summarize\n\none two']);
  });
});
