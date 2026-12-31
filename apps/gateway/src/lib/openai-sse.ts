// SPDX-License-Identifier: AGPL-3.0-only
import { IncrementalSseFrameSplitter } from './sse-frame-splitter.js';

const RECEIPT_COMMENT_RE = /^:\s*wireseal-receipt(?:\s|$)/i;
const LINE_SPLIT_RE = /\r\n?|\n/;

export function sseFields(frame: string) {
  const dataLines: string[] = [];
  const fields: string[] = [];
  let event = '';
  if (!frame.includes('\n') && !frame.includes('\r')) {
    const trimmed = frame.trim();
    if (trimmed.startsWith('data:') || trimmed === 'data') {
      dataLines.push(trimmed.slice(5).trimStart());
    } else if (!RECEIPT_COMMENT_RE.test(trimmed)) {
      if (trimmed.startsWith('event:')) event = trimmed.slice(6).trim();
      fields.push(frame);
    }
    return { dataLines, fields, event };
  }
  for (const line of frame.split(LINE_SPLIT_RE)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('data:') || trimmed === 'data') {
      dataLines.push(trimmed.slice(5).trimStart());
    } else {
      // Only a locally signed trailer can annotate bytes emitted by Wireseal.
      if (RECEIPT_COMMENT_RE.test(trimmed)) continue;
      if (trimmed.startsWith('event:')) event = trimmed.slice(6).trim();
      fields.push(line);
    }
  }
  return { dataLines, fields, event };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Normalize just-decoded provider fields before stop matching, unmasking and protocol translation. */
export function normalizeOpenAiFields(payload: unknown, kind: 'message' | 'delta'): void {
  if (!record(payload) || !Array.isArray(payload.choices)) return;
  if (typeof payload.id === 'number' && Number.isSafeInteger(payload.id)) payload.id = String(payload.id);
  if (typeof payload.id !== 'string' || !payload.id.trim()) delete payload.id;
  if (typeof payload.created !== 'number' || !Number.isSafeInteger(payload.created) || payload.created < 0) delete payload.created;
  for (const choice of payload.choices) {
    const message = choice?.[kind];
    if (!record(message)) continue;
    const { content } = message;
    if (Array.isArray(content) && content.every(part =>
      record(part) && (part.type === 'text' || part.type === 'output_text') && typeof part.text === 'string')) {
      message.content = content.map(part => part.text).join('');
    }
  }
}

export function validChoiceMetadata(choice: Record<string, unknown>): boolean {
  const { index, finish_reason: reason } = choice;
  return (index == null || (typeof index === 'number' && Number.isSafeInteger(index) && index >= 0)) &&
    (reason == null || typeof reason === 'string');
}

export function validStreamChoices(choices: unknown): boolean {
  if (choices === undefined) return true; // standalone usage or metadata
  return Array.isArray(choices) && choices.every((choice: unknown) => {
    if (!record(choice) || !validChoiceMetadata(choice)) return false;
    const { delta } = choice;
    if (delta == null) return true;
    return record(delta) && (delta.content == null || typeof delta.content === 'string' || Array.isArray(delta.content));
  });
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function hasFunctionDelta(value: unknown): boolean {
  return record(value) && (hasText(value.name) || hasText(value.arguments));
}

/** Share the definition of a productive delta between hedging and TTFT measurement. */
export function hasUsefulOpenAiDelta(choices: unknown): boolean {
  if (!Array.isArray(choices)) return false;
  for (const choice of choices) {
    const delta = choice?.delta;
    if (!record(delta)) continue;
    if (hasText(delta.content) || hasText(delta.reasoning_content) || hasText(delta.reasoning) ||
        hasText(delta.refusal) || hasFunctionDelta(delta.function_call)) return true;
    if (Array.isArray(delta.tool_calls) && delta.tool_calls.some(call => hasFunctionDelta(call?.function))) return true;
    if (Array.isArray(delta.content) && delta.content.length > 0) return true;
    if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.some(d => hasText(d?.text) || hasText(d?.summary))) return true;
    if (record(delta.audio) && hasText(delta.audio.data)) return true;
  }
  return false;
}

interface OpenAiEvent {
  readonly fields: string[];
  readonly data: string;
  readonly payload: Record<string, unknown> | null;
}

/** Join a real multiline event first. Some providers omit the blank line between JSON events. */
export function* openAiEvents(frame: string): Generator<OpenAiEvent> {
  const { fields, dataLines, event } = sseFields(frame);
  const data = dataLines.join('\n').trim();
  let payload: Record<string, unknown> | null = null;
  if (data && data !== '[DONE]') {
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed;
    } catch {
      if (dataLines.length > 1 && event.toLowerCase() !== 'error') {
        for (const [i, line] of dataLines.entries()) {
          if (line) yield* openAiEvents([...(i === 0 ? fields : []), 'data: ' + line].join('\n'));
        }
        return;
      }
    }
  }
  normalizeOpenAiFields(payload, 'delta');
  if ((event.toLowerCase() === 'error' || payload?.type === 'error') && !payload?.error) {
    payload = { error: payload ?? { message: data || 'Upstream streaming error.' } };
  }
  yield { fields, data, payload };
}

/** Release the lock immediately even if an upstream cancellation hangs or fails. */
export function cancelSseReader(reader: ReadableStreamDefaultReader<Uint8Array>, reason?: unknown): void {
  try {
    void reader.cancel(reason).catch(() => {});
  } catch {
    // Node can throw synchronously when a terminated translator still has queued frames.
  }
  reader.releaseLock();
}

type Controller = TransformStreamDefaultController<Uint8Array>;

/** Both public translators share event framing, terminal guards and transport EOF handling. */
export function translateOpenAiSse<T>(
  source: ReadableStream<Uint8Array>,
  processChunk: (controller: Controller, chunk: T) => void,
  finalize: (controller: Controller, sawDone: boolean) => void,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const splitter = new IncrementalSseFrameSplitter('normalize');
  let finished = false;

  function processFrame(frame: string, controller: Controller) {
    for (const { data, payload } of openAiEvents(frame)) {
      if (finished) return;
      if (payload) {
        processChunk(controller, payload as T);
        if (payload.error) finished = true;
      } else if (data === '[DONE]') {
        finished = true;
        finalize(controller, true);
      }
    }
  }

  return source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      for (const { frame } of splitter.push(decoder.decode(chunk, { stream: true }))) {
        processFrame(frame, controller);
        if (finished) {
          controller.terminate();
          return;
        }
      }
    },
    flush(controller) {
      const remaining = decoder.decode();
      if (remaining) {
        for (const { frame } of splitter.push(remaining)) {
          processFrame(frame, controller);
          if (finished) return;
        }
      }
      const tail = splitter.flush();
      if (tail.trim() && !finished) processFrame(tail, controller);
      if (!finished) finalize(controller, false);
    },
  }));
}
