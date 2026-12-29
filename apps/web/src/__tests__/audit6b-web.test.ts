// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { user, userObservabilityConfigs, userRoutingPresets } from '@wireseal/db';
import { ALL_MODELS, createEmptyPassiveModelMetrics, type WiresealReceipt } from '@wireseal/shared';
import { PUT as putCombo } from '@/app/api/combos/route';
import { GET as getObs, PATCH as patchObs, POST as postObs } from '@/app/api/observability/route';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ChatComposer, type ChatComposerProps } from '@/components/chat/chat-composer';
import { ChatThreadRail, type ChatThreadRailProps } from '@/components/chat/chat-thread-rail';
import { ChatTurn, type ChatTurnProps } from '@/components/chat/chat-turn';
import { createTestNeon } from '@/lib/__tests__/neon-test-db';
import type { ChatMessage } from '@/lib/chat-db';
import { checkMagicLinkEmailGuard, resetMagicLinkGuardForTests } from '@/lib/email-guard';
import { en } from '@/lib/i18n/locales/en';
import {
  findReceiptById,
  getWiresealDirectoryData,
  KV_MODELS_STATUS_KEY,
  KV_QUARANTINE_INCIDENTS_KEY,
  loadQuarantineIncidents,
  resetWiresealDirectoryCacheForTests,
} from '@/lib/wireseal-data';

const { getDb, getEnv, readVar, getActor } = vi.hoisted(() => ({
  getDb: vi.fn(), getEnv: vi.fn(), readVar: vi.fn(), getActor: vi.fn(),
}));
vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(), createNeonHttpDb: getDb,
}));
vi.mock('@/lib/runtime-env', () => ({
  getCloudflareEnv: getEnv, getCloudflareExecutionContext: async () => null, readRuntimeEnvVar: readVar,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/credentials-store', () => ({ resolveCredentialActor: getActor, readRuntimeEnvVar: readVar }));
vi.mock('@/lib/csrf', () => ({ checkCookieMutationCsrf: async () => null }));

const chat = vi.hoisted(() => ({
  listMessages: vi.fn(), putAttachment: vi.fn(), stream: vi.fn(), imagine: vi.fn(),
  zdrOnly: false,
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({
    directory: { models: [], offlineProviders: [] }, apiBaseUrl: 'https://api.example.org',
    lastMintedKey: 'test-key', modelCount: 0, zdrOnly: chat.zdrOnly,
  }),
}));
vi.mock('@/lib/auth-client', () => ({ useSession: () => ({ data: null, isPending: false }) }));
vi.mock('@/hooks/use-account-quotas', () => ({
  syncAccountQuotaSessionUser: vi.fn(), invalidateAccountQuotas: vi.fn(),
  useAccountQuotas: () => ({ snapshot: { offlineProviders: [] }, nowMs: 1 }),
}));
vi.mock('@/lib/chat-db', async (original) => ({
  ...await original<typeof import('@/lib/chat-db')>(),
  listThreads: async () => [], listMessages: chat.listMessages, putAttachment: chat.putAttachment,
  putThread: async () => {}, putMessage: async () => {},
}));
vi.mock('@/lib/chat-stream', async (original) => ({
  ...await original<typeof import('@/lib/chat-stream')>(),
  streamWiresealChat: chat.stream, generateWiresealImage: chat.imagine,
}));

const model = ALL_MODELS[0]!;
const databaseUrl = 'postgres://unit-test.invalid/wireseal';
const purge = vi.fn(async () => {});

beforeEach(() => {
  getActor.mockResolvedValue({ userId: 'owner', isDemo: false });
  getEnv.mockResolvedValue({ GATEWAY_KV: { delete: purge } });
  readVar.mockImplementation(async (name: string) => name === 'DATABASE_URL' ? databaseUrl : undefined);
});

afterEach(() => {
  resetWiresealDirectoryCacheForTests();
  resetMagicLinkGuardForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function request(path: string, method: string, body: unknown) {
  return new Request(`https://wireseal.dev/api/${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('#33 and #34 – PostgreSQL mutations and signup accounting', () => {
  let store: Awaited<ReturnType<typeof createTestNeon>>;
  beforeAll(async () => {
    store = await createTestNeon();
    // Simulate a row disappearing after the combo preflight, and server-side normalization.
    await store.pg.exec(`
      CREATE FUNCTION before_edit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.name = 'skip' THEN RETURN NULL; END IF;
        NEW.name := upper(NEW.name);
        RETURN NEW;
      END $$;
      CREATE TRIGGER edit BEFORE UPDATE ON user_routing_presets
        FOR EACH ROW EXECUTE FUNCTION before_edit();
      CREATE TRIGGER edit BEFORE UPDATE ON user_observability_configs
        FOR EACH ROW EXECUTE FUNCTION before_edit();
    `);
  }, 30_000);
  afterAll(async () => { await store.pg.close(); });
  beforeEach(async () => {
    await store.reset();
    getDb.mockReturnValue(store.db);
    await store.db.insert(user).values({ id: 'owner', email: 'owner@example.org', name: 'Owner' });
  });

  it('#33 returns the saved combo, or 404 without a cache purge if the update missed', async () => {
    const steps = [{ modelId: model.id }];
    const combo = { id: 'cmb_test', slug: 'test', name: 'initial' };
    await store.db.insert(userRoutingPresets).values({ ...combo, userId: 'owner', stepsJson: '[]' });
    const update = (name: string) => putCombo(request('combos', 'PUT', { ...combo, name, steps, zdrOnly: true }));
    getActor.mockResolvedValueOnce({ userId: 'someone-else', isDemo: false });
    expect((await update('foreign')).status).toBe(404);
    const skipped = await update('skip');
    expect(skipped.status).toBe(404);
    expect(await skipped.json()).toMatchObject({ code: 'not_found' });
    expect(purge).not.toHaveBeenCalled();

    const saved = await update('edited');
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      combo: { ...combo, name: 'EDITED', steps, zdrOnly: true }, kvPurged: true,
    });
    expect(purge).toHaveBeenCalledExactlyOnceWith('combos:v1:owner');
  });

  it('#33 scopes observability updates to the owner and returns only persisted public fields', async () => {
    await store.db.insert(userObservabilityConfigs).values({
      id: 'obs_test', userId: 'owner', name: 'initial', targetType: 'otlp',
      endpointHint: 'https://example.org', endpointCiphertext: 'private', endpointIv: 'iv',
      endpointAuthTag: 'tag', secretCiphertext: 'private', eventsJson: '["trace"]',
    });
    const update = (name: string) => patchObs(request('observability', 'PATCH', {
      id: 'obs_test', name, enabled: false, events: ['silent_swap'],
    }));
    getActor.mockResolvedValueOnce({ userId: 'someone-else', isDemo: false });
    const foreign = await update('foreign');
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toMatchObject({ code: 'not_found' });
    expect((await update('skip')).status).toBe(404);
    expect(purge).not.toHaveBeenCalled();

    const saved = await update('edited');
    expect(saved.status).toBe(200);
    const body = await saved.json();
    expect(body).toMatchObject({
      ok: true, config: { id: 'obs_test', name: 'EDITED', enabled: false, events: ['silent_swap'], hasSecret: true },
    });
    expect(JSON.stringify(body)).not.toContain('private');
    const listed = await getObs(new Request('https://wireseal.dev/api/observability'));
    expect(await listed.json()).toEqual({ configs: [body.config] });
    expect(purge).toHaveBeenCalledExactlyOnceWith('obs:v1:owner');
  });

  it('#34 excludes old accounts and counts each new user once on a shared IP', async () => {
    await store.pg.exec(`
      CREATE TABLE public.session (user_id text, ip_address text, created_at timestamptz DEFAULT now());
      INSERT INTO public."user" (id, name, email, created_at)
        SELECT 'user' || i, 'Test', i || '@gmail.com', now() - interval '30 days'
        FROM generate_series(1, 5) AS i;
      INSERT INTO public.session (user_id, ip_address)
        SELECT id, '192.0.2.1' FROM public."user" WHERE id <> 'owner';
      INSERT INTO public.session (user_id, ip_address) VALUES ('user1', '192.0.2.1');
    `);
    const check = (email: string) => checkMagicLinkEmailGuard({ email, databaseUrl, clientIp: '192.0.2.1' });
    expect(await check('new@gmail.com')).toEqual({ ok: true });
    await store.pg.exec(`UPDATE public."user" SET created_at = now() WHERE id IN ('user1','user2','user3','user4')`);
    expect(await check('another@gmail.com')).toEqual({ ok: true });
    await store.pg.exec(`UPDATE public."user" SET created_at = now() WHERE id = 'user5'`);
    expect(await check('next@gmail.com')).toMatchObject({ ok: false, status: 429, code: 'ip_signup_rate_limited' });
    expect(await check('1@gmail.com')).toEqual({ ok: true });
  });
});

describe('#12 – Langfuse ingestion acknowledgements', () => {
  async function ping(status: number, reply: (eventId: string, bodyId: string) => unknown) {
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      const event = JSON.parse(String(init.body)).batch[0];
      const body = reply(event.id, event.body.id);
      return typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status });
    });
    vi.stubGlobal('fetch', send);
    const res = await postObs(request('observability', 'POST', {
      action: 'test', targetType: 'langfuse', endpointUrl: 'https://cloud.langfuse.com/api/public/ingestion',
    }));
    expect(res.status).toBe(200);
    expect(send.mock.calls[0]?.[1].redirect).toBe('manual');
    return res.json();
  }

  it.each([207, 200])('requires the batch event ID and prioritizes errors on HTTP %i', async (status) => {
    getActor.mockResolvedValue({ userId: 'ping-' + status, isDemo: false });
    expect(await ping(status, (id) => ({
      successes: [{ id }], errors: [{ id, status: 400, message: 'Invalid timestamp' }],
    }))).toMatchObject({ ok: false, status, error: expect.stringContaining('Invalid timestamp') });
    expect(await ping(status, (_, bodyId) => ({
      successes: [{ id: bodyId }], errors: [],
    }))).toMatchObject({ ok: false, status, error: expect.any(String) });
    expect(await ping(status, (id) => ({
      successes: [{ id, status: 201 }], errors: [{ id: 'unrelated' }],
    }))).toEqual({ ok: true, status });
  });

  it('fails closed on unreadable or empty acknowledgements', async () => {
    expect(await ping(207, () => 'invalid JSON')).toMatchObject({ ok: false, status: 207, error: expect.any(String) });
    expect(await ping(200, () => ({}))).toMatchObject({ ok: false, status: 200, error: expect.any(String) });
  });
});

const older: WiresealReceipt = {
  version: '1', receiptId: 'rcpt_aaaaaaaaaaaaaaaa', issuedAt: '2025-01-01T10:00:00Z',
  modelServed: model.id, modelRequested: model.id, upstreamProvider: model.routes[0]!.provider,
  upstreamRequestId: null, proofTier: 'T3-Attested', quotaSource: 'byok', stream: false,
  requestSha256: 'a'.repeat(64), responseSha256: 'b'.repeat(64), promptTokens: null,
  completionTokens: null, ttftMs: null, latencyMs: null, keyId: 'test', signature: 'fixture',
};
const newer = { ...older, receiptId: 'rcpt_bbbbbbbbbbbbbbbb', issuedAt: '2025-01-01T08:30:00-02:00' };

function d1(recent: WiresealReceipt, referenced?: WiresealReceipt) {
  const row = (receipt: WiresealReceipt) => ({
    receipt_id: receipt.receiptId, receipt_json: JSON.stringify(receipt), merkle_index: null, merkle_root: null,
  });
  return {
    prepare: (sql: string) => ({
      bind() { return this; },
      first: async () => sql.includes('receipt_id = ?') ? row(recent) : null,
      all: async () => ({
        success: true,
        results: sql.includes('LIMIT 60') ? [row(recent)]
          : sql.includes('receipt_id IN') && referenced ? [row(referenced)] : [],
      }),
    }),
  };
}

describe('#1 and #32 – receipt identity', () => {
  it.each([true, false])('bounds stalled D1 reads and skips the gateway on cancellation (%s)', async (cancelled) => {
    vi.useFakeTimers();
    try {
      const first = vi.fn(() => new Promise<never>(() => {}));
      getEnv.mockResolvedValue({ RECEIPTS_D1: {
        prepare: () => ({ bind() { return this; }, first }),
      } });
      const gateway = vi.fn(async () => Response.json(older));
      vi.stubGlobal('fetch', gateway);
      const controller = new AbortController();
      const pending = findReceiptById(older.receiptId, controller.signal);
      await vi.advanceTimersByTimeAsync(1);
      expect(first).toHaveBeenCalledOnce();
      if (cancelled) controller.abort();
      await vi.advanceTimersByTimeAsync(cancelled ? 1 : 1_500);
      expect(await Promise.race([pending, Promise.resolve('stalled')])).toEqual(cancelled ? null : older);
      expect(gateway).toHaveBeenCalledTimes(cancelled ? 0 : 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('#1 rejects a different ID from both sources and accepts a matching fallback after trimming', async () => {
    getEnv.mockResolvedValue({ RECEIPTS_D1: d1(newer) });
    const gateway = vi.fn()
      .mockResolvedValueOnce(Response.json(newer))
      .mockResolvedValueOnce(Response.json(older));
    vi.stubGlobal('fetch', gateway);
    expect(await findReceiptById(older.receiptId)).toBeNull();
    expect(await findReceiptById(`  ${older.receiptId} `)).toEqual(older);
    expect(await findReceiptById(` ${newer.receiptId} `)).toEqual(newer);
    expect(gateway).toHaveBeenCalledTimes(2);
    expect(gateway).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp('/v1/receipts/' + older.receiptId + '$')),
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  async function directoryEntry(snapshot: WiresealReceipt, recent?: WiresealReceipt, referenced?: WiresealReceipt) {
    const status = {
      modelId: model.id, activeProvider: model.routes[0]!.provider, liveAvailable: true,
      verificationState: 'traffic-observed', trustScore: null, quantization: null,
      passive: createEmptyPassiveModelMetrics(), latestReceiptId: snapshot.receiptId,
      latestReceiptAt: snapshot.issuedAt,
    };
    readVar.mockImplementation(async (name: string) =>
      name === 'WIRESEAL_OFFLINE_DEMO' && recent ? 'true' : undefined);
    getEnv.mockResolvedValue({
      RECEIPTS_D1: recent ? d1(recent, referenced) : undefined,
      GATEWAY_KV: { get: async (key: string) => key === KV_MODELS_STATUS_KEY
        ? JSON.stringify({ [model.id]: status }) : null },
    });
    const data = await getWiresealDirectoryData();
    expect(data.source).toBe('kv-snapshot');
    return data.models.find((m) => m.id === model.id);
  }

  it('#32 uses the latest D1 receipt even with a stale KV pointer', async () => {
    expect(await directoryEntry(older, newer)).toMatchObject({
      latestReceiptId: newer.receiptId, latestReceiptAt: newer.issuedAt, latestReceipt: newer,
    });
  });

  it('#32 resolves a newer KV pointer even when D1 has an older recent receipt', async () => {
    expect(await directoryEntry(newer, older, newer)).toMatchObject({
      latestReceiptId: newer.receiptId, latestReceiptAt: newer.issuedAt, latestReceipt: newer,
    });
  });

  it('#32 uses the actual issue time when KV makes an old receipt look newer', async () => {
    const snapshot = { ...older, issuedAt: '2025-01-01T11:00:00Z' };
    expect(await directoryEntry(snapshot, newer, older)).toMatchObject({
      latestReceiptId: newer.receiptId, latestReceiptAt: newer.issuedAt, latestReceipt: newer,
    });
  });

  it('#32 keeps newer metadata without embedding a stale or unrelated body', async () => {
    expect(await directoryEntry(newer, older, { ...newer, modelServed: 'other' })).toMatchObject({
      latestReceiptId: newer.receiptId, latestReceiptAt: newer.issuedAt, latestReceipt: null,
    });
  });

  it('#32 rejects the wrong receipt from the gateway directory fallback', async () => {
    const gateway = vi.fn(async (url: string) =>
      Response.json(url.includes('/v1/receipts/') ? newer : {}));
    vi.stubGlobal('fetch', gateway);
    expect(await directoryEntry(older)).toMatchObject({
      latestReceiptId: older.receiptId, latestReceiptAt: older.issuedAt, latestReceipt: null,
    });
    expect(gateway).toHaveBeenCalledWith(
      expect.stringContaining('/v1/receipts/' + older.receiptId), expect.anything(),
    );
  });
});

it('#40 fills KV with a bounded page independent of the first caller’s limit', async () => {
  const rows = [1, 2, 3].map((id) => ({
    id, modelId: model.id, upstreamProvider: model.routes[0]!.provider,
    action: 'quarantined', reason: 'drift', createdAt: new Date(Date.now() - id * 1000),
  }));
  const findMany = vi.fn(({ limit }: { limit: number }) => ({ execute: async () => rows.slice(0, limit) }));
  getDb.mockReturnValue({ query: { modelQuarantineEvents: { findMany } } });
  const cache = new Map<string, string>();
  const kv = {
    get: async (key: string) => cache.get(key) ?? null,
    put: async (key: string, value: string) => { cache.set(key, value); },
  };
  const first = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 1);
  const second = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 3);
  expect(first).toHaveLength(1);
  expect(second).toHaveLength(3);
  expect(second[0]).toEqual(first[0]);
  expect(JSON.parse(cache.get(KV_QUARANTINE_INCIDENTS_KEY)!)).toEqual(second);
  expect(findMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ limit: 50 }));
});

describe('Chat workspace handlers', () => {
  let root: Root;
  let tree: ReactElement;

  // Run the workspace hooks and effects with React. Capture its child props so
  // these Node tests can drive the real handlers without mounting browser widgets.
  function WorkspaceProbe() {
    tree = ChatWorkspace();
    return null;
  }

  function elements(node: ReactNode): ReactElement<{ children?: ReactNode }>[] {
    const result: ReactElement<{ children?: ReactNode }>[] = [];
    Children.forEach(node, (child) => {
      if (isValidElement<{ children?: ReactNode }>(child)) {
        result.push(child, ...elements(child.props.children));
      }
    });
    return result;
  }

  const composer = () => elements(tree).find((el) => el.type === ChatComposer)!.props as ChatComposerProps;
  const rail = () => elements(tree).find((el) => el.type === ChatThreadRail)!.props as ChatThreadRailProps;
  const turns = () => elements(tree).filter((el) => el.type === ChatTurn)
    .map((el) => (el.props as ChatTurnProps).message.content);
  const select = (id: string) => act(async () => rail().onSelectThread(id));
  const type = (value: string) => act(async () => composer().onChange(value));
  const submit = () => act(async () => composer().onSubmit());

  function click(label: string) {
    const button = elements(tree).find((el) => el.type === 'button' && (
      el.props.children === label || elements(el).some((item) => item.props.children === label)
    ));
    expect(button, label).toBeDefined();
    return act(async () => (button!.props as { onClick: () => void }).onClick());
  }

  async function mount(zdrOnly = false) {
    chat.zdrOnly = zdrOnly;
    chat.listMessages.mockReset().mockResolvedValue([]);
    chat.stream.mockResolvedValue({ content: 'reply', citations: [], meta: {} });
    chat.imagine.mockResolvedValue({ blob: null, meta: {} });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const doc = Object.assign(new EventTarget(), { getElementById: () => null, activeElement: null });
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', { document: doc, HTMLIFrameElement: class {} });
    const host = Object.assign(new EventTarget(), { nodeType: 11, ownerDocument: doc });
    root = createRoot(host as unknown as DocumentFragment);
    await act(async () => root.render(createElement(WorkspaceProbe)));
  }

  afterEach(async () => { await act(async () => root.unmount()); });

  it.each([true, false])('#4 requires a separate opt-out and Send for an online starter (persisted ZDR %s)', async (persisted) => {
    await mount(persisted);
    if (!persisted) await act(async () => composer().onToggleModifier('zdr'));
    await click(en.chat.starterOnline);
    expect(composer().modifiers).toMatchObject({ zdr: true, online: false });
    expect(composer().value).toBe(en.chat.starterOnline);
    expect(elements(tree).some((el) => el.props.children === en.chat.zdrOnlineConflict)).toBe(true);
    expect(chat.stream).not.toHaveBeenCalled();
    await click(en.getKeyModal.zdrRelaxBtn);
    expect(chat.stream).not.toHaveBeenCalled();
    await submit();
    expect(chat.stream).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      modifiers: expect.objectContaining({ zdr: false, online: true }),
      messages: [{ role: 'user', content: en.chat.starterOnline }],
    }));
  });

  it('#4 still submits compatible starters with ZDR enabled', async () => {
    await mount();
    await act(async () => composer().onToggleModifier('zdr'));
    await click(en.chat.starterCode);
    expect(chat.stream.mock.calls[0]?.[0].modifiers).toMatchObject({ zdr: true, online: false });
  });

  it('#4 keeps a hydrated ZDR preference on when web search is requested from the composer', async () => {
    await mount();
    chat.zdrOnly = true;
    await act(async () => root.render(createElement(WorkspaceProbe)));
    await act(async () => composer().onToggleModifier('online'));
    expect(composer().modifiers).toMatchObject({ zdr: true, online: false });
    await type('private');
    await submit();
    expect(chat.stream.mock.calls[0]?.[0].modifiers).toMatchObject({ zdr: true, online: false });
  });

  const history = (threadId: string, content: string): ChatMessage[] => [
    { id: 'msg_' + threadId, threadId, role: 'user', content, createdAt: 1 },
  ];

  it('#5 blocks sends until the selected history loads and ignores earlier visits to the same ID', async () => {
    await mount();
    const firstB = Promise.withResolvers<ChatMessage[]>();
    const secondA = Promise.withResolvers<ChatMessage[]>();
    const secondB = Promise.withResolvers<ChatMessage[]>();
    chat.listMessages.mockResolvedValueOnce(history('a', 'private A'))
      .mockReturnValueOnce(firstB.promise)
      .mockReturnValueOnce(secondA.promise)
      .mockReturnValueOnce(secondB.promise);
    await select('a');
    expect(turns()).toEqual(['private A']);
    await select('b');
    expect(turns()).toEqual([]);
    expect(composer().disabled).toBe(true);
    await type('too early');
    await submit();
    expect(chat.stream).not.toHaveBeenCalled();
    await select('a');
    await select('b');
    await act(async () => firstB.resolve(history('b', 'superseded B')));
    expect(composer().disabled).toBe(true);
    expect(turns()).toEqual([]);
    await act(async () => secondB.resolve(history('b', 'current B')));
    await act(async () => secondA.resolve(history('a', 'late A')));
    expect(turns()).toEqual(['current B']);
    expect(composer().disabled).toBeFalsy();
    await type('follow up');
    await submit();
    expect(chat.stream).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      threadId: 'b', messages: [
        { role: 'user', content: 'current B' }, { role: 'user', content: 'follow up' },
      ],
    }));
  });

  it('#5 keeps submission blocked after a failed read and allows a retry', async () => {
    await mount();
    chat.listMessages.mockRejectedValueOnce(new Error('Read failed')).mockResolvedValueOnce(history('a', 'restored'));
    await select('a');
    await type('draft');
    await submit();
    expect(chat.stream).not.toHaveBeenCalled();
    expect(composer().disabled).toBe(true);
    await click('Couldn’t load this chat. Try again');
    expect(turns()).toEqual(['restored']);
    expect(composer().value).toBe('draft');
    expect(composer().disabled).toBeFalsy();
  });

  it('#5 ignores an outstanding history read after New Chat and keeps the new conversation usable', async () => {
    await mount();
    const pending = Promise.withResolvers<ChatMessage[]>();
    chat.listMessages.mockReturnValueOnce(pending.promise);
    await select('a');
    await act(async () => rail().onNewChat());
    await type('new message');
    await submit();
    await act(async () => pending.resolve(history('a', 'late A')));
    expect(turns()).toEqual(['new message', 'reply']);
    await type('another');
    await submit();
    expect(chat.stream.mock.calls[1]?.[0].messages).toEqual([
      { role: 'user', content: 'new message' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'another' },
    ]);
  });

  it.each(['new', 'switch', 'empty'])('#9 clears drafts and rejects late image processing on %s', async (action) => {
    await mount();
    if (action !== 'empty') await select('a');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const image = {
      blob: new Blob(['private']), dataUrl: 'data:image/png;base64,QQ==', previewUrl: 'blob:one',
      mimeType: 'image/png', name: 'private.png', width: 1, height: 1, mode: 'vision' as const,
    };
    const attach = composer().onAttachmentChange;
    await act(async () => attach(image));
    await type('draft A');
    if (action === 'switch') await select('b');
    else await act(async () => rail().onNewChat());
    expect(composer().attachment).toBeNull();
    expect(composer().value).toBe('');
    expect(revoke).toHaveBeenCalledWith(image.previewUrl);
    await act(async () => attach({ ...image, previewUrl: 'blob:late' }));
    expect(revoke).toHaveBeenCalledWith('blob:late');
    expect(composer().attachment).toBeNull();
    await type('text only');
    await submit();
    expect(chat.putAttachment).not.toHaveBeenCalled();
    expect(chat.stream.mock.calls[0]?.[0].messages).toEqual([{ role: 'user', content: 'text only' }]);
  });

  it('#41 preserves lines, blank lines and indentation in the image generation prompt', async () => {
    await mount();
    await type('  /IMAGINE red\nand green\n\n  with blue  ');
    await submit();
    expect(chat.imagine).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      prompt: 'red\nand green\n\n  with blue',
    }));
    expect(chat.stream).not.toHaveBeenCalled();
  });
});
