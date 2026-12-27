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

export function updateCodexToml(
  raw: string | null,
  model: string,
  provider: Record<string, string | undefined>,
): string {
  const newline = raw?.includes('\r\n') ? '\r\n' : '\n';
  const root = new Map([['model_provider', '"wireseal"'], ['model', JSON.stringify(model)]]);
  const wireseal = new Map(Object.entries(provider));
  const lines: string[] = [];
  let current: Map<string, string | undefined> | undefined = root;
  let providerStart = -1;
  for (const { body, comment } of statements(raw ?? '', newline)) {
    if (/^\s*\[/.test(body)) {
      current = undefined;
      if (/^\s*\[\s*(?:model_providers|"model_providers"|'model_providers')\s*\.\s*(?:wireseal|"wireseal"|'wireseal')\s*\]$/.test(body)) {
        current = wireseal;
        providerStart = lines.length + 1;
      }
    }
    const assignment = /^(\s*["']?([\w-]+)["']?\s*=\s*)/.exec(body);
    const key = assignment?.[2];
    if (key && current?.has(key)) {
      const value = current.get(key);
      current.delete(key);
      if (value !== undefined) lines.push(assignment![1]! + value + comment);
      else if (comment.trim()) lines.push(comment);
    } else {
      lines.push(body + comment);
    }
  }

  const missing = (entries: Map<string, string | undefined>) =>
    [...entries].flatMap(([key, value]) => value === undefined ? [] : [key + ' = ' + value]);
  if (providerStart < 0) {
    if (lines.at(-1) !== '') lines.push('');
    lines.push('# Wireseal AI Gateway (OpenAI Codex CLI)', '[model_providers.wireseal]', ...missing(wireseal), '');
  } else {
    lines.splice(providerStart, 0, ...missing(wireseal));
  }
  lines.unshift(...missing(root));
  return lines.join(newline);
}
