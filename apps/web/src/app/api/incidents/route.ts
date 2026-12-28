// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import type { IncidentRecord, QuantizationSummary } from '@wireseal/shared';
import {
  cloneMutableCachedResponse,
  getEdgeCache,
  putEdgeCacheAsync,
} from '@/lib/edge-cache';
import { getPublicAppUrl } from '@/lib/utils';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildIncidentsRss(
  incidents: readonly IncidentRecord[],
  generatedAt: string,
): string {
  const appUrl = getPublicAppUrl();
  const pubDate = new Date(generatedAt).toUTCString();

  const itemsXml =
    incidents.length === 0
      ? `    <item>
      <title>All Clear — 0 Silent Swaps or Forged Tool Calls (24h)</title>
      <link>${escapeXml(`${appUrl}/verify`)}</link>
      <guid isPermaLink="false">wireseal-clear-${escapeXml(generatedAt.slice(0, 10))}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <description>0 silent model swaps, 0 forged undeclared tool calls, and 0 quarantine events detected across Wireseal verified free endpoints.</description>
    </item>`
      : incidents
          .map((inc) => {
            const link = inc.receiptId
              ? `${appUrl}/verify?receipt=${encodeURIComponent(inc.receiptId)}`
              : `${appUrl}/verify`;
            const itemDate = new Date(inc.createdAt).toUTCString();
            const title = `[${inc.type}] ${inc.modelId} (${inc.provider})`;
            return `    <item>
      <title>${escapeXml(title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="false">${escapeXml(inc.id)}</guid>
      <pubDate>${escapeXml(itemDate)}</pubDate>
      <description>${escapeXml(inc.detail)}</description>
    </item>`;
          })
          .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Wireseal Cryptographic Drift &amp; Tool-Hijack Radar</title>
    <link>${escapeXml(`${appUrl}/verify`)}</link>
    <atom:link href="${escapeXml(`${appUrl}/api/incidents?format=rss`)}" rel="self" type="application/rss+xml" />
    <description>Real-time cryptographic incident feed tracking silent model swaps, blocked undeclared tool calls, and drift quarantines.</description>
    <lastBuildDate>${escapeXml(pubDate)}</lastBuildDate>
${itemsXml}
  </channel>
</rss>
`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get('format')?.trim().toLowerCase() === 'rss' ? 'rss' : 'json';
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, limitRaw) : 50;

  const canonicalUrl = new URL('/api/incidents', url.origin);
  canonicalUrl.searchParams.set('format', format);
  canonicalUrl.searchParams.set('limit', String(limit));

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(canonicalUrl.toString(), { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return cloneMutableCachedResponse(cached);
    }
  }

  const directory = await getWiresealDirectoryData();
  const incidents = directory.incidents.slice(0, limit);

  if (format === 'rss') {
    const xml = buildIncidentsRss(incidents, directory.generatedAt);
    const rssResponse = new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=15, s-maxage=30, stale-while-revalidate=60',
      },
    });
    if (edgeCache) {
      await putEdgeCacheAsync(edgeCache, cacheKey, rssResponse.clone());
    }
    return rssResponse;
  }

  const quantization: Record<string, QuantizationSummary> = {};
  for (const entry of directory.models) {
    if (entry.quantization) {
      quantization[entry.model.id] = entry.quantization;
    }
  }

  const jsonResponse = NextResponse.json(
    {
      generatedAt: directory.generatedAt,
      source: directory.source,
      incidentsLoaded: directory.incidentsLoaded ?? false,
      count: incidents.length,
      incidents,
      quantization,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=15, s-maxage=15, stale-while-revalidate=60',
      },
    },
  );
  if (edgeCache) {
    await putEdgeCacheAsync(edgeCache, cacheKey, jsonResponse.clone());
  }
  return jsonResponse;
}
