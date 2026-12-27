// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { formatMessage } from './index';
import { getServerPagesCopy } from './pages';
import { SUPPORTED_LOCALES, type Locale } from './types';
import {
  buildLocalizedAlternates,
  LOCALE_OG_CODES,
  localizePath,
  type LocalizedRoute,
} from './routing';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

export function buildLocalizedRouteMetadata(
  route: LocalizedRoute,
  locale: Locale,
): Metadata {
  const rawCopy = getServerPagesCopy(locale).meta[route] ?? getServerPagesCopy('en').meta[route];
  const title = formatMessage(rawCopy.title, {
    models: TOTAL_MODELS,
    providers: PROVIDER_COUNT,
  });
  const description = formatMessage(rawCopy.description, {
    models: TOTAL_MODELS,
    providers: PROVIDER_COUNT,
  });
  const ogAlt = formatMessage(rawCopy.ogAlt, {
    models: TOTAL_MODELS,
    providers: PROVIDER_COUNT,
  });

  const canonicalPath = localizePath(route, locale);
  const fullTitle = rawCopy.absoluteTitle ? title : `${title} · Wireseal`;
  const alternateOgLocales = SUPPORTED_LOCALES.filter((l) => l !== locale).map(
    (l) => LOCALE_OG_CODES[l],
  );

  return {
    title: rawCopy.absoluteTitle ? { absolute: title } : title,
    description,
    alternates: buildLocalizedAlternates(route, locale),
    openGraph: {
      type: 'website',
      url: canonicalPath,
      siteName: 'Wireseal',
      locale: LOCALE_OG_CODES[locale],
      alternateLocale: alternateOgLocales,
      title: fullTitle,
      description,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: ogAlt,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@Wireseal',
      creator: '@Wireseal',
      title: fullTitle,
      description,
      images: [OG_IMAGE_URL],
    },
  };
}
