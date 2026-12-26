// SPDX-License-Identifier: AGPL-3.0-only
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { ALL_COMPARE_PAGES } from '@/app/compare/compare-catalog';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { appUrl } = await resolvePublicPortalUrls();

  const lines = [
    '# Wireseal — Developer Setup & Error-Rescue Guides (llms.txt)',
    '',
    '> Step-by-step zero-card free AI setup guides for coding IDEs, CLI agents, TypeScript & Python frameworks, fail-closed ZDR routing, and HTTP 429 quota rescue.',
    '',
    '## Index & Interactive Tools',
    `- [All Developer Guides](${appUrl}/guides): ${ALL_GUIDE_PAGES.length} copy-paste IDE, SDK, and error-rescue guides.`,
    `- [Interactive Connect Wizard](${appUrl}/connect): 1-command CLI setup and copy-paste client configs.`,
    `- [Root Wireseal AI Index](${appUrl}/llms.txt): Main site index and machine-readable specifications.`,
    '',
    '## Step-by-Step Setup & Error-Rescue Guides',
    ...ALL_GUIDE_PAGES.map(
      (g) =>
        `- [${g.title}](${appUrl}/guides/${g.slug}): ${g.metaDescription} (Markdown twin: ${appUrl}/guides/${g.slug}.md)`,
    ),
    '',
    '## Head-to-Head AI Gateway Comparisons',
    ...ALL_COMPARE_PAGES.map(
      (c) =>
        `- [${c.title}](${appUrl}/compare/${c.slug}): ${c.verdictSummary} (Markdown twin: ${appUrl}/compare/${c.slug}.md)`,
    ),
    '',
  ];

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
