// SPDX-License-Identifier: AGPL-3.0-only
import { resolveMediaModelOrAlias } from '@wireseal/shared/media-models';
import { parseModelSlugModifiers } from '@wireseal/shared/models';
import { formatMessage } from './i18n';

/** A chat test can confirm the key, never the selected media endpoint. */
export function mediaActivationTest(model: string | null, strict: boolean, template: string) {
  if (!model || model.includes(',')) return null;
  const { baseModelId, raw, modifiers } = parseModelSlugModifiers(model);
  const target = resolveMediaModelOrAlias(baseModelId)?.model;
  if (!target) return null;
  const suffix = raw.slice(baseModelId.length).replace(/:never-stop(?=:|$)/gi, '');
  const testModel = 'wireseal/never-stop' + (strict && !modifiers.zdr ? ':zdr' : '') + suffix;
  return { testModel, note: formatMessage(template, {
    model: `\u2066${target.id}\u2069`,
    endpoint: `\u2066POST ${target.endpoint}\u2069`,
    testModel: `\u2066${testModel}\u2069`,
  }) };
}
