// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { prefersMarkdownResponse, proxy } from '@/proxy';
import { GET as getMarkdown } from '@/app/api/markdown/[[...slug]]/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { GET as getPricingMd } from '@/app/pricing.md/route';
import { GET as getSkillMd } from '@/app/SKILL.md/route';
import { GET as getAgentSkillsIndex } from '@/app/.well-known/agent-skills/index.json/route';
import { GET as getLegacySkillsIndex } from '@/app/.well-known/skills/index.json/route';
import { GET as getAgentSkillFile } from '@/app/.well-known/agent-skills/wireseal-gateway/SKILL.md/route';
import { GET as getAiCatalog } from '@/app/.well-known/ai-catalog.json/route';
import { GET as getMcpRegistryAuth } from '@/app/.well-known/mcp-registry-auth/route';

describe('V5.3 Agent Readiness, GEO & Technical SEO Upgrades', () => {
  it('negotiates text/markdown only when Accept prefers markdown over HTML', () => {
    expect(prefersMarkdownResponse('text/markdown')).toBe(true);
    expect(prefersMarkdownResponse('text/markdown, text/html;q=0.9')).toBe(true);
    expect(prefersMarkdownResponse('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')).toBe(false);
    expect(prefersMarkdownResponse('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdownResponse(null)).toBe(false);
  });

  it('proxy rewrites Accept: text/markdown requests with Vary and leaves passthrough HTML Link/Vary untouched for SSR', () => {
    const mdReq = new NextRequest('https://wireseal.dev/developers', {
      headers: { Accept: 'text/markdown' },
    });
    const mdRes = proxy(mdReq);
    expect(mdRes.headers.get('vary')?.toLowerCase()).toContain('accept');
    expect(mdRes.headers.get('vary')?.toLowerCase()).toContain('user-agent');
    expect(mdRes.headers.get('x-middleware-rewrite')).toContain('/api/markdown/developers');

    const htmlReq = new NextRequest('https://wireseal.dev/', {
      headers: { Accept: 'text/html' },
    });
    const htmlRes = proxy(htmlReq);
    expect(htmlRes.headers.get('vary')).toBeNull();
    expect(htmlRes.headers.get('link')).toBeNull();
    expect(htmlRes.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('serves rich Markdown 200 on known routes and Markdown 404 on unknown routes', async () => {
    const homeRes = await getMarkdown(new NextRequest('https://wireseal.dev/api/markdown'), {
      params: Promise.resolve({}),
    });
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('content-type')).toContain('text/markdown');
    expect(homeRes.headers.get('vary')).toContain('Accept');
    const homeBody = await homeRes.text();
    expect(homeBody).toContain('# Wireseal');
    expect(homeBody).toContain('https://wireseal.dev/developers');

    const devRes = await getMarkdown(
      new NextRequest('https://wireseal.dev/api/markdown/developers'),
      { params: Promise.resolve({ slug: ['developers'] }) },
    );
    expect(devRes.status).toBe(200);
    expect(await devRes.text()).toContain('RFC 8594');

    const notFoundRes = await getMarkdown(
      new NextRequest('https://wireseal.dev/api/markdown/__does-not-exist-404'),
      { params: Promise.resolve({ slug: ['__does-not-exist-404'] }) },
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('content-type')).toContain('text/markdown');
    expect(notFoundRes.headers.get('vary')).toContain('Accept');
    const notFoundBody = await notFoundRes.text();
    expect(notFoundBody.length).toBeGreaterThan(80);
    expect(notFoundBody).toContain('https://wireseal.dev/llms.txt');
    expect(notFoundBody).toContain('https://wireseal.dev/sitemap.xml');
  });

  it('exposes 100% operationIds, typed responses, ErrorResponse, and OAuth2 scopes in OpenAPI 3.1', async () => {
    const res = await getOpenApi();
    expect(res.status).toBe(200);
    const spec = (await res.json()) as {
      components: {
        securitySchemes: Record<string, unknown>;
        schemas: Record<string, unknown>;
      };
      paths: Record<string, Record<string, { operationId?: string; responses: Record<string, { content?: unknown }> }>>;
      'x-api-versioning'?: { minimumNoticeDays: number };
    };

    expect(spec.components.securitySchemes.OAuth2).toBeDefined();
    expect(spec.components.schemas.ErrorResponse).toBeDefined();
    expect(spec['x-api-versioning']?.minimumNoticeDays).toBe(90);

    const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
    const seenOpIds = new Set<string>();
    let totalOps = 0;
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!httpMethods.has(method.toLowerCase())) continue;
        totalOps++;
        expect(op.operationId).toBeTruthy();
        expect(seenOpIds.has(op.operationId!)).toBe(false);
        seenOpIds.add(op.operationId!);
        for (const [status, resp] of Object.entries(op.responses)) {
          if (status === '202' && ['/mcp', '/docs/mcp'].includes(path)) {
            expect(resp.content).toBeUndefined();
            continue;
          }
          expect(resp.content).toBeDefined();
        }
        expect(op.responses['400']).toBeDefined();
        expect(op.responses['429']).toBeDefined();
        expect(op.responses['500']).toBeDefined();
      }
    }
    expect(totalOps).toBeGreaterThanOrEqual(32);
  });

  it('serves spec-compliant llms.txt (<200 char blockquote, When to Use, Contact) and machine-readable files', async () => {
    const llmsRes = await getLlmsTxt();
    const llmsText = await llmsRes.text();
    const blockquoteLine = llmsText.split('\n').find((line) => line.startsWith('> ')) ?? '';
    expect(blockquoteLine.length).toBeGreaterThan(20);
    expect(blockquoteLine.length - 2).toBeLessThanOrEqual(200);
    expect(llmsText).toContain('## When to Use Wireseal');
    expect(llmsText).toContain('## Contact');
    expect(llmsText).toContain('https://wireseal.dev/developers');
    expect(llmsText).toContain('https://wireseal.dev/pricing.md');
    expect(llmsText).toContain('support@wireseal.dev');

    const pricingRes = await getPricingMd();
    expect(pricingRes.headers.get('content-type')).toContain('text/markdown');
    expect(await pricingRes.text()).toContain('$0.00');

    const skillRes = await getSkillMd();
    expect(skillRes.headers.get('content-type')).toContain('text/markdown');
    expect(await skillRes.text()).toContain('name: wireseal-gateway');

    const catalogRes = await getAiCatalog();
    const catalog = (await catalogRes.json()) as { resources: Array<{ type: string }> };
    expect(catalog.resources.map((r) => r.type)).toContain('mcp-server');
    expect(catalog.resources.map((r) => r.type)).toContain('openapi');

    const authRes = await getMcpRegistryAuth();
    expect((await authRes.text()).trim()).toMatch(/^v=MCPv1; k=ed25519; p=/);

    const [agentSkillsRes, legacySkillsRes, skillFileRes] = await Promise.all([
      getAgentSkillsIndex(),
      getLegacySkillsIndex(),
      getAgentSkillFile(),
    ]);
    expect(agentSkillsRes.status).toBe(200);
    expect(legacySkillsRes.status).toBe(200);
    expect(skillFileRes.status).toBe(200);
    const agentIndex = (await agentSkillsRes.json()) as {
      $schema: string;
      skills: Array<{ name: string; type: string; url: string; digest: string; description: string }>;
    };
    const legacyIndex = (await legacySkillsRes.json()) as typeof agentIndex;
    expect(agentIndex.$schema).toBe('https://schemas.agentskills.io/discovery/0.2.0/schema.json');
    expect(agentIndex.skills[0]?.name).toBe('wireseal-gateway');
    expect(agentIndex.skills[0]?.type).toBe('skill-md');
    expect(agentIndex.skills[0]?.url).toBe('/.well-known/agent-skills/wireseal-gateway/SKILL.md');
    expect(agentIndex.skills[0]?.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(legacyIndex).toEqual(agentIndex);
    expect(await skillFileRes.text()).toContain('name: wireseal-gateway');
  });
});
