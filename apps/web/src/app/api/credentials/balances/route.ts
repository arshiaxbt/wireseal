// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { decryptSecret, encryptSecret, parseCloudflareByokCredential } from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq, inArray } from 'drizzle-orm';
import {
  formatOAuthEnvelopeSecret,
  getVaultMasterKey,
  normalizeKeyLabel,
  OAUTH_REFRESH_SKEW_MS,
  parseStoredOAuthEnvelope,
  purgeUserCredentialCache,
  readRuntimeEnvVar,
  refreshStoredOAuthEnvelope,
  resolveCredentialActor,
  serializeStoredOAuthEnvelope,
} from '@/lib/credentials-store';

export interface ProviderBalanceSummary {
  readonly ok: boolean;
  readonly isFreeTier: boolean;
  readonly limitRemaining: number | null;
  readonly usageDaily: number | null;
  readonly label: string;
}

export type OpenRouterBalanceSummary = ProviderBalanceSummary;

export interface CredentialBalancesPayload {
  readonly balances: Partial<Record<string, ProviderBalanceSummary>>;
}

const BALANCE_TIMEOUT_MS = 3_000;
const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function withPrivateCacheHeaders<T extends Response>(response: T): T {
  const existingVary = response.headers.get('vary');
  const tokens = existingVary
    ? existingVary
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of ['Cookie', 'Authorization']) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  response.headers.set('Vary', tokens.join(', '));
  return response;
}

const BALANCE_PROVIDERS = [
  'openrouter',
  'kilo-gateway',
  'bazaarlink',
  'orcarouter',
  'elevenlabs',
  'cartesia',
  'aihorde',
  'cloudflare-workers-ai',
  'inpherio',
  'siliconflow',
] as const;

async function decryptRowKey(
  userId: string,
  provider: string,
  keyLabel: string,
  row: { readonly ciphertext: string; readonly iv: string; readonly authTag: string },
  masterKey: string,
): Promise<{ readonly decrypted: string; readonly matchedAad: string } | null> {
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
    const trimmed = val.trim();
    return trimmed ? { decrypted: trimmed, matchedAad: primaryAad } : null;
  } catch {
    try {
      const fallbackAad = `${userId}:${provider}`;
      const val = await decryptSecret(envelope, masterKey, fallbackAad);
      const trimmed = val.trim();
      return trimmed ? { decrypted: trimmed, matchedAad: fallbackAad } : null;
    } catch {
      return null;
    }
  }
}

function unwrapOAuthAccessToken(rawKey: string): { readonly token: string; readonly accountId?: string } {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('{') && trimmed.includes('__wiresealOAuth')) {
    try {
      const parsed = JSON.parse(trimmed) as { accessToken?: string; accountId?: string };
      if (typeof parsed.accessToken === 'string' && parsed.accessToken.trim()) {
        return { token: parsed.accessToken.trim(), accountId: parsed.accountId };
      }
    } catch {
      // Fall through to raw string
    }
  }
  return { token: trimmed };
}

async function fetchOpenRouterBalance(apiKey: string): Promise<ProviderBalanceSummary> {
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
      data?: { is_free_tier?: unknown; limit_remaining?: unknown; usage_daily?: unknown };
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

    const label = isFreeTier
      ? '50 RPD Free'
      : limitRemaining !== null
        ? `1,000 RPD Unlocked · $${limitRemaining.toFixed(2)}`
        : '1,000 RPD Unlocked';

    return { ok: true, isFreeTier, limitRemaining, usageDaily, label };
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

async function fetchElevenLabsBalance(apiKey: string): Promise<ProviderBalanceSummary> {
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { character_count?: number; character_limit?: number };
    const used = Number(data.character_count ?? 0);
    const limit = Number(data.character_limit ?? 10_000);
    const remaining = Math.max(0, limit - used);
    return {
      ok: true,
      isFreeTier: limit <= 10_000,
      limitRemaining: remaining,
      usageDaily: used,
      label: `${remaining.toLocaleString()} / ${limit.toLocaleString()} chars left`,
    };
  } catch {
    return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: 'Timed out' };
  }
}

async function fetchAiHordeBalance(apiKey: string): Promise<ProviderBalanceSummary> {
  try {
    const effectiveKey = apiKey === 'zero-signup-cloud' || !apiKey ? '0000000000' : apiKey;
    const res = await fetch('https://stablehorde.net/api/v2/find_user', {
      headers: { apikey: effectiveKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { kudos?: number; username?: string };
    const kudos = typeof data.kudos === 'number' ? Math.round(data.kudos) : null;
    return {
      ok: true,
      isFreeTier: true,
      limitRemaining: kudos,
      usageDaily: null,
      label: kudos !== null ? `${kudos.toLocaleString()} Kudos` : 'Anonymous Pool Active',
    };
  } catch {
    return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: 'Timed out' };
  }
}

async function fetchBearerProbeBalance(
  endpoint: string,
  token: string,
  fallbackLabel: string,
  extraHeaders?: Record<string, string>,
): Promise<ProviderBalanceSummary> {
  try {
    const normalizedToken = token.replace(/^Bearer\s+/i, '').trim();
    const res = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${normalizedToken}`,
        Accept: 'application/json',
        ...extraHeaders,
      },
      signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: `HTTP ${res.status}` };
    }
    const json = (await res.json().catch(() => ({}))) as {
      balance?: number;
      credits?: number;
      remaining?: number;
      data?: { limit_remaining?: number; credits?: number; balance?: number };
    };
    const rem =
      typeof json.data?.limit_remaining === 'number'
        ? json.data.limit_remaining
        : typeof json.balance === 'number'
          ? json.balance
          : typeof json.credits === 'number'
            ? json.credits
            : typeof json.remaining === 'number'
              ? json.remaining
              : null;
    return {
      ok: true,
      isFreeTier: true,
      limitRemaining: rem,
      usageDaily: null,
      label: rem !== null ? `${fallbackLabel} · ${rem.toLocaleString()} rem` : `${fallbackLabel} Active`,
    };
  } catch {
    return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: 'Timed out' };
  }
}

async function fetchCloudflareNeuronsStatus(rawKey: string): Promise<ProviderBalanceSummary> {
  const { token, accountId: oauthAcc } = unwrapOAuthAccessToken(rawKey);
  const parsed = parseCloudflareByokCredential(rawKey);
  const accountId = oauthAcc || parsed?.accountId;
  const apiToken = parsed?.apiToken || token;
  if (!accountId || !apiToken) {
    return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: 'Missing Account ID' };
  }
  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=1`,
      {
        headers: { Authorization: `Bearer ${apiToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: `HTTP ${res.status}` };
    }
    return {
      ok: true,
      isFreeTier: true,
      limitRemaining: 10_000,
      usageDaily: null,
      label: '10,000 Neurons/day Active',
    };
  } catch {
    return { ok: false, isFreeTier: true, limitRemaining: null, usageDaily: null, label: 'Timed out' };
  }
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to fetch credential balances.' }, { status: 500 }),
    );
  }
}

async function handleGet(request: Request) {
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
        inArray(userProviderCredentials.provider, [...BALANCE_PROVIDERS]),
      ),
    );

  const nowMs = Date.now();
  const primaryByProvider = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const prev = primaryByProvider.get(row.provider);
    if (!prev) {
      primaryByProvider.set(row.provider, row);
      continue;
    }
    const currIsPrimary = normalizeKeyLabel(row.keyLabel) === 'primary';
    const prevIsPrimary = normalizeKeyLabel(prev.keyLabel) === 'primary';
    if (currIsPrimary && !prevIsPrimary) {
      primaryByProvider.set(row.provider, row);
    }
  }

  const entries = await Promise.all(
    Array.from(primaryByProvider.entries()).map(async ([provider, row]) => {
      const decryptedResult = await decryptRowKey(
        actor.userId,
        provider,
        row.keyLabel,
        row,
        masterKey,
      );
      if (!decryptedResult) return null;

      let effectiveRaw = decryptedResult.decrypted;
      const oauthEnvelope = parseStoredOAuthEnvelope(effectiveRaw);

      if (oauthEnvelope) {
        const currentNowMs = Date.now();
        if (currentNowMs >= oauthEnvelope.expiresAtMs - OAUTH_REFRESH_SKEW_MS) {
          if (oauthEnvelope.refreshToken) {
            const refreshed = await refreshStoredOAuthEnvelope({
              envelope: oauthEnvelope,
              nowMs: currentNowMs,
            });
            if (refreshed) {
              const serialized = serializeStoredOAuthEnvelope(refreshed);
              try {
                const reEncrypted = await encryptSecret(
                  serialized,
                  masterKey,
                  decryptedResult.matchedAad,
                );
                await db
                  .update(userProviderCredentials)
                  .set({
                    ciphertext: reEncrypted.ciphertext,
                    iv: reEncrypted.iv,
                    authTag: reEncrypted.authTag,
                    expiresAt: row.expiresAt ? new Date(refreshed.expiresAtMs) : null,
                    updatedAt: new Date(),
                  })
                  .where(
                    and(
                      eq(userProviderCredentials.userId, actor.userId),
                      eq(userProviderCredentials.provider, oauthEnvelope.provider),
                      eq(userProviderCredentials.keyLabel, row.keyLabel),
                    ),
                  );
                await purgeUserCredentialCache(actor.userId);
              } catch {
                // Continue probing with freshly obtained token even if DB update is transient
              }
              effectiveRaw = formatOAuthEnvelopeSecret(refreshed);
            } else if (currentNowMs >= oauthEnvelope.expiresAtMs) {
              return null;
            } else {
              effectiveRaw = formatOAuthEnvelopeSecret(oauthEnvelope);
            }
          } else if (currentNowMs >= oauthEnvelope.expiresAtMs) {
            return null;
          } else {
            effectiveRaw = formatOAuthEnvelopeSecret(oauthEnvelope);
          }
        } else {
          effectiveRaw = formatOAuthEnvelopeSecret(oauthEnvelope);
        }
      } else if (row.expiresAt && row.expiresAt.getTime() <= nowMs) {
        return null;
      }

      const { token } = unwrapOAuthAccessToken(effectiveRaw);

      let summary: ProviderBalanceSummary | null = null;
      switch (provider) {
        case 'openrouter':
          summary = await fetchOpenRouterBalance(token);
          break;
        case 'elevenlabs':
          summary = await fetchElevenLabsBalance(token);
          break;
        case 'aihorde':
          summary = await fetchAiHordeBalance(token);
          break;
        case 'cloudflare-workers-ai':
          summary = await fetchCloudflareNeuronsStatus(effectiveRaw);
          break;
        case 'kilo-gateway':
          summary = await fetchBearerProbeBalance(
            'https://ai-gateway.kilo.ai/api/v1/models',
            token,
            'Kilo Free',
          );
          break;
        case 'bazaarlink':
          summary = await fetchBearerProbeBalance(
            'https://api.bazaarlink.ai/v1/models',
            token,
            'BazaarLink Free',
          );
          break;
        case 'orcarouter':
          summary = await fetchBearerProbeBalance(
            'https://api.orcarouter.ai/v1/models',
            token,
            'OrcaRouter Free',
          );
          break;
        case 'cartesia':
          summary = await fetchBearerProbeBalance(
            'https://api.cartesia.ai/voices',
            token,
            'Cartesia 20K cr/mo',
            { 'Cartesia-Version': '2026-08-14' },
          );
          break;
        case 'inpherio':
          summary = await fetchBearerProbeBalance(
            'https://inpherio.co.uk/v1/models',
            token,
            'Inpherio 25 RPD',
            { 'X-Inpherio-Free-Only': '1' },
          );
          break;
        case 'siliconflow':
          summary = await fetchBearerProbeBalance(
            'https://api.siliconflow.cn/v1/models?sub_type=chat',
            token,
            'SiliconFlow Free',
          );
          break;
      }
      return summary ? ([provider, summary] as const) : null;
    }),
  );

  const balances: Record<string, ProviderBalanceSummary> = {};
  for (const item of entries) {
    if (item) {
      balances[item[0]] = item[1];
    }
  }

  return NextResponse.json<CredentialBalancesPayload>(
    { balances },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
  );
}
