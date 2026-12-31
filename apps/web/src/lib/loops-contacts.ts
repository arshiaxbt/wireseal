// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared';
import { isDisposableEmailDomain } from './email-guard';
import { getCloudflareExecutionContext } from './runtime-env';

const LOOPS_CONTACTS_FIND_ENDPOINT = 'https://app.loops.so/api/v1/contacts/find';
const LOOPS_CONTACTS_UPDATE_ENDPOINT = 'https://app.loops.so/api/v1/contacts/update';
const LOOPS_CONTACTS_DELETE_ENDPOINT = 'https://app.loops.so/api/v1/contacts/delete';
const LOOPS_CONTACT_TIMEOUT_MS = 4_000;

function isSyntheticEmailAddress(email: string | null | undefined): boolean {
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

/**
 * Non-blocking upsert of a verified, non-disposable Wireseal developer contact into Loops.
 * Intentionally omits `subscribed` so existing opt-outs are always preserved.
 */
export async function syncVerifiedUserToLoops(
  loopsApiKey: string | undefined,
  user: {
    readonly email?: string | null;
    readonly emailVerified?: boolean | null;
    readonly name?: string | null;
  },
): Promise<void> {
  const apiKey = loopsApiKey?.trim();
  const email = user.email?.trim().toLowerCase();
  if (!apiKey || !email || !user.emailVerified) return;
  if (isSyntheticEmailAddress(email) || isDisposableEmailDomain(email)) return;

  const task = (async () => {
    try {
      const payload: Record<string, unknown> = {
        email,
        userGroup: 'developers',
        source: 'wireseal_signup',
      };
      if (user.name?.trim()) {
        payload.firstName = user.name.trim().split(/\s+/)[0]?.slice(0, 80);
      }
      await fetchBoundedText(
        fetch,
        LOOPS_CONTACTS_UPDATE_ENDPOINT,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        { timeoutMs: LOOPS_CONTACT_TIMEOUT_MS, maxBytes: 0 },
      );
    } catch {
      // Never block or fail auth on optional audience sync.
    }
  })();

  const execCtx = await getCloudflareExecutionContext().catch(() => null);
  try {
    execCtx?.waitUntil(task);
  } catch {
    // Request may already have completed; task handles its own errors.
  }
}

export interface LoopsSubscriptionStatus {
  readonly available: boolean;
  readonly exists: boolean;
  readonly subscribed: boolean;
}

export async function getLoopsSubscriptionStatus(
  loopsApiKey: string | undefined,
  email: string,
): Promise<LoopsSubscriptionStatus> {
  const apiKey = loopsApiKey?.trim();
  const normalized = email.trim().toLowerCase();
  if (!apiKey || !normalized || isSyntheticEmailAddress(normalized)) {
    return { available: false, exists: false, subscribed: false };
  }

  try {
    const url = `${LOOPS_CONTACTS_FIND_ENDPOINT}?email=${encodeURIComponent(normalized)}`;
    const { response, rawResponseBody } = await fetchBoundedText(
      fetch,
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      },
      { timeoutMs: LOOPS_CONTACT_TIMEOUT_MS, maxBytes: 32_768 },
    );
    if (!response.ok) {
      return { available: false, exists: false, subscribed: false };
    }
    const parsed = JSON.parse(rawResponseBody) as unknown;
    const contact = Array.isArray(parsed)
      ? (parsed[0] as { subscribed?: unknown } | undefined)
      : undefined;
    if (!contact) {
      return { available: true, exists: false, subscribed: false };
    }
    return {
      available: true,
      exists: true,
      subscribed: contact.subscribed !== false,
    };
  } catch {
    return { available: false, exists: false, subscribed: false };
  }
}

export async function setLoopsSubscriptionStatus(
  loopsApiKey: string | undefined,
  input: {
    readonly email: string;
    readonly name?: string | null;
    readonly subscribed: boolean;
  },
): Promise<{ readonly ok: boolean }> {
  const apiKey = loopsApiKey?.trim();
  const normalized = input.email.trim().toLowerCase();
  if (!apiKey || !normalized || isSyntheticEmailAddress(normalized) || isDisposableEmailDomain(normalized)) {
    return { ok: false };
  }

  try {
    const payload: Record<string, unknown> = {
      email: normalized,
      userGroup: 'developers',
      source: 'wireseal_account',
      subscribed: input.subscribed,
    };
    if (input.name?.trim()) {
      payload.firstName = input.name.trim().split(/\s+/)[0]?.slice(0, 80);
    }
    const { response } = await fetchBoundedText(
      fetch,
      LOOPS_CONTACTS_UPDATE_ENDPOINT,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      { timeoutMs: LOOPS_CONTACT_TIMEOUT_MS, maxBytes: 8_192 },
    );
    return { ok: response.ok };
  } catch {
    return { ok: false };
  }
}

/**
 * Full GDPR contact deletion in Loops when a user deletes their Wireseal account.
 */
export async function deleteLoopsContact(
  loopsApiKey: string | undefined,
  email: string | null | undefined,
): Promise<{ readonly ok: boolean }> {
  const apiKey = loopsApiKey?.trim();
  const normalized = email?.trim().toLowerCase() ?? '';
  if (!apiKey || !normalized || isSyntheticEmailAddress(normalized)) {
    return { ok: true };
  }

  try {
    const { response } = await fetchBoundedText(
      fetch,
      LOOPS_CONTACTS_DELETE_ENDPOINT,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: normalized }),
      },
      { timeoutMs: LOOPS_CONTACT_TIMEOUT_MS, maxBytes: 8_192 },
    );
    if (response.ok || response.status === 404) {
      return { ok: true };
    }
    // Fallback: unsubscribe if delete endpoint rejects transiently.
    const unsub = await setLoopsSubscriptionStatus(apiKey, {
      email: normalized,
      subscribed: false,
    });
    return { ok: unsub.ok };
  } catch {
    return { ok: false };
  }
}
