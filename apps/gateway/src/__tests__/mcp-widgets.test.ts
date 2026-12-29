// SPDX-License-Identifier: AGPL-3.0-only
import vm from 'node:vm';
import { ALL_MODELS, SEMANTIC_ALIASES } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderLiveObservatoryAppHtml, renderModelPickerAppHtml, renderReceiptVerifierAppHtml } from '../lib/mcp-apps.js';

class Element {
  children: Element[] = [];
  textContent = '';
  disabled = false;
  style = {};
  classList = { add() {}, remove() {} };
  attrs: Record<string, string> = {};
  value = '';
  type = '';
  listeners: Record<string, (event: { target: Element; preventDefault?: () => void }) => void> = {};
  focus() {}
  select() {}
  setAttribute(name: string, value: string) { this.attrs[name] = value; }
  addEventListener(name: string, handler: (event: { target: Element; preventDefault?: () => void }) => void) { this.listeners[name] = handler; }
  appendChild(child: Element) { this.children.push(child); }
  removeChild(child: Element) { this.children = this.children.filter((c) => c !== child); }
  replaceChildren(...children: Element[]) { this.children = children; }
  click() { if (!this.disabled) this.listeners.click?.({ target: this }); }
  input(value: string) { this.value = value; this.listeners.input?.({ target: this }); }
  all(): Element[] { return [this, ...this.children.flatMap((c) => c.all())]; }
}

interface HostMessage {
  id: number;
  method: string;
  params: { content?: unknown; arguments?: unknown };
}

function widget(input: Record<string, unknown> = {}, html = renderModelPickerAppHtml()) {
  const elements = new Map(
    ['ws-app-body', 'ws-header-actions', 'ws-picker-count', 'ws-seal-status', 'ws-obs-source', 'ws-toast'].map((id) => [id, new Element()]),
  );
  const body = elements.get('ws-app-body')!;
  const actions = elements.get('ws-header-actions')!;
  const sent: HostMessage[] = [];
  let receive!: (event: unknown) => void;
  const parent = { postMessage(message: HostMessage) { sent.push(message); } };
  const host = (data: object) => receive({
    source: parent, origin: 'https://host.test', data: { jsonrpc: '2.0', ...data },
  });
  const clipboard = vi.fn(async (_text: string) => {});
  vm.runInNewContext(html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>')), {
    window: { parent, addEventListener: (_: string, handler: typeof receive) => { receive = handler; } },
    navigator: { clipboard: { writeText: clipboard } },
    document: {
      getElementById: (id: string) => elements.get(id) ?? body.all().find((node) => node.attrs.id === id),
      createElement: () => new Element(), body: new Element(), execCommand: () => false,
    },
    requestAnimationFrame: () => {}, setTimeout, clearTimeout,
  });
  host({ id: 1, result: {} });
  host({ method: 'ui/notifications/tool-input', params: { arguments: input } });
  const result = (data: unknown) => host({
    method: 'ui/notifications/tool-result', params: { structuredContent: data },
  });
  if (html.includes('id="ws-picker-count"')) result({
    models: [
      { id: 'test/mixed', name: 'Mixed', category: 'coding', zdr: true },
      { id: 'test/standard', name: 'Standard', category: 'coding', zdr: false },
    ],
    aliases: [{ id: 'wireseal/auto' }],
  });
  const find = (label: string) => [...body.all(), ...actions.all()].find((el) => el.textContent === label);
  const click = (label: string) => {
    const button = find(label);
    if (!button) throw new Error('Missing button ' + label);
    if (button.type === 'submit' && !button.disabled) {
      body.all().find((el) => el.listeners.submit)?.listeners.submit?.({ target: button, preventDefault() {} });
    } else button.click();
  };
  const field = () => body.all().find((el) => el.attrs['aria-label'] === 'Receipt ID')!;
  return { sent, host, clipboard, result, find, click, field, source: elements.get('ws-obs-source')!, seal: elements.get('ws-seal-status')!, toast: elements.get('ws-toast')! };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('executing the shipped MCP model picker', () => {
  it('makes every live catalog row reachable without requiring a search', () => {
    const app = widget();
    const rows = ALL_MODELS.map((m) => ({
      id: m.id, name: m.name, category: m.category, providers: m.routes.map((r) => r.provider),
      zdr: m.routes.some((r) => r.privacyPolicy === 'zdr'),
    }));
    app.result({ models: rows, aliases: SEMANTIC_ALIASES });
    expect(app.find('Refresh Error')).toBeUndefined();
    for (let i = 0; i < rows.length && app.find('Show more models'); i++) app.click('Show more models');
    for (const model of rows) expect(app.find(model.id), model.id).toBeDefined();
    expect(app.find('Show more models')).toBeUndefined();
  });

  it('keeps strict tool-result filters when a host only supplies a result', () => {
    const app = widget();
    app.result({ filters: { zdr_only: true }, models: [{ id: 'test/mixed', zdr: true }] });
    app.click('Copy Slug');
    expect(app.clipboard).toHaveBeenLastCalledWith('test/mixed:zdr');
  });

  it('does not retry a chat request after an unrelated host error', async () => {
    const app = widget();
    app.click('Use in chat');
    app.host({ id: app.sent.at(-1)!.id, error: { code: -32603, message: 'unavailable' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.sent.filter((msg) => msg.method === 'ui/message')).toHaveLength(1);
    expect(app.clipboard).toHaveBeenCalledWith('test/mixed');
  });

  it('carries the strict filter into copied slugs, alias actions and a usable CLI command', () => {
    const app = widget();
    app.click('ZDR Only');
    expect(app.find('Standard')).toBeUndefined();
    app.click('Copy Slug');
    expect(app.clipboard).toHaveBeenLastCalledWith('test/mixed:zdr');
    app.click('wireseal/auto:zdr');
    expect(app.clipboard).toHaveBeenLastCalledWith('wireseal/auto:zdr');
    app.click(':redact');
    app.click('Copy wireseal chat');
    expect(app.clipboard).toHaveBeenLastCalledWith('wireseal chat --model test/mixed:zdr:redact');
  });

  it('preserves host ZDR intent when changing category and sending a model to chat', () => {
    const app = widget({ zdr_only: true, category: 'coding' });
    expect(app.find('Standard')).toBeUndefined();
    app.click('All');
    app.click(':zdr');
    app.click('Copy Slug');
    expect(app.clipboard).toHaveBeenCalledWith('test/mixed:zdr');
    app.click('Use in chat');
    expect(app.sent.at(-1)).toMatchObject({
      method: 'ui/message',
      params: { role: 'user', content: [{ type: 'text', text: expect.stringContaining('test/mixed:zdr') }] },
    });
    app.click('Refresh Live Pool');
    expect(app.sent.at(-1)?.params.arguments).toMatchObject({ zdr_only: true });
  });

  it('applies the ZDR modifier to the selectable pool and reports capability honestly', () => {
    const app = widget();
    expect(app.find('ZDR capable')).toBeDefined();
    app.click(':zdr');
    expect(app.find('Standard')).toBeUndefined();
    expect(app.find('test/mixed:zdr')).toBeDefined();
    app.click(':zdr');
    expect(app.find('Standard')).toBeDefined();
  });

  it('only retries an explicitly rejected message shape for the older single-block host', async () => {
    const app = widget();
    app.click('Use in chat');
    const first = app.sent.at(-1)!;
    app.host({ id: first.id, error: { code: -32602, message: 'invalid params' } });
    await vi.advanceTimersByTimeAsync(0);
    const retry = app.sent.filter((msg) => msg.method === 'ui/message');
    expect(retry).toHaveLength(2);
    expect(retry[1]?.params.content).toMatchObject({ type: 'text', text: expect.stringContaining('test/mixed') });
    app.host({ id: retry[1]!.id, result: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.clipboard).not.toHaveBeenCalled();
  });

  it('recovers after the host stops answering and ignores a late refresh', async () => {
    const app = widget();
    app.click('Refresh Live Pool');
    const request = app.sent.at(-1)!;
    expect(app.find('Refreshing...')?.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(app.find('Refresh Live Pool')?.disabled).toBe(false);
    expect(app.find('Refresh Error')).toBeDefined();
    app.host({ id: request.id, result: { structuredContent: { models: [] } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.find('Mixed')).toBeDefined();
  });

  it('reports a failed clipboard fallback and never claims the copy succeeded', async () => {
    const app = widget();
    app.clipboard.mockRejectedValueOnce(new Error('unavailable'));
    app.click('Copy Slug');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.toast.textContent).toMatch(/copy failed/i);
  });

  it('keeps the previous result on a malformed refresh and shows a retryable error', async () => {
    const app = widget();
    app.click('Refresh Live Pool');
    app.host({ id: app.sent.at(-1)!.id, result: { structuredContent: { models: [null] } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.find('Refresh Error')).toBeDefined();
    expect(app.find('Mixed')).toBeDefined();
  });
});

describe('executing the shipped MCP receipt verifier', () => {
  const id = 'rcpt_abcdefghijklmnop';
  const other = 'rcpt_abcdefghijklmnop2';
  const verified = (receiptId = id) => ({
    ok: true, receipt_id: receiptId, receipt: { receiptId, merkleIndex: 0 },
    signature_valid: true, model_match_valid: true, silent_swap_detected: false,
    merkle: { checked: true, checkpoint_valid: true, inclusion_valid: true, index: 0 },
    errors: [],
  });
  const verifier = () => widget({ receipt_id: id }, renderReceiptVerifierAppHtml());

  it('copies the installed CLI command, distinguishes pending inclusion and cites both checks', () => {
    const app = verifier();
    app.result({
      ...verified(), receipt: { receiptId: id },
      merkle: { checked: false, checkpoint_valid: null, inclusion_valid: null, index: null },
    });
    expect(app.seal.textContent).toBe('VERIFIED · MERKLE PENDING');
    app.click('Copy npx wireseal-verify');
    expect(app.clipboard).toHaveBeenCalledWith('npx wireseal-verify receipt ' + id + ' --gateway https://api.wireseal.dev');
    app.click('Cite in chat');
    expect(app.sent.at(-1)?.params.content).toMatchObject([{ text: expect.stringContaining('merkle=pending') }]);
  });

  it.each([
    { signature_valid: false },
    { model_match_valid: false },
    { silent_swap_detected: true },
    { receipt: { receiptId: id, silentSwapDetected: true } },
    { merkle: { checked: true, checkpoint_valid: true, inclusion_valid: false } },
    { merkle: { checked: false } },
    { errors: ['Incomplete verification'] },
    { merkle: null },
    { receipt: null },
  ])('does not trust ok over inconsistent check results (%#)', (changes) => {
    const app = verifier();
    app.result({ ...verified(), ...changes });
    expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
    if (app.find('Cite in chat')) {
      app.click('Cite in chat');
      expect(app.sent.at(-1)?.params.content).toMatchObject([{ text: expect.stringContaining('ok=false') }]);
    }
  });

  it('rejects mismatched host IDs or a nested receipt for another lookup', () => {
    for (const payload of [verified(other), { ...verified(), receipt: { receiptId: other } }]) {
      const app = verifier();
      app.result(payload);
      expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
      expect(app.find('Copy Permalink')).toBeUndefined();
      expect(app.field().value).toBe(id);
    }
  });

  it('discards the previous verdict when editing without replacing the input or accepting a late host result', async () => {
    const app = verifier();
    app.result(verified());
    expect(app.seal.textContent).toBe('SEALED · 2/2 STAGES');
    const field = app.field();
    field.input(other);
    expect(app.field()).toBe(field);
    expect(app.seal.textContent).toBe('Awaiting Receipt');
    expect(app.find('Copy Permalink')).toBeUndefined();
    app.result(verified());
    app.click('Re-verify');
    const request = app.sent.at(-1)!;
    expect(request.params.arguments).toEqual({ receipt_id: other });
    app.host({ id: request.id, error: { code: -32603, message: 'unavailable' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
    expect(app.find('Verification Error')).toBeDefined();
    expect(app.field().value).toBe(other);
  });

  it('invalidates an old in-flight lookup even on returning to the same ID', async () => {
    const app = verifier();
    app.result(verified());
    app.click('Re-verify');
    expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
    const before = app.sent.at(-1)!;
    app.field().input(other);
    app.field().input(id);
    app.click('Verify Receipt');
    const after = app.sent.at(-1)!;
    app.host({ id: after.id, result: { structuredContent: verified() } });
    await vi.advanceTimersByTimeAsync(0);
    app.host({ id: before.id, error: { code: -32603, message: 'stale' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.seal.textContent).toBe('SEALED · 2/2 STAGES');
    expect(app.find('Verification Error')).toBeUndefined();
  });

  it('rejects a malformed local ID before calling the host and a malformed reply before showing actions', async () => {
    const app = verifier();
    app.field().input('rcpt_short');
    app.click('Verify Receipt');
    expect(app.sent.some((msg) => msg.method === 'tools/call')).toBe(false);
    app.field().input(id);
    app.click('Verify Receipt');
    app.host({ id: app.sent.at(-1)!.id, result: { structuredContent: { ok: true } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.find('Verification Error')).toBeDefined();
    expect(app.find('Copy Permalink')).toBeUndefined();
  });

  it('does not consume the next result slot with a delayed previous host reply', () => {
    const app = verifier();
    app.host({ method: 'ui/notifications/tool-input', params: { arguments: { receipt_id: other } } });
    app.result(verified());
    app.result(verified(other));
    expect(app.seal.textContent).toBe('SEALED · 2/2 STAGES');
    expect(app.field().value).toBe(other);
    expect(app.find('Verification Error')).toBeUndefined();
  });

  it('honors an explicit tool error on host notification and direct retry', async () => {
    const app = verifier();
    const failure = { isError: true, structuredContent: verified() };
    app.host({ method: 'ui/notifications/tool-result', params: failure });
    expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
    app.click('Verify Receipt');
    app.host({ id: app.sent.at(-1)!.id, result: failure });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.seal.textContent).not.toMatch(/SEALED|VERIFIED/);
  });

  it('clears results on new host input and preserves a useful missing receipt error', () => {
    const app = verifier();
    app.result(verified());
    app.host({ method: 'ui/notifications/tool-input', params: { arguments: { receipt_id: other } } });
    expect(app.seal.textContent).toBe('Awaiting Receipt');
    app.result({ receipt_id: other, ok: false, errors: ['Receipt not found'] });
    expect(app.find('Receipt not found')).toBeDefined();
    expect(app.find('INVALID')).toBeUndefined();
  });
});

describe('executing the shipped MCP Observatory', () => {
  const panel = (filter = 'all') => widget({ filter }, renderLiveObservatoryAppHtml());
  const provider = {
    provider: 'example', name: 'Example', authMode: 'byok', zdr: true, activeModelsCount: 1,
    observedCalls24h: 3, successRatePct: 100, p50TtftMs: 180, rateLimit429Pct: null,
  };
  const full = {
    object: 'observatory_snapshot', window: '24h', generated_at: '2026-03-04T12:00:00Z',
    data_source: 'receipt-store', filter: 'all', sort: 'speed',
    summary: {
      total_providers: 2, zdr_providers: 1, oauth_providers: 1, observed_providers_24h: 2,
      total_observed_calls_24h: 6, median_ttft_ms: 180, silent_swaps_24h: 0,
    },
    silent_swap_alerts: { total_24h: 0, incidents: [] }, fastest_routes: [],
    providers: [provider, { ...provider, provider: 'other', name: 'Other', authMode: 'oauth', zdr: false }],
  };

  it('does not describe an unobserved catalog baseline as a measured clean day', () => {
    const app = panel();
    app.result({
      ...full, data_source: 'catalog-baseline',
      summary: { ...full.summary, observed_providers_24h: 0, total_observed_calls_24h: 0, median_ttft_ms: null },
      providers: full.providers.map((p) => ({ ...p, observedCalls24h: 0, p50TtftMs: null, successRatePct: null })),
    });
    expect(app.source.textContent).toBe('Catalog only');
    expect(app.find('0 Swaps')).toBeUndefined();
    expect(app.find('Unmeasured')).toBeDefined();
  });

  it.each([{}, { ...full, providers: [null] }, { ...full, silent_swap_alerts: { total_24h: 1, incidents: [null] } },
    { ...full, providers: [{ ...provider, successRatePct: '99' }, provider] }])(
    'keeps the previous snapshot on a malformed refresh (%#)', async (bad) => {
      const app = panel();
      app.result(full);
      app.click('Refresh Telemetry');
      app.host({ id: app.sent.at(-1)?.id, result: { structuredContent: bad } });
      await vi.advanceTimersByTimeAsync(0);
      expect(app.find('Telemetry Refresh Failed')).toBeDefined();
      expect(app.find('Example')).toBeDefined();
      expect(app.find('Other')).toBeDefined();
      expect(app.source.textContent).toMatch(/previous/i);
    },
  );

  it('fetches a broader dataset on leaving a server-filtered view, then narrows locally', async () => {
    const app = panel('zdr');
    app.result({ ...full, filter: 'zdr', providers: [provider] });
    expect(app.find('Other')).toBeUndefined();
    app.click('All');
    const req = app.sent.at(-1)!;
    expect(req).toMatchObject({ method: 'tools/call', params: { arguments: { filter: 'all' } } });
    app.host({ id: req.id, result: { structuredContent: full } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.find('Other')).toBeDefined();
    app.click('ZDR');
    expect(app.find('Other')).toBeUndefined();
    expect(app.sent.filter((msg) => msg.method === 'tools/call')).toHaveLength(1);
  });

  it('uses the requested scope when optional filter and sort fields are absent', () => {
    const app = panel('zdr');
    app.result({ ...full, filter: undefined, sort: undefined, providers: [provider] });
    expect(app.find('Example')).toBeDefined();
    app.click('All');
    expect(app.sent.at(-1)?.params.arguments).toMatchObject({ filter: 'all' });
  });

  it('does not replace a completed manual refresh with an older tool notification', async () => {
    const app = panel();
    app.click('Refresh Telemetry');
    const req = app.sent.at(-1)!;
    app.host({ id: req.id, result: { structuredContent: full } });
    await vi.advanceTimersByTimeAsync(0);
    app.result({ ...full, filter: 'zdr', providers: [provider], generated_at: '2026-03-04T11:00:00Z' });
    expect(app.find('Other')).toBeDefined();
  });

  it('ignores a superseded request when the host changes the input', async () => {
    const app = panel('zdr');
    app.result({ ...full, filter: 'zdr', providers: [provider] });
    app.click('Refresh Telemetry');
    const request = app.sent.at(-1)!;
    app.host({ method: 'ui/notifications/tool-input', params: { arguments: { filter: 'all' } } });
    app.result(full);
    app.host({ id: request.id, result: { structuredContent: { ...full, filter: 'zdr', providers: [provider] } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.find('Other')).toBeDefined();
    expect(app.find('Refresh Telemetry')?.disabled).toBe(false);
  });
});
