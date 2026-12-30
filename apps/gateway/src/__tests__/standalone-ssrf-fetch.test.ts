// SPDX-License-Identifier: AGPL-3.0-only
import type dns from 'node:dns';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type http from 'node:http';
import type https from 'node:https';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  encryptSecret,
  exportPrivatePkcs8Base64,
  generateAesGcmMasterKeyBase64,
  generateEd25519KeyPair,
} from '@wireseal/shared';
import { describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import {
  invalidateObservabilityIsolateCache,
  KV_OBSERVABILITY_PREFIX,
} from '../lib/observability-broadcast.js';
import {
  createStandaloneSsrfSafeFetch,
  SsrfBlockedError,
  type StandaloneDnsLookupFn,
} from '../lib/standalone-ssrf-fetch.js';
import { createBaseTestEnv, MockKVNamespace, seedApiKeyInKv } from './helpers.js';

interface FakeRequestRecord {
  readonly options: https.RequestOptions;
  readonly bodyChunks: Buffer[];
  destroyedWith: Error | null;
}

function createFakeTransport(opts?: {
  readonly responseStatus?: number;
  readonly responseHeaders?: Record<string, string>;
  readonly responseBody?: string;
  readonly holdResponse?: boolean;
}) {
  const records: FakeRequestRecord[] = [];
  let lookupResult: { err: Error | null; addresses?: dns.LookupAddress[] } | null = null;
  let socketConnectAttempted = false;

  const requestFn = ((
    reqOptions: https.RequestOptions,
    onResponse?: (res: http.IncomingMessage) => void,
  ) => {
    const req = new EventEmitter() as http.ClientRequest & {
      end: (chunk?: unknown) => void;
      destroy: (err?: Error) => void;
      destroyed: boolean;
    };
    const record: FakeRequestRecord = {
      options: reqOptions,
      bodyChunks: [],
      destroyedWith: null,
    };
    records.push(record);
    req.destroyed = false;

    req.destroy = (err?: Error) => {
      if (req.destroyed) return req;
      req.destroyed = true;
      record.destroyedWith = err ?? new Error('destroyed');
      if (err) {
        queueMicrotask(() => req.emit('error', err));
      }
      queueMicrotask(() => req.emit('close'));
      return req;
    };

    req.end = (chunk?: unknown) => {
      if (chunk !== undefined && chunk !== null) {
        record.bodyChunks.push(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'),
        );
      }

      const lookup = reqOptions.lookup;
      if (typeof lookup !== 'function') {
        socketConnectAttempted = true;
        return req;
      }

      lookup(
        String(reqOptions.hostname ?? ''),
        { all: true },
        (err, addressOrList) => {
          if (err) {
            lookupResult = { err };
            req.emit('error', err);
            req.emit('close');
            return;
          }
          const addresses = Array.isArray(addressOrList)
            ? addressOrList
            : [{ address: String(addressOrList), family: 4 }];
          lookupResult = { err: null, addresses };
          socketConnectAttempted = true;

          if (opts?.holdResponse) return;

          const passthrough = new PassThrough();
          const stream = passthrough as unknown as http.IncomingMessage;
          stream.statusCode = opts?.responseStatus ?? 200;
          stream.headers = opts?.responseHeaders ?? { 'content-type': 'text/plain' };
          onResponse?.(stream);
          if (opts?.responseBody !== undefined) {
            passthrough.end(opts.responseBody);
          } else {
            passthrough.end();
          }
          queueMicrotask(() => req.emit('close'));
        },
      );
      return req;
    };

    return req;
  }) as unknown as typeof https.request;

  return {
    requestFn,
    records,
    getLookupResult: () => lookupResult,
    wasSocketConnectAttempted: () => socketConnectAttempted,
  };
}

describe('createStandaloneSsrfSafeFetch (CWE-918 DNS-pinned SSRF protection)', () => {
  const blockedResolvedIps = [
    { ip: '127.0.0.1', family: 4 },
    { ip: '::1', family: 6 },
    { ip: '::ffff:127.0.0.1', family: 6 },
    { ip: '10.0.0.1', family: 4 },
    { ip: '169.254.169.254', family: 4 },
    { ip: '172.16.0.1', family: 4 },
    { ip: '192.168.1.1', family: 4 },
    { ip: 'fc00::1', family: 6 },
    { ip: 'fe80::1', family: 6 },
  ] as const;

  it.each(blockedResolvedIps)(
    'rejects domain resolving to blocked IP $ip before socket connect',
    async ({ ip, family }) => {
      const transport = createFakeTransport();
      const dnsLookupFn = vi.fn<StandaloneDnsLookupFn>(async () => [{ address: ip, family }]);
      const safeFetch = createStandaloneSsrfSafeFetch({
        dnsLookupFn,
        requestFn: transport.requestFn,
      });

      await expect(safeFetch('https://rebind.attacker.example/hook')).rejects.toBeInstanceOf(
        SsrfBlockedError,
      );
      expect(dnsLookupFn).toHaveBeenCalledTimes(1);
      expect(transport.wasSocketConnectAttempted()).toBe(false);
    },
  );

  it('rejects mixed DNS responses containing both a public IP and 127.0.0.1 before socket connect', async () => {
    const transport = createFakeTransport();
    const dnsLookupFn = vi.fn<StandaloneDnsLookupFn>(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    const safeFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn,
      requestFn: transport.requestFn,
    });

    await expect(safeFetch('https://mixed.attacker.example/audio.mp3')).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    expect(transport.wasSocketConnectAttempted()).toBe(false);
  });

  it('fails closed on DNS errors and empty address lists', async () => {
    const emptyTransport = createFakeTransport();
    const emptyFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn: async () => [],
      requestFn: emptyTransport.requestFn,
    });
    await expect(emptyFetch('https://empty.example.com/hook')).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    expect(emptyTransport.wasSocketConnectAttempted()).toBe(false);

    const errTransport = createFakeTransport();
    const errFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn: async () => {
        throw new Error('ENOTFOUND');
      },
      requestFn: errTransport.requestFn,
    });
    await expect(errFetch('https://missing.example.com/hook')).rejects.toThrow('ENOTFOUND');
    expect(errTransport.wasSocketConnectAttempted()).toBe(false);
  });

  it('rejects non-HTTPS protocols and blocked literal hostnames before DNS lookup', async () => {
    const dnsLookupFn = vi.fn<StandaloneDnsLookupFn>(async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    const transport = createFakeTransport();
    const safeFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn,
      requestFn: transport.requestFn,
    });

    for (const url of [
      'http://public.example.com/file.mp3',
      'file:///etc/passwd',
      'https://localhost/admin',
      'https://127.0.0.1/internal',
      'https://[::1]/internal',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1.nip.io/audio.mp3',
      'https://metadata.internal/token',
    ]) {
      await expect(safeFetch(url)).rejects.toBeInstanceOf(SsrfBlockedError);
    }
    expect(dnsLookupFn).not.toHaveBeenCalled();
    expect(transport.records).toHaveLength(0);
  });

  it('preserves TLS SNI, disables socket reuse, enforces manual 3xx handling, streams body, and honors AbortSignal', async () => {
    const redirectTransport = createFakeTransport({
      responseStatus: 302,
      responseHeaders: { location: 'https://127.0.0.1/secret' },
      responseBody: 'ignored redirect body',
    });
    const redirectFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      requestFn: redirectTransport.requestFn,
    });
    const redirectRes = await redirectFetch('https://media.example.com/start.mp3', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    });

    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('https://127.0.0.1/secret');
    expect(redirectTransport.records).toHaveLength(1);
    expect(redirectTransport.records[0]?.options.servername).toBe('media.example.com');
    expect(redirectTransport.records[0]?.options.agent).toBe(false);
    expect(redirectTransport.records[0]?.options.headers).toMatchObject({
      'content-type': 'application/json',
      'content-length': '11',
    });
    expect(Buffer.concat(redirectTransport.records[0]!.bodyChunks).toString('utf8')).toBe(
      '{"ok":true}',
    );

    const ipTransport = createFakeTransport({ responseStatus: 200, responseBody: 'audio-bytes' });
    const ipFetch = createStandaloneSsrfSafeFetch({
      requestFn: ipTransport.requestFn,
    });
    const ipRes = await ipFetch('https://93.184.216.34/clip.mp3');
    expect(await ipRes.text()).toBe('audio-bytes');
    expect(ipTransport.records[0]?.options.servername).toBeUndefined();
    expect(ipTransport.records[0]?.options.agent).toBe(false);

    const preAborted = new AbortController();
    preAborted.abort(new Error('cancelled-before-send'));
    await expect(ipFetch('https://93.184.216.34/clip.mp3', { signal: preAborted.signal })).rejects.toThrow(
      'cancelled-before-send',
    );
    expect(ipTransport.records).toHaveLength(1);

    const liveTransport = createFakeTransport({ holdResponse: true });
    const liveFetch = createStandaloneSsrfSafeFetch({
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      requestFn: liveTransport.requestFn,
    });
    const abortCtrl = new AbortController();
    const pending = liveFetch('https://slow.example.com/clip.mp3', { signal: abortCtrl.signal });
    abortCtrl.abort(new Error('cancelled-mid-flight'));
    await expect(pending).rejects.toThrow('cancelled-mid-flight');
    expect(liveTransport.records[0]?.destroyedWith?.message).toBe('cancelled-mid-flight');
  });

  it('routes wireseal_transcribe_audio and observability webhooks through userOutboundFetchImpl in app runtime', async () => {
    const rawKey = 'wsl_live_0000_0000_0000_0001';
    const userId = 'user_ssrf_pin_test';
    invalidateObservabilityIsolateCache(userId);
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, rawKey, { id: 'key_ssrf_pin', userId });

    const kp = await generateEd25519KeyPair(true);
    const privateKeyPkcs8Base64 = await exportPrivatePkcs8Base64(kp.privateKey);
    const masterKey = await generateAesGcmMasterKeyBase64();
    const endpointEnc = await encryptSecret(
      'https://rebind-hook.attacker.example/webhook',
      masterKey,
      `${userId}:obs:hook_1:endpoint`,
    );
    kv.seed(`${KV_OBSERVABILITY_PREFIX}${userId}`, [
      {
        id: 'hook_1',
        name: 'Rebind Hook',
        targetType: 'webhook',
        enabled: true,
        events: ['trace'],
        endpointCiphertext: endpointEnc.ciphertext,
        endpointIv: endpointEnc.iv,
        endpointAuthTag: endpointEnc.authTag,
        secretCiphertext: null,
        secretIv: null,
        secretAuthTag: null,
      },
    ]);

    const transport = createFakeTransport();
    const dnsLookupFn = vi.fn<StandaloneDnsLookupFn>(async () => [
      { address: '127.0.0.1', family: 4 },
    ]);
    const userOutboundFetchImpl = createStandaloneSsrfSafeFetch({
      dnsLookupFn,
      requestFn: transport.requestFn,
    });
    const upstreamFetchCalls: string[] = [];
    const fetchImpl: typeof globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      upstreamFetchCalls.push(url);
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-ssrf-pin',
          object: 'chat.completion',
          created: 1735560000,
          model: 'stealth/glyph-cluster',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const app = createGatewayApp({
      standalone: true,
      fetchImpl,
      userOutboundFetchImpl,
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_BYOK_MASTER_KEY: masterKey,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: 'wireseal-ssrf-pin-k1',
    });

    // 1. wireseal_transcribe_audio must use userOutboundFetchImpl and fail closed with ssrf_blocked (no IP leak)
    const mcpRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ssrf-audio-1',
          method: 'tools/call',
          params: {
            name: 'wireseal_transcribe_audio',
            arguments: { audio_url: 'https://rebind-audio.attacker.example/sample.mp3' },
          },
        }),
      },
      env,
    );
    expect(mcpRes.status).toBe(200);
    const mcpJson = (await mcpRes.json()) as {
      result: {
        isError: boolean;
        content: Array<{ text: string }>;
        structuredContent: { code: string; status: number };
      };
    };
    expect(mcpJson.result.isError).toBe(true);
    expect(mcpJson.result.structuredContent.code).toBe('ssrf_blocked');
    expect(mcpJson.result.structuredContent.status).toBe(400);
    expect(mcpJson.result.content[0]?.text).not.toContain('127.0.0.1');
    expect(upstreamFetchCalls).toEqual([]);
    expect(transport.wasSocketConnectAttempted()).toBe(false);

    // 2. Observability webhook broadcast must also route through userOutboundFetchImpl (never fetchImpl)
    const waitUntilPromises: Promise<unknown>[] = [];
    const execCtx = {
      waitUntil: (p: Promise<unknown>) => {
        waitUntilPromises.push(Promise.resolve(p));
      },
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;

    const chatRes = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'stealth/glyph-cluster',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      },
      env,
      execCtx,
    );
    expect(chatRes.status).toBe(200);
    await Promise.all(waitUntilPromises);

    expect(dnsLookupFn).toHaveBeenCalledWith('rebind-audio.attacker.example', {
      all: true,
      family: 0,
    });
    expect(dnsLookupFn).toHaveBeenCalledWith('rebind-hook.attacker.example', {
      all: true,
      family: 0,
    });
    expect(
      upstreamFetchCalls.some((url) => url.includes('rebind-hook.attacker.example')),
    ).toBe(false);
    expect(transport.wasSocketConnectAttempted()).toBe(false);
  });

  it('keeps Cloudflare Worker entrypoint isolated from node:dns/node:http/node:https imports', () => {
    const gatewaySrc = path.resolve(__dirname, '..');
    const indexSrc = readFileSync(path.join(gatewaySrc, 'index.ts'), 'utf8');
    const mcpSrc = readFileSync(path.join(gatewaySrc, 'routes/mcp.ts'), 'utf8');
    const standaloneSrc = readFileSync(path.join(gatewaySrc, 'standalone.ts'), 'utf8');

    for (const src of [indexSrc, mcpSrc]) {
      expect(src).not.toMatch(/standalone-ssrf-fetch/);
      expect(src).not.toMatch(/from\s+['"]node:(?:dns|http|https|net)['"]/);
    }
    expect(standaloneSrc).toContain('createStandaloneSsrfSafeFetch');
  });
});
