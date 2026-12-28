// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatTurn } from '@/components/chat/chat-turn';
import type { ChatMessage } from '../chat-db';
import { extractReceiptMetaFromHeaders, HEADER_WIRESEAL_COMPAT_FALLBACK } from '../chat-stream';
import { I18nProvider } from '../i18n/context';
import { getServerMessages } from '../i18n/server';

function renderTurn(message: Partial<ChatMessage>, isStreaming = false) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, {
      initialLocale: 'fa',
      initialMessages: getServerMessages('fa'),
      children: React.createElement(ChatTurn, {
        message: {
          id: 'msg_1',
          threadId: 'thr_1',
          role: 'assistant',
          createdAt: 1,
          content: 'سلام',
          ...message,
        },
        isStreaming,
        onInspectReceipt: async () => {},
      }),
    }),
  );
}

describe('Persian chat turns', () => {
  const model = 'wireseal/auto-code:online';
  const hash = '0123456789abcdef'.repeat(4);
  const receipt = 'rcpt_1234567890abcdef';
  const text = `نتیجه مدل ${model} برای ${receipt} و ${hash} است.`;

  it.each(['user', 'assistant'] as const)('isolates technical values in %s prose', (role) => {
    const html = renderTurn({ role, content: text });
    expect(html).toContain('dir="auto"');
    for (const token of [hash, model, receipt]) {
      expect(html).toContain(`<bdi dir="ltr">${token}</bdi>`);
    }
  });

  it('keeps literal prompts intact and never interprets pasted HTML', () => {
    const html = renderTurn({
      role: 'user',
      content: 'سلام `x = 1`\n```html\n<script>hello</script>\n```',
    });
    expect(html).toContain('<bdi dir="ltr">`x = 1`</bdi>');
    expect(html).toContain('<bdi dir="ltr">```html\n&lt;script&gt;hello&lt;/script&gt;\n```</bdi>');
    expect(html).not.toContain('<script>');
  });

  it('keeps the header, inline code, nested model and streaming code fence LTR', () => {
    const html = renderTurn(
      {
        modelId: model,
        content: `سلام \`a.b()\` **${model}**\n\n\`\`\`ts\nconst x = 1`,
      },
      true,
    );
    expect(html).toMatch(/<bdi dir="ltr" class="[^"]+">wireseal\/auto-code:online<\/bdi>/);
    expect(html).toContain(`<strong class="font-semibold text-foreground"><bdi dir="ltr">${model}</bdi>`);
    expect(html).toMatch(/<code dir="ltr"[^>]*>a\.b\(\)<\/code>/);
    expect(html).toMatch(/<pre dir="ltr"[^>]*><code dir="ltr">/);
  });

  it('shows compatibility fallback only on a finished turn that actually received the header', () => {
    const receiptMeta = extractReceiptMetaFromHeaders(
      new Headers({
        [HEADER_WIRESEAL_COMPAT_FALLBACK]: 'json_schema, tool_arguments',
      }),
    );
    expect(renderTurn({ receiptMeta })).toContain(
      `${getServerMessages('fa').workspace.compatibility} · <bdi dir="ltr">json_schema, tool_arguments</bdi>`,
    );
    expect(renderTurn({ receiptMeta }, true)).not.toContain(
      getServerMessages('fa').workspace.compatibility,
    );
    expect(renderTurn({})).not.toContain(getServerMessages('fa').workspace.compatibility);
    expect(renderTurn({ receiptMeta: { ...receiptMeta, compatFallback: null } })).not.toContain(
      'X-Wireseal-Compat-Fallback',
    );
    expect(renderTurn({ content: '', error: 'Upstream error', receiptMeta })).toContain(
      `${getServerMessages('fa').workspace.compatibility} · <bdi dir="ltr">json_schema, tool_arguments</bdi>`,
    );
  });
});
