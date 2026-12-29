// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { buildOpenCodeConfig } from '@/lib/opencode-config';
import { writeRoutingPrefs } from '@/lib/routing-prefs';

interface ModelContextToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
  readonly untrustedContentHint?: boolean;
}

interface ModelContextTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: ModelContextToolAnnotations;
  readonly execute: (input: Record<string, unknown>, context?: { signal: AbortSignal }) => Promise<unknown>;
}

interface ModelContextApi {
  registerTool?: (tool: ModelContextTool, options?: { signal: AbortSignal }) => void | Promise<void>;
  unregisterTool?: (name: string) => void;
}

declare global {
  interface Navigator {
    modelContext?: ModelContextApi;
  }
  interface Document {
    modelContext?: ModelContextApi;
  }
}

function connectUrl(id: string) {
  return `https://wireseal.dev/connect?model=${encodeURIComponent(id)}`;
}

async function fetchToolReply(url: string, init: RequestInit) {
  const { fetchBoundedText } = await import('@wireseal/shared/bounded-fetch');
  try {
    const { response, rawResponseBody } = await fetchBoundedText(fetch, url,
      { ...init, cache: 'no-store' }, { timeoutMs: 8_000, maxBytes: 256 * 1024 });
    const status = response.status;
    if ((status >= 300 && status < 400) || !response.ok) {
      return { ok: false, status, error: 'Gateway request failed.' } as const;
    }
    const data: unknown = JSON.parse(rawResponseBody);
    if (!data || typeof data !== 'object' || Array.isArray(data) || 'error' in data) {
      return { ok: false, status, error: 'Invalid gateway reply.' } as const;
    }
    return { ok: true, response, data: data as Record<string, unknown> } as const;
  } catch {
    return { ok: false, error: init.signal?.aborted ? 'Tool call cancelled.' : 'Gateway reply unavailable.' } as const;
  }
}

/**
 * Each mount owns its document tools and active calls. Older implementations expose
 * synchronous registration and unregisterTool on navigator.modelContext.
 */
export function mountWebMcpTools(apiBaseUrl: string): (() => void) | undefined {
  const mc = typeof document !== 'undefined' && typeof document.modelContext?.registerTool === 'function'
    ? document.modelContext
    : typeof navigator !== 'undefined' ? navigator.modelContext : undefined;
  if (!mc?.registerTool) return undefined;
  const lifetime = new AbortController();

  const baseApi = apiBaseUrl.replace(/\/+$/, '');
  const tools: ModelContextTool[] = [
    {
      name: 'search_free_models',
      description:
        'Search Wireseal zero-card recurring $0.00 free LLM and multimodal models by query, modality, or ZDR privacy requirement.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Model name, family, capability, or provider keyword to filter by.',
          },
          modality: {
            type: 'string',
            enum: [
              'all',
              'llm',
              'decision',
              'image',
              'audio-tts',
              'audio-stt',
              'embeddings',
              'rerank',
              'ocr',
              '3d',
              'video',
            ],
            description:
              'Target model modality filter (for example llm, image, embeddings, or all).',
          },
          zdr_only: {
            type: 'boolean',
            description:
              'When true, require :zdr on returned IDs and include only Zero Data Retention routes.',
          },
        },
      },
      execute: async (input) => {
        const [{ ALL_MODELS, parseModelSlugModifiers }, { MEDIA_MODELS }, { getModelPageHref }] = await Promise.all([
          import('@wireseal/shared/models'),
          import('@wireseal/shared/media-models'),
          import('@/lib/model-slugs'),
        ]);
        if (input.zdr_only !== undefined && typeof input.zdr_only !== 'boolean') {
          return { ok: false, error: 'zdr_only must be a boolean.' };
        }
        const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
        const { baseModelId: q, modifiers } = parseModelSlugModifiers(query);
        const modality = typeof input.modality === 'string' ? input.modality : 'all';
        const strict = input.zdr_only === true || modifiers.zdr;
        const matches = [];
        let totalMatched = 0;
        for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
          const kind = 'modality' in model ? model.modality : 'llm';
          if (modality !== 'all' && kind !== modality) continue;
          const routes = model.routes.filter((r) => !strict || r.privacyPolicy === 'zdr');
          if (routes.length === 0) continue;
          if (q && ![model.id, model.name, model.family, model.bestFor, kind, ...routes.map((r) => r.provider)]
            .some((value) => value.toLowerCase().includes(q))) continue;
          totalMatched++;
          if (matches.length >= 30) continue;
          const id = strict ? model.id + ':zdr' : model.id;
          matches.push({
            id,
            canonicalId: model.id,
            name: model.name,
            modality: kind,
            ...('contextLength' in model ? { contextLength: model.contextLength } : {}),
            zdr: routes.every((r) => r.privacyPolicy === 'zdr'),
            zdrSupported: routes.some((r) => r.privacyPolicy === 'zdr'),
            providers: routes.map((r) => r.provider),
            url: strict ? connectUrl(id) : `https://wireseal.dev${getModelPageHref(model.id)}`,
          });
        }
        return { matches, totalMatched };
      },
    },
    {
      name: 'get_model_details',
      description:
        'Fetch full specifications, upstream free provider routes, Zero Data Retention (:zdr) policy, context length, and setup URL for one specific Wireseal model ID.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          model_id: {
            type: 'string',
            description:
              'Wireseal model ID or alias, including any :free suffix and routing modifiers such as :zdr.',
          },
        },
        required: ['model_id'],
      },
      execute: async (input) => {
        const [{ parseModelSlugModifiers, resolveModelOrAlias, getModelById },
          { resolveMediaModelOrAlias, getMediaModelById }] = await Promise.all([
          import('@wireseal/shared/models'),
          import('@wireseal/shared/media-models'),
        ]);
        const id = typeof input.model_id === 'string' ? input.model_id.trim().toLowerCase() : '';
        const { baseModelId, modifiers } = parseModelSlugModifiers(id);
        if (!baseModelId) return { ok: false, error: 'model_id is required.' };
        const llm = resolveModelOrAlias(baseModelId);
        const media = llm ? null : resolveMediaModelOrAlias(baseModelId);
        const model = llm?.model ?? media?.model;
        if (!model) {
          return { ok: false, error: 'Model not found in the Wireseal catalog.', catalogUrl: 'https://wireseal.dev/models' };
        }
        const alias = llm?.alias ?? media?.alias;
        // An alias describes possible catalog targets. Selection still depends on
        // live availability, account scope, request capabilities and fallback policy.
        const candidates = [model];
        for (const fallbackId of alias?.fallbackModelIds ?? []) {
          const fallback = llm ? getModelById(fallbackId) : getMediaModelById(fallbackId);
          if (fallback) candidates.push(fallback);
        }
        const routes = candidates.flatMap((entry) => entry.routes
          .filter((r) => !modifiers.zdr || r.privacyPolicy === 'zdr')
          .map((r) => ({
            modelId: entry.id,
            provider: r.provider,
            privacyPolicy: r.privacyPolicy,
            zdr: r.privacyPolicy === 'zdr',
          })));
        if (modifiers.zdr && routes.length === 0) {
          return { ok: false, status: 422, error: 'No ZDR route in the catalog for this selection.' };
        }
        return {
          ok: true,
          model: {
            id,
            canonicalId: baseModelId,
            name: alias?.id ?? model.name,
            modality: media?.model.modality ?? 'llm',
            ...(alias ? { targetModelId: alias.targetModelId } : {}),
            ...(llm ? { category: llm.alias?.category ?? llm.model.category } : {}),
            ...(llm && !alias ? { contextLength: llm.model.contextLength } : {}),
            ...(llm?.alias ? {
              targetContextLength: llm.model.contextLength,
              supportedModifiers: [':zdr', ':redact', ':compact', ':online', ':cache', ':fast', ':never-stop', ':fallback'],
            } : {}),
            bestFor: alias?.description ?? model.bestFor,
            zdrSupported: routes.some((r) => r.zdr),
            routes,
            setupUrl: connectUrl(id),
            apiEndpoint: baseApi + (media?.model.endpoint ?? '/v1/chat/completions'),
          },
        };
      },
    },
    {
      name: 'compare_providers',
      description:
        'Compare zero-card free AI providers routed by Wireseal (1-Click OAuth, ZDR policy, estimated daily request/token capacity, and reset schedules).',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          zdr_only: {
            type: 'boolean',
            description:
              'When true, include only providers that enforce Zero Data Retention (ZDR).',
          },
          oauth_only: {
            type: 'boolean',
            description: 'When true, include only providers supporting 1-Click OAuth connection.',
          },
        },
      },
      execute: async (input) => {
        const { PROVIDER_LIST } = await import('@wireseal/shared/models');
        if (input.zdr_only !== undefined && typeof input.zdr_only !== 'boolean') {
          return { ok: false, error: 'zdr_only must be a boolean.' };
        }
        const zdrOnly = input.zdr_only === true;
        const oauthOnly = input.oauth_only === true;
        const rows = PROVIDER_LIST.filter((p) => {
          if (zdrOnly && p.privacyPolicy !== 'zdr') return false;
          if (oauthOnly && !p.oauthSupported) return false;
          return true;
        }).map((p) => ({
          id: p.id,
          name: p.name,
          oauth: p.oauthSupported,
          zdr: p.privacyPolicy === 'zdr',
          freeLimits: p.freeLimits,
          estimatedDailyRequests: p.estimatedDailyRequests,
          estimatedDailyTokens: p.estimatedDailyTokens,
          url: `https://wireseal.dev/providers/${p.id}`,
        }));
        return { count: rows.length, providers: rows };
      },
    },
    {
      name: 'verify_receipt',
      description:
        'Check a receipt ID (rcpt_...) against Wireseal’s published Ed25519 keys in this browser. Report signature and transparency log inclusion separately.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          receipt_id: {
            type: 'string',
            description: 'Receipt ID starting with rcpt_ returned in X-Wireseal-Receipt-Id.',
          },
        },
        required: ['receipt_id'],
      },
      execute: async (input, context) => {
        const id = typeof input.receipt_id === 'string' ? input.receipt_id.trim() : '';
        const { RECEIPT_ID_REGEX, WiresealReceiptSchema } = await import('@wireseal/shared/headers');
        if (!RECEIPT_ID_REGEX.test(id)) {
          return { ok: false, error: 'Invalid receipt_id format (expected rcpt_...).' };
        }
        const reply = await fetchToolReply(`${baseApi}/v1/receipts/${encodeURIComponent(id)}`, {
          signal: context?.signal,
        });
        if (!reply.ok) {
          return reply.status === 404 ? { ...reply, error: 'Receipt not found or expired.' } : reply;
        }
        const receipt = WiresealReceiptSchema.safeParse(reply.data);
        if (!receipt.success || receipt.data.receiptId !== id) {
          return { ok: false, error: 'Receipt is malformed or has a different ID.' };
        }
        const { verifyReceiptProofInBrowser } = await import('@/lib/verify-client');
        if (context?.signal.aborted) return { ok: false, error: 'Tool call cancelled.' };
        const { signature, merkle } = await verifyReceiptProofInBrowser(
          receipt.data, { keys: [] }, baseApi, context?.signal,
        );
        if (context?.signal.aborted) return { ok: false, error: 'Tool call cancelled.' };
        const verifyUrl = `https://wireseal.dev/verify?receipt=${encodeURIComponent(id)}`;
        if (!signature.ok) return { ok: false, signatureVerified: false, error: signature.code, verifyUrl };
        return {
          ok: merkle.status !== 'failed',
          signatureVerified: true,
          inclusion: merkle.status,
          ...(merkle.status === 'failed' ? { error: merkle.code } : {}),
          receipt: receipt.data,
          verifyUrl,
        };
      },
    },
    {
      name: 'calculate_free_quota',
      description:
        'Estimate total recurring $0.00 daily request and token capacity when stacking multiple Wireseal zero-card providers.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          providers: {
            type: 'array',
            items: {
              type: 'string',
              description: 'Canonical Wireseal zero-card provider ID.',
            },
            description:
              'List of provider IDs to stack (defaults to all 1-Click OAuth providers).',
          },
          keys_per_provider: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: 'Number of connected accounts or keys per provider (1 to 10).',
          },
        },
      },
      execute: async (input) => {
        const { PROVIDER_LIST } = await import('@wireseal/shared/models');
        const requested =
          Array.isArray(input.providers) && input.providers.length > 0
            ? input.providers.filter((x): x is string => typeof x === 'string')
            : PROVIDER_LIST.filter((p) => p.oauthSupported).map((p) => p.id);
        const mult =
          typeof input.keys_per_provider === 'number' && input.keys_per_provider > 0
            ? Math.min(10, Math.floor(input.keys_per_provider))
            : 1;
        const matched = PROVIDER_LIST.filter((p) => requested.includes(p.id));
        const dailyRequests = matched.reduce((sum, p) => sum + p.estimatedDailyRequests * mult, 0);
        const dailyTokens = matched.reduce((sum, p) => sum + p.estimatedDailyTokens * mult, 0);
        const zdrCount = matched.filter((p) => p.privacyPolicy === 'zdr').length;
        return {
          providers: matched.map((p) => p.id),
          keysPerProvider: mult,
          estimatedDailyRequests: dailyRequests,
          estimatedDailyTokens: dailyTokens,
          zdrSharePct: matched.length > 0 ? Math.round((zdrCount / matched.length) * 100) : 0,
          costUsd: 0,
        };
      },
    },
    {
      name: 'get_integration_snippet',
      description:
        'Retrieve a ready-to-paste OpenCode, Cline, Claude Code, curl, or Python configuration snippet for a Wireseal model ID and optional routing modifiers (:zdr, :redact, :never-stop).',
      annotations: { readOnlyHint: true, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          client: {
            type: 'string',
            enum: ['curl', 'python', 'claude-code', 'opencode', 'cline'],
            description:
              'Target coding agent, CLI, or SDK format for the generated integration snippet.',
          },
          model_id: {
            type: 'string',
            description: 'Wireseal model ID to configure (defaults to wireseal/never-stop).',
          },
          zdr: {
            type: 'boolean',
            description:
              'When true, append the fail-closed :zdr Zero Data Retention modifier to the model ID.',
          },
          redact: {
            type: 'boolean',
            description:
              'When true, append the pre-egress :redact secret-scrubbing modifier to the model ID.',
          },
          never_stop: {
            type: 'boolean',
            description:
              'When true, append the :never-stop multi-provider automatic failover modifier.',
          },
        },
        required: ['client'],
      },
      execute: async (input) => {
        const client = input.client;
        if (typeof client !== 'string' || !['curl', 'python', 'claude-code', 'opencode', 'cline'].includes(client)) {
          return { ok: false, error: 'Select a supported client.' };
        }
        if (['zdr', 'redact', 'never_stop'].some((key) => input[key] !== undefined && typeof input[key] !== 'boolean')) {
          return { ok: false, error: 'Routing flags must be booleans.' };
        }
        const [{ parseModelSlugModifiers, MAX_COMBO_STEPS }, { resolveMediaModelOrAlias }] = await Promise.all([
          import('@wireseal/shared/models'),
          import('@wireseal/shared/media-models'),
        ]);
        const rawModel = input.model_id ?? 'wireseal/never-stop';
        if (typeof rawModel !== 'string') return { ok: false, error: 'Expected a model ID.' };
        const steps = rawModel.split(',').map((part) => parseModelSlugModifiers(part.trim()));
        if (steps.length > MAX_COMBO_STEPS || steps.some(({ baseModelId }) => !/^[a-z0-9._@/-]+(?::free)?$/i.test(baseModelId))) {
          return { ok: false, error: 'Invalid model ID or inline chain.' };
        }
        const baseModel = steps.map((step) => step.baseModelId).join(',');
        const has = (flag: keyof (typeof steps)[number]['modifiers']) => steps.some((s) => s.modifiers[flag]);
        const strict = input.zdr === true || has('zdr');
        if (strict && has('online')) {
          return { ok: false, status: 422, error: ':online is unavailable with :zdr.' };
        }
        const composedModel = [
          baseModel,
          strict && 'zdr',
          has('fast') && 'fast',
          baseModel !== 'wireseal/never-stop' && (input.never_stop === true || has('neverStop')) && 'never-stop',
          (input.redact === true || has('redact')) && 'redact',
          has('compact') && 'compact',
          has('online') && 'online',
          has('cache') && 'cache',
          has('fallback') && 'fallback',
        ].filter(Boolean).join(':');
        if (steps.some((step) => resolveMediaModelOrAlias(step.baseModelId.toLowerCase()))) {
          return {
            ok: false,
            error: 'This client snippet uses chat completions. Open the media setup guide for the correct endpoint.',
            ...(steps.length === 1 ? { setupUrl: connectUrl(composedModel) } : {}),
          };
        }

        let snippet = '';
        if (client === 'claude-code') {
          snippet = [
            `export ANTHROPIC_BASE_URL="${baseApi}"`,
            'export ANTHROPIC_AUTH_TOKEN="$WIRESEAL_API_KEY"',
            `export ANTHROPIC_MODEL="${composedModel}"`,
            'claude',
          ].join('\n');
        } else if (client === 'opencode') {
          snippet = buildOpenCodeConfig(baseApi, composedModel);
        } else if (client === 'cline') {
          snippet = [
            'API Provider: OpenAI Compatible',
            `Base URL: ${baseApi}/v1`,
            'API Key: Paste the value of WIRESEAL_API_KEY locally.',
            `Model ID: ${composedModel}`,
          ].join('\n');
        } else if (client === 'python') {
          snippet = [
            'import os',
            'from openai import OpenAI',
            '',
            `client = OpenAI(base_url="${baseApi}/v1", api_key=os.environ["WIRESEAL_API_KEY"])`,
            'resp = client.chat.completions.create(',
            `    model="${composedModel}",`,
            '    messages=[{"role": "user", "content": "Hello from Wireseal!"}],',
            ')',
            'print(resp.choices[0].message.content)',
          ].join('\n');
        } else {
          snippet = [
            `curl ${baseApi}/v1/chat/completions \\`,
            '  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\',
            '  -H "Content-Type: application/json" \\',
            `  -d '{"model":"${composedModel}","messages":[{"role":"user","content":"Hello"}]}'`,
          ].join('\n');
        }

        return {
          client,
          model: composedModel,
          baseUrl: client === 'claude-code' ? baseApi : `${baseApi}/v1`,
          snippet,
          keysUrl: `https://wireseal.dev/keys?model=${encodeURIComponent(composedModel)}${strict ? '&zdr=1' : ''}`,
        };
      },
    },
    {
      name: 'create_sandbox_completion',
      description:
        'Start a zero-spend deterministic sandbox completion request against POST /v1/sandbox/chat/completions to test OpenAI compatibility, :zdr/:redact modifiers, and Ed25519 receipt headers without touching production credentials or quotas.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
        untrustedContentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Test prompt message to send to the zero-spend Wireseal sandbox.',
          },
          model_id: {
            type: 'string',
            description: 'Target sandbox model ID or modifier slug (defaults to wireseal/sandbox-echo:zdr).',
          },
          redact: {
            type: 'boolean',
            description: 'When true, enable reversible :redact secret scrubbing inside the sandbox request.',
          },
        },
        required: ['prompt'],
      },
      execute: async (input, context) => {
        const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
        if (!prompt) {
          return { ok: false, error: 'prompt is required.' };
        }
        const baseModel =
          typeof input.model_id === 'string' && input.model_id.trim()
            ? input.model_id.trim()
            : 'wireseal/sandbox-echo:zdr';
        const effectiveModel =
          input.redact === true && !baseModel.includes(':redact')
            ? `${baseModel}:redact`
            : baseModel;
        const reply = await fetchToolReply(`${baseApi}/v1/sandbox/chat/completions`, {
          method: 'POST', signal: context?.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer wsl_test_sandbox',
          },
          body: JSON.stringify({
            model: effectiveModel,
            messages: [{ role: 'user', content: prompt }],
          }),
        });
        if (!reply.ok) return reply;
        const { response: res, data } = reply;
        const message = Array.isArray(data.choices) ? data.choices[0]?.message : null;
        if (res.headers.get('X-Wireseal-Sandbox') !== 'true' || data.sandbox !== true ||
            message?.role !== 'assistant' || typeof message.content !== 'string') {
          return { ok: false, status: res.status, error: 'Invalid sandbox completion.' };
        }
        return {
          ok: true,
          status: res.status,
          sandbox: true,
          receiptId: res.headers.get('X-Wireseal-Receipt-Id'),
          signature: res.headers.get('X-Wireseal-Signature'),
          modelServed: res.headers.get('X-Wireseal-Model-Served'),
          redactedCount: Number(res.headers.get('X-Wireseal-Redacted-Count') ?? '0') || 0,
          response: data,
        };
      },
    },
    {
      name: 'update_routing_preferences',
      description:
        'Update local Wireseal browser workspace routing preferences (default model, fail-closed :zdr enforcement, pre-egress :redact scrubbing, and :never-stop failover) saved in browser storage.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        properties: {
          default_model: {
            type: 'string',
            description: 'Preferred default canonical Wireseal model ID or semantic alias.',
          },
          zdr_only: {
            type: 'boolean',
            description: 'Whether to enable fail-closed Zero Data Retention (:zdr) by default.',
          },
          redact: {
            type: 'boolean',
            description: 'Whether to enable pre-egress secret and PII scrubbing (:redact) by default.',
          },
          never_stop: {
            type: 'boolean',
            description: 'Whether to enable cross-provider :never-stop failover by default.',
          },
        },
      },
      execute: async (input) => {
        const result = writeRoutingPrefs({
          ...(typeof input.default_model === 'string' && input.default_model.trim()
            ? { defaultModel: input.default_model.trim() }
            : {}),
          ...(typeof input.zdr_only === 'boolean' ? { zdrOnly: input.zdr_only } : {}),
          ...(typeof input.redact === 'boolean' ? { redact: input.redact } : {}),
          ...(typeof input.never_stop === 'boolean' ? { neverStop: input.never_stop } : {}),
        });
        const formattedPrefs = {
          default_model: result.preferences.defaultModel,
          zdr_only: result.preferences.zdrOnly,
          redact: result.preferences.redact,
          never_stop: result.preferences.neverStop,
          ...(result.preferences.updatedAt ? { updatedAt: result.preferences.updatedAt } : {}),
        };
        if (!result.ok) {
          return {
            ok: false,
            error: result.error ?? 'Failed to persist routing preferences.',
            preferences: formattedPrefs,
          };
        }
        return { ok: true, preferences: formattedPrefs };
      },
    },
  ];

  const legacyNames: string[] = [];
  for (const tool of tools) {
    try {
      const registration = mc.registerTool({
        ...tool,
        execute: async (input, context) => {
          const signal = context?.signal
            ? AbortSignal.any([lifetime.signal, context.signal])
            : lifetime.signal;
          if (signal.aborted) return { ok: false, error: 'Tool call cancelled.' };
          return tool.execute(input, { signal });
        },
      }, { signal: lifetime.signal });
      // Modern registrations are removed by aborting their signal. Legacy APIs
      // return void and must only unregister names this mount actually owns.
      if (registration) void registration.catch(() => undefined);
      else legacyNames.push(tool.name);
    } catch {
      // A duplicate registration must not prevent unrelated tools from loading.
    }
  }

  return () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    for (const name of legacyNames) {
      try {
        mc.unregisterTool?.(name);
      } catch {
        // Legacy implementations can drop registrations before unmount.
      }
    }
  };
}
