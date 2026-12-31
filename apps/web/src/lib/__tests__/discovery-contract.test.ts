// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS, DECISION_MODELS, EXHAUSTED_PROVIDER_KINDS, GUIDE_SLUGS,
  MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR, MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES, MCP_PROTOCOL, MCP_SUPPORTED_PROTOCOLS, PROVIDER_LIST, SEMANTIC_ALIASES,
  type WiresealExhaustedProviderInfo,
} from '@wireseal/shared';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';
import { GET as ard } from '@/app/.well-known/ard.json/route';
import { GET as aiCatalog } from '@/app/.well-known/ai-catalog.json/route';
import { GET as apiCatalog } from '@/app/.well-known/api-catalog/route';
import { GET as agentCard } from '@/app/.well-known/agent-card.json/route';
import { GET as serverCard } from '@/app/.well-known/mcp/server-card.json/route';
import { GET as mcp } from '@/app/.well-known/mcp.json/route';
import { GET as auth } from '@/app/auth.md/route';
import { GET as pricing } from '@/app/pricing.md/route';
import { GET as skill } from '@/app/SKILL.md/route';
import { GET as concise } from '@/app/llms.txt/route';
import { GET as developerIndex } from '@/app/developers/llms.txt/route';
import { GET as full } from '@/app/llms-full.txt/route';
import { GET as openapi } from '@/app/openapi.json/route';
import { MCP_OAUTH_SCOPES } from '@/lib/mcp-oauth';
import { renderRouteMarkdown } from '@/lib/markdown-pages';

const providerIds = PROVIDER_LIST.map((p) => p.id);
const modelCount = ALL_MODELS.length + MEDIA_MODELS.length;

describe('Public discovery contracts', () => {
  it('keeps the docs MCP guide index, both LLM indexes and the portal catalog aligned', async () => {
    expect(GUIDE_SLUGS).toEqual(ALL_GUIDE_PAGES.map((g) => g.slug));
    const text = await (await full()).text();
    const short = await (await concise()).text();
    for (const slug of GUIDE_SLUGS) {
      expect(short).toContain('/guides/' + slug);
      expect(text).toContain('/guides/' + slug);
    }
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) expect(text).toContain('`' + model.id + '`');
    for (const id of providerIds) expect(text).toContain('`' + id + '`');
  });

  it.each(Object.entries({ ard, aiCatalog, apiCatalog, agentCard, serverCard, mcp, openapi,
    auth, pricing, skill, concise, full }))('%s exposes current catalog, authentication and route guidance', async (_, get) => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    const text = await response.text();
    for (const value of [
      'GitHub', 'Google', 'Email', 'llm-kiwi', 'z-ai',
      `${ALL_GUIDE_PAGES.length} guides`, `${MAX_ACTIVE_KEYS_PER_USER} active keys`,
      `${MAX_KEYS_MINTED_PER_HOUR} new keys per hour`, 'routes[].live_available',
      'WiresealExhaustedProviderInfo', 'error.wireseal.exhaustedProviders[]',
      ...EXHAUSTED_PROVIDER_KINDS,
    ]) expect(text, value).toContain(value);
    expect(text).toMatch(new RegExp(`\\b${modelCount} (?:verified |free )*models\\b`));
    expect(text).toMatch(new RegExp(`\\b${providerIds.length} (?:strictly recurring \\$0.00 |zero-card )*providers\\b`));
  });

  it('keeps negotiated account and pricing Markdown consistent with enforcement', () => {
    for (const path of ['/keys', '/developers', '/pricing']) {
      const { markdown } = renderRouteMarkdown(path);
      expect(markdown).toContain(`${MAX_ACTIVE_KEYS_PER_USER} active keys`);
      expect(markdown).toContain(`${MAX_KEYS_MINTED_PER_HOUR} new keys per hour`);
      expect(markdown).toContain('GitHub, Google, or Email');
    }
  });

  it('distinguishes the publication observation from the signed checkpoint on public surfaces', async () => {
    const path = '/v1/transparency/publication';
    const spec = await (await openapi()).json();
    expect(spec.paths[path]?.get.security).toEqual([]);
    for (const code of [200, 503]) {
      expect(spec.paths[path].get.responses[code].content['application/json'].schema.$ref)
        .toBe('#/components/schemas/TransparencyPublicationResponse');
    }
    const schemas = spec.components.schemas;
    expect(schemas.TransparencyPublicationResponse.properties.status.enum)
      .toEqual(['current', 'pending', 'overdue', 'stale', 'unknown']);
    expect(schemas.TransparencyCheckpointResponse.required)
      .toEqual(['origin', 'treeSize', 'rootHashBase64', 'note', 'updatedAt']);
    for (const [label, get] of Object.entries({ ard, aiCatalog, auth, skill, concise, full, developerIndex })) {
      expect((await (await get()).text()).includes(path), label).toBe(true);
    }
    for (const route of ['/verify', '/status', '/observatory']) {
      expect(renderRouteMarkdown(route).markdown).toContain(path);
    }
  });

  it('connects ARD entries, RFC 9727 link targets, skill IDs, and native MCP discovery', async () => {
    const [directory, legacy, links, agent, card, manifest] = await Promise.all(
      [ard, aiCatalog, apiCatalog, agentCard, serverCard, mcp].map(async (get) => (await get()).json()),
    );
    expect(legacy.entries).toEqual(directory.entries);
    expect(manifest).toMatchObject(card);
    expect(card.description.length).toBeLessThanOrEqual(100);
    expect(card._meta['dev.wireseal/discovery'].catalog.providerIds).toEqual(providerIds);
    expect(card.protocolVersion).toBe(MCP_PROTOCOL);
    expect(card.remotes).toEqual(card.servers.map(({ url }: { url: string }) => ({
      type: 'streamable-http', url, supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOLS],
    })));
    const [catalog, ...services] = links.linkset;
    expect(catalog.item.map((item: { href: string }) => item.href))
      .toEqual(services.map((service: { anchor: string }) => service.anchor));
    for (const service of services) {
      const { href, type } = service['service-desc'][0];
      expect(directory.entries).toContainEqual(expect.objectContaining({ url: href, type }));
    }
    const agentEntry = directory.entries.find((entry: { type: string }) => entry.type === 'application/a2a-agent-card+json');
    expect(agentEntry.capabilities).toEqual(agent.skills.map((item: { id: string }) => item.id));
    expect(agent.supportedInterfaces[0].url).toBe(card.transport.endpoint);
    expect(agent.version).toBe(card.version);
  });

  it('publishes the shipped OpenAPI 3.1 model choices, OAuth flow and key quota responses', async () => {
    const spec = await (await openapi()).json();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info['x-wireseal-catalog']).toEqual({
      models: modelCount, llms: ALL_MODELS.length, media: MEDIA_MODELS.length,
      decisions: DECISION_MODELS.length, providers: providerIds.length, providerIds,
      guides: ALL_GUIDE_PAGES.length,
    });
    expect(spec.info['x-wireseal-key-limits']).toEqual({
      maxActiveKeysPerUser: MAX_ACTIVE_KEYS_PER_USER, maxKeysMintedPerHour: MAX_KEYS_MINTED_PER_HOUR,
    });
    const keys = spec.paths['/api/keys'].post;
    expect(keys.security).toEqual([{ SessionCookieAuth: [] }]);
    expect(keys.responses[400].description).toContain('max_active_keys_reached');
    expect(keys.responses[429].description).toContain('api_key_rate_limit_exceeded');
    expect(keys.responses[429].headers['Retry-After'].schema.type).toBe('integer');
    const flow = spec.components.securitySchemes.OAuth2.flows.authorizationCode;
    expect(Object.keys(flow.scopes)).toEqual([...MCP_OAUTH_SCOPES]);
    const agent = await (await agentCard()).json();
    expect(agent.securitySchemes.oauth2.oauth2SecurityScheme.flows.authorizationCode).toEqual(flow);
    expect(spec.paths['/docs/mcp'].post.security).toEqual([]);
    expect(spec.paths['/v1/chat/completions'].post.security).toContainEqual({ OAuth2: ['mcp:inference'] });
    for (const methods of Object.values(spec.paths) as Record<string, { security?: { OAuth2?: string[] }[] }>[]) {
      for (const operation of Object.values(methods)) {
        for (const requirement of operation.security ?? []) {
          for (const scope of requirement.OAuth2 ?? []) expect(MCP_OAUTH_SCOPES).toContain(scope);
        }
      }
    }
    const schemas = spec.components.schemas;
    for (const name of ['ChatCompletionRequest', 'OpenAiResponsesRequest', 'AnthropicMessageRequest', 'TokenCountRequest']) {
      expect(schemas[name].properties.model['x-known-models'])
        .toEqual([...ALL_MODELS, ...SEMANTIC_ALIASES].map((model) => model.id));
    }
    for (const endpoint of new Set(MEDIA_MODELS.map((model) => model.endpoint))) {
      const request = spec.paths[endpoint].post.requestBody.content;
      const ref = (request['application/json'] ?? request['multipart/form-data']).schema.$ref;
      const model = schemas[ref.split('/').pop()].properties.model;
      expect(model['x-known-models']).toEqual([...MEDIA_MODELS, ...MEDIA_SEMANTIC_ALIASES]
        .filter((entry) => entry.endpoint === endpoint).map((entry) => entry.id));
      if (model.default) expect(model['x-known-models']).toContain(model.default);
    }
  });

  it('links model and error schemas to the exact per-route and exhausted-provider wire shapes', async () => {
    const { paths, components: { schemas } } = await (await openapi()).json();
    const models = paths['/v1/models'].get;
    expect(models.parameters).toContainEqual(expect.objectContaining({
      name: 'include_offline', description: expect.stringContaining('connected_only=false'),
    }));
    expect(await (await skill()).text()).toContain('include_offline=true&connected_only=false');
    expect(models.responses[200].content['application/json'].schema.$ref).toBe('#/components/schemas/ModelListResponse');
    expect(schemas.ModelListResponse.properties.data.items.$ref).toBe('#/components/schemas/ModelEntry');
    const entry = schemas.ModelEntry.properties;
    expect(entry.live_available.type).toBe('boolean');
    expect(entry.routes.items.required).toContain('live_available');
    expect(entry.routes.items.properties.live_available.type).toBe('boolean');
    expect(entry.routes.items.properties.provider.enum).toEqual(providerIds);
    expect(paths['/v1/chat/completions'].post.responses[429].content['application/json'].schema.$ref)
      .toBe('#/components/schemas/ErrorResponse');
    expect(schemas.ErrorResponse.properties.error.$ref).toBe('#/components/schemas/ErrorDetail');
    expect(schemas.ErrorDetail.properties.wireseal.$ref).toBe('#/components/schemas/WiresealErrorContext');
    expect(schemas.WiresealErrorContext.properties.exhaustedProviders.items.$ref)
      .toBe('#/components/schemas/WiresealExhaustedProviderInfo');
    const exhausted = schemas.WiresealExhaustedProviderInfo;
    const required: WiresealExhaustedProviderInfo = {
      provider: 'llm-kiwi', reason: 'cooldown', retryAfterSeconds: 1, cooldownUntilMs: 1000,
    };
    expect(exhausted.required).toEqual(Object.keys(required));
    expect(exhausted.properties.provider.enum).toEqual(providerIds);
    expect(exhausted.properties.status).toMatchObject({ type: 'integer', minimum: 100, maximum: 599 });
    expect(exhausted.properties.kind.enum).toEqual(EXHAUSTED_PROVIDER_KINDS);
  });
});
