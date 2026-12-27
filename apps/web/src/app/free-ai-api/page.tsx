// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { FreeAiApiPageContent } from './free-ai-api-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = {
  ...buildLocalizedRouteMetadata('/free-ai-api', 'en'),
  keywords: [
    'best free AI APIs',
    'free LLM API no credit card',
    'zero-card AI API providers',
    'free OpenAI compatible API',
    'free Anthropic API gateway',
    'Zero Data Retention free LLM API',
  ],
};

export default function FreeAiApiPillarPage() {
  return <FreeAiApiPageContent locale="en" />;
}
