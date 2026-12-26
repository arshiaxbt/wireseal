// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  redactNormalizedChatRequest,
  redactTextInMemory,
  redactUnknownJsonValue,
  unmaskOpenAiCompletion,
  unmaskText,
  unmaskUnknownJsonValue,
} from '../lib/redact-shield.js';
import { seededInt } from './seeded.js';

function token(pick: (limit: number) => number, length: number) {
  return Array.from({ length }, () => String.fromCharCode(65 + pick(26))).join('');
}

const patterns = {
  wireseal: (s: string) => 'wsl_live_' + s,
  openai: (s: string) => 'sk-proj-' + s,
  github: (s: string) => 'ghp_' + s,
  pat: (s: string) => 'github_pat_' + s,
  google: (s: string) => 'AIza' + s,
  nvidia: (s: string) => 'nvapi-' + s,
  groq: (s: string) => 'gsk_' + s,
  slack: (s: string) => 'xoxb-' + s,
  aws: (s: string) => 'AKIA' + s.slice(0, 16),
  jwt: (s: string) => ['eyJ' + s, 'eyJ' + s, s].join('.'),
  bearer: (s: string) => 'bEaReR\r\n\t' + s + '+/==',
  email: (s: string) => s + '+tag@example.test',
  pem: (s: string) => ['-----BEGIN RSA PRIVATE KEY-----', s, '-----END RSA PRIVATE KEY-----'].join('\r\n'),
  database: (s: string) => `postgresql://test:${s}%40pw@db.test:5432/name?ssl=true`,
  urlKey: (s: string) => `https://example.test/a?auth=sk-${s}&lang=中文`,
  urlToken: (s: string) => `https://example.test/a?access_token=${s}%2F1&lang=中文`,
  userInfo: (s: string) => `https://test:${s}@localhost:8443/path`,
  invisiblePrefix: (s: string) => 's\u200bk-' + s,
  invisibleBody: (s: string) => 'gsk_' + s.slice(0, 15) + '\u2060' + s.slice(15),
  bearerKey: (s: string) => 'Bearer\u00a0sk-' + s + '==',
};

describe(':redact seeded credential corpus', () => {
  it.each(Object.entries(patterns))('removes %s without losing surrounding text or partial values', (name, make) => {
    const pick = seededInt(0xcafe);
    const wrappers = ['«☃ ', '"', "'\\\"", '\n🔐 ', '\t\u202e', '(__WSL_SECRET_0__ '];
    for (let i = 0; i < 24; i++) {
      const marker = token(pick, 32 + pick(33));
      const secret = make(marker);
      const left = wrappers[pick(wrappers.length)]!;
      const text = `${left}${secret} ;\r\n${secret} » 終`;
      const { redactedText, session } = redactTextInMemory(text);
      const label = `${name}, sample ${i}`;
      expect(session.redactedCount, label).toBe(1);
      expect(session.replacementCount, label).toBe(2);
      const [placeholder, value] = session.placeholderToSecret.entries().next().value!;
      // A prefix-only match can hide the full secret while still disclosing its tail.
      expect(value.replace(/[\u200b\u2060]/g, ''), label).toContain(name === 'aws' ? marker.slice(0, 16) : marker);
      expect(redactedText, label).not.toContain(marker.slice(0, 12));
      expect(redactedText, label).not.toContain(marker.slice(-12));
      expect(redactedText.split(placeholder), label).toHaveLength(3);
      expect(unmaskText(redactedText, session.placeholderToSecret), label).toBe(text);
    }
  });

  it('round-trips nested JSON leaves and leaves media, metadata and non-string values intact', () => {
    const pick = seededInt(0xface);
    const uri = 'data:image/png;base64,' + 'A'.repeat(48);
    for (let i = 0; i < 48; i++) {
      const marker = token(pick, 32);
      const secret = patterns.openai(marker);
      let nested: unknown = { url: patterns.database(marker), ['__proto__']: { label: secret } };
      for (let depth = pick(8); depth >= 0; depth--) nested = { data: [false, null, depth, nested] };
      const input = { model: 'fixture', image_url: uri, nested, text: secret };
      const snapshot = JSON.stringify(input);
      const mode = i % 2 ? 'one-way' : 'reversible';
      const { value, session } = redactUnknownJsonValue(input, mode);
      expect(JSON.stringify(input)).toBe(snapshot);
      expect(JSON.stringify(value)).not.toContain(marker);
      expect(value.image_url).toBe(uri);
      expect(value.model).toBe(input.model);
      expect(session.replacementCount).toBe(3);
      const restored = unmaskUnknownJsonValue(value, session);
      expect(JSON.stringify(restored)).toBe(mode === 'one-way' ? JSON.stringify(value) : snapshot);
    }
  });

  it('still recognizes a plain token when an invisible separator follows a word', () => {
    const secret = patterns.groq(token(seededInt(12), 36));
    const text = `value\u200b${secret} 🎨\u200d🖌`;
    const { redactedText, session } = redactTextInMemory(text);
    expect(redactedText).not.toContain(secret);
    expect(unmaskText(redactedText, session.placeholderToSecret)).toBe(text);
  });

  it('restores overlapping credentials in one pass without exposing inner placeholders', () => {
    const secret = patterns.openai(token(seededInt(25), 36));
    const text = `${secret}@example.test and ${secret}`;
    const { redactedText, session } = redactTextInMemory(text);
    expect(redactedText).not.toContain(secret);
    expect(redactedText).not.toContain('@example.test');
    expect(unmaskText(redactedText, session.placeholderToSecret)).toBe(text);
  });

  it('preserves escaped JSON in chat content, tool arguments, tool results and schemas', () => {
    const pick = seededInt(42);
    for (let i = 0; i < 32; i++) {
      const marker = token(pick, 36);
      const secret = patterns.openai(marker);
      const args = { list: [null, 42, true, { key: secret, url: patterns.database(marker), pem: patterns.pem(marker) }] };
      const escaped = JSON.stringify(args).replace('sk-', 'sk\\u002d').replace('://', ':\\/\\/');
      const standalone = redactTextInMemory(escaped);
      expect(standalone.redactedText).not.toContain(marker);
      expect(JSON.parse(unmaskText(standalone.redactedText, standalone.session.placeholderToSecret))).toEqual(args);
      const call = { id: 'one', type: 'function' as const, function: { name: 'test', arguments: escaped } };
      const { request, session } = redactNormalizedChatRequest({
        model: 'fixture', stream: false,
        messages: [
          { role: 'user', content: escaped },
          { role: 'user', content: [{ type: 'text', text: `"${secret}"` }] },
          { role: 'assistant', content: null, reasoning_content: secret, tool_calls: [call] },
          { role: 'tool', content: escaped, tool_call_id: call.id },
        ],
        tools: [{ type: 'function', function: { name: 'test', description: secret, parameters: args } }],
        response_format: args,
      });
      expect(JSON.stringify(request)).not.toContain(marker);
      const calls = request.messages[2]!.tool_calls!;
      for (const raw of [request.messages[0]!.content, calls[0]!.function.arguments, request.messages[3]!.content]) {
        const parsed = JSON.parse(String(raw));
        expect(unmaskUnknownJsonValue(parsed, session)).toEqual(args);
      }
      const echo = unmaskOpenAiCompletion({
        id: 'echo', model: 'fixture', object: 'chat.completion', created: 0,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: {
          role: 'assistant', content: String(request.messages[3]!.content), tool_calls: calls,
        } }],
      }, session).choices[0]!.message;
      expect(JSON.parse(echo.tool_calls![0]!.function.arguments)).toEqual(args);
      expect(JSON.parse(echo.content!)).toEqual(args);
    }
  });

  it('finishes bounded long near-misses without swallowing a final valid key', () => {
    // Exercise repeated word boundaries and unmatched PEM headers without wall-clock thresholds.
    const marker = token(seededInt(77), 36);
    const key = patterns.openai(marker);
    const noise = [
      'a.'.repeat(12_000), '-----BEGIN PRIVATE KEY-----'.repeat(2_000),
      '-----END OTHER-----', 'eyJ'.repeat(800), 'Bearer '.repeat(2_000),
    ].join('\n');
    const { redactedText, session } = redactTextInMemory(noise + '\n' + key);
    expect(redactedText).toBe(noise + '\n' + session.secretToPlaceholder.get(key));
  });
});
