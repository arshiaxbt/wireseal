// SPDX-License-Identifier: AGPL-3.0-only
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
