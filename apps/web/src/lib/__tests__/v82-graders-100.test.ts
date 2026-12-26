// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GET as getOAuthAs } from '@/app/.well-known/oauth-authorization-server/route';
import { POST as postOAuthToken } from '@/app/api/oauth/mcp/token/route';
import {
  OPTIONS as optionsOAuthRevoke,
  POST as postOAuthRevoke,
} from '@/app/api/oauth/mcp/revoke/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { GET as getAuthMd } from '@/app/auth.md/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { renderRouteMarkdown } from '@/lib/markdown-pages';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

describe('V82 External Graders 100/100: Poppy OAuth, Revocation, Nonce CSP, Sandbox & CSS Hygiene', () => {
  it('publishes Poppy-compliant revocation_endpoint and all 3 OAuth grant types and enforces invalid_grant on refresh_token', async () => {
    const asRes = await getOAuthAs(
      new Request('https://wireseal.dev/.well-known/oauth-authorization-server'),
    );
    expect(asRes.status).toBe(200);
    const meta = (await asRes.json()) as {
      revocation_endpoint: string;
      grant_types_supported: string[];
    };
    expect(meta.revocation_endpoint).toBe('https://wireseal.dev/api/oauth/mcp/revoke');
    expect(meta.grant_types_supported).toEqual([
      'authorization_code',
      'refresh_token',
      'urn:workos:agent-auth:grant-type:claim',
    ]);

    // PAP active probe: refresh_token with unknown token MUST return invalid_grant (never unsupported_grant_type)
    const refreshRes = await postOAuthToken(
      new Request('https://wireseal.dev/api/oauth/mcp/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&refresh_token=invalid_unissued_refresh_token',
      }),
    );
    expect(refreshRes.status).toBe(400);
    const refreshJson = (await refreshRes.json()) as { error: string };
    expect(refreshJson.error).toBe('invalid_grant');

    // PAP claim grant with unknown token MUST return invalid_grant
    const claimRes = await postOAuthToken(
      new Request('https://wireseal.dev/api/oauth/mcp/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=urn:workos:agent-auth:grant-type:claim&claim_token=invalid_claim_token',
      }),
    );
    expect(claimRes.status).toBe(400);
    const claimJson = (await claimRes.json()) as { error: string };
    expect(claimJson.error).toBe('invalid_grant');

    // RFC 7009 revocation endpoint validates missing token (400) and returns 200 on unknown token
    expect((await optionsOAuthRevoke()).status).toBe(204);
    const missingTokenRes = await postOAuthRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: '',
      }),
    );
    expect(missingTokenRes.status).toBe(400);

    const revokeRes = await postOAuthRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=unknown_nonexistent_token_12345',
      }),
    );
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.headers.get('cache-control')).toBe('no-store');
  });

  it('enforces strict per-request nonce CSP (zero unsafe-inline in script-src) in the edge cache wrapper', () => {
    const wrapperSrc = readFileSync(
      resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs'),
      'utf8',
    );
    expect(wrapperSrc).toContain("default-src 'none';");
    expect(wrapperSrc).toContain("script-src 'self' 'nonce-");
    expect(wrapperSrc).toContain('new HTMLRewriter()');
    expect(wrapperSrc).not.toMatch(/script-src[^;\n]*'unsafe-inline'/);
    expect(wrapperSrc).not.toContain("'strict-dynamic'");
  });

  it('documents the zero-spend Sandbox server and paths across openapi.json, auth.md, and llms.txt', async () => {
    const [openApiRes, authMdRes, llmsRes] = await Promise.all([
      getOpenApi(),
      getAuthMd(),
      getLlmsTxt(),
    ]);
    const spec = (await openApiRes.json()) as {
      servers: Array<{ url: string; description: string }>;
      paths: Record<string, unknown>;
    };
    expect(spec.servers.some((s) => s.url === 'https://sandbox.wireseal.dev')).toBe(true);
    expect(spec.paths['/v1/sandbox']).toBeDefined();
    expect(spec.paths['/v1/sandbox/models']).toBeDefined();
    expect(spec.paths['/v1/sandbox/chat/completions']).toBeDefined();
    expect(spec.paths['/v1/sandbox/messages']).toBeDefined();
    expect(spec.paths['/v1/sandbox/responses']).toBeDefined();

    const authMd = await authMdRes.text();
    expect(authMd).toContain('/api/oauth/mcp/revoke');
    expect(authMd).toContain('https://sandbox.wireseal.dev');

    const llmsTxt = await llmsRes.text();
    expect(llmsTxt).toContain('https://sandbox.wireseal.dev');
    expect(llmsTxt).toContain('https://wireseal.dev/sandbox');

    const sandboxMd = renderRouteMarkdown('/sandbox');
    expect(sandboxMd.status).toBe(200);
    expect(sandboxMd.markdown).toContain('https://sandbox.wireseal.dev');
    expect(sandboxMd.markdown).toContain('wsl_test_sandbox');
  });

  it('keeps landing-lusion-flow.css free of duplicate .lusion-chapter-rail selectors and near-duplicate hex colors', () => {
    const css = readFileSync(
      resolve(WEB_ROOT, 'src/components/landing-lusion-flow.css'),
      'utf8',
    );
    const railMatches = css.match(/^\.lusion-chapter-rail\s*\{/gm) ?? [];
    expect(railMatches).toHaveLength(1);
    expect(css).not.toContain('#050608');
    expect(css).not.toContain('#08090c');
    expect(css).not.toContain('#f5f5f7');
  });

  it('publishes Last verified stamp, Glama connector, FAQPage JSON-LD on key hubs, and /guides/openrouter-alternatives-free', async () => {
    const llmsRes = await getLlmsTxt();
    const llmsTxt = await llmsRes.text();
    expect(llmsTxt).toMatch(/^> Last verified: \d{4}-\d{2}-\d{2}$/m);
    expect(llmsTxt).toContain('https://glama.ai/mcp/connectors/dev.wireseal/gateway');
    expect(llmsTxt).toContain('/guides/openrouter-alternatives-free');

    const { getAllGuidePageBySlug } = await import('@/app/guides/guides-catalog');
    const altGuide = getAllGuidePageBySlug('openrouter-alternatives-free');
    expect(altGuide).toBeDefined();
    expect(altGuide!.title.length).toBeLessThanOrEqual(53);
    expect(altGuide!.faqs.length).toBeGreaterThanOrEqual(3);

    for (const relPath of [
      'src/app/developers/page.tsx',
      'src/app/models/page.tsx',
      'src/app/providers/page.tsx',
    ]) {
      const src = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
      expect(src, `${relPath} missing FAQPage JSON-LD`).toContain("'@type': 'FAQPage'");
    }
  });
});
