// SPDX-License-Identifier: AGPL-3.0-only
import {
  parseCloudflareByokCredential,
  type LlmUpstreamProviderId,
  type QuotaSource,
  type UpstreamProviderId,
} from '@wireseal/shared';
import type {
  CallerProviderKeys,
  TokenLogprobEntry,
  TopLogprobCandidate,
  UpstreamCompletionRequest,
  UpstreamCompletionResponse,
  UpstreamInvoker,
  UpstreamToolCall,
  VerifierEnv,
} from '../types.js';
import { resolveSigningKeyMaterial } from './crypto-keys.js';
import { signRfc9421Request } from './rfc9421.js';

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

const OPENAI_COMPAT_ENDPOINTS: Readonly<
  Record<Exclude<LlmUpstreamProviderId, 'google-ai-studio'>, string>
> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  'cloudflare-workers-ai': 'https://api.cloudflare.com/client/v4',
  'kilo-gateway': 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
  requesty: 'https://router.requesty.ai/v1/chat/completions',
  cohere: 'https://api.cohere.com/compatibility/v1/chat/completions',
  vaaya: 'https://vaaya.ai/api/llm/v1/chat/completions',
  clod: 'https://api.clod.io/v1/chat/completions',
  freeinference: 'https://freeinference.org/v1/chat/completions',
  orcarouter: 'https://api.orcarouter.ai/v1/chat/completions',
  bazaarlink: 'https://api.bazaarlink.ai/v1/chat/completions',
  'nous-portal': 'https://inference-api.nousresearch.com/v1/chat/completions',
  'amd-token-factory': 'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
  modelscope: 'https://api-inference.modelscope.cn/v1/chat/completions',
  coarena: 'https://coarena.ai/api/v1/chat/completions',
  kado: 'https://api.kado.so/v1/chat/completions',
  aihorde: 'https://oai.aihorde.net/v1/chat/completions',
  blockrun: 'https://blockrun.ai/api/v1/chat/completions',
  munito: 'https://api.munito.ai/inference/v1/chat/completions',
  tokenrouter: 'https://api.tokenrouter.com/v1/chat/completions',
  'dl-new': 'https://api.dl.new/v1/chat/completions',
  kitani: 'https://api.kitani.ai/v1/chat/completions',
  tokenharbor: 'https://tokenharbor.ai/v1/chat/completions',
  zro: 'https://zro.moonmath.ai/v1/chat/completions',
  waterfall: 'https://api.getwaterfall.org/v1/chat/completions',
  llmtr: 'https://llmtr.com/v1/chat/completions',
  gonka: 'https://proxy.gonkabroker.com/v1/chat/completions',
  runcrate: 'https://api.runcrate.ai/v1/chat/completions',
  routeway: 'https://api.routeway.ai/v1/chat/completions',
  merkium: 'https://chat.merkium.nl/api/v1/chat/completions',
  opentyphoon: 'https://api.opentyphoon.ai/v1/chat/completions',
  plugsky: 'https://api.plugsky.com/v1/chat/completions',
  malibu: 'https://api.malibu.tech/v1/chat/completions',
  synap402: 'https://synap402.com/v1/chat/completions',
  moondream: 'https://api.moondream.ai/v1/chat/completions',
  inpherio: 'https://inpherio.co.uk/v1/chat/completions',
  siliconflow: 'https://api.siliconflow.cn/v1/chat/completions',
  'llm-kiwi': 'https://api.llm.kiwi/v1/chat/completions',
  'z-ai': 'https://api.z.ai/api/paas/v4/chat/completions',
};

export class UpstreamHttpStatusError extends Error {
  readonly status: number;
  readonly provider: UpstreamProviderId;

  constructor(provider: UpstreamProviderId, status: number, message: string) {
    super(message);
    this.name = 'UpstreamHttpStatusError';
    this.provider = provider;
    this.status = status;
  }
}

const AIHORDE_CLIENT_AGENT = 'wireseal:1.0:https://wireseal.dev';
const AIHORDE_MIN_MAX_TOKENS = 16;

// A raw key provides no evidence of an OAuth grant. OAuth provenance is supplied explicitly.
export function resolveQuotaSourceForProvider(
  provider: UpstreamProviderId,
  apiKey?: string,
): QuotaSource {
  switch (provider) {
    case 'kilo-gateway':
      return apiKey?.trim().toLowerCase() === 'keyless' ? 'zero-signup-cloud' : 'byok';
    case 'aihorde': {
      const trimmed = apiKey?.trim();
      return !trimmed || trimmed === '0000000000' ? 'zero-signup-cloud' : 'byok';
    }
    case 'blockrun': {
      const trimmed = apiKey?.trim().toLowerCase();
      return !trimmed || trimmed === 'keyless' ? 'zero-signup-cloud' : 'byok';
    }
    default:
      return 'byok';
  }
}

const LOGPROB_CAPABLE_PROVIDERS = new Set<UpstreamProviderId>(['openrouter', 'modelscope']);

const GOOGLE_AI_STUDIO_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

function scrubSecretFromText(text: string, secret: string | null | undefined): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 6 || !text) {
    return text;
  }
  let sanitized = text.split(trimmed).join('[REDACTED]');
  const encoded = encodeURIComponent(trimmed);
  if (encoded !== trimmed && encoded.length >= 6) {
    sanitized = sanitized.split(encoded).join('[REDACTED]');
  }
  return sanitized;
}

export function assertNoGoogleUrlQueryKey(url: string): void {
  const parsed = new URL(url);
  if (parsed.searchParams.has('key') || /[?&]key=/i.test(url)) {
    throw new Error(
      'Security violation: Google AI Studio API keys must NEVER be passed via ?key= URL query parameters; use x-goog-api-key header exclusively',
    );
  }
}

/**
 * Resolves a caller-owned API key for a provider.
 * Strictly enforces Zero-Operator-AI-Spend: NEVER reads operator env API keys!
 */
export function getCallerProviderApiKey(
  providerKeys: CallerProviderKeys | undefined,
  provider: UpstreamProviderId,
  requestApiKey?: string,
): string | null {
  const explicit = requestApiKey?.trim();
  if (explicit) return explicit;
  const fromMap = providerKeys?.[provider]?.trim();
  return fromMap || null;
}

export function isProviderConfigured(
  providerKeys: CallerProviderKeys | undefined,
  provider: UpstreamProviderId,
): boolean {
  return getCallerProviderApiKey(providerKeys, provider) !== null;
}

function parseOpenAiLogprobs(raw: unknown): TokenLogprobEntry[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const content = (raw as { content?: unknown }).content;
  if (!Array.isArray(content) || content.length === 0) return null;

  const entries: TokenLogprobEntry[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.token !== 'string' || typeof obj.logprob !== 'number') continue;

    const topRaw = Array.isArray(obj.top_logprobs) ? obj.top_logprobs : [];
    const topLogprobs: TopLogprobCandidate[] = [];
    for (const candidate of topRaw) {
      if (!candidate || typeof candidate !== 'object') continue;
      const c = candidate as Record<string, unknown>;
      if (typeof c.token === 'string' && typeof c.logprob === 'number') {
        topLogprobs.push({ token: c.token, logprob: c.logprob });
      }
    }
    entries.push({
      token: obj.token,
      logprob: obj.logprob,
      topLogprobs,
    });
  }

  return entries.length > 0 ? entries : null;
}

function parseOpenAiToolCalls(raw: unknown): UpstreamToolCall[] {
  if (!Array.isArray(raw)) return [];
  const toolCalls: UpstreamToolCall[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const fn = obj.function as Record<string, unknown> | undefined;
    if (!fn || typeof fn.name !== 'string') continue;

    const rawArgs = fn.arguments;
    const serializedArgs =
      typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {});

    toolCalls.push({
      id: typeof obj.id === 'string' && obj.id.length > 0 ? obj.id : `call_${i}`,
      type: 'function',
      function: {
        name: fn.name,
        arguments: serializedArgs,
      },
    });
  }
  return toolCalls;
}

async function attachOptionalRfc9421Headers(
  env: VerifierEnv,
  endpoint: string,
  method: string,
  headers: Record<string, string>,
): Promise<void> {
  if (!env.WIRESEAL_ED25519_PRIVATE_KEY?.trim()) {
    return;
  }
  try {
    const signingMaterial = await resolveSigningKeyMaterial(env);
    const signed = await signRfc9421Request({
      url: endpoint,
      method,
      privateKey: signingMaterial.privateKey,
      keyId: signingMaterial.keyId,
    });
    headers['Signature-Agent'] = signed['Signature-Agent'];
    headers['Signature-Input'] = signed['Signature-Input'];
    headers.Signature = signed.Signature;
  } catch {
    // Outbound RFC 9421 probe signing is strictly optional and non-fatal
  }
}

function googleToolSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(googleToolSchema);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'additionalProperties' && key !== '$schema')
    .map(([key, child]) => [key, googleToolSchema(child)]));
}

async function invokeGoogleAiStudio(
  env: VerifierEnv,
  providerKeys: CallerProviderKeys | undefined,
  request: UpstreamCompletionRequest,
  fetchFn: FetchLike,
): Promise<UpstreamCompletionResponse> {
  const apiKey = getCallerProviderApiKey(providerKeys, 'google-ai-studio', request.apiKey);
  if (!apiKey) {
    throw new Error(
      'Google AI Studio requires a caller-owned BYOK API key (Wireseal never uses operator AI keys)',
    );
  }

  const endpoint = `${GOOGLE_AI_STUDIO_BASE_URL}/${encodeURIComponent(request.upstreamModelId)}:generateContent`;
  // Fail-closed security invariant: never transmit Google key in URL query string
  assertNoGoogleUrlQueryKey(endpoint);

  const systemParts = request.messages
    .filter((m) => m.role === 'system' && m.content)
    .map((m) => ({ text: m.content! }));

  const contents = request.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content ?? '' }],
    }));

  const payload: Record<string, unknown> = {
    contents,
    generationConfig: {
      maxOutputTokens: request.maxTokens,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    },
  };
  if (systemParts.length > 0) {
    if (/gemma/i.test(request.upstreamModelId)) {
      const firstUser = contents.find((turn) => turn.role === 'user');
      if (firstUser) firstUser.parts.unshift(...systemParts);
      else contents.unshift({ role: 'user', parts: systemParts });
    } else {
      payload.systemInstruction = { parts: systemParts };
    }
  }
  if (request.tools && request.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: request.tools.map((t) => ({
          name: t.function.name,
          description: t.function.description ?? '',
          parameters: googleToolSchema(t.function.parameters),
        })),
      },
    ];
  }

  const rawRequestBody = JSON.stringify({
    ...payload,
    ...(request.nonce ? { _challenge_nonce: request.nonce } : {}),
  });
  const wireBody = JSON.stringify(payload);

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), request.timeoutMs ?? 20_000);

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-goog-api-key': apiKey,
    'cache-control': 'no-store',
  };
  await attachOptionalRfc9421Headers(env, endpoint, 'POST', headers);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: wireBody,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Google AI Studio redirect blocked (HTTP ${response.status})`);
    }
    const { rawResponseBody, ttftMs, latencyMs } = await readTimedBody(response, startedAt);
    if (!response.ok) {
      const safeBody = scrubSecretFromText(rawResponseBody, apiKey).slice(0, 240);
      throw new UpstreamHttpStatusError(
        'google-ai-studio',
        response.status,
        `Google AI Studio HTTP ${response.status}: ${safeBody}`,
      );
    }

    const parsed = JSON.parse(rawResponseBody) as Record<string, unknown>;
    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
    const first = (candidates[0] as Record<string, unknown> | undefined) ?? {};
    const contentObj = (first.content as Record<string, unknown> | undefined) ?? {};
    const parts = Array.isArray(contentObj.parts) ? contentObj.parts : [];

    const textParts: string[] = [];
    const toolCalls: UpstreamToolCall[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] as Record<string, unknown>;
      if (typeof part.text === 'string') {
        textParts.push(part.text);
      }
      if (part.functionCall && typeof part.functionCall === 'object') {
        const fc = part.functionCall as Record<string, unknown>;
        if (typeof fc.name === 'string') {
          toolCalls.push({
            id: `call_gemini_${i}`,
            type: 'function',
            function: {
              name: fc.name,
              arguments: JSON.stringify(fc.args ?? {}),
            },
          });
        }
      }
    }

    const usage = (parsed.usageMetadata as Record<string, unknown> | undefined) ?? {};
    const rawFinish = typeof first.finishReason === 'string' ? first.finishReason : 'STOP';
    const normalizedFinish =
      toolCalls.length > 0
        ? 'tool_calls'
        : rawFinish.toLowerCase() === 'stop'
          ? 'stop'
          : rawFinish.toLowerCase();

    return {
      text: textParts.join(''),
      modelServed:
        typeof parsed.modelVersion === 'string' && parsed.modelVersion.trim().length > 0
          ? parsed.modelVersion.trim()
          : null,
      finishReason: normalizedFinish,
      upstreamRequestId:
        response.headers.get('x-request-id') ?? response.headers.get('x-goog-request-id'),
      toolCalls,
      logprobs: null,
      promptTokens: typeof usage.promptTokenCount === 'number' ? usage.promptTokenCount : null,
      completionTokens:
        typeof usage.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : null,
      ttftMs,
      latencyMs,
      rawRequestBody,
      rawResponseBody,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** Non-streaming JSON exposes first body bytes, not a model-side generation timestamp. */
export async function readTimedBody(response: Response, startedAt: number) {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let ttftMs: number | null = null;
  let rawResponseBody = '';
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      ttftMs ??= Math.max(0, Date.now() - startedAt);
      rawResponseBody += decoder.decode(value, { stream: true });
    }
  } finally {
    reader?.releaseLock();
  }
  return { rawResponseBody: rawResponseBody + decoder.decode(), ttftMs, latencyMs: Math.max(0, Date.now() - startedAt) };
}

async function invokeOpenAiCompatible(
  env: VerifierEnv,
  providerKeys: CallerProviderKeys | undefined,
  request: UpstreamCompletionRequest,
  fetchFn: FetchLike,
): Promise<UpstreamCompletionResponse> {
  const baseEndpoint =
    request.provider === 'google-ai-studio'
      ? undefined
      : (OPENAI_COMPAT_ENDPOINTS as Partial<Record<UpstreamProviderId, string>>)[request.provider];
  if (!baseEndpoint) {
    throw new Error(`Unsupported OpenAI-compatible provider: ${request.provider}`);
  }

  const apiKey = getCallerProviderApiKey(providerKeys, request.provider, request.apiKey);
  if (!apiKey) {
    throw new Error(
      `Caller-owned credential required for provider "${request.provider}" (Wireseal never uses operator AI keys)`,
    );
  }

  let endpoint = baseEndpoint;
  let effectiveBearerToken = apiKey;
  if (request.provider === 'cloudflare-workers-ai') {
    const parsedCf = parseCloudflareByokCredential(apiKey);
    if (!parsedCf) {
      throw new Error(
        'Invalid Cloudflare Workers AI BYOK credential. Expected "<32-char-lowercase-hex-accountId>:<apiToken>"',
      );
    }
    endpoint = `https://api.cloudflare.com/client/v4/accounts/${parsedCf.accountId}/ai/v1/chat/completions`;
    effectiveBearerToken = parsedCf.apiToken;
  }

  const omitAuthorizationHeader =
    (request.provider === 'blockrun' || request.provider === 'kilo-gateway') &&
    effectiveBearerToken.toLowerCase() === 'keyless';
  const isAnonymousZeroSignupSentinel =
    omitAuthorizationHeader ||
    (request.provider === 'aihorde' && effectiveBearerToken === '0000000000');

  const effectiveMaxTokens =
    request.provider === 'aihorde'
      ? Math.max(AIHORDE_MIN_MAX_TOKENS, request.maxTokens)
      : request.maxTokens;

  const bodyObj: Record<string, unknown> = {
    model: request.upstreamModelId,
    messages: request.messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
    })),
    max_tokens: effectiveMaxTokens,
    stream: false,
  };

  if (request.provider === 'kado') {
    bodyObj.safety_identifier = 'wireseal-verifier';
  }

  if (request.temperature !== undefined) {
    bodyObj.temperature = request.temperature;
  }

  // Only forward logprobs on verified logprob-capable providers (prevents HTTP 400 on Groq/Cohere/etc.)
  const providerAllowsLogprobs = LOGPROB_CAPABLE_PROVIDERS.has(request.provider);
  if (request.logprobs && providerAllowsLogprobs) {
    bodyObj.logprobs = true;
    if (request.topLogprobs !== undefined) {
      bodyObj.top_logprobs = Math.min(20, Math.max(1, request.topLogprobs));
    }
  }

  if (request.tools && request.tools.length > 0) {
    bodyObj.tools = request.tools;
    if (request.toolChoice !== undefined) {
      bodyObj.tool_choice = request.toolChoice;
    }
  }

  const wireBody = JSON.stringify(bodyObj);
  const rawRequestBody = request.nonce
    ? JSON.stringify({ ...bodyObj, wireseal_nonce: request.nonce })
    : wireBody;

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  };
  if (!omitAuthorizationHeader) {
    headers.authorization = `Bearer ${effectiveBearerToken}`;
  }
  if (request.provider === 'openrouter') {
    headers['http-referer'] = 'https://wireseal.dev';
    headers['x-title'] = 'Wireseal Authenticity Verifier';
  } else if (request.provider === 'aihorde') {
    headers['Client-Agent'] = AIHORDE_CLIENT_AGENT;
  } else if (request.provider === 'kado') {
    headers['x-kado-web-search'] = 'off';
  } else if (request.provider === 'inpherio') {
    headers['X-Inpherio-Free-Only'] = '1';
  }
  await attachOptionalRfc9421Headers(env, endpoint, 'POST', headers);

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), request.timeoutMs ?? 20_000);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: wireBody,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Upstream ${request.provider} redirect blocked (HTTP ${response.status})`);
    }
    const { rawResponseBody, ttftMs, latencyMs } = await readTimedBody(response, startedAt);
    if (!response.ok) {
      const safeBody = isAnonymousZeroSignupSentinel
        ? rawResponseBody.slice(0, 240)
        : scrubSecretFromText(
            scrubSecretFromText(rawResponseBody, apiKey),
            effectiveBearerToken,
          ).slice(0, 240);
      throw new UpstreamHttpStatusError(
        request.provider,
        response.status,
        `Upstream ${request.provider} HTTP ${response.status}: ${safeBody}`,
      );
    }

    const parsed = JSON.parse(rawResponseBody) as Record<string, unknown>;
    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const first = (choices[0] as Record<string, unknown> | undefined) ?? {};
    const message = (first.message as Record<string, unknown> | undefined) ?? {};
    const usage = (parsed.usage as Record<string, unknown> | undefined) ?? {};

    const toolCalls = parseOpenAiToolCalls(message.tool_calls);
    const logprobs = parseOpenAiLogprobs(first.logprobs);
    const rawContent = typeof message.content === 'string' ? message.content : '';
    const rawReasoning =
      typeof message.reasoning_content === 'string'
        ? message.reasoning_content
        : typeof message.reasoning === 'string'
          ? message.reasoning
          : '';
    const text = rawContent.trim().length > 0 ? rawContent : rawReasoning;
    const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : null;

    const upstreamRequestId =
      response.headers.get('x-request-id') ??
      response.headers.get('request-id') ??
      response.headers.get('x-openrouter-request-id') ??
      (typeof parsed.id === 'string' ? parsed.id : null);

    return {
      text,
      modelServed:
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model.trim()
          : null,
      finishReason,
      upstreamRequestId,
      toolCalls,
      logprobs,
      promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : null,
      completionTokens:
        typeof usage.completion_tokens === 'number' ? usage.completion_tokens : null,
      ttftMs,
      latencyMs,
      rawRequestBody,
      rawResponseBody,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function createUpstreamInvoker(
  env: VerifierEnv,
  fetchFn: FetchLike = (input, init) => globalThis.fetch(input, init),
  providerKeys?: CallerProviderKeys,
): UpstreamInvoker {
  return {
    async invoke(request: UpstreamCompletionRequest): Promise<UpstreamCompletionResponse> {
      if (request.provider === 'google-ai-studio') {
        return invokeGoogleAiStudio(env, providerKeys, request, fetchFn);
      }
      return invokeOpenAiCompatible(env, providerKeys, request, fetchFn);
    },
  };
}
