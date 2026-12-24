// SPDX-License-Identifier: Apache-2.0
import {
  HEADER_WIRESEAL_CACHE,
  HEADER_WIRESEAL_COMPACT,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_ONLINE,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_REDACT,
  HEADER_WIRESEAL_REDACTED_COUNT,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_WEB_SOURCES,
  HEADER_WIRESEAL_ZDR_ONLY,
} from '@wireseal/shared';
import { createStyler, formatDivider } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export interface ChatCommandOptions {
  readonly prompt: string;
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchLike;
}

export interface ChatResult {
  readonly ok: boolean;
  readonly apiBaseUrl: string;
  readonly modelRequested: string;
  readonly content: string;
  readonly receiptId: string | null;
  readonly signature: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly redactedCount: number;
  readonly webSources: string | null;
  readonly usage: Record<string, unknown> | null;
  readonly error: string | null;
}

function appendModifier(model: string, suffix: string): string {
  const re = new RegExp(`:${suffix}(?:$|:)`, 'i');
  return re.test(model) ? model : `${model}:${suffix}`;
}

export async function runChat(options: ChatCommandOptions): Promise<ChatResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();

  let effectiveModel = options.model?.trim() || 'wireseal/never-stop';
  if (options.zdr) effectiveModel = appendModifier(effectiveModel, 'zdr');
  if (options.redact) effectiveModel = appendModifier(effectiveModel, 'redact');
  if (options.compact) effectiveModel = appendModifier(effectiveModel, 'compact');
  if (options.online) effectiveModel = appendModifier(effectiveModel, 'online');
  if (options.cache) effectiveModel = appendModifier(effectiveModel, 'cache');

  if (!apiKey) {
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId: null,
      signature: null,
      modelServed: null,
      upstreamProvider: null,
      redactedCount: 0,
      webSources: null,
      usage: null,
      error:
        'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (options.zdr) headers[HEADER_WIRESEAL_ZDR_ONLY] = 'true';
  if (options.redact) headers[HEADER_WIRESEAL_REDACT] = 'true';
  if (options.online) headers[HEADER_WIRESEAL_ONLINE] = 'true';
  if (options.compact) headers[HEADER_WIRESEAL_COMPACT] = 'true';
  if (options.cache) headers[HEADER_WIRESEAL_CACHE] = 'true';

  const messages: Array<{ role: string; content: string }> = [];
  if (options.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: options.systemPrompt.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  let res: Response;
  try {
    res = await fetchFn(`${apiBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: effectiveModel,
        messages,
        stream: false,
      }),
    });
  } catch (err) {
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId: null,
      signature: null,
      modelServed: null,
      upstreamProvider: null,
      redactedCount: 0,
      webSources: null,
      usage: null,
      error: `Chat request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
  const signature = res.headers.get(HEADER_WIRESEAL_SIGNATURE);
  const modelServed = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
  const upstreamProvider = res.headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER);
  const redactedRaw = res.headers.get(HEADER_WIRESEAL_REDACTED_COUNT);
  const redactedCount = redactedRaw ? Number.parseInt(redactedRaw, 10) || 0 : 0;
  const webSources = res.headers.get(HEADER_WIRESEAL_WEB_SOURCES);

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = `HTTP ${res.status}: ${errJson.error.message}`;
    } catch {
      // ignore
    }
    return {
      ok: false,
      apiBaseUrl,
      modelRequested: effectiveModel,
      content: '',
      receiptId,
      signature,
      modelServed,
      upstreamProvider,
      redactedCount,
      webSources,
      usage: null,
      error: `Chat completion failed (${detail}).`,
    };
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: Record<string, unknown>;
  };
  const content = json.choices?.[0]?.message?.content ?? '';

  return {
    ok: true,
    apiBaseUrl,
    modelRequested: effectiveModel,
    content,
    receiptId,
    signature,
    modelServed,
    upstreamProvider,
    redactedCount,
    webSources,
    usage: json.usage ?? null,
    error: null,
  };
}

export function formatChatResult(result: ChatResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  if (!result.ok) {
    return `${s.failBadge('ERROR')} ${result.error ?? 'Chat completion failed.'}`;
  }

  const metaParts: string[] = [];
  if (result.modelServed) metaParts.push(`model=${result.modelServed}`);
  if (result.upstreamProvider) metaParts.push(`provider=${result.upstreamProvider}`);
  if (result.receiptId) metaParts.push(`receipt=${result.receiptId}`);
  if (result.redactedCount > 0) metaParts.push(`redacted=${result.redactedCount}`);
  if (result.webSources) metaParts.push(`sources=${result.webSources}`);

  const lines = [result.content];
  if (metaParts.length > 0) {
    lines.push(formatDivider(s));
    lines.push(s.dim(metaParts.join(' · ')));
  }
  return lines.join('\n');
}
