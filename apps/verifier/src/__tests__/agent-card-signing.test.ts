// SPDX-License-Identifier: AGPL-3.0-only
import { createPublicKey, verify } from 'node:crypto';
import { base64UrlToBytes, bytesToBase64Url, importPublicKeyFromJwk, utf8ToBytes, type WiresealJwks } from '@wireseal/shared';
import { expect, it } from 'vitest';
import { createVerifierApp } from '../app.js';

it('signs the exact submitted agent card including string whitespace, excluding old signatures', async () => {
  const app = createVerifierApp();
  const env = { ENVIRONMENT: 'test' as const, INTERNAL_VERIFIER_SECRET: crypto.randomUUID() };
  const card = {
    version: 'v1',
    supportedInterfaces: [{ url: 'https://gateway.test/mcp', protocolVersion: '1.0' }],
    provider: { url: 'https://portal.test', organization: 'Wireseal' },
    name: ' Wireseal ',
    signatures: [],
  };
  const result = await app.request('/internal/sign-agent-card', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Wireseal-Internal-Secret': env.INTERNAL_VERIFIER_SECRET },
    body: JSON.stringify({ card }),
  }, env);
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  const signed = await result.json() as { protected: string; signature: string; kid: string };
  const { keys } = await (await app.request('/v1/jwks', {}, env)).json() as WiresealJwks;
  const key = await importPublicKeyFromJwk(keys.find(k => k.kid === signed.kid)!);
  const canonical = JSON.stringify({
    name: card.name, provider: { organization: 'Wireseal', url: card.provider.url },
    supportedInterfaces: [{ protocolVersion: '1.0', url: 'https://gateway.test/mcp' }], version: card.version,
  });
  const input = signed.protected + '.' + bytesToBase64Url(utf8ToBytes(canonical));
  const ok = await crypto.subtle.verify('Ed25519', key, base64UrlToBytes(signed.signature), utf8ToBytes(input));
  expect(ok).toBe(true);
});

const card = {
  name: '東京', version: 'v1',
  provider: { organization: 'Wireseal', url: 'https://portal.test' },
  supportedInterfaces: [{ url: 'https://gateway.test/mcp' }],
};

function sign(extension: unknown) {
  const env = { ENVIRONMENT: 'test' as const, INTERNAL_VERIFIER_SECRET: crypto.randomUUID() };
  return createVerifierApp().request('/internal/sign-agent-card', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Wireseal-Internal-Secret': env.INTERNAL_VERIFIER_SECRET },
    body: JSON.stringify({ card: { ...card, extension } }),
  }, env);
}

it('verifies a detached JWS over lexically sorted integer-like extension keys with Node crypto', async () => {
  const response = await sign([{ 2: 'two', 10: 'ten' }, false]);
  const signed = await response.json() as { protected: string; signature: string; kid: string };
  const responseKeys = await createVerifierApp().request('/v1/jwks', {}, { ENVIRONMENT: 'test' });
  const { keys } = await responseKeys.json() as WiresealJwks;
  const jwk = keys.find(k => k.kid === signed.kid)!;
  expect(JSON.parse(Buffer.from(signed.protected, 'base64url').toString())).toEqual({ alg: 'EdDSA', kid: jwk.kid });
  const payload = '{"extension":[{"10":"ten","2":"two"},false],"name":"東京","provider":{"organization":"Wireseal","url":"https://portal.test"},"supportedInterfaces":[{"url":"https://gateway.test/mcp"}],"version":"v1"}';
  const input = signed.protected + '.' + Buffer.from(payload).toString('base64url');
  expect(verify(null, Buffer.from(input), createPublicKey({ key: { ...jwk }, format: 'jwk' }),
    Buffer.from(signed.signature, 'base64url'))).toBe(true);
});

it('measures the unsigned payload limit in UTF-8 bytes', async () => {
  expect((await sign('界'.repeat(22_000))).status).toBe(413);
});

it('rejects unpaired surrogates in the signed data', async () => {
  expect((await sign('\ud800')).status).toBe(400);
});

it('retains the old verifier key when an exported JWKS is supplied on rotation', async () => {
  const app = createVerifierApp();
  const env = { ENVIRONMENT: 'test', WIRESEAL_ED25519_KEY_ID: 'previous' };
  const previous = await (await app.request('/v1/jwks', {}, env)).text();
  const current = await app.request('/.well-known/wireseal-jwks.json', {}, {
    ...env, WIRESEAL_ED25519_KEY_ID: 'current', WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS: previous,
  });
  const { keys } = await current.json() as WiresealJwks;
  expect(keys.map(key => key.kid)).toEqual(['current', 'previous']);
  expect(keys[1]).toEqual(JSON.parse(previous).keys[0]);
});
