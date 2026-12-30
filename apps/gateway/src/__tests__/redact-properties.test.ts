// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  createUnmaskingOpenAiSseStream,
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

  it('masks the entire sensitive field when only part of its value matches a provider rule', () => {
    const secret = '前置:' + patterns.openai(token(seededInt(33), 36)) + ':پایان';
    const config = { DB_PASSWORD: secret };
    const json = JSON.stringify(config);
    for (const raw of [json, 'Config ' + json, 'log ' + JSON.stringify(json), 'PASSWORD="' + secret + '"']) {
      const { redactedText, session } = redactTextInMemory(raw);
      expect(redactedText).not.toMatch(/前置|پایان/);
      expect(unmaskText(redactedText, session.placeholderToSecret)).toBe(raw);
    }
    const { value, session } = redactUnknownJsonValue(config);
    expect(value.DB_PASSWORD).toBe(session.secretToPlaceholder.get(secret));
    expect(unmaskUnknownJsonValue(value, session)).toEqual(config);
  });

  it('keeps the sensitive field name through nested string arrays only', () => {
    const config = {
      client_secret: ['東京-αβ-一番', [null, '東京-αβ-二番'], { label: 'visible label' }, '東京-αβ-三番'],
      notes: ['visible note'],
    };
    const raw = JSON.stringify(config).replace('client_secret', 'client\\u005fsecret');
    const { request, session } = redactNormalizedChatRequest({
      model: 'fixture', stream: false, messages: [{ role: 'user', content: raw }], response_format: config,
    });
    const media = redactUnknownJsonValue(config);
    for (const result of [JSON.parse(String(request.messages[0]!.content)), request.response_format, media.value]) {
      expect(JSON.stringify(result)).not.toContain('東京');
      expect(JSON.stringify(result)).toContain('visible label');
      expect(JSON.stringify(result)).toContain('visible note');
    }
    expect(session.redactedCount).toBe(3);
    expect(session.replacementCount).toBe(6);
    expect(JSON.parse(unmaskText(String(request.messages[0]!.content), session.placeholderToSecret))).toEqual(config);
    expect(unmaskUnknownJsonValue(media.value, media.session)).toEqual(config);
  });

  it('keeps escaped quotes and trailing Unicode inside a JSON log value', () => {
    for (const joiner of ['"', '\\"', '\\\\', '\n', '🙂']) {
      const value = '左側abc123' + joiner + '右側xyz456';
      const log = '設定 ' + JSON.stringify(JSON.stringify({ client_secret: value, label: 'سلام' }));
      const { redactedText, session } = redactTextInMemory(log);
      expect(redactedText).not.toMatch(/左側|右側/);
      expect(redactedText).toContain('سلام');
      expect(unmaskText(redactedText, session.placeholderToSecret)).toBe(log);
    }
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

  it('restores independent refusal, text and JSON tool fields through every byte boundary', async () => {
    const secret = 'می\u200cدانم"東京\n🧭';
    const { value, session } = redactUnknownJsonValue({ password: secret });
    const deltas = Array.from(value.password, (char, i) => ({
      content: (i ? '' : 'é ') + char,
      refusal: (i ? '' : 'لا ') + char,
      tool_calls: [{ index: 0, function: {
        arguments: (i ? '' : '{"city":"') + char + (i + 1 === value.password.length ? '"}' : ''),
      } }],
    }));
    const bytes = new TextEncoder().encode(deltas.map(delta =>
      'data: ' + JSON.stringify({ choices: [{ index: 0, delta }] }) + '\r\n\r\n',
    ).join('') + 'data: [DONE]\r\n\r\n');
    let pos = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) { if (pos === bytes.length) c.close(); else c.enqueue(bytes.subarray(pos, ++pos)); },
    });
    const wire = await new Response(createUnmaskingOpenAiSseStream(stream, session)).text();
    const out = wire.split('\n').filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)).choices[0].delta);
    expect(out.map(d => d.content).join('')).toBe('é ' + secret);
    expect(JSON.parse(out.map(d => d.tool_calls?.[0].function.arguments).join(''))).toEqual({ city: secret });
    expect(out.map(d => d.refusal).join('')).toBe('لا ' + secret);
    const echo = unmaskOpenAiCompletion({
      id: 'echo', model: 'fixture', object: 'chat.completion', created: 0,
      choices: [{ index: 0, finish_reason: 'stop', message: {
        role: 'assistant', content: null, refusal: value.password,
      } }],
    }, session);
    expect(echo.choices[0]!.message.refusal).toBe(secret);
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

  it('redacts plain env/config secret assignments across sync and streaming :redact paths', async () => {
    const dbPw = 'hunter' + '2_prod_99';
    const exportSec = 'my real ' + 'api sec' + 'ret';
    const tok = 'tok_val' + '_abc123';
    const apiKey = 'custom_' + 'key_7890';
    const priv = 'priv_' + 'hex_deadbeef';
    const access = 'acc_' + 'key_4321';
    const shortPass = 'dbpass' + '_4242';
    const dsn = 'admin:dsn_' + 'pw_88@db.internal:5432/app';
    const yamlPw = 'yaml_' + 'pw_5566';

    const input = [
      `DB_PASSWORD=${dbPw}`,
      `export API_SECRET="${exportSec}"`,
      `MY_TOKEN='${tok}'`,
      `SLACK_API_KEY=${apiKey}`,
      `APP_PRIVATE_KEY=${priv}`,
      `AWS_ACCESS_KEY=${access}`,
      `DB_PASS=${shortPass}`,
      `DATABASE_URL=${dsn}`,
      `db_password: ${yamlPw}`,
    ].join('\n');

    const { redactedText, session } = redactTextInMemory(input, 'reversible');
    for (const secret of [dbPw, exportSec, tok, apiKey, priv, access, shortPass, dsn, yamlPw]) {
      expect(redactedText, secret).not.toContain(secret);
    }
    expect(redactedText).toContain('export API_SECRET="__WSL_SECRET_');
    expect(redactedText).toContain("MY_TOKEN='__WSL_SECRET_");
    expect(redactedText).toContain('DB_PASSWORD=__WSL_SECRET_');
    expect(session.redactedCount).toBe(9);
    expect(unmaskText(redactedText, session.placeholderToSecret, session.nonce)).toBe(input);

    // Streaming SSE round-trip with a placeholder split across delta chunk boundaries
    const placeholder = session.secretToPlaceholder.get(dbPw)!;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const splitAt = Math.floor(placeholder.length / 2);
    const sseEvents = [
      { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: `DB_PASSWORD=${placeholder.slice(0, splitAt)}` }, finish_reason: null }] },
      { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: placeholder.slice(splitAt) }, finish_reason: 'stop' }] },
    ];
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const ev of sseEvents) controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const outStream = createUnmaskingOpenAiSseStream(source, session);
    const reader = outStream.getReader();
    let combined = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      combined += decoder.decode(value, { stream: true });
    }
    const contentOut = combined
      .split('\n\n')
      .filter((f) => f.startsWith('data: {'))
      .map((f) => {
        const parsed = JSON.parse(f.slice(6)) as { choices: Array<{ delta?: { content?: string } }> };
        return parsed.choices[0]?.delta?.content ?? '';
      })
      .join('');
    expect(contentOut).toBe(`DB_PASSWORD=${dbPw}`);
  });

  it('does not false-positive on env placeholders, empty values, code refs, or normal prose', () => {
    const safeText = [
      'DB_PASSWORD=your_password',
      'API_TOKEN="your-token-here"',
      'TOKEN=<token>',
      'API_KEY="<api_key>"',
      'API_KEY=xxx',
      'API_KEY=XXXXXXXX',
      'SECRET=***',
      'SECRET=******',
      'DB_PASSWORD=[REDACTED]',
      'DB_PASSWORD=',
      'DB_PASSWORD=""',
      "DB_PASSWORD=''",
      'DB_PASSWORD=$DB_PASSWORD',
      'API_TOKEN=${API_TOKEN}',
      'const api_key = process.env.OPENAI_API_KEY',
      'const token = getToken()',
      'DATABASE_URL=sqlite:///tmp/dev.db',
      'api_key: string',
      'token: expired',
      'Authorization: Bearer',
      "if (token === 'not_an_env_assign') return;",
      'The password is required for login.',
      'Set your secret token in the dashboard.',
    ].join('\n');

    const { redactedText, session } = redactTextInMemory(safeText, 'reversible');
    expect(session.redactedCount).toBe(0);
    expect(redactedText).toBe(safeText);
  });

  it('redacts JSON secrets, SECRET_KEY names, mixed-quote values, and inline semicolons without leaking (Cod3XdecodE)', async () => {
    const jsonPw = 'fake' + 'Value77';
    const secKey = 'sec_' + 'val_8899';
    const stripeSec = 'strp_' + 'val_5544';
    const doubleWithSingle = "abc'defgh";
    const singleWithDouble = 'abc"defgh';
    const inlineSemi = 'fake' + 'Value;77';
    const shellSemi = 'fake' + 'Shell77';

    // 1. Standalone valid JSON (e.g., ~/.claude/settings.json)
    const jsonConfig = JSON.stringify(
      {
        env: {
          DB_PASSWORD: jsonPw,
          STRIPE_SECRET_KEY: stripeSec,
          SAFE_PLACEHOLDER: 'your_api_key_here',
          EMPTY: '',
          FLAG: true,
          COUNT: 42,
        },
        DB_PASSWORD: doubleWithSingle,
        TOKEN: singleWithDouble,
        list: ['safe_item', { SECRET_KEY: secKey }],
      },
      null,
      2,
    );
    const jsonRes = redactTextInMemory(jsonConfig, 'reversible');
    for (const s of [jsonPw, secKey, stripeSec, doubleWithSingle, singleWithDouble]) {
      expect(jsonRes.redactedText, s).not.toContain(s);
    }
    expect(() => JSON.parse(jsonRes.redactedText)).not.toThrow();
    expect(jsonRes.redactedText).toContain('your_api_key_here');
    expect(jsonRes.redactedText).toContain('safe_item');
    expect(unmaskText(jsonRes.redactedText, jsonRes.session.placeholderToSecret, jsonRes.session.nonce)).toBe(
      jsonConfig,
    );

    // 2. redactUnknownJsonValue (decisions / embeddings / ocr / rerank)
    const unknownRes = redactUnknownJsonValue({
      model: 'fixture',
      DB_PASSWORD: jsonPw,
      STRIPE_SECRET_KEY: stripeSec,
      placeholder: 'your_api_key_here',
    });
    expect(JSON.stringify(unknownRes.value)).not.toContain(jsonPw);
    expect(JSON.stringify(unknownRes.value)).not.toContain(stripeSec);
    expect(unknownRes.value.model).toBe('fixture');
    expect(unmaskUnknownJsonValue(unknownRes.value, unknownRes.session)).toEqual({
      model: 'fixture',
      DB_PASSWORD: jsonPw,
      STRIPE_SECRET_KEY: stripeSec,
      placeholder: 'your_api_key_here',
    });

    // 3. Embedded JSON in prose, SECRET_KEY, mixed quotes, and inline/shell semicolons
    const textInput = [
      `Config: {"DB_PASSWORD": "${jsonPw}", "STRIPE_SECRET_KEY": "${stripeSec}"}`,
      `SECRET_KEY=${secKey}`,
      `STRIPE_SECRET_KEY=${stripeSec}`,
      `DB_PASSWORD="${doubleWithSingle}"`,
      `DB_PASSWORD='${singleWithDouble}'`,
      `DB_PASSWORD=${inlineSemi}`,
      `export DB_PASSWORD=${shellSemi}; echo done`,
    ].join('\n');
    const textRes = redactTextInMemory(textInput, 'reversible');
    for (const s of [jsonPw, secKey, stripeSec, doubleWithSingle, singleWithDouble, inlineSemi, shellSemi]) {
      expect(textRes.redactedText, s).not.toContain(s);
    }
    expect(textRes.redactedText).not.toContain(';77');
    expect(textRes.redactedText).toContain('; echo done');
    expect(unmaskText(textRes.redactedText, textRes.session.placeholderToSecret, textRes.session.nonce)).toBe(
      textInput,
    );

    // 4. Streaming SSE round-trip for semicolon secret split across chunks
    const semiPlaceholder = textRes.session.secretToPlaceholder.get(inlineSemi)!;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const splitAt = Math.floor(semiPlaceholder.length / 2);
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunks = [
          { id: 'c2', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: `DB_PASSWORD=${semiPlaceholder.slice(0, splitAt)}` }, finish_reason: null }] },
          { id: 'c2', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: semiPlaceholder.slice(splitAt) }, finish_reason: 'stop' }] },
        ];
        for (const ev of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const reader = createUnmaskingOpenAiSseStream(source, textRes.session).getReader();
    let sse = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sse += decoder.decode(value, { stream: true });
    }
    const contentOut = sse
      .split('\n\n')
      .filter((f) => f.startsWith('data: {'))
      .map((f) => (JSON.parse(f.slice(6)) as { choices: Array<{ delta?: { content?: string } }> }).choices[0]?.delta?.content ?? '')
      .join('');
    expect(contentOut).toBe(`DB_PASSWORD=${inlineSemi}`);
  });
});
