// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getModelPageHref } from '@/lib/model-slugs';
import { ALL_COMPARE_PAGES } from '@/app/compare/compare-catalog';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';
import { MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';

export interface SearchDoc {
  readonly title: string;
  readonly url: string;
  readonly category: string;
  readonly summary: string;
  readonly keywords: string;
}

export const SITE_SEARCH_ORIGIN = 'https://wireseal.dev';

export function buildSearchCorpus(): readonly SearchDoc[] {
  const docs: SearchDoc[] = [
    {
      title: 'Wireseal — Open-Source Verified Free AI API Gateway',
      url: `${SITE_SEARCH_ORIGIN}/`,
      category: 'Overview',
      summary:
        'Unified OpenAI, Anthropic (/v1/messages), Responses, Calibrated Decisions (/v1/decisions), and Streamable HTTP MCP gateway across recurring zero-card free providers with 0% BYOK markup, Ed25519 receipts, and RFC 6962 C2SP Merkle transparency logs.',
      keywords:
        'wireseal free ai api gateway openai anthropic mcp ed25519 merkle zdr redact compact cache online never-stop byok 0% markup مدل رایگان نموذج مجاني 免费模型 無料モデル',
    },
    {
      title: 'Wireseal API & Developer Portal (OpenAPI 3.1, MCP, SDKs)',
      url: `${SITE_SEARCH_ORIGIN}/developers`,
      category: 'Docs',
      summary:
        'Base URLs (https://api.wireseal.dev/v1, /v1/messages, /v1/responses, /v1/decisions, /mcp), authentication headers, Scoped Virtual Keys, RFC RateLimit-* headers, RFC 8594 90-day sunset policy, and official Apache-2.0 SDKs (@wireseal/sdk, wireseal-verify, wireseal on PyPI).',
      keywords:
        'developers api docs openapi json sdk npm pypi mcp streamable http rate limit auth bearer x-api-key curl',
    },
    {
      title: 'Wireseal Agent Authentication Specification (auth.md)',
      url: `${SITE_SEARCH_ORIGIN}/auth.md`,
      category: 'Auth',
      summary:
        'Step-by-step autonomous agent authentication guide covering zero-auth public endpoints, wsl_live_ scoped keys, OAuth 2.1 + S256 PKCE, CIMD, Dynamic Client Registration, claim ceremony, and revocation.',
      keywords:
        'auth.md agent authentication oauth pkce cimd register claim exchange access_token revocation wsl_live',
    },
    {
      title: 'Free AI APIs — Zero-Card Recurring Providers',
      url: `${SITE_SEARCH_ORIGIN}/free-ai-api`,
      category: 'Catalog',
      summary:
        'Directory of recurring $0.00 zero-credit-card AI providers split across Zero-Signup Pools, 1-Click OAuth (OpenRouter, BazaarLink, OrcaRouter, Kilo Gateway, Cloudflare Workers AI, Kado), ZDR Cloud BYOK, and Opt-In Non-ZDR pools.',
      keywords:
        'best free ai api zero credit card recurring providers oauth byok zdr no card free llm api',
    },
    {
      title: `AI Gateway Comparisons (${ALL_COMPARE_PAGES.length} Head-to-Head Reviews) — Wireseal vs OpenRouter, LiteLLM, Cloudflare, Vercel, Helicone & More`,
      url: `${SITE_SEARCH_ORIGIN}/compare`,
      category: 'Comparison',
      summary:
        'Side-by-side comparisons of Wireseal against OpenRouter (5% BYOK fee above $25,000/mo in list-price inference for Standard/Business; $4 per 1,000 search results), LiteLLM, Requesty, Portkey, Cloudflare AI Gateway, Vercel AI Gateway, Helicone, Kilo Gateway, One API / New API, and Bifrost across 0% BYOK markup, zero-card free-tier stacking, Ed25519 cryptographic receipts, fail-closed :zdr, and RAM-only :redact secret scrubbing.',
      keywords:
        'compare openrouter litellm requesty portkey cloudflare ai gateway vercel ai gateway helicone kilo gateway one api new api bifrost alternative byok fee markup comparison benchmark',
    },
    {
      title: `Wireseal Setup & Error-Rescue Guides (${ALL_GUIDE_PAGES.length} Guides)`,
      url: `${SITE_SEARCH_ORIGIN}/guides`,
      category: 'Guide',
      summary:
        'Copy-paste setup guides for Claude Code, Cursor, Cline, OpenCode, Aider, Codex CLI, Windsurf, Continue.dev, Open WebUI, LibreChat, Vercel AI SDK, LangChain, and Zero-Data-Retention routing, plus error-rescue playbooks for OpenAI 429 insufficient_quota and OpenRouter 50 requests/day limits.',
      keywords:
        'guides setup claude code cursor cline opencode aider codex cli windsurf continue open webui librechat vercel ai sdk langchain zdr openai 429 insufficient_quota openrouter 50 rpd',
    },
    {
      title: 'About Wireseal — Open-Core Architecture & Licensing',
      url: `${SITE_SEARCH_ORIGIN}/about`,
      category: 'About',
      summary:
        'Why Wireseal exists, Zero-Operator-AI-Spend architecture, 0% BYOK markup guarantee, independent Ed25519 + RFC 6962 C2SP Merkle verification, and AGPL-3.0 server + Apache-2.0 SDK/CLI hybrid licensing.',
      keywords:
        'about wireseal open source agpl apache license architecture zero operator spend transparency',
    },
    {
      title: 'Contact & Technical Support — Wireseal',
      url: `${SITE_SEARCH_ORIGIN}/contact`,
      category: 'Support',
      summary:
        'Direct technical support via support@wireseal.dev, GitHub Issues & Discussions (github.com/arshiaxbt/wireseal), private GitHub Security Advisories, and live status updates (@Wireseal).',
      keywords: 'contact support email github issues discussions security advisory x twitter',
    },
    {
      title: 'Wireseal Pricing & 0% BYOK Markup Guarantee',
      url: `${SITE_SEARCH_ORIGIN}/pricing.md`,
      category: 'Pricing',
      summary:
        '$0.00/month platform fee with 0% BYOK markup (advance notice provided before any fee policy change), no credit card required, and self-hostable on Cloudflare Workers Free + Neon Postgres Free.',
      keywords: 'pricing free cost 0% markup byok zero card self host',
    },
    {
      title: 'Independent Ed25519 & C2SP Merkle Receipt Verifier',
      url: `${SITE_SEARCH_ORIGIN}/verify`,
      category: 'Security',
      summary:
        'Verify any Wireseal Ed25519 receipt signature, SHA-256 request/response digest, and 15-minute RFC 6962 C2SP Merkle log checkpoint in the browser or offline via npx wireseal-verify.',
      keywords:
        'verify receipt ed25519 signature merkle c2sp jwks cryptographic proof quantization audit',
    },
    {
      title: 'Live Free-AI Telemetry Observatory',
      url: `${SITE_SEARCH_ORIGIN}/observatory`,
      category: 'Observatory',
      summary:
        'Live free-AI speed, uptime, p50 TTFT, and 429 reliability leaderboard powered by real gateway telemetry across zero-card providers.',
      keywords:
        'observatory live latency ttft uptime 429 reliability leaderboard benchmark speed',
    },
    {
      title: 'The Kyoto Test — Streaming UTF-8 & SSE Tool-Call Decoder Lab',
      url: `${SITE_SEARCH_ORIGIN}/kyoto`,
      category: 'Testing Lab',
      summary:
        'Replay interleaved parallel SSE tool calls (京都 and Zürich) one UTF-8 byte at a time, isolate first-frame HTTP 429 keepalive errors, and download the Apache-2.0 kyoto.json fixture for offline decoder testing.',
      keywords:
        'kyoto test sse server sent events utf-8 utf8 streaming tool calls decoder fixture apache-2.0 crlf 429 keepalive 京都 zürich zurich',
    },
    {
      title: 'Connect IDEs, Coding Agents & MCP Clients',
      url: `${SITE_SEARCH_ORIGIN}/connect`,
      category: 'Integration',
      summary:
        '1-command setup (npx wireseal-verify init) and copy-paste configs for Claude Code, OpenCode, Cursor, Cline, Roo Code, Codex CLI, Windsurf, Zed, Continue, Aider, Open WebUI, Vercel AI SDK, and Official MCP Registry (dev.wireseal/gateway).',
      keywords:
        'connect ide claude code cursor cline roo code opencode codex windsurf zed continue aider open webui mcp server setup',
    },
  ];

  for (const hub of MULTIMODAL_HUB_LIST) {
    docs.push({
      title: hub.headline,
      url: `${SITE_SEARCH_ORIGIN}/${hub.slug}`,
      category: 'Multimodal Hub',
      summary: hub.metaDescription,
      keywords: `${hub.shortTitle} ${hub.slug} ${hub.endpointLabel} ${hub.keywords.join(' ')}`,
    });
  }

  for (const hub of MODEL_FAMILY_HUBS) {
    docs.push({
      title: hub.headline,
      url: `${SITE_SEARCH_ORIGIN}/free/${hub.family}`,
      category: 'Model Family',
      summary: hub.metaDescription,
      keywords: `${hub.shortTitle} ${hub.family} ${hub.familyLabel} ${hub.keywords.join(' ')}`,
    });
  }

  for (const comp of ALL_COMPARE_PAGES) {
    docs.push({
      title: comp.headline,
      url: `${SITE_SEARCH_ORIGIN}/compare/${comp.slug}`,
      category: 'Comparison',
      summary: comp.verdictSummary,
      keywords: `${comp.competitor} ${comp.slug} ${comp.targetKeywords.join(' ')}`,
    });
  }

  for (const guide of ALL_GUIDE_PAGES) {
    docs.push({
      title: guide.headline,
      url: `${SITE_SEARCH_ORIGIN}/guides/${guide.slug}`,
      category: 'Guide',
      summary: guide.metaDescription,
      keywords: `${guide.shortTitle} ${guide.slug} ${guide.targetKeywords.join(' ')}`,
    });
  }

  for (const provider of PROVIDER_LIST) {
    docs.push({
      title: `${provider.name} Free AI API via Wireseal`,
      url: `${SITE_SEARCH_ORIGIN}/providers/${provider.id}`,
      category: 'Provider',
      summary: `${provider.name} (${provider.privacyPolicy}, reset: ${provider.resetSchedule}). Free limits: ${provider.freeLimits}`,
      keywords: `${provider.id} ${provider.name} ${provider.privacyPolicy} ${provider.oauthSupported ? 'oauth 1-click' : 'byok'} free limits`,
    });
  }

  for (const model of ALL_MODELS) {
    const providers = Array.from(new Set(model.routes.map((r) => r.provider))).join(', ');
    const allZdr = model.routes.length > 0 && model.routes.every((r) => r.privacyPolicy === 'zdr');
    const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
    const privacyLabel = allZdr
      ? 'zdr (all routes)'
      : hasZdr
        ? 'zdr-capable (use :zdr for fail-closed)'
        : model.privacyPolicy;
    docs.push({
      title: `${model.name} (${model.id}) — Free Verified LLM`,
      url: `${SITE_SEARCH_ORIGIN}${getModelPageHref(model.id)}`,
      category: 'LLM Model',
      summary: `${model.description} Context: ${model.contextLength.toLocaleString('en-US')} tokens, ~${model.typicalTokPerSec} tok/s, privacy: ${privacyLabel}, providers: ${providers}.`,
      keywords: `${model.id} ${model.name} ${model.category} ${privacyLabel} ${providers} ${model.license}`,
    });
  }

  for (const media of MEDIA_MODELS) {
    const providers = Array.from(new Set(media.routes.map((r) => r.provider))).join(', ');
    docs.push({
      title: `${media.name} (${media.id}) — Free ${media.modality} Model`,
      url: `${SITE_SEARCH_ORIGIN}${getModelPageHref(media.id)}`,
      category: `Model (${media.modality})`,
      summary: `${media.description} Endpoint: ${media.endpoint}, spec: ${media.specLabel}, privacy: ${media.privacyPolicy}, providers: ${providers}.`,
      keywords: `${media.id} ${media.name} ${media.modality} ${media.endpoint} ${media.privacyPolicy} ${providers}`,
    });
  }

  return docs;
}

export const SITE_SEARCH_CORPUS: readonly SearchDoc[] = buildSearchCorpus();

function scoreDoc(doc: SearchDoc, terms: readonly string[]): number {
  if (terms.length === 0) return 1;
  const titleL = doc.title.toLowerCase();
  const urlL = doc.url.toLowerCase();
  const kwL = doc.keywords.toLowerCase();
  const sumL = doc.summary.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (titleL.includes(term)) score += 6;
    if (urlL.includes(term)) score += 4;
    if (kwL.includes(term)) score += 3;
    if (sumL.includes(term)) score += 2;
  }
  return score;
}

export type ScoredSearchDoc = SearchDoc & { readonly score: number };

export const MAX_SEARCH_QUERY_CHARS = 500;
export const MAX_SEARCH_TERMS = 24;

// eslint-disable-next-line no-control-regex
const ASCII_CONTROL_CHARS_RE = /[\x00-\x1F\x7F]/g;

export function sanitizeSearchQuery(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(ASCII_CONTROL_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SEARCH_QUERY_CHARS)
    .trim();
}

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

export function extractSearchTerms(rawQuery: string): string[] {
  const query = sanitizeSearchQuery(rawQuery).toLowerCase();
  const matches = query.match(/[\p{L}\p{N}._:/-]+/gu) ?? [];
  const terms = matches
    .map((t) => t.replace(/^[._:/-]+|[._:/-]+$/g, '').trim())
    .filter((t) => t.length >= 2 || (t.length === 1 && CJK_CHAR_RE.test(t)));
  return Array.from(new Set(terms)).slice(0, MAX_SEARCH_TERMS);
}

export function runSiteSearch(rawQuery: string, limit = 8): ScoredSearchDoc[] {
  const safeLimit = Number.isFinite(limit) ? Math.min(20, Math.max(1, Math.floor(limit))) : 8;
  const cleaned = sanitizeSearchQuery(rawQuery);
  const terms = extractSearchTerms(cleaned);

  if (cleaned.length > 0 && terms.length === 0) {
    return [];
  }

  const scored = SITE_SEARCH_CORPUS.map((doc) => ({
    ...doc,
    score: scoreDoc(doc, terms),
  }))
    .filter((item) => (terms.length === 0 ? true : item.score > 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, safeLimit);

  if (scored.length === 0) {
    return SITE_SEARCH_CORPUS.slice(0, Math.min(safeLimit, 6)).map((doc) => ({
      ...doc,
      score: 0.5,
    }));
  }

  const maxScore = Math.max(1, scored[0]?.score ?? 1);
  return scored.map((item) => ({
    ...item,
    score: Number((item.score / maxScore).toFixed(2)),
  }));
}
