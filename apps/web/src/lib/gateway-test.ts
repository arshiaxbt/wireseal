// SPDX-License-Identifier: AGPL-3.0-only

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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
