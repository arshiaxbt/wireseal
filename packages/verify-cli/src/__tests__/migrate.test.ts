// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../run-cli.js';
import { redactSecretsInText, runMigrate } from '../commands/migrate.js';

const FAKE_OR_KEY = 'sk-or-v1-' + 'fake_openrouter_' + '998877';
const FAKE_LITELLM_KEY = 'sk-' + 'litellm_master_' + '5544332211';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('wireseal migrate', () => {
  it('redacts raw secret values from env, YAML, JSON, and docker-compose list entries', () => {
    expect(redactSecretsInText(`OPENROUTER_API_KEY=${FAKE_OR_KEY}`)).toBe(
      'OPENROUTER_API_KEY=[REDACTED]',
    );
    expect(redactSecretsInText(`  api_key: ${FAKE_LITELLM_KEY}`)).toBe('  api_key: [REDACTED]');
    expect(redactSecretsInText(`      - LITELLM_MASTER_KEY=custom_secret_value`)).toBe(
      '      - LITELLM_MASTER_KEY=[REDACTED]',
    );
    expect(redactSecretsInText(`  api_key: os.environ/OPENROUTER_API_KEY`)).toBe(
      '  api_key: os.environ/OPENROUTER_API_KEY',
    );
  });

  it('defaults to dry-run for OpenRouter .env without modifying files or echoing secrets', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-or-dry-');
    const homeDir = await makeTempDir('wireseal-migrate-home-');
    const envPath = path.join(projectDir, '.env');
    const original = [
      `OPENROUTER_API_KEY=${FAKE_OR_KEY}`,
      'OPENROUTER_API_BASE=https://openrouter.ai/api/v1',
      'OPENAI_BASE_URL=https://openrouter.ai/api/v1/',
      'OPENAI_MODEL=deepseek/deepseek-r1:free',
      '',
    ].join('\n');
    await fs.writeFile(envPath, original, 'utf8');

    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(
      ['migrate', '--from', 'openrouter', '--path', projectDir, '--json'],
      {
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
        homeDir,
        env: { HOME: homeDir, NO_COLOR: '1' },
      },
    );

    expect(code).toBe(0);
    expect(err).toEqual([]);
    const rawOut = out.join('\n');
    expect(rawOut).not.toContain(FAKE_OR_KEY);
    expect(rawOut).toContain('[REDACTED]');

    const parsed = JSON.parse(rawOut) as Awaited<ReturnType<typeof runMigrate>>;
    expect(parsed.dryRun).toBe(true);
    expect(parsed.apply).toBe(false);
    expect(parsed.modifiedFiles).toBe(1);
    expect(parsed.targetBaseUrl).toBe('https://api.wireseal.dev/v1');
    expect(parsed.targetModel).toBe('wireseal/never-stop');
    expect(parsed.nextSteps).toEqual(['wireseal login', 'wireseal keys', 'wireseal doctor']);

    // Dry-run leaves disk completely untouched
    expect(await fs.readFile(envPath, 'utf8')).toBe(original);
  });

  it('applies OpenRouter migration with --zdr --redact, stores 0600 backup in ~/.wireseal/backups/, and preserves raw key on disk', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-or-apply-');
    const homeDir = await makeTempDir('wireseal-migrate-home-apply-');
    const envPath = path.join(projectDir, '.env');
    const opencodePath = path.join(projectDir, 'opencode.json');
    const originalEnv = [
      `OPENROUTER_API_KEY=${FAKE_OR_KEY}`,
      'OPENAI_BASE_URL=https://openrouter.ai/api/v1',
      'OPENAI_MODEL=meta-llama/llama-3.3-70b-instruct:free',
      '',
    ].join('\n');
    await fs.writeFile(envPath, originalEnv, { mode: 0o644 });
    await fs.writeFile(
      opencodePath,
      JSON.stringify(
        {
          provider: {
            openrouter: {
              options: { baseURL: 'https://openrouter.ai/api/v1' },
              model: 'google/gemma-3-27b-it:free',
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    const out: string[] = [];
    const code = await runCli(
      ['migrate', '--from', 'openrouter', '--path', projectDir, '--apply', '--zdr', '--redact'],
      {
        stdout: (line) => out.push(line),
        stderr: () => {},
        homeDir,
        env: { HOME: homeDir, NO_COLOR: '1' },
      },
    );

    expect(code).toBe(0);
    const stdout = out.join('\n');
    expect(stdout).not.toContain(FAKE_OR_KEY);
    expect(stdout).toContain('wireseal login');
    expect(stdout).toContain('wireseal keys');
    expect(stdout).toContain('wireseal doctor');

    const updatedEnv = await fs.readFile(envPath, 'utf8');
    expect(updatedEnv).toContain(`OPENROUTER_API_KEY=${FAKE_OR_KEY}`);
    expect(updatedEnv).toContain('OPENAI_BASE_URL=https://api.wireseal.dev/v1');
    expect(updatedEnv).toContain('OPENAI_MODEL=wireseal/never-stop:redact:zdr');
    expect((await fs.stat(envPath)).mode & 0o777).toBe(0o600);

    const updatedJson = await fs.readFile(opencodePath, 'utf8');
    expect(updatedJson).toContain('https://api.wireseal.dev/v1');
    expect(updatedJson).toContain('wireseal/never-stop:redact:zdr');

    // No backup files placed inside the project repository
    const projectEntries = await fs.readdir(projectDir);
    expect(projectEntries.some((name) => name.endsWith('.bak'))).toBe(false);

    // Backups live inside ~/.wireseal/backups/ with 0700 dir and 0600 files
    const backupsDir = path.join(homeDir, '.wireseal', 'backups');
    expect((await fs.stat(backupsDir)).mode & 0o777).toBe(0o700);
    const backupFiles = await fs.readdir(backupsDir);
    expect(backupFiles.length).toBe(2);
    for (const file of backupFiles) {
      expect((await fs.stat(path.join(backupsDir, file))).mode & 0o777).toBe(0o600);
    }
    const envBackup = backupFiles.find((name) => name.startsWith('.env-'));
    expect(envBackup).toBeDefined();
    expect(await fs.readFile(path.join(backupsDir, envBackup!), 'utf8')).toBe(originalEnv);
  });

  it('migrates LiteLLM litellm_config.yaml and docker-compose.yml while ignoring node_modules/.git/dist and symlinks', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-litellm-');
    const homeDir = await makeTempDir('wireseal-migrate-litellm-home-');
    const litellmPath = path.join(projectDir, 'litellm_config.yaml');
    const composePath = path.join(projectDir, 'docker-compose.yml');

    const originalYaml = [
      'model_list:',
      '  - model_name: default-chat',
      '    litellm_params:',
      '      model: openrouter/meta-llama/llama-3.3-70b-instruct:free',
      '      api_base: http://localhost:4000/v1',
      `      api_key: ${FAKE_LITELLM_KEY}`,
      '',
    ].join('\n');
    const originalCompose = [
      'services:',
      '  app:',
      '    image: node:22',
      '    environment:',
      '      - OPENAI_BASE_URL=http://litellm:4000/v1',
      `      - LITELLM_MASTER_KEY=${FAKE_LITELLM_KEY}`,
      '',
    ].join('\n');
    await fs.writeFile(litellmPath, originalYaml, 'utf8');
    await fs.writeFile(composePath, originalCompose, 'utf8');

    // Noise directories and symlinks must be skipped
    for (const ignored of ['node_modules', '.git', 'dist', '.next']) {
      const dir = path.join(projectDir, ignored);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, 'litellm_config.yaml'),
        'api_base: http://localhost:4000\n',
        'utf8',
      );
    }
    const externalTarget = path.join(homeDir, 'outside.env');
    await fs.writeFile(externalTarget, 'LITELLM_API_BASE=http://localhost:4000\n', 'utf8');
    await fs.symlink(externalTarget, path.join(projectDir, '.env.symlink'));

    const result = await runMigrate({
      from: 'litellm',
      path: projectDir,
      homeDir,
      apply: true,
    });

    expect(result.ok).toBe(true);
    expect(result.modifiedFiles).toBe(2);
    expect(JSON.stringify(result)).not.toContain(FAKE_LITELLM_KEY);
    expect(result.files.find((f) => f.relativePath === '.env.symlink')?.action).toBe(
      'skipped-symlink',
    );
    expect(await fs.readFile(externalTarget, 'utf8')).toBe('LITELLM_API_BASE=http://localhost:4000\n');

    const updatedYaml = await fs.readFile(litellmPath, 'utf8');
    expect(updatedYaml).toContain('model: openai/wireseal/never-stop');
    expect(updatedYaml).toContain('api_base: https://api.wireseal.dev/v1');
    expect(updatedYaml).toContain(`api_key: ${FAKE_LITELLM_KEY}`);

    const updatedCompose = await fs.readFile(composePath, 'utf8');
    expect(updatedCompose).toContain('OPENAI_BASE_URL=https://api.wireseal.dev/v1');
    expect(updatedCompose).toContain(`LITELLM_MASTER_KEY=${FAKE_LITELLM_KEY}`);

    // Ignored dir untouched
    expect(await fs.readFile(path.join(projectDir, 'node_modules', 'litellm_config.yaml'), 'utf8')).toBe(
      'api_base: http://localhost:4000\n',
    );
  });

  it('rejects conflicting --dry-run and --apply flags and unsupported --from values', async () => {
    const err: string[] = [];
    const conflictCode = await runCli(
      ['migrate', '--from', 'openrouter', '--dry-run', '--apply'],
      { stdout: () => {}, stderr: (line) => err.push(line) },
    );
    expect(conflictCode).toBe(1);
    expect(err.join('\n')).toContain('cannot combine --dry-run with --apply');

    err.length = 0;
    const badFromCode = await runCli(
      ['migrate', '--from', 'unknown-proxy'],
      { stdout: () => {}, stderr: (line) => err.push(line) },
    );
    expect(badFromCode).toBe(1);
    expect(err.join('\n')).toContain('Supported: openrouter, litellm');
  });
});
