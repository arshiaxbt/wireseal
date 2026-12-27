// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPTS_DIR = path.resolve(import.meta.dirname, '../../../scripts');

describe('Cloudflare Web Analytics CSP & Sentry source maps hygiene', () => {
  it('allows Cloudflare Web Analytics beacon and new guide routes in strict edge-cache CSP', async () => {
    const mod = (await import(
      pathToFileURL(path.join(SCRIPTS_DIR, 'wrap-open-next-edge-cache.mjs')).href
    )) as { buildWrapperSource: (v: string, paths: string[]) => string };

    const wrapper = mod.buildWrapperSource('test-v96', ['/']);
    expect(wrapper).toContain('https://static.cloudflareinsights.com');
    expect(wrapper).toContain('https://cloudflareinsights.com');
    expect(wrapper).toContain('/guides/free-goose-api');
    expect(wrapper).toContain('/guides/free-crush-api');
    expect(wrapper).toContain('/guides/free-cherry-studio-api');
  });

  it('strips every .map file under public Workers Assets while preserving JS bundles', async () => {
    const mod = (await import(
      pathToFileURL(path.join(SCRIPTS_DIR, 'upload-sentry-sourcemaps.mjs')).href
    )) as {
      collectSourceMapFiles: (dir: string) => Promise<string[]>;
      stripPublicSourceMaps: (dir: string) => Promise<number>;
    };

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-sourcemaps-'));
    try {
      const chunkDir = path.join(tmp, '_next', 'static', 'chunks');
      await fs.mkdir(chunkDir, { recursive: true });
      await fs.writeFile(path.join(chunkDir, 'app.js'), 'console.log("ok");', 'utf8');
      await fs.writeFile(path.join(chunkDir, 'app.js.map'), '{"version":3}', 'utf8');
      await fs.writeFile(path.join(chunkDir, 'vendor.css.map'), '{"version":3}', 'utf8');

      expect(await mod.collectSourceMapFiles(tmp)).toHaveLength(2);
      const removed = await mod.stripPublicSourceMaps(tmp);
      expect(removed).toBe(2);
      expect(await mod.collectSourceMapFiles(tmp)).toHaveLength(0);
      await expect(fs.access(path.join(chunkDir, 'app.js'))).resolves.toBeUndefined();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
