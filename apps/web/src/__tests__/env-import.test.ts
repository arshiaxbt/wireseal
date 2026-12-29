// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnvImportModal, parseEnvKeysText } from '@/components/keys-console/env-import-modal';
import { EN_KEYS_UI as ui } from '@/components/keys-console-locales/en';
import { componentProbe } from './component-probe';

const entry = () => 'GROQ_API_KEY=' + crypto.randomUUID();
const existingSlots = [
  { provider: 'groq', keyLabel: 'primary' },
  { provider: 'groq', keyLabel: 'backup-3' },
  { provider: 'cohere', keyLabel: 'backup-2' },
];

describe('local environment import', () => {
  it('reserves both existing slots and newly assigned labels per provider', () => {
    const rows = parseEnvKeysText([entry(), entry(), entry()].join('\n'), existingSlots);
    expect(rows.map((r) => r.keyLabel)).toEqual(['backup-2', 'backup-4', 'backup-5']);
  });

  it('skips unrelated settings and parses quoted values and inline comments', () => {
    const candidate = crypto.randomUUID();
    const lines = [
      'GOOGLE_MODEL=gemini-flash',
      'OPENROUTER_BASE_URL=https://example.com/v1',
      'KILO_CLIENT_ID=' + crypto.randomUUID(),
      'GROQ_API_KEY_FILE=/path/to/local/file',
      'KILO_REFRESH_TOKEN=' + crypto.randomUUID(),
      'export GROQ_API_KEY="' + candidate + '" # first',
      'GROQ_API_KEY=' + candidate + ' # duplicate',
    ];
    const rows = parseEnvKeysText(lines.join('\n'));
    expect(rows.map((r) => r.provider)).toEqual(['groq']);
    expect(rows[0]?.apiKey === candidate).toBe(true);
  });

  let probe: ReturnType<typeof componentProbe>;
  const imported = vi.fn();
  const close = vi.fn();
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const input = () => probe.all().find((el) => el.type === 'textarea')!.props;
  const paste = (value: string) => act(async () => { input().onChange!({ target: { value } }); });
  const button = () => probe.all().filter((el) => el.type === 'button').at(-1)!.props;
  const submit = () => act(async () => { button().onClick!(); });
  const choose = (file: Pick<File, 'size' | 'text'>) => act(async () => {
    const change = probe.find('type', 'file')!.props.onChange!;
    change({ target: { files: [file], value: '' } } as Parameters<typeof change>[0]);
  });
  const saved = (keyLabel: string) => Response.json({
    saved: true, credential: { provider: 'groq', keyLabel },
  });

  beforeEach(async () => {
    vi.stubGlobal('fetch', fetcher.mockReset());
    probe = componentProbe(() => {
      const element = EnvImportModal({ ui, existingSlots, onClose: close, onImported: imported })!;
      return element.type(element.props);
    });
    await probe.render();
  });
  afterEach(async () => {
    await probe.unmount();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('only retries rows without confirmed saves and protects suggested slots', async () => {
    const attempts: [string, boolean][] = [];
    fetcher.mockImplementation(async (_url, init) => {
      const { keyLabel, createOnly } = JSON.parse(String(init?.body));
      attempts.push([keyLabel, createOnly]);
      return attempts.length === 2 ? new Response(null, { status: 503 }) : saved(keyLabel);
    });
    await paste(entry() + '\n' + entry());
    await submit();
    expect(close).not.toHaveBeenCalled();
    await submit();
    expect(attempts).toEqual([['backup-2', true], ['backup-4', true], ['backup-4', true]]);
    expect(close).toHaveBeenCalledOnce();
    expect(imported).toHaveBeenCalledTimes(2);
  });

  it.each([() => Response.json({}), () => saved('other'), () => new Response(null, { status: 204 })])(
    'does not count an unconfirmed response as a saved key %#', async (respond) => {
      fetcher.mockImplementation(async () => respond());
      await paste(entry());
      await submit();
      expect(imported).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      expect(button().disabled).toBe(false);
      expect(probe.find('role', 'alert')).toBeDefined();
    },
  );

  it('clears previous selections on file change and ignores an older read after an oversized file', async () => {
    await paste(entry());
    const slow = Promise.withResolvers<string>();
    await choose({ size: 1024, text: () => slow.promise });
    expect(button().disabled).toBe(true);
    await choose({ size: 256_001, text: async () => entry() });
    await act(async () => slow.resolve(entry()));
    expect(button().disabled).toBe(true);
    expect(probe.find('role', 'alert')?.props.children).toBe(ui.envImportFileTooLarge);
    expect(input().value === '').toBe(true);
  });

  it('ignores a file read after editing the text, including a rejected read', async () => {
    const slow = Promise.withResolvers<string>();
    await choose({ size: 1024, text: () => slow.promise });
    await paste(entry());
    await act(async () => slow.resolve(''));
    expect(button().disabled).toBe(false);
    await choose({ size: 10, text: async () => { throw new Error('file unavailable'); } });
    expect(button().disabled).toBe(true);
    expect(probe.find('role', 'alert')).toBeDefined();
  });

  it('refreshes confirmed writes if cancelled part way through a batch', async () => {
    const pending = Promise.withResolvers<Response>();
    fetcher.mockResolvedValueOnce(saved('backup-2')).mockReturnValueOnce(pending.promise);
    await paste(entry() + '\n' + entry() + '\n' + entry());
    await submit();
    expect(fetcher.mock.calls.length).toBe(2);
    await act(async () => { probe.button(ui.envImportCancelBtn)!.props.onClick!(); });
    expect(imported).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(saved('backup-4')));
    expect(fetcher.mock.calls.length).toBe(2);
    expect(imported).toHaveBeenCalledOnce();
  });

  it('handles a second click and cancellation while the first write is pending', async () => {
    const pending = Promise.withResolvers<Response>();
    let signal: AbortSignal | undefined;
    fetcher.mockImplementation((_url, init) => {
      signal = init?.signal ?? undefined;
      return pending.promise;
    });
    await paste(entry() + '\n' + entry());
    await act(async () => { button().onClick!(); button().onClick!(); });
    expect(fetcher.mock.calls.length).toBe(1);
    expect(input().disabled).toBe(true);
    await act(async () => { probe.button(ui.envImportCancelBtn)!.props.onClick!(); });
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(saved('backup-2')));
    expect(fetcher.mock.calls.length).toBe(1);
    expect(close).toHaveBeenCalledOnce();
    expect(imported).not.toHaveBeenCalled();
  });
});
