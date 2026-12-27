// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  exportPrivatePkcs8Base64,
  generateEd25519KeyPair,
  utf8ToBytes,
} from '@wireseal/shared';
import { GET as getAgentCard } from '@/app/.well-known/agent-card.json/route';
import { GET as getApiMarkdown } from '@/app/api/markdown/[[...slug]]/route';
import { GET as getAuthMd, HEAD as headAuthMd } from '@/app/auth.md/route';
import { GET as getIndexMd, HEAD as headIndexMd } from '@/app/index.md/route';
import { GET as getPricingMd, HEAD as headPricingMd } from '@/app/pricing.md/route';
import { GET as getSkillMd } from '@/app/SKILL.md/route';
import {
  canonicalizeAgentCardPayload,
  verifyAgentCardJws,
  type AgentCardJwsSignature,
} from '@/lib/agent-card-jws';

describe('A2A v1.0 Agent Card Ed25519 JWS signatures', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('omits signatures cleanly when WIRESEAL_ED25519_PRIVATE_KEY is unset', async () => {
    vi.stubEnv('WIRESEAL_ED25519_PRIVATE_KEY', '');
    vi.stubEnv('WIRESEAL_ED25519_KEY_ID', '');

    const res = await getAgentCard();
    expect(res.status).toBe(200);
    const card = (await res.json()) as Record<string, unknown>;
    expect(card.name).toBe('Wireseal Verified Free AI Gateway');
    expect(card.signatures).toBeUndefined();
  });

  it('attaches a valid RFC 7515 Ed25519 JWS signature verifiable via WebCrypto when signing key is configured', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const pkcs8Base64 = await exportPrivatePkcs8Base64(keyPair.privateKey);
    vi.stubEnv('WIRESEAL_ED25519_PRIVATE_KEY', pkcs8Base64);
    vi.stubEnv('WIRESEAL_ED25519_KEY_ID', 'wireseal-prod-jws-v1');

    const res = await getAgentCard();
    expect(res.status).toBe(200);
    const card = (await res.json()) as Record<string, unknown> & {
      signatures?: AgentCardJwsSignature[];
    };

    expect(Array.isArray(card.signatures)).toBe(true);
    expect(card.signatures).toHaveLength(1);
    const sig = card.signatures![0]!;

    // Verify protected header directly
    const protectedObj = JSON.parse(bytesToUtf8(base64UrlToBytes(sig.protected))) as Record<
      string,
      unknown
    >;
    expect(protectedObj).toEqual({
      alg: 'EdDSA',
      kid: 'wireseal-prod-jws-v1',
    });

    // Verify directly using WebCrypto Ed25519 over RFC 7515 detached signing input
    const canonicalPayload = canonicalizeAgentCardPayload(card);
    expect(canonicalPayload).not.toContain('"signatures"');
    const payloadB64u = bytesToBase64Url(utf8ToBytes(canonicalPayload));
    const signingInput = utf8ToBytes(`${sig.protected}.${payloadB64u}`);
    const signatureBytes = base64UrlToBytes(sig.signature);
    expect(signatureBytes.byteLength).toBe(64);

    const directValid = await crypto.subtle.verify(
      { name: 'Ed25519' },
      keyPair.publicKey,
      signatureBytes,
      signingInput,
    );
    expect(directValid).toBe(true);

    // Helper verification passes on untouched card and fails on tampered card
    expect(await verifyAgentCardJws(card, sig, keyPair.publicKey)).toBe(true);
    expect(
      await verifyAgentCardJws({ ...card, version: '0.0.0-tampered' }, sig, keyPair.publicKey),
    ).toBe(false);
  });

  it('supports PEM-wrapped PKCS#8 keys and degrades cleanly on malformed private keys', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const pkcs8Base64 = await exportPrivatePkcs8Base64(keyPair.privateKey);
    const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8Base64}\n-----END PRIVATE KEY-----`;
    vi.stubEnv('WIRESEAL_ED25519_PRIVATE_KEY', pem);
    vi.stubEnv('WIRESEAL_ED25519_KEY_ID', '');

    const res = await getAgentCard();
    const card = (await res.json()) as Record<string, unknown> & {
      signatures?: AgentCardJwsSignature[];
    };
    expect(card.signatures).toHaveLength(1);
    const header = JSON.parse(bytesToUtf8(base64UrlToBytes(card.signatures![0]!.protected))) as {
      alg: string;
      kid: string;
    };
    expect(header).toEqual({ alg: 'EdDSA', kid: 'wireseal-v1' });
    expect(await verifyAgentCardJws(card, card.signatures![0]!, keyPair.publicKey)).toBe(true);

    // Malformed key must not 500 — falls back cleanly to unsigned card
    vi.stubEnv('WIRESEAL_ED25519_PRIVATE_KEY', 'not-valid-base64!!!');
    const fallbackRes = await getAgentCard();
    expect(fallbackRes.status).toBe(200);
    const fallbackCard = (await fallbackRes.json()) as Record<string, unknown>;
    expect(fallbackCard.signatures).toBeUndefined();
  });
});

describe('Markdown twin x-markdown-tokens & Content-Signal headers', () => {
  const EXPECTED_SIGNAL = 'ai-train=yes, search=yes, ai-input=yes';

  it('emits x-markdown-tokens and Content-Signal on /api/markdown/[[...slug]] routes', async () => {
    for (const slug of [[], ['developers'], ['pricing'], ['does-not-exist']]) {
      const url = `https://wireseal.dev/api/markdown/${slug.join('/')}`;
      const req = new NextRequest(url);
      const res = await getApiMarkdown(req, {
        params: Promise.resolve({ slug: slug.length > 0 ? slug : undefined }),
      });
      const text = await res.text();
      expect(res.headers.get('content-type')).toContain('text/markdown');
      expect(res.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);
      expect(res.headers.get('x-markdown-tokens')).toBe(String(Math.ceil(text.length / 4)));
      expect(Number(res.headers.get('x-markdown-tokens'))).toBeGreaterThan(0);
    }
  });

  it('emits matching x-markdown-tokens and Content-Signal on /pricing.md, /index.md, /auth.md, and /SKILL.md', async () => {
    const pricingGet = await getPricingMd();
    const pricingText = await pricingGet.text();
    const pricingTokens = String(Math.ceil(pricingText.length / 4));
    expect(pricingGet.headers.get('x-markdown-tokens')).toBe(pricingTokens);
    expect(pricingGet.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const pricingHead = await headPricingMd();
    expect(pricingHead.headers.get('x-markdown-tokens')).toBe(pricingTokens);
    expect(pricingHead.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const indexGet = getIndexMd();
    const indexText = await indexGet.text();
    const indexTokens = String(Math.ceil(indexText.length / 4));
    expect(indexGet.headers.get('x-markdown-tokens')).toBe(indexTokens);
    expect(indexGet.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const indexHead = headIndexMd();
    expect(indexHead.headers.get('x-markdown-tokens')).toBe(indexTokens);
    expect(indexHead.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const authGet = await getAuthMd();
    const authText = await authGet.text();
    const authTokens = String(Math.ceil(authText.length / 4));
    expect(authGet.headers.get('x-markdown-tokens')).toBe(authTokens);
    expect(authGet.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const authHead = await headAuthMd();
    expect(authHead.headers.get('x-markdown-tokens')).toBe(authTokens);
    expect(authHead.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);

    const skillGet = await getSkillMd();
    const skillText = await skillGet.text();
    expect(skillGet.headers.get('x-markdown-tokens')).toBe(String(Math.ceil(skillText.length / 4)));
    expect(skillGet.headers.get('content-signal')).toBe(EXPECTED_SIGNAL);
  });
});
