// SPDX-License-Identifier: AGPL-3.0-only

export interface SseFrameChunk {
  readonly frame: string;
  readonly delimiter: string;
}

// A CRLF is one line ending, never two. Disallow backtracking to CR + LF.
const SSE_FRAME_DELIMITER_RE = /(?:\r\n|\r(?!\n)|\n){2}/g;
const DELIMITER_LOOKBACK_CHARS = 3;
export const MAX_UPSTREAM_SSE_FRAME_CHARS = 8 * 1024 * 1024;

export class SseFrameLimitError extends Error {
  constructor() {
    super('Upstream SSE frame exceeded the buffering limit.');
  }
}

/**
 * Split SSE in linear time. Receipt hashing needs byte-exact delimiters.
 * Parsers that re-emit events can normalize line endings and deliver a final
 * CR immediately, before the next byte disambiguates it from a split CRLF.
 *
 * Invariant: incomplete text equals `parts.join('') + fragments.join('') + tail`
 * with `tail.length <= 3`.
 */
export class IncrementalSseFrameSplitter {
  private readonly parts: string[] = [];
  private readonly fragments: string[] = [];
  private buffered = 0;
  private tail = '';
  private trailingCr = false;

  constructor(
    private readonly mode: 'preserve' | 'normalize' = 'preserve',
    private readonly maxFrameChars = Infinity,
  ) {}

  private checkSize(chars: number): void {
    if (chars <= this.maxFrameChars) return;
    this.clear();
    throw new SseFrameLimitError();
  }

  private takeFrame(suffix: string): string {
    this.checkSize(this.buffered + suffix.length);
    if (!this.buffered) return suffix;
    const frame = this.parts.join('') + this.fragments.join('') + suffix;
    this.parts.length = 0;
    this.fragments.length = 0;
    this.buffered = 0;
    return frame;
  }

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
      const frame = this.takeFrame(before);
      frames.push({ frame, delimiter: match[0] });
      pos = match.index + match[0].length;
    }

    const remainder = combined.slice(pos);
    if (remainder.length > DELIMITER_LOOKBACK_CHARS) {
      const splitIdx = remainder.length - DELIMITER_LOOKBACK_CHARS;
      this.checkSize(this.buffered + splitIdx);
      this.buffered += splitIdx;
      this.fragments.push(remainder.slice(0, splitIdx));
      // Small transport writes must not retain one array entry per byte.
      if (this.fragments.length === 1024) {
        this.parts.push(this.fragments.join(''));
        this.fragments.length = 0;
      }
      this.tail = remainder.slice(splitIdx);
    } else {
      this.tail = remainder;
    }

    // A possible delimiter can straddle the next read. Only CR/LF can extend past the limit.
    const extra = this.buffered + this.tail.length - this.maxFrameChars;
    if (extra > 0 && /[^\r\n]/.test(this.tail.slice(-extra))) this.checkSize(this.buffered + this.tail.length);
    return frames;
  }

  flush(): string {
    this.trailingCr = false;
    const text = this.takeFrame(this.tail);
    this.tail = '';
    return text;
  }

  clear(): void {
    this.trailingCr = false;
    this.parts.length = 0;
    this.fragments.length = 0;
    this.buffered = 0;
    this.tail = '';
  }

  get hasBufferedData(): boolean {
    return this.buffered > 0 || this.tail.length > 0;
  }
}
