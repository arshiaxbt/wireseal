// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportPrivatePkcs8Base64, exportPublicJwk, generateEd25519KeyPair } from '@wireseal/shared/crypto/receipt';
import { GET } from '@/app/.well-known/agent-card.json/route';
import { signAgentCardJws, verifyAgentCardJws, type AgentCardJwsSignature } from '../agent-card-jws';

const service = vi.hoisted(() => ({ fetch: vi.fn<(request: Request) => Promise<Response>>() }));
vi.mock('../runtime-env', async (original) => ({
  ...await original<typeof import('../runtime-env')>(),
  getCloudflareEnv: async () => ({ VERIFIER: service }),
  readRuntimeEnvVar: async (name: string) => name === 'INTERNAL_VERIFIER_SECRET' ? crypto.randomUUID() : undefined,
}));

describe('agent card signing via verifier binding', () => {
  let pair: CryptoKeyPair;
  let mode: 'signed' | 'stale' | 'wrong-id' | 'unavailable' | 'malformed' | 'pending';
  beforeEach(async () => {
    mode = 'signed';
    pair = await generateEd25519KeyPair(true);
    const jwk = await exportPublicJwk(pair.publicKey, 'active');
    service.fetch.mockImplementation(async (request) => {
      if (request.redirect !== 'manual') throw new Error('manual redirects required');
      const path = new URL(request.url).pathname;
      if (path === '/.well-known/wireseal-jwks.json') return Response.json({ keys: [jwk] });
      if (path !== '/internal/sign-agent-card') throw new Error('unknown path');
      if (mode === 'unavailable') return new Response(null, { status: 503 });
      if (mode === 'malformed') return Response.json({ protected: '', signature: '' });
      if (mode === 'pending') return new Promise(() => {});
      const { card } = await request.json() as { card: Record<string, unknown> };
      if (mode === 'stale') card.version = 'previous';
      const signed = await signAgentCardJws(card, await exportPrivatePkcs8Base64(pair.privateKey),
        mode === 'wrong-id' ? 'missing' : 'active');
      return Response.json(signed);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('caches the detached signature only for the card that the signer received', async () => {
    const response = await GET();
    const card = await response.json() as Record<string, unknown> & { signatures?: AgentCardJwsSignature[] };
    expect(response.headers.get('cache-control')).toContain('s-maxage=3600');
    expect(card.signatures?.length).toBe(1);
    expect(await verifyAgentCardJws(card, card.signatures![0]!, pair.publicKey)).toBe(true);
  });

  it.each(['stale', 'wrong-id', 'unavailable', 'malformed'] as const)(
    'keeps the unsigned card discoverable without caching a signer failure (%s)', async (kind) => {
      mode = kind;
      const response = await GET();
      const card = await response.json() as Record<string, unknown>;
      expect(response.status).toBe(200);
      expect(card.name).toBeTruthy();
      expect('signatures' in card).toBe(false);
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it('returns an uncached fallback if signing stalls', async () => {
    mode = 'pending';
    vi.useFakeTimers();
    const onResponse = vi.fn();
    void GET().then(response => onResponse(response.headers.get('cache-control')));
    await vi.advanceTimersByTimeAsync(5000);
    expect(onResponse).toHaveBeenCalledWith('no-store');
    const signing = service.fetch.mock.calls.find(([r]) => new URL(r.url).pathname === '/internal/sign-agent-card');
    expect(signing?.[0].signal.aborted).toBe(true);
  });
});
