// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { GET as concise } from '@/app/llms.txt/route';
import { GET as full } from '@/app/llms-full.txt/route';
import { GET as developers } from '@/app/developers/llms.txt/route';
import { GET as serverCard } from '@/app/.well-known/mcp/server-card.json/route';
import { buildKyotoFixture, CHUNK_SIZES, replayKyoto } from '../kyoto-fixture';
import { renderRouteMarkdown } from '../markdown-pages';

describe('The Kyoto Test', () => {
  it.each(CHUNK_SIZES)('reassembles parallel weather calls with %s framing', (size) => {
    const fixture = buildKyotoFixture(size);
    expect(fixture.license).toBe('Apache-2.0');
    expect(fixture).toEqual(buildKyotoFixture(size));
    expect(fixture.chunks.flat()).toEqual(buildKyotoFixture('frame').chunks.flat());
    const steps = replayKyoto(fixture.chunks);
    const final = steps.at(-1)!;
    expect(final.done).toBe(true);
    expect(final.calls).toEqual(fixture.expectedToolCalls);
    expect(final.calls.map((call) => JSON.parse(call.arguments).city)).toEqual(['Zürich', '京都']);
    expect(final.calls.every((call) => call.name === 'weather')).toBe(true);
    expect(final.calls).toEqual(steps.find((step) => step.done)?.calls);
    expect(() => JSON.parse(final.merged)).toThrow();
    if (size === 'frame') {
      expect(final.merged).not.toContain('�');
      expect(final.merged).toContain('{"city":"京{"city":"Zü');
    } else {
      expect(fixture.chunks.every((c) => c.length <= size)).toBe(true);
    }

    const { chunks, expectedStatus, expectedToolCalls } = fixture.firstFrameError;
    const isolated = replayKyoto(chunks);
    expect(isolated.at(-1)).toMatchObject({ error: expectedStatus, calls: expectedToolCalls });
    expect(isolated.every((s) => !s.calls.length)).toBe(true);
    expect(isolated.at(-1)?.merged).toContain('late');
  });

  it('buffers split code points and waits for the final LF before parsing a frame', () => {
    const { chunks } = buildKyotoFixture(1);
    const bytes = chunks.flat();
    const i = bytes.indexOf(0xe4);
    expect(bytes.slice(i, i + 3)).toEqual([0xe4, 0xba, 0xac]);
    const steps = replayKyoto(chunks);
    expect(steps[i + 2]?.raw).not.toContain('京');
    expect(steps[i + 3]?.raw).toContain('京');
    expect(steps.every((s) => !s.raw.includes('�'))).toBe(true);
    const end = bytes.indexOf(13, i);
    expect(bytes.slice(end, end + 4)).toEqual([13, 10, 13, 10]);
    expect(steps[end + 3]?.calls[1]).toBeUndefined();
    expect(steps[end + 4]?.calls[1]?.arguments).toContain('京');
    expect(steps.at(-1)?.merged).toContain('���');
  });
});

describe('MCP Apps discovery', () => {
  const resources = [
    'ui://wireseal/model-picker',
    'ui://wireseal/receipt-verifier',
    'ui://wireseal/live-observatory',
  ];

  it('advertises widgets and preflight on both servers without changing docs auth', async () => {
    const card = await (await serverCard()).json();
    expect(card.servers).toHaveLength(2);
    for (const server of [card, ...card.servers]) {
      expect(server._meta['dev.wireseal/mcp-apps']).toEqual({
        specification: 'SEP-1865',
        extension: 'io.modelcontextprotocol/ui',
        resources,
        preflight: 'wireseal_can_run',
      });
    }
    expect(card.servers[0].url).toMatch(/\/mcp$/);
    expect(card.servers[1].url).toMatch(/\/docs\/mcp$/);
    expect(card.servers[1].authentication).toEqual({ required: false, schemes: ['none'] });
  });

  it('keeps the plain text indexes and negotiated documentation in sync', async () => {
    const texts = await Promise.all(
      [concise, full, developers].map(async (get) => (await get()).text()),
    );
    for (const text of [
      ...texts,
      renderRouteMarkdown('/developers').markdown,
      renderRouteMarkdown('/pricing').markdown,
    ]) {
      for (const token of [
        'SEP-1865',
        'io.modelcontextprotocol/ui',
        ...resources,
        '/docs/mcp',
        'wireseal_can_run',
        '/kyoto',
      ]) {
        expect(text).toContain(token);
      }
    }
    expect(renderRouteMarkdown('/kyoto')).toMatchObject({
      status: 200,
      markdown: expect.stringContaining('京都'),
    });
  });
});
