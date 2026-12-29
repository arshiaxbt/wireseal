// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysConsole } from '@/components/keys-console';
import { EN_KEYS_UI as ui } from '@/components/keys-console-locales/en';
import { componentProbe } from './component-probe';
import { getServerMessages } from '@/lib/i18n/server';
import { SUPPORTED_LOCALES } from '@/lib/i18n';

const state = vi.hoisted(() => ({
  magic: vi.fn(),
  params: new URLSearchParams(),
  session: { user: { id: 'a' } } as { user: { id: string } } | null,
  context: {
    directory: { models: [], offlineProviders: [] },
    apiBaseUrl: 'https://api.wireseal.test',
    turnstileSiteKey: '',
    lastMintedKey: null as string | null,
    setLastMintedKey: vi.fn(),
    zdrOnly: false,
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/components/app-providers', () => ({ useWireseal: () => state.context }));
vi.mock('@/lib/auth-client', () => ({
  authClient: { signIn: { magicLink: state.magic } },
  useSession: () => ({ data: state.session, isPending: false }),
  signOut: async () => {},
}));
vi.mock('@/hooks/use-account-quotas', () => ({
  syncAccountQuotaSessionUser: vi.fn(), invalidateAccountQuotas: vi.fn(), resetAccountQuotas: vi.fn(),
}));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: vi.fn() }));

const requests: Record<string, unknown>[] = [];
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const keyRow = { id: 'first', name: 'Test', createdAt: new Date().toISOString(), requestCount: 0, start: 'first' };
let probe: ReturnType<typeof componentProbe>;

async function mount(query = '') {
  state.params = new URLSearchParams(query);
  await probe.render();
}
async function submitKey() {
  await act(async () => { probe.find('aria-label', ui.newApiKey)!.props.onClick!(); });
  await act(async () => {
    await probe.find('id', 'new-key-form')!.props.onSubmit!({ preventDefault() {} });
  });
}
async function respond(url: string, init?: RequestInit) {
  if (url === '/api/keys' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    requests.push(body);
    if (body.action === 'auto_mint_first') {
      return Response.json({
        keys: [{ ...keyRow, zdrOnly: body.zdrOnly }], autoMintedPlaintextKey: keyRow.start + crypto.randomUUID(),
      });
    }
    if (body.action === 'create') {
      return Response.json({
        ...keyRow, id: crypto.randomUUID(), plaintextKey: keyRow.start + crypto.randomUUID(),
        zdrOnly: body.zdrOnly, scopePreset: body.scopePreset,
      });
    }
    return Response.json({ connected: true, modelServed: 'test-model', receiptId: 'sample' });
  }
  if (url === '/api/keys') return Response.json({ mode: 'demo', keys: [keyRow] });
  if (url === '/api/keys/consume-reveal') return Response.json({ key: crypto.randomUUID() });
  if (url === '/api/credentials') return Response.json({ credentials: [] });
  if (url === '/api/account/pool-preferences') return Response.json({ disabledZeroSignupPools: [] });
  return new Response(null, { status: 503 });
}
beforeEach(() => {
  state.context.turnstileSiteKey = '';
  state.context.zdrOnly = false;
  state.context.lastMintedKey = null;
  state.session = { user: { id: 'a' } };
  requests.length = 0;
  vi.stubGlobal('fetch', fetcher.mockReset().mockImplementation(respond));
  probe = componentProbe(() => KeysConsole({
    isDatabaseConfigured: true, isGithubOAuthConfigured: true, isMagicLinkEmailConfigured: true,
  }));
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function fillQuick(provider = 'groq') {
  await mount('tab=sources');
  await act(async () => {
    probe.find('placeholder', ui.quickPasteHint)!.props.onChange!({ target: { value: crypto.randomUUID() } });
    probe.find('aria-label', getServerMessages('en').keys.quickAddSelectProvider)!.props.onChange!({
      target: { value: provider },
    });
  });
}

function submitQuick() {
  const form = probe.all().find((el) => el.type === 'form' && el.props.onSubmit?.name === 'handleQuickSaveKey');
  return form!.props.onSubmit!({ preventDefault() {} });
}

describe('vault actions', () => {
  it('only creates a new slot when using a suggested label', async () => {
    const attempts: unknown[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials' || init?.method !== 'POST') return respond(url, init);
      const { provider, keyLabel, createOnly } = JSON.parse(String(init.body));
      attempts.push([provider, keyLabel, createOnly]);
      return Response.json({ saved: true, credential: { provider, keyLabel } });
    });
    await fillQuick();
    await act(async () => { await submitQuick(); });
    expect(attempts).toEqual([['groq', 'primary', true]]);
  });
});

describe('First key and test request', () => {
  it('localizes the extra sign-in disclosure and challenge retry', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { keys } = getServerMessages(locale);
      expect(keys.moreSignIn?.trim()).toBeTruthy();
      expect(keys.challengeRetry?.trim()).toBeTruthy();
      if (locale !== 'en') {
        expect(keys.moreSignIn).not.toBe('More sign-in options');
        expect(keys.challengeRetry).not.toBe(getServerMessages('en').keys.challengeRetry);
      }
    }
  });

  it('does not request a magic link before completing the configured challenge', async () => {
    state.context.turnstileSiteKey = 'configured';
    state.session = null;
    state.magic.mockResolvedValue({ error: null });
    await mount('zdr=1');
    await act(async () => { probe.button('More sign-in options')!.props.onClick!(); });
    await act(async () => { probe.find('type', 'email')!.props.onChange!({ target: { value: 'sample@example.test' } }); });
    const form = () => probe.all().find(el => el.key === 'magic-link-form')!;
    const event = { preventDefault() {} };
    await act(async () => { await form().props.onSubmit!(event); });
    expect(state.magic.mock.calls.length).toBe(0);
    const callback = probe.all().find(el => typeof el.props.onToken === 'function')!.props.onToken;
    await act(async () => { (callback as (answer: string) => void)(crypto.randomUUID()); });
    const submit = form().props.onSubmit!;
    await act(async () => { await Promise.all([submit(event), submit(event)]); });
    expect(state.magic.mock.calls.length).toBe(1);
    expect(String(state.magic.mock.calls[0]?.[0].callbackURL)).toContain('zdr=1');
  });

  it.each(['missing', 'blank', 'wrong scope', 'wrong label'])('rejects invalid mint replies (%s)', async mode => {
    fetcher.mockImplementation((url, init) => {
      if (init?.body && JSON.parse(String(init.body)).action === 'create') {
        const created = {
          ...keyRow, scopePreset: 'zdr', zdrOnly: true, plaintextKey: keyRow.start + crypto.randomUUID(),
        };
        return Promise.resolve(Response.json(
          mode === 'missing' ? { ...created, plaintextKey: undefined }
            : mode === 'blank' ? { ...created, plaintextKey: ' ' }
              : mode === 'wrong label' ? { ...created, start: 'unrelated' }
                : { ...created, zdrOnly: false },
        ));
      }
      return respond(url, init);
    });
    await mount('zdr=1');
    await submitKey();
    expect(state.context.setLastMintedKey.mock.calls.length).toBe(0);
    expect(probe.find('children', ui.createdKeyHeadline)).toBeUndefined();
  });

  it.each(['blank', 'wrong scope', 'unrelated'])('requires the matching first-key row (%s)', async mode => {
    fetcher.mockImplementation((url, init) => {
      if (url === '/api/keys' && !init?.method) return Promise.resolve(Response.json({ mode: 'neon', keys: [] }));
      if (init?.body && JSON.parse(String(init.body)).action === 'auto_mint_first') {
        return Promise.resolve(Response.json({
          keys: [{ ...keyRow, zdrOnly: mode !== 'wrong scope' }],
          autoMintedPlaintextKey: mode === 'blank' ? ' '
            : (mode === 'unrelated' ? 'other' : keyRow.start) + crypto.randomUUID(),
        }));
      }
      return respond(url, init);
    });
    await mount('zdr=1');
    expect(state.context.setLastMintedKey.mock.calls.length).toBe(0);
    expect(probe.find('children', ui.autoMintedHeadline)).toBeUndefined();
  });

  it('does not send a manual mint until the configured challenge is ready', async () => {
    state.context.turnstileSiteKey = 'configured';
    await mount();
    await submitKey();
    expect(requests.length).toBe(0);
  });

  it('discards a failed manual request after the user has left the account', async () => {
    const late = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) =>
      init?.body && JSON.parse(String(init.body)).action === 'create' ? late.promise : respond(url, init));
    await mount();
    await act(async () => { probe.find('aria-label', ui.newApiKey)!.props.onClick!(); });
    await act(async () => { void probe.find('id', 'new-key-form')!.props.onSubmit!({ preventDefault() {} }); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => { late.resolve(Response.json({ error: 'prior account' }, { status: 403 })); });
    await act(async () => { probe.find('aria-label', ui.newApiKey)!.props.onClick!(); });
    expect(probe.find('children', 'prior account')).toBeUndefined();
  });

  it.each(['zdr=1', 'model=wireseal%2Fauto%3AZDR%3Afast', 'stored'])('preserves %s for provider signup', async (query) => {
    state.session = null;
    state.context.zdrOnly = query === 'stored';
    await mount(query);
    const links = probe.all().map((el) => String(el.props.href)).filter((href) => href.startsWith('/api/oauth/'));
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) expect(new URL(href, window.location.href).searchParams.get('zdr')).toBe('1');
  });

  it.each(['zdr=true', 'model=wireseal%2Fauto%3AZDR%3Afast', 'stored'])('defaults manual mints to %s on every creation', async (query) => {
    state.context.zdrOnly = query === 'stored';
    await mount(query);
    await submitKey();
    await submitKey();
    expect(requests.map(({ zdrOnly, scopePreset }) => [zdrOnly, scopePreset])).toEqual([[true, 'zdr'], [true, 'zdr']]);
    expect(probe.all().some(({ props }) => String(props.href).startsWith('/connect?') && String(props.href).includes('zdr=1'))).toBe(true);
  });

  it('reveals the first key on arrival from Usage before optional telemetry resolves', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation(async (url, init) => {
      if (url === '/api/keys' && !init?.method) return Response.json({ mode: 'neon', keys: [] });
      if (url.includes('telemetry')) return pending.promise;
      return respond(url, init);
    });
    await mount('tab=usage&zdr=1');
    try {
      expect(requests).toEqual([{ action: 'auto_mint_first', zdrOnly: true, scopePreset: 'zdr' }]);
      expect(probe.find('children', ui.autoMintedHeadline)).toBeDefined();
    } finally {
      await act(async () => pending.resolve(new Response(null, { status: 503 })));
    }
  });

  it('uses the revealed key without borrowing a row ID and clears the result on a fresh mint', async () => {
    await mount('auto_key=1&zdr=1');
    const test = probe.button(ui.testBtn);
    await act(async () => { test!.props.onClick!(); });
    expect(requests[0]?.keyId).toBeUndefined();
    expect(requests[0]?.zdrOnly).toBe(true);
    expect(Boolean(requests[0]?.apiKey)).toBe(true);
    expect(probe.find('children', ui.verifyReceipt)).toBeDefined();
    expect(probe.find('children', ui.verifiedBadge)).toBeUndefined();
    await submitKey();
    expect(probe.find('children', ui.verifyReceipt)).toBeUndefined();
  });

  it('discards a late result while minting and cancels the previous request', async () => {
    const pending = Promise.withResolvers<Response>();
    let ping: RequestInit | undefined;
    fetcher.mockImplementation((url, init) => {
      if (init?.body && JSON.parse(String(init.body)).action === 'ping') {
        ping = init;
        return pending.promise;
      }
      return respond(url, init);
    });
    await mount('auto_key=1');
    const test = probe.button(ui.testBtn)!;
    await act(async () => { test.props.onClick!(); test.props.onClick!(); });
    expect(fetcher.mock.calls.filter(([, init]) => init?.body && JSON.parse(String(init.body)).action === 'ping')).toHaveLength(1);
    await submitKey();
    expect(ping?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ connected: true, receiptId: 'stale' })));
    expect(probe.find('children', ui.verifyReceipt)).toBeUndefined();
  });

  it('retains a successful account test when a refresh fails and ignores paused keys', async () => {
    let fail = false;
    fetcher.mockImplementation(async (url, init) => {
      if (url === '/api/credentials' && fail) throw new Error('unavailable');
      if (url === '/api/keys' && !init?.method) {
        if (fail) return new Response('unavailable');
        return Response.json({ keys: [{ ...keyRow, id: 'paused', enabled: false }, { ...keyRow, zdrOnly: true }] });
      }
      return respond(url, init);
    });
    await mount();
    fail = true;
    await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
    expect(requests[0]).toEqual({ action: 'ping', keyId: keyRow.id, zdrOnly: true });
    expect(probe.find('children', ui.verifyReceipt)).toBeDefined();
    expect(probe.find('children', ui.errPingNetwork)).toBeUndefined();
  });

  it('never applies an earlier key list after a successful manual mint', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) =>
      url === '/api/keys' && !init?.method ? pending.promise : respond(url, init));
    await mount();
    await submitKey();
    await act(async () => pending.resolve(Response.json({ mode: 'neon', keys: [] })));
    expect(requests.map(({ action }) => action)).toEqual(['create']);
    expect(probe.find('children', ui.createdKeyHeadline)).toBeDefined();
  });

  it('only submits one creation if the form fires twice in the same frame', async () => {
    await mount();
    await act(async () => { probe.find('aria-label', ui.newApiKey)!.props.onClick!(); });
    const submit = probe.find('id', 'new-key-form')!.props.onSubmit!;
    const event = { preventDefault() {} };
    await act(async () => { await Promise.all([submit(event), submit(event)]); });
    expect(requests.map(({ action }) => action)).toEqual(['create']);
  });

  it('does not repopulate the in-memory key from a previous session after sign-out', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) => url.endsWith('consume-reveal') ? pending.promise : respond(url, init));
    await mount('auto_key=1');
    state.session = null;
    await probe.render();
    await act(async () => pending.resolve(Response.json({ key: crypto.randomUUID() })));
    expect(state.context.setLastMintedKey.mock.calls.some(([value]) => Boolean(value))).toBe(false);
  });

  it('labels the tab panel and gives only its selected tab a keyboard stop', async () => {
    await mount();
    const tabs = probe.all().filter((el) => el.props.role === 'tab');
    expect(tabs.map((tab) => tab.props.tabIndex)).toEqual([0, -1, -1, -1]);
    const panel = probe.find('role', 'tabpanel')!.props;
    expect(panel.id).toBeTruthy();
    expect(panel['aria-labelledby']).toBe(tabs[0]!.props.id);
    expect(tabs[0]!.props['aria-controls']).toBe(panel.id);
  });
});
