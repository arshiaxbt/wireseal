// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ALL_MODELS, ZERO_SIGNUP_CLOUD_PROVIDER_SET, type WiresealModel } from '@wireseal/shared/models';
import { createEmptyAccountQuotaSnapshot, type AccountQuotaSnapshot } from '@/lib/model-quota';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ChatComposer, type ChatComposerProps } from '@/components/chat/chat-composer';
import { componentProbe } from './component-probe';
import { en } from '@/lib/i18n/locales/en';

const chat = vi.hoisted(() => ({
  params: new URLSearchParams(),
  models: [] as Array<{ model: WiresealModel }>,
  snapshot: null as AccountQuotaSnapshot | null,
  owner: null as string | null, pending: false, initial: '',
  stream: vi.fn(), image: vi.fn(), clear: vi.fn(), ocr: vi.fn(),
  openKeyModal: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => chat.params }));
vi.mock('@/components/app-providers', async () => {
  const { useState } = await import('react');
  return {
    useWireseal: () => {
      const [current, setCurrent] = useState<string | null>(chat.initial);
      return {
        directory: { models: chat.models, offlineProviders: [] }, apiBaseUrl: 'https://gateway.test',
        lastMintedKey: current, setLastMintedKey: (next: string | null) => {
          if (next === null) chat.clear();
          setCurrent(next);
        },
        modelCount: 0, zdrOnly: false, openKeyModal: chat.openKeyModal,
      };
    },
  };
});
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: chat.owner ? { user: { id: chat.owner } } : null, isPending: chat.pending }),
}));
vi.mock('@/hooks/use-account-quotas', () => ({
  syncAccountQuotaSessionUser: vi.fn(), invalidateAccountQuotas: vi.fn(),
  useAccountQuotas: () => ({ snapshot: chat.snapshot, nowMs: 1 }),
}));
vi.mock('@/lib/chat-db', async (original) => ({
  ...await original<typeof import('@/lib/chat-db')>(),
  listThreads: async () => [], listMessages: async () => [], putAttachment: async () => {},
  putThread: async () => {}, putMessage: async () => {},
}));
vi.mock('@/lib/chat-stream', async (original) => ({
  ...await original<typeof import('@/lib/chat-stream')>(),
  streamWiresealChat: chat.stream, generateWiresealImage: chat.image, runWiresealOcr: chat.ocr,
}));

const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
const network = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ combos: [] }));
let probe: ReturnType<typeof componentProbe>;
let inspectCommit: (() => void) | undefined;
const composer = () => probe.all().find((el) => el.type === ChatComposer)!.props as unknown as ChatComposerProps;
const setInput = (text: string) => act(async () => composer().onChange(text));
const send = () => act(async () => composer().onSubmit());
const editKey = (value: string) => act(async () => {
  probe.find('type', 'password')!.props.onChange!({ target: { value } });
});
const telemetry = () => network.mock.calls.filter(([url]) => url.endsWith('/telemetry')).length;

beforeEach(() => {
  chat.params = new URLSearchParams();
  chat.models = [];
  chat.snapshot = createEmptyAccountQuotaSnapshot(1);
  chat.initial = crypto.randomUUID();
  chat.owner = null;
  chat.pending = false;
  chat.stream.mockResolvedValue({ content: 'reply', meta: {}, citations: [] });
  chat.image.mockResolvedValue({ blob: null, meta: {} });
  chat.ocr.mockResolvedValue({ text: 'extracted', meta: {} });
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  inspectCommit = undefined;
  probe = componentProbe(ChatWorkspace, () => inspectCommit?.());
  Object.assign(window, { sessionStorage: storage, requestAnimationFrame, cancelAnimationFrame });
});

afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  storage.getItem.mockReset();
});

it('does not send or remember an upstream key in the Wireseal field, and preserves the draft', async () => {
  await probe.render();
  await editKey('gsk_' + crypto.randomUUID());
  expect(probe.find('children', en.chat.providerKeyWarning)).toBeDefined();
  const toggle = probe.all().find(({ type, props }) => type === 'input' && props.type === 'checkbox');
  await act(async () => { (toggle!.props.onChange as (e: unknown) => void)({ target: { checked: true } }); });
  await setInput('keep my draft');
  await send();
  expect(chat.stream.mock.calls.length).toBe(0);
  expect(composer().value).toBe('keep my draft');
  expect(storage.setItem.mock.calls.length).toBe(0);
});

it.each([
  ['never-stop', 'neverStop'], ['online', 'online'], ['compact', 'compact'], ['cache', 'cache'],
] as const)('shows and removes a linked :%s option before dispatch', async (suffix, key) => {
  const base = ALL_MODELS.find((m) => m.id.endsWith(':free'))!.id;
  chat.params.set('model', base + ':' + suffix.toUpperCase() + ':fast');
  await probe.render();
  expect(composer().modifiers[key]).toBe(true);
  await act(async () => composer().onToggleModifier(key));
  expect(composer().modifiers[key]).toBe(false);
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls[0]?.[0].model).toBe(base + ':fast');
});

it('retains explicit Never-Stop intent when opening a concrete model from a link', async () => {
  const base = ALL_MODELS.find((m) => m.id.endsWith(':free'))!.id;
  Object.assign(window, { localStorage: {
    getItem: (name: string) => name === 'wireseal:routing-prefs:v1' ? JSON.stringify({ neverStop: false }) : null,
  } });
  chat.params.set('model', base + ':never-stop:fast');
  await probe.render();
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls[0]?.[0].modifiers.neverStop).toBe(true);
});

it.each([true, false])('keeps strict requests free of hidden online suffixes (linked ZDR=%s)', async (strict) => {
  const base = 'wireseal/auto-code:ONLINE,wireseal/fast:online:redact';
  chat.params.set('model', base + (strict ? ':zdr' : ''));
  await probe.render();
  if (!strict) await act(async () => composer().onToggleModifier('zdr'));
  expect(composer().modifiers).toMatchObject({ online: false, zdr: true, redact: true });
  await setInput('hello');
  await send();
  const request = chat.stream.mock.calls[0]?.[0];
  expect(request.modifiers.zdr).toBe(true);
  expect(request.model).toBe('wireseal/auto-code,wireseal/fast:redact' + (strict ? ':zdr' : ''));
});

it('keeps the active keyboard option on quota refresh', async () => {
  await probe.render();
  await act(async () => { probe.find('aria-haspopup', 'dialog')!.props.onClick!(); });
  const keyDown = probe.find('role', 'combobox')!.props.onKeyDown as (event: unknown) => void;
  await act(async () => { keyDown({ key: 'ArrowDown', preventDefault() {} }); });
  expect(probe.find('role', 'combobox')!.props['aria-activedescendant']).toBe('chat-model-opt-1');
  chat.snapshot = createEmptyAccountQuotaSnapshot(2);
  await probe.render();
  expect(probe.find('role', 'combobox')!.props['aria-activedescendant']).toBe('chat-model-opt-1');
});

it('carries the strict model into provider setup when no personal route is ready', async () => {
  const model = ALL_MODELS.find((m) =>
    m.routes.some((r) => r.privacyPolicy === 'zdr') &&
    !m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)))!;
  chat.models = [{ model }];
  chat.params.set('model', model.id + ':zdr');
  await probe.render();
  const link = probe.all().find(({ props }) => String(props.href).includes('tab=sources'))!;
  const target = new URL(String(link.props.href), 'https://wireseal.test');
  expect(target.searchParams.get('zdr')).toBe('1');
  expect(target.searchParams.get('model')).toBe(model.id + ':zdr');
});

it('selects the correct picker row for a model link with modifiers and keeps them on reselection', async () => {
  const id = 'wireseal/auto-code:ZDR:fast:redact';
  chat.params.set('model', id);
  await probe.render();
  await act(async () => { probe.find('aria-haspopup', 'dialog')!.props.onClick!(); });
  const selected = probe.find('aria-selected', true);
  expect(selected?.props.id).toBe('chat-model-opt-1');
  expect(probe.find('aria-activedescendant', 'chat-model-opt-1')).toBeDefined();
  await act(async () => { selected!.props.onClick!(); });
  expect(composer().modifiers).toMatchObject({ zdr: true, redact: true });
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls[0]?.[0].model).toBe(id);
});

it('carries effective privacy into a new picker choice without locking the next model', async () => {
  chat.params.set('model', 'wireseal/auto-code:zdr:redact');
  await probe.render();
  await act(async () => { probe.find('id', 'chat-model-opt-0')!.props.onClick!(); });
  expect(composer().modifiers).toMatchObject({ zdr: true, redact: true });
  expect(composer().lockedModifiers).toMatchObject({ zdr: false, redact: false });
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls[0]?.[0].modifiers).toMatchObject({ zdr: true, redact: true });
});

it('shows the cooldown for a concrete :free model with a linked routing modifier', async () => {
  const model = ALL_MODELS.find((m) =>
    m.id.endsWith(':free') && m.routes.some((r) => r.provider === 'openrouter') &&
    !m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)))!;
  chat.models = [{ model }];
  chat.snapshot = {
    ...createEmptyAccountQuotaSnapshot(1),
    signedIn: true, credentialCounts: { openrouter: 1 },
    activeCooldowns: [{ provider: 'openrouter', keyLabel: 'primary', cooldownUntilMs: 20_001, remainingSeconds: 20, reason: 'rate_limit' }],
  };
  chat.params.set('model', model.id + ':fast');
  await probe.render();
  expect(composer().activeModelCooldownLabel).toContain('429 · 20s');
});

it('keeps a strict selection when the user requests a key from chat', async () => {
  chat.params.set('model', 'wireseal/auto-code:ZDR:fast');
  chat.initial = '';
  await probe.render();
  await act(async () => composer().onToggleModifier('redact'));
  await act(async () => { probe.button(en.chat.keyNeeded)!.props.onClick!(); });
  await act(async () => { probe.button(en.chat.getFreeKey)!.props.onClick!(); });
  expect(chat.openKeyModal.mock.calls[0]?.[1]).toEqual({
    requireZdr: true, requestedModelId: 'wireseal/auto-code:ZDR:fast:redact',
  });
});

it('does not silently restore a key the user erased from the input', async () => {
  await probe.render();
  await editKey('');
  await setInput('draft');
  await send();
  expect(chat.stream.mock.calls.length).toBe(0);
  expect(composer().value).toBe('draft');
});

it('waits for the session before using an automatically supplied RAM key', async () => {
  chat.pending = true;
  await probe.render();
  await setInput('draft');
  await send();
  expect(chat.stream.mock.calls.length).toBe(0);
  expect(composer().value).toBe('draft');
  chat.pending = false;
  chat.owner = 'a';
  await probe.render();
  await send();
  expect(chat.stream.mock.calls[0]?.[0].apiKey === chat.initial).toBe(true);
});

it('holds starters and Send until the tab key is restored, without losing the draft', async () => {
  chat.initial = '';
  chat.pending = true;
  storage.getItem.mockReturnValue(crypto.randomUUID());
  await probe.render();
  await setInput('draft');
  expect(probe.button(en.chat.starterCode)!.props.disabled).toBe(true);
  expect(composer().disabled).toBe(true);

  chat.pending = false;
  await probe.render();
  expect(composer().value).toBe('draft');
  expect(composer().disabled).toBe(false);
  const starter = probe.button(en.chat.starterCode)!;
  expect(starter.props.disabled).toBe(false);
  await act(async () => starter.props.onClick!());
  expect(chat.stream).toHaveBeenCalledTimes(1);
});

it('waits for the initial session before clearing a remembered tab key', async () => {
  chat.initial = '';
  chat.pending = true;
  storage.getItem.mockReturnValue(crypto.randomUUID());
  await probe.render();
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls.length).toBe(0);
  expect(composer().value).toBe('hello');
  chat.pending = false;
  chat.owner = 'a';
  await probe.render();
  await setInput('hello');
  await send();
  expect(chat.stream).toHaveBeenCalledTimes(1);
});

it.each(['a', 'b', null])('binds a remembered key to its account across a chat remount as %s', async owner => {
  chat.owner = 'a';
  await probe.render();
  const toggle = probe.find('type', 'checkbox')!;
  await act(async () => { (toggle.props.onChange as (e: unknown) => void)({ target: { checked: true } }); });
  await vi.waitFor(() => {
    expect(storage.setItem).toHaveBeenCalled();
  });
  const saved = new Map(storage.setItem.mock.calls.map(([k, v]) => [k, v]));
  // Verify stored sessionStorage envelope is AES-GCM encrypted (never cleartext API key)
  expect([...saved.values()].every((v) => !v.includes(chat.initial))).toBe(true);
  await probe.unmount();
  chat.initial = '';
  chat.owner = owner;
  storage.getItem.mockImplementation(key => saved.get(key) ?? null);
  storage.removeItem.mockClear();
  probe = componentProbe(ChatWorkspace);
  Object.assign(window, { sessionStorage: storage, requestAnimationFrame, cancelAnimationFrame });
  await probe.render();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
    if (owner === 'a') {
      expect(Boolean(probe.find('type', 'password')?.props.value)).toBe(true);
    } else {
      expect(storage.removeItem).toHaveBeenCalled();
    }
  });
  await setInput('next');
  await send();
  expect(chat.stream.mock.calls.length).toBe(owner === 'a' ? 1 : 0);
  if (owner !== 'a') expect(storage.removeItem).toHaveBeenCalled();
});

it('drops the previous key, aborts the old turn and reloads combos on an account switch', async () => {
  chat.owner = 'a';
  const pending = Promise.withResolvers<never>();
  chat.stream.mockReturnValueOnce(pending.promise);
  await probe.render();
  await setInput('previous');
  await send();
  let staleKey = false;
  inspectCommit = () => { staleKey ||= Boolean(probe.find('type', 'password')?.props.value); };
  chat.owner = 'b';
  await probe.render();
  try {
    expect(staleKey).toBe(false);
    expect(chat.stream.mock.calls[0]?.[0].signal.aborted).toBe(true);
    expect(chat.clear).toHaveBeenCalled();
    expect(network.mock.calls.filter(([url]) => url === '/api/combos')).toHaveLength(2);
  } finally {
    await act(async () => pending.reject(new DOMException('Stopped', 'AbortError')));
  }
  await setInput('next');
  await send();
  expect(chat.stream).toHaveBeenCalledTimes(1);
});

it('preserves a manually entered key when session resolution finishes late', async () => {
  chat.pending = true;
  chat.initial = '';
  storage.getItem.mockReturnValue(crypto.randomUUID());
  await probe.render();
  const manual = crypto.randomUUID();
  await editKey(manual);
  chat.pending = false;
  await probe.render();
  expect(probe.find('type', 'password')?.props.value === manual).toBe(true);
  expect(storage.setItem.mock.calls.length).toBe(0);
});

it.each(['imagine', 'ocr'])('keeps strict model intent when the request switches to %s', async (mode) => {
  chat.params.set('model', 'wireseal/auto-code:ZDR:fast');
  await probe.render();
  if (mode === 'ocr') {
    await act(async () => composer().onAttachmentChange({
      blob: new Blob(['image']), dataUrl: 'data:image/png;base64,QQ==', previewUrl: 'blob:one',
      mimeType: 'image/png', name: 'one.png', width: 1, height: 1, mode: 'ocr',
    }));
  }
  await setInput(mode === 'ocr' ? 'read' : '/imagine a bridge');
  await send();
  const call = mode === 'ocr' ? chat.ocr : chat.image;
  expect(call.mock.calls[0]?.[0].modifiers.zdr).toBe(true);
});

it('recognizes locked modifiers when navigating between model links on an open workspace', async () => {
  await probe.render();
  chat.params.set('model', 'wireseal/auto-code:ZDR,wireseal/fast:redact');
  await probe.render();
  expect(composer().modifiers).toMatchObject({ zdr: true, redact: true });
  await act(async () => composer().onToggleModifier('online'));
  expect(composer().modifiers.online).toBe(false);
  expect(probe.button(en.getKeyModal.zdrRelaxBtn)).toBeUndefined();
  await setInput('hello');
  await send();
  expect(chat.stream.mock.calls[0]?.[0].model).toBe(chat.params.get('model'));
});

it('does not query account telemetry on each keystroke or after clearing the key', async () => {
  vi.useFakeTimers();
  await probe.render();
  const prefix = 'wsl_' + 'live_';
  const value = crypto.randomUUID().replaceAll('-', '') + '12345678901';
  for (const size of [2, 8, 24, 43]) await editKey(prefix + value.slice(0, size));
  expect(telemetry()).toBe(0);
  await act(async () => vi.advanceTimersByTimeAsync(500).then(() => {}));
  expect(telemetry()).toBe(1);
  await editKey(prefix + value.slice(0, 27));
  await editKey('');
  await act(async () => vi.advanceTimersByTimeAsync(500).then(() => {}));
  expect(telemetry()).toBe(1);
});
