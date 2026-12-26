// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTileBytes,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  hashLeaf,
  signCheckpoint,
  signReceipt,
  WIRESEAL_HEADERS,
  type WiresealJwks,
  type WiresealReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { serializeApiKeyMetadata } from '@wireseal/db';
import type { WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetCloudflareEnv,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockNextHeadersState: { current: new Headers() },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
  };
});

import { getAuth, resolveBaseUrl } from '../auth';
import { getDemoKeysStore, type MaskedApiKeyRecord } from '../credentials-store';
import {
  assertSafeHttpsWebhookUrl,
  isBlockedIpv4,
  isBlockedIpv6,
  parseIpv6Hextets,
} from '../ssrf-guard';
import {
  resetClientJwksCacheForTests,
  verifyReceiptInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
} from '../verify-client';
import {
  buildWiresealChatHeaders,
  createThinkTagParser,
  DEFAULT_CHAT_MODIFIERS,
  extractOcrTextFromPayload,
  HEADER_WIRESEAL_WEB_CITATIONS,
  parseChatSseLine,
  parseWebCitationsHeader,
  parseWiresealReceiptTrailer,
  sanitizeCitationUrl,
  sanitizeHttpsUrl,
  streamWiresealChat,
} from '../chat-stream';
import {
  clearAllChatData,
  createChatId,
  deleteThread,
  getAttachment,
  listMessages,
  listThreads,
  putAttachment,
  putMessage,
  putThread,
} from '../chat-db';
import { PATCH as patchKeys } from '@/app/api/keys/route';
import { GET as getAuthRoute } from '@/app/api/auth/[...all]/route';

function canonicalizeJsonForTest(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalizeJsonForTest);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (v !== undefined) out[k] = canonicalizeJsonForTest(v);
  }
  return out;
}

async function signRawReceiptForTest(
  payload: WiresealReceiptPayload,
  privateKey: CryptoKey,
): Promise<WiresealReceipt> {
  const canonical = JSON.stringify(canonicalizeJsonForTest(payload));
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    new TextEncoder().encode(canonical),
  );
  const sig = Buffer.from(sigBuf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return { ...payload, signature: sig };
}

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

describe('V7.6 Web Security Fixes (F-07, F-08, F-12, F-14, F-16), Perf & AI Chat', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.BETTER_AUTH_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.DATABASE_URL;
    mockCreateNeonHttpDb.mockReset();
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({ host: 'localhost:3000' });
    getDemoKeysStore().clear();
    resetClientJwksCacheForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetClientJwksCacheForTests();
  });

  describe('F-07: Canonical Auth Base URL, Trusted Origins & No X-Forwarded-Host Trust', () => {
    it('sets explicit BETTER_AUTH_URL in apps/web/wrangler.jsonc for default, staging, and production', () => {
      const wranglerRaw = readFileSync(
        resolve(import.meta.dirname, '../../../wrangler.jsonc'),
        'utf8',
      );
      const parsed = JSON.parse(wranglerRaw) as {
        vars: Record<string, string>;
        env: {
          staging: { vars: Record<string, string> };
          production: { vars: Record<string, string> };
        };
      };
      expect(parsed.vars.BETTER_AUTH_URL).toBe('https://wireseal.dev');
      expect(parsed.env.production.vars.BETTER_AUTH_URL).toBe('https://wireseal.dev');
      expect(parsed.env.staging.vars.BETTER_AUTH_URL).toBe(
        'https://wireseal-web-staging.example.workers.dev',
      );
    });

    it('prioritizes non-prod local loopback (wrangler dev / [::1]) -> BETTER_AUTH_URL -> NEXT_PUBLIC_APP_URL -> getPublicAppUrl()', async () => {
      // 1. Spoofed external origin is NEVER trusted even in non-production
      const spoofed = new URL('https://attacker.evil/api/auth/magic-link');
      expect(await resolveBaseUrl(spoofed)).toBe('https://wireseal.dev');

      // 2. Local loopback (IPv4 & IPv6) prioritized in non-production even when BETTER_AUTH_URL / NEXT_PUBLIC_APP_URL are set
      const localUrl = new URL('http://127.0.0.1:3196/api/auth/get-session');
      const ipv6Url = new URL('http://[::1]:3000/api/auth/get-session');
      process.env.NEXT_PUBLIC_APP_URL = 'https://staging.wireseal.dev/';
      process.env.BETTER_AUTH_URL = 'https://wireseal.dev/';
      expect(await resolveBaseUrl(localUrl)).toBe('http://127.0.0.1:3196');
      expect(await resolveBaseUrl(ipv6Url)).toBe('http://[::1]:3000');

      // 3. Non-loopback or omitted requestUrl still prioritizes BETTER_AUTH_URL -> NEXT_PUBLIC_APP_URL -> getPublicAppUrl()
      expect(await resolveBaseUrl(spoofed)).toBe('https://wireseal.dev');
      delete process.env.BETTER_AUTH_URL;
      expect(await resolveBaseUrl(spoofed)).toBe('https://staging.wireseal.dev');

      // 4. In production/staging, even loopback requestUrl is ignored in favor of configured/canonical URL
      process.env.ENVIRONMENT = 'production';
      expect(await resolveBaseUrl(localUrl)).toBe('https://staging.wireseal.dev');
      delete process.env.NEXT_PUBLIC_APP_URL;
      expect(await resolveBaseUrl(localUrl)).toBe('https://wireseal.dev');
      expect(await resolveBaseUrl(ipv6Url)).toBe('https://wireseal.dev');
    });

    it('never adds arbitrary requestUrl.origin to Better Auth trustedOrigins', async () => {
      const spoofed = new URL('https://evil-phish.example/api/auth/sign-in');
      const authInstance = await getAuth(spoofed);
      const ctx = await authInstance.$context;
      const trusted = Array.isArray(ctx.trustedOrigins) ? ctx.trustedOrigins : [];
      expect(trusted).toContain('https://wireseal.dev');
      expect(trusted).not.toContain('https://evil-phish.example');
    });

    it('removes x-forwarded-host trust from inferRequestUrlFromHeaders in credentials-store.ts', () => {
      const src = readFileSync(
        resolve(import.meta.dirname, '../credentials-store.ts'),
        'utf8',
      );
      const fnMatch = /function inferRequestUrlFromHeaders[\s\S]*?\n\}/.exec(src);
      expect(fnMatch).not.toBeNull();
      expect(fnMatch![0]).not.toContain('x-forwarded-host');
    });
  });

  describe('F-08: Full 8-Hextet IPv6 & Hostname SSRF Guard', () => {
    it('parses compressed, full, and IPv4-embedded IPv6 addresses into 8 hextets', () => {
      expect(parseIpv6Hextets('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
      expect(parseIpv6Hextets('::ffff:0:127.0.0.1')).toEqual([0, 0, 0, 0, 0xffff, 0, 0x7f00, 1]);
      expect(parseIpv6Hextets('64:ff9b::169.254.169.254')).toEqual([
        0x0064, 0xff9b, 0, 0, 0, 0, 0xa9fe, 0xa9fe,
      ]);
      expect(parseIpv6Hextets('2606:4700:4700::1111')).toEqual([
        0x2606, 0x4700, 0x4700, 0, 0, 0, 0, 0x1111,
      ]);
      expect(parseIpv6Hextets('fe80::1%eth0')).toBeNull();
      expect(parseIpv6Hextets('2001::1::2')).toBeNull();
    });

    it('blocks SIIT, NAT64, deprecated site-local fec0::/10, 192.0.0.0/24, single-label & rebinding hosts', () => {
      // IPv6 blocked ranges
      const blockedIpv6 = [
        '::',
        '::1',
        '::ffff:127.0.0.1',
        '0:0:0:0:0:ffff:7f00:1',
        '::ffff:0:127.0.0.1', // SIIT ::ffff:0:0:0/96
        '0:0:0:0:ffff:0:10.0.0.1', // SIIT explicit
        '64:ff9b::169.254.169.254', // NAT64 64:ff9b::/96
        '64:ff9b:1::127.0.0.1', // NAT64 local-use
        'fec0::1', // Deprecated site-local fec0::/10
        'feff::dead', // End of fec0::/10
        'fe80::1', // Link-local
        'fc00::1', // ULA
        'fd12:3456::1', // ULA
        'ff02::1', // Multicast
        '2002:7f00:1::1', // 6to4
        '2001::1', // Teredo
        '100::1', // Discard
      ];
      for (const ip of blockedIpv6) {
        expect(isBlockedIpv6(ip), `Expected IPv6 ${ip} to be blocked`).toBe(true);
      }

      // Public IPv6 allowed
      expect(isBlockedIpv6('2606:4700:4700::1111')).toBe(false);
      expect(isBlockedIpv6('2001:4860:4860::8888')).toBe(false);

      // IPv4 192.0.0.0/24 blocked
      expect(isBlockedIpv4('192.0.0.1')).toBe(true);
      expect(isBlockedIpv4('192.0.0.254')).toBe(true);
      expect(isBlockedIpv4('1.1.1.1')).toBe(false);

      // Full webhook URL validation
      const blockedUrls = [
        'https://[::ffff:0:127.0.0.1]/hook',
        'https://[64:ff9b::10.0.0.1]/hook',
        'https://[fec0::1]/hook',
        'https://192.0.0.1/hook',
        'https://intranet/hook',
        'https://redis/hook',
        'https://printer.local/hook',
        'https://service.internal/hook',
        'https://127.0.0.1.nip.io/hook',
        'https://169-254-169-254.sslip.io/hook',
      ];
      for (const url of blockedUrls) {
        expect(() => assertSafeHttpsWebhookUrl(url), `Expected ${url} to throw`).toThrow();
      }

      // Valid public HTTPS endpoints pass
      expect(assertSafeHttpsWebhookUrl('https://hooks.example.com/wireseal').hostname).toBe(
        'hooks.example.com',
      );
      expect(assertSafeHttpsWebhookUrl('https://[2606:4700:4700::1111]/hook').hostname).toBe(
        '[2606:4700:4700::1111]',
      );
    });
  });

  describe('F-12: PATCH /api/keys Resets Stale Custom allowedModels on Non-Custom scopePreset', () => {
    it('clears allowedModels to [] in Demo mode when switching from custom to all/zdr/fast/flagship', async () => {
      mockNextHeadersState.current = new Headers({
        host: 'localhost:3000',
        'x-wireseal-demo-session': '1',
      });
      const seeded: MaskedApiKeyRecord = {
        id: 'key_demo_f12',
        name: 'Scoped Key',
        start: 'wsl_live_abcdef',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: new Date().toISOString(),
        lastRequest: null,
        requestCount: 0,
        expiresAt: null,
        rateLimitMax: 120,
        zdrOnly: false,
        scopePreset: 'custom',
        allowedModels: ['openai/gpt-6.2-sol', 'google/gemini-helium'],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      };
      getDemoKeysStore().set('demo-user-local', [seeded]);

      // Renaming without changing scopePreset keeps custom allowedModels intact
      const renameRes = await patchKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'key_demo_f12', name: 'Renamed Scoped Key' }),
        }),
      );
      expect(renameRes.status).toBe(200);
      const renameJson = (await renameRes.json()) as { key: MaskedApiKeyRecord };
      expect(renameJson.key.allowedModels).toEqual(['openai/gpt-6.2-sol', 'google/gemini-helium']);

      // Switching scopePreset to 'all' with allowedModels undefined MUST clear allowedModels to []
      const resetRes = await patchKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'key_demo_f12', scopePreset: 'all' }),
        }),
      );
      expect(resetRes.status).toBe(200);
      const resetJson = (await resetRes.json()) as { key: MaskedApiKeyRecord };
      expect(resetJson.key.scopePreset).toBe('all');
      expect(resetJson.key.allowedModels).toEqual([]);
    });

    it('clears allowedModels to [] in Neon DB mode when switching from custom to fast', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const existingRow = {
        id: 'key_neon_f12',
        userId: 'usr_f12',
        key: 'sha256_hash_f12',
        name: 'Custom Neon Key',
        start: 'wsl_live_123456',
        prefix: 'wsl_live_',
        enabled: true,
        rateLimitMax: 120,
        requestCount: 5,
        lastRequest: null,
        expiresAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        revokedAt: null,
        metadata: serializeApiKeyMetadata({
          zdrOnly: false,
          scopePreset: 'custom',
          allowedModels: ['deepseek/deepseek-v4.1-flash-1214'],
        }),
      };

      const savedSets: Array<Record<string, unknown>> = [];
      mockCreateNeonHttpDb.mockReturnValue({
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [existingRow],
            }),
          }),
        }),
        update: () => ({
          set: (values: Record<string, unknown>) => {
            savedSets.push(values);
            return {
              where: () => ({
                returning: async () => [{ id: 'key_neon_f12' }],
              }),
            };
          },
        }),
      });

      // Mock resolveCredentialActor indirectly by spying on Better Auth getSession
      const authInstance = await getAuth(new URL('https://wireseal.dev/api/keys'));
      vi.spyOn(authInstance.api, 'getSession').mockResolvedValue({
        user: { id: 'usr_f12' },
        session: { id: 'sess_1' },
      } as never);

      const res = await patchKeys(
        new Request('https://wireseal.dev/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'key_neon_f12', scopePreset: 'fast' }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { key: MaskedApiKeyRecord };
      expect(body.key.scopePreset).toBe('fast');
      expect(body.key.allowedModels).toEqual([]);
      expect(savedSets).toHaveLength(1);
      expect(JSON.parse(String(savedSets[0]!.metadata)).allowedModels).toEqual([]);
    });
  });

  describe('F-14 & F-16: Receipt modelRequested <= 512 Cap & Checkpoint expectedOrigin Enforcement', () => {
    it('accepts signed receipt with modelRequested up to 512 chars and rejects > 512 chars', async () => {
      const kp = await generateEd25519KeyPair(true);
      const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-f14-v1');
      const jwks: WiresealJwks = { keys: [jwk] };
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify(jwks), { status: 200 })),
      );

      // 320-char modelRequested (exceeded legacy 200 cap, valid under new 512 cap)
      const longRequested = `wireseal/combo/${'a'.repeat(290)}:never-stop`;
      expect(longRequested.length).toBeGreaterThan(200);
      expect(longRequested.length).toBeLessThanOrEqual(512);

      const basePayload: WiresealReceiptPayload = {
        version: '1',
        receiptId: 'rcpt_F14LongModelReqTest1',
        issuedAt: '2026-12-25T00:00:00.000Z',
        keyId: jwk.kid,
        modelRequested: longRequested,
        modelServed: 'google/gemini-helium',
        upstreamProvider: 'google-ai-studio',
        upstreamRequestId: 'req_f14',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'a'.repeat(64),
        responseSha256: 'b'.repeat(64),
        promptTokens: 12,
        completionTokens: 24,
        ttftMs: 120,
        latencyMs: 320,
      };
      const validReceipt = await signRawReceiptForTest(basePayload, kp.privateKey);
      const okRes = await verifyReceiptInBrowser(validReceipt, jwks);
      expect(okRes.ok).toBe(true);

      // > 512 chars MUST still fail schema validation
      const tooLongReceipt: WiresealReceipt = {
        ...validReceipt,
        modelRequested: `wireseal/combo/${'b'.repeat(510)}`,
      };
      const failRes = await verifyReceiptInBrowser(tooLongReceipt, jwks);
      expect(failRes.ok).toBe(false);
      if (!failRes.ok) {
        expect(failRes.reason).toContain('schema validation');
      }
    });

    it('rejects a C2SP checkpoint signed for a foreign origin (F-16 expectedOrigin)', async () => {
      const kp = await generateEd25519KeyPair(true);
      const jwk = await exportPublicJwk(kp.publicKey, 'wireseal-f16-v1');
      const jwks: WiresealJwks = { keys: [jwk] };

      const corePayload: WiresealReceiptPayload = {
        version: '1',
        receiptId: 'rcpt_F16OriginCheckTest1',
        issuedAt: '2026-12-25T00:05:00.000Z',
        keyId: jwk.kid,
        modelRequested: 'google/gemini-helium',
        modelServed: 'google/gemini-helium',
        upstreamProvider: 'google-ai-studio',
        upstreamRequestId: 'req_f16',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'c'.repeat(64),
        responseSha256: 'd'.repeat(64),
        promptTokens: 10,
        completionTokens: 20,
        ttftMs: 110,
        latencyMs: 280,
      };
      const signedReceipt = await signReceipt(corePayload, kp.privateKey);
      const leafHash = await hashLeaf(canonicalReceiptPayload(corePayload));
      const rootHash = await computeMerkleRoot([leafHash]);
      const wrongOriginCp = await signCheckpoint(
        {
          origin: 'evil.attacker.example/transparency/v1',
          treeSize: 1,
          rootHash,
        },
        kp.privateKey,
        jwk.kid,
      );
      const tileBytes = buildTileBytes([leafHash]);

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL) => {
          const url = String(input);
          if (url === '/api/jwks') return new Response(JSON.stringify(jwks), { status: 200 });
          if (url.endsWith('/v1/transparency/checkpoint')) {
            return new Response(wrongOriginCp.note, { status: 200 });
          }
          if (url.endsWith('/v1/transparency/tile/0/000.p/1')) {
            return new Response(tileBytes, { status: 200 });
          }
          return new Response('Not found', { status: 404 });
        }),
      );

      const merkleRes = await verifyReceiptMerkleInclusionInBrowser(
        { ...signedReceipt, merkleIndex: 0, merkleRoot: wrongOriginCp.rootHashBase64 },
        jwks,
        jwk,
        'https://api.wireseal.dev',
      );
      expect(merkleRes.status).toBe('failed');
    });
  });

  describe('Scope 2: Fast Anonymous /api/auth/get-session & Persian Cursive CSS', () => {
    it('fast-paths unauthenticated GET /api/auth/get-session with zero cookies in <1ms without waking DB', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const res = await getAuthRoute(
        new Request('https://wireseal.dev/api/auth/get-session', {
          method: 'GET',
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store, no-cache, must-revalidate');
      expect(res.headers.get('vary')).toBe('Cookie, Authorization');
      expect(await res.json()).toBeNull();
      expect(mockCreateNeonHttpDb).not.toHaveBeenCalled();
    });

    it('preserves Persian cursive joining for .font-mono elements outside [dir="ltr"]', () => {
      const css = readFileSync(resolve(import.meta.dirname, '../../app/globals.css'), 'utf8');
      expect(css).toContain('html[lang="fa"] body .font-mono:not([dir="ltr"]):not(body [dir="ltr"] *)');
      expect(css).toContain('var(--font-vazirmatn), var(--font-sans)');
    });
  });

  describe('Scope 3: chat-stream.ts (SSE, ThinkTag, Web Citations, Receipt Trailer, OCR) & chat-db.ts', () => {
    it('parses X-Wireseal-Web-Citations base64url JSON allowing https:// and http:// while blocking unsafe schemes', () => {
      const rawPayload = JSON.stringify([
        { t: 'Wireseal Docs', u: 'https://wireseal.dev/developers', s: 'Gateway specs' },
        { t: 'مستندات فارسی', u: 'https://fa.wikipedia.org/wiki/AI', s: 'توضیح کوتاه' },
        { t: 'XSS Attempt', u: 'javascript:alert(1)', s: 'blocked' },
        { t: 'Plain HTTP Source', u: 'http://example.com/unencrypted', s: 'allowed citation' },
        { t: 'Data URI', u: 'data:text/html,<h1>x</h1>', s: 'blocked' },
        { t: 'VBScript URI', u: 'vbscript:msgbox(1)', s: 'blocked' },
        { t: 'Duplicate URL', u: 'https://wireseal.dev/developers', s: 'dup' },
      ]);

      const citations = parseWebCitationsHeader(toBase64Url(rawPayload));
      expect(citations).toHaveLength(3);
      expect(citations[0]).toEqual({
        title: 'Wireseal Docs',
        url: 'https://wireseal.dev/developers',
        snippet: 'Gateway specs',
      });
      expect(citations[1]).toEqual({
        title: 'مستندات فارسی',
        url: 'https://fa.wikipedia.org/wiki/AI',
        snippet: 'توضیح کوتاه',
      });
      expect(citations[2]).toEqual({
        title: 'Plain HTTP Source',
        url: 'http://example.com/unencrypted',
        snippet: 'allowed citation',
      });
      expect(sanitizeCitationUrl('http://example.com/doc')).toBe('http://example.com/doc');
      expect(sanitizeCitationUrl('javascript:alert(1)')).toBeNull();
      expect(sanitizeHttpsUrl('http://example.com/doc')).toBeNull();
      expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeNull();
      expect(sanitizeHttpsUrl('https://user:pass@example.com')).toBeNull();
    });

    it('splits inline <think>...</think> tags cleanly across arbitrary chunk boundaries', () => {
      const parser = createThinkTagParser();
      const chunks = [
        'Intro <th',
        'ink>Step 1: check ',
        'bounds</thi',
        'nk>Final answer <th',
      ];
      let content = '';
      let reasoning = '';
      for (const c of chunks) {
        const out = parser.push(c);
        content += out.content;
        reasoning += out.reasoning;
      }
      const tail = parser.flush();
      content += tail.content;
      reasoning += tail.reasoning;

      expect(reasoning).toBe('Step 1: check bounds');
      expect(content).toBe('Intro Final answer <th');
      expect(parser.isInsideThink()).toBe(false);
    });

    it('parses SSE deltas, reasoning_content, receipt trailers, and mid-stream errors', () => {
      const trailer = parseWiresealReceiptTrailer(
        ': wireseal-receipt {"id":"rcpt_ChatStream123456","kid":"wireseal-v1","sig":"abc","toolCallSafety":"no-tools","persisted":true}',
      );
      expect(trailer).toEqual({
        id: 'rcpt_ChatStream123456',
        kid: 'wireseal-v1',
        sig: 'abc',
        toolCallSafety: 'no-tools',
        persisted: true,
      });

      const reasoningEvt = parseChatSseLine(
        'data: {"choices":[{"delta":{"reasoning_content":"Let me think"}}]}',
      );
      expect(reasoningEvt).toEqual({ kind: 'delta', reasoningDelta: 'Let me think' });

      const altReasoningEvt = parseChatSseLine(
        'data: {"choices":[{"delta":{"reasoning":"Deep thought"}}]}',
      );
      expect(altReasoningEvt).toEqual({ kind: 'delta', reasoningDelta: 'Deep thought' });

      const errEvt = parseChatSseLine(
        'data: {"error":{"message":"Upstream rate limit exceeded"}}',
      );
      expect(errEvt).toEqual({ kind: 'error', errorMessage: 'Upstream rate limit exceeded' });

      expect(parseChatSseLine('data: [DONE]')).toEqual({ kind: 'done' });
    });

    it('streams end-to-end SSE with headers, citations, reasoning, <think> tags, and receipt trailer', async () => {
      const encodedCitations = toBase64Url(
        JSON.stringify([{ t: 'RFC 6962', u: 'https://datatracker.ietf.org/doc/html/rfc6962', s: 'CT' }]),
      );

      let capturedHeaders: Record<string, string> = {};
      const sseBody = [
        'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"nk>checking rfc</think>Here is "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"the summary."}}]}\n\n',
        ': wireseal-receipt {"id":"rcpt_StreamEndToEnd01","kid":"wireseal-prod-v1","sig":"sig_xyz","persisted":true}\n\n',
        'data: [DONE]\n\n',
      ];

      const encoder = new TextEncoder();
      const mockFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const part of sseBody) {
              controller.enqueue(encoder.encode(part));
            }
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            [WIRESEAL_HEADERS.RECEIPT_ID]: 'rcpt_StreamEndToEnd01',
            [WIRESEAL_HEADERS.MODEL_SERVED]: 'google/gemini-helium',
            [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: 'google-ai-studio',
            [WIRESEAL_HEADERS.WEB_SEARCH]: 'active',
            [WIRESEAL_HEADERS.WEB_SOURCES]: '1',
            [HEADER_WIRESEAL_WEB_CITATIONS]: encodedCitations,
          },
        });
      });

      const contentParts: string[] = [];
      const reasoningParts: string[] = [];
      const result = await streamWiresealChat({
        apiBaseUrl: 'https://api.wireseal.dev',
        apiKey: 'wsl_live_testkey123',
        threadId: 'thr_abc123',
        model: 'wireseal/never-stop',
        messages: [{ role: 'user', content: 'Explain RFC 6962' }],
        modifiers: { ...DEFAULT_CHAT_MODIFIERS, online: true, redact: true },
        fetchImpl: mockFetch as typeof globalThis.fetch,
        onContentDelta: (d) => contentParts.push(d),
        onReasoningDelta: (d) => reasoningParts.push(d),
      });

      expect(capturedHeaders.Authorization).toBe('Bearer wsl_live_testkey123');
      expect(capturedHeaders[WIRESEAL_HEADERS.PERSIST_RECEIPT]).toBe('true');
      expect(capturedHeaders[WIRESEAL_HEADERS.SESSION_ID]).toBe('webchat_thr_abc123');
      expect(capturedHeaders[WIRESEAL_HEADERS.ONLINE]).toBe('true');
      expect(capturedHeaders[WIRESEAL_HEADERS.REDACT]).toBe('true');
      expect(capturedHeaders[WIRESEAL_HEADERS.NEVER_STOP]).toBeUndefined();

      expect(result.reasoning).toBe('checking rfc');
      expect(result.content).toBe('Here is the summary.');
      expect(contentParts.join('')).toBe('Here is the summary.');
      expect(reasoningParts.join('')).toBe('checking rfc');
      expect(result.citations).toHaveLength(1);
      expect(result.citations[0]?.url).toBe('https://datatracker.ietf.org/doc/html/rfc6962');
      expect(result.meta.receiptId).toBe('rcpt_StreamEndToEnd01');
      expect(result.meta.signature).toBe('sig_xyz');
      expect(result.meta.keyId).toBe('wireseal-prod-v1');
      expect(result.meta.upstreamProvider).toBe('google-ai-studio');
      expect(result.meta.persisted).toBe(true);
    });

    it('never sends X-Wireseal-Online when :zdr is active', () => {
      const headers = buildWiresealChatHeaders({
        apiKey: 'wsl_live_abc',
        threadId: 'thr_zdr',
        modifiers: { neverStop: true, zdr: true, redact: false, online: true, cache: false },
      });
      expect(headers[WIRESEAL_HEADERS.ZDR_ONLY]).toBe('true');
      expect(headers[WIRESEAL_HEADERS.ONLINE]).toBeUndefined();
    });

    it('extracts OCR text from both standard { text } and NVIDIA NIM text_detections payloads', () => {
      expect(extractOcrTextFromPayload({ text: 'Invoice #1042\nTotal: $0.00' })).toBe(
        'Invoice #1042\nTotal: $0.00',
      );
      expect(
        extractOcrTextFromPayload({
          data: [
            {
              text_detections: [
                { text_prediction: { text: 'Header Line' } },
                { text_prediction: { text: 'Body Row 1' } },
              ],
            },
          ],
        }),
      ).toBe('Header Line\nBody Row 1');
    });

    it('persists threads, messages, and blob attachments cleanly in chat-db fallback store', async () => {
      await clearAllChatData();
      const threadId = createChatId('thr');
      await putThread({
        id: threadId,
        title: 'Test Thread',
        modelId: 'wireseal/never-stop',
        createdAt: 1000,
        updatedAt: 2000,
      });
      await putMessage({
        id: createChatId('msg'),
        threadId,
        role: 'user',
        content: 'Hello local DB',
        createdAt: 1001,
      });
      const attId = createChatId('att');
      await putAttachment({
        id: attId,
        threadId,
        mimeType: 'image/png',
        name: 'sample.png',
        blob: new Blob(['pngbytes'], { type: 'image/png' }),
        createdAt: 1002,
      });

      expect((await listThreads()).map((t) => t.id)).toEqual([threadId]);
      expect((await listMessages(threadId)).map((m) => m.content)).toEqual(['Hello local DB']);
      expect((await getAttachment(attId))?.name).toBe('sample.png');

      await deleteThread(threadId);
      expect(await listThreads()).toEqual([]);
      expect(await listMessages(threadId)).toEqual([]);
      expect(await getAttachment(attId)).toBeNull();
    });
  });
});
