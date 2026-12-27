// SPDX-License-Identifier: Apache-2.0
// Mirrored in the standalone SDK and AI provider.
export class SseLineDecoder {
  private readonly decoder = new TextDecoder();
  private partial = '';
  private afterCR = false;

  /** A CR ends the line immediately. Suppress only the LF directly after it,
   * even when a transport read splits the pair. Call without bytes at EOF. */
  *decode(bytes?: Uint8Array): Generator<string> {
    const text = this.decoder.decode(bytes, { stream: bytes !== undefined });
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const skip = this.afterCR && ch === '\n';
      this.afterCR = ch === '\r';
      if (ch !== '\r' && ch !== '\n') continue;
      if (!skip) {
        const line = this.partial + text.slice(start, i);
        this.partial = '';
        yield line;
      }
      start = i + 1;
    }
    this.partial += text.slice(start);
    if (bytes === undefined && this.partial) {
      yield this.partial;
      this.partial = '';
    }
  }
}
