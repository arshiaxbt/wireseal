// SPDX-License-Identifier: AGPL-3.0-only
import { createPrivateKey, sign } from 'node:crypto';
import { exportPrivatePkcs8Base64, generateEd25519KeyPair } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import {
  buildRfc9421SignatureBase,
  signRfc9421Request,
  verifyRfc9421RequestSignature,
  WIRESEAL_SIGNATURE_AGENT_URL,
} from '../lib/rfc9421.js';
import { createUpstreamInvoker } from '../lib/upstream-client.js';
import type { VerifierEnv } from '../types.js';

describe('RFC 9421 Ed25519 outbound HTTP Message Signatures', () => {
  it('verifies a Node signature after parsing and reserializing the structured inner list', async () => {
    const pair = await generateEd25519KeyPair(true);
    const key = createPrivateKey({
      key: Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)), type: 'pkcs8', format: 'der',
    });
    const params = '("@authority" "@method" "@path" "signature-agent");created=100;expires=400;keyid="abc;  def";alg="ed25519"';
    const base = [
      '"@authority": [::1]:8443',
      '"@method": SearchItems',
      '"@path": /items/a%2Fb',
      '"signature-agent": "https://agent.test/"',
      '"@signature-params": ' + params,
    ].join('\n');
    const signature = sign(null, Buffer.from(base), key).toString('base64');
    const input = params.replace('" "@method"', '"   "@method"').replace(';created=100', ';  created=0100');
    const result = await verifyRfc9421RequestSignature({
      url: 'https://[::1]:8443/items/a%2Fb?view=short', method: 'SearchItems',
      publicKey: pair.publicKey, nowSeconds: 150, expectedKeyId: 'abc;  def',
      headers: { 'Signature-Agent': '"https://agent.test/"', 'Signature-Input': 'sig=' + input,
        Signature: 'sig=:' + signature + ':' },
    });
    expect(result.valid).toBe(true);
  });

  it.each([[NaN, 400], [100, Infinity], [100, 1e15], [100, 100]])(
    'does not emit invalid structured times (%s through %s)', async (created, expires) => {
      const { privateKey } = await generateEd25519KeyPair(true);
      await expect(signRfc9421Request({
        url: 'https://agent.test/', keyId: 'fixture', privateKey, created, expires,
      }).then(() => true)).rejects.toThrow(/timestamp/i);
    },
  );

  it('generates and verifies RFC 9421 Signature-Agent, Signature-Input, and Signature headers with WebCrypto Ed25519', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const url = 'https://oai.aihorde.net/v1/chat/completions';
    const created = 1766700000;

    const headers = await signRfc9421Request({
      url,
      method: 'POST',
      privateKey: keyPair.privateKey,
      keyId: 'wireseal-ed25519-registry-v1',
      created,
      ttlSeconds: 300,
      nonce: 'fixed_nonce_abc123',
    });

    expect(headers['Signature-Agent']).toBe(`"${WIRESEAL_SIGNATURE_AGENT_URL}"`);
    expect(headers['Signature-Input']).toBe(
      `sig1=("@authority" "signature-agent");created=${created};expires=${created + 300};keyid="wireseal-ed25519-registry-v1";alg="ed25519";nonce="fixed_nonce_abc123";tag="web-bot-auth"`,
    );
    expect(headers.Signature).toMatch(/^sig1=:[A-Za-z0-9+/=]{86,90}:$/);

    const verified = await verifyRfc9421RequestSignature({
      url,
      method: 'POST',
      headers,
      publicKey: keyPair.publicKey,
      expectedKeyId: 'wireseal-ed25519-registry-v1',
      expectedSignatureAgent: WIRESEAL_SIGNATURE_AGENT_URL,
      nowSeconds: created + 10,
    });
    expect(verified).toMatchObject({
      valid: true,
      label: 'sig1',
      keyId: 'wireseal-ed25519-registry-v1',
      signatureAgent: WIRESEAL_SIGNATURE_AGENT_URL,
      created,
      expires: created + 300,
      coveredComponents: ['@authority', 'signature-agent'],
    });

    // Rejects tampered authority, expired window, tampered Signature-Agent, or wrong public key
    const wrongHost = await verifyRfc9421RequestSignature({
      url: 'https://evil.example.com/v1/chat/completions',
      method: 'POST',
      headers,
      publicKey: keyPair.publicKey,
      nowSeconds: created + 10,
    });
    expect(wrongHost.valid).toBe(false);

    const expired = await verifyRfc9421RequestSignature({
      url,
      method: 'POST',
      headers,
      publicKey: keyPair.publicKey,
      nowSeconds: created + 600,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe('signature_expired_or_not_yet_valid');

    const otherKeyPair = await generateEd25519KeyPair(true);
    const wrongKey = await verifyRfc9421RequestSignature({
      url,
      method: 'POST',
      headers,
      publicKey: otherKeyPair.publicKey,
      nowSeconds: created + 10,
    });
    expect(wrongKey.valid).toBe(false);
    expect(wrongKey.reason).toBe('ed25519_verification_failed');
  });

  it.each(['sig1', 'agent.v2', '*probe'])('round-trips structured fields with label %s', async label => {
    const pair = await generateEd25519KeyPair(true);
    const url = 'https://example.test:8443/chat';
    const keyId = 'outbound; region="east"; path=one\\two';
    const created = 1766700100;
    const signed = await signRfc9421Request({
      url, label, keyId, created, privateKey: pair.privateKey, tag: 'probe; round=1',
    });
    const headers = new Headers({
      'Signature-Agent': signed['Signature-Agent'],
      'Signature-Input': signed['Signature-Input'],
      Signature: signed.Signature,
    });
    const options = {
      url,
      headers,
      publicKey: pair.publicKey,
      expectedKeyId: keyId,
      nowSeconds: created + 5,
    };
    const verified = await verifyRfc9421RequestSignature(options);
    expect(verified).toMatchObject({ valid: true, keyId, label });
    headers.set('Signature', signed.Signature.replace(label, 'other'));
    expect(await verifyRfc9421RequestSignature(options)).toMatchObject({
      valid: false, reason: 'invalid_signature_header',
    });
    headers.set('Signature-Input', signed['Signature-Input'] + ';created=1');
    expect(await verifyRfc9421RequestSignature(options)).toMatchObject({
      valid: false, reason: 'invalid_signature_input',
    });
  });

  it('preserves the case of extension methods and whitespace within a field value', () => {
    const signatureParamsValue = '("@method" "example-field")';
    const base = buildRfc9421SignatureBase({
      coveredComponents: ['@method', 'example-field'],
      signatureParamsValue,
      url: new URL('https://example.test/'),
      method: 'SearchItems',
      headers: { 'Example-Field': '  a  b  ' },
    });
    expect(base).toBe([
      '"@method": SearchItems',
      '"example-field": a  b',
      `"@signature-params": ${signatureParamsValue}`,
    ].join('\n'));
  });

  it('rejects inputs that cannot be represented in the supported structured fields', async () => {
    const pair = await generateEd25519KeyPair(true);
    const options = { url: 'https://example.test/', keyId: 'fixture', privateKey: pair.privateKey };
    await expect(signRfc9421Request({ ...options, label: 'two words' })).rejects.toThrow(/label/i);
    await expect(signRfc9421Request({ ...options, keyId: '東京' })).rejects.toThrow(/ASCII/);
  });

  it('supports optional @method and @path coverage in addition to @authority and signature-agent', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const url = 'https://blockrun.ai/api/v1/chat/completions';
    const created = 1766700100;

    const headers = await signRfc9421Request({
      url,
      method: 'POST',
      privateKey: keyPair.privateKey,
      keyId: 'wireseal-v1',
      created,
      includeMethodAndPath: true,
    });

    const verified = await verifyRfc9421RequestSignature({
      url,
      method: 'POST',
      headers,
      publicKey: keyPair.publicKey,
      nowSeconds: created + 5,
    });
    expect(verified.valid).toBe(true);
    expect(verified.coveredComponents).toEqual(['@authority', '@method', '@path', 'signature-agent']);

    const wrongPath = await verifyRfc9421RequestSignature({
      url: 'https://blockrun.ai/api/v1/other',
      method: 'POST',
      headers,
      publicKey: keyPair.publicKey,
      nowSeconds: created + 5,
    });
    expect(wrongPath.valid).toBe(false);
  });

  it('optionally attaches verifiable RFC 9421 headers on outbound verifier probes only when signing key is configured', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const pkcs8Base64 = await exportPrivatePkcs8Base64(keyPair.privateKey);
    const capturedHeaders: Array<Record<string, string>> = [];

    const mockFetch = async (_input: string | URL, init?: RequestInit) => {
      capturedHeaders.push({ ...(init?.headers as Record<string, string>) });
      return Response.json({
        id: 'probe_1',
        model: 'openai/gpt-oss-120b',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
      });
    };

    // 1. Without WIRESEAL_ED25519_PRIVATE_KEY: probe runs cleanly without RFC 9421 headers
    const unsignedEnv = { ENVIRONMENT: 'test' } as unknown as VerifierEnv;
    const unsignedInvoker = createUpstreamInvoker(unsignedEnv, mockFetch, { blockrun: 'keyless' });
    await unsignedInvoker.invoke({
      provider: 'blockrun',
      upstreamModelId: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'ok' }],
      maxTokens: 16,
    });
    expect(capturedHeaders[0]!['Signature-Input']).toBeUndefined();
    expect(capturedHeaders[0]!.Signature).toBeUndefined();
    expect(capturedHeaders[0]!['Signature-Agent']).toBeUndefined();

    // 2. With WIRESEAL_ED25519_PRIVATE_KEY: outbound probe carries verifiable RFC 9421 headers
    const signedEnv = {
      ENVIRONMENT: 'test',
      WIRESEAL_ED25519_PRIVATE_KEY: pkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: 'wireseal-probe-v1',
    } as unknown as VerifierEnv;
    const signedInvoker = createUpstreamInvoker(signedEnv, mockFetch, { blockrun: 'keyless' });
    await signedInvoker.invoke({
      provider: 'blockrun',
      upstreamModelId: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'ok' }],
      maxTokens: 16,
    });

    const signedHeaders = capturedHeaders[1]!;
    expect(signedHeaders['Signature-Agent']).toBe(`"${WIRESEAL_SIGNATURE_AGENT_URL}"`);
    expect(signedHeaders['Signature-Input']).toContain('keyid="wireseal-probe-v1"');
    expect(signedHeaders['Signature-Input']).toContain('alg="ed25519"');

    const verified = await verifyRfc9421RequestSignature({
      url: 'https://blockrun.ai/api/v1/chat/completions',
      method: 'POST',
      headers: signedHeaders,
      publicKey: keyPair.publicKey,
      expectedKeyId: 'wireseal-probe-v1',
      expectedSignatureAgent: WIRESEAL_SIGNATURE_AGENT_URL,
    });
    expect(verified.valid).toBe(true);
  });
});
