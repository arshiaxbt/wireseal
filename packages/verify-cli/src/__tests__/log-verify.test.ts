// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildJwks,
  buildTileBytes,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  hashLeaf,
  signCheckpoint,
  tilePathFor,
} from '@wireseal/shared';
import { runCli } from '../cli.js';
import type { FetchLike } from '../lib/http.js';

const tempDirs: string[] = [];

async function makeTempStateFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-cli-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'checkpoint.json');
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

describe('wireseal-verify log-verify', () => {
  it('pins initial checkpoint, then verifies C2SP tile consistency on append-only growth (exit 0)', async () => {
    const stateFile = await makeTempStateFile();
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-log-key-1';
    const jwk = await exportPublicJwk(keyPair.publicKey, kid);
    const jwks = buildJwks([jwk]);
    const origin = 'wireseal.dev/transparency/v1';

    // Tree v1: 3 leaves
    const leavesV1 = await Promise.all([
      hashLeaf('probe-0'),
      hashLeaf('probe-1'),
      hashLeaf('probe-2'),
    ]);
    const rootV1 = await computeMerkleRoot(leavesV1);
    const cpV1 = await signCheckpoint(
      { origin, treeSize: leavesV1.length, rootHash: rootV1 },
      keyPair.privateKey,
      kid,
    );

    // Tree v2: append 4 more leaves (total 7)
    const leavesV2 = [
      ...leavesV1,
      ...(await Promise.all([
        hashLeaf('probe-3'),
        hashLeaf('probe-4'),
        hashLeaf('probe-5'),
        hashLeaf('probe-6'),
      ])),
    ];
    const rootV2 = await computeMerkleRoot(leavesV2);
    const cpV2 = await signCheckpoint(
      { origin, treeSize: leavesV2.length, rootHash: rootV2 },
      keyPair.privateKey,
      kid,
    );

    let activeVersion: 1 | 2 = 1;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith('/v1/transparency/checkpoint')) {
        const cp = activeVersion === 1 ? cpV1 : cpV2;
        return new Response(cp.note, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const expectedTilePath = tilePathFor(0, 0, leavesV2.length);
      if (url.endsWith(`/v1/transparency/${expectedTilePath}`)) {
        return new Response(buildTileBytes(leavesV2), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Initial pin
    const run1 = captureCli();
    const code1 = await runCli(
      ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile, '--json'],
      { ...run1.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );
    expect(code1).toBe(0);
    const res1 = JSON.parse(run1.out.join('\n')) as {
      ok: boolean;
      mode: string;
      currentTreeSize: number;
    };
    expect(res1.ok).toBe(true);
    expect(res1.mode).toBe('initial-pin');
    expect(res1.currentTreeSize).toBe(3);

    // 2. Append-only growth from 3 -> 7
    activeVersion = 2;
    const run2 = captureCli();
    const code2 = await runCli(
      ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile, '--json'],
      { ...run2.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );
    expect(code2).toBe(0);
    const res2 = JSON.parse(run2.out.join('\n')) as {
      ok: boolean;
      mode: string;
      previousTreeSize: number;
      currentTreeSize: number;
      consistencyVerified: boolean;
      tilesFetched: number;
    };
    expect(res2.ok).toBe(true);
    expect(res2.mode).toBe('consistent-growth');
    expect(res2.previousTreeSize).toBe(3);
    expect(res2.currentTreeSize).toBe(7);
    expect(res2.consistencyVerified).toBe(true);
    expect(res2.tilesFetched).toBeGreaterThanOrEqual(1);
  });

  it('fails (exit 1) on history rollback (treeSize shrinks) and preserves pinned state', async () => {
    const stateFile = await makeTempStateFile();
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-log-key-1';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);
    const origin = 'wireseal.dev/transparency/v1';

    const leaves5 = await Promise.all(
      Array.from({ length: 5 }, (_, i) => hashLeaf(`entry-${i}`)),
    );
    const cp5 = await signCheckpoint(
      { origin, treeSize: 5, rootHash: await computeMerkleRoot(leaves5) },
      keyPair.privateKey,
      kid,
    );

    const leaves3 = leaves5.slice(0, 3);
    const cp3 = await signCheckpoint(
      { origin, treeSize: 3, rootHash: await computeMerkleRoot(leaves3) },
      keyPair.privateKey,
      kid,
    );

    let rolledBack = false;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith('/v1/transparency/checkpoint')) {
        return new Response(JSON.stringify({ note: rolledBack ? cp3.note : cp5.note }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    // Pin treeSize = 5
    const pin = captureCli();
    expect(
      await runCli(
        ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile],
        { ...pin.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      ),
    ).toBe(0);

    // Server rolls back to treeSize = 3
    rolledBack = true;
    const check = captureCli();
    const code = await runCli(
      ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile, '--json'],
      { ...check.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(1);
    const parsed = JSON.parse(check.out.join('\n')) as {
      ok: boolean;
      stateUpdated: boolean;
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.stateUpdated).toBe(false);
    expect(parsed.errors.some((e) => e.toLowerCase().includes('rollback'))).toBe(true);

    // Confirm local state file was NOT overwritten with rolled-back tree
    const saved = JSON.parse(await fs.readFile(stateFile, 'utf8')) as { treeSize: number };
    expect(saved.treeSize).toBe(5);
  });

  it('fails (exit 1) when historical leaf is silently rewritten while treeSize grows', async () => {
    const stateFile = await makeTempStateFile();
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-log-key-1';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);
    const origin = 'wireseal.dev/transparency/v1';

    const originalLeaves = await Promise.all([
      hashLeaf('probe-0-FAILED'),
      hashLeaf('probe-1-PASS'),
      hashLeaf('probe-2-PASS'),
    ]);
    const cpOriginal = await signCheckpoint(
      { origin, treeSize: 3, rootHash: await computeMerkleRoot(originalLeaves) },
      keyPair.privateKey,
      kid,
    );

    // Dishonest operator rewrites leaf 0 from FAILED -> PASS and appends 2 new leaves
    const rewrittenLeaves = await Promise.all([
      hashLeaf('probe-0-PASS-FORGED'),
      hashLeaf('probe-1-PASS'),
      hashLeaf('probe-2-PASS'),
      hashLeaf('probe-3-PASS'),
      hashLeaf('probe-4-PASS'),
    ]);
    const cpRewritten = await signCheckpoint(
      { origin, treeSize: 5, rootHash: await computeMerkleRoot(rewrittenLeaves) },
      keyPair.privateKey,
      kid,
    );

    let rewritten = false;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith('/v1/transparency/checkpoint')) {
        return new Response(rewritten ? cpRewritten.note : cpOriginal.note, { status: 200 });
      }
      const tilePath = tilePathFor(0, 0, rewrittenLeaves.length);
      if (url.endsWith(`/v1/transparency/${tilePath}`)) {
        return new Response(buildTileBytes(rewrittenLeaves), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    // Pin honest treeSize = 3
    const pin = captureCli();
    expect(
      await runCli(
        ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile],
        { ...pin.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      ),
    ).toBe(0);

    // Dishonest operator serves rewritten treeSize = 5
    rewritten = true;
    const check = captureCli();
    const code = await runCli(
      ['log-verify', '--api', 'https://api.wireseal.dev', '--state-file', stateFile, '--json'],
      { ...check.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(1);
    const parsed = JSON.parse(check.out.join('\n')) as {
      ok: boolean;
      consistencyVerified: boolean;
      stateUpdated: boolean;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.consistencyVerified).toBe(false);
    expect(parsed.stateUpdated).toBe(false);
  });
});
