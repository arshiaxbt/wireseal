// SPDX-License-Identifier: AGPL-3.0-only
import { InMemoryReceiptStore } from '@wireseal/shared';
import { expect, it, vi } from 'vitest';
import { createVerifierApp } from '../app.js';
import { DEFAULT_TLOG_ORIGIN } from '../merkle-publisher.js';

it.each([undefined, '   ', ' portal.test/log '])('scopes internal status to the configured transparency origin %s', async value => {
  const env = {
    ENVIRONMENT: 'test' as const,
    INTERNAL_VERIFIER_SECRET: crypto.randomUUID(),
    ...(value ? { TLOG_ORIGIN: value } : {}),
  };
  const store = new InMemoryReceiptStore();
  const read = vi.spyOn(store, 'getCheckpoint');
  const app = createVerifierApp({ store });
  const result = await app.request('/internal/status', {
    headers: { 'X-Wireseal-Internal-Secret': env.INTERNAL_VERIFIER_SECRET },
  }, env);
  expect(result.status).toBe(200);
  const origin = value?.trim() || DEFAULT_TLOG_ORIGIN;
  expect(read).toHaveBeenCalledWith(origin);
  const health = await app.request('/health', {}, env);
  expect(await health.json()).toMatchObject({ tlogOrigin: origin });
});
