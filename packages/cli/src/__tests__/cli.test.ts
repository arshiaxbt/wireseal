// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isCliMainModule } from '../cli.js';
import {
  CLI_VERSION,
  DEFAULT_STATE_FILE,
  formatAuditResult,
  formatChatCitations,
  formatChatResult,
  formatChatTurnFooter,
  formatLogVerifyResult,
  formatMigrateResult,
  formatReceiptResult,
  HEADER_WIRESEAL_WEB_CITATIONS,
  parseWebCitationsHeader,
  runAudit,
  runCli,
  runMigrate,
  runReceiptVerificationWithRetry,
  SUPPORTED_MIGRATE_SOURCES,
} from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../../dist');
const builtBinPath = path.resolve(distDir, 'cli.js');

describe('@wireseal/cli wrapper', () => {
  it('exposes CLI v4.5.1 and runs init dry-run cleanly with masked key', async () => {
    expect(CLI_VERSION).toBe('4.5.1');
    const out: string[] = [];
    const err: string[] = [];

    const verCode = await runCli(['--version'], {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
    });
    expect(verCode).toBe(0);
    expect(out.join('\n')).toBe('4.5.1');

    out.length = 0;
    const initCode = await runCli(
      ['init', '--client', 'codex', '--key', 'wsl_live_cli_wrapper', '--dry-run', '--json'],
      {
        stdout: (t) => out.push(t),
        stderr: (t) => err.push(t),
        env: { NO_COLOR: '1' },
      },
    );
    expect(initCode).toBe(0);
    const rawOut = out.join('\n');
    expect(rawOut).not.toContain('wsl_live_cli_wrapper');
    const parsed = JSON.parse(rawOut) as {
      ok: boolean;
      files: Array<{ client: string }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.files[0]?.client).toBe('codex');
  });

  it('detects main module execution through symlinks via isCliMainModule', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'wireseal-cli-symlink-unit-'));
    try {
      const cliSourcePath = path.resolve(__dirname, '../cli.ts');
      const symlinkPath = path.join(tmpDir, 'wireseal');
      symlinkSync(cliSourcePath, symlinkPath);

      const metaUrl = pathToFileURL(cliSourcePath).href;
      expect(isCliMainModule(metaUrl, cliSourcePath)).toBe(true);
      expect(isCliMainModule(metaUrl, symlinkPath)).toBe(true);
      expect(isCliMainModule(metaUrl, path.join(tmpDir, 'other.js'))).toBe(false);
      expect(isCliMainModule(metaUrl, undefined)).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes built standalone dist/cli.js directly and through a real symlink', () => {
    if (!existsSync(builtBinPath)) return;
    const directOutput = execFileSync(process.execPath, [builtBinPath, '--version'], {
      encoding: 'utf8',
    }).trim();
    expect(directOutput).toBe('4.5.1');

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'wireseal-cli-symlink-bin-'));
    try {
      const symlinkPath = path.join(tmpDir, 'wireseal');
      symlinkSync(builtBinPath, symlinkPath);
      const symlinkOutput = execFileSync(process.execPath, [symlinkPath, '--version'], {
        encoding: 'utf8',
      }).trim();
      expect(symlinkOutput).toBe('4.5.1');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('re-exports all chat and receipt verification helpers matching wireseal-verify (B13 & B4-sdk)', async () => {
    expect(HEADER_WIRESEAL_WEB_CITATIONS).toBe('X-Wireseal-Web-Citations');
    expect(typeof DEFAULT_STATE_FILE).toBe('string');
    expect(typeof formatChatResult).toBe('function');
    expect(typeof formatChatTurnFooter).toBe('function');
    expect(typeof formatReceiptResult).toBe('function');
    expect(typeof formatLogVerifyResult).toBe('function');
    expect(typeof runReceiptVerificationWithRetry).toBe('function');
    expect(typeof runAudit).toBe('function');
    expect(typeof formatAuditResult).toBe('function');
    expect(typeof runMigrate).toBe('function');
    expect(typeof formatMigrateResult).toBe('function');
    expect(SUPPORTED_MIGRATE_SOURCES).toEqual(['openrouter', 'litellm']);

    const encoded = Buffer.from(
      JSON.stringify([
        {
          t: 'Wireseal Docs',
          u: 'https://www.wireseal.dev/docs',
          s: 'Cryptographically verified free AI gateway.',
        },
      ]),
      'utf8',
    ).toString('base64url');

    const parsed = parseWebCitationsHeader(encoded);
    expect(parsed).toEqual([
      {
        title: 'Wireseal Docs',
        url: 'https://www.wireseal.dev/docs',
        snippet: 'Cryptographically verified free AI gateway.',
        source: 'wireseal.dev',
      },
    ]);
    const formatted = formatChatCitations(parsed, true);
    expect(formatted).toContain('Wireseal Docs — https://www.wireseal.dev/docs (wireseal.dev)');
    expect(formatted).not.toContain('Cryptographically verified free AI gateway.');
  });

  it('ships self-contained .d.ts files with zero wireseal-verify workspace imports', () => {
    if (!existsSync(distDir)) return;
    const dtsFiles = readdirSync(distDir).filter((f) => f.endsWith('.d.ts'));
    if (dtsFiles.length === 0) return;
    for (const file of dtsFiles) {
      const content = readFileSync(path.join(distDir, file), 'utf8');
      expect(content).not.toContain('wireseal-verify');
      expect(content).not.toContain('@wireseal/');
    }
  });
});
