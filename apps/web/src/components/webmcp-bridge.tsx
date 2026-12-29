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
              'When true, return only models with at least one Zero Data Retention (ZDR) route.',
          },
        },
      },
      execute: async (input) => {
        const [{ ALL_MODELS }, { MEDIA_MODELS }, { getModelPageHref }] = await Promise.all([
          import('@wireseal/shared/models'),
          import('@wireseal/shared/media-models'),
          import('@/lib/model-slugs'),
        ]);

        const q = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
        const modality = typeof input.modality === 'string' ? input.modality : 'all';
        const zdrOnly = input.zdr_only === true;

        const llmRows =
          modality === 'all' || modality === 'llm'
            ? ALL_MODELS.filter((m) => {
                if (zdrOnly && !m.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
                if (!q) return true;
                return (
                  m.id.toLowerCase().includes(q) ||
                  m.name.toLowerCase().includes(q) ||
                  m.bestFor.toLowerCase().includes(q) ||
                  m.routes.some((r) => r.provider.toLowerCase().includes(q))
                );
              }).map((m) => ({
                id: m.id,
                name: m.name,
                modality: 'llm',
                contextLength: m.contextLength,
                zdr: m.routes.some((r) => r.privacyPolicy === 'zdr'),
                providers: m.routes.map((r) => r.provider),
                url: `https://wireseal.dev${getModelPageHref(m.id)}`,
              }))
            : [];

        const mediaRows =
          modality === 'all' || modality !== 'llm'
            ? MEDIA_MODELS.filter((m) => {
                if (modality !== 'all' && m.modality !== modality) return false;
                if (zdrOnly && !m.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
                if (!q) return true;
                return (
                  m.id.toLowerCase().includes(q) ||
                  m.name.toLowerCase().includes(q) ||
                  m.modality.toLowerCase().includes(q) ||
                  m.routes.some((r) => r.provider.toLowerCase().includes(q))
                );
              }).map((m) => ({
                id: m.id,
                name: m.name,
                modality: m.modality,
                zdr: m.routes.some((r) => r.privacyPolicy === 'zdr'),
                providers: m.routes.map((r) => r.provider),
                url: `https://wireseal.dev${getModelPageHref(m.id)}`,
              }))
            : [];

        return {
          matches: [...llmRows, ...mediaRows].slice(0, 30),
          totalMatched: llmRows.length + mediaRows.length,
        };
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
              'Canonical Wireseal model ID (for example deepseek/deepseek-r1 or wireseal/never-stop).',
          },
        },
        required: ['model_id'],
      },
      execute: async (input) => {
        const [{ ALL_MODELS }, { MEDIA_MODELS }, { getModelPageHref }] = await Promise.all([
          import('@wireseal/shared/models'),
          import('@wireseal/shared/media-models'),
          import('@/lib/model-slugs'),
        ]);

        const rawId = typeof input.model_id === 'string' ? input.model_id.trim() : '';
        const baseModelId = rawId.split(':')[0]?.trim().toLowerCase() ?? '';
        if (!baseModelId) {
          return { ok: false, error: 'model_id is required.' };
        }

        if (baseModelId === 'wireseal/never-stop' || baseModelId === 'wireseal/auto') {
          return {
            ok: true,
            model: {
              id: baseModelId,
              name:
                baseModelId === 'wireseal/never-stop'
                  ? 'Wireseal Never-Stop Meta-Router'
                  : 'Wireseal Auto Meta-Router',
              modality: 'llm',
              category: 'flagship',
              bestFor:
                'Automatic multi-provider $0.00 failover across connected zero-card pools with Ed25519 receipts.',
              contextLength: 131072,
              zdrSupported: true,
              supportedModifiers: [':zdr', ':redact', ':compact', ':online', ':cache'],
              setupUrl: 'https://wireseal.dev/connect',
              apiEndpoint: `${baseApi}/v1/chat/completions`,
            },
          };
        }

        const llm = ALL_MODELS.find((m) => m.id.toLowerCase() === baseModelId);
        if (llm) {
          return {
            ok: true,
            model: {
              id: llm.id,
              name: llm.name,
              modality: 'llm',
              category: llm.category,
              bestFor: llm.bestFor,
              contextLength: llm.contextLength,
              zdrSupported: llm.routes.some((r) => r.privacyPolicy === 'zdr'),
              routes: llm.routes.map((r) => ({
                provider: r.provider,
                privacyPolicy: r.privacyPolicy,
                zdr: r.privacyPolicy === 'zdr',
              })),
              setupUrl: `https://wireseal.dev${getModelPageHref(llm.id)}`,
              apiEndpoint: `${baseApi}/v1/chat/completions`,
            },
          };
        }

        const media = MEDIA_MODELS.find((m) => m.id.toLowerCase() === baseModelId);
        if (media) {
          return {
            ok: true,
            model: {
              id: media.id,
              name: media.name,
              modality: media.modality,
              zdrSupported: media.routes.some((r) => r.privacyPolicy === 'zdr'),
              routes: media.routes.map((r) => ({
                provider: r.provider,
                privacyPolicy: r.privacyPolicy,
                zdr: r.privacyPolicy === 'zdr',
              })),
              setupUrl: `https://wireseal.dev${getModelPageHref(media.id)}`,
              apiEndpoint: `${baseApi}/v1`,
            },
          };
        }

        return {
          ok: false,
          error: `Model "${rawId}" was not found in the Wireseal catalog.`,
          catalogUrl: 'https://wireseal.dev/models',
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
        const client = typeof input.client === 'string' ? input.client : 'curl';
        const rawModel =
          typeof input.model_id === 'string' && input.model_id.trim()
            ? input.model_id.trim()
            : 'wireseal/never-stop';
        const segments = rawModel.split(':').filter(Boolean);
        const baseModel = segments[0] ?? 'wireseal/never-stop';
        const modifiers = new Set(segments.slice(1));
        if (input.never_stop === true && baseModel !== 'wireseal/never-stop') {
          modifiers.add('never-stop');
        }
        if (input.zdr === true) {
          modifiers.add('zdr');
        }
        if (input.redact === true) {
          modifiers.add('redact');
        }
        const composedModel = [baseModel, ...modifiers].join(':');

        let snippet = '';
        if (client === 'claude-code') {
          snippet = [
            `export ANTHROPIC_BASE_URL="${baseApi}"`,
            'export ANTHROPIC_AUTH_TOKEN="wsl_live_YOUR_TOKEN"',
            `export ANTHROPIC_MODEL="${composedModel}"`,
            'claude',
          ].join('\n');
        } else if (client === 'opencode') {
          snippet = buildOpenCodeConfig(baseApi, composedModel);
        } else if (client === 'cline') {
          snippet = [
            'API Provider: OpenAI Compatible',
            `Base URL: ${baseApi}/v1`,
            'API Key: wsl_live_YOUR_TOKEN',
            `Model ID: ${composedModel}`,
          ].join('\n');
        } else if (client === 'python') {
          snippet = [
            'from openai import OpenAI',
            '',
            `client = OpenAI(base_url="${baseApi}/v1", api_key="wsl_live_YOUR_TOKEN")`,
            'resp = client.chat.completions.create(',
            `    model="${composedModel}",`,
            '    messages=[{"role": "user", "content": "Hello from Wireseal!"}],',
            ')',
            'print(resp.choices[0].message.content)',
          ].join('\n');
        } else {
          snippet = [
            `curl ${baseApi}/v1/chat/completions \\`,
            '  -H "Authorization: Bearer wsl_live_YOUR_TOKEN" \\',
            '  -H "Content-Type: application/json" \\',
            `  -d '{"model":"${composedModel}","messages":[{"role":"user","content":"Hello"}]}'`,
          ].join('\n');
        }

        return {
          client,
          model: composedModel,
          baseUrl: client === 'claude-code' ? baseApi : `${baseApi}/v1`,
          snippet,
          keysUrl: 'https://wireseal.dev/keys',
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
