// SPDX-License-Identifier: AGPL-3.0-only
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatComposer, type PendingImageAttachment } from '@/components/chat/chat-composer';
import { DEFAULT_CHAT_MODIFIERS } from '@/lib/chat-stream';
import { componentProbe } from './component-probe';
import { en } from '@/lib/i18n/locales/en';

const images: HTMLImageElement[] = [];
const changed = vi.fn<(next: PendingImageAttachment | null) => void>();
let preview: PendingImageAttachment | null;
let probe: ReturnType<typeof componentProbe>;

beforeEach(async () => {
  images.length = 0;
  preview = null;
  let index = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:pick-' + ++index);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('Image', class {
    naturalWidth = 640;
    naturalHeight = 480;
    constructor() { images.push(this as unknown as HTMLImageElement); }
  });
  probe = componentProbe(() => ChatComposer({
    modifiers: DEFAULT_CHAT_MODIFIERS, value: 'ready', isStreaming: false,
    onAttachmentChange: changed, attachment: preview, zdrOnlineNotice: false,
    onSubmit() {}, onChange() {}, onToggleModifier() {}, onStop() {},
  }));
  await probe.render();
});
afterEach(async () => {
  await probe.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const choose = (name: string) => act(async () => {
  const change = probe.find('type', 'file')!.props.onChange as (event: unknown) => void;
  change({ target: { files: [new File(['x'], name, { type: 'image/png' })] } });
});
const finish = (index: number) => act(async () => {
  images[index]!.onload!(new Event('load'));
});

it('keeps only the latest pick when two decodes finish in reverse order', async () => {
  await choose('older.png');
  await choose('latest.png');
  await finish(1);
  await finish(0);
  expect(changed.mock.calls.map(([item]) => item?.name)).toEqual(['latest.png']);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pick-1');
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:pick-2');
});

it('does not send the old draft during a decode or reattach an image after clearing it', async () => {
  await choose('first.png');
  await finish(0);
  preview = changed.mock.calls[0]![0];
  await probe.render();
  await choose('pending.png');
  expect(probe.find('aria-label', en.chat.send)?.props.disabled).toBe(true);
  await act(async () => { probe.find('aria-label', en.common.remove)!.props.onClick!(); });
  await finish(1);
  expect(changed.mock.calls.at(-1)?.[0]).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pick-2');
  expect(probe.find('aria-label', en.chat.send)?.props.disabled).toBe(false);
});

it('reports original dimensions and MIME when the canvas cannot encode the resized image', async () => {
  const canvas = {
    getContext: () => ({ drawImage() {} }),
    toBlob(done: (value: Blob | null) => void) { done(null); },
  };
  Object.assign(document, { createElement: () => canvas });
  await choose('large.png');
  Object.assign(images[0]!, { naturalWidth: 4096, naturalHeight: 3072 });
  await finish(0);
  expect(changed.mock.calls[0]![0]).toMatchObject({ width: 4096, height: 3072, mimeType: 'image/png' });
});
