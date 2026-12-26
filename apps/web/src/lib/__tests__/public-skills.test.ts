// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { GET as rootSkill } from '@/app/SKILL.md/route';
import { GET as index } from '@/app/.well-known/agent-skills/index.json/route';
import { GET as legacyIndex } from '@/app/.well-known/skills/index.json/route';
import { GET as gateway } from '@/app/.well-known/agent-skills/wireseal-gateway/SKILL.md/route';
import { GET as verify } from '@/app/.well-known/agent-skills/wireseal-verify/SKILL.md/route';
import { GET as mcp } from '@/app/.well-known/agent-skills/wireseal-mcp/SKILL.md/route';

const repo = resolve(import.meta.dirname, '../../../../..');
const routes = new Map<string, () => Response | Promise<Response>>([
  ['wireseal-gateway', gateway],
  ['wireseal-verify', verify],
  ['wireseal-mcp', mcp],
] as const);

it('indexes every installable skill with identical frontmatter, bytes and SHA-256', async () => {
  const manifest = await (await index()).json();
  expect(await (await legacyIndex()).json()).toEqual(manifest);
  const plugin = JSON.parse(readFileSync(resolve(repo, 'plugin.json'), 'utf8'));
  const names = [...routes.keys()];
  expect(readdirSync(resolve(repo, 'skills')).sort()).toEqual([...names].sort());
  expect(plugin.skills).toEqual(names.map((name) => `skills/${name}/SKILL.md`));
  expect(manifest.skills).toHaveLength(names.length);
  for (const [i, name] of names.entries()) {
    const response = await routes.get(name)!();
    expect(response.headers.get('content-type')).toContain('text/markdown');
    const markdown = await response.text();
    const entry = manifest.skills[i];
    expect(entry).toMatchObject({
      name, type: 'skill-md',
      url: `/.well-known/agent-skills/${name}/SKILL.md`,
      digest: 'sha256:' + createHash('sha256').update(markdown).digest('hex'),
    });
    expect(markdown.startsWith(`---\nname: ${name}\ndescription: ${entry.description}\n`)).toBe(true);
    if (name === 'wireseal-gateway') expect(await (await rootSkill()).text()).toBe(markdown);
    // Refresh the checked-in skills.sh distribution with pnpm --filter @wireseal/web sync:skills.
    await expect(markdown).toMatchFileSnapshot(resolve(repo, plugin.skills[i]));
  }
});
