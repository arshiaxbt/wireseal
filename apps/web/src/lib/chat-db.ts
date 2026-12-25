'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import type { WiresealErrorContext } from '@wireseal/shared/header-constants';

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

// Graceful in-memory fallback when IndexedDB is unavailable (private browsing, restricted storage, SSR/tests)
const memoryThreads = new Map<string, ChatThread>();
const memoryMessages = new Map<string, ChatMessage>();
const memoryAttachments = new Map<string, ChatAttachment>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  try {
    return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

function openChatDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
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
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        resolve(null);
      };

      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function runIdbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function createChatId(prefix: 'thr' | 'msg' | 'att'): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function listThreads(): Promise<ChatThread[]> {
  const db = await openChatDb();
  if (!db) {
    return Array.from(memoryThreads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  try {
    const tx = db.transaction(STORE_THREADS, 'readonly');
    const store = tx.objectStore(STORE_THREADS);
    const items = (await runIdbRequest(store.getAll())) as ChatThread[];
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return Array.from(memoryThreads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export async function getThread(id: string): Promise<ChatThread | null> {
  const db = await openChatDb();
  if (!db) {
    return memoryThreads.get(id) ?? null;
  }
  try {
    const tx = db.transaction(STORE_THREADS, 'readonly');
    const item = (await runIdbRequest(tx.objectStore(STORE_THREADS).get(id))) as ChatThread | undefined;
    return item ?? null;
  } catch {
    return memoryThreads.get(id) ?? null;
  }
}

export async function putThread(thread: ChatThread): Promise<void> {
  memoryThreads.set(thread.id, thread);
  const db = await openChatDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_THREADS, 'readwrite');
    tx.objectStore(STORE_THREADS).put(thread);
    await waitForTransaction(tx);
  } catch {
    // Keep in-memory fallback cleanly
  }
}

export async function deleteThread(threadId: string): Promise<void> {
  memoryThreads.delete(threadId);
  for (const [id, msg] of memoryMessages.entries()) {
    if (msg.threadId === threadId) memoryMessages.delete(id);
  }
  for (const [id, att] of memoryAttachments.entries()) {
    if (att.threadId === threadId) memoryAttachments.delete(id);
  }

  const db = await openChatDb();
  if (!db) return;
  try {
    const tx = db.transaction([STORE_THREADS, STORE_MESSAGES, STORE_ATTACHMENTS], 'readwrite');
    tx.objectStore(STORE_THREADS).delete(threadId);

    const msgIndex = tx.objectStore(STORE_MESSAGES).index('threadId');
    const msgKeys = await runIdbRequest(msgIndex.getAllKeys(IDBKeyRange.only(threadId)));
    for (const key of msgKeys) {
      tx.objectStore(STORE_MESSAGES).delete(key);
    }

    const attIndex = tx.objectStore(STORE_ATTACHMENTS).index('threadId');
    const attKeys = await runIdbRequest(attIndex.getAllKeys(IDBKeyRange.only(threadId)));
    for (const key of attKeys) {
      tx.objectStore(STORE_ATTACHMENTS).delete(key);
    }

    await waitForTransaction(tx);
  } catch {
    // In-memory state already cleaned up
  }
}

export async function listMessages(threadId: string): Promise<ChatMessage[]> {
  const db = await openChatDb();
  if (!db) {
    return Array.from(memoryMessages.values())
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readonly');
    const index = tx.objectStore(STORE_MESSAGES).index('threadId');
    const items = (await runIdbRequest(index.getAll(IDBKeyRange.only(threadId)))) as ChatMessage[];
    return items.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return Array.from(memoryMessages.values())
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
}

export async function putMessage(message: ChatMessage): Promise<void> {
  memoryMessages.set(message.id, message);
  const db = await openChatDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    tx.objectStore(STORE_MESSAGES).put(message);
    await waitForTransaction(tx);
  } catch {
    // Keep in-memory fallback cleanly
  }
}

export async function deleteMessage(messageId: string): Promise<void> {
  memoryMessages.delete(messageId);
  const db = await openChatDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    tx.objectStore(STORE_MESSAGES).delete(messageId);
    await waitForTransaction(tx);
  } catch {
    // Ignore IDB failure
  }
}

export async function putAttachment(attachment: ChatAttachment): Promise<void> {
  const db = await openChatDb();
  if (!db) {
    memoryAttachments.set(attachment.id, attachment);
    return;
  }
  try {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
    tx.objectStore(STORE_ATTACHMENTS).put(attachment);
    await waitForTransaction(tx);
    memoryAttachments.delete(attachment.id);
  } catch {
    // Fallback to in-memory map only if IndexedDB write fails
    memoryAttachments.set(attachment.id, attachment);
  }
}

export async function getAttachment(id: string): Promise<ChatAttachment | null> {
  const db = await openChatDb();
  if (!db) {
    return memoryAttachments.get(id) ?? null;
  }
  try {
    const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
    const item = (await runIdbRequest(
      tx.objectStore(STORE_ATTACHMENTS).get(id),
    )) as ChatAttachment | undefined;
    return item ?? memoryAttachments.get(id) ?? null;
  } catch {
    return memoryAttachments.get(id) ?? null;
  }
}

export function getMemoryAttachmentCountForTests(): number {
  return memoryAttachments.size;
}

export function resetChatDbConnectionForTests(): void {
  dbPromise = null;
  memoryThreads.clear();
  memoryMessages.clear();
  memoryAttachments.clear();
}

export async function clearAllChatData(): Promise<void> {
  memoryThreads.clear();
  memoryMessages.clear();
  memoryAttachments.clear();
  const db = await openChatDb();
  if (!db) return;
  try {
    const tx = db.transaction([STORE_THREADS, STORE_MESSAGES, STORE_ATTACHMENTS], 'readwrite');
    tx.objectStore(STORE_THREADS).clear();
    tx.objectStore(STORE_MESSAGES).clear();
    tx.objectStore(STORE_ATTACHMENTS).clear();
    await waitForTransaction(tx);
  } catch {
    // Ignore IDB failure
  }
}
