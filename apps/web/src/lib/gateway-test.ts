// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS, getModelById, type WiresealModel } from '@wireseal/shared/models';
import { isModelAllowedForApiKeyMetadata, type ApiKeyMetadata } from '@wireseal/db';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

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

/** Both setup surfaces send a short text-only, non-streaming chat request. */
export function parseGatewayTestReply(value: unknown) {
  const body = record(value) ? value : {};
  const rawError = body.error;
  const message = typeof rawError === 'string' ? rawError
    : record(rawError) && typeof rawError.message === 'string' ? rawError.message : undefined;
  const code = record(rawError) && typeof rawError.code === 'string' ? rawError.code : undefined;
  const failed = body.type === 'error' || body.type === 'response.failed' ||
    (record(rawError) ? Object.values(rawError).some(Boolean) : Boolean(rawError));
  const choice: unknown = Array.isArray(body.choices) ? body.choices[0] : null;
  const rawContent = record(choice) && record(choice.message) ? choice.message.content : null;
  const text = typeof rawContent === 'string'
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent
          .filter(
            (part): part is Record<string, unknown> =>
              record(part) && part.type === 'text' && typeof part.text === 'string',
          )
          .map((part) => part.text)
          .join('')
      : null;
  const trimmed = typeof text === 'string' ? text.trim() : '';
  const hasEmptyChoice = !failed && record(choice) && record(choice.message) && !trimmed;
  return {
    content: !failed && trimmed ? text : null,
    hasEmptyChoice,
    error: failed ? { message, code } : undefined,
  };
}
