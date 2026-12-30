'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import type { WiresealErrorContext } from '@wireseal/shared/header-constants';
import { isAttachment, isThread, readMessage } from './chat-records';

export interface WebCitation {
  readonly title: string;
  readonly url: string;
  readonly snippet?: string;
}

export interface ChatTurnReceiptMeta {
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly keyId?: string | null;
  readonly modelRequested: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly proofTier: string | null;
  readonly quotaSource: string | null;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly promptTokens?: number | null;
  readonly completionTokens?: number | null;
  readonly failoverCount: number;
  readonly failoverReason: string | null;
  readonly compatFallback?: string | null;
  readonly zdrEnforced: boolean;
  readonly neverStopActive: boolean;
  readonly redactedCount: number;
  readonly cacheStatus: string | null;
  readonly webSearchActive: boolean;
  readonly webSourcesCount: number;
  readonly silentSwapDetected: boolean;
  readonly toolCallSafety: string | null;
  readonly persisted: boolean;
}

export interface ChatMessageAttachmentRef {
  readonly id: string;
  readonly kind: 'user-vision' | 'user-ocr' | 'generated-image';
  readonly mimeType: string;
  readonly name?: string;
  readonly width?: number;
  readonly height?: number;
}

export interface ChatMessage {
  readonly id: string;
  readonly threadId: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly reasoning?: string;
  readonly thinkingDurationMs?: number;
  readonly attachments?: readonly ChatMessageAttachmentRef[];
  readonly citations?: readonly WebCitation[];
  readonly receiptMeta?: ChatTurnReceiptMeta;
  readonly modelId?: string;
  readonly error?: string;
  readonly errorContext?: WiresealErrorContext;
  readonly createdAt: number;
}

export interface ChatThread {
  readonly id: string;
  readonly title: string;
  readonly modelId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ChatAttachment {
  readonly id: string;
  readonly threadId: string;
  readonly mimeType: string;
  readonly name?: string;
  readonly width?: number;
  readonly height?: number;
  readonly blob: Blob;
  readonly createdAt: number;
}

const DB_NAME = 'wireseal_chat_v1';
const DB_VERSION = 1;
const STORE_THREADS = 'threads';
const STORE_MESSAGES = 'messages';
const STORE_ATTACHMENTS = 'attachments';

// Pending and failed writes override disk. Successfully saved rows are only a
// fallback on read failure, so another tab can still edit or delete them.
interface LocalRow<T> {
  readonly value: T;
  saved: boolean;
}

const memoryThreads = new Map<string, LocalRow<ChatThread>>();
const memoryMessages = new Map<string, LocalRow<ChatMessage>>();
const memoryAttachments = new Map<string, ChatAttachment>();
const deletedThreads = new Set<string>();
const deletedMessages = new Set<string>();
const deletedAttachments = new Map<string, string>();
let cleared = false;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let storageWarning = false;
const storageListeners = new Set<() => void>();

export function subscribeToChatStorage(listener: () => void): () => void {
  storageListeners.add(listener);
  return () => storageListeners.delete(listener);
}

export function hasChatStorageWarning(): boolean {
  return storageWarning;
}

function setStorageWarning(value: boolean): void {
  if (storageWarning === value) return;
  storageWarning = value;
  for (const listener of storageListeners) listener();
}

function openChatDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let unavailable = false;
    const fallback = () => {
      unavailable = true;
      clearTimeout(timer);
      setStorageWarning(true);
      resolve(null);
    };
    // Some restricted storage implementations never settle the open request.
    const timer = setTimeout(fallback, 3000);
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_THREADS)) {
            const threadsStore = db.createObjectStore(STORE_THREADS, { keyPath: 'id' });
            threadsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
            const messagesStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
            messagesStore.createIndex('threadId', 'threadId', { unique: false });
            messagesStore.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_ATTACHMENTS)) {
            const attachmentsStore = db.createObjectStore(STORE_ATTACHMENTS, { keyPath: 'id' });
            attachmentsStore.createIndex('threadId', 'threadId', { unique: false });
          }
        } catch {
          fallback();
          request.transaction?.abort();
        }
      };

      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        if (unavailable) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = fallback;
      request.onblocked = fallback;
    } catch {
      fallback();
    }
  });

  return dbPromise;
}

async function read(storeName: string, request: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const db = await openChatDb();
  if (!db || cleared) return null;
  try {
    const tx = db.transaction(storeName, 'readonly');
    const req = request(tx.objectStore(storeName));
    const success = await new Promise<boolean>((resolve) => {
      req.onsuccess = () => resolve(true);
      req.onerror = tx.onabort = () => resolve(false);
    });
    // Accessing the result may itself fail during deserialization.
    return success ? req.result : null;
  } catch {
    return null;
  }
}

// Quota errors can arrive at commit time, after a successful put request.
async function write(stores: string | string[], action: (tx: IDBTransaction) => void): Promise<boolean> {
  const db = await openChatDb();
  if (!db) return false;
  try {
    const tx = db.transaction(stores, 'readwrite');
    const saved = await new Promise<boolean>((resolve) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = tx.onabort = () => resolve(false);
      try {
        action(tx);
      } catch {
        // Roll back any requests queued before a synchronous failure.
        resolve(false);
        tx.abort();
      }
    });
    if (saved) return true;
  } catch {
    // The database can close between open() and transaction().
  }
  setStorageWarning(true);
  return false;
}

// A synchronous failure in a nested IDB callback happens after write()'s
// try/catch. Roll back the entire change and use its usual memory fallback.
function withinTransaction(tx: IDBTransaction, apply: () => void): () => void {
  return () => {
    try {
      apply();
    } catch {
      tx.abort();
    }
  };
}

function mergeRows<T extends { id: string }>(
  stored: T[] | null,
  local: Map<string, LocalRow<T>>,
  deleted: Set<string>,
): T[] {
  const rows = new Map(stored?.map((row) => [row.id, row]));
  for (const [id, row] of local) {
    if (!stored || !row.saved) rows.set(id, row.value);
  }
  for (const id of deleted) rows.delete(id);
  return Array.from(rows.values());
}

export function createChatId(prefix: 'thr' | 'msg' | 'att'): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function listThreads(): Promise<ChatThread[]> {
  const rows = await read(STORE_THREADS, (store) => store.getAll());
  const stored = Array.isArray(rows) ? rows.filter(isThread) : null;
  return mergeRows(stored, memoryThreads, deletedThreads).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getThread(id: string): Promise<ChatThread | null> {
  const stored = await read(STORE_THREADS, (store) => store.get(id));
  if (deletedThreads.has(id)) return null;
  const local = memoryThreads.get(id);
  if (local && (!local.saved || stored === null)) return local.value;
  return isThread(stored) && stored.id === id ? stored : null;
}

export async function putThread(thread: ChatThread): Promise<void> {
  const row = { value: thread, saved: false };
  deletedThreads.delete(thread.id);
  memoryThreads.set(thread.id, row);
  row.saved = await write(STORE_THREADS, (tx) => tx.objectStore(STORE_THREADS).put(thread));
}

export async function deleteThread(threadId: string): Promise<void> {
  deletedThreads.add(threadId);
  memoryThreads.delete(threadId);
  for (const [id, { value }] of memoryMessages) {
    if (value.threadId === threadId) memoryMessages.delete(id);
  }
  for (const [id, att] of memoryAttachments) {
    if (att.threadId === threadId) memoryAttachments.delete(id);
  }

  const removed = await write([STORE_THREADS, STORE_MESSAGES, STORE_ATTACHMENTS], (tx) => {
    tx.objectStore(STORE_THREADS).delete(threadId);
    for (const name of [STORE_MESSAGES, STORE_ATTACHMENTS]) {
      const store = tx.objectStore(name);
      const keys = store.index('threadId').getAllKeys(threadId);
      keys.onsuccess = withinTransaction(tx, () => {
        for (const key of keys.result) store.delete(key);
      });
    }
  });
  if (removed) deletedThreads.delete(threadId);
}

export async function listMessages(threadId: string): Promise<ChatMessage[]> {
  const rows = await read(STORE_MESSAGES, (store) => store.index('threadId').getAll(threadId));
  if (deletedThreads.has(threadId)) return [];
  const stored = Array.isArray(rows) ? rows.map(readMessage).filter((row) => row !== null) : null;
  return mergeRows(stored, memoryMessages, deletedMessages)
    .filter((message) => message.threadId === threadId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function putMessage(message: ChatMessage): Promise<void> {
  const row = { value: message, saved: false };
  deletedMessages.delete(message.id);
  memoryMessages.set(message.id, row);
  row.saved = await write(STORE_MESSAGES, (tx) => tx.objectStore(STORE_MESSAGES).put(message));
}

export async function deleteMessage(messageId: string): Promise<void> {
  const local = memoryMessages.get(messageId)?.value;
  deletedMessages.add(messageId);
  memoryMessages.delete(messageId);
  // Regenerating a turn can discard an image. Only remove references owned by
  // this thread, and never an image still used by a different turn.
  const discarded = new Map<string, string>();
  const collect = (message: ChatMessage) => {
    for (const ref of message.attachments ?? []) discarded.set(ref.id, message.threadId);
  };
  const keep = (message: ChatMessage) => {
    if (message.id !== messageId) {
      for (const ref of message.attachments ?? []) discarded.delete(ref.id);
    }
  };
  if (local) collect(local);
  const removed = await write([STORE_MESSAGES, STORE_ATTACHMENTS], (tx) => {
    const messages = tx.objectStore(STORE_MESSAGES);
    const attachments = tx.objectStore(STORE_ATTACHMENTS);
    const target = messages.get(messageId);
    target.onsuccess = withinTransaction(tx, () => {
      const saved = readMessage(target.result);
      if (saved?.id === messageId) collect(saved);
      const threadId = saved?.threadId ?? local?.threadId;
      if (!threadId || !discarded.size) {
        messages.delete(messageId);
        return;
      }
      const turns = messages.index('threadId').getAll(threadId);
      const owned = attachments.index('threadId').getAllKeys(threadId);
      // Requests in one IndexedDB transaction complete in the order queued.
      owned.onsuccess = withinTransaction(tx, () => {
        for (const row of turns.result) {
          const message = readMessage(row);
          if (message) keep(message);
        }
        for (const { value } of memoryMessages.values()) keep(value);
        for (const id of owned.result) {
          if (typeof id === 'string' && discarded.get(id) === threadId) attachments.delete(id);
        }
        messages.delete(messageId);
      });
    });
  });
  if (discarded.size) {
    for (const { value } of memoryMessages.values()) keep(value);
    for (const [id, threadId] of discarded) {
      if (memoryAttachments.get(id)?.threadId === threadId) memoryAttachments.delete(id);
      if (!removed) deletedAttachments.set(id, threadId);
    }
  }
  if (removed) deletedMessages.delete(messageId);
}

export async function putAttachment(attachment: ChatAttachment): Promise<void> {
  deletedAttachments.delete(attachment.id);
  memoryAttachments.set(attachment.id, attachment);
  const saved = await write(STORE_ATTACHMENTS, (tx) => tx.objectStore(STORE_ATTACHMENTS).put(attachment));
  if (saved && !cleared && memoryAttachments.get(attachment.id) === attachment) {
    memoryAttachments.delete(attachment.id);
  }
}

export async function getAttachment(id: string): Promise<ChatAttachment | null> {
  const attachment = memoryAttachments.get(id) ?? (await read(STORE_ATTACHMENTS, (store) => store.get(id)));
  return isAttachment(attachment) &&
    attachment.id === id &&
    deletedAttachments.get(id) !== attachment.threadId &&
    !deletedThreads.has(attachment.threadId)
    ? attachment
    : null;
}

/** @internal */
export function getMemoryAttachmentCountForTests(): number {
  return memoryAttachments.size;
}

function clearMemory(): void {
  memoryThreads.clear();
  memoryMessages.clear();
  memoryAttachments.clear();
  deletedThreads.clear();
  deletedMessages.clear();
  deletedAttachments.clear();
}

/** @internal */
export function resetChatDbConnectionForTests(): void {
  dbPromise = null;
  cleared = false;
  setStorageWarning(false);
  clearMemory();
}

export async function clearAllChatData(): Promise<void> {
  clearMemory();
  // Never bring old rows back into this session if a clear is denied.
  cleared = true;
  const stores = [STORE_THREADS, STORE_MESSAGES, STORE_ATTACHMENTS];
  const removed = await write(stores, (tx) => {
    for (const name of stores) tx.objectStore(name).clear();
  });
  if (removed) {
    cleared = false;
    setStorageWarning(false);
  }
}
