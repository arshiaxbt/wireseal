// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverCloudflareAccountId,
  refreshStoredOAuthEnvelope,
  type RefreshableOAuthProvider,
} from '@/lib/credentials-store';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const nowMs = 10_000;
function refresh(reply: Response, provider: RefreshableOAuthProvider = 'kilo-gateway') {
  return refreshStoredOAuthEnvelope({
    envelope: {
      __wiresealOAuth: 1, provider, accessToken: crypto.randomUUID(),
      refreshToken: crypto.randomUUID(), expiresAtMs: nowMs - 1,
    },
    fetchImpl: async () => reply,
    nowMs,
  });
}

describe('vault provider transport', () => {
  it('treats a null refresh payload as a failed refresh, without throwing', async () => {
    const result = await refresh(Response.json(null));
    expect(result === null).toBe(true);
  });

  it.each([0, -1, 1e99, false, 'not-a-duration'])(
    'does not silently replace an invalid upstream expiry with an hour (%#)', async (expires_in) => {
      const result = await refresh(Response.json({ access_token: crypto.randomUUID(), expires_in }), 'kado');
      expect(result === null).toBe(true);
    },
  );

  it('honors a numeric string lifetime on the selected Kilo grant', async () => {
    const result = await refresh(Response.json({
      expires_in: 600, issued_tokens: [{
        scope: 'kilo-gateway:inference', access_token: crypto.randomUUID(), expires_in: '90',
      }],
    }));
    expect(result?.expiresAtMs).toBe(nowMs + 90_000);
  });

  it('keeps the existing default only when lifetime is omitted', async () => {
    const result = await refresh(Response.json({ access_token: crypto.randomUUID() }), 'cloudflare-workers-ai');
    expect(result?.expiresAtMs).toBe(nowMs + 3_600_000);
  });

  it('rejects an oversized refresh body before publishing an envelope', async () => {
    const result = await refresh(Response.json({ access_token: crypto.randomUUID(), filler: 'x'.repeat(262144) }));
    expect(result === null).toBe(true);
  });

  it.each([302, 401, 503])('discards HTTP %i without waiting on a hanging cancel', async (status) => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const reply = new Response(new ReadableStream({ cancel }), { status });
    const result = await Promise.race([
      refresh(reply).then((value) => value === null),
      vi.advanceTimersByTimeAsync(50).then(() => false),
    ]);
    expect(result).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('bounds a stalled discovery response even with a non-cooperative transport', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel })));
    const result = discoverCloudflareAccountId(crypto.randomUUID(), 100);
    await vi.advanceTimersByTimeAsync(101);
    expect(cancel).toHaveBeenCalledOnce();
    expect((await result).ok).toBe(false);
  });

  it.each([401, 403, 429])('discards an unread HTTP %i discovery response', async (status) => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel }), { status }));
    const result = await discoverCloudflareAccountId(crypto.randomUUID());
    expect(!result.ok && result.status).toBe(status);
    expect(cancel).toHaveBeenCalledOnce();
  });
});
