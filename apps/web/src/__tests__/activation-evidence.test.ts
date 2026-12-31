// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { canonicalReceiptPayload, exportPublicJwk, generateEd25519KeyPair, generateReceiptId, signReceipt } from '@wireseal/shared/crypto/receipt';
import { hashLeaf, signCheckpoint } from '@wireseal/shared/crypto/merkle';
import { ActivationEvidence, ActivationWait } from '@/components/activation-evidence';
import { getDefaultMessages, loadLocaleMessages, SUPPORTED_LOCALES } from '@/lib/i18n';
import { componentProbe } from './component-probe';

afterEach(() => vi.unstubAllGlobals());

it.each(['included', 'unavailable'])('keeps signature evidence visible as the log becomes %s', async mode => {
  const key = await generateEd25519KeyPair();
  const jwk = await exportPublicJwk(key.publicKey, 'local');
  const jwks = { keys: [jwk] };
  const core = {
    version: '1', receiptId: generateReceiptId(), issuedAt: new Date().toISOString(), keyId: jwk.kid,
    modelRequested: 'wireseal/auto', modelServed: 'qwen/qwen3.8-27b', upstreamProvider: 'groq',
    upstreamRequestId: null, proofTier: 'T3-Attested', quotaSource: 'byok', stream: false,
    requestSha256: 'a'.repeat(64), responseSha256: 'b'.repeat(64), promptTokens: 7, completionTokens: 2,
    latencyMs: 1200, ttftMs: 10,
  } as const;
  const receipt = { ...await signReceipt(core, key.privateKey), merkleIndex: 0 };
  const leaf = await hashLeaf(canonicalReceiptPayload(core));
  const cp = await signCheckpoint({ origin: 'wireseal.dev/transparency/v1', treeSize: 1, rootHash: leaf },
    key.privateKey, jwk.kid);
  let apiBaseUrl = 'https://gateway.test';
  const next = Promise.withResolvers<Response>();
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', async (url: string) => {
    const parsed = new URL(url, 'https://gateway.test');
    if (parsed.pathname.endsWith('/checkpoint')) {
      return parsed.origin === 'https://other.test' ? next.promise : pending.promise;
    }
    if (url === '/api/jwks') return Response.json(jwks);
    return new Response(leaf);
  });
  const probe = componentProbe(() => ActivationEvidence({
    latencyMs: 1200, receiptId: receipt.receiptId, apiBaseUrl, jwks,
    proof: { state: 'verified', receipt, webCryptoMs: 1 },
  }));
  const shown = (text: string) => Boolean(probe.find('children', text));
  try {
    await probe.render();
    expect(shown('First response received')).toBe(true);
    expect(shown('1.2s')).toBe(true);
    expect(shown('Requested route confirmed')).toBe(true);
    expect(shown('Receipt signature verified')).toBe(true);
    expect(shown('Transparency pending')).toBe(true);
    await act(async () => {
      pending.resolve(new Response(mode === 'included' ? cp.note : 'invalid'));
    });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
      expect(shown(mode === 'included' ? 'Transparency included' : 'Inclusion unverified')).toBe(true);
    });
    expect(shown('Receipt signature verified')).toBe(true);
    expect(shown('Transparency included')).toBe(mode === 'included');
    apiBaseUrl = 'https://other.test';
    await probe.render();
    expect(shown('Transparency pending')).toBe(true);
    expect(shown('Transparency included')).toBe(false);
    expect(shown('Inclusion unverified')).toBe(false);
    next.resolve(new Response('invalid'));
  } finally { await probe.unmount(); }
});

it('shows elapsed time locally and stops the timer on unmount', async () => {
  vi.useFakeTimers();
  const onCancel = vi.fn();
  const pending = componentProbe(() => ActivationWait({ onCancel }));
  try {
    await pending.render();
    expect(pending.find('role', 'timer')?.props.children).toBe('0s');
    expect(pending.find('children', 'Waiting for a response')?.props.className).toBe('invisible');
    await act(async () => { await vi.advanceTimersByTimeAsync(6300); });
    expect(pending.find('role', 'timer')?.props.children).toBe('6s');
    expect(pending.find('children', 'Waiting for a response')?.props.className).toBeUndefined();
    pending.button('Cancel')!.props.onClick!();
    expect(onCancel).toHaveBeenCalledOnce();
  } finally {
    await pending.unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  }
});

it('provides local completion copy and editor-neutral actions in every locale', async () => {
  const english = getDefaultMessages().extras.activation;
  for (const locale of SUPPORTED_LOCALES) {
    const copy = (await loadLocaleMessages(locale)).extras.activation;
    for (const key of Object.keys(english) as Array<keyof typeof english>) {
      expect(copy[key].trim().length, locale + '/' + key).toBeGreaterThan(0);
      if (locale !== 'en') expect(copy[key], locale + '/' + key).not.toBe(english[key]);
    }
    expect(Object.values(copy).join(' ')).not.toMatch(/Claude Code/i);
  }
});
