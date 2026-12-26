// SPDX-License-Identifier: AGPL-3.0-only
import type { WiresealErrorContext } from '@wireseal/shared/header-constants';
import type {
  ChatAttachment,
  ChatMessage,
  ChatMessageAttachmentRef,
  ChatThread,
  ChatTurnReceiptMeta,
  WebCitation,
} from './chat-db';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isThread(value: unknown): value is ChatThread {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    typeof value.title === 'string' &&
    isNonEmptyString(value.modelId) &&
    Number.isFinite(value.createdAt) &&
    Number.isFinite(value.updatedAt)
  );
}

function hasAttachmentFields(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.mimeType) &&
    (value.name === undefined || typeof value.name === 'string') &&
    (value.width === undefined || Number.isFinite(value.width)) &&
    (value.height === undefined || Number.isFinite(value.height))
  );
}

export function isAttachment(value: unknown): value is ChatAttachment {
  return (
    hasAttachmentFields(value) &&
    isNonEmptyString(value.threadId) &&
    Number.isFinite(value.createdAt) &&
    value.blob instanceof Blob
  );
}

function isAttachmentRef(value: unknown): value is ChatMessageAttachmentRef {
  return (
    hasAttachmentFields(value) &&
    (value.kind === 'user-vision' || value.kind === 'user-ocr' || value.kind === 'generated-image')
  );
}

function isCitation(value: unknown): value is WebCitation {
  return (
    isRecord(value) &&
    typeof value.title === 'string' &&
    typeof value.url === 'string' &&
    (value.snippet === undefined || typeof value.snippet === 'string')
  );
}

function isReceipt(value: unknown): value is ChatTurnReceiptMeta {
  if (!isRecord(value)) return false;
  return (
    [
      'receiptId',
      'signature',
      'keyId',
      'modelRequested',
      'modelServed',
      'upstreamProvider',
      'proofTier',
      'quotaSource',
      'failoverReason',
      'compatFallback',
      'cacheStatus',
      'toolCallSafety',
    ].every((key) => value[key] == null || typeof value[key] === 'string') &&
    [
      'ttftMs',
      'latencyMs',
      'promptTokens',
      'completionTokens',
      'failoverCount',
      'redactedCount',
      'webSourcesCount',
    ].every((key) => value[key] == null || Number.isFinite(value[key])) &&
    ['zdrEnforced', 'neverStopActive', 'webSearchActive', 'silentSwapDetected', 'persisted'].every(
      (key) => value[key] === undefined || typeof value[key] === 'boolean',
    )
  );
}

function isExhaustedProvider(item: unknown): boolean {
  return (
    isRecord(item) &&
    isNonEmptyString(item.provider) &&
    typeof item.reason === 'string' &&
    Number.isFinite(item.retryAfterSeconds) &&
    Number.isFinite(item.cooldownUntilMs) &&
    (item.status === undefined || Number.isFinite(item.status)) &&
    (item.kind === undefined || typeof item.kind === 'string')
  );
}

// Both gateway error envelopes and previously saved turns can contain invalid provider lists.
export function parseWiresealErrorContext(raw: unknown): WiresealErrorContext | undefined {
  if (!isRecord(raw) || !isNonEmptyString(raw.code)) return undefined;
  if (raw.limitType !== undefined && typeof raw.limitType !== 'string') return undefined;
  if (raw.supportsOAuth !== undefined && typeof raw.supportsOAuth !== 'boolean') return undefined;
  for (const list of [raw.requiredProviders, raw.connectedProviders, raw.suggestedModifiers]) {
    if (list !== undefined && (!Array.isArray(list) || !list.every(isNonEmptyString))) return undefined;
  }
  const exhausted = raw.exhaustedProviders;
  if (exhausted !== undefined && (!Array.isArray(exhausted) || !exhausted.every(isExhaustedProvider))) {
    return undefined;
  }
  return raw as unknown as WiresealErrorContext;
}

// Keep readable text even if an optional part of a stored turn is damaged.
export function readMessage(value: unknown): ChatMessage | null {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.threadId) ||
    (value.role !== 'assistant' && value.role !== 'user') ||
    typeof value.content !== 'string' ||
    typeof value.createdAt !== 'number' ||
    !Number.isFinite(value.createdAt)
  ) {
    return null;
  }

  const message: ChatMessage = {
    id: value.id,
    threadId: value.threadId,
    role: value.role,
    content: value.content,
    createdAt: value.createdAt,
    modelId: isNonEmptyString(value.modelId) ? value.modelId : undefined,
    reasoning: typeof value.reasoning === 'string' ? value.reasoning : undefined,
    thinkingDurationMs:
      typeof value.thinkingDurationMs === 'number' && Number.isFinite(value.thinkingDurationMs)
        ? value.thinkingDurationMs
        : undefined,
    attachments: Array.isArray(value.attachments) ? value.attachments.filter(isAttachmentRef) : undefined,
    citations: Array.isArray(value.citations) ? value.citations.filter(isCitation) : undefined,
    receiptMeta: isReceipt(value.receiptMeta) ? value.receiptMeta : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
    errorContext: parseWiresealErrorContext(value.errorContext),
  };
  // A crash or failed final write can leave just the initial placeholder on disk.
  if (
    !message.content.trim() &&
    !message.reasoning?.trim() &&
    !message.attachments?.length &&
    !message.error &&
    !message.receiptMeta?.receiptId
  ) {
    return null;
  }
  return message;
}
