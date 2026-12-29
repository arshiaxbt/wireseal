// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS } from '@wireseal/shared/models';
import { getModelPageHref } from '@/lib/model-slugs';

export interface LandingFlagship {
  readonly id: string;
  readonly name: string;
  readonly href: string;
}

// Keep the full eligible order so the browser can fill gaps after a live
// availability refresh. Routing and quota metadata stay on the server.
export const LANDING_FLAGSHIPS: readonly LandingFlagship[] = ALL_MODELS
  .filter(model => model.isFlagship && model.routes.some(route => route.complianceGate !== 'data-sale-optin'))
  .sort((a, b) => a.popularityRank - b.popularityRank)
  .map(({ id, name }) => ({ id, name, href: getModelPageHref(id) }));
