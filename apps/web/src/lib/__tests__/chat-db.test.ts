// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllChatData,
  deleteMessage,
  deleteThread,
  getAttachment,
  getMemoryAttachmentCountForTests,
  getThread,
  hasChatStorageWarning,
  listMessages,
  listThreads,
  putAttachment,
  putMessage,
  putThread,
  resetChatDbConnectionForTests,
  subscribeToChatStorage,
  type ChatMessage,
} from '../chat-db';

const thread = {
  id: 'thr_one',
  title: 'سلام',
  modelId: 'wireseal/vision',
  createdAt: 1,
  updatedAt: 10,
};
const reply: ChatMessage = {
  id: 'msg_reply',
  threadId: thread.id,
  role: 'assistant',
  content: 'partial',
  createdAt: 3,
};
const attachment = {
  id: 'att_pic',
  threadId: thread.id,
  mimeType: 'image/png',
  blob: new Blob(['image']),
  createdAt: 2,
};

afterEach(() => {
  resetChatDbConnectionForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function request<T>(result: T, event: 'onsuccess' | 'onerror' | 'onblocked' = 'onsuccess') {
  const req = {
    result,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
  };
  queueMicrotask(() => req[event]?.());
  return req;
}

// Script the request/transaction boundary. In particular a successful request
// can still be rolled back by an asynchronous quota failure at commit.
function installStorage() {
  const records = {
    threads: new Map<string, unknown>(),
    messages: new Map<string, unknown>(),
    attachments: new Map<string, unknown>(),
  };
  const faults = { write: 'none' as 'none' | 'throw' | 'abort', read: false };
  const db = {
    transaction() {
      const changes: (() => void)[] = [];
      const tx = {
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        abort() {
          tx.onabort?.();
        },
        objectStore(name: keyof typeof records) {
          const rows = records[name];
          function change(fn: () => void) {
            if (faults.write === 'throw') throw new DOMException('Full', 'QuotaExceededError');
            changes.push(fn);
            if (changes.length === 1)
              queueMicrotask(() => {
                if (faults.write === 'abort') return tx.onabort?.();
                changes.forEach((apply) => apply());
                tx.oncomplete?.();
              });
          }
          const getAll = () => request([...rows.values()], faults.read ? 'onerror' : 'onsuccess');
          return {
            getAll,
            get: (id: string) => request(rows.get(id), faults.read ? 'onerror' : 'onsuccess'),
            index: () => ({
              getAll,
              getAllKeys: (threadId: string) => request([...rows.entries()]
                .filter(([, row]) => (row as { threadId?: string })?.threadId === threadId)
                .map(([id]) => id)),
            }),
            put: (row: { id: string }) => change(() => rows.set(row.id, row)),
            delete: (id: string) => change(() => rows.delete(id)),
            clear: () => change(() => rows.clear()),
          };
        },
      };
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', { open: () => request(db) });
  return { records, faults };
}

describe('local chat history', () => {
  it.each(['memory', 'disk', 'reopened', 'rollback', 'throw'])('removes an image when its last reply is deleted (%s)', async (mode) => {
    const db = mode === 'memory' ? null : installStorage();
    if (!db) vi.stubGlobal('indexedDB', undefined);
    const image: ChatMessage = {
      ...reply, content: '', attachments: [{ id: attachment.id, kind: 'generated-image', mimeType: attachment.mimeType }],
    };
    await putThread(thread);
    await putAttachment(attachment);
    await putMessage(image);
    if (mode === 'reopened') resetChatDbConnectionForTests();
    if (mode === 'rollback') db!.faults.write = 'abort';
    if (mode === 'throw') db!.faults.write = 'throw';
    await deleteMessage(image.id);
    expect(await listMessages(thread.id)).toEqual([]);
    expect(await getAttachment(attachment.id)).toBeNull();
    if (db) {
      const rolledBack = mode === 'rollback' || mode === 'throw';
      expect(db.records.attachments.has(attachment.id)).toBe(rolledBack);
      expect(db.records.messages.has(image.id)).toBe(rolledBack);
      expect(hasChatStorageWarning()).toBe(rolledBack);
    }
  });

  it.each(['memory', 'reopened'])('preserves images referenced by another turn or owned by a different thread (%s)', async (mode) => {
    if (mode === 'memory') vi.stubGlobal('indexedDB', undefined);
    else installStorage();
    const other = { ...attachment, id: 'att_other', threadId: 'other' };
    const ref = { id: attachment.id, kind: 'user-vision' as const, mimeType: attachment.mimeType };
    await putAttachment(attachment);
    await putAttachment(other);
    await putMessage({ ...reply, attachments: [ref, { ...ref, id: other.id }] });
    await putMessage({ ...reply, id: 'shared', attachments: [ref] });
    if (mode === 'reopened') resetChatDbConnectionForTests();
    await deleteMessage(reply.id);
    expect(await getAttachment(attachment.id)).toEqual(attachment);
    expect(await getAttachment(other.id)).toEqual(other);
    await deleteMessage('shared');
    expect(await getAttachment(attachment.id)).toBeNull();
  });

  it.each([
    ['missing', undefined],
    [
      'denied',
      {
        open: () => {
          throw new DOMException('Restricted', 'SecurityError');
        },
      },
    ],
    ['private', { open: () => request(null, 'onerror') }],
  ])('keeps the session usable when IndexedDB is %s', async (_, indexedDB) => {
    vi.stubGlobal('indexedDB', indexedDB);
    await putThread(thread);
    await putMessage(reply);
    await putAttachment(attachment);
    expect(hasChatStorageWarning()).toBe(true);
    expect(await getThread(thread.id)).toEqual(thread);
    expect(await listMessages(thread.id)).toEqual([reply]);
    expect(await getAttachment(attachment.id)).toEqual(attachment);
    await deleteThread(thread.id);
    expect(await listThreads()).toEqual([]);
    expect(await listMessages(thread.id)).toEqual([]);
    expect(await getAttachment(attachment.id)).toBeNull();
  });

  it('only changes the history caption on failure and restores it after a successful clear', async () => {
    const { faults } = installStorage();
    const changes: boolean[] = [];
    const unsubscribe = subscribeToChatStorage(() => changes.push(hasChatStorageWarning()));
    try {
      await putThread(thread);
      expect(changes).toEqual([]);
      faults.write = 'abort';
      await putMessage(reply);
      await putAttachment(attachment);
      expect(changes).toEqual([true]);
      faults.write = 'none';
      await clearAllChatData();
      expect(changes).toEqual([true, false]);
      expect(getMemoryAttachmentCountForTests()).toBe(0);
    } finally {
      unsubscribe();
    }
  });

  it('handles a stored result that cannot be deserialized', async () => {
    const db = {
      transaction: () => ({
        objectStore: () => ({
          getAll() {
            return Object.defineProperty(request([]), 'result', {
              get() {
                throw new DOMException('Damaged data', 'DataCloneError');
              },
            });
          },
        }),
      }),
    };
    vi.stubGlobal('indexedDB', { open: () => request(db) });
    expect(await listThreads()).toEqual([]);
  });

  it.each(['blocked', 'stalled'])('closes a late connection after a %s open', async (mode) => {
    vi.useFakeTimers();
    const close = vi.fn();
    const req = { result: { close }, onsuccess: vi.fn(), onblocked: vi.fn() };
    vi.stubGlobal('indexedDB', { open: () => req });
    const writing = putThread(thread);
    if (mode === 'blocked') req.onblocked();
    else await vi.advanceTimersByTimeAsync(5000);
    await writing;
    req.onsuccess();
    expect(close).toHaveBeenCalledOnce();
    expect(await listThreads()).toEqual([thread]);
  });

  it.each(['throw', 'abort'] as const)('merges history after a quota failure (%s)', async (mode) => {
    const { records, faults } = installStorage();
    const other = { ...thread, id: 'thr_other', updatedAt: 15 };
    const prompt = { ...reply, id: 'msg_prompt', role: 'user', createdAt: 2 };
    records.threads.set(other.id, other);
    records.messages.set(prompt.id, prompt);
    await putThread(thread);
    await putMessage({ ...reply, content: '' });
    await putAttachment({ ...attachment, blob: new Blob(['old']) });

    faults.write = mode;
    const updated = { ...thread, updatedAt: 30 };
    await putThread(updated);
    await putMessage(reply);
    await putAttachment(attachment);
    const localOnly = { ...thread, id: 'thr_local', updatedAt: 20 };
    await putThread(localOnly);

    expect(await listThreads()).toEqual([updated, localOnly, other]);
    expect(await getThread(thread.id)).toEqual(updated);
    expect(await getThread(localOnly.id)).toEqual(localOnly);
    expect(await listMessages(thread.id)).toEqual([prompt, reply]);
    expect(await (await getAttachment(attachment.id))?.blob.text()).toBe('image');
    expect(getMemoryAttachmentCountForTests()).toBe(1);

    faults.write = 'none';
    await putAttachment(attachment);
    expect(getMemoryAttachmentCountForTests()).toBe(0);
    await putMessage(reply);
    records.messages.delete(reply.id); // another tab removed the now-persisted reply
    expect(await listMessages(thread.id)).toEqual([prompt]);
  });

  it('uses the last local writes when reads fail and hides failed deletions and clears', async () => {
    const { faults } = installStorage();
    await putThread(thread);
    await putMessage(reply);
    await putAttachment(attachment);
    faults.read = true;
    expect(await listThreads()).toEqual([thread]);
    expect(await getThread(thread.id)).toEqual(thread);
    expect(await listMessages(thread.id)).toEqual([reply]);
    faults.read = false;
    faults.write = 'abort';
    await deleteMessage(reply.id);
    expect(await listMessages(thread.id)).toEqual([]);
    await deleteThread(thread.id);
    expect(await listThreads()).toEqual([]);
    expect(await getThread(thread.id)).toBeNull();
    expect(await getAttachment(attachment.id)).toBeNull();
    await clearAllChatData();
    expect(await listThreads()).toEqual([]);
    expect(await listMessages(thread.id)).toEqual([]);
    const fresh = { ...thread, id: 'thr_fresh' };
    await putThread(fresh);
    expect(await listThreads()).toEqual([fresh]);
  });

  it('skips corrupt rows and salvages usable text and references from damaged turns', async () => {
    const { records } = installStorage();
    records.threads.set(thread.id, thread);
    records.threads.set('broken', { ...thread, id: 'broken', title: {} });
    records.threads.set('invalid', { ...thread, id: 'invalid', updatedAt: NaN });
    records.threads.set('missing', null);
    expect(await listThreads()).toEqual([thread]);
    expect(await getThread('broken')).toBeNull();
    records.messages.set('empty', null);
    records.messages.set('placeholder', { ...reply, id: 'placeholder', content: '' });
    records.messages.set('other', { ...reply, threadId: 'thr_other' });
    records.messages.set('bad', { ...reply, role: 'system' });
    records.messages.set('wrong', { ...reply, content: {} });
    const ref = { id: attachment.id, kind: 'user-vision', mimeType: attachment.mimeType };
    const source = { title: 'Example', url: 'https://example.com' };
    records.messages.set(reply.id, {
      ...reply,
      attachments: [null, ref, { ...ref, name: {} }],
      citations: [null, { ...source, title: [] }, source],
      receiptMeta: { modelServed: {} },
      reasoning: 1,
      error: 'Quota',
      errorContext: { code: 'user_rpd_exceeded', exhaustedProviders: [null] },
    });
    expect(await listMessages(thread.id)).toEqual([
      {
        ...reply,
        attachments: [ref],
        citations: [source],
        error: 'Quota',
      },
    ]);
    records.attachments.set(attachment.id, { ...attachment, blob: 'broken' });
    expect(await getAttachment(attachment.id)).toBeNull();
  });
});
