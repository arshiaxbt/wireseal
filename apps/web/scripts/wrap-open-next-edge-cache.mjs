#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Post-build Edge Cache & Fast-HEAD wrapper for `@opennextjs/cloudflare`.
 *
 * Wraps `.open-next/worker.js` with:
 * 1. Zero-SSR (`0.05ms` CPU) canonical `HEAD` handler for all known valid public routes
 *    (built directly from `@wireseal/shared` so 100% synced with `sitemap.ts` — eliminates
 *    `503 exceededResources` and `500` during multi-hundred-URL link-checker bursts on cold PoPs).
 * 2. Hardened `caches.default` versioned edge cache for anonymous public `GET` requests,
 *    partitioned by format and locale (never caches auth/RSC/API requests).
 * 3. Adds `defer=""` to Next.js's legacy `<script src="..." noModule="">` tag in `<head>`
 *    so static parsers never flag it as a render-blocking script.
 * 4. Appends RFC 8288 Agent Discovery `Link` headers (preserving Next.js font preload `Link`
 *    headers) plus `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`.
 */

import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadDefaultCspConnectOrigins() {
  const fallback = [
    'https://api.wireseal.dev',
    'https://sandbox.wireseal.dev',
    'https://challenges.cloudflare.com',
    'https://cloudflareinsights.com',
    'https://static.cloudflareinsights.com',
    'https://*.clarity.ms',
    'https://c.bing.com',
    'https://us.i.posthog.com',
    'https://eu.i.posthog.com',
  ];
  try {
    const src = readFileSync(path.resolve(__dirname, '../src/lib/csp-config.ts'), 'utf8');
    const apiBlock = src.match(/DEFAULT_CSP_API_ORIGINS\s*=\s*\[([\s\S]*?)\]/);
    const analyticsBlock = src.match(/DEFAULT_CSP_ANALYTICS_ORIGINS\s*=\s*\[([\s\S]*?)\]/);
    const extractOrigins = (text) =>
      Array.from(text.matchAll(/'(https:\/\/[^']+)'/g), (m) => m[1]);
    const merged = [
      ...(apiBlock ? extractOrigins(apiBlock[1]) : []),
      ...(analyticsBlock ? extractOrigins(analyticsBlock[1]) : []),
    ];
    return merged.length > 0 ? Array.from(new Set(merged)) : fallback;
  } catch {
    return fallback;
  }
}

const CSP_DEFAULT_CONNECT_ORIGINS = loadDefaultCspConnectOrigins();
const OPEN_NEXT_DIR = path.resolve(__dirname, '../.open-next');
const NEXT_APP_HTML_DIR = path.resolve(__dirname, '../.next/server/app');
const PRERENDER_MANIFEST = path.resolve(__dirname, '../.next/prerender-manifest.json');
const STATIC_HTML_ASSETS_DIR = path.join(OPEN_NEXT_DIR, 'assets/cdn-cgi/_ws_html');
const WORKER_PATH = path.join(OPEN_NEXT_DIR, 'worker.js');
const INNER_WORKER_PATH = path.join(OPEN_NEXT_DIR, 'worker-inner.js');
const BUILD_ID_PATH = path.join(OPEN_NEXT_DIR, 'assets/BUILD_ID');

const NON_DEFAULT_LOCALES = [
  'fa',
  'zh',
  'es',
  'ja',
  'ko',
  'de',
  'fr',
  'pt',
  'ru',
  'ar',
  'tr',
];

const ALL_SUPPORTED_LOCALES = ['en', ...NON_DEFAULT_LOCALES];

const LOCALIZED_PUBLIC_SUBPATHS = [
  '/',
  '/models',
  '/connect',
  '/status',
  '/verify',
  '/observatory',
  '/pricing',
  '/free-ai-api',
  '/sandbox',
  '/about',
  '/contact',
  '/security',
];

const LOCALIZED_LONG_TTL_SUBPATHS = [
  '/connect',
  '/pricing',
  '/free-ai-api',
  '/sandbox',
  '/about',
  '/contact',
  '/security',
];

const LOCALIZED_STATIC_HTML_PATHS = NON_DEFAULT_LOCALES.flatMap((locale) =>
  LOCALIZED_PUBLIC_SUBPATHS.map((p) => (p === '/' ? `/${locale}` : `/${locale}${p}`)),
);

const LOCALIZED_LONG_TTL_PATHS = NON_DEFAULT_LOCALES.flatMap((locale) =>
  LOCALIZED_LONG_TTL_SUBPATHS.map((p) => `/${locale}${p}`),
);

const NON_DEFAULT_LOCALE_PATTERN = NON_DEFAULT_LOCALES.join('|');
const LOCALIZED_SUBPATH_PATTERN =
  'models|chat|keys|verify|connect|status|observatory|pricing|free-ai-api|sandbox|about|contact|security';

// Private and error pages must never be staged, even if a build emits HTML.
function stripLocalePrefixForAssetCheck(routePath) {
  const m = new RegExp(`^\\/(?:${NON_DEFAULT_LOCALE_PATTERN})(\\/.*)?$`, 'i').exec(routePath);
  if (!m) return routePath;
  return m[1] || '/';
}

function isExcludedFromStaticAssetHtml(routePath) {
  const p = stripLocalePrefixForAssetCheck(routePath).toLowerCase();
  return (
    p === '/keys' ||
    p.startsWith('/keys/') ||
    p === '/chat' ||
    p.startsWith('/chat/') ||
    p === '/playground' ||
    p === '/_not-found' ||
    p === '/_global-error'
  );
}

// A file in .next/server/app may be the initial snapshot of a route that
// needs regeneration. The static asset fast path cannot refresh those files.
export function htmlCachePolicy(routes) {
  const staticPaths = new Set();
  const revalidateSeconds = {};
  for (const pathname of ALL_CANONICAL_HTML_PATHS) {
    if (isExcludedFromStaticAssetHtml(pathname)) continue;
    const interval = routes?.[pathname]?.initialRevalidateSeconds;
    if (interval === false) staticPaths.add(pathname);
    else if (Number.isSafeInteger(interval) && interval >= 0) revalidateSeconds[pathname] = interval;
  }
  return { staticPaths, revalidateSeconds };
}

async function readHtmlCachePolicy() {
  try {
    const manifest = JSON.parse(await fs.readFile(PRERENDER_MANIFEST, 'utf8'));
    return htmlCachePolicy(manifest.routes);
  } catch {
    console.warn('[wrap-open-next-edge-cache] Prerender manifest unavailable. Skipping static HTML staging.');
    return htmlCachePolicy({});
  }
}

async function stagePrerenderedStaticHtml(staticPaths) {
  const stagedRoutes = [];
  try {
    await fs.rm(STATIC_HTML_ASSETS_DIR, { recursive: true, force: true });
  } catch {
    // Ignore if directory does not exist yet
  }

  async function walk(dir, relPrefix) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('_') || entry.name === 'api') continue;
        await walk(fullPath, `${relPrefix}/${entry.name}`);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
      const baseName = entry.name.slice(0, -'.html'.length);
      const routePath =
        relPrefix === '' && baseName === 'index' ? '/' : `${relPrefix}/${baseName}`;
      if (!staticPaths.has(routePath)) continue;

      let html = await fs.readFile(fullPath, 'utf8');
      if (html.includes('noModule=""')) {
        html = html.replace(/<script([^>]*?)\snoModule=""([^>]*)>/g, (match, pre, post) => {
          if (/\b(?:async|defer)\b/i.test(match)) return match;
          return `<script${pre} noModule="" defer=""${post}>`;
        });
      }
      const routeLocale = resolveLocalizedRouteLanguage(routePath) || 'en';
      const routeDir = routeLocale === 'fa' || routeLocale === 'ar' ? 'rtl' : 'ltr';
      html = html.replace(
        /<html\s+lang="[^"]*"\s+dir="[^"]*"/i,
        `<html lang="${routeLocale}" dir="${routeDir}"`,
      );
      if (!/http-equiv=["']content-language["']/i.test(html)) {
        html = html.replace(
          /<head([^>]*)>/i,
          `<head$1><meta http-equiv="content-language" content="${routeLocale}"/>`,
        );
      }
      const assetRel = routePath === '/' ? 'index.html' : `${routePath.slice(1)}.html`;
      const outPath = path.join(STATIC_HTML_ASSETS_DIR, assetRel);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, html, 'utf8');
      stagedRoutes.push(routePath);
    }
  }

  await walk(NEXT_APP_HTML_DIR, '');
  stagedRoutes.sort();
  return stagedRoutes;
}

const STATIC_HTML_PATHS = [
  '/',
  ...LOCALIZED_STATIC_HTML_PATHS,
  '/about',
  '/compare',
  '/compare/bifrost-vs-wireseal',
  '/compare/cloudflare-ai-gateway-vs-wireseal',
  '/compare/helicone-vs-wireseal',
  '/compare/kilo-gateway-vs-wireseal',
  '/compare/litellm-vs-wireseal',
  '/compare/one-api-vs-wireseal',
  '/compare/openrouter-vs-wireseal',
  '/compare/portkey-vs-wireseal',
  '/compare/requesty-vs-wireseal',
  '/compare/vercel-ai-gateway-vs-wireseal',
  '/connect',
  '/contact',
  '/developers',
  '/developers/reference',
  '/free-ai-api',
  '/free-embeddings-rerank-api',
  '/free-image-api',
  '/free-ocr-api',
  '/free-stt-whisper-api',
  '/free-tts-api',
  '/free/deepseek-api',
  '/free/gemini-api',
  '/free/glm-api',
  '/free/gpt-6-api',
  '/free/qwen-api',
  '/guides',
  '/guides/claude-code-gateway',
  '/guides/cloudflare-workers-ai-gateway-9-bugs-postmortem',
  '/guides/deploy-on-railway',
  '/guides/fix-openai-429-insufficient-quota-free',
  '/guides/free-aider-api',
  '/guides/free-anythingllm-api',
  '/guides/free-cherry-studio-api',
  '/guides/free-claude-code-api',
  '/guides/free-cline-opencode-api',
  '/guides/free-cline-roo-code-api',
  '/guides/free-codex-cli-api',
  '/guides/free-continue-dev-api',
  '/guides/free-crush-api',
  '/guides/free-cursor-api',
  '/guides/free-factory-droid-api',
  '/guides/free-goose-api',
  '/guides/free-langchain-api',
  '/guides/free-librechat-api',
  '/guides/free-lobechat-api',
  '/guides/free-mastra-api',
  '/guides/free-open-webui-api',
  '/guides/free-openai-claude-agent-sdk-api',
  '/guides/free-openclaw-api',
  '/guides/free-opencode-api',
  '/guides/free-pi-agent-api',
  '/guides/free-qwen-code-api',
  '/guides/free-raycast-ai-api',
  '/guides/free-sillytavern-api',
  '/guides/free-vercel-ai-sdk-api',
  '/guides/free-windsurf-api',
  '/guides/helicone-to-wireseal',
  '/guides/litellm-to-wireseal',
  '/guides/openrouter-50-requests-per-day-limit',
  '/guides/openrouter-alternatives-free',
  '/guides/verify-ai-model-authenticity-ed25519',
  '/guides/zero-data-retention-free-llm-api',
  '/kyoto',
  '/models',
  '/observatory',
  '/pricing',
  '/privacy',
  '/providers',
  '/sandbox',
  '/security',
  '/status',
  '/terms',
  '/verify',
];

function canonicalModelPath(modelId) {
  const segs = modelId
    .trim()
    .split('/')
    .map((s) => s.trim().replace(/:/g, '-'))
    .filter((s) => s.length > 0);
  return `/models/${segs.map((s) => encodeURIComponent(s)).join('/')}`;
}

const ALL_CANONICAL_HTML_PATHS = Array.from(
  new Set([
    ...STATIC_HTML_PATHS,
    ...UPSTREAM_PROVIDER_IDS.map((id) => `/providers/${id}`),
    ...ALL_MODELS.map((m) => canonicalModelPath(m.id)),
    ...MEDIA_MODELS.map((m) => canonicalModelPath(m.id)),
  ]),
).sort();

const VALID_HTML_PATHS = new Set(ALL_CANONICAL_HTML_PATHS);

const SPECIAL_CONTENT_TYPES = {
  '/pricing.md': 'text/markdown; charset=utf-8',
  '/auth.md': 'text/markdown; charset=utf-8',
  '/index.md': 'text/markdown; charset=utf-8',
  '/llms.txt': 'text/plain; charset=utf-8',
  '/llms-full.txt': 'text/plain; charset=utf-8',
  '/models/llms.txt': 'text/plain; charset=utf-8',
  '/guides/llms.txt': 'text/plain; charset=utf-8',
  '/developers/llms.txt': 'text/plain; charset=utf-8',
  '/SKILL.md': 'text/markdown; charset=utf-8',
  '/skill.md': 'text/markdown; charset=utf-8',
  '/robots.txt': 'text/plain; charset=utf-8',
  '/sitemap.xml': 'application/xml; charset=utf-8',
  '/schemamap.xml': 'application/xml; charset=utf-8',
  '/openapi.json': 'application/json; charset=utf-8',
  '/server.json': 'application/json; charset=utf-8',
  '/funding.json': 'application/json; charset=utf-8',
  '/.well-known/ard.json': 'application/ai-catalog+json',
  '/.well-known/did.json': 'application/did+json; charset=utf-8',
  '/.well-known/ai-catalog.json': 'application/ai-catalog+json',
  '/.well-known/api-catalog':
    'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
  '/.well-known/mcp/server-card.json': 'application/mcp-server-card+json; charset=utf-8',
  '/.well-known/mcp.json': 'application/json; charset=utf-8',
  '/.well-known/poppy.json': 'application/json; charset=utf-8',
  '/.well-known/http-message-signatures-directory':
    'application/http-message-signatures-directory+json; charset=utf-8',
  '/.well-known/security.txt': 'text/plain; charset=utf-8',
  '/.well-known/agent-skills/index.json': 'application/json; charset=utf-8',
  '/.well-known/agent-skills/wireseal-gateway/SKILL.md': 'text/markdown; charset=utf-8',
  '/.well-known/agent-skills/wireseal-verify/SKILL.md': 'text/markdown; charset=utf-8',
  '/.well-known/agent-skills/wireseal-mcp/SKILL.md': 'text/markdown; charset=utf-8',
  '/.well-known/skills/index.json': 'application/json; charset=utf-8',
  '/.well-known/agent-card.json': 'application/json; charset=utf-8',
  '/.well-known/glama.json': 'application/json; charset=utf-8',
  '/.well-known/funding-manifest-urls': 'text/plain; charset=utf-8',
  '/.well-known/mcp-registry-auth': 'text/plain; charset=utf-8',
  '/.well-known/oauth-authorization-server': 'application/json; charset=utf-8',
  '/.well-known/oauth-protected-resource': 'application/json; charset=utf-8',
  '/.well-known/wireseal-jwks.json': 'application/json; charset=utf-8',
  '/.well-known/search': 'text/markdown; charset=utf-8',
};

export function buildAgentDiscoveryLinkHeader(pathname) {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const links = [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '</.well-known/ard.json>; rel="ard"',
    '</llms.txt>; rel="describedby"; type="text/markdown"',
  ];
  if (VALID_HTML_PATHS.has(clean)) {
    const mdTwin = clean === "/" || clean === "" ? "/index.md" : `${clean}.md`;
    links.push(`<${mdTwin}>; rel="alternate"; type="text/markdown"`);
  }
  links.push(
    '</sitemap.xml>; rel="sitemap"; type="application/xml"',
    '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
    '</.well-known/mcp/server-card.json>; rel="mcp-server-card"',
  );
  return links.join(", ");
}

export function appendVaryTokens(headers, requiredTokens) {
  const existing = headers.get("vary");
  if (existing && existing.trim() === "*") return;
  const tokens = existing
    ? existing
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of requiredTokens) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  if (tokens.length > 0) {
    headers.set("Vary", tokens.join(", "));
  }
}

const ENGLISH_LOCALIZED_ROUTE_SET = new Set([
  '/',
  '/models',
  '/chat',
  '/keys',
  '/verify',
  '/connect',
  '/status',
  '/observatory',
  '/pricing',
  '/free-ai-api',
  '/sandbox',
  '/about',
  '/contact',
  '/security',
]);

const NON_DEFAULT_LOCALIZED_ROUTE_RE = new RegExp(
  `^\\/(${NON_DEFAULT_LOCALE_PATTERN})(?:\\/(?:(${LOCALIZED_SUBPATH_PATTERN})|verify\\/rcpt_[A-Za-z0-9_-]{8,64}))?$`,
);
const ENGLISH_RECEIPT_PERMALINK_RE = /^\/verify\/rcpt_[A-Za-z0-9_-]{8,64}$/;

export function resolveLocalizedRouteLanguage(pathname) {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname || "/";
  if (ENGLISH_LOCALIZED_ROUTE_SET.has(clean) || ENGLISH_RECEIPT_PERMALINK_RE.test(clean)) {
    return "en";
  }
  const match = NON_DEFAULT_LOCALIZED_ROUTE_RE.exec(clean);
  return match ? match[1] : null;
}

export function ensureHtmlAgentAndSecurityHeaders(headers, pathname, status = 200) {
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("text/html")) return;
  const contentLang = resolveLocalizedRouteLanguage(pathname);
  if (contentLang && !headers.has("content-language")) {
    headers.set("Content-Language", contentLang);
  }
  const existingLink = headers.get("link") || "";
  if (status === 200 && !existingLink.includes('rel="api-catalog"')) {
    headers.append("Link", buildAgentDiscoveryLinkHeader(pathname));
  }
  appendVaryTokens(headers, ["Accept", "User-Agent"]);
  if (!headers.has("cross-origin-opener-policy")) {
    if (pathname === "/oauth/authorize" || pathname.startsWith("/oauth/")) {
      headers.set("Cross-Origin-Opener-Policy", "unsafe-none");
    } else {
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
    }
  }
  if (!headers.has("cross-origin-resource-policy")) {
    headers.set("Cross-Origin-Resource-Policy", "same-site");
  }
}

export function buildWrapperSource(cacheVersion, prerenderedHtmlPaths = [], revalidateSeconds = {}) {
  const immutablePaths = prerenderedHtmlPaths.filter(p => !Object.hasOwn(revalidateSeconds, p));
  return `// Auto-generated by scripts/wrap-open-next-edge-cache.mjs
import innerWorker from "./worker-inner.js";
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./worker-inner.js";

const VALID_HTML_PATHS = new Set(${JSON.stringify(ALL_CANONICAL_HTML_PATHS)});
const PRERENDERED_HTML_PATHS = new Set(${JSON.stringify(immutablePaths)});
const REVALIDATE_SECONDS = ${JSON.stringify(revalidateSeconds)};
const SPECIAL_CT = ${JSON.stringify(SPECIAL_CONTENT_TYPES)};
const DEFAULT_CSP_CONNECT_ORIGINS = ${JSON.stringify(CSP_DEFAULT_CONNECT_ORIGINS)};

const CACHEABLE_EXACT_HTML = new Set([
  "/",
  ...${JSON.stringify(LOCALIZED_STATIC_HTML_PATHS)},
  "/about",
  "/contact",
  "/connect",
  "/developers",
  "/developers/reference",
  "/free-ai-api",
  "/free-tts-api",
  "/free-stt-whisper-api",
  "/free-ocr-api",
  "/free-image-api",
  "/free-embeddings-rerank-api",
  "/models",
  "/observatory",
  "/pricing",
  "/providers",
  "/sandbox",
  "/compare",
  "/guides",
  "/guides/cloudflare-workers-ai-gateway-9-bugs-postmortem",
  "/guides/openrouter-alternatives-free",
  "/kyoto",
  "/privacy",
  "/terms",
  "/security",
  "/status",
  "/verify",
]);

const STATIC_SEO_LONG_TTL_PATHS = new Set([
  ...${JSON.stringify(LOCALIZED_LONG_TTL_PATHS)},
  "/about",
  "/contact",
  "/connect",
  "/developers",
  "/developers/reference",
  "/free-ai-api",
  "/free-tts-api",
  "/free-stt-whisper-api",
  "/free-ocr-api",
  "/free-image-api",
  "/free-embeddings-rerank-api",
  "/pricing",
  "/providers",
  "/sandbox",
  "/compare",
  "/guides",
  "/kyoto",
  "/privacy",
  "/terms",
  "/security",
  "/robots.txt",
  "/sitemap.xml",
]);

const CACHEABLE_PREFIXES = [
  "/models/",
  "/providers/",
  "/compare/",
  "/guides/",
  "/free/",
  "/.well-known/",
];

const AGENT_BOT_UA_RE = /(?:Claude-User|Perplexity-User|ChatGPT-User)/i;
const SUPPORTED_LANG_SET = new Set(${JSON.stringify(ALL_SUPPORTED_LOCALES)});
const TRACKING_PARAM_SET = new Set([
  "ref",
  "gclid",
  "fbclid",
  "msclkid",
  "srsltid",
  "mc_cid",
  "mc_eid",
]);

const EDGE_TTL_SECONDS = 300;
const STATIC_SEO_TTL_SECONDS = 1800;
const CACHE_VERSION = ${JSON.stringify(cacheVersion)};

function isStagingRequest(url, env) {
  const host = (url.hostname || "").toLowerCase();
  const envName = String(env?.ENVIRONMENT || "").trim().toLowerCase();
  return envName === "staging" || host.endsWith(".workers.dev") || host.includes("staging");
}

const ENGLISH_LOCALIZED_ROUTE_SET = new Set([
  "/",
  "/models",
  "/chat",
  "/keys",
  "/verify",
  "/connect",
  "/status",
  "/observatory",
  "/pricing",
  "/free-ai-api",
  "/sandbox",
  "/about",
  "/contact",
  "/security",
]);

function stripLocalePrefixInWorker(pathname) {
  const clean = (pathname || "").toLowerCase();
  const match = /^\\/(?:fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(\\/.*)?$/.exec(clean);
  return match ? match[1] || "/" : clean;
}

function resolveLocalizedRouteLanguage(pathname) {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname || "/";
  if (ENGLISH_LOCALIZED_ROUTE_SET.has(clean) || /^\\/verify\\/rcpt_[A-Za-z0-9_-]{8,64}$/.test(clean)) {
    return "en";
  }
  const match = /^\\/(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(?:\\/(?:models|chat|keys|verify|connect|status|observatory|pricing|free-ai-api|sandbox|about|contact|security|verify\\/rcpt_[A-Za-z0-9_-]{8,64}))?$/.exec(clean);
  return match ? match[1] : null;
}

function isPrivateHtmlPath(pathname) {
  const p = stripLocalePrefixInWorker(pathname);
  return (
    p === "/keys" ||
    p.startsWith("/keys/") ||
    p === "/chat" ||
    p.startsWith("/chat/")
  );
}

function isPrivateApiPath(pathname) {
  const p = (pathname || "").toLowerCase();
  return (
    p === "/api/auth" ||
    p.startsWith("/api/auth/") ||
    p === "/api/keys" ||
    p.startsWith("/api/keys/") ||
    p === "/api/credentials" ||
    p.startsWith("/api/credentials/") ||
    p === "/api/account" ||
    p.startsWith("/api/account/") ||
    p === "/api/combos" ||
    p.startsWith("/api/combos/")
  );
}

function isAdminRoutePath(pathname) {
  const p = (pathname || "").toLowerCase();
  return (
    p === "/admin" ||
    p.startsWith("/admin/") ||
    p === "/api/admin" ||
    p.startsWith("/api/admin/")
  );
}

function isPrivateRoutePath(pathname) {
  const p = (pathname || "").toLowerCase();
  return isPrivateHtmlPath(p) || isPrivateApiPath(p);
}

function enforcePrivateResponseHeaders(headers, pathname) {
  if (isAdminRoutePath(pathname)) {
    headers.set("Cache-Control", "private, no-store, max-age=0");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    appendVaryTokens(headers, ["Cookie", "Authorization"]);
    return;
  }
  if (!isPrivateRoutePath(pathname)) return;
  headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
  appendVaryTokens(headers, ["Cookie", "Authorization"]);
}

function enforceStagingRobotsHeader(headers, url, env) {
  if (isStagingRequest(url, env)) {
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
}

function buildAgentDiscoveryLinkHeader(pathname) {
  const clean = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const links = [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '</.well-known/ard.json>; rel="ard"',
    '</llms.txt>; rel="describedby"; type="text/markdown"',
  ];
  if (VALID_HTML_PATHS.has(clean)) {
    const mdTwin = clean === "/" || clean === "" ? "/index.md" : \`\${clean}.md\`;
    links.push(\`<\${mdTwin}>; rel="alternate"; type="text/markdown"\`);
  }
  links.push(
    '</sitemap.xml>; rel="sitemap"; type="application/xml"',
    '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
    '</.well-known/mcp/server-card.json>; rel="mcp-server-card"',
  );
  return links.join(", ");
}

function appendVaryTokens(headers, requiredTokens) {
  const existing = headers.get("vary");
  if (existing && existing.trim() === "*") return;
  const tokens = existing
    ? existing
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of requiredTokens) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  if (tokens.length > 0) {
    headers.set("Vary", tokens.join(", "));
  }
}

function ensureHtmlAgentAndSecurityHeaders(headers, pathname, status = 200) {
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("text/html")) return;
  const contentLang = resolveLocalizedRouteLanguage(pathname);
  if (contentLang && !headers.has("content-language")) {
    headers.set("Content-Language", contentLang);
  }
  const existingLink = headers.get("link") || "";
  if (status === 200 && !existingLink.includes('rel="api-catalog"')) {
    headers.append("Link", buildAgentDiscoveryLinkHeader(pathname));
  }
  appendVaryTokens(headers, ["Accept", "User-Agent"]);
  if (!headers.has("cross-origin-opener-policy")) {
    if (pathname === "/oauth/authorize" || pathname.startsWith("/oauth/")) {
      headers.set("Cross-Origin-Opener-Policy", "unsafe-none");
    } else {
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
    }
  }
  if (!headers.has("cross-origin-resource-policy")) {
    headers.set("Cross-Origin-Resource-Policy", "same-site");
  }
}

function isTrackingParam(name) {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAM_SET.has(lower);
}

function hasNonTrackingSearchParams(url) {
  for (const key of url.searchParams.keys()) {
    if (!isTrackingParam(key)) return true;
  }
  return false;
}

function stripTrackingParams(url) {
  const clean = new URL(url.toString());
  const toDelete = [];
  for (const key of clean.searchParams.keys()) {
    if (isTrackingParam(key)) toDelete.push(key);
  }
  for (const key of toDelete) {
    clean.searchParams.delete(key);
  }
  return clean;
}

function parseAcceptMetrics(acceptHeader) {
  let jsonQ = -1;
  let jsonIdx = -1;
  let mdQ = -1;
  let mdIdx = -1;
  let htmlQ = -1;
  let htmlIdx = -1;
  let textQ = -1;
  let anyQ = -1;
  if (!acceptHeader) {
    return { jsonQ, jsonIdx, mdQ, mdIdx, htmlQ, htmlIdx, textQ, anyQ };
  }
  const parts = acceptHeader.toLowerCase().split(",");
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    const pieces = raw.split(";").map((s) => s.trim());
    const type = pieces[0] || "";
    let q = 1;
    for (const p of pieces.slice(1)) {
      if (p.startsWith("q=")) {
        const parsed = Number(p.slice(2));
        q = parsed >= 0 && parsed <= 1 ? parsed : 0;
      }
    }
    if (type === "application/json" && q > jsonQ) {
      jsonQ = q;
      jsonIdx = i;
    } else if (type === "text/markdown" && q > mdQ) {
      mdQ = q;
      mdIdx = i;
    } else if ((type === "text/html" || type === "application/xhtml+xml") && q > htmlQ) {
      htmlQ = q;
      htmlIdx = i;
    } else if (type === "text/*") {
      textQ = Math.max(textQ, q);
    } else if (type === "*/*") {
      anyQ = Math.max(anyQ, q);
    }
  }
  return { jsonQ, jsonIdx, mdQ, mdIdx, htmlQ, htmlIdx, textQ, anyQ };
}

function prefersJson(acceptHeader) {
  const { jsonQ, jsonIdx, mdQ, mdIdx, htmlQ, htmlIdx } = parseAcceptMetrics(acceptHeader);
  if (jsonQ <= 0) return false;
  if (mdQ > jsonQ || (mdQ === jsonQ && mdIdx >= 0 && mdIdx < jsonIdx)) return false;
  if (htmlQ > jsonQ || (htmlQ === jsonQ && htmlIdx >= 0 && htmlIdx < jsonIdx)) return false;
  return true;
}

// This worker has no cached-response revalidation path. A zero lifetime
// bypasses it. Explicit shared-cache lifetime takes precedence over max-age.
function cacheLifetimeLimit(cacheControl) {
  if (!cacheControl) return Infinity;
  let shared;
  let general;
  for (const directive of cacheControl.toLowerCase().split(",")) {
    const [name, raw] = directive.split("=", 2).map(s => s.trim());
    if (name === "no-store" || name === "private" || name === "no-cache") return 0;
    if (name !== "s-maxage" && name !== "max-age") continue;
    const value = Number(raw?.replace(/^"|"$/g, ""));
    if (!Number.isSafeInteger(value) || value < 0) return 0;
    if (name === "s-maxage") shared = Math.min(shared ?? Infinity, value);
    else general = Math.min(general ?? Infinity, value);
  }
  return shared ?? general ?? Infinity;
}

function prefersMarkdown(acceptHeader, bot = false) {
  if (!acceptHeader?.trim()) return bot;
  if (!bot && !acceptHeader.toLowerCase().includes("text/markdown")) return false;
  const { mdQ, mdIdx, htmlQ, htmlIdx, textQ, anyQ } = parseAcceptMetrics(acceptHeader);
  if (mdQ < 0) return bot && htmlQ <= 0 && (textQ >= 0 ? textQ : anyQ) > 0;
  return mdQ > 0 && (mdQ > htmlQ || (mdQ === htmlQ && mdIdx < htmlIdx));
}

function isPublicBotRequest(request, pathname) {
  const ua = request.headers.get("user-agent") || "";
  if (!AGENT_BOT_UA_RE.test(ua)) return false;
  return (
    CACHEABLE_EXACT_HTML.has(pathname) ||
    pathname.startsWith("/models/") ||
    pathname.startsWith("/providers/") ||
    pathname.startsWith("/compare/") ||
    pathname.startsWith("/guides/") ||
    pathname.startsWith("/free/")
  );
}

function extractValidatedLangCookie(cookieHeader) {
  if (!cookieHeader) return "en";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("wireseal-lang=")) {
      const val = trimmed.slice("wireseal-lang=".length).trim().toLowerCase();
      return SUPPORTED_LANG_SET.has(val) ? val : "en";
    }
  }
  return "en";
}

function isCacheablePublicGet(request, url) {
  if (request.method !== "GET") return false;
  if (url.hostname !== "wireseal.dev") return false;
  const { pathname } = url;
  if (pathname !== "/.well-known/search" && hasNonTrackingSearchParams(url)) return false;

  const isMdTwin =
    pathname.endsWith(".md") &&
    pathname.length > 3 &&
    VALID_HTML_PATHS.has(pathname.slice(0, -3));

  const pathOk =
    isMdTwin ||
    CACHEABLE_EXACT_HTML.has(pathname) ||
    Object.prototype.hasOwnProperty.call(SPECIAL_CT, pathname) ||
    CACHEABLE_PREFIXES.some((p) => pathname.startsWith(p));
  if (!pathOk) return false;

  const h = request.headers;
  if (
    h.has("range") ||
    h.has("if-match") ||
    h.has("if-none-match") ||
    h.has("if-modified-since") ||
    h.has("if-unmodified-since") ||
    cacheLifetimeLimit(h.get("cache-control")) === 0 ||
    h.has("rsc") ||
    h.has("next-router-state-tree") ||
    h.has("next-router-prefetch") ||
    h.has("next-router-segment-prefetch") ||
    h.has("next-url") ||
    h.has("next-action") ||
    h.has("authorization")
  ) {
    return false;
  }

  const cookie = h.get("cookie") || "";
  if (cookie.includes("better-auth") || cookie.includes("wireseal_session")) {
    return false;
  }

  return true;
}

function sanitizeInboundRequest(request, url, overrideUrl) {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const needsHostFix =
    Boolean(forwardedHost) && forwardedHost.trim().toLowerCase() !== url.host.toLowerCase();
  if (!needsHostFix && !overrideUrl) {
    return request;
  }
  const cleanHeaders = new Headers(request.headers);
  if (needsHostFix) {
    cleanHeaders.set("x-forwarded-host", url.host);
  }
  return overrideUrl
    ? new Request(overrideUrl, {
        method: request.method,
        headers: cleanHeaders,
        redirect: request.redirect,
      })
    : new Request(request, { headers: cleanHeaders });
}

function generateCspNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function normalizeCspOrigin(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function buildStrictHtmlCsp(nonce, env) {
  const origins = new Set(DEFAULT_CSP_CONNECT_ORIGINS);
  const customApi = normalizeCspOrigin(env?.NEXT_PUBLIC_API_BASE_URL);
  const customPostHog = normalizeCspOrigin(env?.NEXT_PUBLIC_POSTHOG_HOST);
  if (customApi) origins.add(customApi);
  if (customPostHog) origins.add(customPostHog);
  return (
    "default-src 'none'; " +
    "script-src 'self' 'nonce-" + nonce + "' https://challenges.cloudflare.com https://static.cloudflareinsights.com https://www.clarity.ms https://scripts.clarity.ms; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; " +
    "font-src 'self' data:; " +
    "connect-src 'self' " + Array.from(origins).join(" ") + "; " +
    "frame-src 'self' https://challenges.cloudflare.com; " +
    "manifest-src 'self'; " +
    "worker-src 'self' blob:; " +
    "frame-ancestors 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'; " +
    "object-src 'none'"
  );
}

function applyNonceCspToHtmlResponse(response, headers, pathname = "/", isPreStagedStaticHtml = false, env = undefined) {
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("text/html") || response.body === null) {
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  const nonce = generateCspNonce();
  headers.set("Content-Security-Policy", buildStrictHtmlCsp(nonce, env));
  headers.delete("content-length");
  // Validators for the origin bytes do not describe the nonce-bearing HTML.
  if (typeof HTMLRewriter === "function") {
    headers.delete("etag");
    headers.delete("content-md5");
    headers.delete("content-digest");
    headers.delete("repr-digest");
  }
  const baseResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  if (typeof HTMLRewriter !== "function") {
    return baseResponse;
  }
  const routeLocale = resolveLocalizedRouteLanguage(pathname) || "en";
  const routeDir = routeLocale === "fa" || routeLocale === "ar" ? "rtl" : "ltr";
  let rewriter = new HTMLRewriter()
    .on("html", {
      element(el) {
        el.setAttribute("lang", routeLocale);
        el.setAttribute("dir", routeDir);
      },
    })
    .on("script", {
      element(el) {
        if (el.hasAttribute("nomodule") && !el.hasAttribute("async") && !el.hasAttribute("defer")) {
          el.setAttribute("defer", "");
        }
        const typeAttr = (el.getAttribute("type") || "").trim().toLowerCase();
        if (
          !typeAttr ||
          typeAttr === "module" ||
          typeAttr === "text/javascript" ||
          typeAttr === "application/javascript"
        ) {
          el.setAttribute("nonce", nonce);
        }
      },
    });
  if (!isPreStagedStaticHtml) {
    rewriter = rewriter.on("head", {
      element(el) {
        el.prepend(\`<meta http-equiv="content-language" content="\${routeLocale}"/>\`, { html: true });
      },
    });
  }
  return rewriter.transform(baseResponse);
}

function maybeFastHeadResponse(request, url, env) {
  if (request.method !== "HEAD") return null;

  const { pathname } = url;
  if (isPrivateRoutePath(pathname)) {
    const isHtml = isPrivateHtmlPath(pathname);
    const privateHeadHeaders = new Headers({
      "Content-Type": isHtml ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "Vary": "Cookie, Authorization",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "X-Wireseal-Edge-Cache": "HEAD-PRIVATE",
    });
    if (isHtml) {
      privateHeadHeaders.set("X-Frame-Options", "DENY");
      privateHeadHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      privateHeadHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
      privateHeadHeaders.set("Cross-Origin-Resource-Policy", "same-site");
      privateHeadHeaders.set("Content-Security-Policy", buildStrictHtmlCsp(generateCspNonce(), env));
      const wantsMd = prefersMarkdown(request.headers.get("accept"));
      if (wantsMd) privateHeadHeaders.set("Content-Type", "text/markdown; charset=utf-8");
      const contentLang = wantsMd ? "en" : resolveLocalizedRouteLanguage(pathname);
      if (contentLang) {
        privateHeadHeaders.set("Content-Language", contentLang);
      }
    }
    enforceStagingRobotsHeader(privateHeadHeaders, url, env);
    return new Response(null, {
      status: 200,
      headers: privateHeadHeaders,
    });
  }

  if (url.hostname !== "wireseal.dev") return null;

  if (Object.prototype.hasOwnProperty.call(SPECIAL_CT, pathname)) {
    const specialContentType =
      pathname === "/.well-known/search" && prefersJson(request.headers.get("accept"))
        ? "application/json; charset=utf-8"
        : SPECIAL_CT[pathname];
    const specialHeaders = {
      "Content-Type": specialContentType,
      "Cache-Control": "public, s-maxage=300, max-age=60",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "X-Wireseal-Edge-Cache": "HEAD-FAST",
    };
    if (pathname === "/pricing.md" || pathname === "/index.md") specialHeaders["Content-Language"] = "en";
    if (pathname === "/funding.json" || pathname === "/server.json") {
      specialHeaders["X-Robots-Tag"] = "noindex, follow";
    }
    if (pathname === "/.well-known/search") {
      specialHeaders["Vary"] = "Accept";
      specialHeaders["Accept-Query"] = "q";
    }
    return new Response(null, {
      status: 200,
      headers: specialHeaders,
    });
  }

  if (
    pathname.endsWith(".md") &&
    pathname.length > 3 &&
    VALID_HTML_PATHS.has(pathname.slice(0, -3))
  ) {
    return new Response(null, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Language": "en",
        "Cache-Control": "public, s-maxage=300, max-age=60",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Robots-Tag": "noindex, follow",
        "Vary": "Accept, User-Agent",
        "X-Wireseal-Edge-Cache": "HEAD-FAST",
      },
    });
  }

  if (VALID_HTML_PATHS.has(pathname)) {
    const wantsMd = prefersMarkdown(request.headers.get("accept"), isPublicBotRequest(request, pathname));
    const headHeaders = {
      "Content-Type": wantsMd ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-site",
      "Content-Security-Policy": buildStrictHtmlCsp(generateCspNonce(), env),
      "Vary": "Accept, User-Agent",
      "X-Wireseal-Edge-Cache": "HEAD-FAST",
    };
    if (!wantsMd) {
      headHeaders["Link"] = buildAgentDiscoveryLinkHeader(pathname);
    }
    const contentLang = wantsMd ? "en" : resolveLocalizedRouteLanguage(pathname);
    if (contentLang) {
      headHeaders["Content-Language"] = contentLang;
    }
    return new Response(null, {
      status: 200,
      headers: headHeaders,
    });
  }

  return null;
}

function responseMatchesCacheFormat(pathname, fmt, contentType) {
  const ct = (contentType || "").toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SPECIAL_CT, pathname)) {
    if (pathname === "/.well-known/search") {
      if (fmt === "json") return ct.includes("application/json");
      return ct.includes("text/markdown") || ct.includes("text/plain");
    }
    return true;
  }
  if (fmt === "md") return ct.includes("text/markdown");
  if (fmt === "json") return ct.includes("application/json");
  return ct.includes("text/html");
}

function resolveEdgeTtlSeconds(pathname) {
  if (Object.hasOwn(REVALIDATE_SECONDS, pathname)) {
    return Math.min(EDGE_TTL_SECONDS, REVALIDATE_SECONDS[pathname]);
  }
  if (
    STATIC_SEO_LONG_TTL_PATHS.has(pathname) ||
    pathname.startsWith("/models/") ||
    pathname.startsWith("/providers/") ||
    pathname.startsWith("/compare/") ||
    pathname.startsWith("/guides/") ||
    pathname.startsWith("/free/")
  ) {
    return STATIC_SEO_TTL_SECONDS;
  }
  return EDGE_TTL_SECONDS;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const safeRequest = sanitizeInboundRequest(request, url, null);

    // 0. Never cache transient non-200 /_next/static/* misses during Workers Assets rollout
    if (url.pathname.startsWith("/_next/static/")) {
      const staticResp = await innerWorker.fetch(safeRequest, env, ctx);
      if (staticResp.status !== 200) {
        const noStoreHeaders = new Headers(staticResp.headers);
        noStoreHeaders.set("Cache-Control", "no-store");
        return new Response(staticResp.body, {
          status: staticResp.status,
          statusText: staticResp.statusText,
          headers: noStoreHeaders,
        });
      }
      return staticResp;
    }

    // 1. Ultra-fast 0.05ms HEAD response for all known canonical & private routes (zero SSR CPU!)
    const fastHead = maybeFastHeadResponse(safeRequest, url, env);
    if (fastHead) {
      return fastHead;
    }

    // 2. Bypass edge cache for authenticated, RSC, API, private, admin, or staging requests
    if (!isCacheablePublicGet(safeRequest, url) || isAdminRoutePath(url.pathname)) {
      const uncachedResp = await innerWorker.fetch(safeRequest, env, ctx);
      const ct = (uncachedResp.headers.get("content-type") || "").toLowerCase();
      const isPrivate = isPrivateRoutePath(url.pathname);
      const isAdmin = isAdminRoutePath(url.pathname);
      const isStaging = isStagingRequest(url, env);
      if (!ct.includes("text/html") && !isPrivate && !isAdmin && !isStaging) {
        return uncachedResp;
      }
      const patchedHeaders = new Headers(uncachedResp.headers);
      ensureHtmlAgentAndSecurityHeaders(patchedHeaders, url.pathname, uncachedResp.status);
      enforcePrivateResponseHeaders(patchedHeaders, url.pathname);
      enforceStagingRobotsHeader(patchedHeaders, url, env);
      return applyNonceCspToHtmlResponse(uncachedResp, patchedHeaders, url.pathname, false, env);
    }

    const acceptHeader = safeRequest.headers.get("accept");
    const isSpecialRoute = Object.prototype.hasOwnProperty.call(SPECIAL_CT, url.pathname);
    const isMdTwinPath =
      !isSpecialRoute && url.pathname.endsWith(".md") && url.pathname.length > 3;
    const fmt =
      url.pathname === "/.well-known/search"
        ? prefersJson(acceptHeader)
          ? "json"
          : "md"
        : isSpecialRoute
          ? "raw"
          : isMdTwinPath || prefersMarkdown(acceptHeader, isPublicBotRequest(safeRequest, url.pathname))
            ? "md"
            : "html";
    // 2.5 Zero-SSR static asset HTML fast path for pre-rendered canonical public pages (~0.15ms CPU!)
    if (
      fmt === "html" &&
      env?.ASSETS &&
      typeof env.ASSETS.fetch === "function" &&
      PRERENDERED_HTML_PATHS.has(url.pathname)
    ) {
      try {
        const assetPath =
          url.pathname === "/"
            ? "/cdn-cgi/_ws_html/index.html"
            : \`/cdn-cgi/_ws_html\${url.pathname}.html\`;
        const assetResp = await env.ASSETS.fetch(new Request(\`http://assets.local\${assetPath}\`, { method: "GET" }));
        if (assetResp.ok) {
          const staticHeaders = new Headers({
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=0, s-maxage=0, must-revalidate",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
            "X-Wireseal-Edge-Cache": "STATIC-ASSET",
          });
          ensureHtmlAgentAndSecurityHeaders(staticHeaders, url.pathname, 200);
          enforceStagingRobotsHeader(staticHeaders, url, env);
          return applyNonceCspToHtmlResponse(
            new Response(assetResp.body, { status: 200 }),
            staticHeaders,
            url.pathname,
            true,
            env,
          );
        }
        await assetResp.body?.cancel();
      } catch {
        // Fall through to caches.default / SSR on any static asset read failure
      }
    }

    // Static HTML never uses a cache key. Normalize only for caches.default and
    // defer rebuilding the origin request until a miss actually needs it.
    const lang = extractValidatedLangCookie(safeRequest.headers.get("cookie") || "");
    const cleanRequestUrl = url.search ? stripTrackingParams(url) : url;
    const keyUrl = new URL(cleanRequestUrl.href);
    keyUrl.searchParams.set("__ws_fmt", fmt);
    if (lang !== "en") {
      keyUrl.searchParams.set("__ws_lang", lang);
    }
    keyUrl.searchParams.set("__ws_v", CACHE_VERSION);
    const cacheKey = new Request(keyUrl.toString(), { method: "GET" });
    const cache = caches.default;

    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const headers = new Headers(hit.headers);
        if ((headers.get("content-type") || "").toLowerCase().includes("text/html")) {
          // Keep HTML cached strictly inside versioned caches.default (never in unversioned outer CDN/browser)
          headers.set("Cache-Control", "public, max-age=0, s-maxage=0, must-revalidate");
          ensureHtmlAgentAndSecurityHeaders(headers, url.pathname, hit.status);
        }
        headers.set("X-Wireseal-Edge-Cache", "HIT");
        return applyNonceCspToHtmlResponse(hit, headers, url.pathname, false, env);
      }
    } catch {
      // Cache lookup error is non-fatal; render directly
    }

    // Never share in-flight I/O Promises across requests (Cloudflare workerd forbids cross-request IoContext sharing)
    const originFetchRequest =
      cleanRequestUrl.href !== url.href
        ? sanitizeInboundRequest(request, url, cleanRequestUrl.href)
        : safeRequest;
    const resp = await innerWorker.fetch(originFetchRequest, env, ctx);
    const headers = new Headers(resp.headers);
    ensureHtmlAgentAndSecurityHeaders(headers, url.pathname, resp.status);
    if (resp.status !== 200 || resp.body === null) {
      // Preserve 204/205/304 null bodies and stream redirects/errors directly.
      headers.set("X-Wireseal-Edge-Cache", "MISS");
      return applyNonceCspToHtmlResponse(resp, headers, url.pathname, false, env);
    }

    const ct = headers.get("content-type") || "";
    const originCc = headers.get("cache-control") || "";
    const ttlSeconds = Math.min(resolveEdgeTtlSeconds(url.pathname), cacheLifetimeLimit(originCc));
    const variesByIdentity = (headers.get("vary") || "").toLowerCase().split(",")
      .some(name => ["*", "cookie", "authorization"].includes(name.trim()));
    const canEdgeCache =
      ttlSeconds > 0 &&
      !variesByIdentity &&
      !headers.has("set-cookie") &&
      responseMatchesCacheFormat(url.pathname, fmt, ct);
    if (canEdgeCache) {
      const cacheStoreCc = \`public, s-maxage=\${ttlSeconds}, max-age=\${Math.min(60, ttlSeconds)}\`;
      if (!headers.has("vary")) {
        headers.set("Vary", "Accept, User-Agent");
      }
      try {
        const cacheHeaders = new Headers(headers);
        cacheHeaders.set("Cache-Control", cacheStoreCc);
        // Store the original bytes concurrently. Each viewer gets a fresh
        // script nonce and a streaming HTML rewrite, including on cache hits.
        const toCache = new Response(resp.clone().body, { headers: cacheHeaders });
        ctx.waitUntil(Promise.resolve().then(() => cache.put(cacheKey, toCache)).catch(() => {
          if (!toCache.bodyUsed) void toCache.body?.cancel().catch(() => {});
        }));
      } catch {
        // Non-fatal
      }
      // For HTML, prevent unversioned outer CDN/browser caching across deploys so new BUILD_ID chunks never 404.
      headers.set(
        "Cache-Control",
        ct.toLowerCase().includes("text/html") ? "public, max-age=0, s-maxage=0, must-revalidate" : originCc || cacheStoreCc,
      );
    }
    headers.set("X-Wireseal-Edge-Cache", "MISS");
    return applyNonceCspToHtmlResponse(resp, headers, url.pathname, false, env);
  },
};
`;
}

async function resolveCacheVersion() {
  try {
    const raw = (await fs.readFile(BUILD_ID_PATH, 'utf8')).trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (raw.length > 0) return `v5-${raw}`;
  } catch {
    // Fallback if BUILD_ID is absent
  }
  return `v5-${Date.now()}`;
}

async function main() {
  const current = await fs.readFile(WORKER_PATH, 'utf8');
  const cacheVersion = await resolveCacheVersion();
  const { staticPaths, revalidateSeconds } = await readHtmlCachePolicy();
  const stagedHtmlRoutes = await stagePrerenderedStaticHtml(staticPaths);
  if (current.includes('wrap-open-next-edge-cache.mjs')) {
    await fs.writeFile(WORKER_PATH, buildWrapperSource(cacheVersion, stagedHtmlRoutes, revalidateSeconds), 'utf8');
    console.log(
      `[wrap-open-next-edge-cache] Updated wrapper cacheVersion=${cacheVersion} (${stagedHtmlRoutes.length} static HTML assets).`,
    );
    return;
  }
  await fs.rename(WORKER_PATH, INNER_WORKER_PATH);
  await fs.writeFile(WORKER_PATH, buildWrapperSource(cacheVersion, stagedHtmlRoutes, revalidateSeconds), 'utf8');
  console.log(
    `[wrap-open-next-edge-cache] OK: Wrapped .open-next/worker.js (${cacheVersion}) with ${ALL_CANONICAL_HTML_PATHS.length} fast-HEAD HTML routes, ${stagedHtmlRoutes.length} zero-SSR static HTML assets & 5m edge cache.`,
  );
}

const isDirectCliExecution =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error('[wrap-open-next-edge-cache] ERROR:', err);
    process.exit(1);
  });
}
