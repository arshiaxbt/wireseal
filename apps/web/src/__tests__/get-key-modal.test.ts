// SPDX-License-Identifier: AGPL-3.0-only
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivationEvidence, ActivationWait } from '@/components/activation-evidence';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { GetKeyModal } from '@/components/get-key-modal';
import { en } from '@/lib/i18n/locales/en';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  route: '', owner: '', email: '', pending: false, site: '', strict: false, blocked: false,
  save: vi.fn(), event: vi.fn(), setZdrOnly: vi.fn(), refetch: vi.fn(),
}));
const model = ALL_MODELS.find(m => m.id === 'google/gemma-4-26b-a4b-it:free')!;
vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({
    apiBaseUrl: 'https://gateway.test', setLastMintedKey: state.save, turnstileSiteKey: state.site,
    directory: { offlineProviders: [] }, zdrOnly: false, setZdrOnly: state.setZdrOnly,
    keyModalModel: {
      model, liveAvailable: true, client: 'cursor', requireZdr: state.strict, requestedModelId: state.route || undefined,
      offlineRouteKeys: state.blocked
        ? model.routes.filter(r => r.privacyPolicy === 'zdr').map(r => r.provider + ':' + r.upstreamModelId)
        : [],
    },
  }),
}));
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({
    data: state.owner ? { user: { id: state.owner, ...(state.email ? { email: state.email } : {}) } } : null,
    isPending: state.pending,
    refetch: state.refetch,
  }),
}));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: state.event }));
vi.mock('@/lib/use-dialog-focus-trap', () => ({ useDialogFocusTrap: () => {} }));

const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const create = vi.fn<() => Promise<Response>>();
const reply = (strict = false) => Response.json({
  id: crypto.randomUUID(), name: 'local', start: 'test', plaintextKey: 'test' + crypto.randomUUID(), zdrOnly: strict,
}, { status: 201 });
let probe: ReturnType<typeof componentProbe>;
const submit = () => probe.all().find(({ type, props }) =>
  type === 'button' && Array.isArray(props.children) &&
  props.children.some(c => c === en.getKeyModal.createKeyBtn || c === en.getKeyModal.mintAnotherBtn))!;
const click = () => act(async () => { submit().props.onClick!(); });
const posts = () => request.mock.calls.filter(([, options]) => options?.method === 'POST');
const reveal = () => probe.all().some(({ type, props }) => type === 'code' && props['data-clarity-mask'] === 'true');

beforeEach(() => {
  state.owner = crypto.randomUUID();
  state.email = '';
  state.strict = false;
  state.route = '';
  state.blocked = false;
  state.pending = false;
  state.site = '';
  request.mockImplementation(async (_url, init) => init?.method === 'POST' ? create()
    : Response.json({ keys: [], credentials: [], disabledZeroSignupPools: [] }));
  vi.stubGlobal('fetch', request);
  probe = componentProbe(() => {
    const child = GetKeyModal().props.children as ReactElement;
    const dialog = child.type as (props: unknown) => ReactElement;
    return dialog(child.props);
  });
});

afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('carries a strict handoff through creation and blocks it when the live pool disappears', async () => {
  state.strict = true;
  state.blocked = true;
  await probe.render();
  expect(submit().props.disabled).toBe(true);
  await click();
  expect(posts().length).toBe(0);
  state.blocked = false;
  create.mockResolvedValueOnce(reply(true));
  await probe.render();
  await click();
  expect(JSON.parse(String(posts()[0]?.[1]?.body)).zdrOnly).toBe(true);
  expect(posts()[0]?.[1]?.redirect).toBe('manual');
  expect(reveal()).toBe(true);
  expect(state.event.mock.calls.length).toBe(1);
});

it('keeps the editor on /keys sign-in handoff before sign-in and avoids anonymous OAuth links', async () => {
  state.owner = '';
  state.route = model.id + ':redact';
  await probe.render();
  expect(probe.all().some(el => String(el.props.href).startsWith('/api/oauth/'))).toBe(false);
  const link = probe.all().find(el => String(el.props.href).startsWith('/keys?'))!;
  const params = new URL(String(link.props.href), 'https://wireseal.test').searchParams;
  expect(params.get('model')).toBe(state.route);
  expect(params.get('client')).toBe('cursor');
});

it('lets the user run an explicit model-scoped first call from a new key without leaving the dialog', async () => {
  state.strict = true;
  create.mockResolvedValueOnce(reply(true)).mockResolvedValueOnce(Response.json({
    connected: true, latencyMs: 736, receiptId: 'fixture', zdrEnforced: true,
  }));
  await probe.render();
  await click();
  expect(posts()).toHaveLength(1);
  const run = probe.button(en.extras.activation.run)!;
  await act(async () => { run.props.onClick!(); run.props.onClick!(); });
  expect(posts()).toHaveLength(2);
  const request = JSON.parse(String(posts()[1]![1]?.body));
  expect(request.action).toBe('ping');
  expect(request.model).toBe(model.id + ':zdr');
  expect(request.firstRequest).toBe(true);
  expect(request.zdrOnly).toBe(true);
  expect(request.apiKey === state.save.mock.calls[0]?.[0]).toBe(true);
  const evidence = renderToStaticMarkup(probe.all().find(el => el.type === ActivationEvidence)!);
  expect(evidence).toContain('736ms');
  expect(evidence).toContain(en.extras.activation.pending);
  expect(probe.find('href', '/verify?receipt=fixture')).toBeDefined();
  expect(probe.find('children', en.extras.activation.connect)).toBeDefined();
  state.owner = crypto.randomUUID();
  await probe.render();
  expect(probe.find('href', '/verify?receipt=fixture')).toBeUndefined();
});

it('keeps an alias, redaction and strict routing in the test and Connect handoff', async () => {
  state.route = 'wireseal/auto-code:ZDR:fast:redact';
  state.strict = true;
  create.mockResolvedValueOnce(reply(true)).mockResolvedValueOnce(Response.json({ connected: true, zdrEnforced: true }));
  await probe.render();
  await click();
  await act(async () => { probe.button(en.extras.activation.run)!.props.onClick!(); });
  expect(JSON.parse(String(posts()[1]![1]?.body)).model).toBe(state.route);
  const connect = probe.find('children', en.extras.activation.connect)!;
  const target = new URL(String(connect.props.href), 'https://wireseal.test');
  expect(target.searchParams.get('model')).toBe(state.route);
  expect(target.searchParams.get('client')).toBe('cursor');
  expect(target.searchParams.get('zdr')).toBe('1');
});

it('keeps the reveal open while setting up a missing credential for the selected route', async () => {
  state.strict = true;
  state.route = 'wireseal/auto-code:redact:zdr';
  create.mockResolvedValueOnce(reply(true)).mockResolvedValueOnce(Response.json({
    code: 'user_credential_required',
  }, { status: 400 }));
  await probe.render();
  await click();
  await act(async () => { probe.button(en.extras.activation.run)!.props.onClick!(); });
  const setup = probe.find('children', en.status.connectInKeys);
  const target = new URL(String(setup?.props.href), 'https://wireseal.test');
  expect(target.searchParams.get('model')).toBe(state.route);
  expect(target.searchParams.get('tab')).toBe('sources');
  expect(target.searchParams.get('zdr')).toBe('1');
  expect(setup?.props.target).toBe('_blank');
  expect(setup?.props.onClick).toBeUndefined();
  expect(reveal()).toBe(true);
});

it('cancels the first request without discarding the newly minted key', async () => {
  const pending = Promise.withResolvers<Response>();
  create.mockResolvedValueOnce(reply(false)).mockReturnValueOnce(pending.promise);
  await probe.render();
  await click();
  await act(async () => { probe.button(en.extras.activation.run)!.props.onClick!(); });
  const wait = probe.all().find(el => el.type === ActivationWait);
  expect(wait).toBeDefined();
  await act(async () => { (wait!.props.onCancel as () => void)(); });
  expect(posts()[1]![1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ connected: true, receiptId: 'stale' })));
  expect(probe.find('href', '/verify?receipt=stale')).toBeUndefined();
  expect(probe.button(en.extras.activation.run)?.props.disabled).toBe(false);
});

it('prevents a repeated submit even before the next render', async () => {
  const pending = Promise.withResolvers<Response>();
  create.mockReturnValue(pending.promise);
  await probe.render();
  const handler = submit().props.onClick!;
  await act(async () => { handler(); handler(); });
  expect(posts().length).toBe(1);
  await act(async () => { pending.resolve(reply()); });
  expect(state.save.mock.calls.length).toBe(1);
});

it('does not send an incomplete challenge or let a stale session submit', async () => {
  state.site = 'configured';
  await probe.render();
  expect(submit().props.disabled).toBe(true);
  await click();
  state.site = '';
  state.pending = true;
  await probe.render();
  if (submit()) await click();
  expect(posts().length).toBe(0);
});

it('discards late results after a session change and clears an earlier reveal', async () => {
  const pending = Promise.withResolvers<Response>();
  create.mockResolvedValueOnce(reply()).mockReturnValueOnce(pending.promise);
  await probe.render();
  await click();
  expect(reveal()).toBe(true);
  await click();
  state.owner = crypto.randomUUID();
  await probe.render();
  expect(reveal()).toBe(false);
  await act(async () => { pending.resolve(reply()); });
  expect(state.save.mock.calls.filter(([value]) => !!value).length).toBe(1);
  expect(reveal()).toBe(false);
  expect(state.event.mock.calls.length).toBe(1);
});

it.each(['empty', 'wrong scope', 'unrelated'])('requires a valid mint response (%s)', async mode => {
  state.strict = true;
  create.mockResolvedValueOnce(mode === 'empty' ? Response.json({})
    : mode === 'unrelated' ? Response.json({ ...await reply(true).json(), start: 'other' }) : reply(false));
  await probe.render();
  await click();
  expect(state.save.mock.calls.length).toBe(0);
  expect(state.event.mock.calls.length).toBe(0);
  expect(reveal()).toBe(false);
});

it('unblocks a stalled account read without letting late results overwrite a new key', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await probe.render();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(submit().props.disabled).toBe(false);
  create.mockResolvedValueOnce(reply());
  await click();
  await act(async () => { pending.resolve(Response.json({ keys: [] })); });
  expect(reveal()).toBe(true);
});

it('ends an ambiguous stalled mint locally without an automatic second submission', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<Response>();
  create.mockReturnValueOnce(pending.promise);
  await probe.render();
  await click();
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(submit().props.disabled).toBe(false);
  expect(posts().length).toBe(1);
  await act(async () => { pending.resolve(reply()); });
  expect(state.save.mock.calls.length).toBe(0);
});

it('aborts on unmount and never publishes a late result', async () => {
  const pending = Promise.withResolvers<Response>();
  create.mockReturnValue(pending.promise);
  await probe.render();
  await click();
  await probe.unmount();
  await act(async () => { pending.resolve(reply()); });
  expect(posts()[0]?.[1]?.signal?.aborted).toBe(true);
  expect(state.save.mock.calls.length).toBe(0);
});

it('unlocks GetKeyModal and refreshes session cookie cache when /api/account/identities confirms real email', async () => {
  state.email = 'openrouter_legacy@oauth.wireseal.dev';
  request.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return create();
    if (url === '/api/account/identities') {
      return Response.json({
        userId: state.owner,
        email: 'verified@example.com',
        isSyntheticEmail: false,
        emailVerified: true,
      });
    }
    return Response.json({ keys: [], credentials: [], disabledZeroSignupPools: [] });
  });
  await probe.render();
  expect(request.mock.calls.some(([url]) => url === '/api/account/identities')).toBe(true);
  expect(state.refetch).toHaveBeenCalledWith({ query: { disableCookieCache: true } });
  expect(submit()).toBeDefined();
});

it('keeps GetKeyModal gated when /api/account/identities confirms email is still synthetic', async () => {
  state.email = 'openrouter_legacy@oauth.wireseal.dev';
  request.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return create();
    if (url === '/api/account/identities') {
      return Response.json({
        userId: state.owner,
        email: state.email,
        isSyntheticEmail: true,
        emailVerified: false,
      });
    }
    return Response.json({ keys: [], credentials: [], disabledZeroSignupPools: [] });
  });
  await probe.render();
  expect(request.mock.calls.some(([url]) => url === '/api/account/identities')).toBe(true);
  expect(state.refetch).not.toHaveBeenCalled();
  expect(submit()).toBeUndefined();
  expect(probe.find('href', '/account')).toBeDefined();
});
