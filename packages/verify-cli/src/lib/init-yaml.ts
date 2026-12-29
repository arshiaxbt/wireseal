// SPDX-License-Identifier: Apache-2.0
import { HEADER_WIRESEAL_NEVER_STOP, HEADER_WIRESEAL_ZDR_ONLY } from '@wireseal/shared';

function scalar(value: string): string {
  return /^[a-zA-Z0-9_][a-zA-Z0-9_./,:()+… -]*$/.test(value) && !value.includes(': ')
    ? value : JSON.stringify(value);
}

const indent = (line: string) => line.length - line.trimStart().length;
const significant = (line: string) => !!line.trim() && !line.trimStart().startsWith('#');

function field(line: string) {
  const match = /^(\s*["']?([\w-]+)["']?\s*:\s*)(.*)$/.exec(line);
  if (!match) return null;
  const raw = match[3]!;
  if (raw.startsWith('#')) return { prefix: match[1]!, key: match[2]!, value: '', comment: ' ' + raw };
  const value = raw.match(/^(?:"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|.*?)(?=\s+#|$)/)?.[0] ?? '';
  return { prefix: match[1]!, key: match[2]!, value, comment: raw.slice(value.length) };
}

export { field as parseYamlField };

interface Updates {
  [key: string]: string | undefined | Updates;
}

// Convert a flow list or map to block entries without splitting quoted
// strings, nested header maps, or role lists at their internal commas.
function flowItems(raw: string, open: '[' | '{'): string[] {
  const invalid = () => new Error('Invalid or incomplete Continue YAML collection.');
  if (!raw.startsWith(open) || !raw.endsWith(open === '[' ? ']' : '}')) throw invalid();
  const parts: string[] = [];
  let start = 1;
  let depth = 0;
  let quote = '';
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') depth--;
    else if (c === ',' && !depth) {
      parts.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || depth) throw invalid();
  const last = raw.slice(start, -1).trim();
  if (last) parts.push(last);
  return parts;
}

// Edit only direct children of this block. Nested client options and unrelated
// headers are copied intact. Undefined removes an obsolete managed header.
function updateMapping(lines: string[], width: number, updates: Updates): string[] {
  const pending = new Map(Object.entries(updates));
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const item = indent(line) === width ? field(line) : null;
    if (!item || !pending.has(item.key)) {
      result.push(line);
      continue;
    }
    const value = pending.get(item.key);
    pending.delete(item.key);
    if (typeof value === 'object') {
      const start = i + 1;
      while (i + 1 < lines.length && (!significant(lines[i + 1]!) || indent(lines[i + 1]!) > width)) i++;
      const children = lines.slice(start, i + 1);
      if (item.value) {
        children.unshift(...flowItems(item.value.trim(), '{').map((part) => ' '.repeat(width + 2) + part));
      }
      const first = children.find(significant);
      const nested = updateMapping(children, first ? indent(first) : width + 2, value);
      if (nested.some(significant)) result.push(item.prefix.trimEnd() + item.comment);
      result.push(...nested);
    } else if (value !== undefined) {
      result.push(item.prefix + value + item.comment);
      if (/^[>|]/.test(item.value)) {
        while (i + 1 < lines.length && (!lines[i + 1]!.trim() || indent(lines[i + 1]!) > width)) i++;
      }
    } else if (item.comment) {
      result.push(' '.repeat(width) + item.comment.trimStart());
    }
  }
  for (const [key, value] of pending) {
    const prefix = ' '.repeat(width) + key + ':';
    if (typeof value === 'object') {
      const nested = updateMapping([], width + 2, value);
      if (nested.length) result.push(prefix, ...nested);
    } else if (value !== undefined) {
      result.push(prefix + ' ' + value);
    }
  }
  return result;
}

export function updateAiderSettings(raw: string | null, apiBase: string, key: string, model: string) {
  const newline = raw?.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw ? raw.split(/\r?\n/) : ['# Wireseal AI Gateway'];
  if (lines.at(-1) === '') lines.pop();
  const first = lines.find(line => significant(line) && line.trim() !== '---');
  if (first && !field(first)) throw new Error('Expected a YAML mapping in the Aider configuration.');
  const merged = updateMapping(lines, indent(first ?? ''), {
    'openai-api-base': scalar(apiBase + '/v1'),
    'openai-api-key': scalar(key),
    model: scalar('openai/' + model),
  });
  return merged.join(newline) + newline;
}

export function updateContinueModels(
  raw: string | null,
  apiBase: string,
  apiKey: string,
  model: string,
  zdrOnly: boolean,
  neverStop: boolean,
): string {
  const newline = raw?.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw?.trim() ? raw.split(/\r?\n/) : ['name: Wireseal Local Config', 'version: 1.0.0', 'schema: v1', ''];
  const root = indent(lines.find(significant) ?? '');
  let header = lines.findIndex((line) => indent(line) === root && field(line)?.key === 'models');
  if (header < 0) {
    if (lines.at(-1) !== '') lines.push('');
    header = lines.length;
    lines.push(' '.repeat(root) + 'models:', '');
  }
  const models = field(lines[header]!)!;
  if (models.value.trim()) {
    lines.splice(header + 1, 0, ...flowItems(models.value.trim(), '[')
      .map((part) => ' '.repeat(root + 2) + '- ' + part));
  }
  lines[header] = models.prefix.trimEnd() + models.comment;
  const starts: number[] = [];
  let listWidth: number | undefined;
  let end = header + 1;
  for (; end < lines.length; end++) {
    const line = lines[end]!;
    if (!significant(line)) continue;
    const width = indent(line);
    if (/^\s*-(?:\s|$)/.test(line) && width >= root) {
      listWidth ??= width;
      if (width === listWidth) starts.push(end);
    } else if (width <= root) break;
    else if (listWidth === undefined) throw new Error('Expected a YAML list under models.');
  }

  const width = listWidth ?? root + 2;
  const updates: Updates = {
    name: scalar('Wireseal (' + model + ')'),
    provider: 'openai',
    model: scalar(model),
    apiBase: scalar(apiBase + '/v1'),
    apiKey: scalar(apiKey),
    requestOptions: {
      headers: {
        [HEADER_WIRESEAL_ZDR_ONLY]: zdrOnly ? '"true"' : undefined,
        [HEADER_WIRESEAL_NEVER_STOP]: neverStop ? '"true"' : undefined,
      },
    },
  };
  const dash = ' '.repeat(width) + '- ';
  let found = false;
  for (let index = starts.length - 1; index >= 0; index--) {
    const start = starts[index]!;
    let stop = starts[index + 1] ?? end;
    while (stop > start + 1 && !significant(lines[stop - 1]!)) stop--;
    let entry = lines.slice(start, stop);
    entry[0] = entry[0]!.replace(/^(\s*)-/, '$1 ');
    if (entry[0].trimStart().startsWith('{')) {
      entry = flowItems(entry[0].trim(), '{').map((part) => ' '.repeat(width + 2) + part);
    }
    const childWidth = indent(entry.find(significant) ?? '');
    const name = entry.find((line) => indent(line) === childWidth && field(line)?.key === 'name');
    if (!name || !/^["']?Wireseal\b/i.test(field(name)!.value)) continue;
    const edited = updateMapping(entry, childWidth, updates);
    edited[0] = edited[0]!.trim() ? dash + edited[0]!.slice(dash.length) : dash.trimEnd();
    lines.splice(start, stop - start, ...edited);
    found = true;
  }
  if (!found) {
    const entry = updateMapping([], width + 2, updates);
    entry[0] = dash + entry[0]!.trimStart();
    const prefix = ' '.repeat(width + 2);
    entry.push(prefix + 'roles:', ...['chat', 'edit', 'apply'].map((role) => prefix + '  - ' + role));
    lines.splice(header + 1, 0, ' '.repeat(width) + '# Wireseal AI Gateway', ...entry);
  }
  return lines.join(newline);
}
