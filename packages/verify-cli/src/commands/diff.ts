// SPDX-License-Identifier: Apache-2.0
import {
  computeJensenShannonDivergence,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SILENT_SWAP,
  isValidReceiptModelMatch,
  logprobsToDistribution,
  parseCloudflareByokCredential,
  resolveMediaModelOrAlias,
  resolveModelOrAlias,
  sha256Hex,
} from '@wireseal/shared';
import {
  DEFAULT_API_BASE_URL,
  normalizeApiBaseUrl,
  parseCountHeader,
  type FetchLike,
} from '../lib/http.js';
import {
  buildDiffPromptSuite,
  compareLogprobs,
  computeTextJaccard,
  parseOpenAIChatResponse,
  validateToolCallSchema,
  type BlindPromptCase,
  type ParsedChatResponse,
} from '../lib/probes.js';
import { runReceiptVerificationWithRetry } from './receipt.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export const SUPPORTED_DIFF_PROVIDERS = [
  'openrouter',
  'google-ai-studio',
  'google',
  'nvidia-nim',
  'groq',
  'cloudflare-workers-ai',
  'kilo-gateway',
  'requesty',
  'cohere',
  'vaaya',
  'clod',
  'freeinference',
  'orcarouter',
  'bazaarlink',
  'nous-portal',
  'amd-token-factory',
  'modelscope',
  'coarena',
  'kado',
  'aihorde',
  'blockrun',
  'munito',
  'tokenrouter',
  'dl-new',
  'kitani',
  'tokenharbor',
  'zro',
  'waterfall',
  'llmtr',
  'gonka',
  'runcrate',
  'routeway',
  'merkium',
  'opentyphoon',
  'plugsky',
  'malibu',
  'synap402',
  'moondream',
  'inpherio',
  'siliconflow',
  'llm-kiwi',
  'z-ai',
  'inferaft',
  'openai',
  'deepseek',
] as const;

const LOGPROB_SUPPORTED_DIFF_PROVIDERS = new Set<DiffProvider>([
  'openrouter',
  'modelscope',
  'openai',
  'deepseek',
]);

export type DiffProvider = (typeof SUPPORTED_DIFF_PROVIDERS)[number];

export interface DiffCommandOptions {
  readonly model: string;
  readonly byokKey: string;
  readonly provider: DiffProvider;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly prompts?: number;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface DiffPromptComparison {
  readonly promptId: string;
  readonly kind: 'behavioral' | 'tool-call' | 'logprob';
  readonly officialLatencyMs: number;
  readonly wiresealLatencyMs: number;
  readonly latencyDeltaMs: number;
  readonly officialOk: boolean;
  readonly wiresealOk: boolean;
  readonly textJaccard: number | null;
  readonly logprobOverlapRatio: number | null;
  readonly logprobMeanAbsDelta: number | null;
  readonly logprobJsDivergence: number | null;
  readonly toolSchemaConsistent: boolean | null;
  readonly receiptId: string | null;
  readonly receiptSignatureValid: boolean | null;
  readonly silentFallbackDetected: boolean;
}

export interface DiffResult {
  readonly ok: boolean;
  readonly verdict: 'consistent' | 'suspicious' | 'failed';
  readonly model: string;
  readonly provider: DiffProvider;
  readonly promptsRun: number;
  readonly allReceiptsVerified: boolean;
  readonly silentFallbackDetected: boolean;
  readonly avgOfficialLatencyMs: number;
  readonly avgWiresealLatencyMs: number;
  readonly comparisons: readonly DiffPromptComparison[];
  readonly errors: readonly string[];
}

export function isSupportedDiffProvider(value: string): value is DiffProvider {
  return (SUPPORTED_DIFF_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Hard security invariant: ensures the user's local BYOK key is NEVER transmitted
 * to Wireseal in URL, headers, or request body.
 */
function assertNoByokLeakToWireseal(
  url: string,
  headers: Readonly<Record<string, string>>,
  body: string,
  byokKey: string,
): void {
  if (!byokKey) return;
  const parsedCf = parseCloudflareByokCredential(byokKey);
  const secrets = parsedCf ? [byokKey, parsedCf.apiToken] : [byokKey];
  for (const secret of secrets) {
    if (url.includes(secret) || body.includes(secret)) {
      throw new Error('SECURITY VIOLATION: Refusing to transmit local BYOK key to Wireseal URL');
    }
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === 'x-provider-key' || v.includes(secret)) {
        throw new Error('SECURITY VIOLATION: Refusing to transmit local BYOK key in Wireseal headers');
      }
    }
  }
}

function resolveOfficialModelId(provider: DiffProvider, model: string): string {
  const providerKey = provider === 'google' ? 'google-ai-studio' : provider;
  const resolved = resolveModelOrAlias(model);
  if (resolved) {
    const matchedRoute = resolved.model.routes.find((r) => r.provider === providerKey);
    if (matchedRoute) {
      return matchedRoute.upstreamModelId;
    }
  }
  const mediaResolved = resolveMediaModelOrAlias(model);
  if (mediaResolved) {
    const matchedRoute = mediaResolved.model.routes.find((r) => r.provider === providerKey);
    if (matchedRoute) {
      return matchedRoute.upstreamModelId;
    }
  }
  if ((provider === 'google' || provider === 'google-ai-studio') && model.startsWith('google/')) {
    return model.slice('google/'.length);
  }
  return model;
}

function getOfficialEndpoint(
  provider: DiffProvider,
  model: string,
  cfAccountId?: string,
): string {
  switch (provider) {
    case 'groq':
      return 'https://api.groq.com/openai/v1/chat/completions';
    case 'openrouter':
      return 'https://openrouter.ai/api/v1/chat/completions';
    case 'nvidia-nim':
      return 'https://integrate.api.nvidia.com/v1/chat/completions';
    case 'cloudflare-workers-ai':
      if (!cfAccountId) {
        throw new Error(
          'Invalid Cloudflare Workers AI BYOK credential. Expected "<32-char-lowercase-hex-accountId>:<apiToken>"',
        );
      }
      return `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/v1/chat/completions`;
    case 'kilo-gateway':
      return 'https://ai-gateway.kilo.ai/api/v1/chat/completions';
    case 'requesty':
      return 'https://router.requesty.ai/v1/chat/completions';
    case 'cohere':
      return 'https://api.cohere.com/compatibility/v1/chat/completions';
    case 'vaaya':
      return 'https://vaaya.ai/api/llm/v1/chat/completions';
    case 'clod':
      return 'https://api.clod.io/v1/chat/completions';
    case 'freeinference':
      return 'https://freeinference.org/v1/chat/completions';
    case 'orcarouter':
      return 'https://api.orcarouter.ai/v1/chat/completions';
    case 'bazaarlink':
      return 'https://api.bazaarlink.ai/v1/chat/completions';
    case 'nous-portal':
      return 'https://inference-api.nousresearch.com/v1/chat/completions';
    case 'amd-token-factory':
      return 'https://developer.amd.com.cn/radeon/api/v1/chat/completions';
    case 'modelscope':
      return 'https://api-inference.modelscope.cn/v1/chat/completions';
    case 'coarena':
      return 'https://coarena.ai/api/v1/chat/completions';
    case 'kado':
      return 'https://api.kado.so/v1/chat/completions';
    case 'aihorde':
      return 'https://oai.aihorde.net/v1/chat/completions';
    case 'blockrun':
      return 'https://blockrun.ai/api/v1/chat/completions';
    case 'munito':
      return 'https://api.munito.ai/inference/v1/chat/completions';
    case 'tokenrouter':
      return 'https://api.tokenrouter.com/v1/chat/completions';
    case 'dl-new':
      return 'https://api.dl.new/v1/chat/completions';
    case 'kitani':
      return 'https://api.kitani.ai/v1/chat/completions';
    case 'tokenharbor':
      return 'https://tokenharbor.ai/v1/chat/completions';
    case 'zro':
      return 'https://zro.moonmath.ai/v1/chat/completions';
    case 'waterfall':
      return 'https://api.getwaterfall.org/v1/chat/completions';
    case 'llmtr':
      return 'https://llmtr.com/v1/chat/completions';
    case 'gonka':
      return 'https://proxy.gonkabroker.com/v1/chat/completions';
    case 'runcrate':
      return 'https://api.runcrate.ai/v1/chat/completions';
    case 'routeway':
      return 'https://api.routeway.ai/v1/chat/completions';
    case 'merkium':
      return 'https://chat.merkium.nl/api/v1/chat/completions';
    case 'opentyphoon':
      return 'https://api.opentyphoon.ai/v1/chat/completions';
    case 'plugsky':
      return 'https://api.plugsky.com/v1/chat/completions';
    case 'malibu':
      return 'https://api.malibu.tech/v1/chat/completions';
    case 'synap402':
      return 'https://synap402.com/v1/chat/completions';
    case 'moondream':
      return 'https://api.moondream.ai/v1/chat/completions';
    case 'inpherio':
      return 'https://inpherio.co.uk/v1/chat/completions';
    case 'siliconflow':
      return 'https://api.siliconflow.cn/v1/chat/completions';
    case 'llm-kiwi':
      return 'https://api.llm.kiwi/v1/chat/completions';
    case 'z-ai':
      return 'https://api.z.ai/api/paas/v4/chat/completions';
    case 'inferaft':
      return 'https://inferaft.com/v1/chat/completions';
    case 'openai':
      return 'https://api.openai.com/v1/chat/completions';
    case 'deepseek':
      return 'https://api.deepseek.com/chat/completions';
    case 'google':
    case 'google-ai-studio':
      // SECURITY: Never include `?key=` in URL query parameters! Key goes ONLY in `x-goog-api-key` header.
      return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  }
}

function parseGoogleGenerateContentResponse(json: unknown, model: string): ParsedChatResponse {
  if (!json || typeof json !== 'object') {
    return { text: '', finishReason: null, model, toolCalls: [], topLogprobs: [] };
  }
  const obj = json as Record<string, unknown>;
  const candidates = Array.isArray(obj['candidates']) ? obj['candidates'] : [];
  const first = (candidates[0] && typeof candidates[0] === 'object'
    ? candidates[0]
    : {}) as Record<string, unknown>;
  const finishReason =
    typeof first['finishReason'] === 'string' ? first['finishReason'] : null;
  const content = (first['content'] && typeof first['content'] === 'object'
    ? first['content']
    : {}) as Record<string, unknown>;
  const parts = Array.isArray(content['parts']) ? content['parts'] : [];

  const textParts: string[] = [];
  const toolCalls: Array<{
    readonly name: string;
    readonly rawArguments: string;
    readonly parsedArguments: Record<string, unknown> | null;
  }> = [];

  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const p = part as Record<string, unknown>;
    if (typeof p['text'] === 'string') {
      textParts.push(p['text']);
    }
    if (p['functionCall'] && typeof p['functionCall'] === 'object') {
      const fc = p['functionCall'] as Record<string, unknown>;
      const name = typeof fc['name'] === 'string' ? fc['name'] : '';
      const args =
        fc['args'] && typeof fc['args'] === 'object' && !Array.isArray(fc['args'])
          ? (fc['args'] as Record<string, unknown>)
          : null;
      toolCalls.push({
        name,
        rawArguments: args ? JSON.stringify(args) : '',
        parsedArguments: args,
      });
    }
  }

  return {
    text: textParts.join(''),
    finishReason,
    model,
    toolCalls,
    topLogprobs: [],
  };
}

function validResponse(json: unknown): boolean {
  return !!json && typeof json === 'object' && !Array.isArray(json) &&
    (!('error' in json) || json.error == null);
}

async function callOfficialUpstream(
  provider: DiffProvider,
  model: string,
  byokKey: string,
  promptCase: BlindPromptCase,
  fetchFn: FetchLike,
): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly latencyMs: number;
  readonly parsed: ParsedChatResponse;
}> {
  const officialModel = resolveOfficialModelId(provider, model);
  let effectiveBearerToken = byokKey;
  let cfAccountId: string | undefined;

  if (provider === 'cloudflare-workers-ai') {
    const parsedCf = parseCloudflareByokCredential(byokKey);
    if (!parsedCf) {
      throw new Error(
        'Invalid Cloudflare Workers AI BYOK credential. Expected "<32-char-lowercase-hex-accountId>:<apiToken>"',
      );
    }
    cfAccountId = parsedCf.accountId;
    effectiveBearerToken = parsedCf.apiToken;
  }

  const url = getOfficialEndpoint(provider, officialModel, cfAccountId);

  if (provider === 'google' || provider === 'google-ai-studio') {
    const bodyObj: Record<string, unknown> = {
      contents: promptCase.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        maxOutputTokens: promptCase.maxTokens,
        temperature: promptCase.temperature,
      },
    };
    if (promptCase.tools) {
      bodyObj['tools'] = [
        {
          functionDeclarations: promptCase.tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parameters: t.function.parameters,
          })),
        },
      ];
    }

    const startedAt = performance.now();
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': byokKey,
      },
      body: JSON.stringify(bodyObj),
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return {
      ok: res.ok && validResponse(json),
      status: res.status,
      latencyMs,
      parsed: parseGoogleGenerateContentResponse(json, officialModel),
    };
  }

  // OpenAI-compatible upstream (all 36 non-Google V4.1 LLM providers + openai/deepseek)
  const effectiveMaxTokens =
    provider === 'aihorde' ? Math.max(16, promptCase.maxTokens) : promptCase.maxTokens;
  const payload: Record<string, unknown> = {
    model: officialModel,
    messages: promptCase.messages,
    max_tokens: effectiveMaxTokens,
    temperature: promptCase.temperature,
    stream: false,
  };
  if (provider === 'kado') {
    payload['safety_identifier'] = 'wireseal-verify-cli';
  }
  if (promptCase.tools) {
    payload['tools'] = promptCase.tools;
    payload['tool_choice'] = 'auto';
  }
  // Only request logprobs on providers that support them (avoid 400 on Groq, Cohere, etc.)
  if (promptCase.requestLogprobs && LOGPROB_SUPPORTED_DIFF_PROVIDERS.has(provider)) {
    payload['logprobs'] = true;
    payload['top_logprobs'] = 5;
  }

  const omitAuthorization =
    provider === 'blockrun' && effectiveBearerToken.trim().toLowerCase() === 'keyless';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!omitAuthorization) {
    headers['Authorization'] = `Bearer ${effectiveBearerToken}`;
  }
  if (provider === 'aihorde') {
    headers['Client-Agent'] = 'wireseal:1.0:https://wireseal.dev';
  } else if (provider === 'kado') {
    headers['x-kado-web-search'] = 'off';
  } else if (provider === 'inpherio') {
    headers['X-Inpherio-Free-Only'] = '1';
  }

  const startedAt = performance.now();
  const res = await fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const latencyMs = Math.round(performance.now() - startedAt);
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  return {
    ok: res.ok && validResponse(json),
    status: res.status,
    latencyMs,
    parsed: parseOpenAIChatResponse(json),
  };
}

async function callWiresealGateway(
  apiBase: string,
  model: string,
  apiKey: string | undefined,
  byokKey: string,
  provider: DiffProvider,
  promptCase: BlindPromptCase,
  fetchFn: FetchLike,
): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly latencyMs: number;
  readonly parsed: ParsedChatResponse;
  readonly receiptId: string | null;
  readonly requestBody: string;
  readonly silentFallbackDetected: boolean;
}> {
  const url = `${apiBase}/v1/chat/completions`;
  const payload: Record<string, unknown> = {
    model,
    messages: promptCase.messages,
    max_tokens: promptCase.maxTokens,
    temperature: promptCase.temperature,
    stream: false,
  };
  if (promptCase.tools) {
    payload['tools'] = promptCase.tools;
    payload['tool_choice'] = 'auto';
  }
  if (promptCase.requestLogprobs && LOGPROB_SUPPORTED_DIFF_PROVIDERS.has(provider)) {
    payload['logprobs'] = true;
    payload['top_logprobs'] = 5;
  }

  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [HEADER_WIRESEAL_PERSIST_RECEIPT]: 'true',
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  // Enforce strict anti-leak invariant before touching the network
  assertNoByokLeakToWireseal(url, headers, body, byokKey);

  const startedAt = performance.now();
  const res = await fetchFn(url, {
    method: 'POST',
    headers,
    body,
  });
  const latencyMs = Math.round(performance.now() - startedAt);
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  const receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
  const requested = res.headers.get(HEADER_WIRESEAL_MODEL_REQUESTED);
  const served = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
  const silentSwapHeader = res.headers.get(HEADER_WIRESEAL_SILENT_SWAP);
  const failoverCountHeader = res.headers.get(HEADER_WIRESEAL_FAILOVER_COUNT);
  const silentSwapFromHeader = silentSwapHeader?.trim().toLowerCase() === 'true';

  let silentFallbackDetected = false;
  if (requested && served) {
    const match = isValidReceiptModelMatch({
      modelRequested: requested,
      modelServed: served,
      silentSwapDetected: silentSwapFromHeader,
      failoverCount: parseCountHeader(failoverCountHeader),
    });
    silentFallbackDetected = !match.ok;
  }

  return {
    ok: res.ok && validResponse(json),
    status: res.status,
    latencyMs,
    parsed: parseOpenAIChatResponse(json),
    receiptId,
    requestBody: body,
    silentFallbackDetected,
  };
}

export async function runDiffAudit(options: DiffCommandOptions): Promise<DiffResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBase = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const model = options.model.trim();
  const byokKey = options.byokKey.trim();
  const promptCount = options.prompts ?? 3;
  const errors: string[] = [];

  if (!model) {
    errors.push('Missing model argument');
  }
  if (!byokKey) {
    errors.push('Missing --byok <official-key> argument');
  }
  if (errors.length > 0) {
    return {
      ok: false,
      verdict: 'failed',
      model,
      provider: options.provider,
      promptsRun: 0,
      allReceiptsVerified: false,
      silentFallbackDetected: false,
      avgOfficialLatencyMs: 0,
      avgWiresealLatencyMs: 0,
      comparisons: [],
      errors,
    };
  }

  const suite = buildDiffPromptSuite(promptCount);
  const comparisons: DiffPromptComparison[] = [];
  let silentFallbackDetected = false;
  let receiptsChecked = 0;
  let receiptsPassed = 0;
  let suspiciousSignals = 0;

  for (const promptCase of suite) {
    // Fire identical randomized prompt simultaneously to Official Upstream & Wireseal Gateway
    const [official, wireseal] = await Promise.all([
      callOfficialUpstream(options.provider, model, byokKey, promptCase, fetchFn),
      callWiresealGateway(
        apiBase,
        model,
        options.apiKey,
        byokKey,
        options.provider,
        promptCase,
        fetchFn,
      ),
    ]);

    let promptSilentFallback = wireseal.silentFallbackDetected;
    if (promptSilentFallback) {
      silentFallbackDetected = true;
      errors.push(`Silent fallback detected on prompt ${promptCase.id}`);
    }

    if (!official.ok) {
      const reason = official.status < 300 ? 'invalid JSON response' : `HTTP ${official.status}`;
      errors.push(`Official ${options.provider} call failed: ${reason} (${promptCase.id})`);
    }
    if (!wireseal.ok) {
      const reason = wireseal.status < 300 ? 'invalid JSON response' : `HTTP ${wireseal.status}`;
      errors.push(`Wireseal gateway call failed: ${reason} (${promptCase.id})`);
    }

    let receiptSignatureValid: boolean | null = null;
    if (wireseal.receiptId && wireseal.ok) {
      receiptsChecked++;
      const receiptResult = await runReceiptVerificationWithRetry({
        receiptId: wireseal.receiptId,
        apiBaseUrl: apiBase,
        fetchFn,
      });
      receiptSignatureValid = receiptResult.ok && receiptResult.signatureValid;
      if (receiptResult.receipt) {
        if (!promptSilentFallback && receiptResult.silentFallbackDetected) {
          promptSilentFallback = true;
          silentFallbackDetected = true;
          errors.push(`Silent fallback/swap detected in signed receipt on prompt ${promptCase.id}`);
        }
        const localReqHash = await sha256Hex(wireseal.requestBody);
        if (receiptResult.receipt.requestSha256 !== localReqHash) {
          receiptSignatureValid = false;
          errors.push(
            `Wireseal receipt ${wireseal.receiptId} requestSha256 mismatch (possible receipt replay)`,
          );
        }
      }
      if (receiptSignatureValid) {
        receiptsPassed++;
      } else if (receiptResult.errors.length > 0) {
        errors.push(
          `Wireseal receipt ${wireseal.receiptId} failed signature verification: ${receiptResult.errors.join('; ')}`,
        );
      }
    }

    const logprobComp = compareLogprobs(
      official.parsed.topLogprobs,
      wireseal.parsed.topLogprobs,
    );
    const logprobJsDivergence = logprobComp.available
      ? Number(
          computeJensenShannonDivergence(
            logprobsToDistribution(official.parsed.topLogprobs),
            logprobsToDistribution(wireseal.parsed.topLogprobs),
          ).toFixed(4),
        )
      : null;

    let toolSchemaConsistent: boolean | null = null;
    if (promptCase.kind === 'tool-call' && official.ok && wireseal.ok) {
      const expectedName = promptCase.expectedToolName ?? 'get_current_weather';
      const requiredArgs = promptCase.requiredToolArgs ?? ['city', 'unit'];
      const offValid = validateToolCallSchema(official.parsed, expectedName, requiredArgs).valid;
      const wsValid = validateToolCallSchema(wireseal.parsed, expectedName, requiredArgs).valid;
      toolSchemaConsistent = offValid === wsValid && wsValid;
      if (offValid && !wsValid) {
        suspiciousSignals++;
      }
    }

    const textJaccard =
      official.ok && wireseal.ok && official.parsed.text.trim() && wireseal.parsed.text.trim()
        ? computeTextJaccard(official.parsed.text, wireseal.parsed.text)
        : null;

    if (official.ok && wireseal.ok && textJaccard === null &&
        !logprobComp.available && toolSchemaConsistent !== true) {
      errors.push(`No comparable evidence for prompt ${promptCase.id}`);
    }

    if (
      logprobComp.available &&
      logprobComp.overlapRatio !== null &&
      logprobComp.overlapRatio < 0.2
    ) {
      suspiciousSignals++;
    }

    comparisons.push({
      promptId: promptCase.id,
      kind: promptCase.kind,
      officialLatencyMs: official.latencyMs,
      wiresealLatencyMs: wireseal.latencyMs,
      latencyDeltaMs: wireseal.latencyMs - official.latencyMs,
      officialOk: official.ok,
      wiresealOk: wireseal.ok,
      textJaccard,
      logprobOverlapRatio: logprobComp.overlapRatio,
      logprobMeanAbsDelta: logprobComp.meanAbsDelta,
      logprobJsDivergence,
      toolSchemaConsistent,
      receiptId: wireseal.receiptId,
      receiptSignatureValid,
      silentFallbackDetected: promptSilentFallback,
    });
  }

  const avgOfficialLatencyMs =
    comparisons.length > 0
      ? Math.round(
          comparisons.reduce((sum, c) => sum + c.officialLatencyMs, 0) / comparisons.length,
        )
      : 0;
  const avgWiresealLatencyMs =
    comparisons.length > 0
      ? Math.round(
          comparisons.reduce((sum, c) => sum + c.wiresealLatencyMs, 0) / comparisons.length,
        )
      : 0;

  const allReceiptsVerified = receiptsChecked > 0 && receiptsPassed === receiptsChecked;

  let verdict: 'consistent' | 'suspicious' | 'failed';
  if (!comparisons.length) errors.push('No comparison probes were run');
  if (errors.length > 0 || silentFallbackDetected) {
    verdict = 'failed';
  } else if (suspiciousSignals > 0) {
    verdict = 'suspicious';
  } else {
    verdict = 'consistent';
  }

  return {
    ok: verdict === 'consistent',
    verdict,
    model,
    provider: options.provider,
    promptsRun: comparisons.length,
    allReceiptsVerified,
    silentFallbackDetected,
    avgOfficialLatencyMs,
    avgWiresealLatencyMs,
    comparisons,
    errors,
  };
}

export function formatDiffResult(result: DiffResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [];

  const badge =
    result.verdict === 'consistent'
      ? s.passBadge('CONSISTENT')
      : result.verdict === 'suspicious'
        ? s.warnBadge('SUSPICIOUS')
        : s.failBadge('FAILED');

  lines.push(`${s.bold('wireseal-verify diff')}  ${badge}`);
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Model', s.bold(result.model)));
  lines.push(formatKvLine(s, 'Official Upstream', `${result.provider} (local BYOK key — never sent to Wireseal)`));
  lines.push(formatKvLine(s, 'Prompts Audited', String(result.promptsRun)));
  lines.push(
    formatKvLine(
      s,
      'Avg Latency',
      `official ${result.avgOfficialLatencyMs}ms · wireseal ${result.avgWiresealLatencyMs}ms (${result.avgWiresealLatencyMs - result.avgOfficialLatencyMs >= 0 ? '+' : ''}${result.avgWiresealLatencyMs - result.avgOfficialLatencyMs}ms)`,
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Wireseal Receipts',
      result.allReceiptsVerified ? s.emerald('ALL VERIFIED (Ed25519)') : s.amber('INCOMPLETE / FAILED'),
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Silent Fallback',
      result.silentFallbackDetected ? s.red('DETECTED') : s.emerald('NONE'),
    ),
  );
  lines.push(formatDivider(s));

  for (const c of result.comparisons) {
    const metrics: string[] = [];
    if (c.logprobOverlapRatio !== null) {
      metrics.push(`logprob-overlap=${(c.logprobOverlapRatio * 100).toFixed(0)}%`);
    }
    if (c.logprobJsDivergence !== null) {
      metrics.push(`d_js=${c.logprobJsDivergence.toFixed(4)}`);
    }
    if (c.toolSchemaConsistent !== null) {
      metrics.push(`tool-schema=${c.toolSchemaConsistent ? 'match' : 'mismatch'}`);
    }
    if (c.textJaccard !== null) {
      metrics.push(`text-sim=${(c.textJaccard * 100).toFixed(0)}%`);
    }
    const statusLabel = c.officialOk && c.wiresealOk ? s.emerald('OK') : s.red('ERR');
    lines.push(
      `  [${statusLabel}] ${c.kind.padEnd(10)} off=${c.officialLatencyMs}ms ws=${c.wiresealLatencyMs}ms  ${metrics.join(' · ')}`,
    );
  }

  if (result.errors.length > 0) {
    lines.push(formatDivider(s));
    for (const err of result.errors) {
      lines.push(`  ${s.red('✖')} ${err}`);
    }
  }

  lines.push(formatDivider(s));
  lines.push(
    s.dim(
      'Anti-Dieselgate blind diff: your --byok key stayed strictly in local CLI memory.',
    ),
  );
  return lines.join('\n');
}
