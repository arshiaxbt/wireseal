// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, getModelById, type WiresealModel } from '@wireseal/shared/models';
import { isModelAllowedForApiKeyMetadata, type ApiKeyMetadata } from '@wireseal/db';

const REASONING_HINT_RE = /\b(?:reasoning|thinking|think)\b/i;

export function isNonReasoningPingModel(
  model: Pick<WiresealModel, 'id' | 'name' | 'category' | 'description'>,
): boolean {
  if (model.category === 'reasoning') return false;
  return !REASONING_HINT_RE.test(`${model.id} ${model.name} ${model.description}`);
}

export function selectCompatiblePingModel(
  activeProviderIds: readonly string[],
  zdrOnly: boolean,
  scope: ApiKeyMetadata,
  excludeModelId?: string,
  catalog: readonly WiresealModel[] = ALL_MODELS,
): WiresealModel | undefined {
  const connectedSet = new Set(activeProviderIds);
  // Match gateway shorthand resolution. Wildcards and semantic aliases retain their meaning.
  const allowedModels = scope.allowedModels?.map((id) => getModelById(id)?.id ?? id);
  const metadata = allowedModels ? { ...scope, allowedModels } : scope;
  const eligible = catalog.filter(
    (m) =>
      m.id !== excludeModelId &&
      isModelAllowedForApiKeyMetadata(metadata, m.id, {
        isZdr: m.routes.some((r) => r.privacyPolicy === 'zdr'),
        category: m.category,
        isFlagship: m.isFlagship === true,
        isSubagent: m.isSubagent === true,
      }) &&
      m.routes.some(
        (r) => connectedSet.has(r.provider) && (!zdrOnly || r.privacyPolicy === 'zdr'),
      ),
  );
  // Prefer fast non-reasoning models first so short first-request checks do not exhaust
  // output budgets on hidden reasoning tokens before emitting visible content.
  return (
    eligible.find((m) => m.category === 'fast' && isNonReasoningPingModel(m)) ??
    eligible.find((m) => isNonReasoningPingModel(m)) ??
    eligible.find((m) => m.category === 'fast') ??
    eligible.find((m) => m.category !== 'reasoning') ??
    eligible[0]
  );
}
