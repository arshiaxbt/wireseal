// SPDX-License-Identifier: AGPL-3.0-only

export const CHUNK_SIZES = [1, 2, 4, 16, 'frame'] as const;
export type ChunkSize = (typeof CHUNK_SIZES)[number];

const data = (body: unknown) => `data: ${JSON.stringify(body)}\r\n\r\n`;
const tool = (index: number, name?: string, args?: string) =>
  data({
    choices: [
      { index: 0, delta: { tool_calls: [{ index, function: { name, arguments: args } }] } },
    ],
  });
const ping = ': ping\r\n\r\n';

// Match the gateway property test's interleave, repeated name, and late data.
// Only the exported fixture data is Apache-2.0.
export function buildKyotoFixture(size: ChunkSize) {
  function split(frames: string[]) {
    const encoder = new TextEncoder();
    if (size === 'frame') return frames.map((frame) => Array.from(encoder.encode(frame)));
    const bytes = encoder.encode(frames.join(''));
    const chunks: number[][] = [];
    for (let i = 0; i < bytes.length; i += size)
      chunks.push(Array.from(bytes.subarray(i, i + size)));
    return chunks;
  }

  return {
    license: 'Apache-2.0',
    encoding: 'UTF-8',
    chunkSize: size,
    chunks: split([
      ping,
      tool(0, 'wea'),
      tool(1, 'weather', '{"city":"京'),
      tool(0, 'ther', '{"city":"Zü'),
      tool(1, undefined, '都"}'),
      tool(0, 'weather', 'rich"}'),
      'data: [DONE]\r\n\r\n',
      tool(0, undefined, 'late'),
    ]),
    expectedToolCalls: [
      { index: 0, name: 'weather', arguments: '{"city":"Zürich"}' },
      { index: 1, name: 'weather', arguments: '{"city":"京都"}' },
    ],
    firstFrameError: {
      chunks: split([ping, data({ error: { code: 429 } }), tool(0, 'weather', '{"city":"late"}')]),
      expectedStatus: 429,
      expectedToolCalls: [],
    },
  };
}

interface ToolCall {
  index: number;
  name: string;
  arguments: string;
}

interface KyotoState {
  calls: ToolCall[];
  merged: string;
  error?: number;
  done: boolean;
  offset: number;
  raw: string;
}

// Both readers buffer CRLF-delimited frames. The control loses decoder state
// at each transport boundary and uses a single tool argument buffer.
export function replayKyoto(chunks: number[][]): KyotoState[] {
  const decoder = new TextDecoder();
  const naive = new TextDecoder();
  let buffer = '';
  let broken = '';
  const state: KyotoState = { calls: [], merged: '', done: false, offset: 0, raw: '' };
  const snapshots = [{ ...state }];
  for (const chunk of chunks) {
    const bytes = Uint8Array.from(chunk);
    const decoded = decoder.decode(bytes, { stream: true });
    state.offset += bytes.length;
    state.raw = (state.raw + decoded).slice(-180);
    buffer += decoded;
    broken += naive.decode(bytes);
    while (buffer.includes('\r\n\r\n')) {
      const frame = buffer.slice(0, buffer.indexOf('\r\n\r\n'));
      const brokenFrame = broken.slice(0, broken.indexOf('\r\n\r\n'));
      buffer = buffer.slice(frame.length + 4);
      broken = broken.slice(brokenFrame.length + 4);
      if (!frame.startsWith('data: ')) continue;
      const body = frame.slice(6);
      if (body === '[DONE]') {
        state.done = true;
        continue;
      }
      const event = JSON.parse(body);
      if (event.error) {
        state.error = event.error.code;
        continue;
      }
      state.merged +=
        JSON.parse(brokenFrame.slice(6)).choices[0].delta.tool_calls[0].function.arguments ?? '';
      if (state.done || state.error) continue;
      for (const { index, function: fn } of event.choices[0].delta.tool_calls) {
        const previous = state.calls[index];
        const name = previous?.name ?? '';
        const call = {
          index,
          name: name === fn.name ? name : name + (fn.name ?? ''),
          arguments: (previous?.arguments ?? '') + (fn.arguments ?? ''),
        };
        state.calls = [...state.calls];
        state.calls[index] = call;
      }
    }
    snapshots.push({ ...state });
  }
  return snapshots;
}

export const KYOTO_CLI = String.raw`node <<'NODE'
const assert = require('node:assert/strict');
const fixture = require('./kyoto.json');
const decoder = new TextDecoder();
const calls = [];
let buffer = '';
stream: for (const bytes of fixture.chunks) {
  buffer += decoder.decode(Uint8Array.from(bytes), { stream: true });
  const frames = buffer.split('\r\n\r\n');
  buffer = frames.pop();
  for (const frame of frames) {
    if (!frame.startsWith('data: ')) continue;
    if (frame === 'data: [DONE]') break stream;
    for (const { index, function: fn } of JSON.parse(frame.slice(6)).choices[0].delta.tool_calls) {
      const call = calls[index] ??= { index, name: '', arguments: '' };
      if (fn.name && fn.name !== call.name) call.name += fn.name;
      call.arguments += fn.arguments ?? '';
    }
  }
}
assert.deepEqual(calls, fixture.expectedToolCalls);
console.table(calls);
NODE`;
