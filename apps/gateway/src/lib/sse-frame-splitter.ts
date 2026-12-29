// SPDX-License-Identifier: AGPL-3.0-only

export interface SseFrameChunk {
  readonly frame: string;
  readonly delimiter: string;
}

// A CRLF is one line ending, never two. Disallow backtracking to CR + LF.
const SSE_FRAME_DELIMITER_RE = /(?:\r\n|\r(?!\n)|\n){2}/g;
const DELIMITER_LOOKBACK_CHARS = 3;

/**
 * Split SSE in linear time. Receipt hashing needs byte-exact delimiters.
 * Parsers that re-emit events can normalize line endings and deliver a final
 * CR immediately, before the next byte disambiguates it from a split CRLF.
 *
 * Invariant: buffered incomplete text always equals `parts.join('') + tail`
 * with `tail.length <= 3`.
 */
export class IncrementalSseFrameSplitter {
  private readonly parts: string[] = [];
  private tail = '';
  private trailingCr = false;

  constructor(private readonly mode: 'preserve' | 'normalize' = 'preserve') {}

  push(chunk: string): SseFrameChunk[] {
    if (chunk.length === 0) {
      return [];
    }

    if (this.mode === 'normalize') {
      if (this.trailingCr && chunk.startsWith('\n')) chunk = chunk.slice(1);
      this.trailingCr = chunk.endsWith('\r');
      if (chunk.includes('\r')) chunk = chunk.replace(/\r\n?/g, '\n');
    }

    const combined = this.tail + chunk;
    const frames: SseFrameChunk[] = [];
    SSE_FRAME_DELIMITER_RE.lastIndex = 0;

    let pos = 0;
    let match: RegExpExecArray | null;
    while ((match = SSE_FRAME_DELIMITER_RE.exec(combined)) !== null) {
      if (SSE_FRAME_DELIMITER_RE.lastIndex === combined.length && match[0].endsWith('\r')) break;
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
    this.trailingCr = false;
    if (this.parts.length === 0 && this.tail.length === 0) {
      return '';
    }
    const text = this.parts.length > 0 ? this.parts.join('') + this.tail : this.tail;
    this.parts.length = 0;
    this.tail = '';
    return text;
  }

  clear(): void {
    this.trailingCr = false;
    this.parts.length = 0;
    this.tail = '';
  }

  get hasBufferedData(): boolean {
    return this.parts.length > 0 || this.tail.length > 0;
  }
}
