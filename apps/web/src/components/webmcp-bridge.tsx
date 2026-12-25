// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';

interface ModelContextTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly execute: (input: Record<string, unknown>) => Promise<unknown>;
}

interface ModelContextApi {
  registerTool?: (tool: ModelContextTool) => void;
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

/**
 * Registers read-only WebMCP browser agent tools (`document.modelContext` primary /
 * Chrome 149+ `navigator.modelContext` fallback) cleanly behind feature detection with zero
 * runtime overhead or static catalog bundle bloat in browsers without WebMCP support.
 */
export function mountWebMcpTools(apiBaseUrl: string): (() => void) | undefined {
  const docMc = typeof document !== 'undefined' ? document.modelContext : undefined;
  const navMc = typeof navigator !== 'undefined' ? navigator.modelContext : undefined;
  const mc: ModelContextApi | undefined =
    typeof docMc?.registerTool === 'function'
      ? docMc
      : typeof navMc?.registerTool === 'function'
        ? navMc
        : undefined;
  if (!mc) {
    return undefined;
  }

    const baseApi = apiBaseUrl.replace(/\/+$/, '');
    const tools: ModelContextTool[] = [
      {
        name: 'search_free_models',
        description:
          'Search Wireseal zero-card recurring $0.00 free LLM and multimodal models by query, modality, or ZDR privacy requirement.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Model name, family, or provider keyword.' },
            modality: {
              type: 'string',
              enum: ['all', 'llm', 'decision', 'image', 'audio-tts', 'audio-stt', 'embeddings', 'rerank', 'ocr', '3d', 'video'],
            },
            zdr_only: { type: 'boolean' },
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
        name: 'compare_providers',
        description:
          'Compare zero-card free AI providers routed by Wireseal (1-Click OAuth, ZDR policy, estimated daily request/token capacity, and reset schedules).',
        inputSchema: {
          type: 'object',
          properties: {
            zdr_only: { type: 'boolean' },
            oauth_only: { type: 'boolean' },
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
          'Fetch a Wireseal Ed25519 cryptographic receipt by receipt ID (rcpt_...) and return its model, provider, ZDR, and transparency metadata.',
        inputSchema: {
          type: 'object',
          properties: {
            receipt_id: { type: 'string', description: 'Receipt ID starting with rcpt_.' },
          },
          required: ['receipt_id'],
        },
        execute: async (input) => {
          const id = typeof input.receipt_id === 'string' ? input.receipt_id.trim() : '';
          if (!/^rcpt_[A-Za-z0-9_-]{12,64}$/.test(id)) {
            return { ok: false, error: 'Invalid receipt_id format (expected rcpt_...).' };
          }
          const res = await fetch(`${baseApi}/v1/receipts/${encodeURIComponent(id)}`);
          if (!res.ok) {
            return { ok: false, status: res.status, error: 'Receipt not found or expired.' };
          }
          const receipt = await res.json();
          return { ok: true, receipt, verifyUrl: `https://wireseal.dev/verify?receipt=${encodeURIComponent(id)}` };
        },
      },
      {
        name: 'calculate_free_quota',
        description:
          'Estimate total recurring $0.00 daily request and token capacity when stacking multiple Wireseal zero-card providers.',
        inputSchema: {
          type: 'object',
          properties: {
            providers: {
              type: 'array',
              items: { type: 'string' },
              description: 'List of provider IDs (defaults to all 6 1-Click OAuth providers).',
            },
            keys_per_provider: { type: 'integer', minimum: 1, maximum: 10 },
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
    ];

  for (const tool of tools) {
    try {
      if (
        mc === docMc &&
        typeof document !== 'undefined' &&
        typeof document.modelContext?.registerTool === 'function'
      ) {
        document.modelContext.registerTool(tool);
      } else {
        mc.registerTool?.(tool);
      }
    } catch {
      // Ignore duplicate registration across hot navigations
    }
  }

  return () => {
    if (typeof mc.unregisterTool === 'function') {
      for (const tool of tools) {
        try {
          mc.unregisterTool(tool.name);
        } catch {
          // Non-fatal cleanup
        }
      }
    }
  };
}

export function WebMcpBridge({ apiBaseUrl }: { readonly apiBaseUrl: string }) {
  React.useEffect(() => mountWebMcpTools(apiBaseUrl), [apiBaseUrl]);

  return null;
}
