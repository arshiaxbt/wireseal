// SPDX-License-Identifier: AGPL-3.0-only

// Match common gateway redact-shield patterns locally. Only the intervening
// text and null markers are handed to the renderer, never the matched values.
const keys =
  /(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{16,}|wsl_live_[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16})(?![A-Za-z0-9_-])/g;
const email = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const bearer = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/gi;
const assignment =
  /(?<![\w?&])((?:\w{1,64}_)?(?:SECRET_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|AUTH_?KEY|CLIENT_?SECRET)[ \t]*=[ \t]*(?!=))(?:"((?:[^"\\\r\n]|\\.){6,1024})"|'((?:[^'\\\r\n]|\\.){6,1024})'|([^\s"'`<>\\,()}\]]{6,1024}))/gi;
const placeholder =
  /^(?:\$|<[^>]+>$|\[[^\]]+\]$|[*xX._•?-]+$|(?:password|secret|token|dummy|sample|default|redacted|undefined|hidden|masked|string)$|your[\s_-]|example|placeholder|replace[\s_-]?me|change[\s_-]?me|process\.env\.|import\.meta\.env\.)/i;

export function previewPrompt(draft: string): (string | null)[] {
  const ranges: { start: number; end: number }[] = [];
  for (const pattern of [keys, email, bearer, assignment]) {
    for (const match of draft.matchAll(pattern)) {
      let start = match.index + (match[1]?.length ?? 0);
      let end = match.index + match[0].length;
      if (pattern === assignment) {
        const quoted = match[2] ?? match[3];
        const value = quoted ?? match[4]!.replace(/;+$/, '');
        if (value.trim().length < 6 || placeholder.test(value.trim())) continue;
        if (quoted !== undefined) start++;
        end = start + value.length;
      }
      ranges.push({ start, end });
    }
  }

  const parts: (string | null)[] = [];
  let cursor = 0;
  for (const { start, end } of ranges.sort((a, b) => a.start - b.start)) {
    if (start >= cursor) {
      if (start > cursor) parts.push(draft.slice(cursor, start));
      parts.push(null);
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < draft.length) parts.push(draft.slice(cursor));
  return parts;
}

// :compact protects the last four messages, including the new user turn.
// Estimate only older text in the same window that Chat submits.
export function estimateCompactSavings(history: readonly { readonly content: string }[]) {
  const eligible = history.filter((message) => message.content.trim()).slice(0, -3);
  let removed = 0;
  for (const { content } of eligible) {
    const normalized = content
      .replace(/\r\n/g, '\n')
      .replace(/^[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/(?<![\w+/=-])[\w+/=-]{1025,}(?![\w+/=-])/g, (token) =>
        /^[a-f\d]+$/i.test(token) ||
        /[+/=]/.test(token) ||
        (/\d/.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token))
          ? token.slice(0, 80)
          : token,
      );
    removed += content.length - normalized.length;
    const lines = normalized.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!/^\s*(?:at .+:\d+\)?|File ".+", line \d+.*)$/.test(line)) continue;
      const start = i;
      while (lines[i + 1] === line) i++;
      removed += Math.max(0, (i - start) * (line.length + 1) - 36);
    }
  }
  return Math.round(removed / 4);
}
