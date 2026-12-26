// SPDX-License-Identifier: Apache-2.0
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalReceiptPayload,
  decryptSecret,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  importAesGcmKeyFromBase64,
  isBlockedSsrfHostname,
  parseInlineModelChain,
  parseModelSlugModifiers,
} from '../index.js';

describe('Property-based fuzzing for crypto, SSRF, and routing parsers (fast-check)', () => {
  it('fuzzes parseModelSlugModifiers and parseInlineModelChain without throwing or crashing', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 256 }), (rawInput) => {
        const parsed = parseModelSlugModifiers(rawInput);
        expect(typeof parsed.baseModelId).toBe('string');
        expect(typeof parsed.modifiers.zdr).toBe('boolean');
        expect(typeof parsed.modifiers.redact).toBe('boolean');
        expect(typeof parsed.modifiers.neverStop).toBe('boolean');
        expect(typeof parsed.modifiers.cache).toBe('boolean');

        const chain = parseInlineModelChain(rawInput);
        if (chain !== null) {
          expect(Array.isArray(chain.modelIds)).toBe(true);
        }
      }),
      { seed: 0x5eed, numRuns: 250 },
    );
  });

  it('fuzzes SSRF hostname guard so every private IPv4 and loopback range is always blocked', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        (b, c, d) => {
          expect(isBlockedSsrfHostname(`127.${b}.${c}.${d}`)).toBe(true);
          expect(isBlockedSsrfHostname(`10.${b}.${c}.${d}`)).toBe(true);
          expect(isBlockedSsrfHostname(`169.254.${c}.${d}`)).toBe(true);
          expect(isBlockedSsrfHostname(`192.168.${c}.${d}`)).toBe(true);
        },
      ),
      { seed: 0x5eed, numRuns: 200 },
    );
  });

  it('fuzzes AES-256-GCM encryptSecret/decryptSecret round-trip and detects AAD mismatch', async () => {
    const keyB64 = await generateAesGcmMasterKeyBase64();
    const key = await importAesGcmKeyFromBase64(keyB64);

    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 512 }),
        fc.string({ minLength: 1, maxLength: 64 }),
        async (plaintext, aad) => {
          const envelope = await encryptSecret(plaintext, key, aad);
          const restored = await decryptSecret(envelope, key, aad);
          expect(restored).toBe(plaintext);

          await expect(decryptSecret(envelope, key, `${aad}:tampered`)).rejects.toThrow();
        },
      ),
      { seed: 0x5eed, numRuns: 40 },
    );
  });

  it('fuzzes canonicalReceiptPayload for deterministic JSON serialization regardless of input strings', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 64 }),
        fc.string({ minLength: 1, maxLength: 64 }),
        fc.integer({ min: 0, max: 100000 }),
        (modelRequested, modelServed, latencyMs) => {
          const payload = {
            version: '1' as const,
            receiptId: 'rcpt_fuzz_0123456789abcdef',
            issuedAt: '2026-12-25T00:00:00.000Z',
            keyId: 'ws-fuzz-kid',
            modelRequested,
            modelServed,
            upstreamProvider: 'groq',
            upstreamRequestId: 'req_fuzz',
            proofTier: 'T1-Audited' as const,
            quotaSource: 'byok' as const,
            stream: false,
            requestSha256: 'a'.repeat(64),
            responseSha256: 'b'.repeat(64),
            promptTokens: 10,
            completionTokens: 20,
            ttftMs: latencyMs,
            latencyMs,
          };
          const out1 = canonicalReceiptPayload(payload);
          const out2 = canonicalReceiptPayload({ ...payload });
          expect(out1).toBe(out2);
          expect(JSON.parse(out1)).toEqual(payload);
        },
      ),
      { seed: 0x5eed, numRuns: 100 },
    );
  });
});
