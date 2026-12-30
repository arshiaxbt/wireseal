// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi, afterEach } from 'vitest';
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}));
import {
  CHAT_SESSION_KEY_STORAGE,
  clearChatTabSessionKey,
  LEGACY_WEBMCP_PREFS_STORAGE_KEY,
  LEGACY_ZDR_STORAGE_KEY,
  readRoutingPrefs,
  ROUTING_PREFS_STORAGE_KEY,
  writeRoutingPrefs,
} from '@/lib/routing-prefs';
import { isPrivacySignalEnabled } from '@/lib/analytics';
import { buildDidDocument } from '@/app/.well-known/did.json/route';
import { renderRouteMarkdown } from '@/lib/markdown-pages';
import { buildHtmlCspHeader } from '@/lib/csp-config';
import { deliverTransactionalEmail } from '@/lib/email-delivery';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getPricingMd } from '@/app/pricing.md/route';
import { POST as postLiveVerify } from '@/app/api/verify/live/route';
import { COMPARE_PAGES, GUIDE_PAGES } from '@/lib/seo-guides-data';
import { enPages } from '@/lib/i18n/pages/en';
import { faPages } from '@/lib/i18n/pages/fa';
import { zhPages } from '@/lib/i18n/pages/zh';
import { esPages } from '@/lib/i18n/pages/es';
import { arPages } from '@/lib/i18n/pages/ar';
import { dePages } from '@/lib/i18n/pages/de';
import { frPages } from '@/lib/i18n/pages/fr';
import { jaPages } from '@/lib/i18n/pages/ja';
import { koPages } from '@/lib/i18n/pages/ko';
import { ptPages } from '@/lib/i18n/pages/pt';
import { ruPages } from '@/lib/i18n/pages/ru';
import { trPages } from '@/lib/i18n/pages/tr';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

function createMemoryStorage(initial?: Record<string, string>): Storage {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('v98 audit remediation (apps/web)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('routing-prefs canonical store (P1-25, P1-28, P1-29)', () => {
    it('migrates legacy WebMCP and ZDR keys and persists ?zdr=1', () => {
      const storage = createMemoryStorage({
        [LEGACY_WEBMCP_PREFS_STORAGE_KEY]: JSON.stringify({
          default_model: 'groq/llama-3.3-70b-versatile',
          zdr_only: false,
          redact: true,
          never_stop: false,
        }),
        [LEGACY_ZDR_STORAGE_KEY]: 'true',
      });

      const prefs = readRoutingPrefs({ search: '?zdr=1', storage });
      expect(prefs.defaultModel).toBe('groq/llama-3.3-70b-versatile');
      expect(prefs.zdrOnly).toBe(true);
      expect(prefs.redact).toBe(true);
      expect(prefs.neverStop).toBe(false);
      expect(storage.getItem(ROUTING_PREFS_STORAGE_KEY)).toContain('"zdrOnly":true');
    });

    it('returns ok: false when localStorage.setItem throws instead of falsely reporting success', () => {
      const throwingStorage: Storage = {
        ...createMemoryStorage(),
        setItem() {
          throw new Error('QuotaExceededError');
        },
      };
      const result = writeRoutingPrefs(
        { zdrOnly: true, redact: true },
        { storage: throwingStorage, emitEvent: false },
      );
      expect(result.ok).toBe(false);
      expect(result.error).toContain('QuotaExceededError');
    });

    it('clears the opt-in Chat tab session key cleanly', () => {
      const session = createMemoryStorage({ [CHAT_SESSION_KEY_STORAGE]: 'wsl_live_secret_123' });
      expect(clearChatTabSessionKey(session)).toBe(true);
      expect(session.getItem(CHAT_SESSION_KEY_STORAGE)).toBeNull();
    });

    it('detects navigator.doNotTrack and globalPrivacyControl signals', () => {
      vi.stubGlobal('navigator', { doNotTrack: '1', globalPrivacyControl: false });
      expect(isPrivacySignalEnabled()).toBe(true);

      vi.stubGlobal('navigator', { doNotTrack: '0', globalPrivacyControl: true });
      expect(isPrivacySignalEnabled()).toBe(true);

      vi.stubGlobal('navigator', { doNotTrack: '0', globalPrivacyControl: false });
      expect(isPrivacySignalEnabled()).toBe(false);
    });
  });

  describe('W3C did:web:wireseal.dev document (P1-39)', () => {
    it('builds a valid DID document referencing Ed25519 JsonWebKey2020 keys', () => {
      const doc = buildDidDocument([
        {
          kty: 'OKP',
          crv: 'Ed25519',
          x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo',
          kid: 'ws-ed25519-test',
        },
      ]);
      expect(doc.id).toBe('did:web:wireseal.dev');
      expect(doc.verificationMethod).toHaveLength(1);
      expect(doc.verificationMethod[0]?.type).toBe('JsonWebKey2020');
      expect(doc.authentication).toEqual(['did:web:wireseal.dev#ws-ed25519-test']);
      expect(doc.assertionMethod).toEqual(['did:web:wireseal.dev#ws-ed25519-test']);
    });
  });

  describe('localized Markdown English fallback metadata (P1-38)', () => {
    it('tags localized fallback routes as en and prepends an explicit English notice', () => {
      const faPricing = renderRouteMarkdown('/fa/pricing');
      expect(faPricing.status).toBe(200);
      expect(faPricing.locale).toBe('en');
      expect(faPricing.markdown).toContain('Language Notice');
      expect(faPricing.markdown).toContain('English');
    });
  });

  describe('Cursor :zdr:redact and OpenRouter $25,000 threshold (P1-36, P1-37)', () => {
    it('documents independent :zdr and :redact modifiers on free-cursor-api', () => {
      const cursorGuide = GUIDE_PAGES.find((g) => g.slug === 'free-cursor-api');
      expect(cursorGuide).toBeDefined();
      expect(cursorGuide!.tldr).toContain('wireseal/never-stop:zdr:redact');
      expect(cursorGuide!.tldr).toContain('does NOT imply Zero Data Retention');
    });

    it('replaces stale 1M req/mo OpenRouter threshold across compare, pricing.md, and all 12 locales', async () => {
      const openRouterCompare = COMPARE_PAGES.find((c) => c.slug === 'openrouter-vs-wireseal');
      expect(openRouterCompare).toBeDefined();
      expect(JSON.stringify(openRouterCompare)).not.toMatch(/1M req\/mo/i);
      expect(JSON.stringify(openRouterCompare)).toContain('$25,000');

      const pricingMd = await (await getPricingMd()).text();
      expect(pricingMd).not.toMatch(/1M req\/mo/i);
      expect(pricingMd).toContain('$25,000');

      const allLocales = [
        enPages,
        faPages,
        zhPages,
        esPages,
        arPages,
        dePages,
        frPages,
        jaPages,
        koPages,
        ptPages,
        ruPages,
        trPages,
      ];
      for (const localeMsgs of allLocales) {
        expect(localeMsgs.pricing.rowByokOpenRouter).not.toMatch(/1M|100万|100만|1 Mio|1 میلیون|مليون|100 万/);
        expect(localeMsgs.pricing.rowByokOpenRouter).toMatch(/(?:25|۲۵)[,.\s٬]*(?:000|۰۰۰)/);
      }
    });
  });

  describe('Loops email malformed HTTP 200 fallback (P2-14)', () => {
    it('falls back to Resend when Loops returns HTTP 200 without { success: true }', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const res = await deliverTransactionalEmail(
        {
          loopsApiKey: 'loops_test_key',
          loopsTemplateId: 'tmpl_test',
          resendApiKey: undefined,
          resendFromEmail: 'noreply@wireseal.dev',
        },
        {
          to: 'user@example.com',
          subject: 'Sign in',
          html: '<p>Hello</p>',
          dataVariables: { magicLink: 'https://wireseal.dev/verify' },
        },
      );
      expect(res.ok).toBe(false);
      expect(res.provider).toBe('loops');
    });
  });

  describe('OpenAPI 3.1 contract parity (P1-18, P1-19, P2-19)', () => {
    it('tightens DecisionRequest, adds 3D 202 async response, and lists transparency tile & account ops', async () => {
      const spec = (await (await getOpenApi()).json()) as {
        components: { schemas: Record<string, Record<string, unknown>> };
        paths: Record<string, Record<string, { responses?: Record<string, unknown> }>>;
      };

      const decisionReq = spec.components.schemas.DecisionRequest as {
        required?: string[];
        anyOf?: Array<{ required?: string[] }>;
        properties?: { questions?: { minProperties?: number } };
      };
      expect(decisionReq.required).toContain('questions');
      expect(decisionReq.anyOf).toEqual([{ required: ['input'] }, { required: ['state'] }]);
      expect(decisionReq.properties?.questions?.minProperties).toBe(1);

      expect(spec.paths['/v1/3d/generations']?.post?.responses?.['202']).toBeDefined();
      expect(spec.paths['/v1/transparency/{tilePath}']?.get).toBeDefined();
      expect(spec.paths['/v1/account/telemetry']?.get).toBeDefined();
      expect(spec.paths['/v1/account/pool-preferences']?.get).toBeDefined();
      expect(spec.paths['/v1/account/pool-preferences']?.put).toBeDefined();
    });
  });

  describe('shared CSP configuration (P2-18)', () => {
    it('includes default API + PostHog hosts plus custom env origins in both next config & edge wrapper', async () => {
      const csp = buildHtmlCspHeader({
        nonce: 'abc123',
        env: {
          NEXT_PUBLIC_API_BASE_URL: 'https://custom-api.example.com',
          NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.custom-ph.example.com',
        },
      });
      expect(csp).toContain('https://api.wireseal.dev');
      expect(csp).toContain('https://sandbox.wireseal.dev');
      expect(csp).toContain('https://eu.i.posthog.com');
      expect(csp).toContain('https://us.i.posthog.com');
      expect(csp).toContain('https://custom-api.example.com');
      expect(csp).toContain('https://eu.custom-ph.example.com');

      const wrapperMod = (await import(
        pathToFileURL(resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs')).href
      )) as { buildWrapperSource: (v: string) => string };
      const workerCode = wrapperMod.buildWrapperSource('v_test');
      expect(workerCode).toContain('DEFAULT_CSP_CONNECT_ORIGINS');
      expect(workerCode).toContain('/.well-known/did.json');
      expect(workerCode).toContain('env?.NEXT_PUBLIC_API_BASE_URL');
      expect(workerCode).toContain('env?.NEXT_PUBLIC_POSTHOG_HOST');
    });
  });

  describe('fail-closed :zdr in /api/verify/live (P1-26)', () => {
    it('returns HTTP 422 when zdrOnly is true and caller provides a non-ZDR provider override', async () => {
      const req = new Request('https://wireseal.dev/api/verify/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: 'z-ai/glm-5.3:free',
          nonce: 'wsl_nonce_zdr_test_1',
          upstreamOverride: 'coarena',
          zdrOnly: true,
        }),
      });
      const res = await postLiveVerify(req);
      expect(res.status).toBe(422);
      const body = (await res.json()) as { code?: string };
      expect(['zdr_unavailable', 'zdr_provider_disallowed', 'zdr_credential_missing']).toContain(
        body.code,
      );
    });
  });

  describe('static invariants (P1-06, P1-30, P1-41, P2-11, P2-12, P2-16)', () => {
    it('keeps Scalar lazy-loaded behind SSR index with labelled contact link', () => {
      const src = readFileSync(resolve(WEB_ROOT, 'src/components/scalar-api-reference.tsx'), 'utf8');
      expect(src).not.toMatch(/^import '@scalar\/api-reference-react\/style\.css'/m);
      expect(src).toContain('Load interactive explorer');
      expect(src).toContain('aria-label="Email Wireseal developer support at support@wireseal.dev"');
    });

    it('keeps privacy page disclosures aligned with real retention & telemetry', () => {
      const src = readFileSync(resolve(WEB_ROOT, 'src/app/privacy/page.tsx'), 'utf8');
      expect(src).toContain('IP address');
      expect(src).toContain('User-Agent');
      expect(src).toContain('eu.i.posthog.com');
      expect(src).toContain('us.i.posthog.com');
      expect(src).toContain('Append-only C2SP Merkle transparency log');
    });

    it('avoids curl -i binary TTS corruption and undefined audioBlob in connect-guide.tsx', () => {
      const src = readFileSync(resolve(WEB_ROOT, 'src/components/connect-guide.tsx'), 'utf8');
      expect(src).not.toMatch(/curl -i[^\n]*speech-sample\.mp3/s);
      expect(src).toContain('const audioBlob = await audioRes.blob();');
    });

    it('guards /status against flashing 0 incidents before live data loads', () => {
      const statusSrc = readFileSync(resolve(WEB_ROOT, 'src/components/status-registry.tsx'), 'utf8');
      expect(statusSrc).toContain('incidentsLoaded');
      expect(statusSrc).toContain('!incidentsLoaded');
    });
  });
});
