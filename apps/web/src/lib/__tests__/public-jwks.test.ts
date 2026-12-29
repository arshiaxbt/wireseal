// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportPublicJwk, generateEd25519KeyPair, type Ed25519PublicJwk } from '@wireseal/shared/crypto/receipt';
import { GET as getJwks } from '@/app/api/jwks/route';
import { fetchPublicJwks, resetWiresealDirectoryCacheForTests } from '../wireseal-data';

const binding = vi.hoisted(() => vi.fn<(input: Request | string) => Promise<Response>>());
vi.mock('../runtime-env', async (original) => ({
  ...await original<typeof import('../runtime-env')>(),
  getCloudflareEnv: async () => ({ VERIFIER: { fetch: binding } }),
  getCloudflareExecutionContext: async () => null,
  readRuntimeEnvVar: async (name: string) => name === 'NEXT_PUBLIC_API_BASE_URL' ? 'https://gateway.test' : undefined,
}));

describe('public signing key discovery', () => {
  let current: Ed25519PublicJwk;
  const fallback = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  beforeEach(async () => {
    current = await exportPublicJwk((await generateEd25519KeyPair()).publicKey, 'current');
    vi.stubGlobal('fetch', fallback);
    fallback.mockImplementation(async () => Response.json({ keys: [current] }));
  });
  afterEach(() => {
    resetWiresealDirectoryCacheForTests();
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['empty', 'short', 'kid', 'wrong-use'])('tries the gateway after an unusable primary response (%s)', async (mode) => {
    const changes = mode === 'short' ? { x: 'short' } : mode === 'kid' ? { kid: '  ' } : { use: 'enc' };
    binding.mockResolvedValue(Response.json({ keys: mode === 'empty' ? [] : [{ ...current, ...changes }] }));
    expect((await fetchPublicJwks()).keys.map(k => k.kid)).toEqual(['current']);
    expect(fallback).toHaveBeenCalledOnce();
    expect(fallback.mock.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('does not let empty discovery suppress the alternate gateway endpoint', async () => {
    binding.mockRejectedValue(new Error('binding down'));
    fallback.mockResolvedValueOnce(Response.json({ keys: [] }));
    expect((await fetchPublicJwks()).keys.map(k => k.kid)).toEqual(['current']);
    expect(fallback.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/.well-known/wireseal-jwks.json', '/v1/jwks',
    ]);
  });

  it('projects only public signing fields, retaining usable entries from a mixed rotation', async () => {
    binding.mockResolvedValue(Response.json({
      keys: [null, { kty: 'EC' }, { ...current, extra: true }, { ...current, kid: 'other', use: 'enc' }],
      metadata: true,
    }));
    const response = await fetchPublicJwks();
    expect(Object.keys(response)).toEqual(['keys']);
    expect(response.keys.map(k => k.kid)).toEqual(['current']);
    expect(Object.keys(response.keys[0]!).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x']);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('bounds a stalled service binding before falling back', async () => {
    vi.useFakeTimers();
    binding.mockImplementation(async () => new Promise(() => {}));
    const done = vi.fn();
    void fetchPublicJwks().then(done);
    await vi.advanceTimersByTimeAsync(5000);
    expect(done).toHaveBeenCalledOnce();
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('allows a bounded browser refresh through both edge and isolate caches on rotation', async () => {
    vi.useFakeTimers();
    const cache = { match: vi.fn<() => Promise<Response | undefined>>(async () => undefined), put: vi.fn(async () => {}) };
    vi.stubGlobal('caches', { default: cache });
    const old = { ...current, kid: 'old' };
    binding.mockResolvedValueOnce(Response.json({ keys: [old] }))
      .mockImplementation(async () => Response.json({ keys: [current, old] }));
    const url = 'https://portal.test/api/jwks';
    await getJwks(new Request(url));
    cache.match.mockImplementation(async () => Response.json({ keys: [old] }));
    await vi.advanceTimersByTimeAsync(20_000);
    const refresh = () => getJwks(new Request(url, { headers: { 'cache-control': 'no-cache' } }));
    const result = await (await refresh()).json() as { keys: Ed25519PublicJwk[] };
    expect(result.keys.map(k => k.kid)).toEqual(['current', 'old']);
    await refresh();
    expect(binding).toHaveBeenCalledTimes(2);
  });
});
