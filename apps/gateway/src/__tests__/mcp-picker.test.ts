// SPDX-License-Identifier: AGPL-3.0-only
import vm from 'node:vm';
import { ALL_MODELS, SEMANTIC_ALIASES } from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderModelPickerAppHtml } from '../lib/mcp-apps.js';

class Element {
  children: Element[] = [];
  textContent = '';
  disabled = false;
  style = {};
  classList = { add() {}, remove() {} };
  attrs: Record<string, string> = {};
  listeners: Record<string, () => void> = {};
  focus() {}
  select() {}
  setAttribute(name: string, value: string) { this.attrs[name] = value; }
  addEventListener(name: string, handler: () => void) { this.listeners[name] = handler; }
  appendChild(child: Element) { this.children.push(child); }
  removeChild(child: Element) { this.children = this.children.filter((c) => c !== child); }
  replaceChildren(...children: Element[]) { this.children = children; }
  click() { if (!this.disabled) this.listeners.click?.(); }
  all(): Element[] { return [this, ...this.children.flatMap((c) => c.all())]; }
}

interface HostMessage {
  id: number;
  method: string;
  params: { content?: unknown; arguments?: unknown };
}

function widget(input: Record<string, unknown> = {}) {
  const elements = new Map(
    ['ws-app-body', 'ws-header-actions', 'ws-picker-count', 'ws-toast'].map((id) => [id, new Element()]),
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
  const html = renderModelPickerAppHtml();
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
  result({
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
    button.click();
  };
  return { sent, host, clipboard, result, find, click, toast: elements.get('ws-toast')! };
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
