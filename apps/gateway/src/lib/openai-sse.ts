// SPDX-License-Identifier: AGPL-3.0-only
import { IncrementalSseFrameSplitter } from './sse-frame-splitter.js';

export function sseFields(frame: string) {
  const dataLines: string[] = [];
  const fields: string[] = [];
  let event = '';
  for (const line of frame.split(/\r\n?|\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('data:') || trimmed === 'data') {
      dataLines.push(trimmed.slice(5).trimStart());
    } else {
      // Only a locally signed trailer can annotate bytes emitted by Wireseal.
      if (/^:\s*wireseal-receipt(?:\s|$)/i.test(trimmed)) continue;
      if (trimmed.startsWith('event:')) event = trimmed.slice(6).trim();
      fields.push(line);
    }
  }
  return { dataLines, fields, event };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validStreamChoices(choices: unknown): boolean {
  if (choices === undefined) return true; // standalone usage or metadata
  return Array.isArray(choices) && choices.every((choice: unknown) => {
    if (!record(choice)) return false;
    const { index, delta, finish_reason: reason } = choice;
    if (index != null && (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0)) return false;
    if (reason != null && typeof reason !== 'string') return false;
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
  if ((event.toLowerCase() === 'error' || payload?.type === 'error') && !payload?.error) {
    payload = { error: payload ?? { message: data || 'Upstream streaming error.' } };
  }
  yield { fields, data, payload };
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
