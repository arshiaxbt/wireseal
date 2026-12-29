// SPDX-License-Identifier: Apache-2.0

// Read whole TOML statements. A line resembling a table or assignment inside
// an array or a multiline string is part of that value, not a new statement.
function statements(raw: string, newline: string) {
  const result: { body: string; comment: string }[] = [];
  let depth = 0;
  let quote = '';
  let pending = '';
  for (const line of raw.split(/\r?\n/)) {
    let end = line.length;
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      if (quote) {
        if (c === '\\' && quote[0] === '"') i++;
        else if (line.startsWith(quote, i)) {
          i += quote.length - 1;
          quote = '';
        }
      } else if (c === '#') {
        end = i;
        break;
      } else if (c === '"' || c === "'") {
        quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
        i += quote.length - 1;
      } else if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
    }
    if (depth || quote) {
      pending += line + newline;
      continue;
    }
    const body = line.slice(0, end).trimEnd();
    result.push({ body: pending + body, comment: line.slice(body.length) });
    pending = '';
  }
  if (pending) throw new Error('Unterminated TOML value in Codex configuration.');
  return result;
}

// Header values may contain commas, escaped quotes and # inside a TOML string.
// Refuse an unfamiliar table shape instead of replacing all of its entries.
function mergeInlineHeaders(raw: string, managed: Record<string, boolean>): string | undefined {
  const invalid = () => new Error('Expected a string-valued Codex http_headers table.');
  if (!raw.startsWith('{') || !raw.endsWith('}')) throw invalid();
  const inner = raw.slice(1, -1).trim();
  const field = /\s*((?:["']?([\w-]+)["']?)\s*=\s*(?:"(?:\\.|[^"\\])*"|'[^']*'))\s*(?:,|$)/y;
  const entries: string[] = [];
  const names = new Set(Object.keys(managed).map(key => key.toLowerCase()));
  while (field.lastIndex < inner.length) {
    const match = field.exec(inner);
    if (!match) throw invalid();
    if (!names.has(match[2]!.toLowerCase())) entries.push(match[1]!);
  }
  for (const [key, enabled] of Object.entries(managed)) {
    if (enabled) entries.push(JSON.stringify(key) + ' = "true"');
  }
  return entries.length ? '{ ' + entries.join(', ') + ' }' : undefined;
}

export function updateCodexToml(
  raw: string | null,
  model: string,
  provider: Record<string, string | undefined>,
  managedHeaders: Record<string, boolean>,
): string {
  const newline = raw?.includes('\r\n') ? '\r\n' : '\n';
  const root = new Map([['model_provider', '"wireseal"'], ['model', JSON.stringify(model)]]);
  const wireseal = new Map(Object.entries(provider));
  const headers = new Map(Object.entries(managedHeaders).map(([name, enabled]) =>
    [name, enabled ? '"true"' : undefined] as const));
  const lines: string[] = [];
  let current: Map<string, string | undefined> | undefined = root;
  let providerStart = -1;
  let headerStart = -1;
  let dotted = false;
  let inline = false;
  for (const { body, comment } of statements(raw ?? '', newline)) {
    if (/^\s*\[/.test(body)) {
      current = undefined;
      const section = /^\s*\[\s*["']?model_providers["']?\s*\.\s*["']?wireseal["']?\s*(?:\.\s*["']?(http_headers)["']?\s*)?\]$/.exec(body);
      if (section?.[1]) {
        current = headers;
        headerStart = lines.length + 1;
      } else if (section) {
        current = wireseal;
        providerStart = lines.length + 1;
      }
    }
    const dottedHeader = current === wireseal &&
      /^(\s*["']?http_headers["']?\s*\.\s*["']?([\w-]+)["']?\s*=\s*)/.exec(body);
    if (dottedHeader) dotted = true;
    const assignment = dottedHeader || /^(\s*["']?([\w-]+)["']?\s*=\s*)/.exec(body);
    const key = assignment?.[2];
    const target = dottedHeader ? headers : current;
    const managedKey = target === headers && key
      ? Object.keys(managedHeaders).find(name => name.toLowerCase() === key.toLowerCase()) : key;
    if (target === wireseal && key === 'http_headers') {
      inline = true;
      const prefix = assignment![1]!;
      const value = mergeInlineHeaders(body.slice(prefix.length), managedHeaders);
      if (value) lines.push(prefix + value + comment);
      else if (comment.trim()) lines.push(comment);
    } else if (managedKey && target?.has(managedKey)) {
      const value = target.get(managedKey);
      target.delete(managedKey);
      if (value !== undefined) lines.push(assignment![1]! + value + comment);
      else if (comment.trim()) lines.push(comment);
    } else {
      lines.push(body + comment);
    }
  }

  const missing = (entries: Map<string, string | undefined>) =>
    [...entries].flatMap(([key, value]) => value === undefined ? [] : [key + ' = ' + value]);
  if (headerStart >= 0) {
    const additions = missing(headers);
    lines.splice(headerStart, 0, ...additions);
    if (providerStart >= headerStart) providerStart += additions.length;
  } else if (dotted) {
    for (const [name, value] of headers) wireseal.set('http_headers.' + name, value);
  } else if (!inline) {
    wireseal.set('http_headers', mergeInlineHeaders('{}', managedHeaders));
  }
  if (providerStart < 0) {
    if (lines.at(-1) !== '') lines.push('');
    lines.push('# Wireseal AI Gateway (OpenAI Codex CLI)', '[model_providers.wireseal]', ...missing(wireseal), '');
  } else {
    lines.splice(providerStart, 0, ...missing(wireseal));
  }
  lines.unshift(...missing(root));
  return lines.join(newline);
}
