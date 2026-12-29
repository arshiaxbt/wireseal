// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;

const WEB_ROOT = path.resolve(import.meta.dirname, '../../..');

const { mockPausedUsers, mockAdminControls, mockCaptureSentry, mockActor } = vi.hoisted(() => ({
  mockPausedUsers: { current: new Set<string>() },
  mockAdminControls: {
    current: {
      status: 'ok' as const,
      controls: {
        version: 1,
        magicLinkDisabled: false,
        extraBlockedEmailDomains: [] as string[],
        maxActiveKeysPerUserOverride: null,
        updatedAt: null,
        updatedByUserId: null,
      },
      fromCache: false,
    },
  },
  mockCaptureSentry: vi.fn(async () => true),
  mockActor: { current: null as { userId: string; isDemo: boolean } | null },
}));

vi.mock('@/lib/admin-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-controls')>()),
  readAdminPausedUsers: async () => mockPausedUsers.current,
  readAdminRuntimeControlsWithStatus: async () => mockAdminControls.current,
}));

vi.mock('@wireseal/shared/telemetry/sentry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@wireseal/shared/telemetry/sentry')>(),
  captureSentryException: mockCaptureSentry,
}));

vi.mock('@/lib/credentials-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/credentials-store')>();
  return {
    ...actual,
    resolveCredentialActor: async () => mockActor.current,
  };
});

vi.mock('@/lib/runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/runtime-env')>();
  return {
    ...actual,
    readRuntimeEnvVar: async (key: string) => {
      if (key === 'SENTRY_DSN') return 'https://public@o1.ingest.sentry.io/1';
      if (key === 'ENVIRONMENT') return 'production';
      return actual.readRuntimeEnvVar(key);
    },
    getCloudflareExecutionContext: async () => null,
  };
});

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'wireseal.dev' }),
}));

import { POST as authPost } from '@/app/api/auth/[...all]/route';
import { POST as linkEmailPost } from '@/app/api/account/link-email/route';
import { POST as telemetryErrorPost } from '@/app/api/telemetry/error/route';
import { GET as getRobotsTxt } from '@/app/robots.txt/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getPricingMd } from '@/app/pricing.md/route';
import { GET as getSecurityTxt } from '@/app/.well-known/security.txt/route';
import { metadata as kyotoMetadata } from '@/app/kyoto/page';
import { completeOAuthLoginAndProvision } from '@/lib/oauth-session';
import { isExternalNextProtocolNoise } from '@/instrumentation';
import {
  isAnalyticsExcludedPathname,
  isPrivacySignalEnabled,
  isProductionPublicHostname,
  normalizeAnalyticsPathname,
  resetAnalyticsStateForTests,
  trackFunnelEvent,
} from '@/lib/analytics';
import { HighlightedCode } from '@/components/code-highlight';
import { ReceiptSeal } from '@/components/receipt-seal';
import { WIRESEAL_SKILL_MARKDOWN } from '@/lib/skill-markdown';
import { localizePath, NON_DEFAULT_LOCALES, parseLocalizedPathname } from '@/lib/i18n/routing';
import { proxy } from '@/proxy';
import { extractSearchTerms, runSiteSearch } from '@/lib/site-search-corpus';
import { pageWidth } from '@/lib/page-layout';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import { SUPPORTED_LOCALES } from '@/lib/i18n/types';
import { BUILD_UPDATED_ISO } from '@/lib/seo-constants';

describe('v5.3.1 Web Portal Security, Analytics, OG, i18n, SEO & OpenAPI Fixes', () => {
  beforeEach(() => {
    mockPausedUsers.current = new Set();
    mockAdminControls.current = {
      status: 'ok',
      controls: {
        version: 1,
        magicLinkDisabled: false,
        extraBlockedEmailDomains: [],
        maxActiveKeysPerUserOverride: null,
        updatedAt: null,
        updatedByUserId: null,
      },
      fromCache: false,
    };
    mockActor.current = null;
    mockCaptureSentry.mockClear();
    resetAnalyticsStateForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. Build-time public env loader & scrub verifier', () => {
    it('loads ONLY NEXT_PUBLIC_* vars from local wrangler jsonc, strips comments safely, and falls back to TURNSTILE_SITE_KEY', async () => {
      const loaderMod = await import(
        pathToFileURL(path.join(WEB_ROOT, 'scripts/load-public-wrangler-vars.mjs')).href
      );
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-pubenv-'));
      try {
        await fs.writeFile(
          path.join(tmpDir, 'wrangler.production.local.jsonc'),
          `{
            // Top comment
            "vars": {
              "NEXT_PUBLIC_SITE_NAME": "Wireseal",
              "BETTER_AUTH_SECRET": "top-secret-never-export",
            },
            "env": {
              "production": {
                "vars": {
                  /* block comment */
                  "NEXT_PUBLIC_TURNSTILE_SITE_KEY": "0x4AAAAAAA_prod_site_key",
                  "NEXT_PUBLIC_POSTHOG_KEY": "phc_eu_prod_key",
                  "NEXT_PUBLIC_POSTHOG_HOST": "https://eu.i.posthog.com",
                  "DATABASE_URL": "postgresql://secret",
                }
              }
            }
          }`,
          'utf8',
        );

        const resolved = loaderMod.resolveBuildPublicEnv({
          webDir: tmpDir,
          targetEnv: 'production',
          baseEnv: { NEXT_PUBLIC_SITE_NAME: 'OverrideSite' },
        });
        expect(resolved.loaded).toEqual({
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAAAAA_prod_site_key',
          NEXT_PUBLIC_POSTHOG_KEY: 'phc_eu_prod_key',
          NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
        });
        expect(resolved.mergedEnv.NEXT_PUBLIC_SITE_NAME).toBe('OverrideSite');
        expect(resolved.mergedEnv.BETTER_AUTH_SECRET).toBeUndefined();
        expect(resolved.mergedEnv.DATABASE_URL).toBeUndefined();

        // TURNSTILE_SITE_KEY fallback when wrangler file absent
        const fallbackRes = loaderMod.resolveBuildPublicEnv({
          webDir: path.join(tmpDir, 'missing'),
          targetEnv: 'production',
          baseEnv: { TURNSTILE_SITE_KEY: '0x4BBBBBBB_fallback' },
        });
        expect(fallbackRes.mergedEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe('0x4BBBBBBB_fallback');
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });

    it('verifies Turnstile & PostHog presence in built chunks/HTML and rejects null turnstileSiteKey or placeholders', async () => {
      const scrubMod = await import(
        pathToFileURL(path.join(WEB_ROOT, 'scripts/scrub-open-next-env.mjs')).href
      );
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-scrub-'));
      const chunksDir = path.join(tmpDir, 'chunks');
      const htmlDir = path.join(tmpDir, 'app');
      await fs.mkdir(chunksDir, { recursive: true });
      await fs.mkdir(htmlDir, { recursive: true });
      try {
        await fs.writeFile(
          path.join(chunksDir, 'main.js'),
          `const k="0x4PROD_KEY";const ph="phc_eu_123";const h="https://eu.i.posthog.com";`,
          'utf8',
        );
        await fs.writeFile(
          path.join(htmlDir, 'index.html'),
          `<html><body>{"turnstileSiteKey":"0x4PROD_KEY"}</body></html>`,
          'utf8',
        );

        const ok = await scrubMod.verifyRequiredPublicEnv({
          clientChunksDir: chunksDir,
          serverAppDir: htmlDir,
          env: {
            NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4PROD_KEY',
            NEXT_PUBLIC_POSTHOG_KEY: 'phc_eu_123',
            NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
          },
        });
        expect(ok.ok).toBe(true);

        const placeholderFail = await scrubMod.verifyRequiredPublicEnv({
          clientChunksDir: chunksDir,
          serverAppDir: htmlDir,
          env: {
            NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'REPLACE_WITH_TURNSTILE_SITE_KEY',
            NEXT_PUBLIC_POSTHOG_KEY: 'phc_eu_123',
            NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
          },
        });
        expect(placeholderFail.ok).toBe(false);

        await fs.writeFile(
          path.join(htmlDir, 'keys.html'),
          `<html><body>{"turnstileSiteKey":null}</body></html>`,
          'utf8',
        );
        const nullHtmlFail = await scrubMod.verifyRequiredPublicEnv({
          clientChunksDir: chunksDir,
          serverAppDir: htmlDir,
          env: {
            NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4PROD_KEY',
            NEXT_PUBLIC_POSTHOG_KEY: 'phc_eu_123',
            NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
          },
        });
        expect(nullHtmlFail.ok).toBe(false);
        expect(nullHtmlFail.errors.some((e: string) => e.includes('turnstileSiteKey'))).toBe(true);
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('2. Security & Auth Hardening', () => {
    it('rejects non-JSON magic-link POST with 415 and missing/malformed email body with 400', async () => {
      const formRes = await authPost(
        new Request('https://wireseal.dev/api/auth/sign-in/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'email=abuser%40shitty.email',
        }),
      );
      expect(formRes.status).toBe(415);

      const multipartRes = await authPost(
        new Request('https://wireseal.dev/api/auth/sign-in/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'multipart/form-data; boundary=----abc' },
          body: '------abc--',
        }),
      );
      expect(multipartRes.status).toBe(415);

      const missingEmailRes = await authPost(
        new Request('https://wireseal.dev/api/auth/sign-in/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callbackURL: '/keys' }),
        }),
      );
      expect(missingEmailRes.status).toBe(400);

      const badJsonRes = await authPost(
        new Request('https://wireseal.dev/api/auth/sign-in/magic-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{not-json',
        }),
      );
      expect(badJsonRes.status).toBe(400);
    });

    it('blocks dynamically configured extraBlockedEmailDomains in POST /api/account/link-email', async () => {
      mockActor.current = { userId: 'usr_live_1', isDemo: false };
      mockAdminControls.current = {
        status: 'ok',
        controls: {
          ...mockAdminControls.current.controls,
          extraBlockedEmailDomains: ['burner-custom.example'],
        },
        fromCache: false,
      };
      const res = await linkEmailPost(
        new Request('https://wireseal.dev/api/account/link-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://wireseal.dev',
          },
          body: JSON.stringify({ email: 'user@burner-custom.example' }),
        }),
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'disposable_email_blocked' });
    });

    it('aborts completeOAuthLoginAndProvision with account_paused before modifying vault or creating a session', async () => {
      mockPausedUsers.current = new Set(['usr_paused_42']);
      const resolveIdentity = vi.fn(async () => ({
        providerId: 'openrouter' as const,
        accountId: 'ext_paused_42',
        name: 'Paused User',
        email: 'paused@oauth.wireseal.dev',
        image: null,
        emailVerified: false,
        scope: null,
      }));
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost/wireseal';
      try {
        const result = await completeOAuthLoginAndProvision({
          requestUrl: new URL('https://wireseal.dev/api/oauth/openrouter/callback'),
          requestHeaders: new Headers(),
          provider: 'openrouter',
          credentialType: 'oauth-openrouter',
          upstreamSecret: 'sk-or-v1-secret',
          complianceGate: null,
          cookieUserId: 'usr_paused_42',
          currentActor: { userId: 'usr_paused_42', isDemo: false },
          returnModel: null,
          resolveIdentity,
        });
        expect(result).toEqual({
          ok: false,
          error: 'account_paused',
          errorCode: 'account_paused',
        });
        expect(resolveIdentity).not.toHaveBeenCalled();
      } finally {
        delete process.env.DATABASE_URL;
      }
    });

    it('awaits Better Auth $context before caching in auth.ts and removes retired balances providers', () => {
      const authSrc = readFileSync(path.join(WEB_ROOT, 'src/lib/auth.ts'), 'utf8');
      const awaitIdx = authSrc.indexOf('await instance.$context;');
      const setIdx = authSrc.indexOf('cache.set(cacheKey, instance);');
      expect(awaitIdx).toBeGreaterThan(-1);
      expect(setIdx).toBeGreaterThan(awaitIdx);

      const balancesSrc = readFileSync(
        path.join(WEB_ROOT, 'src/app/api/credentials/balances/route.ts'),
        'utf8',
      );
      expect(balancesSrc).not.toContain("'inpherio'");
      expect(balancesSrc).not.toContain("'siliconflow'");
    });
  });

  describe('3. Analytics Privacy, Clarity Fix & Sentry Noise Filter', () => {
    it('masks plaintext keys in HighlightedCode and key-display components', () => {
      const maskedHtml = renderToStaticMarkup(
        React.createElement(HighlightedCode, {
          code: 'Authorization: Bearer wsl_live_RealSecretToken12345',
        }),
      );
      expect(maskedHtml).toContain('data-clarity-mask="true"');

      for (const rel of [
        'src/components/get-key-modal.tsx',
        'src/components/beam-split-models.tsx',
        'src/components/model-detail-snippets.tsx',
      ]) {
        expect(readFileSync(path.join(WEB_ROOT, rel), 'utf8')).toContain('data-clarity-mask="true"');
      }
    });

    it('fixes ClarityTracker stop/consent semantics, onerror retry, arguments stub, and 2500ms delay', () => {
      const claritySrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/clarity-tracker.tsx'),
        'utf8',
      );
      expect(claritySrc).toContain("window.clarity?.('stop')");
      expect(claritySrc).toContain("window.clarity?.('consent', false)");
      expect(claritySrc).toContain('script.onerror');
      expect(claritySrc).toContain('script.remove()');
      expect(claritySrc).toContain('.push(arguments)');
      expect(claritySrc).toContain('2500');
      expect(claritySrc).not.toContain('7500');
    });

    it('normalizes /verify/[receiptId], excludes sensitive pageviews, honors DNT/GPC, and stops magic-link OAuth miscounting', async () => {
      expect(normalizeAnalyticsPathname('/verify/rcpt_01JWG8K4Q9abcdef?x=1')).toBe(
        '/verify/[receiptId]',
      );
      expect(normalizeAnalyticsPathname('/fa/verify/rcpt_01JWG8K4Q9abcdef')).toBe(
        '/fa/verify/[receiptId]',
      );
      expect(isProductionPublicHostname('wireseal.dev')).toBe(true);
      expect(isProductionPublicHostname('www.wireseal.dev')).toBe(true);
      expect(isProductionPublicHostname('localhost')).toBe(false);
      expect(isAnalyticsExcludedPathname('/keys')).toBe(true);
      expect(isAnalyticsExcludedPathname('/fa/chat')).toBe(true);
      expect(isAnalyticsExcludedPathname('/admin/users')).toBe(true);
      expect(isAnalyticsExcludedPathname('/models')).toBe(false);

      const fetchSpy = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response('{"status":1}', { status: 200 }),
      );
      // Pageview on /keys must be dropped
      const blockedPageview = await trackFunnelEvent(
        '$pageview',
        { $pathname: '/keys', $current_url: 'https://wireseal.dev/keys' },
        { apiKey: 'phc_test', host: 'https://eu.i.posthog.com', fetchFn: fetchSpy as unknown as typeof fetch },
      );
      expect(blockedPageview).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Dynamic receipt URL normalized & receiptId stripped
      const okReceipt = await trackFunnelEvent(
        '$pageview',
        {
          $pathname: '/ja/verify/rcpt_01JWG8K4Q9abcdef',
          $current_url: 'https://wireseal.dev/ja/verify/rcpt_01JWG8K4Q9abcdef?x=1',
          receiptId: 'rcpt_01JWG8K4Q9abcdef',
        },
        { apiKey: 'phc_test', host: 'https://eu.i.posthog.com', fetchFn: fetchSpy as unknown as typeof fetch },
      );
      expect(okReceipt).toBe(true);
      const sentBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)) as {
        properties: Record<string, unknown>;
      };
      expect(sentBody.properties.$pathname).toBe('/ja/verify/[receiptId]');
      expect(sentBody.properties.$current_url).toBe('https://wireseal.dev/ja/verify/[receiptId]');
      expect(sentBody.properties.receiptId).toBeUndefined();

      // DNT/GPC suppresses analytics
      vi.stubGlobal('navigator', { globalPrivacyControl: true });
      expect(isPrivacySignalEnabled()).toBe(true);
      const dntBlocked = await trackFunnelEvent(
        'wireseal_key_minted',
        { source: 'get-key-modal' },
        { apiKey: 'phc_test', host: 'https://eu.i.posthog.com', fetchFn: fetchSpy as unknown as typeof fetch },
      );
      expect(dntBlocked).toBe(false);

      const keysConsoleSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/keys-console.tsx'),
        'utf8',
      );
      expect(keysConsoleSrc).not.toContain("provider: 'magic-link'");
      expect(keysConsoleSrc).toContain("source: 'keys-console'");
      const modalSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/get-key-modal.tsx'),
        'utf8',
      );
      expect(modalSrc).toContain("source: 'get-key-modal'");
    });

    it('filters client-aborted RSC Flight Connection closed noise while keeping DB & active-page errors', async () => {
      const flightDisconnect = new Error('Connection closed.');
      flightDisconnect.stack = 'Error: Connection closed.\n    at processFullStringRow (react-server-dom-webpack)';
      expect(isExternalNextProtocolNoise(flightDisconnect)).toBe(true);

      const dbDisconnect = new Error('Connection closed.');
      dbDisconnect.stack = 'Error: Connection closed.\n    at NeonDbError (@neondatabase/serverless)';
      expect(isExternalNextProtocolNoise(dbDisconnect)).toBe(false);

      const rscRes = await telemetryErrorPost(
        new Request('https://wireseal.dev/api/telemetry/error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.91' },
          body: JSON.stringify({
            name: 'Error',
            message: 'Connection closed.',
            route: '/models',
          }),
        }),
      );
      expect(rscRes.status).toBe(204);
      expect(mockCaptureSentry).not.toHaveBeenCalled();

      const hiddenAbortRes = await telemetryErrorPost(
        new Request('https://wireseal.dev/api/telemetry/error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.92' },
          body: JSON.stringify({
            name: 'AbortError',
            message: 'The operation was aborted.',
            documentHidden: true,
          }),
        }),
      );
      expect(hiddenAbortRes.status).toBe(204);
      expect(mockCaptureSentry).not.toHaveBeenCalled();

      const activeRealRes = await telemetryErrorPost(
        new Request('https://wireseal.dev/api/telemetry/error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.93' },
          body: JSON.stringify({
            name: 'Error',
            message: 'Connection closed.',
            stack: 'Error: Connection closed.\n at createNeonHttpDb (@wireseal/db)',
            route: '/keys',
          }),
        }),
      );
      expect(activeRealRes.status).toBe(204);
      expect(mockCaptureSentry).toHaveBeenCalledTimes(1);

      const globalErrorSrc = readFileSync(path.join(WEB_ROOT, 'src/app/global-error.tsx'), 'utf8');
      expect(globalErrorSrc).not.toContain('data-theme="dark"');
      expect(globalErrorSrc).toContain('hover:bg-surface-hover');
    });
  });

  describe('4-6. Robots OG allow, SDK examples, localized permalinks, /kyoto, Unicode search, /skill.md & OpenAPI', () => {
    it('allows /api/og/ before Disallow: /api/ in robots.txt', async () => {
      const robots = await (await getRobotsTxt()).text();
      const allowIdx = robots.indexOf('Allow: /api/og/');
      const disallowIdx = robots.indexOf('Disallow: /api/');
      expect(allowIdx).toBeGreaterThan(-1);
      expect(disallowIdx).toBeGreaterThan(allowIdx);
    });

    it('fixes /connect TS SDK defaultHeaders + HTTP 202 narrowing and SKILL.md single-arg create + ProviderV3 + MCP tools', () => {
      const connectSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/connect-guide.tsx'),
        'utf8',
      );
      expect(connectSrc).toContain('defaultHeaders: { "X-Provider-Key":');
      expect(connectSrc).toContain('if (res.status === 202)');

      expect(WIRESEAL_SKILL_MARKDOWN).toContain("headers: { 'X-Wireseal-Persist-Receipt': 'true' }");
      expect(WIRESEAL_SKILL_MARKDOWN).not.toContain("  },\n  { headers: { 'X-Wireseal-Persist-Receipt': 'true' } }");
      expect(WIRESEAL_SKILL_MARKDOWN).toContain('ProviderV3');
      expect(WIRESEAL_SKILL_MARKDOWN).toContain('wireseal_get_live_observatory');
      expect(WIRESEAL_SKILL_MARKDOWN).toContain('wireseal_can_run');
      expect(WIRESEAL_SKILL_MARKDOWN).toContain('wireseal[crypto]');
    });

    it('keeps localized /<locale>/verify/rcpt_... permalinks without 308 redirecting to English', async () => {
      const receiptPath = '/verify/rcpt_01JWG8K4Q9abcdef';
      expect(parseLocalizedPathname(receiptPath).isLocalizedRoute).toBe(true);
      expect(localizePath(receiptPath, 'fa')).toBe(`/fa${receiptPath}`);

      for (const locale of NON_DEFAULT_LOCALES) {
        const res = proxy(new NextRequest(`https://wireseal.dev/${locale}${receiptPath}`));
        expect(res.status, `/${locale}${receiptPath}`).toBe(200);
        expect(res.headers.get('content-language')).toBe(locale);
      }

      const wrapMod = await import(
        pathToFileURL(path.join(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs')).href
      );
      expect(wrapMod.resolveLocalizedRouteLanguage(receiptPath)).toBe('en');
      expect(wrapMod.resolveLocalizedRouteLanguage(`/ja${receiptPath}`)).toBe('ja');
      const wrapperSrc = wrapMod.buildWrapperSource('v5-test', ['/kyoto']);
      expect(wrapperSrc).toContain('"/kyoto"');
      expect(wrapperSrc).toContain('"/guides/openrouter-alternatives-free"');
      expect(wrapperSrc).toContain('"/guides/cloudflare-workers-ai-gateway-9-bugs-postmortem"');
    });

    it('supports Unicode search (京都, مدل), avoids 1.0 generic docs on 0-term queries, rewrites /skill.md, and aligns OpenAPI + mirrors', async () => {
      expect(extractSearchTerms('京都')).toEqual(['京都']);
      expect(extractSearchTerms('مدل')).toEqual(['مدل']);
      const kyotoHits = runSiteSearch('京都', 5);
      expect(kyotoHits[0]?.url).toBe('https://wireseal.dev/kyoto');
      const faHits = runSiteSearch('مدل', 5);
      expect(faHits.length).toBeGreaterThan(0);
      expect(runSiteSearch('??? !!!', 5)).toEqual([]);

      expect(kyotoMetadata.openGraph?.title).toContain('The Kyoto Test');
      expect(kyotoMetadata.twitter).toBeDefined();

      const skillRes = proxy(new NextRequest('https://wireseal.dev/skill.md'));
      expect(skillRes.headers.get('x-middleware-rewrite')).toContain('/SKILL.md');

      const spec = await (await getOpenApi()).json();
      expect(spec.components.parameters.PersistReceiptHeader.name).toBe(
        'X-Wireseal-Persist-Receipt',
      );
      expect(spec.components.headers['X-Wireseal-Receipt-Persistence']).toBeDefined();
      expect(spec.components.headers['X-Wireseal-Compat-Fallback']).toBeDefined();
      expect(spec.components.headers['X-Wireseal-Web-Citations']).toBeDefined();
      const obs = spec.components.schemas.ObservatoryResponse;
      expect(obs.required).toEqual(
        expect.arrayContaining(['generated_at', 'window', 'data_source', 'summary', 'providers']),
      );
      expect(obs.properties.summary.properties.total_observed_calls_24h).toBeDefined();
      expect(obs.properties.summary.properties.global_success_rate_pct).toBeDefined();
      expect(obs.properties.providers.items.properties.observedCalls24h).toBeDefined();
      expect(obs.properties.providers.items.properties.successRatePct).toBeDefined();

      const llmsText = await (await getLlmsTxt()).text();
      expect(llmsText).toContain(`Last verified: ${BUILD_UPDATED_ISO}`);
      expect(llmsText).toContain('@wireseal/ai-sdk-provider');
      expect(llmsText).toContain('@wireseal/cli');

      const llmsFull = await (await getLlmsFullTxt()).text();
      expect(llmsFull).toContain('ProviderV3');
      expect(llmsFull).not.toContain('ProviderV2');
      expect(llmsFull).not.toContain('## V5.0 Standout Capabilities');

      const pricingMd = await (await getPricingMd()).text();
      expect(pricingMd).toContain('ProviderV3');

      const secTxt = await (await getSecurityTxt()).text();
      expect(secTxt).toContain('Contact: mailto:security@wireseal.dev');
    });
  });

  describe('7. Visual, Contrast, Layout, A11y & 12-Locale Receipt Copy', () => {
    it('uses directoryLayout width on /sandbox and completes all 12 distinct receipt permalink locales + RTL inheritance', () => {
      expect(pageWidth('/sandbox')).toBe('max-w-5xl');

      const enCopy = getReceiptPermalinkCopy('en');
      for (const locale of SUPPORTED_LOCALES) {
        const copy = getReceiptPermalinkCopy(locale);
        expect(copy.backToVerifier.length, locale).toBeGreaterThan(3);
        expect(copy.testSseDecoding.length, locale).toBeGreaterThan(3);
        if (locale !== 'en') {
          expect(copy.backToVerifier, `${locale} must not fall back to EN`).not.toBe(
            enCopy.backToVerifier,
          );
          expect(copy.testSseDecoding, `${locale} testSseDecoding must be localized`).not.toBe(
            enCopy.testSseDecoding,
          );
        }
      }

      const faSealHtml = renderToStaticMarkup(
        React.createElement(ReceiptSeal, { proof: null, locale: 'fa' }),
      );
      expect(faSealHtml).not.toContain('dir="ltr" class="grid');
      expect(faSealHtml).toContain(getReceiptPermalinkCopy('fa').sealTitle);
    });

    it('uses WorkspaceHeaderStrip on StatusRegistry, fixes H1 spacing & Reset clipping in BeamSplitModels, and auto-opens MinimalDisclosure on hash', () => {
      const statusSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/status-registry.tsx'),
        'utf8',
      );
      expect(statusSrc).toContain('WorkspaceHeaderStrip');
      expect(statusSrc).toContain("localizePath('/keys', locale)");

      const beamSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/beam-split-models.tsx'),
        'utf8',
      );
      expect(beamSrc).toContain('min-w-max');
      expect(beamSrc).toContain('sr-only @lg/catalog:not-sr-only');
      expect(beamSrc).toContain('(sorted ascending)');

      const disclosureSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/minimal-disclosure.tsx'),
        'utf8',
      );
      expect(disclosureSrc).toContain('hashchange');
      expect(disclosureSrc).toContain('scrollIntoView');

      const kyotoLabSrc = readFileSync(
        path.join(WEB_ROOT, 'src/components/kyoto-lab.tsx'),
        'utf8',
      );
      expect(kyotoLabSrc).toContain('aria-label={`Inspect UTF-8 ${char} (${label})`}');
    });
  });
});
