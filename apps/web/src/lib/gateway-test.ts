// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Delay seconds from the HTTP header, or the gateway's JSON fallback. */
export function gatewayRetrySeconds(headers: Headers, fallback?: unknown): number | undefined {
  const hint = headers.get('retry-after')?.trim() ?? '';
  const seconds = /^\d+$/.test(hint) ? Number(hint)
    : hint.endsWith(' GMT') ? Math.ceil((Date.parse(hint) - Date.now()) / 1000)
    : undefined;
  if (seconds !== undefined && Number.isSafeInteger(seconds) && seconds >= 0) return seconds;
  return typeof fallback === 'number' && Number.isSafeInteger(fallback) && fallback >= 0 ? fallback : undefined;
}

function setupCode(code: unknown) {
  switch (code) {
    case 'quota_coordinator_unavailable':
    case 'user_credential_required':
    case 'missing_provider_credential':
    case 'zdr_route_unavailable':
    case 'silent_swap':
    case 'invalid_tool_arguments':
      return code;
    case 'parallel_tool_calls_not_allowed':
    case 'upstream_forged_tool_call_blocked':
      return 'invalid_tool_arguments';
    default:
      return undefined;
  }
}

/** Both setup surfaces send a short text-only, non-streaming chat request. */
export function parseGatewayTestReply(value: unknown, headers?: Headers) {
  const toolSafety = headers?.get(WIRESEAL_HEADERS.TOOL_SAFETY);
  const persistence = headers?.get(WIRESEAL_HEADERS.RECEIPT_PERSISTENCE);
  const body = record(value) ? value : {};
  const rawError = body.error;
  const message = typeof rawError === 'string' ? rawError
    : record(rawError) && typeof rawError.message === 'string' ? rawError.message : undefined;
  const code = headers?.get(WIRESEAL_HEADERS.SILENT_SWAP)?.toLowerCase() === 'true' ? 'silent_swap'
    : toolSafety === 'malformed-json' || toolSafety === 'blocked-undeclared' ? 'invalid_tool_arguments'
    : setupCode(record(rawError) ? rawError.code : undefined);
  const retryAfter = record(rawError) ? rawError.retry_after : undefined;
  const failed = !!code || body.type === 'error' || body.type === 'response.failed' ||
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
    lookupId: persistence === 'failed' || persistence === 'skipped' ? null
      : headers?.get(WIRESEAL_HEADERS.RECEIPT_ID) || null,
    hasEmptyChoice,
    error: failed ? { message, code, retryAfter } : undefined,
  };
}
