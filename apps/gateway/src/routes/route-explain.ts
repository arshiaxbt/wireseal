// SPDX-License-Identifier: AGPL-3.0-only
import {
  isInlineModelChain,
  parseInlineModelChain,
  parseModelSlugModifiers,
  WIRESEAL_HEADERS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { safeWaitUntil, type AppEnv } from '../env.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import { resolvePresetPreflight } from '../lib/combos.js';
import { isCompactEnabled } from '../lib/context-compactor.js';
import { isEdgeCacheRequested } from '../lib/edge-cache.js';
import { getRequestFlags } from '../lib/feature-flags.js';
import { hedgeDelayMs } from '../lib/hedging.js';
import { isRedactEnabled } from '../lib/redact-shield.js';
import {
  computeSessionAffinityKey,
  isNeverStopHeaderEnabled,
  parseProviderRoutingPreferences,
  planRouteExecution,
  RouteResolutionError,
  type RoutePlan,
  type RouteSkipReason,
} from '../lib/router.js';
import { isOnlineAllowedWithZdr, isOnlineEnabled } from '../lib/web-search.js';
import { authenticateChatRequest, parseRouteExplainInput } from './chat-completions.js';

export const routeExplainRoute = new Hono<AppEnv>().on(
  ['GET', 'POST'],
  '/v1/route/explain',
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const auth = await authenticateChatRequest(c);
    if (auth instanceof Response) return auth;
    const { principal } = auth;
    const runtime = c.get('runtime');
    const featureFlags = await getRequestFlags(c, principal.userId);
    if (!featureFlags.routeExplainEnabled) {
      return c.json(
        { error: { code: 'route_explain_disabled', message: 'Route explanation is disabled.' } },
        503,
      );
    }

    let raw: unknown = { model: c.req.query('model') };
    if (c.req.method === 'POST') {
      const body = await readBoundedRequestText(c);
      if (!body.ok) {
        return c.json({ error: { code: body.reason } }, body.reason === 'too_large' ? 413 : 400);
      }
      try {
        raw = JSON.parse(body.text);
      } catch {
        return c.json({ error: { code: 'invalid_json' } }, 400);
      }
    }
    const input = parseRouteExplainInput(raw);
    if (!input) {
      return c.json(
        {
          error: {
            code: 'invalid_request_schema',
            message: 'Supply a model and optional chat parameters.',
          },
        },
        400,
      );
    }

    const { model, messages, tools, reasoningEffort } = input;
    const slug = parseModelSlugModifiers(model);
    const inline = isInlineModelChain(model) ? parseInlineModelChain(model) : null;
    const parsed = inline?.modifiers ?? slug.modifiers;
    const headers = c.req.raw.headers;
    const providerPrefs = parseProviderRoutingPreferences(input.provider, headers);
    const neverStop = isNeverStopHeaderEnabled(headers.get(WIRESEAL_HEADERS.NEVER_STOP));
    const onBackgroundWrite = (promise: Promise<unknown>) => safeWaitUntil(c, promise);
    const preflight = await resolvePresetPreflight({
      baseModelId: slug.baseModelId,
      comboSlug: inline ? null : slug.comboSlug,
      isPlayground: principal.isPlayground,
      zdrRequired: principal.zdrOnly || parsed.zdr,
      userId: principal.userId,
      env: c.env,
      nowMs: runtime.now(),
      onBackgroundWrite,
      runtimeResolver: runtime.resolveUserCombos,
    });
    if (preflight.error !== undefined) {
      return c.json({ error: { code: 'combo_not_found' } }, 404);
    }

    const preferences = { headers, modifiers: parsed, principal };
    const modifiers = {
      zdr: preflight.effectiveZdrOnly,
      redact: isRedactEnabled(preferences),
      compact: isCompactEnabled(preferences),
      online: isOnlineEnabled(preferences),
      cache: isEdgeCacheRequested({
        ...preferences,
        stream: input.stream,
        temperature: input.temperature,
      }),
      fast: parsed.fast,
      neverStop:
        providerPrefs?.allow_fallbacks !== false &&
        (neverStop || parsed.neverStop || slug.baseModelId === 'wireseal/never-stop'),
    };
    if (
      modifiers.online &&
      modifiers.zdr &&
      (principal.zdrOnly || !isOnlineAllowedWithZdr(headers))
    ) {
      return c.json(
        { error: { code: 'zdr_online_conflict' }, requestedModel: model, modifiers },
        422,
      );
    }

    const skippedCandidates: Array<{
      provider: UpstreamProviderId;
      model: string;
      upstreamModel: string;
      reason: RouteSkipReason;
    }> = [];
    const killed = new Set<UpstreamProviderId>();
    let plan: RoutePlan | undefined;
    let unavailable: RouteResolutionError | undefined;
    try {
      plan = await planRouteExecution({
        requestedModel: model,
        featureFlags,
        principal,
        env: c.env,
        nowMs: runtime.now(),
        allowFallback:
          headers.get(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true',
        neverStop,
        providerPrefs,
        preferNativeJsonSchema: input.preferNativeJsonSchema,
        sessionKey: await computeSessionAffinityKey({
          userId: principal.userId,
          sessionIdHeader: headers.get(WIRESEAL_HEADERS.SESSION_ID),
          messages,
        }),
        complexityInput: messages ? { messages, tools, reasoningEffort } : undefined,
        resolveProviderCredential: runtime.resolveProviderCredential,
        resolveUserCredentials: runtime.resolveUserCredentials,
        resolveUserCombos: preflight.resolveUserCombos,
        onBackgroundWrite,
        dryRun: (route, reason, modelId) => {
          if (featureFlags.killedProviders.has(route.provider)) killed.add(route.provider);
          skippedCandidates.push({
            provider: route.provider,
            model: modelId,
            upstreamModel: route.upstreamModelId,
            reason,
          });
        },
      });
    } catch (error) {
      if (!(error instanceof RouteResolutionError)) throw error;
      if (error.status === 403 || error.status === 404 || !skippedCandidates.length) {
        return c.json({ error: { code: error.code } }, error.status);
      }
      unavailable = error;
    }

    // Never serialize the plan, credentials, key labels, session IDs or raw provider errors.
    const candidates = plan?.candidates ?? [];
    const canHedge = modifiers.fast && featureFlags.hedgingEnabled && candidates.length > 1;
    return c.json(
      {
        requestedModel: model,
        modifiers,
        featureFlagState: {
          hedgingEnabled: featureFlags.hedgingEnabled,
          killSwitchedProviders: [...killed],
          killSwitchedProviderCount: killed.size,
        },
        ...(canHedge ? { hedgeDelayMs: hedgeDelayMs(candidates[0]!.estimatedTtftMs) } : {}),
        eligibleCandidates: candidates.map((candidate, index) => ({
          provider: candidate.route.provider,
          upstreamModel: candidate.route.upstreamModelId,
          model: candidate.model.id,
          tier: candidate.proofTier,
          quotaSource: candidate.quotaSource,
          privacyPolicy: candidate.route.privacyPolicy,
          healthState: candidate.healthState ?? 'unknown',
          estimatedTtftMs: candidate.estimatedTtftMs ?? null,
          hedgeEligible: canHedge && index < 2,
        })),
        skippedCandidates,
        ...(unavailable ? { error: { code: unavailable.code, status: unavailable.status } } : {}),
      },
      modifiers.zdr && unavailable ? unavailable.status : 200,
    );
  },
);
