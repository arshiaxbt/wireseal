'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';

type TokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'key' | 'flag' | 'url';

interface CodeToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const TOKEN_RE =
  /(#[^\n]*|\/\/[^\n]*|https?:\/\/[^\s"'`\\]+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:from|import|export|const|let|var|await|async|return|new|true|false|null|None|True|False|curl|npx|export)\b|\s--?[a-zA-Z0-9-]+|\b(?:Base URL|API Key|Model ID|base_url|baseURL|api_key|apiKey|model|messages|role|content|Authorization|Content-Type)\b)/g;

function tokenizeCode(code: string): readonly CodeToken[] {
  const tokens: CodeToken[] = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: code.slice(lastIndex, match.index) });
    }
    const text = match[0];
    let kind: TokenKind = 'plain';
    if (text.startsWith('#') || text.startsWith('//')) {
      kind = 'comment';
    } else if (text.startsWith('http://') || text.startsWith('https://')) {
      kind = 'url';
    } else if (text.startsWith('"') || text.startsWith("'")) {
      kind = 'string';
    } else if (text.trimStart().startsWith('-')) {
      kind = 'flag';
    } else if (
      /^(?:from|import|export|const|let|var|await|async|return|new|true|false|null|None|True|False|curl|npx)$/.test(
        text,
      )
    ) {
      kind = 'keyword';
    } else {
      kind = 'key';
    }
    tokens.push({ kind, text });
    lastIndex = match.index + text.length;
  }

  if (lastIndex < code.length) {
    tokens.push({ kind: 'plain', text: code.slice(lastIndex) });
  }
  return tokens;
}

const KIND_CLASS: Readonly<Record<TokenKind, string>> = {
  plain: '',
  comment: 'tok-comment',
  string: 'tok-string',
  keyword: 'tok-keyword',
  key: 'tok-key',
  flag: 'tok-flag',
  url: 'tok-url',
};

const LIVE_SECRET_TOKEN_RE =
  /\b(?:wsl_live_(?!YOUR_(?:API_)?KEY\b)[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,})\b/;

/**
 * Lightweight zero-dependency syntax highlighter for universal Wireseal API snippets
 * (Any App, Python, JavaScript, JSON, CLI, cURL). Respects dark & light theme tokens
 * and automatically masks live API keys from Microsoft Clarity session replays.
 */
export function HighlightedCode({
  code,
  maskSecrets,
}: {
  readonly code: string;
  readonly maskSecrets?: boolean;
}) {
  const tokens = React.useMemo(() => tokenizeCode(code), [code]);
  const shouldMask = maskSecrets ?? LIVE_SECRET_TOKEN_RE.test(code);
  const content = (
    <>
      {tokens.map((tok, idx) =>
        tok.kind === 'plain' ? (
          <React.Fragment key={idx}>{tok.text}</React.Fragment>
        ) : (
          <span key={idx} className={KIND_CLASS[tok.kind]}>
            {tok.text}
          </span>
        ),
      )}
    </>
  );
  if (shouldMask) {
    return <span data-clarity-mask="true">{content}</span>;
  }
  return content;
}
