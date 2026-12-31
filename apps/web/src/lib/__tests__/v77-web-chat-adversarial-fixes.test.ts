// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuth, isLocalLoopbackHostname, resolveBaseUrl } from '../auth';
import {
  clearAllChatData,
  createChatId,
  getAttachment,
  getMemoryAttachmentCountForTests,
  putAttachment,
  resetChatDbConnectionForTests,
  type ChatMessage,
} from '../chat-db';
import {
  DEFAULT_CHAT_MODIFIERS,
  generateWiresealImage,
  parseWebCitationsHeader,
  runWiresealOcr,
  sanitizeCitationUrl,
  sanitizeHttpsUrl,
} from '../chat-stream';
import {
  getDemoCredsStore,
  getDemoKeysStore,
  isLocalDemoAllowed,
  resolveCredentialActor,
} from '../credentials-store';
import { formatMessage, SUPPORTED_LOCALES } from '../i18n';
import { I18nProvider } from '../i18n/context';
import { getServerMessages } from '../i18n/server';
import { resolveMcpOAuthOrigins } from '../mcp-oauth';
import { ChatMarkdown, parseMarkdownBlocks } from '@/components/chat/chat-markdown';
import { ChatTurn } from '@/components/chat/chat-turn';
import { reconstructPendingImageFromMessage } from '@/components/chat-workspace';
import { GET as getKiloCimd } from '@/app/oauth/kilo-client.json/route';
import { GET as getAuthServerMetadata } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as openrouterStart } from '@/app/api/oauth/openrouter/start/route';
import { GET as kiloStart } from '@/app/api/oauth/kilo/start/route';
import { GET as bazaarlinkStart } from '@/app/api/oauth/bazaarlink/start/route';
import { GET as orcarouterStart } from '@/app/api/oauth/orcarouter/start/route';
import { GET as cloudflareStart } from '@/app/api/oauth/cloudflare/start/route';
import { GET as kadoStart } from '@/app/api/oauth/kado/start/route';

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

describe('V7.7 Adversarial Cross-Review Fixes (B1, B3, B4-web, B5, B6, B7, B10, B11, B14)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.BETTER_AUTH_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.DATABASE_URL;
    getDemoCredsStore().clear();
    getDemoKeysStore().clear();
    resetChatDbConnectionForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetChatDbConnectionForTests();
  });

  describe('B1 & B3: /chat Turnstile-Safe Key Minting, Visible Key Alerts & Prompt Preservation', () => {
    const workspaceSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
      'utf8',
    );

    it('routes Mint chat key through Turnstile-backed openKeyModal instead of unguarded POST /api/keys', () => {
      expect(workspaceSrc).not.toContain("fetch('/api/keys'");
      expect(workspaceSrc).toContain('function handleOpenMintKeyModal()');
      expect(workspaceSrc).toMatch(
        /openKeyModal\(isVirtualRouterModel\(selectedModelId\) \? undefined : selectedModelId, \{\s*requireZdr: modifiers\.zdr,/,
      );
      // Visible alert banner rendered outside keyPopoverOpen when popover is closed
      expect(workspaceSrc).toContain('!keyPopoverOpen && (keyError || isProviderKeyMistake)');
    });

    it('guards missing API key at the top of handleSubmit BEFORE clearing input or attachment (B3)', () => {
      const submitMatch = /function handleSubmit\(\)\s*\{[\s\S]*?\n  \}/.exec(workspaceSrc);
      expect(submitMatch).not.toBeNull();
      const body = submitMatch![0];
      const keyCheckIdx = body.indexOf('if (!effectiveApiKey)');
      const clearInputIdx = body.indexOf("setInput('')");
      const clearAttIdx = body.indexOf('setAttachment(null)');
      const revokeIdx = body.indexOf('URL.revokeObjectURL');

      expect(keyCheckIdx).toBeGreaterThan(-1);
      expect(clearInputIdx).toBeGreaterThan(keyCheckIdx);
      expect(clearAttIdx).toBeGreaterThan(keyCheckIdx);
      expect(revokeIdx).toBeGreaterThan(keyCheckIdx);
    });
  });

  describe('B4-web: HTTP + HTTPS Web Citations & Clean Hostname/Title Chip Rendering', () => {
    it('allows http:// and https:// citations while rejecting javascript:, data:, vbscript:, file:, and credentials', () => {
      expect(sanitizeCitationUrl('http://neverssl.com/guide')).toBe('http://neverssl.com/guide');
      expect(sanitizeCitationUrl('https://wireseal.dev/docs')).toBe('https://wireseal.dev/docs');
      expect(sanitizeCitationUrl('javascript:alert(document.domain)')).toBeNull();
      expect(sanitizeCitationUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(sanitizeCitationUrl('vbscript:Execute("MsgBox 1")')).toBeNull();
      expect(sanitizeCitationUrl('file:///etc/passwd')).toBeNull();
      expect(sanitizeCitationUrl('http://admin:secret@example.com/path')).toBeNull();
      expect(sanitizeHttpsUrl('http://neverssl.com/image.png')).toBeNull();
    });

    it('renders both http:// and https:// citations in ChatTurn without cramming 180-char snippets into hostname', () => {
      const longSnippet =
        'This 180-character search snippet explains RFC 6962 Certificate Transparency Merkle tree inclusion proofs in detail and must only appear in the hover title attribute, never as hostname.';
      const headerValue = toBase64Url(
        JSON.stringify([
          { t: 'HTTP Archive Paper', u: 'http://archive.example.org/rfc', s: longSnippet },
          { t: 'Wireseal Verify', u: 'https://www.wireseal.dev/verify', s: 'Ed25519 verification' },
        ]),
      );
      const parsed = parseWebCitationsHeader(headerValue);
      expect(parsed).toHaveLength(2);

      const assistantMsg: ChatMessage = {
        id: 'msg_b4_turn',
        threadId: 'thr_b4',
        role: 'assistant',
        content: 'Grounded summary.',
        citations: parsed,
        createdAt: Date.now(),
      };

      const html = renderToStaticMarkup(
        React.createElement(I18nProvider, { initialLocale: 'en', initialMessages: getServerMessages('en') }, React.createElement(ChatTurn, {
            message: assistantMsg,
            githubRepoUrl: 'https://github.com/arshiaxbt/wireseal',
            onInspectReceipt: async () => undefined,
          })),
      );

      expect(html).toContain('href="http://archive.example.org/rfc"');
      expect(html).toContain('href="https://www.wireseal.dev/verify"');
      expect(html).toContain('>archive.example.org<');
      expect(html).toContain('>wireseal.dev<');
      expect(html).toContain('>HTTP Archive Paper<');
      // Snippet is placed in the `title="..."` attribute, never rendered inside visible text spans
      expect(html).toContain(`title="${longSnippet}"`);
      expect(html).not.toContain(`>${longSnippet}<`);
    });
  });

  describe('B5: Local wrangler dev (:8787) & IPv6 Loopback ([::1]) Support in Auth & Credentials', () => {
    it('recognizes localhost, 127.0.0.1, ::1, and [::1] as local loopback hostnames', () => {
      expect(isLocalLoopbackHostname('localhost')).toBe(true);
      expect(isLocalLoopbackHostname('127.0.0.1')).toBe(true);
      expect(isLocalLoopbackHostname('::1')).toBe(true);
      expect(isLocalLoopbackHostname('[::1]')).toBe(true);
      expect(isLocalLoopbackHostname('wireseal.dev')).toBe(false);
      expect(isLocalLoopbackHostname('127.0.0.1.nip.io')).toBe(false);
    });

    it('preserves http://localhost:8787 and http://[::1]:3000 in local dev even when BETTER_AUTH_URL is set', async () => {
      process.env.BETTER_AUTH_URL = 'https://wireseal.dev';
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

      const wranglerUrl = new URL('http://localhost:8787/api/auth/sign-in/email');
      const ipv6Url = new URL('http://[::1]:3000/api/auth/get-session');

      expect(await resolveBaseUrl(wranglerUrl)).toBe('http://localhost:8787');
      expect(await resolveBaseUrl(ipv6Url)).toBe('http://[::1]:3000');

      const wranglerAuth = await getAuth(wranglerUrl);
      const wranglerCtx = await wranglerAuth.$context;
      expect(wranglerCtx.baseURL).toContain('http://localhost:8787');
      expect(wranglerCtx.trustedOrigins).toContain('http://localhost:8787');

      const ipv6Auth = await getAuth(ipv6Url);
      const ipv6Ctx = await ipv6Auth.$context;
      expect(ipv6Ctx.baseURL).toContain('http://[::1]:3000');
      expect(ipv6Ctx.trustedOrigins).toContain('http://[::1]:3000');

      // In staging/production, loopback requestUrl is strictly ignored
      process.env.ENVIRONMENT = 'staging';
      expect(await resolveBaseUrl(wranglerUrl)).toBe('https://wireseal.dev');
      expect(await resolveBaseUrl(ipv6Url)).toBe('https://wireseal.dev');
    });

    it('permits IPv6 [::1] local demo sessions while still rejecting external hosts', async () => {
      const ipv6Url = new URL('http://[::1]:3000/api/keys');
      const ipv6Headers = new Headers({
        host: '[::1]:3000',
        'x-wireseal-demo-session': '1',
      });
      expect(await isLocalDemoAllowed(ipv6Headers, ipv6Url)).toBe(true);
      const actor = await resolveCredentialActor(ipv6Headers, { requestUrl: ipv6Url });
      expect(actor).toEqual({ userId: 'demo-user-local', isDemo: true });

      const spoofedHeaders = new Headers({
        host: '[::1]:3000',
        'x-forwarded-host': 'evil.attacker.example',
        'x-wireseal-demo-session': '1',
      });
      expect(await isLocalDemoAllowed(spoofedHeaders, ipv6Url)).toBe(false);
    });
  });

  describe('B6: Host / X-Forwarded-Host Cache-Poisoning Hardening Across OAuth Endpoints', () => {
    it('prevents Host cache poisoning on /oauth/kilo-client.json and /.well-known/oauth-authorization-server', async () => {
      const cimdRes = await getKiloCimd(
        new Request('https://evil-poison.example/oauth/kilo-client.json', {
          headers: {
            host: 'evil-poison.example',
            'x-forwarded-host': 'evil-poison.example',
          },
        }),
      );
      expect(cimdRes.status).toBe(200);
      const cimdJson = (await cimdRes.json()) as {
        client_id: string;
        client_uri: string;
        redirect_uris: string[];
      };
      expect(cimdJson.client_id).toBe('https://wireseal.dev/oauth/kilo-client.json');
      expect(cimdJson.client_uri).toBe('https://wireseal.dev');
      expect(cimdJson.redirect_uris).toEqual(['https://wireseal.dev/api/oauth/kilo/callback']);

      // Local wrangler dev still resolves dynamically to localhost:8787
      const localCimdRes = await getKiloCimd(
        new Request('http://localhost:8787/oauth/kilo-client.json'),
      );
      const localCimdJson = (await localCimdRes.json()) as { client_id: string };
      expect(localCimdJson.client_id).toBe('http://localhost:8787/oauth/kilo-client.json');

      // /.well-known/oauth-authorization-server with NEXT_PUBLIC_APP_URL unset
      const wellKnownRes = await getAuthServerMetadata(
        new Request('https://evil-poison.example/.well-known/oauth-authorization-server'),
      );
      const wellKnownJson = (await wellKnownRes.json()) as {
        issuer: string;
        authorization_endpoint: string;
      };
      expect(wellKnownJson.issuer).toBe('https://wireseal.dev');
      expect(wellKnownJson.authorization_endpoint).toBe('https://wireseal.dev/oauth/authorize');

      const origins = await resolveMcpOAuthOrigins(
        new URL('https://evil-poison.example/oauth/authorize'),
      );
      expect(origins.webOrigin).toBe('https://wireseal.dev');
    });

    it('enforces canonical resolveBaseUrl callback origins on all 6 /api/oauth/*/start routes', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
      process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf_client_b6';
      process.env.KADO_OAUTH_CLIENT_ID = 'kado_client_b6';

      const cases = [
        {
          fn: openrouterStart,
          url: 'https://evil-host.example/api/oauth/openrouter/start?mode=legacy_recovery',
          param: 'callback_url',
          expectedPrefix: 'https://wireseal.dev/api/oauth/openrouter/callback',
        },
        {
          fn: kiloStart,
          url: 'https://evil-host.example/api/oauth/kilo/start?mode=legacy_recovery',
          param: 'redirect_uri',
          expectedPrefix: 'https://wireseal.dev/api/oauth/kilo/callback',
        },
        {
          fn: bazaarlinkStart,
          url: 'https://evil-host.example/api/oauth/bazaarlink/start?mode=legacy_recovery',
          param: 'callback_url',
          expectedPrefix: 'https://wireseal.dev/api/oauth/bazaarlink/callback',
        },
        {
          fn: orcarouterStart,
          url: 'https://evil-host.example/api/oauth/orcarouter/start?mode=legacy_recovery',
          param: 'callback_url',
          expectedPrefix: 'https://wireseal.dev/api/oauth/orcarouter/callback',
        },
        {
          fn: cloudflareStart,
          url: 'https://evil-host.example/api/oauth/cloudflare/start?mode=legacy_recovery',
          param: 'redirect_uri',
          expectedPrefix: 'https://wireseal.dev/api/oauth/cloudflare/callback',
        },
        {
          fn: kadoStart,
          url: 'https://evil-host.example/api/oauth/kado/start?mode=legacy_recovery',
          param: 'redirect_uri',
          expectedPrefix: 'https://wireseal.dev/api/oauth/kado/callback',
        },
      ] as const;

      for (const tc of cases) {
        const res = await tc.fn(
          new Request(tc.url, {
            headers: {
              host: 'evil-host.example',
              'x-forwarded-host': 'evil-host.example',
            },
          }),
        );
        expect(res.status).toBe(303);
        const location = new URL(res.headers.get('location')!);
        const cb = location.searchParams.get(tc.param) ?? '';
        expect(cb.startsWith(tc.expectedPrefix)).toBe(true);
        expect(cb).not.toContain('evil-host.example');
        if (tc.fn === kiloStart) {
          expect(location.searchParams.get('client_id')).toBe(
            'https://wireseal.dev/oauth/kilo-client.json',
          );
        }
        expect(res.headers.get('set-cookie')).toMatch(/__Host-wireseal_oauth_pkce_[A-Za-z0-9_-]{32}=/);
      }
    });

    it('removes x-forwarded-host and x-forwarded-proto fallbacks from oauth/authorize/page.tsx', () => {
      const pageSrc = readFileSync(
        resolve(import.meta.dirname, '../../app/oauth/authorize/page.tsx'),
        'utf8',
      );
      expect(pageSrc).not.toContain("get('x-forwarded-host')");
      expect(pageSrc).not.toContain("get('x-forwarded-proto')");
      expect(pageSrc).toContain('await resolveBaseUrl(');
    });
  });

  describe('B7, B10 & B11: /imagine b64_json + AbortError, IndexedDB Blob Hygiene, Thread Race Guards & Vision/OCR Regenerate', () => {
    it('sends response_format: b64_json in generateWiresealImage and rethrows AbortError on cancel (B7 & B10)', async () => {
      let capturedBody: Record<string, unknown> = {};
      const pngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');

      const okFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            data: [{ b64_json: pngBase64, revised_prompt: 'Minimalist brutalist server room' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const okRes = await generateWiresealImage({
        apiBaseUrl: 'https://api.wireseal.dev',
        apiKey: 'wsl_live_img_test',
        threadId: 'thr_img',
        prompt: 'brutalist server room',
        modifiers: DEFAULT_CHAT_MODIFIERS,
        fetchImpl: okFetch as typeof globalThis.fetch,
      });
      expect(capturedBody.response_format).toBe('b64_json');
      expect(okRes.blob).not.toBeNull();
      expect(okRes.revisedPrompt).toBe('Minimalist brutalist server room');

      // Cancelling during fallback URL fetch MUST rethrow AbortError instead of returning fake empty-payload error
      const controller = new AbortController();
      const abortingFetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/v1/images/generations')) {
          return new Response(
            JSON.stringify({ data: [{ url: 'https://cdn.example.com/generated.png' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        controller.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      });

      await expect(
        generateWiresealImage({
          apiBaseUrl: 'https://api.wireseal.dev',
          apiKey: 'wsl_live_img_test',
          threadId: 'thr_img',
          prompt: 'cancelled prompt',
          modifiers: DEFAULT_CHAT_MODIFIERS,
          signal: controller.signal,
          fetchImpl: abortingFetch as typeof globalThis.fetch,
        }),
      ).rejects.toThrow(/aborted/i);

      // Cancelling OCR mid-body MUST also rethrow AbortError
      const ocrController = new AbortController();
      const abortingOcrFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => {
          ocrController.abort();
          throw new DOMException('Aborted OCR read', 'AbortError');
        },
      }));
      await expect(
        runWiresealOcr({
          apiBaseUrl: 'https://api.wireseal.dev',
          apiKey: 'wsl_live_ocr_test',
          threadId: 'thr_ocr',
          imageDataUrl: 'data:image/png;base64,AAAA',
          modifiers: DEFAULT_CHAT_MODIFIERS,
          signal: ocrController.signal,
          fetchImpl: abortingOcrFetch as unknown as typeof globalThis.fetch,
        }),
      ).rejects.toThrow(/Aborted OCR read/);
    });

    it('does not retain Blob attachments in memoryAttachments when IndexedDB is available (B10)', async () => {
      const idbStore = new Map<string, unknown>();
      const fakeDb = {
        objectStoreNames: { contains: () => true },
        onversionchange: null,
        close: () => undefined,
        transaction: (_stores: string | string[], _mode: string) => {
          const tx = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            error: null,
            objectStore: () => ({
              put: (val: { id: string }) => {
                idbStore.set(val.id, val);
                queueMicrotask(() => tx.oncomplete?.());
                const req = { result: val.id, onsuccess: null as (() => void) | null, onerror: null };
                queueMicrotask(() => req.onsuccess?.());
                return req;
              },
              get: (id: string) => {
                const req = {
                  result: idbStore.get(id),
                  onsuccess: null as (() => void) | null,
                  onerror: null,
                };
                queueMicrotask(() => req.onsuccess?.());
                return req;
              },
              clear: () => {
                idbStore.clear();
                queueMicrotask(() => tx.oncomplete?.());
              },
            }),
          };
          return tx;
        },
      };

      vi.stubGlobal('indexedDB', {
        open: () => {
          const req = {
            result: fakeDb,
            onupgradeneeded: null as (() => void) | null,
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onblocked: null as (() => void) | null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      });
      resetChatDbConnectionForTests();

      const attId = createChatId('att');
      await putAttachment({
        id: attId,
        threadId: 'thr_idb_1',
        mimeType: 'image/png',
        name: 'chart.png',
        blob: new Blob(['chart-bytes'], { type: 'image/png' }),
        createdAt: Date.now(),
      });

      // IndexedDB stored the blob, and memoryAttachments kept ZERO copies in JS heap
      expect(idbStore.has(attId)).toBe(true);
      expect(getMemoryAttachmentCountForTests()).toBe(0);

      const loaded = await getAttachment(attId);
      expect(loaded?.name).toBe('chart.png');
      expect(getMemoryAttachmentCountForTests()).toBe(0);
    });

    it('reconstructs Vision & OCR attachments on Regenerate and fails closed before deleting reply if blob is missing (B11)', async () => {
      await clearAllChatData();
      const attId = createChatId('att');
      await putAttachment({
        id: attId,
        threadId: 'thr_regen',
        mimeType: 'image/jpeg',
        name: 'receipt.jpg',
        width: 800,
        height: 600,
        blob: new Blob(['jpeg-binary-data'], { type: 'image/jpeg' }),
        createdAt: 1000,
      });

      // 1. OCR turn with empty prompt text reconstructs pendingImage with mode === 'ocr' and valid dataUrl
      const ocrUserMsg: ChatMessage = {
        id: 'msg_u_ocr',
        threadId: 'thr_regen',
        role: 'user',
        content: '',
        attachments: [
          {
            id: attId,
            kind: 'user-ocr',
            mimeType: 'image/jpeg',
            name: 'receipt.jpg',
            width: 800,
            height: 600,
          },
        ],
        createdAt: 1001,
      };
      const ocrReconstructed = await reconstructPendingImageFromMessage(ocrUserMsg);
      expect(ocrReconstructed.ok).toBe(true);
      if (ocrReconstructed.ok) {
        expect(ocrReconstructed.pendingImage?.mode).toBe('ocr');
        expect(ocrReconstructed.pendingImage?.width).toBe(800);
        expect(ocrReconstructed.pendingImage?.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(
          true,
        );
      }

      // 2. Missing attachment blob returns { ok: false } so handleRegenerate aborts BEFORE deleteMessage
      const missingAttUserMsg: ChatMessage = {
        id: 'msg_u_missing',
        threadId: 'thr_regen',
        role: 'user',
        content: 'Analyze image',
        attachments: [{ id: 'att_does_not_exist', kind: 'user-vision', mimeType: 'image/png' }],
        createdAt: 1002,
      };
      const missingResult = await reconstructPendingImageFromMessage(missingAttUserMsg);
      expect(missingResult).toEqual({ ok: false });

      // 3. Verify handleRegenerate checks reconstructPendingImageFromMessage BEFORE deleteMessage(targetAssistant.id)
      const workspaceSrc = readFileSync(
        resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
        'utf8',
      );
      const regenMatch = /async function handleRegenerate[\s\S]*?\n  \}/.exec(workspaceSrc);
      expect(regenMatch).not.toBeNull();
      const regenBody = regenMatch![0];
      expect(regenBody.indexOf('reconstructPendingImageFromMessage')).toBeLessThan(
        regenBody.indexOf('deleteMessage(targetAssistant.id)'),
      );
    });

    it('guards activeThreadId initial creation race and cross-thread finally clobber in ChatWorkspace (B7)', () => {
      const workspaceSrc = readFileSync(
        resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
        'utf8',
      );
      const runTurnStart = workspaceSrc.indexOf('async function runTurn(');
      const handleSubmitStart = workspaceSrc.indexOf('function handleSubmit()');
      expect(runTurnStart).toBeGreaterThan(-1);
      expect(handleSubmitStart).toBeGreaterThan(runTurnStart);
      const runTurnBody = workspaceSrc.slice(runTurnStart, handleSubmitStart);
      expect(runTurnBody.indexOf('await putMessage(initialAssistantMsg);')).toBeGreaterThan(-1);
      expect(runTurnBody.indexOf('await putMessage(initialAssistantMsg);')).toBeLessThan(
        runTurnBody.indexOf('setActiveThreadId(threadId);'),
      );
      // finally block only clears streaming state when abortRef.current === controller
      const finallyMatch = /finally\s*\{[\s\S]*?\n    \}/.exec(runTurnBody);
      expect(finallyMatch).not.toBeNull();
      expect(finallyMatch![0]).toContain(
        'if (abortRef.current === controller) {\n        abortRef.current = null;\n        setStreamingMessageId(null);\n        setThinkingActiveId(null);\n      }',
      );
      // Catch persists closure state rather than prev.find(...)
      expect(runTurnBody).not.toContain('prev.find((m) => m.id === assistantMsgId)');
    });
  });

  describe('B14: Persian RTL, Mobile Touch, Markdown Parser & Keyboard Accessibility', () => {
    it('parses fenced code blocks with info attributes, balanced-paren Wikipedia links, and text-start tables', () => {
      const md = [
        '```ts title="lru-cache.ts" {1-3}',
        'export const limit = 128;',
        '```',
        '',
        'Read ([SHA-2](https://en.wikipedia.org/wiki/SHA-2_(family))) and [AI](https://en.wikipedia.org/wiki/AI_(disambiguation)).',
        '',
        '| ستون اول | ستون دوم |',
        '| --- | --- |',
        '| مقدار ۱ | مقدار ۲ |',
      ].join('\n');

      const blocks = parseMarkdownBlocks(md);
      expect(blocks[0]).toEqual({
        type: 'code',
        lang: 'ts',
        code: 'export const limit = 128;',
      });

      const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: md }));
      expect(html).toContain('>ts<');
      expect(html).toContain('href="https://en.wikipedia.org/wiki/SHA-2_(family)"');
      expect(html).toContain('href="https://en.wikipedia.org/wiki/AI_(disambiguation)"');
      expect(html).toContain('(<a ');
      expect(html).toContain('>SHA-2</a>)');
      expect(html).toContain('text-start');
      expect(html).not.toContain('text-left');
    });

    it('localizes virtual router descriptions and embeds {models} cleanly before the period across EN/FA/ZH/ES', () => {
      for (const locale of SUPPORTED_LOCALES) {
        const msg = getServerMessages(locale);
        expect(msg.chat.routerNeverStopDesc.trim().length).toBeGreaterThan(5);
        expect(msg.chat.routerAutoCodeDesc.trim().length).toBeGreaterThan(5);
        expect(msg.chat.routerReasoningDesc.trim().length).toBeGreaterThan(5);
        expect(msg.chat.routerVisionDesc.trim().length).toBeGreaterThan(5);
        expect(msg.chat.subtitle).toContain('{models}');

        const formatted = formatMessage(msg.chat.subtitle, { models: 114 });
        expect(formatted).toContain('114');
        expect(formatted).not.toMatch(/[.。]\s*\(114\)/);
      }

      const faMsg = getServerMessages('fa');
      expect(faMsg.chat.routerNeverStopDesc).not.toBe(
        getServerMessages('en').chat.routerNeverStopDesc,
      );
      expect(getServerMessages('zh').chat.routerNeverStopDesc).not.toBe(
        getServerMessages('en').chat.routerNeverStopDesc,
      );
      expect(getServerMessages('es').chat.routerNeverStopDesc).not.toBe(
        getServerMessages('en').chat.routerNeverStopDesc,
      );
    });

    it('wires rtl:rotate-180 on sidebar ChevronRight, mobile touch thread delete, focus traps, and Model Picker arrow keys', () => {
      const shellSrc = readFileSync(
        resolve(import.meta.dirname, '../../components/app-shell-frame.tsx'),
        'utf8',
      );
      expect(shellSrc).toContain('rtl:rotate-180');

      const railSrc = readFileSync(
        resolve(import.meta.dirname, '../../components/chat/chat-thread-rail.tsx'),
        'utf8',
      );
      expect(railSrc).toContain('max-lg:opacity-100');
      expect(railSrc).toContain('[@media(hover:none)]:opacity-100');
      expect(railSrc).toContain('useDialogFocusTrap(mobileDrawerRef, openMobile)');

      const workspaceSrc = readFileSync(
        resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
        'utf8',
      );
      expect(workspaceSrc).toContain('useDialogFocusTrap(keyPopoverDialogRef, keyPopoverOpen');
      expect(workspaceSrc).toContain('useDialogFocusTrap(modelPickerDialogRef, modelPickerOpen');
      expect(workspaceSrc).toContain('handleModelSearchKeyDown');
      expect(workspaceSrc).toContain('aria-activedescendant=');
    });
  });
});
