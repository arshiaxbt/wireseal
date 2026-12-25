// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse, type NextRequest } from 'next/server';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getModelPageHref } from '@/lib/model-slugs';
import { ALL_COMPARE_PAGES } from '../../compare/compare-catalog';
import { ALL_GUIDE_PAGES } from '../../guides/guides-catalog';
import { MULTIMODAL_HUB_LIST } from '../../free/modality-hub';
import { MODEL_FAMILY_HUBS } from '../../free/family-catalog';

interface SearchDoc {
  readonly title: string;
  readonly url: string;
  readonly category: string;
  readonly summary: string;
  readonly keywords: string;
}

const APP_ORIGIN = 'https://wireseal.dev';

function buildSearchCorpus(): readonly SearchDoc[] {
  const docs: SearchDoc[] = [
    {
      title: 'Wireseal — Open-Source Verified Free AI API Gateway',
      url: `${APP_ORIGIN}/`,
      category: 'Overview',
      summary:
        'Unified OpenAI, Anthropic (/v1/messages), Responses, Calibrated Decisions (/v1/decisions), and Streamable HTTP MCP gateway across recurring zero-card free providers with 0% BYOK markup, Ed25519 receipts, and RFC 6962 C2SP Merkle transparency logs.',
      keywords: 'wireseal free ai api gateway openai anthropic mcp ed25519 merkle zdr redact compact cache online never-stop byok 0% markup',
    },
    {
      title: 'Wireseal API & Developer Portal (OpenAPI 3.1, MCP, SDKs)',
      url: `${APP_ORIGIN}/developers`,
      category: 'Docs',
      summary: 'Base URLs (https://api.wireseal.dev/v1, /v1/messages, /v1/responses, /v1/decisions, /mcp), authentication headers, Scoped Virtual Keys, RFC RateLimit-* headers, RFC 8594 90-day sunset policy, and official Apache-2.0 SDKs (@wireseal/sdk, wireseal-verify, wireseal on PyPI).',
      keywords: 'developers api docs openapi json sdk npm pypi mcp streamable http rate limit auth bearer x-api-key curl',
    },
    {
      title: 'Free AI APIs — Zero-Card Recurring Providers',
      url: `${APP_ORIGIN}/free-ai-api`,
      category: 'Catalog',
      summary:
        'Directory of recurring $0.00 zero-credit-card AI providers split across Zero-Signup Pools, 1-Click OAuth (OpenRouter, BazaarLink, OrcaRouter, Kilo Gateway, Cloudflare Workers AI, Kado), ZDR Cloud BYOK, and Opt-In Non-ZDR pools.',
      keywords: 'best free ai api zero credit card recurring providers oauth byok zdr no card free llm api',
    },
    {
      title: `AI Gateway Comparisons (${ALL_COMPARE_PAGES.length} Head-to-Head Reviews) — Wireseal vs OpenRouter, LiteLLM, Cloudflare, Vercel, Helicone & More`,
      url: `${APP_ORIGIN}/compare`,
      category: 'Comparison',
      summary:
        'Side-by-side comparisons of Wireseal against OpenRouter, LiteLLM, Requesty, Portkey, Cloudflare AI Gateway, Vercel AI Gateway, Helicone, Kilo Gateway, One API / New API, and Bifrost across BYOK markup (0% forever), zero-card free-tier stacking, Ed25519 cryptographic receipts, fail-closed :zdr, and RAM-only :redact secret scrubbing.',
      keywords: 'compare openrouter litellm requesty portkey cloudflare ai gateway vercel ai gateway helicone kilo gateway one api new api bifrost alternative byok fee markup comparison benchmark',
    },
    {
      title: `Wireseal Setup & Error-Rescue Guides (${ALL_GUIDE_PAGES.length} Guides)`,
      url: `${APP_ORIGIN}/guides`,
      category: 'Guide',
      summary:
        'Copy-paste setup guides for Claude Code, Cursor, Cline, OpenCode, Aider, Codex CLI, Windsurf, Continue.dev, Open WebUI, LibreChat, Vercel AI SDK, LangChain, and Zero-Data-Retention routing, plus error-rescue playbooks for OpenAI 429 insufficient_quota and OpenRouter 50 requests/day limits.',
      keywords: 'guides setup claude code cursor cline opencode aider codex cli windsurf continue open webui librechat vercel ai sdk langchain zdr openai 429 insufficient_quota openrouter 50 rpd',
    },
    {
      title: 'About Wireseal — Open-Core Architecture & Licensing',
      url: `${APP_ORIGIN}/about`,
      category: 'About',
      summary: 'Why Wireseal exists, Zero-Operator-AI-Spend architecture, 0% BYOK markup guarantee, independent Ed25519 + RFC 6962 C2SP Merkle verification, and AGPL-3.0 server + Apache-2.0 SDK/CLI hybrid licensing.',
      keywords: 'about wireseal open source agpl apache license architecture zero operator spend transparency',
    },
    {
      title: 'Contact & Technical Support — Wireseal',
      url: `${APP_ORIGIN}/contact`,
      category: 'Support',
      summary: 'Direct technical support via support@wireseal.dev, GitHub Issues & Discussions (github.com/arshiaxbt/wireseal), private GitHub Security Advisories, and live status updates (@Wireseal).',
      keywords: 'contact support email github issues discussions security advisory x twitter',
    },
    {
      title: 'Wireseal Pricing & 0% BYOK Markup Guarantee',
      url: `${APP_ORIGIN}/pricing.md`,
      category: 'Pricing',
      summary: '$0.00/month platform fee, 0% BYOK markup forever, no credit card required, and self-hostable on Cloudflare Workers Free + Neon Postgres Free.',
      keywords: 'pricing free cost 0% markup byok zero card self host',
    },
    {
      title: 'Independent Ed25519 & C2SP Merkle Receipt Verifier',
      url: `${APP_ORIGIN}/verify`,
      category: 'Security',
      summary: 'Verify any Wireseal Ed25519 receipt signature, SHA-256 request/response digest, and 15-minute RFC 6962 C2SP Merkle log checkpoint in the browser or offline via npx wireseal-verify.',
      keywords: 'verify receipt ed25519 signature merkle c2sp jwks cryptographic proof quantization audit',
    },
    {
      title: 'Live Free-AI Telemetry Observatory',
      url: `${APP_ORIGIN}/observatory`,
      category: 'Observatory',
      summary:
        'Live free-AI speed, uptime, p50 TTFT, and 429 reliability leaderboard powered by real gateway telemetry across zero-card providers.',
      keywords: 'observatory live latency ttft uptime 429 reliability leaderboard benchmark speed',
    },
    {
      title: 'Connect IDEs, Coding Agents & MCP Clients',
      url: `${APP_ORIGIN}/connect`,
      category: 'Integration',
      summary: '1-command setup (npx wireseal-verify init) and copy-paste configs for Claude Code, OpenCode, Cursor, Cline, Roo Code, Codex CLI, Windsurf, Zed, Continue, Aider, Open WebUI, Vercel AI SDK, and Official MCP Registry (dev.wireseal/gateway).',
      keywords: 'connect ide claude code cursor cline roo code opencode codex windsurf zed continue aider open webui mcp server setup',
    },
  ];

  for (const hub of MULTIMODAL_HUB_LIST) {
    docs.push({
      title: hub.headline,
      url: `${APP_ORIGIN}/${hub.slug}`,
      category: 'Multimodal Hub',
      summary: hub.metaDescription,
      keywords: `${hub.shortTitle} ${hub.slug} ${hub.endpointLabel} ${hub.keywords.join(' ')}`,
    });
  }

  for (const hub of MODEL_FAMILY_HUBS) {
    docs.push({
      title: hub.headline,
      url: `${APP_ORIGIN}/free/${hub.family}`,
      category: 'Model Family',
      summary: hub.metaDescription,
      keywords: `${hub.shortTitle} ${hub.family} ${hub.familyLabel} ${hub.keywords.join(' ')}`,
    });
  }

  for (const comp of ALL_COMPARE_PAGES) {
    docs.push({
      title: comp.headline,
      url: `${APP_ORIGIN}/compare/${comp.slug}`,
      category: 'Comparison',
      summary: comp.verdictSummary,
      keywords: `${comp.competitor} ${comp.slug} ${comp.targetKeywords.join(' ')}`,
    });
  }

  for (const guide of ALL_GUIDE_PAGES) {
    docs.push({
      title: guide.headline,
      url: `${APP_ORIGIN}/guides/${guide.slug}`,
      category: 'Guide',
      summary: guide.metaDescription,
      keywords: `${guide.shortTitle} ${guide.slug} ${guide.targetKeywords.join(' ')}`,
    });
  }

  for (const provider of PROVIDER_LIST) {
    docs.push({
      title: `${provider.name} Free AI API via Wireseal`,
      url: `${APP_ORIGIN}/providers/${provider.id}`,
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
      url: `${APP_ORIGIN}${getModelPageHref(model.id)}`,
      category: 'LLM Model',
      summary: `${model.description} Context: ${model.contextLength.toLocaleString('en-US')} tokens, ~${model.typicalTokPerSec} tok/s, privacy: ${privacyLabel}, providers: ${providers}.`,
      keywords: `${model.id} ${model.name} ${model.category} ${privacyLabel} ${providers} ${model.license}`,
    });
  }

  for (const media of MEDIA_MODELS) {
    const providers = Array.from(new Set(media.routes.map((r) => r.provider))).join(', ');
    docs.push({
      title: `${media.name} (${media.id}) — Free ${media.modality} Model`,
      url: `${APP_ORIGIN}${getModelPageHref(media.id)}`,
      category: `Model (${media.modality})`,
      summary: `${media.description} Endpoint: ${media.endpoint}, spec: ${media.specLabel}, privacy: ${media.privacyPolicy}, providers: ${providers}.`,
      keywords: `${media.id} ${media.name} ${media.modality} ${media.endpoint} ${media.privacyPolicy} ${providers}`,
    });
  }

  return docs;
}

const CORPUS = buildSearchCorpus();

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

function runSearch(rawQuery: string, limit: number): Array<SearchDoc & { readonly score: number }> {
  const query = rawQuery.trim().toLowerCase();
  const terms = query
    .split(/[^a-z0-9._:/-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const scored = CORPUS.map((doc) => ({
    ...doc,
    score: scoreDoc(doc, terms),
  }))
    .filter((item) => (terms.length === 0 ? true : item.score > 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  if (scored.length === 0) {
    return CORPUS.slice(0, Math.min(limit, 6)).map((doc) => ({ ...doc, score: 0.5 }));
  }

  const maxScore = Math.max(1, scored[0]?.score ?? 1);
  return scored.map((item) => ({
    ...item,
    score: Number((item.score / maxScore).toFixed(2)),
  }));
}

function formatMarkdownResults(query: string, results: ReadonlyArray<SearchDoc & { readonly score: number }>): string {
  const lines: string[] = [
    '---',
    'agent:',
    '  instructions: "Use this search API to find relevant content across wireseal.dev with keywords or natural-language queries. Results are returned in Markdown."',
    '  endpoint: "https://wireseal.dev/.well-known/search?q={query}"',
    '  method: "GET"',
    '  documentation: "https://wireseal.dev/developers"',
    '---',
    '',
    `# Wireseal Search Results${query ? ` for "${query}"` : ''}`,
    '',
    `Found ${results.length} matching resources across Wireseal (${ALL_MODELS.length + MEDIA_MODELS.length} verified models, ${PROVIDER_LIST.length} zero-card providers, docs, guides & comparisons).`,
    '',
  ];

  for (const item of results) {
    lines.push(`## [${item.title}](${item.url})`);
    lines.push(`- **URL:** ${item.url}`);
    lines.push(`- **Category:** ${item.category} · **Relevance:** ${item.score}`);
    lines.push('');
    lines.push(item.summary);
    lines.push('');
  }

  return `${lines.join('\n').trim()}\n`;
}

function prefersJsonSearchResponse(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const parts = acceptHeader.toLowerCase().split(',');
  let jsonQ = -1;
  let jsonIdx = -1;
  let mdQ = -1;
  let mdIdx = -1;
  let htmlQ = -1;
  let htmlIdx = -1;

  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i]?.trim();
    if (!raw) continue;
    const pieces = raw.split(';').map((s) => s.trim());
    const type = pieces[0] ?? '';
    let q = 1;
    for (const p of pieces.slice(1)) {
      if (p.startsWith('q=')) {
        const parsed = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (type === 'application/json' && q > jsonQ) {
      jsonQ = q;
      jsonIdx = i;
    } else if (type === 'text/markdown' && q > mdQ) {
      mdQ = q;
      mdIdx = i;
    } else if ((type === 'text/html' || type === 'application/xhtml+xml') && q > htmlQ) {
      htmlQ = q;
      htmlIdx = i;
    }
  }

  if (jsonQ <= 0) return false;
  if (mdQ > jsonQ || (mdQ === jsonQ && mdIdx >= 0 && mdIdx < jsonIdx)) return false;
  if (htmlQ > jsonQ || (htmlQ === jsonQ && htmlIdx >= 0 && htmlIdx < jsonIdx)) return false;
  return true;
}

function buildSearchResponse(request: NextRequest, rawQuery: string, rawLimit: string | null) {
  const parsedLimit = Number.parseInt(rawLimit ?? '8', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(20, Math.max(1, parsedLimit)) : 8;
  const results = runSearch(rawQuery, limit);

  if (prefersJsonSearchResponse(request.headers.get('accept'))) {
    return NextResponse.json(
      {
        query: rawQuery,
        endpoint: `${APP_ORIGIN}/.well-known/search?q={query}`,
        total_indexed: CORPUS.length,
        results,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, max-age=300',
          Vary: 'Accept',
          'Access-Control-Allow-Origin': '*',
          'X-Robots-Tag': 'noindex, follow',
        },
      },
    );
  }

  return new NextResponse(formatMarkdownResults(rawQuery, results), {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      Vary: 'Accept',
      'Access-Control-Allow-Origin': '*',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}

export function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get('q') ?? '';
  const limit = request.nextUrl.searchParams.get('limit');
  return buildSearchResponse(request, q, limit);
}

export async function POST(request: NextRequest) {
  let q = request.nextUrl.searchParams.get('q') ?? '';
  const ct = (request.headers.get('content-type') ?? '').toLowerCase();
  if (!q) {
    try {
      if (ct.includes('application/json')) {
        const body = (await request.json()) as { q?: unknown; query?: unknown };
        q = String(body.q ?? body.query ?? '');
      } else {
        q = await request.text();
      }
    } catch {
      q = '';
    }
  }
  return buildSearchResponse(request, q, request.nextUrl.searchParams.get('limit'));
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
    },
  });
}
