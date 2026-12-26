// SPDX-License-Identifier: AGPL-3.0-only
import type { OpenAiChatCompletion } from './types.js';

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

function findEarliestStopIndex(text: string, stops: readonly string[]): number {
  let earliest = -1;
  for (const stop of stops) {
    const idx = text.indexOf(stop);
    if (idx !== -1 && (earliest === -1 || idx < earliest)) {
      earliest = idx;
    }
  }
  return earliest;
}

/**
 * Enforces caller-requested `stop` sequences locally on a non-streaming completion
 * when the upstream route cannot accept `stop`.
 */
export function applyStopSequencesToCompletion(
  completion: OpenAiChatCompletion,
  stops: readonly string[],
): OpenAiChatCompletion {
  if (stops.length === 0 || !Array.isArray(completion.choices)) return completion;
  let changed = false;
  const nextChoices = completion.choices.map((choice) => {
    const content = choice?.message?.content;
    if (typeof content !== 'string' || content.length === 0) return choice;
    const stopIdx = findEarliestStopIndex(content, stops);
    if (stopIdx === -1) return choice;
    changed = true;
    return {
      ...choice,
      message: {
        ...choice.message,
        content: content.slice(0, stopIdx),
      },
      finish_reason: 'stop',
    };
  });
  return changed ? { ...completion, choices: nextChoices } : completion;
}

interface ChoiceStopState {
  buf: string;
  stopped: boolean;
}

/**
 * Enforces caller-requested `stop` sequences locally across SSE streaming chunks
 * using a bounded carry-over buffer (`maxStopLen - 1` chars per choice index),
 * preventing partial or cross-chunk stop sequences from leaking downstream.
 */
export function applyStopSequencesToSseStream(
  stream: ReadableStream<Uint8Array>,
  stops: readonly string[],
): ReadableStream<Uint8Array> {
  if (stops.length === 0) return stream;
  const maxStopLen = Math.max(...stops.map((s) => s.length));
  const holdback = Math.max(0, maxStopLen - 1);
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const states = new Map<number, ChoiceStopState>();
  let lineRemainder = '';
  let lastMeta: { id?: unknown; object?: unknown; created?: unknown; model?: unknown } | null = null;
  let closed = false;
  let sawDone = false;

  const getState = (idx: number): ChoiceStopState => {
    let st = states.get(idx);
    if (!st) {
      st = { buf: '', stopped: false };
      states.set(idx, st);
    }
    return st;
  };

  const emitFlushFrames = (controller: ReadableStreamDefaultController<Uint8Array>): void => {
    for (const [idx, st] of states.entries()) {
      if (st.stopped || st.buf.length === 0) continue;
      const text = st.buf;
      st.buf = '';
      const frame = {
        ...(lastMeta?.id !== undefined ? { id: lastMeta.id } : {}),
        object: lastMeta?.object ?? 'chat.completion.chunk',
        ...(lastMeta?.created !== undefined ? { created: lastMeta.created } : {}),
        ...(lastMeta?.model !== undefined ? { model: lastMeta.model } : {}),
        choices: [{ index: idx, delta: { content: text }, finish_reason: null }],
      };
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
    }
  };

  const processDataPayload = (
    rawData: string,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ): boolean => {
    if (rawData === '[DONE]') {
      emitFlushFrames(controller);
      sawDone = true;
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      return false;
    }

    let parsed: Record<string, unknown>;
    try {
      const val = JSON.parse(rawData) as unknown;
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        controller.enqueue(encoder.encode(`data: ${rawData}\n\n`));
        return false;
      }
      parsed = val as Record<string, unknown>;
    } catch {
      controller.enqueue(encoder.encode(`data: ${rawData}\n\n`));
      return false;
    }

    lastMeta = {
      id: parsed.id ?? lastMeta?.id,
      object: parsed.object ?? lastMeta?.object,
      created: parsed.created ?? lastMeta?.created,
      model: parsed.model ?? lastMeta?.model,
    };

    const choices = parsed.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(parsed)}\n\n`));
      return false;
    }

    const outChoices: Record<string, unknown>[] = [];
    let triggeredStopNow = false;
    for (const rawChoice of choices) {
      if (!rawChoice || typeof rawChoice !== 'object' || Array.isArray(rawChoice)) continue;
      const choice = rawChoice as Record<string, unknown>;
      const idx = typeof choice.index === 'number' ? choice.index : 0;
      const st = getState(idx);
      if (st.stopped) continue;

      const delta =
        choice.delta && typeof choice.delta === 'object' && !Array.isArray(choice.delta)
          ? ({ ...(choice.delta as Record<string, unknown>) } as Record<string, unknown>)
          : {};
      const chunkContent = typeof delta.content === 'string' ? delta.content : '';
      const hasFinish = choice.finish_reason !== null && choice.finish_reason !== undefined;

      if (chunkContent.length > 0) {
        st.buf += chunkContent;
        const stopIdx = findEarliestStopIndex(st.buf, stops);
        if (stopIdx !== -1) {
          const emitText = st.buf.slice(0, stopIdx);
          st.buf = '';
          st.stopped = true;
          triggeredStopNow = true;
          if (emitText.length > 0) {
            delta.content = emitText;
          } else {
            delete delta.content;
          }
          outChoices.push({ ...choice, delta, finish_reason: 'stop' });
          continue;
        }
        if (hasFinish) {
          delta.content = st.buf;
          st.buf = '';
          outChoices.push({ ...choice, delta });
          continue;
        }
        const safeLen = Math.max(0, st.buf.length - holdback);
        if (safeLen > 0) {
          delta.content = st.buf.slice(0, safeLen);
          st.buf = st.buf.slice(safeLen);
        } else {
          delete delta.content;
          if (Object.keys(delta).length === 0) {
            continue;
          }
        }
        outChoices.push({ ...choice, delta });
        continue;
      }

      if (hasFinish && st.buf.length > 0) {
        delta.content = st.buf;
        st.buf = '';
      }
      outChoices.push({ ...choice, delta });
    }

    if (outChoices.length > 0) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ ...parsed, choices: outChoices })}\n\n`),
      );
    }

    if (triggeredStopNow) {
      const allStopped = states.size > 0 && [...states.values()].every((s) => s.stopped);
      if (allStopped) {
        sawDone = true;
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        return true;
      }
    }
    return false;
  };

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      reader = stream.getReader();
      try {
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          lineRemainder += decoder.decode(value, { stream: true });
          let newlineIdx = lineRemainder.indexOf('\n');
          while (newlineIdx !== -1) {
            const rawLine = lineRemainder.slice(0, newlineIdx).replace(/\r$/, '');
            lineRemainder = lineRemainder.slice(newlineIdx + 1);
            if (rawLine.startsWith('data:')) {
              const payload = rawLine.slice(5).trim();
              const stopNow = processDataPayload(payload, controller);
              if (stopNow) {
                closed = true;
                await reader.cancel().catch(() => {});
                controller.close();
                return;
              }
            } else if (rawLine.startsWith(':')) {
              controller.enqueue(encoder.encode(`${rawLine}\n`));
            }
            newlineIdx = lineRemainder.indexOf('\n');
          }
        }
        lineRemainder += decoder.decode();
        if (lineRemainder.trim().startsWith('data:')) {
          processDataPayload(lineRemainder.trim().slice(5).trim(), controller);
        }
        if (!sawDone) {
          emitFlushFrames(controller);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        reader?.releaseLock();
      }
    },
    async cancel(reason) {
      closed = true;
      await reader?.cancel(reason).catch(() => {});
    },
  });
}
