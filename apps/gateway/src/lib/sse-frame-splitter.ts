// SPDX-License-Identifier: AGPL-3.0-only

export interface SseFrameChunk {
  readonly frame: string;
  readonly delimiter: string;
}

const SSE_FRAME_DELIMITER_RE = /\r?\n\r?\n/g;
const DELIMITER_LOOKBACK_CHARS = 3;

/**
 * Incremental O(N) SSE frame splitter equivalent to repeatedly running
 * `/\r?\n\r?\n/.exec(buffer)` while avoiding quadratic rescanning of large
 * fragmented frames. Preserves exact original delimiters for receipt hashing.
 *
 * Invariant: buffered incomplete text always equals `parts.join('') + tail`
 * with `tail.length <= 3`.
 */
export class IncrementalSseFrameSplitter {
  private readonly parts: string[] = [];
  private tail = '';

  push(chunk: string): SseFrameChunk[] {
    if (chunk.length === 0) {
      return [];
    }

    const combined = this.tail + chunk;
    const frames: SseFrameChunk[] = [];
    SSE_FRAME_DELIMITER_RE.lastIndex = 0;

    let pos = 0;
    let match: RegExpExecArray | null;
    while ((match = SSE_FRAME_DELIMITER_RE.exec(combined)) !== null) {
      const before = combined.slice(pos, match.index);
      const frame = this.parts.length > 0 ? this.parts.join('') + before : before;
      this.parts.length = 0;
      frames.push({ frame, delimiter: match[0] });
      pos = match.index + match[0].length;
    }

    const remainder = combined.slice(pos);
    if (remainder.length > DELIMITER_LOOKBACK_CHARS) {
      const splitIdx = remainder.length - DELIMITER_LOOKBACK_CHARS;
      this.parts.push(remainder.slice(0, splitIdx));
      this.tail = remainder.slice(splitIdx);
    } else {
      this.tail = remainder;
    }

    return frames;
  }

  flush(): string {
    if (this.parts.length === 0 && this.tail.length === 0) {
      return '';
    }
    const text = this.parts.length > 0 ? this.parts.join('') + this.tail : this.tail;
    this.parts.length = 0;
    this.tail = '';
    return text;
  }

  clear(): void {
    this.parts.length = 0;
    this.tail = '';
  }

  get hasBufferedData(): boolean {
    return this.parts.length > 0 || this.tail.length > 0;
  }
}
