// SPDX-License-Identifier: Apache-2.0
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { runCli } from '../index.js';

const footer = '★ Useful? Star Wireseal on GitHub: https://github.com/arshiaxbt/wireseal';

async function init(args: string[], env: Record<string, string> = { NO_COLOR: '1' }) {
  const cwd = mkdtempSync(join(tmpdir(), 'wireseal-init-'));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true }));
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(['init', '--client', 'env', '--non-interactive', ...args], {
    cwd,
    homeDir: cwd,
    env,
    fetchFn: async () => Response.json({ choices: [{ message: { content: 'OK' } }] }),
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, stdout: out.join('\n'), stderr: err.join('\n') };
}

describe('wireseal init footer', () => {
  const key = ['--key', 'wsl_live_footer_test'];

  it.each([true, false])('ends a successful setup with exactly one plain line (color disabled: %s)', async (noColor) => {
    const result = await init(key, noColor ? { NO_COLOR: '1' } : {});
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.split('\n').at(-1)).toBe(footer);
    expect(result.stdout.match(/github\.com\/arshiaxbt\/wireseal/g)).toHaveLength(1);
  });

  it('keeps successful JSON output machine-readable', async () => {
    const result = await init([...key, '--json']);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true });
    expect(result.stdout).not.toContain(footer);
  });

  it.each([
    { args: [], code: 1 },
    { args: ['--client', 'unsupported'], code: 1 },
    { args: ['--dry-run'], code: 0 },
    { args: ['--help'], code: 0 },
    { args: ['--version'], code: 0 },
  ])('omits the footer without a completed setup ($args)', async ({ args, code }) => {
    const result = await init(args);
    expect(result.code).toBe(code);
    expect(result.stdout + result.stderr).not.toContain('github.com/arshiaxbt/wireseal');
  });
});
