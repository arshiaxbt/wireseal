// SPDX-License-Identifier: AGPL-3.0-only
import { Resend } from 'resend';
import { readRuntimeEnvVar } from './runtime-env';

const LOOPS_TRANSACTIONAL_ENDPOINT = 'https://app.loops.so/api/v1/transactional';
const LOOPS_TIMEOUT_MS = 10_000;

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

async function sendViaLoops(
  apiKey: string,
  transactionalId: string,
  payload: TransactionalEmailPayload,
): Promise<TransactionalEmailResult> {
  try {
    const res = await fetch(LOOPS_TRANSACTIONAL_ENDPOINT, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(LOOPS_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        transactionalId,
        email: payload.to,
        dataVariables: payload.dataVariables,
      }),
    });

    if (res.status >= 300 && res.status < 400) {
      return { ok: false, reason: 'send_failed', provider: 'loops' };
    }

    let body: { success?: boolean; message?: string; error?: { message?: string } } | null = null;
    try {
      body = (await res.json()) as {
        success?: boolean;
        message?: string;
        error?: { message?: string };
      };
    } catch {
      body = null;
    }

    if (res.ok && body?.success !== false) {
      return { ok: true, provider: 'loops' };
    }

    const errMsg = body?.message ?? body?.error?.message;
    return {
      ok: false,
      reason: isQuotaError(res.status, undefined, errMsg) ? 'quota_exceeded' : 'send_failed',
      provider: 'loops',
    };
  } catch {
    return { ok: false, reason: 'send_failed', provider: 'loops' };
  }
}

async function sendViaResend(
  apiKey: string,
  fromEmail: string,
  payload: TransactionalEmailPayload,
): Promise<TransactionalEmailResult> {
  try {
    const resend = new Resend(apiKey);
    const sendResult = await resend.emails.send({
      from: fromEmail,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
    });

    if (sendResult && typeof sendResult === 'object' && 'error' in sendResult && sendResult.error) {
      const errObj = sendResult.error as {
        name?: string;
        message?: string;
        statusCode?: number;
      };
      return {
        ok: false,
        reason: isQuotaError(errObj.statusCode, errObj.name, errObj.message)
          ? 'quota_exceeded'
          : 'send_failed',
        provider: 'resend',
      };
    }

    return { ok: true, provider: 'resend' };
  } catch {
    return { ok: false, reason: 'send_failed', provider: 'resend' };
  }
}

/**
 * Delivers an authentication / account verification email using Loops OSS (unlimited sends up to
 * 50K contacts) when configured, with seamless automatic fallback to Resend if Loops fails or is
 * not yet configured.
 */
export async function deliverTransactionalEmail(
  config: TransactionalEmailConfig,
  payload: TransactionalEmailPayload,
): Promise<TransactionalEmailResult> {
  const loopsApiKey = config.loopsApiKey?.trim();
  const loopsTemplateId = config.loopsTemplateId?.trim();
  const resendApiKey = config.resendApiKey?.trim();

  let primaryFailure: TransactionalEmailResult | null = null;

  if (loopsApiKey && loopsTemplateId) {
    const loopsResult = await sendViaLoops(loopsApiKey, loopsTemplateId, payload);
    if (loopsResult.ok) {
      return loopsResult;
    }
    primaryFailure = loopsResult;
  }

  if (resendApiKey) {
    return sendViaResend(resendApiKey, config.resendFromEmail, payload);
  }

  return primaryFailure ?? { ok: false, reason: 'not_configured' };
}
