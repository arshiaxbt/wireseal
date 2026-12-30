// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivationEvidence, ActivationWait } from '@/components/activation-evidence';
import { exportPublicJwk, generateEd25519KeyPair, generateReceiptId, sha256Hex, signReceipt } from '@wireseal/shared/crypto/receipt';
import { trackFunnelEvent } from '@/lib/analytics';
import { resetClientJwksCacheForTests } from '@/lib/verify-client';
import { createEmptyAccountQuotaSnapshot } from '@/lib/model-quota';
import { invalidateAccountQuotas, resetAccountQuotasStoreForTests } from '@/hooks/use-account-quotas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysConsole } from '@/components/keys-console';
import { loadKeysUiStrings } from '@/components/keys-console-locales/server';
import { EN_KEYS_UI as ui } from '@/components/keys-console-locales/en';
import { componentProbe } from './component-probe';
import * as i18n from '@/lib/i18n/context';
import { getServerMessages } from '@/lib/i18n/server';
import { SUPPORTED_LOCALES } from '@/lib/i18n';

const state = vi.hoisted(() => ({
  signOut: vi.fn(),
  magic: vi.fn(),
  link: vi.fn(),
  params: new URLSearchParams(),
  session: { user: { id: 'a' } } as { user: { id: string } } | null,
  context: {
    directory: { models: [], offlineProviders: [], jwks: { keys: [] } },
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
  authClient: { signIn: { magicLink: state.magic }, linkSocial: state.link },
  useSession: () => ({ data: state.session, isPending: false }),
  signOut: state.signOut,
}));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: vi.fn() }));

const requests: Record<string, unknown>[] = [];
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const keyRow = { id: 'first', name: 'Test', createdAt: new Date().toISOString(), requestCount: 0, start: 'first' };
let probe: ReturnType<typeof componentProbe>;
let inspectCommit: (() => void) | undefined;

async function mount(query = '') {
  state.params = new URLSearchParams(query);
  await probe.render();
}
async function submitKey() {
  await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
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
    return Response.json({ connected: true, modelServed: 'test-model', receiptId: 'sample', zdrEnforced: !!body.zdrOnly });
  }
  if (url === '/api/keys') return Response.json({ mode: 'demo', keys: [keyRow] });
  if (url === '/api/keys/consume-reveal') return Response.json({ key: crypto.randomUUID() });
  if (url === '/api/credentials') return Response.json({ credentials: [] });
  if (url === '/api/account/pool-preferences') return Response.json({ disabledZeroSignupPools: [] });
  return new Response(null, { status: 503 });
}
beforeEach(() => {
  resetClientJwksCacheForTests();
  state.context.turnstileSiteKey = '';
  state.context.zdrOnly = false;
  state.context.lastMintedKey = null;
  state.signOut.mockReset().mockResolvedValue({ error: null });
  state.session = { user: { id: 'a' } };
  requests.length = 0;
  vi.stubGlobal('fetch', fetcher.mockReset().mockImplementation(respond));
  inspectCommit = undefined;
  probe = componentProbe(() => KeysConsole({
    ui, isDatabaseConfigured: true, isGithubOAuthConfigured: true, isMagicLinkEmailConfigured: true,
  }), () => inspectCommit?.());
});
afterEach(async () => {
  await probe.unmount();
  resetAccountQuotasStoreForTests();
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

it('keeps social account linking and its error callback in the selected language', async () => {
  const mock = vi.spyOn(i18n, 'useI18n').mockReturnValue({
    locale: 'ar', t: getServerMessages('ar'), dir: 'rtl', isRtl: true,
    setLocale() {}, syncRouteLocale() {}, syncNavigator() {},
  });
  fetcher.mockImplementation((url, init) => url === '/api/account/identities'
    ? Promise.resolve(Response.json({ userId: 'a', githubLinked: false }))
    : respond(url, init));
  try {
    await mount();
    await act(async () => { probe.button(ui.linkGithubBtn)!.props.onClick!(); });
    expect(state.link).toHaveBeenCalledWith({
      provider: 'github', callbackURL: '/ar/keys?linked=github', errorCallbackURL: '/ar/keys?link_error=github',
    });
  } finally {
    mock.mockRestore();
  }
});

describe('account linking responses', () => {
  const email = 'link@example.test';
  const event = { preventDefault() {} };
  const draft = () => probe.find('placeholder', ui.linkEmailPlaceholder)!.props;
  async function prepare(reply: () => Promise<Response>) {
    const calls: RequestInit[] = [];
    fetcher.mockImplementation((url, init) => {
      if (url === '/api/account/identities') {
        return Promise.resolve(Response.json({ userId: state.session?.user.id, githubLinked: false }));
      }
      if (url === '/api/account/link-email') {
        calls.push(init!);
        return reply();
      }
      return respond(url, init);
    });
    await mount();
    await act(async () => { draft().onChange!({ target: { value: email.toUpperCase() } }); });
    const submit = probe.all().find(el => el.props.onSubmit?.name === 'handleLinkEmailSubmit')!.props.onSubmit!;
    return { calls, submit: () => submit(event) };
  }

  it.each([
    ['empty', () => new Response(null, { status: 204 })],
    ['declined', () => Response.json({ ok: false, email })],
    ['wrong address', () => Response.json({ ok: true, sent: true, email: 'other@example.test' })],
    ['not sent', () => Response.json({ ok: true, email })],
    ['changed', () => Response.json({ error: 'email_changed' }, { status: 409 })],
    ['unexpected type', () => Response.json({ ok: true, alreadyLinked: 'no', email })],
    ['conflicting', () => Response.json({ ok: true, alreadyLinked: true, sent: true, email })],
  ] as const)('does not confirm a %s response or discard the draft', async (_, reply) => {
    const { submit } = await prepare(async () => reply());
    await act(async () => { await submit(); });
    expect(probe.find('children', ui.linkEmailSentNotice)).toBeUndefined();
    expect(probe.find('children', ui.linkEmailAlreadyLinked)).toBeUndefined();
    expect(probe.find('children', ui.linkErrorEmailInUse)).toBeUndefined();
    expect(probe.find('role', 'alert')).toBeDefined();
    expect(Boolean(draft().value)).toBe(true);
  });

  it.each([
    [{ sent: true }, 'linkEmailSentNotice'],
    [{ alreadyLinked: true }, 'linkEmailAlreadyLinked'],
    [{ demo: true }, 'linkEmailPreview'],
    [{ sent: true, previewUrl: 'local-preview' }, 'linkEmailPreview'],
  ] as const)('submits once and shows the right result for %o', async (outcome, field) => {
    const { calls, submit } = await prepare(async () => Response.json({ ok: true, email, ...outcome }));
    await act(async () => { await Promise.all([submit(), submit()]); });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.redirect).toBe('manual');
    expect(probe.find('children', ui[field])).toBeDefined();
    expect(ui[field]).toBeTruthy();
    expect(probe.find('role', 'status')).toBeDefined();
  });

  it('keeps preview delivery distinct in all locales', async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const copy = await loadKeysUiStrings(locale);
      expect(copy.linkEmailPreview?.trim()).toBeTruthy();
      expect(copy.linkEmailPreview).not.toBe(copy.linkEmailSentNotice);
      if (locale !== 'en') expect(copy.linkEmailPreview).not.toBe(ui.linkEmailPreview);
    }
  });

  it('identifies a genuine address conflict without clearing the input', async () => {
    const { submit } = await prepare(async () => Response.json({ error: 'email_already_in_use' }, { status: 409 }));
    await act(async () => { await submit(); });
    expect(probe.find('children', ui.linkErrorEmailInUse)).toBeDefined();
    expect(Boolean(draft().value)).toBe(true);
  });

  it('preserves edits made while waiting for the response', async () => {
    const pending = Promise.withResolvers<Response>();
    const { submit } = await prepare(() => pending.promise);
    await act(async () => { void submit(); });
    const replacement = 'replacement@example.test';
    await act(async () => { draft().onChange!({ target: { value: replacement } }); });
    await act(async () => pending.resolve(Response.json({ ok: true, email, sent: true })));
    expect(draft().value === replacement).toBe(true);
    expect(probe.find('children', ui.linkEmailSentNotice)).toBeUndefined();
  });

  it('cancels the old request and suppresses a late result on account change', async () => {
    const pending = Promise.withResolvers<Response>();
    const { calls, submit } = await prepare(() => pending.promise);
    await act(async () => { void submit(); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => pending.resolve(Response.json({ ok: true, email, sent: true })));
    expect(probe.find('children', ui.linkEmailSentNotice)).toBeUndefined();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(Boolean(draft().value)).toBe(false);
  });

  it('ignores a late social error and suppresses same-turn duplicate redirects', async () => {
    const pending = Promise.withResolvers<{ error: { message: string } }>();
    state.link.mockReturnValueOnce(pending.promise);
    await prepare(async () => new Response());
    const link = probe.button(ui.linkGithubBtn)!.props.onClick!;
    await act(async () => { link(); link(); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => pending.resolve({ error: { message: 'Previous operation' } }));
    expect(probe.find('children', 'Previous operation')).toBeUndefined();
    expect(state.link).toHaveBeenCalledTimes(1);
  });
});

describe('vault actions', () => {
  function poolBadge(label: string) {
    return probe.all().some(({ props }) => props.children === label ||
      (Array.isArray(props.children) && props.children.includes(label)));
  }

  function serveBalances(first: Promise<Response>) {
    const reads: RequestInit[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (url === '/api/credentials') return Response.json({ credentials: [{
        ...storedSlot(), provider: 'openrouter',
      }] });
      if (url === '/api/account/model-quotas') return Response.json({
        ...createEmptyAccountQuotaSnapshot(0), signedIn: true,
        credentialCounts: { openrouter: 1 }, credentialModes: { openrouter: 'byok' },
      });
      if (url === '/api/credentials/balances') {
        reads.push(init ?? {});
        return reads.length === 1 ? first : balanceReply('New balance');
      }
      return respond(url, init);
    });
    return reads;
  }

  function balanceReply(label: string) {
    return Response.json({ balances: { openrouter: {
      ok: true, isFreeTier: true, label, limitRemaining: 3, usageDaily: 2,
    } } });
  }

  it.each([
    { summary: { ok: false, label: 'Timed out' }, status: 'unavailable', label: ui.poolUnknown },
    { summary: { ok: true, catalogOnly: true, label: 'Catalog' }, status: 'catalog', label: 'Catalog reachable' },
    { summary: { ok: true, label: '0/50 :free · UTC', freeModelDailyRequests: {
      limit: 50, used: 50, remaining: 0, observedAtMs: Date.now(),
    } }, status: 'exhausted', label: '0/50 :free · UTC' },
  ])('keeps refresh available without a green quota badge when $status', async ({ summary, status, label }) => {
    serveBalances(Promise.resolve(Response.json({ balances: { openrouter: {
      ...summary, isFreeTier: true, limitRemaining: null, usageDaily: null,
    } } })));
    await mount('tab=sources');
    await act(async () => { await invalidateAccountQuotas(); });
    const badge = probe.find('data-balance-status', status);
    expect(badge).toBeDefined();
    expect(badge!.props.className).not.toContain('text-verified');
    expect(poolBadge(label)).toBe(true);
    await act(async () => {
      probe.find('aria-label', getServerMessages('en').keys.refreshBalances)!.props.onClick!();
    });
    expect(poolBadge('New balance')).toBe(true);
    expect(probe.find('data-balance-status', status)).toBeUndefined();
  });

  it('shares the quota panel balance read and refreshes the same snapshot on demand', async () => {
    const reads = serveBalances(Promise.resolve(balanceReply('Initial balance')));
    await mount('tab=sources');
    await act(async () => { await invalidateAccountQuotas(); });
    expect(reads).toHaveLength(1);
    expect(poolBadge('Initial balance')).toBe(true);
    await act(async () => {
      probe.find('aria-label', getServerMessages('en').keys.refreshBalances)!.props.onClick!();
    });
    expect(reads).toHaveLength(2);
    expect(poolBadge('New balance')).toBe(true);
    expect(poolBadge('Initial balance')).toBe(false);
  });

  it('never restores a previous session’s late balance on the provider card', async () => {
    const pending = Promise.withResolvers<Response>();
    const reads = serveBalances(pending.promise);
    await mount('tab=sources');
    expect(reads).toHaveLength(1);
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => pending.resolve(balanceReply('Old balance')));
    expect(poolBadge('Old balance')).toBe(false);
    expect(poolBadge('New balance')).toBe(true);
    expect(reads[0]?.signal?.aborted).toBe(true);
  });

  it('does not probe provider balances just to reveal the first key', async () => {
    const reads = serveBalances(Promise.resolve(balanceReply('Unused balance')));
    await mount();
    expect(reads).toHaveLength(0);
  });

  function poolButton(id: string) {
    return probe.find('data-provider-connect', id)!.props;
  }

  it('names each pool switch and announces its current setting', async () => {
    await mount('tab=sources');
    expect(poolButton('blockrun').role).toBe('switch');
    expect(String(poolButton('blockrun')['aria-label'])).toContain('BlockRun');
    expect(poolButton('blockrun')['aria-checked']).toBe(true);
    expect(poolButton('aihorde')['aria-label'] === poolButton('blockrun')['aria-label']).toBe(false);
  });

  it('does not advertise or edit default pools before the opt-outs have loaded', async () => {
    const pending = Promise.withResolvers<Response>();
    let writes = 0;
    fetcher.mockImplementation(async (url, init) => {
      if (!url.endsWith('pool-preferences')) return respond(url, init);
      if (init?.method !== 'PUT') return pending.promise;
      writes++;
      return Response.json({ disabledZeroSignupPools: ['blockrun'] });
    });
    await mount('tab=sources');
    expect(poolBadge(ui.poolEnabledByDefault)).toBe(false);
    expect(poolButton('blockrun').disabled).toBe(true);
    await act(async () => { poolButton('blockrun').onClick!(); });
    expect(writes).toBe(0);
    await act(async () => pending.resolve(Response.json({ disabledZeroSignupPools: ['aihorde'] })));
    expect(poolButton('blockrun').disabled).toBe(false);
  });

  it('serializes whole-list writes, including rapid changes to different switches', async () => {
    const pending = Promise.withResolvers<Response>();
    const writes: unknown[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (!url.endsWith('pool-preferences')) return respond(url, init);
      if (init?.method !== 'PUT') return Response.json({ disabledZeroSignupPools: ['kilo-gateway'] });
      const { disabledZeroSignupPools } = JSON.parse(String(init.body));
      writes.push(disabledZeroSignupPools.sort());
      return writes.length === 1 ? pending.promise : Response.json({ disabledZeroSignupPools });
    });
    await mount('tab=sources');
    await act(async () => { poolButton('blockrun').onClick!(); poolButton('aihorde').onClick!(); });
    expect(writes).toEqual([['blockrun', 'kilo-gateway']]);
    expect(poolButton('aihorde').disabled).toBe(true);
    await act(async () => pending.resolve(Response.json({ disabledZeroSignupPools: ['blockrun', 'kilo-gateway'] })));
    await act(async () => { poolButton('aihorde').onClick!(); });
    expect(writes).toEqual([['blockrun', 'kilo-gateway'], ['aihorde', 'blockrun', 'kilo-gateway']]);
  });

  it.each([() => Response.json({}), () => Response.json({ disabledZeroSignupPools: [] }),
    () => new Response(null, { status: 503 })])(
    'does not assume success for an unconfirmed pool update and lets the user reload %#', async (reply) => {
      let reads = 0;
      fetcher.mockImplementation(async (url, init) => {
        if (!url.endsWith('pool-preferences')) return respond(url, init);
        if (init?.method === 'PUT') return reply();
        reads++;
        return Response.json({ disabledZeroSignupPools: ['aihorde'] });
      });
      await mount('tab=sources');
      await act(async () => { poolButton('blockrun').onClick!(); });
      expect(poolButton('blockrun').disabled).toBe(true);
      expect(Boolean(probe.find('role', 'alert'))).toBe(true);
      await act(async () => { probe.button(ui.reloadPools)!.props.onClick!(); });
      expect(reads).toBe(2);
      expect(poolButton('blockrun').disabled).toBe(false);
    },
  );

  it('never applies an old account’s late pool response to the next account', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) => url.endsWith('pool-preferences') && init?.method === 'PUT'
      ? pending.promise : respond(url, init));
    await mount('tab=sources');
    await act(async () => { poolButton('blockrun').onClick!(); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => pending.resolve(Response.json({ disabledZeroSignupPools: ['blockrun'] })));
    expect(poolBadge(ui.poolDisabled)).toBe(false);
    expect(poolButton('blockrun').disabled).toBe(false);
  });

  it('does not count stored anonymous slots as personal keys', async () => {
    fetcher.mockImplementation(async (url, init) => {
      if (url.endsWith('pool-preferences')) return Response.json({ disabledZeroSignupPools: ['aihorde'] });
      if (url === '/api/credentials') return Response.json({ credentials: [{
        ...storedSlot(), credentialType: 'zero-signup-cloud',
      }] });
      return respond(url, init);
    });
    await mount('tab=sources');
    expect(poolBadge(ui.poolPersonalKeyActive)).toBe(false);
    expect(poolBadge(ui.poolDisabled)).toBe(true);
  });

  function storedSlot() {
    return { provider: 'aihorde', id: 'existing', keyLabel: 'primary', credentialType: 'byok' };
  }

  function removeButton() {
    return probe.button(getServerMessages('en').common.remove)?.props;
  }

  it.each([
    [503, {}],
    [200, {}],
    [200, { provider: 'groq', keyLabel: 'primary', removed: true }],
    [200, { provider: 'aihorde', keyLabel: 'backup', removed: true }],
    [200, { provider: 'aihorde', keyLabel: 'primary', removed: 'true' }],
  ] as const)('reports unconfirmed slot removals without discarding the slot %#', async (status, data) => {
    let reads = 0;
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials') return respond(url, init);
      if (init?.method === 'DELETE') return Response.json(data, { status });
      reads++;
      return Response.json({ credentials: [storedSlot()] });
    });
    await mount('tab=sources');
    await act(async () => { removeButton()!.onClick!(); });
    expect(reads).toBe(1);
    expect(probe.find('children', ui.removeFailed)?.props.role).toBe('alert');
    expect(removeButton()?.disabled).toBe(false);
  });

  it('keeps failures local to the intended slot and never issues an unlabelled delete', async () => {
    let writes = 0;
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials') return respond(url, init);
      if (init?.method === 'DELETE') {
        writes++;
        throw new TypeError('network failure');
      }
      return Response.json({ credentials: [storedSlot(), { ...storedSlot(), id: 'legacy', keyLabel: '' }] });
    });
    await mount('tab=sources');
    const remove = getServerMessages('en').common.remove;
    await act(async () => { probe.find('aria-label', remove + ' primary')!.props.onClick!(); });
    expect(probe.all().filter((el) => el.props.children === ui.removeFailed).length).toBe(1);
    await act(async () => { probe.find('aria-label', remove + ' ')!.props.onClick!(); });
    expect(writes).toBe(1);
  });

  it.each([true, false])('deduplicates removals and refreshes on confirmed absence (%s)', async (removed) => {
    const deferred = Promise.withResolvers<Response>();
    const requests: unknown[] = [];
    let reads = 0;
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials') return respond(url, init);
      if (init?.method === 'DELETE') {
        requests.push(JSON.parse(String(init.body)));
        return deferred.promise;
      }
      return Response.json({ credentials: ++reads === 1 ? [storedSlot()] : [] });
    });
    await mount('tab=sources');
    await act(async () => { removeButton()!.onClick!(); removeButton()!.onClick!(); });
    expect(requests).toEqual([{ provider: 'aihorde', keyLabel: 'primary' }]);
    expect(removeButton()?.disabled).toBe(true);
    await act(async () => deferred.resolve(Response.json({ removed, provider: 'aihorde', keyLabel: 'primary' })));
    expect(reads).toBe(2);
    expect(Boolean(removeButton())).toBe(false);
  });

  function ledgerRow(provider: string) {
    return probe.all().find((el) => (el.props.providerMeta as { id?: string })?.id === provider)!.props as {
      inlineOAuthHref?: string;
      onInputChange(provider: string, value: string): void;
      onKeyLabelChange(provider: string, value: string): void;
      onAttestChange(provider: string, value: boolean): void;
      onTest(provider: string): void;
      onSave(provider: string): void;
      feedback?: { status: string }; inputValue: string; keyLabelValue: string; attested: boolean; suggestedLabel: string;
    };
  }

  it.each(['kado', 'cloudflare-workers-ai'])('retains the editor and policies on the inline %s login', async provider => {
    fetcher.mockImplementation(async (url, init) => url === '/api/credentials'
      ? Response.json({ credentials: [], oauthAvailability: { kado: true, cloudflare: true } })
      : respond(url, init));
    await mount('tab=sources&provider=' + provider + '&client=cursor&zdr=1&model=wireseal%2Fauto%3Aredact');
    const target = new URL(ledgerRow(provider).inlineOAuthHref!, 'https://wireseal.test');
    expect(target.searchParams.get('model')).toBe('wireseal/auto:redact');
    expect(target.searchParams.get('zdr')).toBe('1');
    expect(target.searchParams.get('client')).toBe('cursor');
  });

  it('requires a valid result for the visible row and resets its status after editing', async () => {
    let code = 500;
    fetcher.mockImplementation(async (url, init) => url.endsWith('/test')
      ? Response.json({ valid: true }, { status: code }) : respond(url, init));
    await mount('tab=sources&provider=groq');
    const row = () => ledgerRow('groq');
    await act(async () => row().onInputChange('groq', crypto.randomUUID()));
    await act(async () => row().onTest('groq'));
    expect(row().feedback?.status).toBe('error');
    code = 200;
    await act(async () => row().onTest('groq'));
    expect(row().feedback?.status).toBe('valid');
    await act(async () => row().onInputChange('groq', crypto.randomUUID()));
    expect(Boolean(row().feedback)).toBe(false);
  });

  it('protects the suggested backup slot even if chosen using the plus button', async () => {
    const attempts: boolean[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials') return respond(url, init);
      if (init?.method !== 'POST') return Response.json({ credentials: [{
        provider: 'groq', id: 'existing', keyLabel: 'primary', credentialType: 'byok',
      }] });
      attempts.push(JSON.parse(String(init.body)).createOnly);
      return Response.json({});
    });
    await mount('tab=sources&provider=groq');
    const row = () => ledgerRow('groq');
    await act(async () => {
      row().onInputChange('groq', crypto.randomUUID());
      row().onKeyLabelChange('groq', row().suggestedLabel);
    });
    await act(async () => row().onSave('groq'));
    expect(attempts).toEqual([true]);
    expect(Boolean(row().inputValue)).toBe(true);
    expect(row().feedback?.status).toBe('error');
    await act(async () => row().onKeyLabelChange('groq', 'Primary'));
    await act(async () => row().onSave('groq'));
    expect(attempts).toEqual([true, false]);
  });

  it('requires explicit consent before saving a personal volunteer pool key', async () => {
    const attempts: boolean[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (url !== '/api/credentials' || init?.method !== 'POST') return respond(url, init);
      attempts.push(JSON.parse(String(init.body)).complianceAccepted);
      return Response.json({});
    });
    await mount('tab=sources');
    await act(async () => { probe.find('aria-controls', 'horde-key')!.props.onClick!(); });
    const form = () => probe.find('id', 'horde-key-form')!.props;
    await act(async () => {
      const field = probe.all().find((el) => el.props.type === 'password' && el.props.autoFocus);
      field!.props.onChange!({ target: { value: crypto.randomUUID() } });
    });
    await act(async () => { form().onSubmit!({ preventDefault() {} }); });
    expect(attempts).toEqual([]);
    const check = probe.find('id', 'horde-key-consent')!.props.onChange! as unknown as
      (event: { target: { checked: boolean } }) => void;
    await act(async () => check({ target: { checked: true } }));
    await act(async () => { form().onSubmit!({ preventDefault() {} }); });
    expect(attempts).toEqual([true]);
  });

  it('keeps the previous draft out of every committed frame on account change', async () => {
    await fillQuick();
    const hasDraft = () => Boolean(probe.find('placeholder', ui.quickPasteHint)?.props.value);
    expect(hasDraft()).toBe(true);
    const frames: boolean[] = [];
    inspectCommit = () => { frames.push(hasDraft()); };
    state.session = { user: { id: 'b' } };
    await probe.render();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames).not.toContain(true);
    expect(probe.find('placeholder', ui.quickPasteHint)?.props.value).toBe('');
  });

  it('resets consent and slot label when changing the account', async () => {
    await mount('tab=sources&provider=groq');
    const row = () => ledgerRow('groq');
    await act(async () => {
      row().onKeyLabelChange('groq', 'backup');
      row().onAttestChange('groq', true);
    });
    state.session = { user: { id: 'b' } };
    await probe.render();
    expect(row().attested).toBe(false);
    expect(row().keyLabelValue).toBe('');
  });

  it.each([
    [200, {}],
    [200, { saved: true, credential: { provider: 'kado', keyLabel: 'primary' } }],
    [200, { saved: true, credential: { provider: 'groq', keyLabel: 'backup-3' } }],
    [503, { saved: true, credential: { provider: 'groq', keyLabel: 'primary' } }],
  ] as const)('keeps unsaved input when the server does not confirm the intended slot %#', async (status, data) => {
    fetcher.mockImplementation(async (url, init) => url === '/api/credentials' && init?.method === 'POST'
      ? Response.json(data, { status }) : respond(url, init));
    await fillQuick();
    await act(async () => { await submitQuick(); });
    expect(Boolean(probe.find('placeholder', ui.quickPasteHint)?.props.value)).toBe(true);
    expect(probe.find('children', ui.saveFailed)?.props.role).toBe('alert');
  });

  it.each([
    [500, true],
    [200, 'false'],
    [200, null],
  ] as const)('requires both a successful HTTP response and a real boolean validation %#', async (status, valid) => {
    fetcher.mockImplementation(async (url, init) => url.endsWith('/test')
      ? Response.json({ valid }, { status }) : respond(url, init));
    await fillQuick();
    await act(async () => { probe.button(ui.testBtn)!.props.onClick!(); });
    expect(Boolean(probe.find('children', ui.keyAuthenticated))).toBe(false);
    expect(Boolean(probe.find('role', 'alert'))).toBe(true);
  });

  it('cancels a stale test when the key changes', async () => {
    const pending = Promise.withResolvers<Response>();
    let signal: AbortSignal | undefined;
    fetcher.mockImplementation((url, init) => {
      if (!url.endsWith('/test')) return respond(url, init);
      signal = init?.signal ?? undefined;
      return pending.promise;
    });
    await fillQuick();
    await act(async () => { probe.button(ui.testBtn)!.props.onClick!(); });
    await act(async () => {
      probe.find('placeholder', ui.quickPasteHint)!.props.onChange!({ target: { value: crypto.randomUUID() } });
    });
    await act(async () => pending.resolve(Response.json({ valid: true })));
    expect(Boolean(probe.find('children', ui.keyAuthenticated))).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it('submits once and never clears new input when a previous save finishes', async () => {
    const pending = Promise.withResolvers<Response>();
    let saves = 0;
    fetcher.mockImplementation((url, init) => {
      if (url !== '/api/credentials' || init?.method !== 'POST') return respond(url, init);
      saves++;
      return pending.promise;
    });
    await fillQuick();
    const next = crypto.randomUUID();
    await act(async () => { void submitQuick(); void submitQuick(); });
    await act(async () => {
      probe.find('placeholder', ui.quickPasteHint)!.props.onChange!({ target: { value: next } });
    });
    await act(async () => pending.resolve(Response.json({
      saved: true, credential: { provider: 'groq', keyLabel: 'primary' },
    })));
    expect(saves).toBe(1);
    expect(probe.find('placeholder', ui.quickPasteHint)?.props.value === next).toBe(true);
  });

  it('drops the selected provider and previous test when the account changes', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) => url.endsWith('/test') ? pending.promise : respond(url, init));
    await fillQuick();
    await act(async () => { probe.button(ui.testBtn)!.props.onClick!(); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => pending.resolve(Response.json({ valid: true })));
    expect(probe.find('aria-label', getServerMessages('en').keys.quickAddSelectProvider)?.props.value).toBe('');
    expect(Boolean(probe.find('children', ui.keyAuthenticated))).toBe(false);
  });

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

describe('key revocation', () => {
  const button = () => probe.button(getServerMessages('en').keys.revoke);
  function serve(reply: () => Promise<Response>) {
    const calls: RequestInit[] = [];
    fetcher.mockImplementation((url, init) => {
      if (url !== '/api/keys' || init?.method !== 'DELETE') return respond(url, init);
      calls.push(init);
      return reply();
    });
    return calls;
  }

  it.each([
    ['empty', () => new Response(null, { status: 204 })],
    ['mismatched', () => Response.json({ revoked: true, id: 'other' })],
    ['declined', () => Response.json({ revoked: false, id: keyRow.id })],
    ['malformed', () => new Response('invalid')],
    ['failed', () => Response.json({ error: 'unavailable' }, { status: 503 })],
    ['redirected', () => new Response(null, { status: 307 })],
  ] as const)('leaves the row and shows a visible error on a %s reply', async (_, reply) => {
    serve(async () => reply());
    await mount();
    await act(async () => { button()!.props.onClick!(); });
    expect(button()).toBeDefined();
    expect(probe.find('role', 'alert')?.props.children).toBe(ui.revokeUnconfirmed);
    expect(ui.revokeUnconfirmed).toBeTruthy();
  });

  it.each([true, false])('confirms the row once, with cache confirmation %s', async kvPurged => {
    const calls = serve(async () => Response.json({ revoked: true, id: keyRow.id, kvPurged }));
    await mount();
    const revoke = button()!.props.onClick!;
    await act(async () => { revoke(); revoke(); });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.redirect).toBe('manual');
    expect(button()).toBeUndefined();
    expect(Boolean(probe.find('children', ui.revokeCachePending))).toBe(!kvPurged);
  });

  it.each([
    ['current', 'a', 'first', true], ['legacy', 'a', 'first', true],
    ['different key', 'a', 'other', false], ['different account', 'b', 'first', false],
  ] as const)('retires only the revoked key from tab storage after a reload (%s)', async (mode, owner, start, removed) => {
    if (mode === 'different key') state.context.lastMintedKey = keyRow.start + crypto.randomUUID();
    const key = start + crypto.randomUUID();
    const removeItem = vi.fn();
    Object.assign(window, { sessionStorage: {
      getItem: () => mode === 'legacy' ? key : JSON.stringify({ owner, key }), removeItem,
    } });
    serve(async () => Response.json({ revoked: true, id: keyRow.id, kvPurged: true }));
    await mount();
    await act(async () => { button()!.props.onClick!(); });
    expect(removeItem).toHaveBeenCalledTimes(removed ? 1 : 0);
  });

  it('waits for revocation before revealing a replacement', async () => {
    const pending = Promise.withResolvers<Response>();
    serve(() => pending.promise);
    await mount();
    await act(async () => { button()!.props.onClick!(); });
    try {
      await submitKey();
      expect(requests.length).toBe(0);
    } finally {
      await act(async () => pending.resolve(Response.json({ revoked: true, id: keyRow.id, kvPurged: true })));
    }
    await act(async () => { await probe.find('id', 'new-key-form')!.props.onSubmit!({ preventDefault() {} }); });
    expect(requests.length).toBe(1);
  });

  it('keeps delete inactive while a manual mint is pending', async () => {
    const pending = Promise.withResolvers<Response>();
    const calls: RequestInit[] = [];
    fetcher.mockImplementation((url, init) => {
      if (init?.method === 'POST' && url === '/api/keys') return pending.promise;
      if (init?.method === 'DELETE') calls.push(init);
      return respond(url, init);
    });
    await mount();
    const revoke = button()!.props.onClick!;
    await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
    await act(async () => { void probe.find('id', 'new-key-form')!.props.onSubmit!({ preventDefault() {} }); });
    try {
      await act(async () => { revoke(); });
      expect(calls).toHaveLength(0);
      expect(button()?.props.disabled).toBe(true);
    } finally {
      await act(async () => pending.resolve(new Response(null, { status: 503 })));
    }
    expect(button()?.props.disabled).toBe(false);
  });

  it('cancels the old response even if the same account becomes active again', async () => {
    const pending = Promise.withResolvers<Response>();
    const calls = serve(() => pending.promise);
    await mount();
    await act(async () => { button()!.props.onClick!(); });
    for (const id of ['b', 'a']) {
      state.session = { user: { id } };
      await probe.render();
    }
    await act(async () => pending.resolve(Response.json({ revoked: true, id: keyRow.id, kvPurged: true })));
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(button()).toBeDefined();
    expect(probe.find('children', ui.revokeUnconfirmed)).toBeUndefined();
  });

  it('translates both revocation outcomes', async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const copy = await loadKeysUiStrings(locale);
      for (const field of ['revokeUnconfirmed', 'revokeCachePending'] as const) {
        expect(copy[field]?.trim()).toBeTruthy();
        if (locale !== 'en') expect(copy[field]).not.toBe(ui[field]);
      }
    }
  });
});

describe('First key and test request', () => {
  it.each(SUPPORTED_LOCALES)('keeps CoArena training consent independent of model counts in %s', async (locale) => {
    const { complianceByGate } = await loadKeysUiStrings(locale);
    const disclosure = complianceByGate['data-sale-optin'];
    expect(disclosure.body).toContain(':zdr');
    expect(disclosure.body).toContain('422');
    expect(disclosure.body.replace('422', '')).not.toMatch(/[0-9۰-۹٠-٩]/);
    expect(disclosure.checkbox.trim()).toBeTruthy();
  });

  it.each(SUPPORTED_LOCALES)('keeps the Fish Audio disclosure in %s free of app credit quotas', async (locale) => {
    const disclosure = (await loadKeysUiStrings(locale)).complianceByGate['fish-non-commercial'];
    expect(disclosure.body).toContain(':zdr');
    expect(disclosure.body).not.toMatch(/[0-9۰-۹٠-٩]/);
    expect(disclosure.checkbox.trim()).toBeTruthy();
  });

  it('localizes the extra sign-in disclosure and challenge retry', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { keys } = getServerMessages(locale);
      expect(keys.moreSignIn?.trim()).toBeTruthy();
      expect(keys.challengeRetry?.trim()).toBeTruthy();
      expect(keys.signOutFailed.trim()).toBeTruthy();
      if (locale !== 'en') {
        expect(keys.moreSignIn).not.toBe('More sign-in options');
        expect(keys.challengeRetry).not.toBe(getServerMessages('en').keys.challengeRetry);
        expect(keys.signOutFailed).not.toBe(getServerMessages('en').keys.signOutFailed);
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

  it('discards the previous mint challenge when switching accounts', async () => {
    state.context.turnstileSiteKey = 'configured';
    await mount();
    await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
    const callback = probe.all().find(el => typeof el.props.onToken === 'function')!.props.onToken;
    await act(async () => { (callback as (answer: string) => void)(crypto.randomUUID()); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await submitKey();
    expect(requests.length).toBe(0);
  });

  it('resets the mint form for a newly selected account', async () => {
    await mount();
    const open = async () => {
      await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
    };
    await open();
    const input = () => probe.find('placeholder', ui.keyLabelPlaceholder)!.props;
    const initial = input().value;
    await act(async () => { input().onChange!({ target: { value: 'Previous draft' } }); });
    expect(input().value).not.toBe(initial);
    state.session = { user: { id: 'b' } };
    await probe.render();
    await open();
    expect(input().value).toBe(initial);
  });

  it('discards a failed manual request after the user has left the account', async () => {
    const late = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) =>
      init?.body && JSON.parse(String(init.body)).action === 'create' ? late.promise : respond(url, init));
    await mount();
    await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
    await act(async () => { void probe.find('id', 'new-key-form')!.props.onSubmit!({ preventDefault() {} }); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await act(async () => { late.resolve(Response.json({ error: 'prior account' }, { status: 403 })); });
    await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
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
    const test = probe.button('Run my first request');
    await act(async () => { test!.props.onClick!(); });
    expect(requests[0]?.keyId).toBeUndefined();
    expect(requests[0]?.zdrOnly).toBe(true);
    expect(requests[0]?.firstRequest).toBe(true);
    expect(Boolean(requests[0]?.apiKey)).toBe(true);
    expect(probe.find('children', 'Inspect proof')).toBeDefined();
    expect(probe.find('children', ui.verifiedBadge)).toBeUndefined();
    await submitKey();
    expect(probe.find('children', 'Inspect proof')).toBeUndefined();
  });

  it('does not send a first reply without a receipt to an empty proof lookup', async () => {
    fetcher.mockImplementation((url, init) => init?.body && JSON.parse(String(init.body)).action === 'ping'
      ? Promise.resolve(Response.json({ connected: true, latencyMs: 200, receiptId: null }))
      : respond(url, init));
    await mount('auto_key=1');
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    const panel = renderToStaticMarkup(probe.all().find(el => el.type === ActivationEvidence)!);
    expect(panel).toContain('First response received');
    expect(panel).toContain('Receipt unavailable');
    expect(probe.find('children', 'Inspect proof')).toBeUndefined();
    expect(probe.find('children', 'Open Connect')).toBeDefined();
  });

  it.each([
    [422, 'no_connected_providers', 'No ZDR route. Connect a ZDR provider in Keys or retry later.'],
    [429, 'user_rpm_exceeded', 'Rate limit reached. Retry in 9 s.'],
    [503, 'quota_coordinator_unavailable', 'Quota check unavailable. Retry shortly.'],
    [502, 'silent_swap', 'The provider returned a different model. Retry the selected route.'],
    [504, '', 'The test timed out. Try again.'],
  ] as const)('maps a %s in the first-request panel and keeps the selected route', async (status, code, message) => {
    const model = 'wireseal/auto-code:redact:zdr';
    fetcher.mockImplementation((url, init) => init?.body && JSON.parse(String(init.body)).action === 'ping'
      ? Promise.resolve(Response.json({ code, connected: false, error: 'provider detail' }, {
          status, headers: { 'Retry-After': '9' },
        }))
      : respond(url, init));
    await mount('auto_key=1&model=' + encodeURIComponent(model));
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(probe.find('children', message)).toBeDefined();
    expect(probe.button('Run my first request')?.props.disabled).toBe(false);
    expect(probe.find('children', 'Inspect proof')).toBeUndefined();
    fetcher.mockImplementation(respond);
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(requests[0]?.model).toBe(model);
    expect(probe.find('children', message)).toBeUndefined();
  });

  it('opens Sources for an unavailable route and returns to a retry with the revealed key', async () => {
    const model = 'wireseal/auto-code:redact:zdr';
    fetcher.mockImplementation((url, init) => init?.body && JSON.parse(String(init.body)).action === 'ping'
      ? Promise.resolve(Response.json({ code: 'zdr_route_unavailable' }, { status: 422 }))
      : respond(url, init));
    await mount('auto_key=1&model=' + encodeURIComponent(model));
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    const recovery = probe.button(ui.connectSourceFirst);
    expect(recovery).toBeDefined();
    await act(async () => { recovery!.props.onClick!(); });
    expect(probe.find('id', 'keys-tab-sources')?.props['aria-selected']).toBe(true);
    await act(async () => { probe.find('id', 'keys-tab-keys')!.props.onClick!(); });
    fetcher.mockImplementation(respond);
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(requests[0]?.model).toBe(model);
    expect(Boolean(requests[0]?.apiKey)).toBe(true);
    expect(requests[0]?.zdrOnly).toBe(true);
  });

  it('keeps rate-limit guidance even when a proxy replaces the body with HTML', async () => {
    fetcher.mockImplementation((url, init) => init?.body && JSON.parse(String(init.body)).action === 'ping'
      ? Promise.resolve(new Response('<p>Too many requests</p>', { status: 429, headers: { 'Retry-After': '8' } }))
      : respond(url, init));
    await mount('auto_key=1');
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(probe.find('children', 'Rate limit reached. Retry in 8 s.')).toBeDefined();
    expect(probe.button('Run my first request')?.props.disabled).toBe(false);
  });

  it('labels the text-only smoke test for a media model and preserves the actual Connect target', async () => {
    const model = 'wireseal/image:redact';
    await mount('auto_key=1&model=' + encodeURIComponent(model));
    const note = () => probe.all().some(({ props }) => typeof props.children === 'string' &&
      props.children.includes('wireseal/never-stop:redact') && props.children.includes('/images/generations'));
    expect(note()).toBe(true);
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(requests[0]?.model).toBe('wireseal/never-stop:redact');
    expect(note()).toBe(true);
    expect(probe.all().some(({ props }) => String(props.href).includes('/connect?model=' + encodeURIComponent(model)))).toBe(true);
  });

  it.each([
    ['client=cursor', 'cursor'], ['target=open-code', 'opencode'], ['client=unrecognized', null],
  ])('restores only a recognized editor after the first response (%s)', async (query, expected) => {
    await mount('auto_key=1&model=wireseal%2Fauto-code%3Aredact&zdr=1&' + query);
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    const link = probe.all().find(({ props }) => String(props.href).startsWith('/connect?'))!;
    const params = new URL(String(link.props.href), 'https://wireseal.test').searchParams;
    expect(params.get('client')).toBe(expected);
    expect(params.get('model')).toBe('wireseal/auto-code:redact');
    expect(params.get('zdr')).toBe('1');
  });

  it('sends the selected model and its privacy modifiers on the first request', async () => {
    const model = 'wireseal/auto-code:redact:ZDR:fast';
    await mount('auto_key=1&model=' + encodeURIComponent(model));
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(requests[0]?.model).toBe(model);
    expect(requests[0]?.zdrOnly).toBe(true);
  });

  async function signedTestPing(mode = 'valid') {
    const pair = await generateEd25519KeyPair();
    const publicKey = await exportPublicJwk(pair.publicKey, 'fixture');
    const model = 'wireseal/auto-code:zdr';
    const receipt = await signReceipt({
      version: '1', receiptId: generateReceiptId(), issuedAt: new Date().toISOString(), keyId: 'fixture',
      modelRequested: model, modelServed: 'qwen/qwen3.8-27b', upstreamProvider: 'groq',
      upstreamRequestId: null, proofTier: 'T3-Attested', quotaSource: 'byok', stream: false,
      requestSha256: await sha256Hex('request'), responseSha256: await sha256Hex('reply'),
      promptTokens: 1, completionTokens: 3, ttftMs: 8, latencyMs: 10,
      zdrEnforced: mode !== 'zdr', privacyPolicy: 'zdr',
    }, pair.privateKey);
    const gateway = {
      connected: true, modelRequested: model, modelServed: receipt.modelServed, latencyMs: 123,
      upstreamProvider: mode === 'provider' ? 'other' : receipt.upstreamProvider,
      modelRequestedHeader: mode === 'requested header' ? 'other' : model,
      signature: receipt.signature, receiptId: receipt.receiptId, zdrEnforced: true,
      requestSha256: receipt.requestSha256, responseSha256: mode === 'body' ? await sha256Hex('other') : receipt.responseSha256,
    };
    return { publicKey, gateway, receipt, model };
  }

  it.each(['valid', 'body', 'provider', 'requested header', 'zdr'])('binds the signed proof to the first response (%s)', async mode => {
    const evidence = () => renderToStaticMarkup(probe.all().find(el => el.type === ActivationEvidence)!);
    const { publicKey, gateway, receipt, model } = await signedTestPing(mode);
    const lookup = Promise.withResolvers<Response>();
    fetcher.mockImplementation(async (url, init) => {
      if (url === '/api/jwks') return Response.json({ keys: [publicKey] });
      if (url.includes('/receipts/')) return lookup.promise;
      if (init?.body && JSON.parse(String(init.body)).action === 'ping') return Response.json(gateway);
      return respond(url, init);
    });
    await mount('auto_key=1&model=' + encodeURIComponent(model));
    let task: unknown;
    await act(async () => { task = probe.button('Run my first request')!.props.onClick!(); });
    expect(evidence()).toContain('First response received');
    expect(evidence()).toContain('Receipt pending');
    const completions = () => vi.mocked(trackFunnelEvent).mock.calls
      .filter(([name]) => name === 'wireseal_first_gateway_completed').map(([, props]) => props);
    expect.soft(completions()).toEqual([{ latencyMs: 123, zdrEnforced: true }]);
    await act(async () => { lookup.resolve(Response.json(receipt)); await task; });
    expect(completions()).toHaveLength(1);
    expect(evidence().includes('Receipt signature verified')).toBe(mode === 'valid');
    expect(evidence().includes('Requested route confirmed')).toBe(mode === 'valid');
    expect(evidence()).toContain('First response received');
  });

  it('lets the user stop a slow first request and keep the newly revealed key', async () => {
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
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    const wait = probe.all().find(el => el.type === ActivationWait);
    expect(wait).toBeDefined();
    await act(async () => { (wait!.props.onCancel as () => void)(); });
    expect(ping?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ connected: true, receiptId: 'stale' })));
    expect(probe.button('Run my first request')?.props.disabled).toBe(false);
    expect(probe.find('children', 'Inspect proof')).toBeUndefined();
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
    const test = probe.button('Run my first request')!;
    await act(async () => { test.props.onClick!(); test.props.onClick!(); });
    expect(fetcher.mock.calls.filter(([, init]) => init?.body && JSON.parse(String(init.body)).action === 'ping')).toHaveLength(1);
    await submitKey();
    expect(ping?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ connected: true, receiptId: 'stale' })));
    expect(probe.find('children', 'Inspect proof')).toBeUndefined();
  });

  it('does not send an account test while key settings are still loading', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockImplementation((url, init) =>
      url === '/api/keys' && !init?.method ? pending.promise : respond(url, init));
    await mount();
    const button = probe.button(ui.usageEmptyRunPingBtn)!;
    expect(button.props.disabled).toBe(true);
    await act(async () => { button.props.onClick!(); });
    expect(requests).toHaveLength(0);
    await act(async () => pending.resolve(Response.json({ keys: [keyRow] })));
    expect(probe.button(ui.usageEmptyRunPingBtn)?.props.disabled).toBe(false);
  });

  it.each(['unavailable', 'missing', 'invalid row', 'invalid enabled', 'invalid date'])(
    'offers a safe reload before testing an unknown policy (%s)', async mode => {
      let first = true;
      fetcher.mockImplementation(async (url, init) => {
        if (url === '/api/keys' && !init?.method && first) {
          first = false;
          if (mode === 'unavailable') return new Response(null, { status: 503 });
          if (mode === 'missing') return Response.json({});
          if (mode === 'invalid enabled') return Response.json({ keys: [{ ...keyRow, enabled: 'false' }] });
          if (mode === 'invalid date') return Response.json({ keys: [{ ...keyRow, expiresAt: 'invalid' }] });
          return Response.json({ keys: [null] });
        }
        return respond(url, init);
      });
      await mount();
      expect(probe.find('children', getServerMessages('en').keys.noActiveKeys)).toBeUndefined();
      expect(probe.button('Reload keys')).toBeDefined();
      await act(async () => { probe.button('Reload keys')!.props.onClick!(); });
      expect(requests).toHaveLength(0);
      await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
      expect(requests[0]).toEqual({ action: 'ping', keyId: keyRow.id });
    },
  );

  it('explains a media test before testing a saved key', async () => {
    await mount('model=wireseal%2Fimage%3Aredact');
    expect(probe.all().some(({ props }) => typeof props.children === 'string' &&
      props.children.includes('wireseal/never-stop:redact') && props.children.includes('/images/generations'))).toBe(true);
    await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
    expect(requests[0]?.model).toBe('wireseal/never-stop:redact');
  });

  async function runSavedTest(tab: string) {
    await act(async () => {
      if (tab === 'usage') {
        (probe.all().find(el => typeof el.props.onRunTestPing === 'function')!.props.onRunTestPing as () => void)();
      } else {
        probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!();
      }
    });
  }

  it.each(['keys', 'usage'])('retains the selected route on a returning user test in %s', async tab => {
    const model = 'wireseal/auto-code:redact:zdr';
    await mount('tab=' + tab + '&model=' + encodeURIComponent(model));
    await runSavedTest(tab);
    expect(requests[0]).toEqual({ action: 'ping', keyId: keyRow.id, model, zdrOnly: true });
    expect(vi.mocked(trackFunnelEvent).mock.calls.some(([name]) => name === 'wireseal_first_test_started')).toBe(false);
  });

  it('labels the account test explicitly if no key is active', async () => {
    fetcher.mockImplementation(async (url, init) =>
      url === '/api/keys' && !init?.method
        ? Response.json({ keys: [{ ...keyRow, enabled: false }] })
        : respond(url, init));
    await mount('zdr=1');
    const button = probe.button('Test account routing');
    expect(button).toBeDefined();
    await act(async () => { button!.props.onClick!(); });
    expect(requests[0]).toEqual({ action: 'ping', zdrOnly: true });
  });

  it.each(['keys', 'usage'])('shows a conflicting receipt separately from a successful %s test', async tab => {
    const { publicKey, gateway, receipt } = await signedTestPing();
    fetcher.mockImplementation(async (url, init) => {
      if (url === '/api/jwks') return Response.json({ keys: [publicKey] });
      if (init?.body && JSON.parse(String(init.body)).action === 'ping') return Response.json({ ...gateway, receipt });
      return respond(url, init);
    });
    await mount('tab=' + tab + '&model=' + encodeURIComponent('wireseal/auto-code:redact:zdr'));
    await runSavedTest(tab);
    // Saved-key actions are fire-and-forget. Wait for WebCrypto to finish.
    const evidence = () => probe.all().find(el => el.type === ActivationEvidence);
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
      expect(evidence()?.props.proof).toBeDefined();
    });
    const output = renderToStaticMarkup(evidence() ?? null);
    expect(output).toContain('The receipt does not match this call.');
    expect(output).toContain('123ms');
    expect(output).not.toContain('Receipt signature verified');
    expect(output).not.toContain('First response received');
    expect(probe.find('href', '/verify?receipt=' + receipt.receiptId)).toBeDefined();
  });

  it('offers a direct recovery from Usage if a route needs credentials', async () => {
    fetcher.mockImplementation((url, init) => init?.body && JSON.parse(String(init.body)).action === 'ping'
      ? Promise.resolve(Response.json({ code: 'user_credential_required' }, { status: 400 }))
      : respond(url, init));
    await mount('tab=usage');
    await runSavedTest('usage');
    const recovery = probe.button(ui.connectSourceFirst);
    expect(recovery).toBeDefined();
    await act(async () => { recovery!.props.onClick!(); });
    expect(probe.find('id', 'keys-tab-sources')?.props['aria-selected']).toBe(true);
  });

  it('shows the test result in Usage while delayed telemetry refreshes', async () => {
    await mount('tab=usage');
    await runSavedTest('usage');
    expect(probe.find('children', ui.verifyReceipt)).toBeDefined();
    expect(probe.find('href', '/verify?receipt=sample')).toBeDefined();
    const status = renderToStaticMarkup(probe.all().find(el => el.type === ActivationEvidence) ?? null);
    expect(status).toContain('role="status"');
    expect(status).toContain('Receipt pending');
  });

  it('reports the live test error in Usage and recovers on retry', async () => {
    let fail = true;
    fetcher.mockImplementation(async (url, init) => {
      if (init?.body && JSON.parse(String(init.body)).action === 'ping' && fail) {
        fail = false;
        return Response.json({ connected: false, error: 'Provider paused' }, { status: 503 });
      }
      return respond(url, init);
    });
    await mount('tab=usage');
    const run = () => (probe.all().find(el => typeof el.props.onRunTestPing === 'function')!.props.onRunTestPing as () => void)();
    await act(async () => { run(); });
    expect(probe.find('children', 'Provider paused')).toBeDefined();
    await act(async () => { run(); });
    expect(probe.find('children', 'Provider paused')).toBeUndefined();
    expect(probe.find('children', ui.verifyReceipt)).toBeDefined();
  });

  it('keeps a single status and verification link on the reveal banner', async () => {
    await mount('auto_key=1');
    await act(async () => { probe.button('Run my first request')!.props.onClick!(); });
    expect(probe.all().filter(el => el.props.href === '/verify?receipt=sample')).toHaveLength(1);
    expect(probe.button(ui.usageEmptyRunPingBtn)).toBeUndefined();
  });

  it('clears a completed result when requested privacy changes', async () => {
    await mount();
    await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
    expect(probe.find('children', ui.verifyReceipt)).toBeDefined();
    await mount('zdr=1');
    expect(probe.find('children', ui.verifyReceipt)).toBeUndefined();
  });

  it.each(['redirect', 'unconfirmed privacy', 'invalid error', 'invalid provider'])(
    'reports a failed check for a malformed gateway response (%s)', async mode => {
      fetcher.mockImplementation(async (url, init) => {
        if (init?.body && JSON.parse(String(init.body)).action === 'ping') {
          if (mode === 'redirect') return new Response(null, { status: 307 });
          if (mode === 'invalid error') return Response.json({ error: { code: 'unavailable' } }, { status: 503 });
          const upstreamProvider = mode === 'invalid provider' ? {} : 'groq';
          return Response.json({ connected: true, receiptId: 'sample', upstreamProvider, zdrEnforced: mode !== 'unconfirmed privacy' });
        }
        return respond(url, init);
      });
      await mount('zdr=1');
      await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
      expect(probe.find('children', ui.verifyReceipt)).toBeUndefined();
      expect(probe.button(ui.usageEmptyRunPingBtn)?.props.disabled).toBe(false);
      expect(probe.all().some(el => el.props.className === 'text-failed' && typeof el.props.children === 'string')).toBe(true);
    },
  );

  it('ends a stalled key test on the client and releases the unread response', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      fetcher.mockImplementation(async (url, init) => {
        if (init?.body && JSON.parse(String(init.body)).action === 'ping') {
          return new Response(new ReadableStream({ cancel }));
        }
        return respond(url, init);
      });
      await mount();
      await act(async () => { probe.button(ui.usageEmptyRunPingBtn)!.props.onClick!(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_001); });
      expect(cancel).toHaveBeenCalledOnce();
      expect(probe.button(ui.usageEmptyRunPingBtn)?.props.disabled).toBe(false);
      expect(probe.find('children', 'The test timed out. Try again.')).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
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
    await act(async () => { probe.find('aria-controls', 'new-key-form')!.props.onClick!(); });
    const submit = probe.find('id', 'new-key-form')!.props.onSubmit!;
    const event = { preventDefault() {} };
    await act(async () => { await Promise.all([submit(event), submit(event)]); });
    expect(requests.map(({ action }) => action)).toEqual(['create']);
  });

  it('does not clear a newly active account when a previous tab sign-out resolves late', async () => {
    const pending = Promise.withResolvers<{ error: null }>();
    state.signOut.mockReturnValueOnce(pending.promise);
    await mount();
    await act(async () => { probe.button('Sign out')!.props.onClick!(); });
    state.session = { user: { id: 'b' } };
    await probe.render();
    await submitKey();
    expect(probe.find('children', ui.createdKeyHeadline)).toBeDefined();
    await act(async () => pending.resolve({ error: null }));
    expect(probe.find('children', ui.createdKeyHeadline)).toBeDefined();
  });

  it('coalesces repeated sign-out clicks and allows retry after an unconfirmed response', async () => {
    state.signOut.mockResolvedValue({ error: { status: 503 } });
    await mount();
    const click = probe.button('Sign out')!.props.onClick!;
    await act(async () => { click(); click(); });
    expect(state.signOut).toHaveBeenCalledTimes(1);
    expect(probe.find('role', 'alert')).toBeDefined();
    await submitKey();
    expect(probe.find('children', ui.createdKeyHeadline)).toBeDefined();
    await act(async () => { probe.button('Sign out')!.props.onClick!(); });
    expect(state.signOut).toHaveBeenCalledTimes(2);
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
