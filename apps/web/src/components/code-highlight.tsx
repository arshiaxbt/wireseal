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

/**
 * Lightweight zero-dependency syntax highlighter for universal Wireseal API snippets
 * (Any App, Python, JavaScript, JSON, CLI, cURL). Respects dark & light theme tokens.
 */
export function HighlightedCode({ code }: { readonly code: string }) {
  const tokens = React.useMemo(() => tokenizeCode(code), [code]);
  return (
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
}
