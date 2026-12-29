// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuth } from '@/lib/auth';

const { waitUntil } = vi.hoisted(() => ({ waitUntil: vi.fn() }));
vi.mock('@/lib/runtime-env', () => ({
  readRuntimeEnvVar: async (name: string) => process.env[name],
  getCloudflareExecutionContext: async () => ({ waitUntil }),
}));

const account = {
  id: 'fixture', email: 'member@example.test', emailVerified: true, name: 'Local Example',
  createdAt: new Date(), updatedAt: new Date(),
};
const sync = async (action: 'create' | 'update', user = account) => {
  const auth = await getAuth(new URL('http://localhost:3000'));
  const hook = auth.options.databaseHooks!.user![action]!.after!;
  await hook(user);
};

describe('verified contact sync', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('LOOPS_API_KEY', crypto.randomUUID());
    waitUntil.mockReset();
  });
  afterEach(() => {
    globalThis.__wiresealAuthInstanceCache?.clear();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(['create', 'update'] as const)('leaves subscription preferences unchanged on %s', async action => {
    let payload: Record<string, unknown> | undefined;
    let method: string | undefined;
    let redirect: string | undefined;
    let target: string | undefined;
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      target = url;
      method = init?.method;
      redirect = init?.redirect;
      payload = JSON.parse(String(init?.body));
      return new Response(new ReadableStream({ cancel }), { status: 307 });
    });
    await sync(action);
    expect(waitUntil.mock.calls.length).toBe(1);
    await waitUntil.mock.calls[0]![0];
    expect(target).toBe('https://app.loops.so/api/v1/contacts/update');
    expect(method).toBe('PUT');
    expect(redirect).toBe('manual');
    expect(payload).toEqual({ email: account.email, firstName: 'Local', userGroup: 'developers', source: 'wireseal_signup' });
    expect(cancel.mock.calls.length).toBe(1);
  });

  it('skips synthetic, unverified and disposable contacts', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await sync('update', { ...account, emailVerified: false });
    await sync('create', { ...account, email: 'profile@oauth.wireseal.invalid' });
    await sync('create', { ...account, email: 'profile@mailinator.com' });
    expect(fetcher.mock.calls.length).toBe(0);
    expect(waitUntil.mock.calls.length).toBe(0);
  });

  it('settles a non-cooperative background sync without blocking login', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
    await sync('update');
    let completed = false;
    void waitUntil.mock.calls[0]![0].then(() => { completed = true; });
    await vi.advanceTimersByTimeAsync(4_001);
    expect(completed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not throw when the worker cannot retain the background task', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ success: true }));
    waitUntil.mockImplementationOnce(() => { throw new Error('test context ended'); });
    await expect(sync('create')).resolves.toBeUndefined();
  });
});
