// SPDX-License-Identifier: AGPL-3.0-only
import { openAiEvents } from '../openai-sse.js';
import { IncrementalSseFrameSplitter, MAX_UPSTREAM_SSE_FRAME_CHARS, type SseFrameChunk } from '../sse-frame-splitter.js';
import type { OpenAiChatCompletion, OpenAiChatCompletionChoice } from './types.js';

export function normalizeStopSequences(stop: unknown): string[] {
  if (typeof stop === 'string') {
    return stop.length > 0 ? [stop] : [];
  }
  if (!Array.isArray(stop)) return [];
  const unique = new Set<string>();
  for (const item of stop) {
    if (typeof item === 'string' && item.length > 0) {
      unique.add(item);
    }
  }
  return [...unique];
}

// An enumerable symbol survives internal choice spreads (including unmasking)
// without adding a field to the public Chat Completions JSON.
const localStop = Symbol('localStop');

export function getLocalStopSequence(
  choice?: OpenAiChatCompletionChoice & { [localStop]?: string },
): string | null {
  return choice?.[localStop] ?? null;
}

function splitsCharacter(text: string, offset: number): boolean {
  return offset > 0 && (text.codePointAt(offset - 1) ?? 0) > 0xffff;
}

/** Earliest start wins. At equal starts the caller's stop order breaks ties. */
function scan(text: string, stops: readonly string[], final: boolean) {
  let safe = text.length;
  let match: string | null = null;
  for (const stop of stops) {
    if (!stop) continue;
    const index = text.indexOf(stop);
    if (index >= 0 && index < safe) {
      safe = index;
      match = stop;
    }
    if (final) continue;
    // A longer stop starting earlier (or a preferred stop at the same
    // position) may still win. Retain the match itself until that is known.
    for (let i = Math.max(0, text.length - stop.length + 1); i < safe; i++) {
      if (text[i] === stop[0] && stop.startsWith(text.slice(i))) {
        safe = i;
        match = null;
        break;
      }
    }
  }
  if (splitsCharacter(text, safe) ||
      (!final && safe === text.length && /[\uD800-\uDBFF]$/.test(text))) {
    safe--;
  }
  return { safe, match };
}

export function applyStopSequencesToCompletion(
  completion: OpenAiChatCompletion,
  stops: readonly string[],
): OpenAiChatCompletion {
  if (stops.length === 0 || !Array.isArray(completion.choices)) return completion;
  let changed = false;
  const choices = completion.choices.map((choice) => {
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content) return choice;
    const { safe, match } = scan(content, stops, true);
    if (!match) return choice;
    changed = true;
    const { tool_calls, function_call, ...message } = choice.message;
    return {
      ...choice,
      message: { ...message, content: content.slice(0, safe) },
      finish_reason: 'stop',
      [localStop]: match,
    };
  });
  return changed ? { ...completion, choices } : completion;
}

type Fields = Record<string, unknown>;
interface ChoiceState {
  text: string;
  // Offsets keep non-text deltas in their original positions if a prefix fails.
  pending: { offset: number; delta: Fields }[];
  finished: boolean;
}

/** Pull only to the next deliverable event. Stop prefixes span text deltas, never tool arguments. */
export function applyStopSequencesToSseStream(
  stream: ReadableStream<Uint8Array>,
  stops: readonly string[],
): ReadableStream<Uint8Array> {
  if (stops.length === 0) return stream;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const splitter = new IncrementalSseFrameSplitter('normalize', MAX_UPSTREAM_SSE_FRAME_CHARS);
  const states = new Map<number, ChoiceState>();
  let frames: SseFrameChunk[] = [];
  let cursor = 0;
  let eof = false;
  let closed = false;
  let meta: Fields = {};
  let emitted = false;

  function emit(controller: ReadableStreamDefaultController<Uint8Array>, frame: string) {
    emitted = true;
    controller.enqueue(encoder.encode(frame + '\n\n'));
  }

  function close(controller: ReadableStreamDefaultController<Uint8Array>) {
    closed = true;
    if (!eof) void reader.cancel().catch(() => {});
    reader.releaseLock();
    controller.close();
  }

  function processChoice(
    controller: ReadableStreamDefaultController<Uint8Array>,
    index: number,
    choice: Fields,
    envelope: Fields,
    final = false,
  ): boolean {
    const state = states.get(index) ?? { text: '', pending: [], finished: false };
    if (state.finished) return false;
    states.set(index, state);
    const delta = { ...(choice.delta as Fields) };
    const content = typeof delta.content === 'string' ? delta.content : '';
    if (content) delete delta.content;
    const hasFinish = Boolean(choice.finish_reason);
    state.text += content;
    const { safe, match } = scan(state.text, stops, final || hasFinish);

    const write = (value: Fields, last = false) => {
      const out = last
        ? { ...choice, index, delta: value, ...(match ? { finish_reason: 'stop', stop_sequence: match } : {}) }
        : { index, delta: value, finish_reason: null };
      emit(controller, 'data: ' + JSON.stringify({ ...(last ? envelope : meta), choices: [out] }));
    };

    let offset = 0;
    let consumed = 0;
    for (const item of state.pending) {
      if (item.offset > safe) break;
      // A provider can even put a reasoning delta between escaped UTF-16 halves.
      const end = splitsCharacter(state.text, item.offset) ? item.offset + 1 : item.offset;
      if (end > offset) write({ content: state.text.slice(offset, end) });
      offset = end;
      consumed++;
      if (match) {
        delete item.delta.tool_calls;
        delete item.delta.function_call;
      }
      if (Object.keys(item.delta).length) write(item.delta);
    }
    const prefix = state.text.slice(offset, safe);
    state.text = state.text.slice(safe);
    if (consumed) state.pending.splice(0, consumed);
    if (safe) {
      for (const item of state.pending) item.offset -= safe;
    }
    if (match) {
      state.finished = true;
      state.pending.length = 0;
      state.text = '';
      write(prefix ? { content: prefix } : {}, true);
      return true;
    }

    if (state.text) {
      if (prefix) write({ content: prefix });
      if (Object.keys(delta).length) {
        state.pending.push({ offset: state.text.length, delta });
      }
    } else {
      if (prefix) delta.content = prefix;
      if (!final || prefix) write(delta, true);
    }
    state.finished = hasFinish || final;
    return false;
  }

  function flush(controller: ReadableStreamDefaultController<Uint8Array>) {
    for (const index of states.keys()) {
      processChoice(controller, index, { finish_reason: null }, meta, true);
    }
  }

  function processFrame(frame: string, controller: ReadableStreamDefaultController<Uint8Array>) {
    for (const { fields, data, payload } of openAiEvents(frame)) {
      if (!payload && data === '[DONE]') {
        flush(controller);
        emit(controller, 'data: [DONE]');
        close(controller);
        return;
      }
      if (payload?.error) {
        emit(controller, 'data: ' + JSON.stringify(payload));
        close(controller);
        return;
      }
      if (!payload || !Array.isArray(payload.choices) || !payload.choices.length) {
        const lines = [...fields];
        if (data) lines.push('data: ' + (payload ? JSON.stringify(payload) : data));
        if (lines.length) emit(controller, lines.join('\n'));
        continue;
      }

      const { id, model, object, created } = payload;
      meta = { id, model, object, created };
      let matched = false;
      for (const [pos, choice] of payload.choices.entries()) {
        if (!choice || typeof choice !== 'object') continue;
        const index = typeof choice.index === 'number' ? choice.index : pos;
        if (processChoice(controller, index, choice, payload)) matched = true;
      }
      if (matched && [...states.values()].every(s => s.finished)) {
        emit(controller, 'data: [DONE]');
        close(controller);
        return;
      }
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      emitted = false;
      try {
        while (!closed && !emitted) {
          if (cursor < frames.length) {
            processFrame(frames[cursor++]!.frame, controller);
            continue;
          }
          if (eof) {
            flush(controller);
            close(controller);
            return;
          }
          const { done, value } = await reader.read();
          if (closed) return;
          cursor = 0;
          if (done) {
            eof = true;
            const tail = splitter.flush() + decoder.decode();
            frames = tail.trim() ? [{ frame: tail, delimiter: '' }] : [];
          } else {
            frames = splitter.push(decoder.decode(value, { stream: true }));
          }
        }
      } catch (err) {
        if (closed) return;
        closed = true;
        void reader.cancel(err).catch(() => {});
        reader.releaseLock();
        controller.error(err);
      }
    },
    cancel(reason) {
      closed = true;
      void reader.cancel(reason).catch(() => {});
      reader.releaseLock();
    },
  }, { highWaterMark: 0 });
}
