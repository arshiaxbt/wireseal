// SPDX-License-Identifier: AGPL-3.0-only
import { gatewayRetrySeconds } from './gateway-test';
import { formatMessage, type Messages } from './i18n';

export function activationRecovery(
  extras: Messages['extras'],
  response: Response,
  code: unknown,
  retryAfter?: unknown,
): { message: string; needsProvider?: true } | undefined {
  if (response.status === 504) return { message: extras.connect.testTimeout };
  const copy = extras.recovery;
  if (response.status === 429) {
    const seconds = gatewayRetrySeconds(response.headers, retryAfter);
    return { message: seconds ? formatMessage(copy.delay, { seconds }) : copy.limited };
  }
  switch (code) {
    case 'no_connected_providers':
      return { message: response.status === 422 ? copy.zdr : copy.credential, needsProvider: true };
    case 'zdr_unavailable':
    case 'zdr_route_unavailable':
      return { message: copy.zdr, needsProvider: true };
    case 'no_eligible_models':
    case 'user_credential_required':
    case 'missing_provider_credential':
      return { message: copy.credential, needsProvider: true };
    case 'quota_coordinator_unavailable':
      return { message: copy.quota };
    case 'silent_swap':
      return { message: copy.swap };
    case 'invalid_tool_arguments':
      return { message: copy.tools };
    default:
      return undefined;
  }
}
