// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/components/app-providers';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { McpConnectShowcase } from '@/components/mcp-connect-showcase';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ConnectGuide } from '@/components/connect-guide';
import { buildOpenCodeConfig } from '@/lib/opencode-config';
import { stripHtmlTags } from './strip-html-tags';

globalThis.React = React;

const location = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(location.search),
}));

function renderStudio(search = '') {
  location.search = search;
  return renderToStaticMarkup(
    React.createElement(AppProviders, { apiBaseUrl: 'https://gateway.example' }, React.createElement(ServerDirectoryProvider, null, React.createElement(ConnectGuide))),
  );
}

describe('Connect app studio', () => {
  it.each([
    ['wireseal/auto-code:ZDR:fast:zdr:REDACT', 'wireseal/auto-code:zdr:fast:redact'],
    ['wireseal/auto-code:fast:cache:compact', 'wireseal/auto-code:fast:compact:cache'],
    ['wireseal/auto-code:ZDR,wireseal/fast:redact', 'wireseal/auto-code,wireseal/fast:zdr:redact'],
    ['wireseal/never-stop:never-stop:FAST', 'wireseal/never-stop:fast'],
  ])('normalizes %s without losing policy, model or fallback order', (input, expected) => {
    const html = renderStudio(`client=cursor&model=${encodeURIComponent(input)}`);
    expect(html).toContain(expected);
    if (expected.includes(':zdr')) expect(html).toContain('zdr=1');
  });

  it.each([
    ['ts-sdk', '/v1/images/generations', '"job" in res'],
    ['py-sdk', '/v1/images/generations', 'if res.job'],
    ['py-sdk', '/v1/3d/generations', 'WiresealBinaryResponse'],
    ['ts-sdk', '/v1/3d/generations', 'res.data.byteLength'],
    ['ts-sdk', '/v1/videos/generations', '"job" in res'],
    ['py-sdk', '/v1/videos/generations', 'if res.job'],
    ['py-sdk', '/v1/audio/transcriptions', 'content_type="audio/wav"'],
    ['ts-sdk', '/v1/audio/transcriptions', 'contentType: "audio/wav"'],
  ])('keeps the %s examples compatible with %s', (client, endpoint, expected) => {
    const model = MEDIA_MODELS.find(m => m.endpoint === endpoint)!;
    const html = renderStudio(new URLSearchParams({ client, model: model.id }).toString());
    const code = stripHtmlTags(html).replaceAll('&quot;', '"');
    expect(code.includes(expected)).toBe(true);
  });

  it.each(['cursor', 'py-sdk'])('keeps %s selected and withholds replacement setup code for a missing model', client => {
    const html = renderStudio(`client=${client}&model=retired%2Fexample%3Aredact%3Azdr`);
    expect(html).toContain('Model not found. Choose another model to continue.');
    expect(html).toContain('retired/example');
    expect(html).not.toContain('wireseal/never-stop:zdr:redact');
    expect(html).not.toContain('<pre');
    expect(html).not.toContain('/keys?model=');
  });

  it('keeps strict SDK flags and reports an explicit search conflict on the initial render', () => {
    const html = renderStudio('client=py-sdk&model=wireseal/auto-code:online:ZDR:fast');
    const text = stripHtmlTags(html);
    expect(text).toContain('wireseal/auto-code:zdr:fast');
    expect(text).toContain('zdr=True');
    expect(text).toContain('fast=True');
    expect(text).not.toContain('online=True');
    expect(html).toContain('data-connect-zdr-online-conflict');
  });

  it('keeps the model label beside its value and pushes only the chevron to the end', () => {
    const picker = renderStudio().match(/<button[^>]*aria-haspopup="listbox".*?<\/button>/s)?.[0];
    expect(picker).toContain('wireseal/never-stop');
    expect(picker).not.toContain('justify-between');
    expect(picker).toMatch(/<svg[^>]*ms-auto/);
  });

  it.each([
    '',
    'client=unknown',
    'target=constructor',
    'combo=invalid',
    'combo=' +
      encodeURIComponent(
        JSON.stringify({
          slug: 'invalid',
          name: 'Invalid',
          steps: [{ modelId: 'wireseal/auto-code', provider: {} }],
        }),
      ),
    'model=wireseal%2Fauto-code&zdr=1',
  ])('keeps the gallery closed for "%s"', (search) => {
    const html = renderStudio(search);
    expect(html).not.toMatch(/<(?:dialog|p|pre|code|form)\b/);
    const header = html.match(/<header[^>]*data-workspace-strip[^>]*>[\s\S]*?<\/header>/)?.[0];
    expect(header).toContain('Connect');
    expect(header).not.toContain('gateway.example/v1');
    expect(html.indexOf('gateway.example/v1')).toBeGreaterThan(html.indexOf('</header>'));
    expect(html).toContain('Find an app');
    expect(html).toContain('More apps');
    expect(html).toContain('MCP Server');
    expect(html).toContain('Test your key');
    expect([...html.matchAll(/data-connect-app="([^"]+)"/g)].map((match) => match[1])).toEqual([
      'claude',
      'cursor',
      'codex',
      'cline',
      'opencode',
      'roocode',
      'windsurf',
      'py-sdk',
      'ts-sdk',
      'ai-sdk',
      'curl',
    ]);
  });

  it.each(['cursor', 'cline', 'roo-code'])('shows %s settings as separate fields', (client) => {
    const html = renderStudio(`client=${client}&model=wireseal%2Fauto-code&zdr=1`);
    expect(html.match(/<dialog\b/g)).toHaveLength(1);
    expect(html).not.toContain('<pre');
    expect(html).toContain('type="password"');
    expect(html).toContain('Reveal API key');
    expect(html).toContain('Copy Model');
    const href = html.match(/href="(\/keys\?[^"]+)"/)?.[1]?.replaceAll('&amp;', '&');
    const setup = new URL(href ?? '/', 'https://wireseal.test');
    expect(setup.searchParams.get('client')).toBe(client === 'roo-code' ? 'roocode' : client);
    expect(setup.searchParams.get('model')).toBe('wireseal/auto-code:zdr');
    expect(html).toContain('wireseal/auto-code:zdr');
  });

  it('resolves Claude Code aliases, prioritizes valid clients and splits Codex config from shell', () => {
    const claude = renderStudio('client=unknown&target=claude-code&model=wireseal/auto-code:zdr');
    expect(claude.match(/<pre\b/g)).toHaveLength(1);
    expect(claude).toContain('ANTHROPIC_AUTH_TOKEN');
    expect(claude).toContain('wireseal/auto-code:zdr');
    expect(claude).not.toContain(':zdr:zdr');
    const codex = renderStudio('client=codex&target=claude-code');
    expect(codex.match(/<pre\b/g)).toHaveLength(2);
    expect(codex).toContain('~/.codex/config.toml');
    expect(codex).toContain('wire_api');
    expect(codex).not.toContain('ANTHROPIC_AUTH_TOKEN');
  });

  it('opens a shared combo with its policy and a collapsed advanced SDK example', () => {
    const combo = Buffer.from(
      JSON.stringify({
        name: 'Tools',
        slug: 'tools',
        zdrOnly: true,
        steps: [{ modelId: 'wireseal/auto-code' }],
      }),
    ).toString('base64url');
    const html = renderStudio(`combo=${combo}`);
    expect(html).toContain('wireseal/combo/tools:zdr');
    expect(html).toContain('pip install wireseal');
    expect(html).toContain('Advanced');
    expect(html).not.toMatch(/<details[^>]* open/);
    const textOnly = html
      .split('<')
      .map((part, idx) => {
        if (idx === 0) return part;
        const end = part.indexOf('>');
        return end >= 0 ? part.slice(end + 1) : '';
      })
      .join('');
    expect(textOnly).toContain('zdr=True');
    expect(html).toContain(`/keys?combo=${combo}`);
  });

  it('masks the key in the displayed MCP configuration', () => {
    const key = 'sample-placeholder-for-display-test';
    const html = renderToStaticMarkup(
      React.createElement(McpConnectShowcase, {
        apiBase: 'https://gateway.example',
        apiKey: key,
        hasMintedKey: true,
        onOpenKeyModal: () => {},
      }),
    );
    expect(html).toContain('••••');
    expect(html).not.toContain(key);
  });

  it('keeps the OpenCode config environment-based with the complete selected model ID', () => {
    const id = 'wireseal/auto-code:zdr';
    const config = JSON.parse(buildOpenCodeConfig('https://gateway.example', id));
    expect(config.provider.wireseal.options).toEqual({
      apiKey: '{env:WIRESEAL_API_KEY}',
      baseURL: 'https://gateway.example/v1',
    });
    expect(config.provider.wireseal.models[id].name).toBe(id);
    const html = renderStudio(`target=opencode&model=${id}`);
    expect(html).toContain('{env:WIRESEAL_API_KEY}');
    expect(html).toContain('@ai-sdk/openai-compatible');
    expect(html).toContain('opencode.json');
  });
});
