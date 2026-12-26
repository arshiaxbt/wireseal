// SPDX-License-Identifier: AGPL-3.0-only
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { BUILD_UPDATED_ISO_FULL } from '@/lib/seo-constants';

export const dynamic = 'force-dynamic';

const SCHEMA_LAST_MODIFIED = BUILD_UPDATED_ISO_FULL;

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export async function GET() {
  const { appUrl } = await resolvePublicPortalUrls();

  const feeds: ReadonlyArray<{ readonly loc: string; readonly type: string }> = [
    { loc: `${appUrl}/.well-known/ard.json`, type: 'DataCatalog' },
    { loc: `${appUrl}/.well-known/ai-catalog.json`, type: 'DataCatalog' },
    { loc: `${appUrl}/openapi.json`, type: 'WebAPI' },
    { loc: `${appUrl}/.well-known/mcp/server-card.json`, type: 'SoftwareApplication' },
    { loc: `${appUrl}/.well-known/agent-card.json`, type: 'SoftwareApplication' },
    { loc: `${appUrl}/ask`, type: 'SearchResultsPage' },
    { loc: `${appUrl}/models`, type: 'ItemList' },
    { loc: `${appUrl}/providers`, type: 'ItemList' },
    { loc: `${appUrl}/guides`, type: 'TechArticle' },
    { loc: `${appUrl}/compare`, type: 'TechArticle' },
  ];

  const urlNodes = feeds
    .map(
      (feed) => `  <url>
    <loc>${escapeXml(feed.loc)}</loc>
    <lastmod>${SCHEMA_LAST_MODIFIED}</lastmod>
    <sf:contentType>structuredData/schema.org</sf:contentType>
    <sf:type>${escapeXml(feed.type)}</sf:type>
  </url>`,
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:sf="http://schema.org/schemas/schemafeed/0.1">
${urlNodes}
</urlset>
`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
