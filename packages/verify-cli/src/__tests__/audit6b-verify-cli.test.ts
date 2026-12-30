// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import {
  ALL_MODELS, buildTileBytes, computeMerkleRoot, getModelById, hashLeaf,
  parseModelSlugModifiers, sha256Hex, signCheckpoint, signReceipt, tilePathFor, verifyConsistencyProof,
} from '@wireseal/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  parseArgs, runChat, runChatRepl, runCli, runCooldownsClear, runDiffAudit, runInit, runLogVerification, runMcpBridge,
  runModels, runReceiptVerification, runReceiptVerificationWithRetry, streamChatTurn,
  TileFetcher, type CliIo, type FetchLike,
} from '../index.js';

async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'wireseal-audit6b-'));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  const files = async (path: string, value: string) => {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value);
    return target;
  };
  return { root, files, options: { cwd: root, homeDir: root, env: {}, nonInteractive: true } };
}

async function invoke(args: string[], options: Partial<CliIo>) {
  const output: string[] = [];
  const code = await runCli([...args, '--json'], {
    env: {}, ...options, stdout: (line) => output.push(line), stderr: (line) => output.push(line),
  });
  const raw = output.join('\n');
  return { code, raw, json: JSON.parse(raw) };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { open, wait };
}

async function signer() {
  // Fixed, test-only Ed25519 seed so all signed checkpoints and receipts are reproducible.
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from([
    48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, ...new Uint8Array(32).fill(13),
  ]), 'Ed25519', true, ['sign']);
  const { x } = await crypto.subtle.exportKey('jwk', key);
  const jwk = { kty: 'OKP', crv: 'Ed25519', kid: 'test-log', x };
  return { key, jwk };
}

async function logFixture() {
  const { key, jwk } = await signer();
  const { root } = await sandbox();
  const stateFile = join(root, 'pin.json');
  const leaves = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(hashLeaf));
  async function verify(size: number, beforeTile?: () => Promise<void>, tree = leaves) {
    const slice = tree.slice(0, size);
    const cp = await signCheckpoint({
      origin: 'example.test/log', treeSize: size, rootHash: await computeMerkleRoot(slice),
    }, key, jwk.kid);
    return runLogVerification({
      stateFile,
      fetchFn: async (url) => {
        if (String(url).endsWith('jwks.json')) return Response.json({ keys: [jwk] });
        if (String(url).endsWith('/checkpoint')) return new Response(cp.note);
        if (!String(url).endsWith(tilePathFor(0, 0, size))) throw new Error('Unexpected tile');
        await beforeTile?.();
        return new Response(buildTileBytes(slice));
      },
    });
  }
  return { verify, stateFile, root, leaves };
}

describe('checkpoint state and consistency proofs (#2, #30)', () => {
  it('rejects a slower writer that verified growth from an out-of-date pin', async () => {
    const { verify, stateFile, root } = await logFixture();
    expect((await verify(1)).mode).toBe('initial-pin');
    const started = gate();
    const release = gate();
    const slow = verify(3, () => { started.open(); return release.wait; });
    await started.wait;
    const fast = await verify(5);
    release.open();
    expect(fast).toMatchObject({ ok: true, currentTreeSize: 5, tilesFetched: 1 });
    expect(await slow).toMatchObject({
      ok: false, stateUpdated: false, previousTreeSize: 5, errors: [expect.stringMatching(/rollback/i)],
    });
    expect(JSON.parse(await readFile(stateFile, 'utf8')).treeSize).toBe(5);
    expect((await stat(stateFile)).mode & 0o777).toBe(0o600);
    expect(await readdir(root)).toEqual(['pin.json']);
  });

  it('rechecks the latest root when a competing writer pinned a divergent intermediate tree', async () => {
    const { verify, stateFile, leaves } = await logFixture();
    await verify(1);
    const started = gate();
    const release = gate();
    const pending = verify(5, () => { started.open(); return release.wait; });
    await started.wait;
    const competing = await verify(3, undefined, [leaves[0]!, await hashLeaf('other'), leaves[2]!]);
    release.open();
    expect(competing.ok).toBe(true);
    expect(await pending).toMatchObject({ ok: false, previousTreeSize: 3, consistencyVerified: false });
    expect(JSON.parse(await readFile(stateFile, 'utf8')).treeSize).toBe(3);
  });

  it('recovers a dead owner and serializes simultaneous initial pins', async () => {
    const { verify, stateFile, root } = await logFixture();
    await mkdir(stateFile + '.lock');
    await writeFile(join(stateFile + '.lock', '2147483647.aa-bb'), 'abandoned');
    const results = await Promise.all(Array.from({ length: 5 }, () => verify(2)));
    expect(results.filter((result) => result.mode === 'initial-pin')).toHaveLength(1);
    expect(results.filter((result) => result.mode === 'unchanged')).toHaveLength(4);
    expect(await readdir(root)).toEqual(['pin.json']);
  });

  it('recovers a missing upper tile and fetches each path once, including parallel partial/full lookups', async () => {
    const leaves = await Promise.all(Array.from({ length: 512 }, (_, index) => hashLeaf(String(index))));
    const paths: string[] = [];
    const tiles = new TileFetcher('https://gateway.test', async (input) => {
      const path = String(input).split('/transparency/')[1]!;
      paths.push(path);
      if (path === tilePathFor(0, 0)) return new Response(buildTileBytes(leaves.slice(0, 256)));
      if (path === tilePathFor(0, 1)) return new Response(buildTileBytes(leaves.slice(256)));
      return new Response(null, { status: 404 });
    });
    const [proof] = await Promise.all([
      tiles.buildConsistencyProof(1, 512), tiles.buildConsistencyProof(3, 512),
      tiles.fetchTile(0, 0, 17), tiles.fetchTile(0, 0, 17),
    ]);
    const root = await computeMerkleRoot(leaves);
    expect(await verifyConsistencyProof(1, 512, leaves[0]!, root, proof)).toBe(true);
    expect(await tiles.computeSubtreeHash(0, 512, 512)).toEqual(root);
    expect(paths).toContain(tilePathFor(1, 0, 2));
    expect(new Set(paths).size).toBe(paths.length);
    expect(tiles.tilesFetched).toBe(2);
  });

  it.each([404, 503])('fails closed on unavailable level-zero tiles (HTTP %i)', async (status) => {
    const tiles = new TileFetcher('https://gateway.test', async () => new Response(null, { status }));
    await expect(tiles.buildConsistencyProof(1, 3)).rejects.toThrow(/tile/i);
  });
});

describe('receipt key isolation and retries (#29, #37)', () => {
  it('uses the matching signing key despite malformed unrelated entries and fails without a usable match', async () => {
    const { key, jwk } = await signer();
    const receiptId = 'rcpt_' + '1'.repeat(24);
    const receipt = await signReceipt({
      version: '1', receiptId, issuedAt: '2026-01-01T00:00:00.000Z', keyId: jwk.kid,
      modelRequested: 'openai/gpt-oss-120b', modelServed: 'openai/gpt-oss-120b',
      upstreamProvider: 'groq', upstreamRequestId: 'fixture', proofTier: 'T1-Audited',
      quotaSource: 'byok', stream: false, requestSha256: 'a'.repeat(64), responseSha256: 'b'.repeat(64),
      promptTokens: 1, completionTokens: 1, ttftMs: 1, latencyMs: 2,
    }, key);
    const verify = (keys: unknown[]) => runReceiptVerification({
      receiptId, fetchFn: async (url) => Response.json(String(url).endsWith('jwks.json') ? { keys } : receipt),
    });
    const invalid = { ...jwk, x: 'AA' };
    expect(await verify([null, { kty: 'RSA' }, { ...invalid, kid: 'bad' }, jwk]))
      .toMatchObject({ ok: true, signatureValid: true });
    expect(await verify([invalid, { ...jwk, kid: 'other' }])).toMatchObject({
      ok: false, signatureValid: false, errors: [expect.stringMatching(/signing key/i)],
    });
    expect((await verify([])).ok).toBe(false);
    let reads = 0;
    const failedKeys = await runReceiptVerificationWithRetry({
      receiptId, retryDelaysMs: [0, 0],
      fetchFn: async (url) => {
        if (String(url).endsWith('jwks.json')) return new Response(null, { status: 404 });
        reads++;
        return Response.json(receipt);
      },
    });
    expect(failedKeys).toMatchObject({ ok: false, receiptLookupStatus: 200 });
    expect(failedKeys.errors.join(' ')).toContain('HTTP 404');
    expect(reads).toBe(1);
  });

  it.each([400, 401, 403, 429, 500, 503])('never retries HTTP %i because the ID includes 404', async (status) => {
    let lookups = 0;
    const result = await runReceiptVerificationWithRetry({
      receiptId: 'rcpt_404_test', retryDelaysMs: [0, 0],
      fetchFn: async (url) => {
        if (String(url).endsWith('jwks.json')) return Response.json({ keys: [] });
        lookups++;
        return new Response(null, { status });
      },
    });
    expect(result).toMatchObject({ ok: false, receiptLookupStatus: status });
    expect(lookups).toBe(1);
  });

  it('retries a receipt 404 and stops immediately at the first other failure', async () => {
    let lookups = 0;
    const result = await runReceiptVerificationWithRetry({
      receiptId: 'rcpt_404_test', retryDelaysMs: [0, 0, 0],
      fetchFn: async (url) => String(url).endsWith('jwks.json')
        ? Response.json({ keys: [] }) : new Response(null, { status: ++lookups === 1 ? 404 : 500 }),
    });
    expect(result.receiptLookupStatus).toBe(500);
    expect(lookups).toBe(2);
  });
});

describe('routing and operation scope', () => {
  it.each([
    ['chat', 'hello', '--zdr=typo'], ['chat', 'hello', '--zdr='], ['chat', 'hello', '--zdr', '--no-zdr'],
    ['chat', 'hello', '--no-never-stop', '--model', 'wireseal/never-stop'],
    ['chat', 'hello', '--model', 'wireseal/fast:zdr', '--no-zdr'],
    ['cooldowns', 'clear', '--provider'], ['cooldowns', 'clear', '--provider=  '],
    ['cooldowns', 'clear', '--key-label', 'personal'],
    ['cooldowns', 'clear', '--provider', 'groq', '--key-label='],
    ['migrate', '--from', 'litellm', '--path='],
    ['migrate', '--from', 'litellm', '--path'],
  ])('does not silently widen scope for %s %s %s', async (...args) => {
    const { options } = await sandbox();
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({
      choices: [{ message: { content: 'hello' } }], activeCooldowns: [],
    }));
    const res = await invoke(args, { ...options, env: { WIRESEAL_API_KEY: 'test' }, fetchFn });
    expect(res.code).toBe(1);
    expect(res.json.ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(['1', 'true', 'TRUE'])('honors --zdr=%s and explicit Never-Stop opt-out in chat', async value => {
    const { options } = await sandbox();
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ choices: [{ message: { content: 'done' } }] }));
    const res = await invoke(['chat', 'hello', '--zdr=' + value, '--never-stop=0'], {
      ...options, env: { WIRESEAL_API_KEY: 'test' }, fetchFn,
    });
    expect(res.code).toBe(0);
    const request = fetchFn.mock.calls[0]![1]!;
    expect(new Headers(request.headers).get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(JSON.parse(String(request.body)).model).toBe('wireseal/auto-code:zdr');
  });

  it('switches away from the default failover alias when Never-Stop is disabled interactively', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ choices: [{ message: { content: 'ok' } }] }));
    const result = await runChatRepl({
      apiKey: 'test', stdin: Readable.from(['/never-stop off\nhello\n/exit\n']), stdout: () => {}, fetchFn,
    });
    expect(result.ok).toBe(true);
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]?.body)).model).toBe('wireseal/auto-code');
  });

  it('keeps ZDR enabled on a mistyped interactive toggle', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ choices: [{ message: { content: 'ok' } }] }));
    await runChatRepl({
      apiKey: 'test', zdr: true, stdin: Readable.from(['/zdr onn\nhello\n/exit\n']), stdout: () => {}, fetchFn,
    });
    expect(new Headers(fetchFn.mock.calls[0]![1]?.headers).get('X-Wireseal-Zdr-Only')).toBe('true');
  });

  it('does not count missing or inconsistent clear results as successful deletions', async () => {
    for (const body of [{}, { cleared: true, clearedCount: -1 }, { cleared: false, clearedCount: 1 }]) {
      const result = await runCooldownsClear({
        apiKey: 'test', provider: 'groq', fetchFn: async () => Response.json(body),
      });
      expect(result).toMatchObject({ ok: false, totalCleared: 0 });
    }
  });
});

describe('credential origins (#6)', () => {
  const key = 'wsl_live_custom_gateway_example';
  const base = 'https://private.example.test/tenant';

  it.each(['not JSON', '{}', '{"error":"failed","data":[]}', '{"data":[null]}', '{"data":[{"id":" "}]}'])(
    'rejects malformed catalog replies for login and models without overwriting config (%s)', async (body) => {
      const { options, files } = await sandbox();
      const path = await files('.wireseal/config.json', '{}');
      const fetchFn = async () => new Response(body);
      const login = await invoke(['login', '--key', key, '--no-open'], { ...options, fetchFn });
      expect(login.code).toBe(1);
      expect(login.json.configPath).toBeNull();
      expect(await readFile(path, 'utf8')).toBe('{}');
      expect(await runModels({ ...options, fetchFn })).toMatchObject({ ok: false, models: [] });
    },
  );

  it('uses the full live catalog for login totals and the saved portal for keys', async () => {
    const { options } = await sandbox();
    const fetchFn: FetchLike = async url => {
      const data = [{ id: 'one', x_accessible: true }];
      if (new URL(String(url)).searchParams.get('connected_only') === 'false') {
        data.push({ id: 'two', x_accessible: false });
      }
      return Response.json({ data });
    };
    const result = await invoke(['login', '--api-base', base, '--key', key], { ...options, fetchFn });
    const keysUrl = new URL('/keys', base).href;
    expect(result.json).toMatchObject({ connectedModelsCount: 1, totalModelsCount: 2, keysUrl });
    expect((await invoke(['keys', '--no-open'], options)).json.keysUrl).toBe(keysUrl);
  });

  it('asks the gateway to evaluate model availability under the requested ZDR filter', async () => {
    const { options } = await sandbox();
    const models = await runModels({
      ...options, zdrOnly: true, fetchFn: async url => Response.json({
        data: new URL(String(url)).searchParams.get('zdr') === 'true'
          ? [{ id: 'ready', x_zdr: true }] : [{ id: 'wrong-route', x_zdr_capable: true }],
      }),
    });
    expect(models.models.map(m => m.id)).toEqual(['ready']);
  });

  it.each(['bad JSON', '{"ok":true}', '{"error":"failed"}', '{"choices":[]}'])(
    'does not declare setup ready after an invalid smoke completion (%s)', async body => {
      const { options } = await sandbox();
      const init = await runInit({
        ...options, client: 'cursor', apiKey: key, fetchFn: async () => new Response(body),
      });
      expect(init).toMatchObject({ ok: false, smokeTest: { ran: true, ok: false, status: 200 } });
      expect(init.errors.join(' ')).toMatch(/smoke/i);
    },
  );

  it.each(['request', 'response', 'privacy'])('checks the smoke receipt against the actual %s', async mismatch => {
    const { options } = await sandbox();
    const { key: signingKey, jwk } = await signer();
    const receiptId = 'rcpt_' + '2'.repeat(24);
    let receipt: unknown;
    const init = await runInit({
      ...options, client: 'cursor', apiKey: key, zdr: true, fetchFn: async (url, request) => {
        if (String(url).endsWith('jwks.json')) return Response.json({ keys: [jwk] });
        if (String(url).endsWith(receiptId)) return Response.json(receipt);
        const text = JSON.stringify({ choices: [{ message: { content: 'OK' } }] });
        receipt = await signReceipt({
          version: '1', receiptId, issuedAt: new Date().toISOString(), keyId: jwk.kid,
          modelRequested: 'wireseal/fast:zdr', modelServed: ALL_MODELS[0]!.id,
          upstreamProvider: 'groq', upstreamRequestId: null, proofTier: 'T1-Audited',
          quotaSource: 'byok', stream: false, promptTokens: 2, completionTokens: 1,
          ttftMs: 20, latencyMs: 30, zdrEnforced: mismatch !== 'privacy', privacyPolicy: 'zdr',
          requestSha256: await sha256Hex(mismatch === 'request' ? 'other' : String(request?.body)),
          responseSha256: await sha256Hex(mismatch === 'response' ? 'other' : text),
        }, signingKey);
        return new Response(text, { headers: { 'X-Wireseal-Receipt-Id': receiptId } });
      },
    });
    expect(init).toMatchObject({ ok: false, smokeTest: { ran: true, ok: false, signatureValid: true } });
    expect(init.errors.join(' ')).toMatch(/match|ZDR/i);
  });

  it('uses the base saved by login for authenticated commands and generated configs', async () => {
    const { root, options } = await sandbox();
    const seen: string[] = [];
    const fetchFn: FetchLike = async (input, init) => {
      seen.push(String(input));
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + key);
      if (String(input).endsWith('/chat/completions')) {
        return Response.json({ choices: [{ message: { content: 'OK' } }] });
      }
      return Response.json({ data: [] });
    };
    const io = { ...options, fetchFn };
    const login = await invoke(['login', '--api-base', base + '/v1/', '--key', key], io);
    expect(login.json.apiBaseUrl).toBe(base);
    expect((await invoke(['models'], io)).json.apiBaseUrl).toBe(base);
    expect((await runModels(io)).apiBaseUrl).toBe(base);
    expect((await invoke(['models', '--api-base', base + '/other'], io)).code).toBe(0);
    expect((await invoke(['usage'], io)).json.apiBaseUrl).toBe(base);
    const init = await invoke(['init', '--client', 'env'], io);
    expect(init.code).toBe(0);
    expect(await readFile(join(root, '.env'), 'utf8')).toContain('WIRESEAL_API_BASE=' + base);
    expect((await invoke(['models'], io)).json.apiBaseUrl).toBe(base);
    expect(seen).toHaveLength(7);
    expect(seen.every((url) => url.startsWith(base + '/'))).toBe(true);
  });

  it('rejects origin overrides before network or file writes, allowing explicit credentials', async () => {
    const { options, files, root } = await sandbox();
    await files('.wireseal/config.json', JSON.stringify({ apiKey: key, apiBaseUrl: base }));
    const fetchFn = vi.fn<FetchLike>(async () => Response.json({ data: [] }));
    const io = { ...options, fetchFn };
    const other = 'https://elsewhere.test';
    for (const command of [
      ['models'], ['usage'], ['combos'], ['chat', 'hi'], ['cooldowns', 'clear'], ['doctor'],
      ['init', '--client', 'env'], ['probe', 'model'], ['mcp'], ['diff', 'model', '--provider', 'openai', '--byok', 'dummy'],
    ]) {
      const result = await invoke([...command, '--api-base', other], io);
      expect(result.code).toBe(1);
      expect(result.json.error).toMatch(/--key.*WIRESEAL_API_KEY/);
      expect(result.raw).not.toContain(key);
    }
    for (const url of [other, 'http://private.example.test', 'https://private.example.test:8443']) {
      const result = await invoke(['models'], { ...io, env: { WIRESEAL_API_BASE: url } });
      expect(result.code).toBe(1);
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual(['.wireseal']);
    expect((await invoke(['models', '--api-base', other, '--key', 'new-key'], io)).code).toBe(0);
    expect((await invoke(['models'], {
      ...io, env: { WIRESEAL_API_BASE: other, WIRESEAL_API_KEY: 'env-key' },
    })).code).toBe(0);
    expect(fetchFn.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization')))
      .toEqual(['Bearer new-key', 'Bearer env-key']);
  });

  it('binds legacy saved keys to the default origin', async () => {
    const { files, options } = await sandbox();
    await files('.wireseal/config.json', JSON.stringify({ apiKey: key }));
    const fetchFn = vi.fn<FetchLike>();
    const result = await invoke(['models', '--gateway', base], { ...options, fetchFn });
    expect(result.code).toBe(1);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('init model and config editing (#3, #7, #8, #10)', () => {
  const key = 'wsl_live_new_wireseal_secret';
  const fetchFn: FetchLike = async () => Response.json({ choices: [{ message: { content: 'OK' } }] });
  const capable = ALL_MODELS.find((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'))!.id;
  const incompatible = ALL_MODELS.find((m) => m.routes.every((r) => r.privacyPolicy !== 'zdr'))!.id;

  it('expands only ZDR-capable peers and applies combined flags and pinned modifiers once', async () => {
    const { options } = await sandbox();
    const { code, json } = await invoke([
      'init', '--client', 'env', '--model', capable + ':zdr:redact:fast:fallback',
      '--compact', '--cache', '--redact', '--never-stop', '--dry-run',
    ], options);
    expect(code).toBe(0);
    expect(json).toMatchObject({ zdrOnly: true, neverStop: true });
    const parsed = parseModelSlugModifiers(json.model);
    expect(parsed.modifiers).toMatchObject({
      zdr: true, redact: true, compact: true, fast: true, fallback: true, cache: true,
    });
    const ids = parsed.baseModelId.split(',');
    expect(ids[0]).toBe(capable);
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) {
      expect(getModelById(id)?.routes.some((route) => route.privacyPolicy === 'zdr')).toBe(true);
    }
    expect(json.model.match(/:zdr/g)).toHaveLength(1);
    expect(json.files[0].content).toContain('WIRESEAL_ZDR_ONLY=true');
    expect(json.files[0].content).toContain('OPENAI_MODEL=' + json.model);
  });

  it('preserves modifiers on custom slugs, explicit chains, and online non-ZDR routes', async () => {
    const { options } = await sandbox();
    const init = (model: string) => runInit({ ...options, model, neverStop: true, dryRun: true });
    expect(parseModelSlugModifiers((await init('custom/model:zdr:redact')).model).modifiers)
      .toMatchObject({ zdr: true, neverStop: true, redact: true });
    const chain = await init('custom/first:zdr:cache,custom/second:compact');
    expect(chain.zdrOnly).toBe(true);
    expect(parseModelSlugModifiers(chain.model)).toMatchObject({
      baseModelId: 'custom/first,custom/second', modifiers: { zdr: true, cache: true, compact: true },
    });
    const online = await runInit({
      ...options, model: incompatible + ':online:redact', neverStop: true, zdr: false, dryRun: true,
    });
    expect(online.ok).toBe(true);
    expect(parseModelSlugModifiers(online.model).modifiers)
      .toMatchObject({ zdr: false, online: true, redact: true });
  });

  it('rejects contradictory privacy choices without touching client files', async () => {
    const { root, options } = await sandbox();
    const fetch = vi.fn<FetchLike>();
    for (const args of [
      ['--zdr', '--no-zdr'], ['--zdr', '--online'], ['--model', capable + ':zdr:online'],
      ['--model', capable + ':zdr', '--no-zdr'], ['--model', incompatible, '--zdr', '--never-stop'],
      ['--model', capable + ',' + incompatible + ':zdr'], ['--model', capable + ':never-stop', '--no-never-stop'],
    ]) {
      const result = await invoke(['init', '--client', 'env', '--key', key, ...args], { ...options, fetchFn: fetch });
      expect(result.code).toBe(1);
      expect(result.json.ok).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([]);
  });

  it('keeps existing file contents and unmasked keys out of dry runs and written previews for every client', async () => {
    const { files, options } = await sandbox();
    const paths = await Promise.all([
      files('.env', 'OTHER_SECRET=foreign-private-value\n'),
      files('.claude/settings.json', '{"env":{"OTHER_SECRET":"foreign-private-value"}}'),
      files('opencode.json', '{"model":"foreign-private-value","provider":{"other":{}}}'),
      files('.config/zed/settings.json', '{"language_models":{"other":"foreign-private-value"}}'),
      files('.codex/config.toml', '[profiles.other]\nmodel = "foreign-private-value"\n'),
      files('.continue/config.yaml', 'models:\n  - name: Other\n    apiKey: foreign-private-value\n'),
      files('.aider.conf.yml', 'other: foreign-private-value\n'),
      files('.pi/agent/models.json', '{"providers":{"other":{"apiKey":"foreign-private-value"}}}'),
      files('.qwen/settings.json', '{"modelProviders":{"openai":[{"id":"foreign-private-value","baseUrl":"https://other.test/v1","envKey":"OTHER_KEY"}]}}'),
      files('.nanobot/config.json', '{"providers":{"other":{"apiKey":"foreign-private-value"}}}'),
      files('.factory/settings.json', '{"customModels":[{"id":"custom:other","displayName":"Other","apiKey":"foreign-private-value"}]}'),
      files('.config/raycast/ai/providers.yaml', 'providers:\n  - id: other\n    name: Other\n    api_keys:\n      other: foreign-private-value\n'),
    ]);
    for (const extra of [['--dry-run'], []]) {
      const result = await invoke(['init', '--client', 'all', '--key', key, ...extra], { ...options, fetchFn });
      expect(result.code).toBe(0);
      expect(result.raw).not.toContain(key);
      expect(result.raw).not.toMatch(/OTHER_SECRET|foreign-private-value|profiles\.other/);
      expect(result.json.files).toHaveLength(14);
      expect(result.json.instructions).toHaveLength(8);
    }
    for (const path of paths) expect(await readFile(path, 'utf8')).toContain('foreign-private-value');
    const short = await runInit({ ...options, client: 'all', apiKey: 'tiny', dryRun: true });
    expect(JSON.stringify(short)).not.toContain('tiny');
  });

  it('does not expose malformed JSON fragments as config errors', async () => {
    const { files, options } = await sandbox();
    await files('opencode.json', 'private-value-not-json');
    const result = await runInit({ ...options, client: 'opencode', dryRun: true });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('private-value');
  });

  it('updates only Codex root keys and its provider even with indented sections and multiline values', async () => {
    const { files, options } = await sandbox();
    const profiles = '[profiles.personal]\r\nmodel = "other"\r\nmodel_provider = "unrelated"\r\n';
    const keep = '  [profiles.keep] # keep this\r\n  model = "personal" # unchanged\r\n';
    const multi = 'note = """\r\n[not.a.table]\r\nmodel_provider = "literal"\r\n"""\r\n';
    const target = await files('.codex/config.toml',
      '# intro\r\n  model  = "old"  # root\r\n' + multi + profiles +
      '  [model_providers.wireseal] # settings\r\n  base_url = "old"  # URL\r\n# my comment\r\n' + keep);
    const init = () => runInit({ ...options, client: 'codex', apiKey: key, zdr: false, fetchFn });
    expect((await init()).ok).toBe(true);
    const updated = await readFile(target, 'utf8');
    expect(updated).toContain('  model  = "wireseal/never-stop"  # root\r\n');
    expect(updated.indexOf('model_provider = "wireseal"')).toBeLessThan(updated.indexOf(profiles));
    expect(updated).toContain(profiles);
    expect(updated).toContain(multi);
    expect(updated).toContain('  base_url = "https://api.wireseal.dev/v1"  # URL\r\n# my comment\r\n' + keep);
    expect(updated.match(/\[model_providers\.wireseal\]/g)).toHaveLength(1);
    expect((await init()).files[0]?.written).toBe(false);
    expect(await readFile(target, 'utf8')).toBe(updated);
  });

  it('adds missing root keys without turning profile assignments into defaults', async () => {
    const { files, options } = await sandbox();
    const original = ' [profiles.personal]\n model = "keep"\n model_provider = "mine"\n';
    const target = await files('.codex/config.toml', original);
    await runInit({ ...options, client: 'codex', apiKey: key, zdr: false, fetchFn });
    const updated = await readFile(target, 'utf8');
    expect(updated).toContain('model_provider = "wireseal"\nmodel = "wireseal/never-stop"\n' + original);
  });

  it.each([
    'http_headers = { "X-Team" = "A, B #1", "x-wireseal-zdr-only" = "false" } # keep',
    '[model_providers.wireseal.http_headers] # keep\n"X-Team" = "A, B #1"\nx-wireseal-zdr-only = "false"',
    'http_headers."X-Team" = "A, B #1" # keep\nhttp_headers.x-wireseal-zdr-only = "false"',
  ])('merges managed Codex headers without overwriting user headers (%s)', async headers => {
    const { files, options } = await sandbox();
    const file = await files('.codex/config.toml', '[model_providers.wireseal]\n' + headers + '\n');
    const init = (enabled: boolean) => runInit({
      ...options, client: 'codex', apiKey: key, zdr: enabled, neverStop: enabled, fetchFn,
    });
    expect((await init(true)).ok).toBe(true);
    const updated = await readFile(file, 'utf8');
    expect(updated).toContain('"X-Team" = "A, B #1"');
    expect(updated).toContain('# keep');
    expect(updated.match(/x-wireseal-zdr-only/gi)).toHaveLength(1);
    expect(updated.match(/x-wireseal-never-stop/gi)).toHaveLength(1);
    expect(updated).not.toContain('= "false"');
    if (!headers.startsWith('http_headers =')) expect(updated).not.toContain('http_headers = {');
    expect((await init(true)).files[0]?.written).toBe(false);
    expect((await init(false)).ok).toBe(true);
    const disabled = await readFile(file, 'utf8');
    expect(disabled).toContain('"X-Team" = "A, B #1"');
    expect(disabled).not.toMatch(/x-wireseal-(zdr-only|never-stop)/i);
  });

  it('updates only root Aider keys, retaining nested model settings, quotes, comments and CRLF', async () => {
    const { files, options } = await sandbox();
    const nested = 'extra:\r\n  model: keep\r\n  openai-api-base: untouched\r\n';
    const file = await files('.aider.conf.yml', nested + '"model": old # note\r\n');
    const init = () => runInit({ ...options, client: 'aider', apiKey: key, zdr: false, fetchFn });
    expect((await init()).ok).toBe(true);
    const result = await readFile(file, 'utf8');
    expect(result.startsWith(nested + '"model": openai/wireseal/never-stop # note\r\n')).toBe(true);
    expect(result).not.toMatch(/^model:/m);
    expect((await init()).files[0]?.written).toBe(false);
  });

  it('merges a Goose custom provider, preserves unrelated fields and refuses malformed JSON', async () => {
    const { files, options } = await sandbox();
    const file = await files('.config/goose/custom_providers/wireseal.json', '{"timeout":30}');
    const init = () => runInit({ ...options, client: 'goose', apiKey: key, fetchFn });
    expect((await init()).ok).toBe(true);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ name: 'wireseal', timeout: 30 });
    await writeFile(file, '{invalid');
    expect((await init()).ok).toBe(false);
    expect(await readFile(file, 'utf8')).toBe('{invalid');
  });

  it('updates the detected local .crush.json instead of creating a competing project file', async () => {
    const { root, files, options } = await sandbox();
    const file = await files('.crush.json', '{"providers":{"other":{}}}');
    const init = await runInit({ ...options, client: 'crush', apiKey: key, fetchFn });
    expect(init.files[0]?.filePath).toBe(file);
    expect(JSON.parse(await readFile(file, 'utf8')).providers).toMatchObject({ other: {}, wireseal: {} });
    expect(await readdir(root)).not.toContain('crush.json');
  });

  it('edits the existing Continue list item, preserving other models, nested options and comments', async () => {
    const { files, options } = await sandbox();
    const before = 'models: # keep\n  - name: First\n    apiBase: https://other.test\n    apiKey: keep-this\n';
    const after = '  - name: Last\n    model: other\ncontext:\n  - provider: docs\n';
    const target = await files('.continue/config.yaml', before +
      '  - provider: openai\n    name: "Wireseal (obsolete)"\n    apiKey: old-key # key\n' +
      '    apiBase: https://old.test/v1\n    model: obsolete\n    roles:\n      - chat\n' +
      '    requestOptions:\n      timeout: 5000\n      headers:\n        X-Custom: yes\n' + after);
    const init = (zdr: boolean) => runInit({
      ...options, client: 'continue', apiKey: key, apiBaseUrl: 'https://new.test', model: capable, zdr, fetchFn,
    });
    expect((await init(true)).files[0]).toMatchObject({ action: 'updated', written: true });
    const saved = await readFile(target, 'utf8');
    expect(saved.startsWith(before)).toBe(true);
    expect(saved.endsWith(after)).toBe(true);
    expect(saved).toContain('apiKey: ' + key + ' # key');
    expect(saved).toContain('apiBase: https://new.test/v1');
    expect(saved).toContain('model: ' + capable + ':zdr');
    expect(saved).toContain('timeout: 5000');
    expect(saved).toContain('X-Custom: yes');
    expect(saved).not.toMatch(/obsolete|old-key|old\.test/);
    expect(saved.match(/name: Wireseal/g)).toHaveLength(1);
    expect((await init(true)).files[0]).toMatchObject({ action: 'unchanged', written: false });
    expect(await readFile(target, 'utf8')).toBe(saved);
    expect((await init(false)).files[0]?.action).toBe('updated');
    expect(await readFile(target, 'utf8')).not.toMatch(/zdr/i);
  });

  it('updates Continue flow collections without splitting quoted values or nested arrays', async () => {
    const { files, options } = await sandbox();
    const other = '{name: "Keep, me", model: keep, roles: [chat, edit]}';
    const target = await files('.continue/config.yaml', 'models: [' + other +
      ', {name: Wireseal, model: stale, apiKey: old, requestOptions: {headers: {X-Other: keep}}}]\n');
    const init = () => runInit({ ...options, client: 'continue', apiKey: key, zdr: true, fetchFn });
    expect((await init()).files[0]?.action).toBe('updated');
    const updated = await readFile(target, 'utf8');
    expect(updated).toContain(other);
    expect(updated).toContain('X-Other: keep');
    expect(updated).toContain('apiKey: ' + key);
    expect(updated).not.toContain('stale');
    expect((await init()).files[0]?.action).toBe('unchanged');
  });
});

function byteStream(text: string) {
  // One byte per read forces split CRLFs and UTF-8 code points.
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
}

describe('chat completions, arguments and comparison evidence (#11, #17, #21, #38)', () => {
  const apiKey = 'wsl_live_test';
  const messages = [{ role: 'user', content: 'hello' }] as const;
  const completion = { choices: [{ message: { content: 'message' } }] };

  it.each(['\r', '\n', '\r\n'])('reads split SSE lines and receipt trailers with %j endings', async (eol) => {
    const body = [
      ': heartbeat', 'data: {"choices":[', 'data: {"delta":{"content":"hé"}}]}', '',
      'data: {"choices":[{"delta":{"content":"llo"}}]}', '',
      ': wireseal-receipt {"id":"test-id","sig":"test-signature"}', 'data: [DONE]', '', '',
    ].join(eol);
    const chunks: string[] = [];
    const result = await streamChatTurn({
      messages, apiKey, onContentDelta: (delta) => chunks.push(delta),
      fetchFn: async () => new Response(byteStream(body), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    expect(result).toMatchObject({ ok: true, content: 'héllo', receiptId: 'test-id', signature: 'test-signature' });
    expect(chunks.join('')).toBe('héllo');
  });

  it.each([
    '{"error":{"message":"Unavailable"}}', '{"error":"failed","choices":[{"message":{"content":"ignored"}}]}',
    '{"choices":[]}', '{"choices":[{"message":{"content":42}}]}', '{}', 'not-json', 'null',
  ])('rejects invalid HTTP 200 completions in both modes (%s)', async (body) => {
    const fetchFn = async () => new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    const onContentDelta = vi.fn();
    const results = [
      await runChat({ prompt: 'hello', apiKey, fetchFn }),
      await streamChatTurn({ messages, apiKey, fetchFn, onContentDelta }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      expect(result.error).toBeTruthy();
      if (body.includes('Unavailable')) expect(result.error).toContain('Unavailable');
    }
    expect(onContentDelta).not.toHaveBeenCalled();
  });

  it('accepts a real JSON completion when a streaming server falls back to JSON', async () => {
    const result = await streamChatTurn({ messages, apiKey, fetchFn: async () => Response.json(completion) });
    expect(result).toMatchObject({ ok: true, content: 'message' });
  });

  it('handles placeholder errors and rejects explicit error events even with content', async () => {
    const fetchFn = async () => Response.json({ ...completion, error: { message: '' } });
    expect(await runChat({ prompt: 'hello', apiKey, fetchFn })).toMatchObject({ ok: true });
    const failed = async () => Response.json({ ...completion, type: 'error', message: 'Rejected' });
    expect(await runChat({ prompt: 'hello', apiKey, fetchFn: failed })).toMatchObject({ ok: false });
  });

  it.each(['json', 'sse', 'split'])('keeps Unicode offsets when splitting inline reasoning (%s)', async mode => {
    const pieces = ['İ<Th', 'InK>İr</thi', 'NK>答😀'];
    const frames = mode === 'split' ? pieces : [pieces.join('')];
    const fetchFn = async () => mode === 'json'
      ? Response.json({ choices: [{ message: { content: pieces.join('') } }] })
      : new Response(frames.map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n').join(''));
    expect(await streamChatTurn({ messages, apiKey, fetchFn })).toMatchObject({
      ok: true, reasoning: 'İr', content: 'İ答😀',
    });
  });

  it.each(['json', 'sse', 'inline'])('stops within a combined %s event when reasoning cancels the turn', async mode => {
    const controller = new AbortController();
    const onContentDelta = vi.fn();
    const event = mode === 'inline' ? { content: '<think>first</think>second' }
      : { reasoning_content: 'first', content: 'second' };
    const fetchFn = async () => mode === 'json'
      ? Response.json({ choices: [{ message: event }] })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: event }] }) + '\n\ndata: [DONE]\n\n');
    const result = await streamChatTurn({
      messages, apiKey, fetchFn, signal: controller.signal,
      onReasoningDelta: () => controller.abort(), onContentDelta,
    });
    expect(result).toMatchObject({ ok: false, aborted: true, reasoning: 'first', content: '' });
    expect(onContentDelta).not.toHaveBeenCalled();
  });

  it('ignores a pending tag suffix on cancellation and rejects whitespace-only output', async () => {
    const result = await streamChatTurn({ messages, apiKey,
      fetchFn: async () => new Response('data: {"choices":[{"delta":{"content":"  "}}]}\n\ndata: [DONE]\n\n'),
    });
    expect(result.ok).toBe(false);
    const controller = new AbortController();
    const turn = await streamChatTurn({ messages, apiKey, signal: controller.signal,
      onContentDelta: () => controller.abort(),
      fetchFn: async () => Response.json({ choices: [{ message: { content: 'first<thi' } }] }),
    });
    expect(turn).toMatchObject({ aborted: true, content: 'first' });
  });

  it('skips dispatch if already aborted', async () => {
    const fetchFn = vi.fn(async () => Response.json(completion));
    const turn = await streamChatTurn({ messages, apiKey, signal: AbortSignal.abort(), fetchFn });
    const chat = await runChat({ prompt: 'hello', apiKey, signal: AbortSignal.abort(), fetchFn });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(chat.ok).toBe(false);
    expect(turn).toMatchObject({ aborted: true, ok: false });
  });

  it('cancels a stalled regular chat body and declines oversized chat JSON in both modes', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const job = runChat({ prompt: 'hello', apiKey, signal: controller.signal, fetchFn: async () => new Response(body) });
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await new Promise(resolve => setImmediate(resolve));
    expect(await Promise.race([job, Promise.resolve(null)])).toMatchObject({ ok: false });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    const fetchFn = async () => Response.json(completion, { headers: { 'Content-Length': String(16 * 1024 * 1024 + 1) } });
    expect((await runChat({ prompt: 'hello', apiKey, fetchFn })).ok).toBe(false);
    expect((await streamChatTurn({ messages, apiKey, fetchFn })).ok).toBe(false);
  });

  it.each([200, 503])('interrupts a stalled HTTP %i JSON reply', async status => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const job = streamChatTurn({ messages, apiKey, signal: controller.signal,
      fetchFn: async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } }),
    });
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await new Promise(resolve => setImmediate(resolve));
    expect(await Promise.race([job, Promise.resolve(null)])).toMatchObject({ aborted: true, ok: false });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('stops between buffered events when a delta cancels the turn', async () => {
    const controller = new AbortController();
    const body = ['first', 'second'].map(content =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n').join('');
    const turn = await streamChatTurn({
      messages, apiKey, signal: controller.signal, onContentDelta: () => controller.abort(),
      fetchFn: async () => new Response(body + 'data: [DONE]\n\n'),
    });
    expect(turn).toMatchObject({ aborted: true, content: 'first' });
  });

  it('preserves the first stream error and receipt without waiting forever for EOF', async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('data: {"type":"error","message":"First"}\n\n'));
        controller.enqueue(encoder.encode('data: {"error":"Second"}\n\n: wireseal-receipt {"id":"late"}\n\n'));
      },
      cancel,
    });
    const result = streamChatTurn({ messages, apiKey, fetchFn: async () => new Response(body) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await result).toMatchObject({ ok: false, error: 'First', receiptId: 'late', aborted: false });
  });

  it.each([['--stdin', 'summarize'], ['summarize', '--stdin']])('keeps the prompt with %s %s', async (a, b) => {
    const args = ['chat', a, b];
    expect(parseArgs(args)).toMatchObject({ flags: { stdin: true }, positionals: ['summarize'] });
    const fetchFn = vi.fn<FetchLike>(async () => Response.json(completion));
    const { code } = await invoke(args, { env: { WIRESEAL_API_KEY: apiKey }, stdin: Readable.from(['my data']), fetchFn });
    expect(code).toBe(0);
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]?.body)).messages)
      .toEqual([{ role: 'user', content: 'summarize\n\nmy data' }]);
  });

  it.each(['not JSON', '{}', 'null', '{"choices":[{"message":{"content":" "}}]}', '{"error":"gateway failure"}'])(
    'reports a failed diff when both probes return %s', async (body) => {
      const result = await runDiffAudit({
        model: 'example/model', provider: 'openai', byokKey: 'official-test-key', prompts: 1,
        fetchFn: async () => new Response(body),
      });
      expect(result).toMatchObject({ ok: false, verdict: 'failed', promptsRun: 1 });
      expect(result.errors.join(' ')).toMatch(/invalid JSON|no comparable evidence/i);
      expect(result.comparisons[0]?.textJaccard).toBeNull();
    },
  );

  it('requires evidence from both sides of every probe, including after a valid first pair', async () => {
    let calls = 0;
    const result = await runDiffAudit({
      model: 'example/model', provider: 'openai', byokKey: 'official-test-key', prompts: 2,
      fetchFn: async () => Response.json(++calls === 4 ? {} : completion),
    });
    expect(result).toMatchObject({ ok: false, verdict: 'failed', promptsRun: 2 });
    expect(result.comparisons.map((c) => c.textJaccard)).toEqual([1, null]);
  });
});

const rpc = (id: string | number, method = 'ping') => ({ jsonrpc: '2.0', id, method });
const response = (id: string | number, result: unknown = {}) => ({ jsonrpc: '2.0', id, result });
const line = (value: unknown) => JSON.stringify(value) + '\n';

async function bridgeOptions() {
  const { options } = await sandbox();
  const out: string[] = [];
  const err: string[] = [];
  const input = new PassThrough();
  onTestFinished(() => { input.destroy(); });
  return {
    out, err, input,
    io: { ...options, input, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) },
  };
}

describe('MCP Streamable HTTP bridge (#13, #14, #15, #16)', () => {
  it('keeps endpoint paths and transport details off both diagnostic channels', async () => {
    const { io, input, out, err } = await bridgeOptions();
    input.end(line(rpc(1)));
    await runMcpBridge({
      ...io, gatewayUrl: 'https://gateway.test/internal-prefix',
      fetchFn: async () => { throw new Error('Failure in private-context'); },
    });
    expect(JSON.parse(out[0]!)).toMatchObject({ id: 1, error: { code: -32000 } });
    expect([...out, ...err].join(' ')).not.toMatch(/internal-prefix|private-context/);
  });

  it.each([200, 302])('discards an oversized or redirected response without reading (HTTP %i)', async status => {
    const { io, input, out } = await bridgeOptions();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ cancel });
    input.end(line(rpc(1)));
    const result = await runMcpBridge({
      ...io, fetchFn: async () => new Response(body, {
        status, headers: status === 200 ? { 'Content-Length': String(33 * 1024 * 1024) } : {},
      }),
    });
    expect(result.errorsCount).toBe(1);
    expect(JSON.parse(out[0]!)).toMatchObject({ id: 1, error: { code: -32000 } });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([200, 503])('cancels a pending JSON body after HTTP %i even if fetch ignores abort', async status => {
    const { io, input, out } = await bridgeOptions();
    const started = gate();
    const forwarded = gate();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ pull() { started.open(); }, cancel }, { highWaterMark: 0 });
    const bridge = runMcpBridge({ ...io, fetchFn: async (_url, init) => {
      if (JSON.parse(String(init?.body)).method === 'notifications/cancelled') {
        forwarded.open();
        return new Response(null, { status: 202 });
      }
      return new Response(body, { status });
    } });
    input.write(line(rpc(1)));
    await started.wait;
    input.end(line({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }));
    await forwarded.wait;
    await yieldToIO();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(await bridge).toMatchObject({ ok: true, errorsCount: 0 });
    expect(out).toEqual([]);
  });

  it.each([true, false])('omits cancelled calls from queued batches while retaining notifications (other call %s)', async (other) => {
    const { io, input, out } = await bridgeOptions();
    const initialized = gate();
    const firstPost = gate();
    const batches: unknown[] = [];
    const notice = { jsonrpc: '2.0', method: 'notifications/initialized' };
    const bridge = runMcpBridge({
      ...io,
      fetchFn: async (_url, init) => {
        const msg = JSON.parse(String(init?.body));
        if (msg.id === 1) {
          firstPost.open();
          await initialized.wait;
          return Response.json(response(1));
        }
        if (Array.isArray(msg)) {
          batches.push(msg);
          if (other) return Response.json([response(3)]);
        }
        return new Response(null, { status: 202 });
      },
    });
    input.write(line(rpc(1, 'initialize')));
    await firstPost.wait;
    input.end(line([rpc(2, 'tools/call'), notice, ...(other ? [rpc(3)] : [])]) +
      line({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } }));
    // Let each line reach the queue while initialize still holds the transport.
    for (let i = 0; i < 4; i++) await yieldToIO();
    initialized.open();
    expect(await bridge).toMatchObject({ ok: true, errorsCount: 0 });
    expect(batches).toEqual([[notice, ...(other ? [rpc(3)] : [])]]);
    expect(out).toHaveLength(other ? 2 : 1);
  });

  it.each(['404', 'session-error'])('orders initialization and clears expired session headers (%s)', async (failure) => {
    const { io, input, out } = await bridgeOptions();
    const headers: Headers[] = [];
    const initialized = gate();
    const firstPost = gate();
    const expired = gate();
    const bridge = runMcpBridge({
      ...io,
      stdout: (data) => {
        out.push(data);
        if (JSON.parse(data).id === 2) expired.open();
      },
      fetchFn: async (_url, init) => {
        headers.push(new Headers(init?.headers));
        const msg = JSON.parse(String(init?.body));
        if (msg.id === 1) {
          firstPost.open();
          await initialized.wait;
          return Response.json(response(1, { protocolVersion: '2025-06-18' }), {
            headers: { 'MCP-Session-Id': 'negotiated-session' },
          });
        }
        if (!msg.id) return new Response(null, { status: 202 });
        if (msg.id === 2) return failure === '404' ? new Response(null, { status: 404 })
          : Response.json({ jsonrpc: '2.0', id: 2, error: { code: -32001, message: 'Session expired' } });
        return Response.json(response(msg.id));
      },
    });
    input.write(line(rpc(1, 'initialize')) +
      line({ jsonrpc: '2.0', method: 'notifications/initialized' }) + line(rpc(2)));
    await firstPost.wait;
    expect(headers).toHaveLength(1);
    initialized.open();
    await expired.wait;
    input.end(line(rpc(3)));
    expect(await bridge).toMatchObject({ ok: false, messagesProcessed: 4, errorsCount: 1 });
    expect(out.map((s) => JSON.parse(s).id)).toEqual([1, 2, 3]);
    expect(headers.map((h) => h.get('MCP-Session-Id'))).toEqual([null, 'negotiated-session', 'negotiated-session', null]);
    expect(headers.map((h) => h.get('MCP-Protocol-Version'))).toEqual([null, '2025-06-18', '2025-06-18', null]);
  });

  it('forwards a multiline SSE notification before EOF and reads a later response with split CRLF', async () => {
    const { io, input, out } = await bridgeOptions();
    const first = gate();
    const progress = { jsonrpc: '2.0', method: 'notifications/progress', params: { detail: 'hé' } };
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const bytes = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    const bridge = runMcpBridge({
      ...io,
      stdout: (data) => { out.push(data); first.open(); },
      fetchFn: async (_url, init) => {
        expect(new Headers(init?.headers).get('accept')).toBe('application/json, text/event-stream');
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
      },
    });
    input.end(line(rpc('a')));
    stream.enqueue(bytes.encode(': keep-alive\revent: message\rdata: {"jsonrpc":"2.0",\r'));
    stream.enqueue(bytes.encode('data: "method":"notifications/progress","params":{"detail":"hé"}}\r\r'));
    await first.wait;
    expect(out).toEqual([JSON.stringify(progress)]);
    stream.enqueue(bytes.encode('data: ' + JSON.stringify(response('a')) + '\r'));
    stream.enqueue(bytes.encode('\n\r\n'));
    expect(await bridge).toMatchObject({ ok: true, errorsCount: 0 });
    expect(out[1]).toBe(JSON.stringify(response('a')));
  });

  it.each([
    [503, { error: 'Unavailable' }],
    [403, response('original')],
    [200, { error: 'not an RPC response' }],
    [200, { jsonrpc: '1.0', id: 'original', result: {} }],
    [200, response('unrelated')],
    [200, { jsonrpc: '2.0', id: 'original', error: { message: 'no code' } }],
    [200, { ...response('original'), error: { code: 1, message: 'both' } }],
  ] as const)('converts an invalid gateway reply (%i, %o) into a matching RPC error', async (status, body) => {
    const { io, input, out } = await bridgeOptions();
    input.end(line(rpc('original')));
    const result = await runMcpBridge({ ...io, fetchFn: async () => Response.json(body, { status }) });
    expect(result).toMatchObject({ ok: false, errorsCount: 1 });
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toMatchObject({
      jsonrpc: '2.0', id: 'original', error: { code: -32000, message: expect.any(String) },
    });
    if (status !== 200) expect(out[0]).toContain(String(status));
  });

  it('rejects an incorrect response batch as a unit and never fabricates a notification ID', async () => {
    const { io, input, out } = await bridgeOptions();
    input.end(line([rpc(1), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc(2)]));
    const result = await runMcpBridge({ ...io, fetchFn: async () => Response.json([response(1), response(1)]) });
    expect(result.errorsCount).toBe(1);
    expect(JSON.parse(out[0]!)).toMatchObject([
      { id: 1, error: { code: -32000 } }, { id: 2, error: { code: -32000 } },
    ]);
  });

  it('bounds HTTP concurrency and forwards cancellation even when the ordinary slots are all busy', async () => {
    const { io, input, out } = await bridgeOptions();
    const release = gate();
    const cancelled = gate();
    let live = 0;
    let peak = 0;
    const bridge = runMcpBridge({
      ...io, fetchFn: async (_url, init) => {
        const { method, id } = JSON.parse(String(init?.body));
        if (method === 'notifications/cancelled') {
          cancelled.open();
          return new Response(null, { status: 204 });
        }
        live++;
        peak = Math.max(peak, live);
        try {
          if (id === 0) {
            return await new Promise<Response>((_, reject) => {
              init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
            });
          }
          await release.wait;
          return Response.json(response(id));
        } finally {
          live--;
        }
      },
    });
    const batch = Array.from({ length: 20 }, (_, id) => line(rpc(id))).join('');
    input.end(batch + line({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 0 } }));
    await cancelled.wait;
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    release.open();
    expect(await bridge).toMatchObject({ ok: true, messagesProcessed: 21, errorsCount: 0 });
    expect(out).toHaveLength(19);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it('aborts only the matching outstanding request and forwards cancellation before other requests finish', async () => {
    const { io, input, out } = await bridgeOptions();
    const ready = gate();
    const forwarded = gate();
    const release = gate();
    const signals = new Map<string | number, AbortSignal>();
    const bridge = runMcpBridge({
      ...io, fetchFn: async (_url, init) => {
        const msg = JSON.parse(String(init?.body));
        if (msg.method === 'notifications/cancelled') {
          forwarded.open();
          return new Response(null, { status: 202 });
        }
        const signal = init!.signal!;
        signals.set(msg.id, signal);
        if (signals.size === 2) ready.open();
        if (msg.id === '1') {
          return new Promise<Response>((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          });
        }
        await release.wait;
        return Response.json(response(msg.id));
      },
    });
    input.write(line(rpc('1')) + line(rpc(1)));
    await ready.wait;
    input.end(line({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: '1' } }));
    await forwarded.wait;
    expect(signals.get('1')?.aborted).toBe(true);
    expect(signals.get(1)?.aborted).toBe(false);
    release.open();
    expect(await bridge).toMatchObject({ ok: true, messagesProcessed: 3, errorsCount: 0 });
    expect(out).toEqual([JSON.stringify(response(1))]);
  });
});
