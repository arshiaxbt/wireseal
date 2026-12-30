'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { HighlightedCode } from '@/components/code-highlight';
import { CopyButton } from '@/components/copy-button';
import { cn } from '@/lib/utils';

export type MarkdownBlock =
  | { readonly type: 'code'; readonly lang: string; readonly code: string }
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3 | 4; readonly text: string }
  | { readonly type: 'blockquote'; readonly lines: readonly string[] }
  | { readonly type: 'ul'; readonly items: readonly string[] }
  | { readonly type: 'ol'; readonly items: readonly string[] }
  | {
      readonly type: 'table';
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly type: 'hr' }
  | { readonly type: 'paragraph'; readonly text: string };

function isSafeLinkHref(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

const OPENING_FENCE_RE = /^```([A-Za-z0-9_+#.-]*)(?:\s+[^`]*)?$/;
const UNORDERED_LIST_ITEM_RE = /^[-*+]\s+(.+)$/;
const ORDERED_LIST_ITEM_RE = /^\d+[.)]\s+(.+)$/;

export function parseMarkdownBlocks(source: string): readonly MarkdownBlock[] {
  const lines = source.replace(/\r\n?|\u2028|\u2029/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const loopStartIdx = i;
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (supports info strings with attributes and unclosed fences while streaming)
    const fenceMatch = OPENING_FENCE_RE.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (/^```\s*$/.test(current.trim())) {
          i++;
          break;
        }
        codeLines.push(current);
        i++;
      }
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1]!.length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2]!.trim() });
      i++;
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1] ?? '')
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim();
        if (!rowLine || !rowLine.includes('|')) break;
        rows.push(splitTableRow(rowLine));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qLine = (lines[i] ?? '').trim();
        if (!qLine.startsWith('>')) break;
        quoteLines.push(qLine.replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Unordered list (same full-line matcher for detection and consumption)
    if (UNORDERED_LIST_ITEM_RE.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemLine = (lines[i] ?? '').trim();
        const m = UNORDERED_LIST_ITEM_RE.exec(itemLine);
        if (!m) break;
        items.push(m[1]!);
        i++;
      }
      if (items.length > 0) {
        blocks.push({ type: 'ul', items });
        continue;
      }
    }

    // Ordered list (same full-line matcher for detection and consumption)
    if (ORDERED_LIST_ITEM_RE.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemLine = (lines[i] ?? '').trim();
        const m = ORDERED_LIST_ITEM_RE.exec(itemLine);
        if (!m) break;
        items.push(m[1]!);
        i++;
      }
      if (items.length > 0) {
        blocks.push({ type: 'ol', items });
        continue;
      }
    }

    // Paragraph (collect contiguous plain lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        OPENING_FENCE_RE.test(nextTrim) ||
        /^#{1,4}\s+/.test(nextTrim) ||
        nextTrim.startsWith('>') ||
        UNORDERED_LIST_ITEM_RE.test(nextTrim) ||
        ORDERED_LIST_ITEM_RE.test(nextTrim) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(nextTrim)
      ) {
        break;
      }
      if (
        nextTrim.includes('|') &&
        i + 1 < lines.length &&
        isTableSeparatorLine(lines[i + 1] ?? '')
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    if (i === loopStartIdx) {
      i++;
    }
  }

  return blocks;
}

const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\[[^\]]+\]\((?:[^()\s]|\([^()\s]*\))+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*)/g;

const INLINE_LINK_RE = /^\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;

// Plain prompts and reasoning retain their literal backticks. Isolate technical
// runs without changing the text used for copy, storage or the next request.
const TECHNICAL_TOKEN_RE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`|\b(?:rcpt_[\w-]+|(?:sha256:|0x)?[a-f0-9]{64}\b|[\w.-]{1,64}\/[\w][\w./:-]*\b))/gi;

export function renderChatText(text: string): React.ReactNode {
  const parts = text.split(TECHNICAL_TOKEN_RE);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 0 ? part : <bdi key={idx} dir="ltr">{part}</bdi>,
  );
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let keyCounter = 0;
  INLINE_TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(renderChatText(text.slice(lastIndex, match.index)));
    }

    const token = match[0];
    const key = keyCounter++;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          dir="ltr"
          className="rounded border border-border/80 bg-inset px-1.5 py-0.5 font-mono text-[0.84em] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = INLINE_LINK_RE.exec(token);
      const label = linkMatch?.[1] ?? token;
      const safeHref = linkMatch?.[2] ? isSafeLinkHref(linkMatch[2]) : null;
      if (safeHref) {
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:text-verified hover:decoration-verified"
          >
            {renderChatText(label)}
          </a>,
        );
      } else {
        nodes.push(renderChatText(label));
      }
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderChatText(token.slice(2, -2))}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key} className="text-muted-foreground">
          {renderChatText(token.slice(2, -2))}
        </del>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {renderChatText(token.slice(1, -1))}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(renderChatText(text.slice(lastIndex)));
  }

  return nodes;
}

export interface ChatMarkdownProps {
  readonly content: string;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
}

interface MarkdownBlockItemProps {
  readonly block: MarkdownBlock;
  readonly copyLabel: string;
  readonly copiedLabel: string;
}

function areBlocksEqual(a: MarkdownBlock, b: MarkdownBlock): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  if (a.type === 'code' && b.type === 'code') return a.lang === b.lang && a.code === b.code;
  if (a.type === 'paragraph' && b.type === 'paragraph') return a.text === b.text;
  if (a.type === 'heading' && b.type === 'heading') return a.level === b.level && a.text === b.text;
  if (a.type === 'hr') return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

function areBlockPropsEqual(prev: MarkdownBlockItemProps, next: MarkdownBlockItemProps): boolean {
  return (
    prev.copyLabel === next.copyLabel &&
    prev.copiedLabel === next.copiedLabel &&
    areBlocksEqual(prev.block, next.block)
  );
}

const MarkdownBlockItem = React.memo(function MarkdownBlockItem({
  block,
  copyLabel,
  copiedLabel,
}: MarkdownBlockItemProps) {
  switch (block.type) {
    case 'code':
      return (
        <div
          dir="ltr"
          className="overflow-hidden rounded-xl border border-border bg-inset"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-surface-solid/60 px-3.5 py-1.5">
            <span className="truncate font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              {block.lang || 'code'}
            </span>
            <CopyButton
              value={block.code}
              label={copyLabel}
              copiedLabel={copiedLabel}
              className="h-6 rounded-full border-border bg-surface px-2.5 text-[10.5px]"
            />
          </div>
          <pre
            dir="ltr"
            tabIndex={0}
            role="region"
            aria-label={`${block.lang || 'code'} snippet`}
            className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed text-secondary-foreground"
          >
            <code dir="ltr"><HighlightedCode code={block.code} /></code>
          </pre>
        </div>
      );

    case 'heading': {
      const headingClasses =
        block.level === 1
          ? 'text-lg font-semibold tracking-[-0.02em] text-foreground pt-1'
          : block.level === 2
            ? 'text-[16px] font-semibold tracking-[-0.015em] text-foreground pt-1'
            : 'text-[14.5px] font-semibold text-foreground pt-0.5';
      return (
        <div dir="auto" role="heading" aria-level={block.level + 1} className={headingClasses}>
          {renderInlineMarkdown(block.text)}
        </div>
      );
    }

    case 'blockquote':
      return (
        <blockquote
          dir="auto"
          className="border-s-2 border-border-strong ps-3.5 text-[13.5px] text-secondary-foreground"
        >
          {block.lines.map((line, lIdx) => (
            <p key={lIdx}>{renderInlineMarkdown(line)}</p>
          ))}
        </blockquote>
      );

    case 'ul':
      return (
        <ul dir="auto" className="list-disc space-y-1.5 ps-5 text-foreground/95">
          {block.items.map((item, itemIdx) => (
            <li key={itemIdx} className="leading-[1.65]">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>
      );

    case 'ol':
      return (
        <ol dir="auto" className="list-decimal space-y-1.5 ps-5 text-foreground/95">
          {block.items.map((item, itemIdx) => (
            <li key={itemIdx} className="leading-[1.65]">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>
      );

    case 'table':
      return (
        <div
          tabIndex={0}
          role="region"
          aria-label="Markdown table"
          className="overflow-x-auto rounded-lg border border-border"
        >
          <table className="w-full border-collapse text-start text-xs">
            <thead className="border-b border-border bg-surface text-muted-foreground">
              <tr>
                {block.headers.map((header, hIdx) => (
                  <th key={hIdx} dir="auto" className="px-3 py-2 font-medium">
                    {renderInlineMarkdown(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} dir="auto" className="px-3 py-2 text-secondary-foreground">
                      {renderInlineMarkdown(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case 'hr':
      return <hr className="border-border" />;

    case 'paragraph':
      return (
        <p dir="auto" className="whitespace-pre-wrap text-foreground/95">
          {renderInlineMarkdown(block.text)}
        </p>
      );
  }
}, areBlockPropsEqual);

// Rely on MarkdownBlockItem equality so completed blocks skip re-rendering while streaming.
export const ChatMarkdown = React.memo(function ChatMarkdown({
  content,
  copyLabel = 'Copy',
  copiedLabel = 'Copied',
  className,
}: ChatMarkdownProps) {
  const blocks = React.useMemo(() => parseMarkdownBlocks(content), [content]);

  return (
    <div className={cn('min-w-0 space-y-3 wrap-anywhere text-[14.5px] leading-[1.7] text-foreground', className)}>
      {blocks.map((block, idx) => (
        <MarkdownBlockItem
          key={idx}
          block={block}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
        />
      ))}
    </div>
  );
});
