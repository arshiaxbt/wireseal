// SPDX-License-Identifier: Apache-2.0
import {
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_PROOF_TIER,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  isValidReceiptModelMatch,
  sha256Hex,
} from '@wireseal/shared';
import {
  DEFAULT_API_BASE_URL,
  normalizeApiBaseUrl,
  type FetchLike,
} from '../lib/http.js';
import {
  buildBehavioralPrompt,
  buildLogprobPrompt,
  buildToolCallPrompt,
  parseOpenAIChatResponse,
  validateToolCallSchema,
  type BlindPromptCase,
} from '../lib/probes.js';
import { runReceiptVerificationWithRetry } from './receipt.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';

export interface ProbeCommandOptions {
  readonly model: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly json?: boolean;
  readonly noColor?: boolean;
  readonly fetchFn?: FetchLike;
}

export interface SingleProbeOutcome {
  readonly kind: 'behavioral' | 'tool-call' | 'logprob';
  readonly status: 'pass' | 'fail' | 'unsupported';
  readonly latencyMs: number;
  readonly modelRequested: string | null;
  readonly modelServed: string | null;
  readonly upstreamProvider: string | null;
  readonly proofTier: string | null;
  readonly receiptId: string | null;
  readonly receiptSignatureValid: boolean | null;
  readonly requestHashMatches: boolean | null;
  readonly detail: string;
}

export interface ProbeResult {
  readonly ok: boolean;
  readonly model: string;
  readonly silentFallbackDetected: boolean;
  readonly receiptVerified: boolean;
  readonly probes: readonly SingleProbeOutcome[];
  readonly errors: readonly string[];
}

async function executeBlindGatewayCall(
  apiBase: string,
  model: string,
  apiKey: string | undefined,
  promptCase: BlindPromptCase,
  fetchFn: FetchLike,
): Promise<{
  readonly res: Response;
  readonly bodyJson: unknown;
  readonly requestBody: string;
  readonly latencyMs: number;
}> {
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
  if (promptCase.requestLogprobs) {
    payload['logprobs'] = true;
    payload['top_logprobs'] = 5;
  }

  const requestBody = JSON.stringify(payload);
  // Standard client headers only — NEVER send special probe/bot headers (anti-Dieselgate).
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [HEADER_WIRESEAL_PERSIST_RECEIPT]: 'true',
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const startedAt = performance.now();
  const res = await fetchFn(`${apiBase}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: requestBody,
  });
  const latencyMs = Math.round(performance.now() - startedAt);

  let bodyJson: unknown = null;
  try {
    bodyJson = await res.json();
  } catch {
    bodyJson = null;
  }

  return { res, bodyJson, requestBody, latencyMs };
}

export async function runProbe(options: ProbeCommandOptions): Promise<ProbeResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBase = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const model = options.model.trim();
  const errors: string[] = [];

  if (!model) {
    return {
      ok: false,
      model: '',
      silentFallbackDetected: false,
      receiptVerified: false,
      probes: [],
      errors: ['Missing model argument'],
    };
  }

  const probeCases: BlindPromptCase[] = [
    buildBehavioralPrompt(),
    buildToolCallPrompt(),
    buildLogprobPrompt(),
  ];

  const outcomes: SingleProbeOutcome[] = [];
  let silentFallbackDetected = false;
  let anyReceiptVerified = false;
  let anyReceiptFailed = false;

  for (const probeCase of probeCases) {
    const { res, bodyJson, requestBody, latencyMs } = await executeBlindGatewayCall(
      apiBase,
      model,
      options.apiKey,
      probeCase,
      fetchFn,
    );

    const receiptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
    const modelRequested = res.headers.get(HEADER_WIRESEAL_MODEL_REQUESTED);
    const modelServed = res.headers.get(HEADER_WIRESEAL_MODEL_SERVED);
    const upstreamProvider = res.headers.get(HEADER_WIRESEAL_UPSTREAM_PROVIDER);
    const proofTier = res.headers.get(HEADER_WIRESEAL_PROOF_TIER);
    const silentSwapHeader = res.headers.get(HEADER_WIRESEAL_SILENT_SWAP);
    const failoverCountHeader = res.headers.get(HEADER_WIRESEAL_FAILOVER_COUNT);
    const parsedFailoverCount =
      failoverCountHeader !== null ? Number.parseInt(failoverCountHeader, 10) : 0;
    const silentSwapFromHeader = silentSwapHeader?.trim().toLowerCase() === 'true';

    let probeSilentFallback = false;
    if (modelRequested && modelServed) {
      const match = isValidReceiptModelMatch({
        modelRequested,
        modelServed,
        silentSwapDetected: silentSwapFromHeader,
        failoverCount:
          Number.isFinite(parsedFailoverCount) && parsedFailoverCount > 0
            ? parsedFailoverCount
            : 0,
      });
      if (!match.ok) {
        probeSilentFallback = true;
        silentFallbackDetected = true;
        errors.push(
          `Silent fallback detected on ${probeCase.kind} probe: ${match.reason ?? `requested "${modelRequested}", served "${modelServed}"`}`,
        );
      }
    }

    // Optional logprobs probe gracefully reports unsupported if upstream rejects logprobs (e.g. Groq HTTP 400)
    if (probeCase.kind === 'logprob' && !res.ok) {
      outcomes.push({
        kind: 'logprob',
        status: 'unsupported',
        latencyMs,
        modelRequested,
        modelServed,
        upstreamProvider,
        proofTier,
        receiptId,
        receiptSignatureValid: null,
        requestHashMatches: null,
        detail: `Upstream/gateway returned HTTP ${res.status} for logprobs=true (provider may not support logprobs)`,
      });
      continue;
    }

    let receiptSignatureValid: boolean | null = null;
    let requestHashMatches: boolean | null = null;

    if (receiptId && res.ok) {
      const receiptCheck = await runReceiptVerificationWithRetry({
        receiptId,
        apiBaseUrl: apiBase,
        fetchFn,
      });
      receiptSignatureValid = receiptCheck.ok && receiptCheck.signatureValid;
      if (receiptSignatureValid) {
        anyReceiptVerified = true;
      } else {
        anyReceiptFailed = true;
        errors.push(
          `Receipt verification failed for ${receiptId} (${probeCase.kind}): ${receiptCheck.errors.join('; ')}`,
        );
      }

      if (receiptCheck.receipt) {
        if (!probeSilentFallback && receiptCheck.silentFallbackDetected) {
          probeSilentFallback = true;
          silentFallbackDetected = true;
          errors.push(
            `Silent fallback/swap detected in signed receipt ${receiptId} (${probeCase.kind}): requested "${receiptCheck.receipt.modelRequested}", served "${receiptCheck.receipt.modelServed}"`,
          );
        }
        const localReqHash = await sha256Hex(requestBody);
        requestHashMatches = receiptCheck.receipt.requestSha256 === localReqHash;
        if (!requestHashMatches) {
          anyReceiptFailed = true;
          errors.push(
            `Receipt replay/mismatch detected for ${receiptId} (${probeCase.kind}): receipt requestSha256 does not match local request`,
          );
        }
      }
    }

    if (!res.ok) {
      errors.push(`${probeCase.kind} probe failed with HTTP ${res.status}`);
      outcomes.push({
        kind: probeCase.kind,
        status: 'fail',
        latencyMs,
        modelRequested,
        modelServed,
        upstreamProvider,
        proofTier,
        receiptId,
        receiptSignatureValid,
        requestHashMatches,
        detail: `HTTP ${res.status}`,
      });
      continue;
    }

    const parsed = parseOpenAIChatResponse(bodyJson);

    if (probeCase.kind === 'behavioral') {
      const passed = parsed.text.trim().length > 0;
      if (!passed) {
        errors.push('Behavioral probe returned empty completion');
      }
      outcomes.push({
        kind: 'behavioral',
        status: passed ? 'pass' : 'fail',
        latencyMs,
        modelRequested,
        modelServed,
        upstreamProvider,
        proofTier,
        receiptId,
        receiptSignatureValid,
        requestHashMatches,
        detail: passed
          ? `Non-empty response (${parsed.text.trim().length} chars, finish=${parsed.finishReason ?? 'n/a'})`
          : 'Empty response text',
      });
    } else if (probeCase.kind === 'tool-call') {
      const schemaCheck = validateToolCallSchema(
        parsed,
        probeCase.expectedToolName ?? 'get_current_weather',
        probeCase.requiredToolArgs ?? ['city', 'unit'],
      );
      if (!schemaCheck.valid) {
        errors.push(`Tool-call schema probe failed: ${schemaCheck.reason}`);
      }
      outcomes.push({
        kind: 'tool-call',
        status: schemaCheck.valid ? 'pass' : 'fail',
        latencyMs,
        modelRequested,
        modelServed,
        upstreamProvider,
        proofTier,
        receiptId,
        receiptSignatureValid,
        requestHashMatches,
        detail: schemaCheck.reason,
      });
    } else {
      const hasLogprobs = parsed.topLogprobs.length > 0;
      outcomes.push({
        kind: 'logprob',
        status: hasLogprobs ? 'pass' : 'unsupported',
        latencyMs,
        modelRequested,
        modelServed,
        upstreamProvider,
        proofTier,
        receiptId,
        receiptSignatureValid,
        requestHashMatches,
        detail: hasLogprobs
          ? `Returned ${parsed.topLogprobs.length} top_logprobs (top="${parsed.topLogprobs[0]!.token}" @ ${parsed.topLogprobs[0]!.logprob.toFixed(4)})`
          : 'Provider omitted logprobs in response',
      });
    }
  }

  const behavioralOutcome = outcomes.find((o) => o.kind === 'behavioral');
  const toolOutcome = outcomes.find((o) => o.kind === 'tool-call');
  const ok =
    errors.length === 0 &&
    !silentFallbackDetected &&
    !anyReceiptFailed &&
    behavioralOutcome?.status === 'pass' &&
    toolOutcome?.status === 'pass';

  return {
    ok,
    model,
    silentFallbackDetected,
    receiptVerified: anyReceiptVerified && !anyReceiptFailed,
    probes: outcomes,
    errors,
  };
}

export function formatProbeResult(result: ProbeResult, noColor?: boolean): string {
  const s = createStyler(noColor);
  const lines: string[] = [];

  lines.push(
    `${s.bold('wireseal-verify probe')}  ${result.ok ? s.passBadge('PASS') : s.failBadge('FAIL')}`,
  );
  lines.push(formatDivider(s));
  lines.push(formatKvLine(s, 'Model', s.bold(result.model)));
  lines.push(
    formatKvLine(
      s,
      'Silent Fallback',
      result.silentFallbackDetected ? s.red('DETECTED') : s.emerald('NONE'),
    ),
  );
  lines.push(
    formatKvLine(
      s,
      'Receipt Signature',
      result.receiptVerified ? s.emerald('VERIFIED (Ed25519)') : s.amber('UNVERIFIED / MISSING'),
    ),
  );
  lines.push(formatDivider(s));

  for (const p of result.probes) {
    const badge =
      p.status === 'pass'
        ? s.emerald('PASS')
        : p.status === 'unsupported'
          ? s.dim('SKIP')
          : s.red('FAIL');
    const rcptInfo = p.receiptId
      ? ` · rcpt=${p.receiptId.slice(0, 14)}… (${p.receiptSignatureValid ? 'sig ok' : 'sig fail'})`
      : '';
    lines.push(
      `  [${badge}] ${s.bold(p.kind.padEnd(11))} ${String(p.latencyMs).padStart(4)}ms  ${p.detail}${s.dim(rcptInfo)}`,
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
      'Blind client-side probe sent from your local IP with standard headers (no probe markers).',
    ),
  );
  return lines.join('\n');
}
