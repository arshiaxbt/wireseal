// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { ModelsCatalogView } from './models-page-content';

export const revalidate = 60;

const MODELS_TOTAL_COUNT = ALL_MODELS.length + MEDIA_MODELS.length;
const MODELS_ZDR_PROVIDER_COUNT = PROVIDER_LIST.filter((p) => p.privacyPolicy === 'zdr').length;

const MODELS_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
        { '@type': 'ListItem', position: 2, name: 'Models', item: 'https://wireseal.dev/models' },
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How many verified free AI models are available on Wireseal?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Wireseal currently indexes ${MODELS_TOTAL_COUNT} live-verified models (${ALL_MODELS.length} language models and ${MEDIA_MODELS.length} multimodal and calibrated decision models, including ${DECISION_MODELS.length} Decision models) across ${PROVIDER_LIST.length} strictly recurring $0.00 zero-card providers.`,
          },
        },
        {
          '@type': 'Question',
          name: 'Which free models work without creating an upstream API key?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Models routed through Wireseal's ${ZERO_SIGNUP_CLOUD_PROVIDER_IDS.length} default-on zero-signup remote cloud pools (${ZERO_SIGNUP_CLOUD_PROVIDER_IDS.join(', ')}) work without upstream signup (non-ZDR, auto-blocked under :zdr). For higher daily quotas and strict Zero Data Retention, connect free 1-Click OAuth or BYOK keys in /keys at 0% markup.`,
          },
        },
        {
          '@type': 'Question',
          name: 'How can I filter for Zero Data Retention (ZDR) free models?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Enable the ZDR filter on /models or append :zdr to any model slug. Wireseal verifies ${MODELS_ZDR_PROVIDER_COUNT} ZDR zero-card providers and fails closed with HTTP 422 (zdr_route_unavailable) rather than silently routing private prompts to non-ZDR training pools.`,
          },
        },
      ],
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = buildLocalizedRouteMetadata('/models', 'en');

export default async function ModelsPage() {
  const initialSlimDirectory = toSlimDirectoryPayload(await getWiresealDirectoryData());
  return <ModelsCatalogView initialSlimDirectory={initialSlimDirectory} jsonLd={MODELS_JSON_LD} />;
}
