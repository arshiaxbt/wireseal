// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared';
import { readRuntimeEnvVar } from './runtime-env';

const LOOPS_TRANSACTIONAL_ENDPOINT = 'https://app.loops.so/api/v1/transactional';
const RESEND_EMAILS_ENDPOINT = 'https://api.resend.com/emails';

export interface TransactionalEmailConfig {
  readonly loopsApiKey: string | undefined;
  readonly loopsTemplateId: string | undefined;
  readonly resendApiKey: string | undefined;
  readonly resendFromEmail: string;
}

export interface TransactionalEmailPayload {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly dataVariables: Readonly<Record<string, string | number>>;
}

export type TransactionalEmailResult =
  | { readonly ok: true; readonly provider: 'loops' | 'resend' }
  | {
      readonly ok: false;
      readonly reason: 'not_configured' | 'quota_exceeded' | 'send_failed';
      readonly provider?: 'loops' | 'resend';
    };

export function hasConfiguredEmailTransport(config: TransactionalEmailConfig): boolean {
  const loopsReady = Boolean(config.loopsApiKey?.trim() && config.loopsTemplateId?.trim());
  const resendReady = Boolean(config.resendApiKey?.trim());
  return loopsReady || resendReady;
}

export async function readTransactionalEmailConfig(
  kind: 'magic_link' | 'link_email',
): Promise<TransactionalEmailConfig> {
  const templateEnvKey =
    kind === 'magic_link' ? 'LOOPS_MAGIC_LINK_TEMPLATE_ID' : 'LOOPS_LINK_EMAIL_TEMPLATE_ID';

  const [loopsApiKey, loopsTemplateId, resendApiKey, resendFromEmail] = await Promise.all([
    readRuntimeEnvVar('LOOPS_API_KEY'),
    readRuntimeEnvVar(templateEnvKey),
    readRuntimeEnvVar('RESEND_API_KEY'),
    readRuntimeEnvVar('RESEND_FROM_EMAIL'),
  ]);

  return {
    loopsApiKey,
    loopsTemplateId,
    resendApiKey,
    resendFromEmail: resendFromEmail || 'Wireseal Auth <auth@wireseal.dev>',
  };
}

function isQuotaError(status: number | undefined, name: string | undefined, message: string | undefined): boolean {
  return (
    status === 429 ||
    name === 'daily_quota_exceeded' ||
    /quota|rate.?limit|too many requests/i.test(message ?? '')
  );
}

async function sendEmail(
  provider: 'loops' | 'resend',
  apiKey: string,
  body: Record<string, unknown>,
): Promise<TransactionalEmailResult> {
  const endpoint = provider === 'loops' ? LOOPS_TRANSACTIONAL_ENDPOINT : RESEND_EMAILS_ENDPOINT;
  try {
    const { response, rawResponseBody } = await fetchBoundedText(fetch, endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'wireseal-web',
      },
      body: JSON.stringify(body),
    }, {
      maxBytes: 64 * 1024, timeoutMs: 10_000, readErrorBody: true,
      skipBody: (res) => res.status === 429,
    });
    if (response.status === 429) return { ok: false, provider, reason: 'quota_exceeded' };
    if (response.status >= 300 && response.status < 400) return { ok: false, provider, reason: 'send_failed' };

    const result = JSON.parse(rawResponseBody) as {
      id?: unknown;
      success?: unknown;
      name?: string;
      message?: string;
      error?: { message?: string };
    } | null;
    // Loops explicitly confirms the enqueue. Resend must return a non-empty message ID.
    const queued = provider === 'loops'
      ? result?.success === true
      : typeof result?.id === 'string' && result.id.trim() !== '';
    if (response.ok && queued && !result?.error) return { ok: true, provider };

    const message = result?.message ?? result?.error?.message;
    return {
      ok: false,
      reason: isQuotaError(response.status, result?.name, message) ? 'quota_exceeded' : 'send_failed',
      provider,
    };
  } catch {
    return { ok: false, reason: 'send_failed', provider };
  }
}

/** Loops is primary when configured. An unconfirmed send can fall back to Resend. */
export async function deliverTransactionalEmail(
  config: TransactionalEmailConfig,
  payload: TransactionalEmailPayload,
): Promise<TransactionalEmailResult> {
  const loopsApiKey = config.loopsApiKey?.trim();
  const loopsTemplateId = config.loopsTemplateId?.trim();
  const resendApiKey = config.resendApiKey?.trim();

  let primaryFailure: TransactionalEmailResult | null = null;

  if (loopsApiKey && loopsTemplateId) {
    const loopsResult = await sendEmail('loops', loopsApiKey, {
      transactionalId: loopsTemplateId,
      email: payload.to,
      dataVariables: payload.dataVariables,
    });
    if (loopsResult.ok) {
      return loopsResult;
    }
    primaryFailure = loopsResult;
  }

  if (resendApiKey) {
    return sendEmail('resend', resendApiKey, {
      from: config.resendFromEmail,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
    });
  }

  return primaryFailure ?? { ok: false, reason: 'not_configured' };
}
