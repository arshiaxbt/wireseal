import { isCardFreeCloudflareSlug, type UpstreamProviderId } from '@wireseal/shared';
import type {
  TokenLogprobEntry,
  TopLogprobCandidate,
  UpstreamCompletionRequest,
  UpstreamCompletionResponse,
  UpstreamInvoker,
  UpstreamToolCall,
  VerifierEnv,
} from '../types.js';

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

const OPENAI_COMPAT_ENDPOINTS: Partial<Record<UpstreamProviderId, string>> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  pollinations: 'https://text.pollinations.ai/openai',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1/chat/completions',
};

const GOOGLE_AI_STUDIO_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function assertNoGoogleUrlQueryKey(url: string): void {
  const parsed = new URL(url);
  if (parsed.searchParams.has('key') || /[?&]key=/i.test(url)) {
    throw new Error(
      'Security violation: Google AI Studio API keys must NEVER be passed via ?key= URL query parameters; use x-goog-api-key header exclusively',
    );
  }
}

export function getProviderApiKey(
  env: VerifierEnv,
  provider: UpstreamProviderId,
): string | null {
  switch (provider) {
    case 'cloudflare-workers-ai':
      return env.AI ? '__cf_ai_binding__' : null;
    case 'groq':
      return env.GROQ_API_KEY?.trim() || null;
    case 'openrouter':
      return env.OPENROUTER_API_KEY?.trim() || null;
    case 'pollinations':
      // Pollinations supports zero-key free tier; optional token enhances rate limits.
      return env.POLLINATIONS_API_KEY?.trim() || '__pollinations_public__';
    case 'google-ai-studio':
      return env.GOOGLE_AI_STUDIO_API_KEY?.trim() || null;
    case 'nvidia-nim':
      return env.NVIDIA_NIM_API_KEY?.trim() || null;
    default:
      return null;
  }
}

export function isProviderConfigured(
  env: VerifierEnv,
  provider: UpstreamProviderId,
): boolean {
  return getProviderApiKey(env, provider) !== null;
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

function extractWorkersAiResult(
  rawResult: unknown,
  requestedModel: string,
  rawRequestBody: string,
  latencyMs: number,
): UpstreamCompletionResponse {
  const rawResponseBody = JSON.stringify(rawResult ?? {});

  // Workers AI may return OpenAI-compatible choices or legacy `{ response, tool_calls, usage }`
  if (rawResult && typeof rawResult === 'object') {
    const obj = rawResult as Record<string, unknown>;

    if (Array.isArray(obj.choices) && obj.choices.length > 0) {
      const choice = obj.choices[0] as Record<string, unknown>;
      const message = (choice.message as Record<string, unknown> | undefined) ?? {};
      const usage = (obj.usage as Record<string, unknown> | undefined) ?? {};
      const toolCalls = parseOpenAiToolCalls(message.tool_calls);
      const logprobs = parseOpenAiLogprobs(choice.logprobs);
      const text = typeof message.content === 'string' ? message.content : '';
      const finishReason =
        typeof choice.finish_reason === 'string'
          ? choice.finish_reason
          : toolCalls.length > 0
            ? 'tool_calls'
            : 'stop';

      return {
        text,
        modelServed: typeof obj.model === 'string' ? obj.model : requestedModel,
        finishReason,
        upstreamRequestId: typeof obj.id === 'string' ? obj.id : null,
        toolCalls,
        logprobs,
        promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : null,
        completionTokens:
          typeof usage.completion_tokens === 'number' ? usage.completion_tokens : null,
        ttftMs: latencyMs,
        latencyMs,
        rawRequestBody,
        rawResponseBody,
      };
    }

    const legacyText = typeof obj.response === 'string' ? obj.response : '';
    const legacyToolCalls = parseOpenAiToolCalls(obj.tool_calls);
    const usage = (obj.usage as Record<string, unknown> | undefined) ?? {};
    const logprobs = parseOpenAiLogprobs(obj.logprobs);

    return {
      text: legacyText,
      modelServed: typeof obj.model === 'string' ? obj.model : requestedModel,
      finishReason: legacyToolCalls.length > 0 ? 'tool_calls' : 'stop',
      upstreamRequestId: typeof obj.id === 'string' ? obj.id : null,
      toolCalls: legacyToolCalls,
      logprobs,
      promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : null,
      completionTokens:
        typeof usage.completion_tokens === 'number' ? usage.completion_tokens : null,
      ttftMs: latencyMs,
      latencyMs,
      rawRequestBody,
      rawResponseBody,
    };
  }

  return {
    text: typeof rawResult === 'string' ? rawResult : '',
    modelServed: requestedModel,
    finishReason: 'stop',
    upstreamRequestId: null,
    toolCalls: [],
    logprobs: null,
    promptTokens: null,
    completionTokens: null,
    ttftMs: latencyMs,
    latencyMs,
    rawRequestBody,
    rawResponseBody,
  };
}

async function invokeCloudflareWorkersAi(
  env: VerifierEnv,
  request: UpstreamCompletionRequest,
): Promise<UpstreamCompletionResponse> {
  if (!isCardFreeCloudflareSlug(request.upstreamModelId)) {
    throw new Error(
      `Refusing paid-gated Cloudflare Workers AI slug "${request.upstreamModelId}": only verified card-free slugs are permitted on Zero-Card accounts`,
    );
  }
  if (!env.AI) {
    throw new Error('Cloudflare Workers AI binding (`AI`) is not configured');
  }

  const inputs: Record<string, unknown> = {
    messages: request.messages.map((m) => ({
      role: m.role,
      content: m.content ?? '',
      ...(m.name ? { name: m.name } : {}),
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
    })),
    max_tokens: request.maxTokens,
    stream: false,
  };

  if (request.temperature !== undefined) {
    inputs.temperature = request.temperature;
  }
  if (request.logprobs) {
    inputs.logprobs = true;
    if (request.topLogprobs !== undefined) {
      inputs.top_logprobs = Math.min(20, Math.max(1, request.topLogprobs));
    }
  }
  if (request.tools && request.tools.length > 0) {
    inputs.tools = request.tools;
    if (request.toolChoice !== undefined) {
      inputs.tool_choice = request.toolChoice;
    }
  }

  const rawRequestBody = JSON.stringify({
    model: request.upstreamModelId,
    ...inputs,
    ...(request.nonce ? { wireseal_nonce: request.nonce } : {}),
  });

  const startedAt = Date.now();
  const result = await env.AI.run(request.upstreamModelId, inputs);
  const latencyMs = Math.max(0, Date.now() - startedAt);

  return extractWorkersAiResult(result, request.upstreamModelId, rawRequestBody, latencyMs);
}

async function invokeGoogleAiStudio(
  env: VerifierEnv,
  request: UpstreamCompletionRequest,
  fetchFn: FetchLike,
): Promise<UpstreamCompletionResponse> {
  const apiKey = env.GOOGLE_AI_STUDIO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GOOGLE_AI_STUDIO_API_KEY is not configured');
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
    payload.systemInstruction = { parts: systemParts };
  }
  if (request.tools && request.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: request.tools.map((t) => ({
          name: t.function.name,
          description: t.function.description ?? '',
          parameters: t.function.parameters,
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

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
        'cache-control': 'no-store',
      },
      body: wireBody,
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const rawResponseBody = await response.text();
    if (!response.ok) {
      throw new Error(
        `Google AI Studio HTTP ${response.status}: ${rawResponseBody.slice(0, 240)}`,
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
      toolCalls.length > 0 ? 'tool_calls' : rawFinish.toLowerCase() === 'stop' ? 'stop' : rawFinish.toLowerCase();

    return {
      text: textParts.join(''),
      modelServed:
        typeof parsed.modelVersion === 'string' ? parsed.modelVersion : request.upstreamModelId,
      finishReason: normalizedFinish,
      upstreamRequestId: response.headers.get('x-request-id') ?? response.headers.get('x-goog-request-id'),
      toolCalls,
      logprobs: null,
      promptTokens: typeof usage.promptTokenCount === 'number' ? usage.promptTokenCount : null,
      completionTokens:
        typeof usage.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : null,
      ttftMs: latencyMs,
      latencyMs,
      rawRequestBody,
      rawResponseBody,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function invokeOpenAiCompatible(
  env: VerifierEnv,
  request: UpstreamCompletionRequest,
  fetchFn: FetchLike,
): Promise<UpstreamCompletionResponse> {
  const endpoint = OPENAI_COMPAT_ENDPOINTS[request.provider];
  if (!endpoint) {
    throw new Error(`Unsupported OpenAI-compatible provider: ${request.provider}`);
  }

  const apiKey = getProviderApiKey(env, request.provider);
  if (!apiKey) {
    throw new Error(`API key not configured for provider "${request.provider}"`);
  }

  const bodyObj: Record<string, unknown> = {
    model: request.upstreamModelId,
    messages: request.messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
    })),
    max_tokens: request.maxTokens,
    stream: false,
  };

  if (request.temperature !== undefined) {
    bodyObj.temperature = request.temperature;
  }

  // Groq returns HTTP 400 when `logprobs` is sent; strictly strip it for Groq / Pollinations.
  const providerAllowsLogprobs =
    request.provider !== 'groq' && request.provider !== 'pollinations';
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
  if (apiKey !== '__pollinations_public__') {
    headers.authorization = `Bearer ${apiKey}`;
  }
  if (request.provider === 'openrouter') {
    headers['http-referer'] = 'https://wireseal.dev';
    headers['x-title'] = 'Wireseal Authenticity Verifier';
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), request.timeoutMs ?? 20_000);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: wireBody,
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const rawResponseBody = await response.text();
    if (!response.ok) {
      throw new Error(
        `Upstream ${request.provider} HTTP ${response.status}: ${rawResponseBody.slice(0, 240)}`,
      );
    }

    const parsed = JSON.parse(rawResponseBody) as Record<string, unknown>;
    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const first = (choices[0] as Record<string, unknown> | undefined) ?? {};
    const message = (first.message as Record<string, unknown> | undefined) ?? {};
    const usage = (parsed.usage as Record<string, unknown> | undefined) ?? {};

    const toolCalls = parseOpenAiToolCalls(message.tool_calls);
    const logprobs = parseOpenAiLogprobs(first.logprobs);
    const text = typeof message.content === 'string' ? message.content : '';
    const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : null;

    const upstreamRequestId =
      response.headers.get('x-request-id') ??
      response.headers.get('request-id') ??
      (typeof parsed.id === 'string' ? parsed.id : null);

    return {
      text,
      modelServed: typeof parsed.model === 'string' ? parsed.model : request.upstreamModelId,
      finishReason,
      upstreamRequestId,
      toolCalls,
      logprobs,
      promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : null,
      completionTokens:
        typeof usage.completion_tokens === 'number' ? usage.completion_tokens : null,
      ttftMs: latencyMs,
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
): UpstreamInvoker {
  return {
    async invoke(request: UpstreamCompletionRequest): Promise<UpstreamCompletionResponse> {
      if (request.provider === 'cloudflare-workers-ai') {
        return invokeCloudflareWorkersAi(env, request);
      }
      if (request.provider === 'google-ai-studio') {
        return invokeGoogleAiStudio(env, request, fetchFn);
      }
      return invokeOpenAiCompatible(env, request, fetchFn);
    },
  };
}
