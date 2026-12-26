// SPDX-License-Identifier: AGPL-3.0-only
import { ACCOUNT_HELP, CATALOG_SUMMARY, EXHAUSTION_HELP, ROUTING_HELP } from '@wireseal/shared/discovery';
import { ALL_MODELS, SEMANTIC_ALIASES } from '@wireseal/shared/models';
import { MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES } from '@wireseal/shared/media-models';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { getModelPageHref } from '@/lib/model-slugs';

export const dynamic = 'force-dynamic';

function formatPrivacyLabel(model: (typeof ALL_MODELS)[number]): string {
  const allZdr = model.routes.length > 0 && model.routes.every((r) => r.privacyPolicy === 'zdr');
  if (allZdr) return 'ZDR (all routes)';
  const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
  if (hasZdr) return 'ZDR-capable (use :zdr)';
  return model.privacyPolicy.toUpperCase();
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();

  const lines = [
    '# Wireseal — Verified Free AI Models (llms.txt)',
    '',
    '> Live catalog of verified zero-card $0.00 recurring LLMs, Calibrated Decision models, and Multimodal models routed by Wireseal with Ed25519 receipts.',
    '',
    `- ${CATALOG_SUMMARY} ${ACCOUNT_HELP}`,
    `- ${ROUTING_HELP} ${EXHAUSTION_HELP}`,
    '',
    '## Discovery & Live JSON',
    `- [Interactive Model Directory](${appUrl}/models): Filter by ZDR, 1-Click OAuth, context window, and modality.`,
    `- [Live Public Models JSON](${apiBase}/v1/models?include_media=true): Zero-auth OpenAI-compatible model listing.`,
    `- [Root Wireseal AI Index](${appUrl}/llms.txt): Complete site overview, guides, and API specifications.`,
    '',
    '## Semantic Aliases',
    ...SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\`: ${a.description}`,
    ),
    ...MEDIA_SEMANTIC_ALIASES.map(
      (a) => `- \`${a.id}\` -> \`${a.targetModelId}\`: ${a.description}`,
    ),
    '',
    '## Verified LLMs',
    ...ALL_MODELS.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.bestFor} · ${Math.round(m.contextLength / 1000)}K ctx · ~${m.typicalTokPerSec} tok/s · ${formatPrivacyLabel(m)} · providers: ${m.routes.map((r) => r.provider).join(', ')}.`,
    ),
    '',
    '## Verified Multimodal & Calibrated Decision Models',
    ...MEDIA_MODELS.map(
      (m) =>
        `- [${m.name} (\`${m.id}\`)](${appUrl}${getModelPageHref(m.id)}): ${m.modality} via \`POST ${m.endpoint}\` · ${m.specLabel} · ${m.privacyPolicy.toUpperCase()} · providers: ${m.routes.map((r) => r.provider).join(', ')}.`,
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
