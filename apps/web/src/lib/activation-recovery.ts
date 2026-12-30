// SPDX-License-Identifier: AGPL-3.0-only
import { gatewayRetrySeconds } from './gateway-test';
import { formatMessage, type Messages } from './i18n';

export function activationRecovery(
  extras: Messages['extras'],
  response: Response,
  code: unknown,
  retryAfter?: unknown,
): string | undefined {
  if (response.status === 504) return extras.connect.testTimeout;
  const copy = extras.recovery;
  if (response.status === 429) {
    const seconds = gatewayRetrySeconds(response.headers, retryAfter);
    return seconds ? formatMessage(copy.delay, { seconds }) : copy.limited;
  }
  switch (code) {
    case 'no_connected_providers':
      return response.status === 422 ? copy.zdr : copy.credential;
    case 'zdr_route_unavailable':
      return copy.zdr;
    case 'user_credential_required':
    case 'missing_provider_credential':
      return copy.credential;
    case 'quota_coordinator_unavailable':
      return copy.quota;
    case 'invalid_tool_arguments':
      return copy.tools;
    default:
      return undefined;
  }
}
