// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelDetailSnippets, type ModelDetailSnippetsProps } from '@/components/model-detail-snippets';
import { componentProbe } from './component-probe';

const state = vi.hoisted(() => ({
  apiBaseUrl: 'https://gateway.test', lastMintedKey: null, zdrOnly: true, setZdrOnly: vi.fn(),
}));
vi.mock('@/components/app-providers', () => ({ useWireseal: () => state }));
vi.mock('motion/react', () => { throw new Error('Public model snippets should not load the motion runtime'); });

let probe: ReturnType<typeof componentProbe>;
let props: ModelDetailSnippetsProps;
const snippet = () => String(probe.all().find(el => typeof el.props.code === 'string')?.props.code ?? '');

beforeEach(() => {
  state.zdrOnly = true;
  props = {
    kind: 'llm', modelId: 'fixture/text', endpoint: '/v1/chat/completions',
    hasZdrRoute: false, initialApiBaseUrl: 'https://gateway.test',
  };
  probe = componentProbe(() => ModelDetailSnippets(props));
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
});

describe('strict model examples', () => {
  it('switches the masked example and its accessible tab label in the same commit', async () => {
    state.zdrOnly = false;
    await probe.render();
    const curl = probe.all().find(el => el.props.role === 'tab' &&
      (el.props.children as unknown[])[0] === 'cURL')!;
    await act(async () => { curl.props.onClick!(); });
    expect(probe.find('role', 'tabpanel')?.props['aria-labelledby']).toBe(curl.props.id);
    expect(probe.all().filter(el => el.type === 'pre' && el.props['data-clarity-mask'] === 'true')).toHaveLength(1);
    expect(snippet()).toContain('curl ');
  });

  it.each(['llm', 'media'] as const)('keeps a strict preference when the selected %s model has no eligible route', async kind => {
    if (kind === 'media') props = { ...props, kind, endpoint: '/v1/audio/speech' };
    await probe.render();
    expect(probe.find('role', 'status')).toBeDefined();
    expect(probe.button(':zdr')?.props['aria-pressed']).toBe(true);
    expect(probe.all().some(el => typeof el.props.value === 'string' && el.props.value.includes(props.modelId))).toBe(false);
    expect(snippet()).toBe('');
    expect(state.zdrOnly).toBe(true);
    state.zdrOnly = false;
    await probe.render();
    expect(snippet().includes(props.modelId)).toBe(true);
    expect(probe.find('role', 'status')).toBeUndefined();
  });

  it.each([
    ['/v1/decisions', 'input_text='],
    ['/v1/embeddings', 'input_data='],
    ['/v1/images/generations', 'if res.job'],
    ['/v1/3d/generations', 'WiresealBinaryResponse'],
    ['/v1/videos/generations', 'if res.job'],
    ['/v1/audio/transcriptions', 'content_type="audio/wav"'],
  ])('uses the Python client contract on %s', async (endpoint, expected) => {
    props = { ...props, endpoint, kind: 'media', hasZdrRoute: true };
    await probe.render();
    if (endpoint.endsWith('/generations')) expect(snippet()).toContain('"job" in res');
    const python = probe.all().find(el => el.props.role === 'tab' &&
      (el.props.children as unknown[])[0] === 'Python (wireseal)');
    await act(async () => { python!.props.onClick!(); });
    expect(snippet()).toContain(expected);
  });

  it.each([
    '/v1/chat/completions', '/v1/images/generations', '/v1/audio/speech', '/v1/audio/transcriptions',
    '/v1/ocr', '/v1/embeddings', '/v1/rerank', '/v1/3d/generations', '/v1/videos/generations', '/v1/decisions',
  ])('retains the strict policy across the language tabs for %s', async endpoint => {
    const isChat = endpoint === '/v1/chat/completions';
    props = { ...props, endpoint, kind: isChat ? 'llm' : 'media', hasZdrRoute: true };
    await probe.render();
    const tabs = probe.all().filter(el => el.props.role === 'tab');
    expect(tabs).toHaveLength(isChat ? 4 : 3);
    for (const tab of tabs) {
      await act(async () => { tab.props.onClick!(); });
      const code = snippet();
      const label = tab.props.children as unknown[];
      expect(code.length > 10).toBe(true);
      expect(code.includes(props.modelId)).toBe(true);
      expect(code.includes(label[0] === 'cURL' ? ':zdr' : label[0] === 'Python (wireseal)' ? 'zdr=True' : 'zdr: true')).toBe(true);
    }
  });
});
