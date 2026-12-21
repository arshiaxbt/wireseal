// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { decryptSecret } from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq, inArray } from 'drizzle-orm';
import {
  getVaultMasterKey,
  normalizeKeyLabel,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';

export interface PollinationsBalanceSummary {
  readonly ok: boolean;
  readonly balanceUsd: number | null;
  readonly label: string;
}

export interface OpenRouterBalanceSummary {
  readonly ok: boolean;
  readonly isFreeTier: boolean;
  readonly limitRemaining: number | null;
  readonly usageDaily: number | null;
  readonly label: string;
}

export interface CredentialBalancesPayload {
  readonly balances: {
    readonly 'pollinations-byop'?: PollinationsBalanceSummary;
    readonly openrouter?: OpenRouterBalanceSummary;
  };
}

const BALANCE_TIMEOUT_MS = 3_000;

async function decryptRowKey(
  userId: string,
  provider: string,
  keyLabel: string,
  row: { readonly ciphertext: string; readonly iv: string; readonly authTag: string },
  masterKey: string,
): Promise<string | null> {
  const envelope = {
    algorithm: 'AES-256-GCM' as const,
    ciphertext: row.ciphertext,
    iv: row.iv,
    authTag: row.authTag,
  };
  const label = normalizeKeyLabel(keyLabel);
  const primaryAad =
    label === 'primary' ? `${userId}:${provider}` : `${userId}:${provider}:${label}`;
  try {
    const val = await decryptSecret(envelope, masterKey, primaryAad);
    return val.trim() || null;
  } catch {
    try {
      const val = await decryptSecret(envelope, masterKey, `${userId}:${provider}`);
      return val.trim() || null;
    } catch {
      return null;
    }
  }
}

async function fetchPollinationsBalance(apiKey: string): Promise<PollinationsBalanceSummary> {
  try {
    const res = await fetch('https://gen.pollinations.ai/account/balance', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, balanceUsd: null, label: `Unavailable (HTTP ${res.status})` };
    }
    const json = (await res.json()) as { balance?: unknown };
    const balanceUsd =
      typeof json.balance === 'number' && Number.isFinite(json.balance) ? json.balance : null;
    const label =
      balanceUsd !== null ? `$${balanceUsd.toFixed(2)} Pollen` : 'Connected · Active';
    return { ok: true, balanceUsd, label };
  } catch {
    return { ok: false, balanceUsd: null, label: 'Balance check timed out' };
  }
}

async function fetchOpenRouterBalance(apiKey: string): Promise<OpenRouterBalanceSummary> {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/key', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://wireseal.dev',
        'X-Title': 'Wireseal Gateway',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        ok: false,
        isFreeTier: true,
        limitRemaining: null,
        usageDaily: null,
        label: `Unavailable (HTTP ${res.status})`,
      };
    }
    const json = (await res.json()) as {
      data?: {
        is_free_tier?: unknown;
        limit_remaining?: unknown;
        usage_daily?: unknown;
      };
    };
    const data = json.data;
    const isFreeTier = Boolean(data?.is_free_tier);
    const limitRemaining =
      typeof data?.limit_remaining === 'number' && Number.isFinite(data.limit_remaining)
        ? data.limit_remaining
        : null;
    const usageDaily =
      typeof data?.usage_daily === 'number' && Number.isFinite(data.usage_daily)
        ? data.usage_daily
        : null;

    let label: string;
    if (isFreeTier) {
      label = '50 RPD Free';
    } else if (limitRemaining !== null) {
      label = `1,000 RPD Unlocked · $${limitRemaining.toFixed(2)}`;
    } else {
      label = '1,000 RPD Unlocked';
    }

    return {
      ok: true,
      isFreeTier,
      limitRemaining,
      usageDaily,
      label,
    };
  } catch {
    return {
      ok: false,
      isFreeTier: true,
      limitRemaining: null,
      usageDaily: null,
      label: 'Balance check timed out',
    };
  }
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });

  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (actor.isDemo) {
    return NextResponse.json<CredentialBalancesPayload>(
      { balances: {} },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const [databaseUrl, masterKey] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    getVaultMasterKey(false),
  ]);
  if (!databaseUrl || !masterKey) {
    return NextResponse.json<CredentialBalancesPayload>(
      { balances: {} },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const db = createNeonHttpDb(databaseUrl);
  const rows = await db
    .select({
      provider: userProviderCredentials.provider,
      keyLabel: userProviderCredentials.keyLabel,
      ciphertext: userProviderCredentials.ciphertext,
      iv: userProviderCredentials.iv,
      authTag: userProviderCredentials.authTag,
      expiresAt: userProviderCredentials.expiresAt,
      createdAt: userProviderCredentials.createdAt,
    })
    .from(userProviderCredentials)
    .where(
      and(
        eq(userProviderCredentials.userId, actor.userId),
        inArray(userProviderCredentials.provider, ['pollinations-byop', 'openrouter']),
      ),
    );

  const nowMs = Date.now();
  const pickPrimary = (providerId: 'pollinations-byop' | 'openrouter') =>
    rows
      .filter(
        (r) =>
          r.provider === providerId &&
          (!r.expiresAt || r.expiresAt.getTime() > nowMs),
      )
      .sort((a, b) => {
        const aPrimary = normalizeKeyLabel(a.keyLabel) === 'primary' ? 0 : 1;
        const bPrimary = normalizeKeyLabel(b.keyLabel) === 'primary' ? 0 : 1;
        if (aPrimary !== bPrimary) return aPrimary - bPrimary;
        return a.createdAt.getTime() - b.createdAt.getTime();
      })[0];

  const pollRow = pickPrimary('pollinations-byop');
  const orRow = pickPrimary('openrouter');

  const [pollKey, orKey] = await Promise.all([
    pollRow
      ? decryptRowKey(actor.userId, 'pollinations-byop', pollRow.keyLabel, pollRow, masterKey)
      : Promise.resolve(null),
    orRow
      ? decryptRowKey(actor.userId, 'openrouter', orRow.keyLabel, orRow, masterKey)
      : Promise.resolve(null),
  ]);

  const [pollinationsBal, openrouterBal] = await Promise.all([
    pollKey ? fetchPollinationsBalance(pollKey) : Promise.resolve(undefined),
    orKey ? fetchOpenRouterBalance(orKey) : Promise.resolve(undefined),
  ]);

  const balances: {
    'pollinations-byop'?: PollinationsBalanceSummary;
    openrouter?: OpenRouterBalanceSummary;
  } = {};
  if (pollinationsBal) {
    balances['pollinations-byop'] = pollinationsBal;
  }
  if (openrouterBal) {
    balances.openrouter = openrouterBal;
  }

  return NextResponse.json<CredentialBalancesPayload>(
    { balances },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
