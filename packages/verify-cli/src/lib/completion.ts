// SPDX-License-Identifier: Apache-2.0
function isMeaningfulErrorValue(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(isMeaningfulErrorValue);
  }
  return Boolean(val);
}

export function extractMidStreamError(parsed: Record<string, unknown>): string | null {
  let rawErr: unknown = undefined;
  let isResponseFailed = false;

  if ('error' in parsed && isMeaningfulErrorValue(parsed.error)) {
    rawErr = parsed.error;
  } else if (parsed.type === 'error') {
    rawErr = parsed;
  } else if (parsed.type === 'response.failed') {
    isResponseFailed = true;
    const respObj =
      parsed.response && typeof parsed.response === 'object' && !Array.isArray(parsed.response)
        ? (parsed.response as Record<string, unknown>)
        : undefined;
    if (respObj && isMeaningfulErrorValue(respObj.error)) {
      rawErr = respObj.error;
    }
  }

  if (rawErr === undefined && !isResponseFailed) {
    return null;
  }
  if (typeof rawErr === 'string' && rawErr.trim()) {
    return rawErr.trim();
  }
  if (rawErr && typeof rawErr === 'object' && !Array.isArray(rawErr)) {
    const errObj = rawErr as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
    if (typeof errObj.code === 'string' && errObj.code.trim()) {
      return `Stream error (${errObj.code.trim()})`;
    }
    if (typeof errObj.type === 'string' && errObj.type.trim()) {
      return `Stream error (${errObj.type.trim()})`;
    }
  }
  return isResponseFailed ? 'Wireseal response stream failed' : 'Wireseal mid-stream error';
}

export function parseCompletion(json: unknown) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('Invalid chat completion JSON.');
  }
  const body = json as Record<string, unknown>;
  const error = extractMidStreamError(body);
  if (error) throw new Error(error);
  const message: unknown = Array.isArray(body.choices) ? body.choices[0]?.message : null;
  if (!message || typeof message !== 'object' || !('content' in message) ||
      typeof message.content !== 'string' || !message.content.trim()) {
    throw new Error('Missing or invalid choices[0].message.content in chat completion.');
  }
  const usage = body.usage && typeof body.usage === 'object' && !Array.isArray(body.usage)
    ? body.usage as Record<string, unknown> : null;
  const reasoning = 'reasoning_content' in message && typeof message.reasoning_content === 'string'
    ? message.reasoning_content
    : 'reasoning' in message && typeof message.reasoning === 'string' ? message.reasoning : '';
  const model = typeof body.model === 'string' ? body.model.trim() || null : null;
  return { content: message.content, reasoning, usage, model };
}
