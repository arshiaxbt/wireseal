// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach } from 'vitest';

// Keep unit tests deterministic. Explicit mocks take precedence and the standalone
// server tests can still open their loopback sockets. Do not record request data.
const nativeFetch = globalThis.fetch;
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
let externalAttempts = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (loopback.has(url.hostname)) return nativeFetch(input, { ...init, redirect: 'manual' });
  externalAttempts++;
  throw new Error('Unmocked external fetch');
};

function assertNoExternalRequests() {
  const count = externalAttempts;
  externalAttempts = 0;
  // A best-effort network call may catch the fetch error. Fail the test anyway.
  if (count) throw new Error(`Mock external fetch in this suite (${count} unmocked requests).`);
}
afterEach(assertNoExternalRequests);
afterAll(assertNoExternalRequests);
