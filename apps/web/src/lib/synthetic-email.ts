// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Client-safe check for synthetic placeholder emails created by legacy provider OAuth
 * or X/Twitter accounts without a verified email address.
 */
export function isSyntheticAccountEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.endsWith('@oauth.wireseal.dev') ||
    normalized.endsWith('@oauth.wireseal.invalid') ||
    normalized.endsWith('.placeholder.invalid') ||
    normalized.endsWith('@placeholder.invalid')
  );
}
