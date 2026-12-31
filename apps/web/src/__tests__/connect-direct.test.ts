// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivationEvidence, ActivationWait } from '@/components/activation-evidence';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exportPublicJwk, generateEd25519KeyPair, generateReceiptId, sha256Hex, signReceipt } from '@wireseal/shared/crypto/receipt';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import { ALL_MODELS, type WiresealModel } from '@wireseal/shared/models';
import { ConnectGuide } from '@/components/connect-guide';
import { resetClientJwksCacheForTests } from '@/lib/verify-client';
import { getDefaultMessages, loadLocaleMessages, SUPPORTED_LOCALES } from '@/lib/i18n';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  owner: 'a' as string | null,
  sessionPending: false,
  context: {
    directory: {
      models: [] as { model: WiresealModel; offlineRouteKeys: string[] }[],
      offlineProviders: [], eliteModels: [], optionalByokModels: [],
      aliases: [{ id: 'wireseal/auto-code' }, { id: 'wireseal/never-stop' }],
      jwks: { keys: [] },
    },
    apiBaseUrl: 'https://gateway.test', modelCount: 0, lastMintedKey: null as string | null,
    zdrOnly: false, setZdrOnly: vi.fn(), openKeyModal: vi.fn(),
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: state.owner ? { user: { id: state.owner } } : null, isPending: state.sessionPending }),
}));
vi.mock('@/components/app-providers', () => ({ useWireseal: () => state.context }));
vi.mock('@/lib/analytics', () => ({ trackFunnelEvent: vi.fn() }));

const completion = JSON.stringify({ choices: [{ message: { content: 'hello back' } }] }, null, 2);
const gateway = vi.fn<(options: RequestInit) => Promise<Response>>();
const receipts = vi.fn<(path: string) => Promise<Response>>();
const keys = vi.fn<() => Promise<Response>>();
let probe: ReturnType<typeof componentProbe>;
const evidence = () => renderToStaticMarkup(probe.all().find(el => el.type === ActivationEvidence) ?? null);
const verified = () => evidence().includes('Receipt signature verified');
const successful = () => probe.all().some(({ props }) =>
  props.children === 'HTTP 200' && String(props.className).includes('text-verified'));

beforeEach(async () => {
  state.owner = 'a';
  state.sessionPending = false;
  resetClientJwksCacheForTests();
  state.context.lastMintedKey = crypto.randomUUID();
  state.params = new URLSearchParams('model=wireseal%2Fauto-code');
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (input === '/api/combos' && state.owner === 'a') {
      return Promise.resolve(Response.json({ combos: [{ id: 'one', slug: 'choice', name: 'First combo' }] }));
    }
    if (input.endsWith('/v1/chat/completions')) return gateway(init!);
    if (input.includes('/receipts/')) return receipts(input);
    if (input === '/api/jwks') return keys();
    return Promise.resolve(Response.json({}));
  });
  probe = componentProbe(ConnectGuide);
  await probe.render();
  await act(async () => { probe.find('aria-controls', 'connect-tester')!.props.onClick!(); });
});

afterEach(async () => {
  state.context.directory.models = [];
  await probe.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('offers only live setup providers and ZDR-capable alternatives after a route outage', async () => {
  const model = ALL_MODELS.find(m => m.id === 'google/gemma-4-26b-a4b-it:free')!;
  const strict = model.routes.find(r => r.privacyPolicy === 'zdr')!;
  const standard = model.routes.find(r => r.provider === 'openrouter')!;
  const current = { ...model, routes: [strict, standard] };
  const keyOf = (route: typeof strict) => route.provider + ':' + route.upstreamModelId;
  const setOffline = (route: typeof strict) => {
    state.context.directory.models = [
      { model: current, offlineRouteKeys: [keyOf(route)] },
      { model: { ...current, id: 'alternative/standard', name: 'Standard alternative' },
        offlineRouteKeys: [keyOf(strict)] },
      { model: { ...current, id: 'alternative/zdr', name: 'Strict alternative' }, offlineRouteKeys: [] },
    ];
  };
  state.params.set('model', model.id);
  state.params.set('client', 'curl');
  setOffline(standard);
  await probe.render();
  const hrefs = () => probe.all().map(el => String(el.props.href ?? ''));
  expect(hrefs().some(href => href.startsWith('/api/oauth/openrouter/'))).toBe(false);
  expect(hrefs().some(href => href.includes('provider=' + strict.provider) || href.startsWith('/api/oauth/cloudflare/'))).toBe(true);
  expect(probe.all().some(el => String(el.props.code).includes('X-Provider-Key'))).toBe(true);
  state.params.set('zdr', '1');
  setOffline(strict);
  await probe.render();
  expect(probe.find('children', getDefaultMessages().getKeyModal.zdrUnavailableTitle)).toBeDefined();
  expect(probe.find('data-connect-keys-handoff', 'true')).toBeUndefined();
  expect(probe.button('Strict alternative')).toBeDefined();
  expect(probe.button('Standard alternative')).toBeUndefined();
});

it('carries the editor when using a direct provider login', async () => {
  const model = ALL_MODELS.find(m => m.accessMode === 'openrouter-free' && m.routes.some(r => r.provider === 'openrouter'))!;
  state.context.directory.models = [{ model, offlineRouteKeys: [] }];
  state.params = new URLSearchParams({ client: 'cursor', model: model.id + ':redact' });
  await probe.render();
  const link = probe.all().find(el => String(el.props.href).startsWith('/api/oauth/openrouter/start'))!;
  const params = new URL(String(link.props.href), 'https://wireseal.test').searchParams;
  expect(params.get('model')).toBe(model.id + ':redact');
  expect(params.get('client')).toBe('cursor');
});

it('keeps the reply and a separate proof lookup when receipt storage is still pending', async () => {
  const receiptId = generateReceiptId();
  gateway.mockResolvedValue(new Response(completion, { headers: { [WIRESEAL_HEADERS.RECEIPT_ID]: receiptId } }));
  receipts.mockImplementation(async () => new Response(null, { status: 404 }));
  await submit();
  expect(receipts.mock.calls.map(([url]) => url)).toEqual([
    `https://gateway.test/v1/receipts/${receiptId}`, `/api/receipts/${receiptId}`,
  ]);
  expect(probe.find('children', 'hello back')).toBeDefined();
  expect(evidence()).toContain('Receipt pending');
  const inspect = probe.find('children', 'Inspect proof');
  expect(inspect?.props.href).toBe(`/verify?receipt=${receiptId}`);
  expect(inspect?.props.target).toBe('_blank');
  expect(verified()).toBe(false);
});

it.each(['failed', 'skipped'])('does not request a %s receipt or claim that it is pending', async persistence => {
  gateway.mockResolvedValue(new Response(completion, { headers: {
    [WIRESEAL_HEADERS.RECEIPT_ID]: generateReceiptId(),
    [WIRESEAL_HEADERS.RECEIPT_PERSISTENCE]: persistence,
  } }));
  await submit();
  expect(receipts).not.toHaveBeenCalled();
  expect(successful()).toBe(true);
  expect(evidence()).toContain('Receipt unavailable');
  expect(probe.find('children', 'Inspect proof')).toBeUndefined();
});

it('distinguishes a failed receipt lookup from a pending write', async () => {
  gateway.mockResolvedValue(new Response(completion, { headers: {
    [WIRESEAL_HEADERS.RECEIPT_ID]: generateReceiptId(),
    [WIRESEAL_HEADERS.RECEIPT_PERSISTENCE]: 'confirmed',
  } }));
  receipts.mockImplementation(async () => new Response(null, { status: 503 }));
  await submit();
  expect(successful()).toBe(true);
  expect(evidence()).toContain('Receipt unavailable');
  expect(probe.find('children', 'Inspect proof')).toBeDefined();
});

it('shows a real response immediately while receipt storage is still pending', async () => {
  const pending = Promise.withResolvers<Response>();
  const id = generateReceiptId();
  gateway.mockResolvedValue(new Response(completion, { headers: { [WIRESEAL_HEADERS.RECEIPT_ID]: id } }));
  receipts.mockImplementation(() => pending.promise);
  let task: unknown;
  await act(async () => { task = probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
  try {
    expect(probe.find('children', 'hello back')).toBeDefined();
    expect(probe.all().find(el => el.type === ActivationWait)).toBeUndefined();
    expect(verified()).toBe(false);
  } finally {
    await act(async () => { pending.resolve(new Response(null, { status: 404 })); await task; });
  }
});

it('cancels a slow call, keeps the model and draft and discards late results after a retry', async () => {
  const pending = Promise.withResolvers<Response>();
  gateway.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(new Response(completion));
  await act(async () => { probe.find('type', 'text')!.props.onChange!({ target: { value: 'draft' } }); });
  await act(async () => { probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
  const wait = probe.all().find(el => el.type === ActivationWait);
  expect(wait).toBeDefined();
  await act(async () => { (wait!.props.onCancel as () => void)(); });
  expect(gateway.mock.calls[0]![0].signal!.aborted).toBe(true);
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(probe.find('value', 'draft')).toBeDefined();
  await submit();
  await act(async () => pending.resolve(Response.json({ error: { message: 'obsolete' } }, { status: 500 })));
  expect(successful()).toBe(true);
  expect(gateway.mock.calls[1]![0].body === gateway.mock.calls[0]![0].body).toBe(true);
  expect(probe.find('children', 'obsolete')).toBeUndefined();
});

it('frees a stalled body at the deadline even if transport ignores the abort signal', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  gateway.mockResolvedValue(new Response(new ReadableStream({ cancel })));
  await act(async () => { probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(55_000); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(probe.find('children', getDefaultMessages().extras.connect.testTimeout)).toBeDefined();
});

it('bounds a stalled browser call and makes the form usable again', async () => {
  vi.useFakeTimers();
  gateway.mockImplementation(({ signal }) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason));
  }));
  await act(async () => { probe.all().find((el) => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
  await act(async () => vi.advanceTimersByTimeAsync(60_000).then(() => {}));
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(probe.find('children', String(getDefaultMessages().extras.connect.testTimeout))).toBeDefined();
});

it('clears only a revoked prefilled key and preserves independent edits', async () => {
  state.context.lastMintedKey = null;
  await probe.render();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(true);
  state.context.lastMintedKey = crypto.randomUUID();
  await probe.render();
  await act(async () => { probe.find('required', true)!.props.onChange!({ target: { value: crypto.randomUUID() } }); });
  state.context.lastMintedKey = null;
  await probe.render();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
});

it('keeps recognized provider keys out of the Wireseal authorization field', async () => {
  await act(async () => {
    probe.find('required', true)!.props.onChange!({ target: { value: 'gsk_' + crypto.randomUUID() } });
  });
  expect(probe.find('type', 'submit')!.props.disabled).toBe(true);
  expect(probe.find('children', getDefaultMessages().chat.providerKeyWarning)).toBeDefined();
  await submit();
  expect(gateway.mock.calls.length).toBe(0);
});

it('translates setup failures and the media test explanation across the supported locales', async () => {
  const english = getDefaultMessages().extras.connect;
  for (const locale of SUPPORTED_LOCALES) {
    const { connect: copy, recovery } = (await loadLocaleMessages(locale)).extras;
    for (const [key, value] of Object.entries(getDefaultMessages().extras.recovery)) {
      const localized = recovery[key as keyof typeof recovery];
      expect(localized.trim().length).toBeGreaterThan(0);
      if (locale !== 'en') expect(localized).not.toBe(value);
      expect(localized.includes('{seconds}')).toBe(value.includes('{seconds}'));
    }
    for (const name of ['testTimeout', 'unusableReply', 'missingZdr', 'receiptMismatch', 'mediaTest'] as const) {
      expect(copy[name]?.trim().length).toBeGreaterThan(0);
      if (locale !== 'en') expect(copy[name]).not.toBe(english[name]);
    }
    for (const placeholder of ['{model}', '{endpoint}', '{testModel}']) {
      expect(copy.mediaTest).toContain(placeholder);
    }
  }
});

const submit = () => act(async () => {
  await probe.all().find((el) => el.type === 'form')!.props.onSubmit!({ preventDefault() {} });
});

it.each(['{}', 'null', 'malformed', '{"error":{"message":"Unavailable"}}',
  '{"choices":[{"message":{"content":"  "}}]}'])('rejects unusable HTTP 200 responses (%s)', async (body) => {
  gateway.mockResolvedValue(new Response(body));
  await submit();
  expect(successful()).toBe(false);
  expect(receipts).not.toHaveBeenCalled();
});

it.each([
  [422, 'zdr_route_unavailable', 'zdr'],
  [400, 'user_credential_required', 'credential'],
  [403, 'missing_provider_credential', 'credential'],
  [429, 'user_rpm_exceeded', 'limited'],
  [503, 'quota_coordinator_unavailable', 'quota'],
  [502, 'upstream_forged_tool_call_blocked', 'tools'],
] as const)('guides recovery in place for %s %s without replacing the draft', async (status, code, name) => {
  const prompt = probe.find('type', 'text')!;
  await act(async () => { prompt.props.onChange!({ target: { value: 'draft' } }); });
  gateway.mockResolvedValue(Response.json({ error: { code, message: 'raw provider detail' } }, { status }));
  await submit();
  expect(probe.find('children', getDefaultMessages().extras.recovery[name])).toBeDefined();
  const setup = probe.find('children', getDefaultMessages().status.connectInKeys);
  if (name === 'zdr' || name === 'credential') {
    const url = new URL(String(setup?.props.href), 'https://wireseal.test');
    expect(url.searchParams.get('tab')).toBe('sources');
    expect(url.searchParams.get('model')).toBe('wireseal/auto-code');
    expect(setup?.props.target).toBe('_blank');
  } else {
    expect(setup).toBeUndefined();
  }
  expect(probe.find('children', 'raw provider detail')).toBeUndefined();
  expect(probe.find('value', 'draft')).toBeDefined();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
  expect(gateway).toHaveBeenCalledOnce();
});

it('shows a localized timeout when the direct gateway deadline expires', async () => {
  gateway.mockResolvedValue(Response.json({ error: { message: 'raw provider detail' } }, { status: 504 }));
  await submit();
  expect(probe.find('children', getDefaultMessages().extras.connect.testTimeout)).toBeDefined();
  expect(probe.find('children', 'raw provider detail')).toBeUndefined();
  expect(gateway).toHaveBeenCalledOnce();
});

it('respects a date-based Retry-After over the body and never silently replays', async () => {
  vi.useFakeTimers({ now: Date.UTC(2025, 0, 1) });
  gateway.mockResolvedValue(Response.json({ error: { retry_after: 2 } }, {
    status: 429, headers: { 'Retry-After': new Date(Date.now() + 17_000).toUTCString() },
  }));
  await submit();
  expect(probe.find('children', 'Rate limit reached. Retry in 17 s.')).toBeDefined();
  expect(gateway).toHaveBeenCalledOnce();
});

it.each([
  [WIRESEAL_HEADERS.TOOL_SAFETY, 'malformed-json', 'tools'],
  [WIRESEAL_HEADERS.SILENT_SWAP, 'true', 'swap'],
] as const)('rejects a text test with %s=%s', async (header, value, name) => {
  gateway.mockResolvedValue(new Response(completion, { headers: { [header]: value } }));
  await submit();
  expect(successful()).toBe(false);
  expect(probe.find('children', getDefaultMessages().extras.recovery[name])).toBeDefined();
});

it.each(['retired/example', 'wireseal/auto-code,retired/example'])(
  'waits for a selection instead of testing a different route for %s', async model => {
    const draft = crypto.randomUUID();
    await act(async () => { probe.find('type', 'text')!.props.onChange!({ target: { value: draft } }); });
    state.params.set('model', model + ':redact:zdr');
    await probe.render();
    gateway.mockResolvedValue(new Response(completion, { headers: { [WIRESEAL_HEADERS.ZDR_ENFORCED]: 'true' } }));
    await submit();
    expect(gateway.mock.calls.length).toBe(0);
    expect(probe.find('type', 'submit')?.props.disabled).toBe(true);
    expect(probe.find('title', getDefaultMessages().home.getApiKey)?.props.disabled).toBe(true);
    expect(probe.find('children', 'Model not found. Choose another model to continue.')).toBeDefined();
    state.params.set('model', 'wireseal/auto-code:redact:zdr');
    await probe.render();
    expect(probe.find('type', 'text')?.props.value === draft).toBe(true);
    await submit();
    expect(JSON.parse(String(gateway.mock.calls[0]![0].body)).model).toBe('wireseal/auto-code:zdr:redact');
  },
);

it('discloses a chat-only media test and carries the selected privacy flags into it', async () => {
  state.params.set('model', 'wireseal/image:redact:zdr');
  await probe.render();
  const note = probe.find('data-connect-nonchat-smoke-note', 'true')!;
  expect(renderToStaticMarkup(note)).toContain('wireseal/never-stop:zdr:redact');
  gateway.mockResolvedValue(new Response(completion, { headers: { [WIRESEAL_HEADERS.ZDR_ENFORCED]: 'true' } }));
  await submit();
  expect(JSON.parse(String(gateway.mock.calls[0]![0].body)).model).toBe('wireseal/never-stop:zdr:redact');
});

it('hands the complete requested route to the key dialog even for a virtual router', async () => {
  state.params.set('model', 'wireseal/auto-code:redact:ZDR:fast');
  state.params.set('client', 'cursor');
  await probe.render();
  await act(async () => { probe.find('title', getDefaultMessages().home.getApiKey)!.props.onClick!(); });
  expect(state.context.openKeyModal.mock.calls[0]?.[1]).toEqual({
    requireZdr: true, requestedModelId: 'wireseal/auto-code:zdr:fast:redact', client: 'cursor',
  });
});

it('requires a ZDR acknowledgement for a strict browser request', async () => {
  state.params.set('model', 'wireseal/auto-code:ZDR:fast');
  await probe.render();
  gateway.mockResolvedValue(new Response(completion));
  await submit();
  const options = gateway.mock.calls[0]![0];
  expect(JSON.parse(String(options.body)).model).toBe('wireseal/auto-code:zdr:fast');
  expect(new Headers(options.headers).get(WIRESEAL_HEADERS.ZDR_ONLY)).toBe('true');
  expect(successful()).toBe(false);
});

it.each(['none', 'id', 'signature', 'request', 'response', 'privacy', 'model', 'requested header', 'served', 'provider'])(
  'checks a signed receipt against this call, including exact JSON bytes (mismatch %s)',
  async (mismatch) => {
    const pair = await generateEd25519KeyPair();
    const publicKey = await exportPublicJwk(pair.publicKey, 'fixture');
    keys.mockImplementation(async () => Response.json({ keys: [publicKey] }));
    state.params.set('zdr', '1');
    await probe.render();
    gateway.mockImplementation(async ({ body }) => {
      const receiptId = generateReceiptId();
      const receipt = await signReceipt({
        version: '1', receiptId: mismatch === 'id' ? generateReceiptId() : receiptId,
        issuedAt: new Date().toISOString(), keyId: 'fixture',
        modelRequested: mismatch === 'model' ? 'wireseal/auto:zdr' : 'wireseal/auto-code:zdr',
        modelServed: 'qwen/qwen3.8-27b', upstreamProvider: 'groq', upstreamRequestId: null,
        proofTier: 'T3-Attested', quotaSource: 'byok', stream: false,
        requestSha256: await sha256Hex(mismatch === 'request' ? 'other' : String(body)),
        responseSha256: await sha256Hex(mismatch === 'response' ? JSON.stringify(JSON.parse(completion)) : completion),
        promptTokens: 1, completionTokens: 3, ttftMs: 8, latencyMs: 10,
        zdrEnforced: mismatch !== 'privacy', privacyPolicy: 'zdr',
      }, pair.privateKey);
      receipts.mockImplementation(async () => Response.json(receipt));
      return new Response(completion, { headers: {
        [WIRESEAL_HEADERS.RECEIPT_ID]: receiptId,
        [WIRESEAL_HEADERS.SIGNATURE]: mismatch === 'signature' ? 'mismatch' : receipt.signature,
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: mismatch === 'requested header' ? 'other' : receipt.modelRequested,
        [WIRESEAL_HEADERS.MODEL_SERVED]: mismatch === 'served' ? 'other' : receipt.modelServed,
        [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: mismatch === 'provider' ? 'other' : receipt.upstreamProvider,
        [WIRESEAL_HEADERS.ZDR_ENFORCED]: 'true',
      } });
    });
    await submit();
    expect(verified()).toBe(mismatch === 'none');
    expect(successful()).toBe(mismatch === 'none');
    expect(gateway.mock.calls[0]![0].redirect).toBe('manual');
  },
);

it('drops the previous account’s combos even if the next list is unavailable', async () => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  await act(async () => { probe.find('aria-haspopup', 'listbox')!.props.onClick!(); });
  expect(probe.find('children', 'First combo')).toBeDefined();
  state.owner = 'b';
  await probe.render();
  expect(Boolean(probe.find('children', 'First combo'))).toBe(false);
});

it.each(['b', null])('clears direct tester fields and cancels in-flight calls on a transition to %s', async owner => {
  const pending = Promise.withResolvers<Response>();
  gateway.mockReturnValue(pending.promise);
  const fields = () => probe.all().filter(el => el.props.type === 'password');
  const draft = crypto.randomUUID();
  let request: unknown;
  await act(async () => {
    for (const field of fields()) field.props.onChange!({ target: { value: crypto.randomUUID() } });
    probe.find('type', 'text')!.props.onChange!({ target: { value: draft } });
  });
  await act(async () => {
    request = probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} });
  });
  state.owner = owner;
  state.context.lastMintedKey = null;
  await probe.render();
  const aborted = gateway.mock.calls[0]![0].signal?.aborted;
  await act(async () => { pending.resolve(new Response(completion)); await request; });
  expect(aborted).toBe(true);
  expect(fields().some(el => Boolean(el.props.value))).toBe(false);
  expect(probe.find('value', draft)).toBeUndefined();
  expect(probe.find('children', 'hello back')).toBeUndefined();
});

it('releases the test button when resolving the initial session aborts a pending call', async () => {
  await probe.unmount();
  state.sessionPending = true;
  probe = componentProbe(ConnectGuide);
  await probe.render();
  await act(async () => { probe.find('aria-controls', 'connect-tester')!.props.onClick!(); });
  const reply = Promise.withResolvers<Response>();
  gateway.mockReturnValueOnce(reply.promise);
  await act(async () => { probe.find('type', 'text')!.props.onChange!({ target: { value: 'draft' } }); });
  await act(async () => { probe.all().find(el => el.type === 'form')!.props.onSubmit!({ preventDefault() {} }); });
  state.sessionPending = false;
  await probe.render();
  await act(async () => { reply.resolve(new Response(completion)); });
  expect(gateway.mock.calls[0]![0].signal!.aborted).toBe(true);
  expect(probe.find('value', 'draft')).toBeDefined();
  expect(probe.find('children', 'hello back')).toBeUndefined();
  expect(probe.find('type', 'submit')!.props.disabled).toBe(false);
});

it('clears evidence when batched field edits move a delimiter between inputs', async () => {
  const update = (provider: string, prompt: string) => act(async () => {
    const optional = probe.all().find(el => el.props.type === 'password' && !el.props.required);
    optional!.props.onChange!({ target: { value: provider } });
    probe.find('type', 'text')!.props.onChange!({ target: { value: prompt } });
  });
  const source = crypto.randomUUID();
  await update(source, 'one|two');
  gateway.mockResolvedValue(new Response(completion));
  await submit();
  expect(successful()).toBe(true);
  await update(source + '|one', 'two');
  expect(successful()).toBe(false);
  expect(probe.find('children', 'hello back')).toBeUndefined();
});

it('discards late results after the user edits the request', async () => {
  const pending = Promise.withResolvers<Response>();
  gateway.mockReturnValue(pending.promise);
  let request: unknown;
  await act(async () => {
    request = probe.all().find((el) => el.type === 'form')!.props.onSubmit!({ preventDefault() {} });
  });
  await act(async () => { probe.find('type', 'text')!.props.onChange!({ target: { value: 'changed' } }); });
  await act(async () => { pending.resolve(new Response(completion)); await request; });
  expect(gateway.mock.calls[0]![0].signal?.aborted).toBe(true);
  expect(probe.find('children', 'hello back')).toBeUndefined();
});
