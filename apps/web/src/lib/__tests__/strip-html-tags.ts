// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Character-scanning HTML tag stripper for test assertions.
 * Avoids regex backtracking / incomplete multi-character sanitization alerts (CodeQL).
 */
export function stripHtmlTags(html: string): string {
  let out = '';
  let insideTag = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < html.length; i++) {
    const ch = html[i]!;
    if (!insideTag) {
      if (ch === '<') {
        insideTag = true;
      } else {
        out += ch;
      }
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      insideTag = false;
    }
  }
  return out;
}
