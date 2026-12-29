// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../run-cli.js';
import { redactSecretsInText, runMigrate } from '../commands/migrate.js';

const FAKE_OR_KEY = 'sk-or-v1-' + 'fake_openrouter_' + '998877';
const FAKE_LITELLM_KEY = 'sk-' + 'litellm_master_' + '5544332211';
const CUSTOM_SECRET = 'my_custom_' + 'secret_val_' + '77';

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
  it.each(['config.yaml', 'config.yml', 'litellm.yaml'])(
    'edits only direct LiteLLM parameters and preserves comments and nested templates in %s', async name => {
      const cwd = await makeTempDir('wireseal-nested-');
      const file = path.join(cwd, name);
      const lines = [
        'model_list:',
        '  - model_name: paid',
        '    litellm_params:',
        '      model: anthropic/claude',
        '      metadata:',
        '        api_base: http://litellm:4000',
        '        model: openrouter/free',
        '  - model_name: alias',
        '    litellm_params: # keep',
        '      model: "openrouter/free" # openrouter/free',
        '      metadata:',
        '        model: other/nested',
        '        api_base: https://openrouter.ai/api/v1',
        '  - model_name: other',
        '    litellm_params:',
        '      model: openrouter/free',
        '      headers:',
        '        nested: true',
        '  - model_name: local',
        '    litellm_params:',
        '      model: ollama/local',
        '      api_base: http://localhost:4000/v1/health/readiness',
        '',
      ];
      await fs.writeFile(file, lines.join('\r\n'));
      const migrate = () => runMigrate({ from: 'litellm', cwd, homeDir: cwd, apply: true });
      expect((await migrate()).modifiedFiles).toBe(1);
      const base = '      api_base: https://api.wireseal.dev/v1';
      lines.splice(15, 1, '      model: openai/wireseal/never-stop', base);
      lines.splice(9, 1, '      model: "openai/wireseal/never-stop" # openrouter/free', base);
      expect(await fs.readFile(file, 'utf8')).toBe(lines.join('\r\n'));
      expect((await migrate()).modifiedFiles).toBe(0);
    },
  );

  it('resolves a relative migration path under the supplied cwd and rejects empty paths', async () => {
    const cwd = await makeTempDir('wireseal-relative-');
    await fs.mkdir(path.join(cwd, 'client'));
    const opts = { from: 'litellm' as const, homeDir: cwd, cwd };
    const res = await runMigrate({ ...opts, path: 'client' });
    expect(res.rootDir).toBe(path.join(cwd, 'client'));
    await expect(runMigrate({ ...opts, path: '  ' })).rejects.toThrow(/path/i);
  });

  it('leaves explicit third-party bases and block-scalar model expressions intact', async () => {
    const cwd = await makeTempDir('wireseal-base-');
    const file = path.join(cwd, 'config.yaml');
    const raw = [
      'model_list:', '  - model_name: local', '    litellm_params:',
      '      api_base: https://custom.example.test/v1', '      model: openrouter/free',
      '  - model_name: folded', '    litellm_params:', '      api_base: http://litellm:4000',
      '      model: >-', '        openrouter/free', '',
    ].join('\n');
    await fs.writeFile(file, raw);
    const result = await runMigrate({ from: 'litellm', cwd, homeDir: cwd, apply: true });
    expect(result.modifiedFiles).toBe(0);
    expect(await fs.readFile(file, 'utf8')).toBe(raw);
  });

  it('preserves every unrelated key and avoids reformatting JSON with no changes', async () => {
    const cwd = await makeTempDir('wireseal-format-');
    const unchanged = path.join(cwd, 'settings.json');
    const raw = '{"note":"openrouter/free is an example","enabled":true}';
    await fs.writeFile(unchanged, raw);
    const changed = path.join(cwd, 'models.json');
    await fs.writeFile(changed, '{"model":"openrouter/free","__proto__":{"setting":"keep"}}');
    const result = await runMigrate({ from: 'openrouter', cwd, homeDir: cwd, apply: true });
    expect(result.modifiedFiles).toBe(1);
    expect(await fs.readFile(unchanged, 'utf8')).toBe(raw);
    expect(JSON.parse(await fs.readFile(changed, 'utf8'))).toEqual({
      model: 'wireseal/never-stop', ['__proto__']: { setting: 'keep' },
    });
  });

  it('leaves malformed JSON untouched instead of falling back to line replacement', async () => {
    const cwd = await makeTempDir('wireseal-broken-');
    const file = path.join(cwd, 'opencode.json');
    const raw = '{"model":"openrouter/free"';
    await fs.writeFile(file, raw);
    const result = await runMigrate({ from: 'openrouter', cwd, homeDir: cwd, apply: true });
    expect(result).toMatchObject({ ok: false, modifiedFiles: 0 });
    expect(await fs.readFile(file, 'utf8')).toBe(raw);
  });

  it('redacts secrets globally across env, YAML, flow maps, single-line JSON, query params, and URL userinfo while keeping strict var refs (H4)', () => {
    expect(redactSecretsInText(`OPENROUTER_API_KEY=${FAKE_OR_KEY}`)).toBe(
      'OPENROUTER_API_KEY=[REDACTED]',
    );
    expect(redactSecretsInText(`{"api_key":"${CUSTOM_SECRET}","model":"x"}`)).toBe(
      '{"api_key":"[REDACTED]","model":"x"}',
    );
    expect(redactSecretsInText(`{ api_key: ${CUSTOM_SECRET}, model: gpt-4o }`)).toBe(
      '{ api_key: [REDACTED], model: gpt-4o }',
    );
    expect(redactSecretsInText(`https://openrouter.ai/api/v1?token=${CUSTOM_SECRET}&ok=1`)).toBe(
      'https://openrouter.ai/api/v1?token=[REDACTED]&ok=1',
    );
    expect(redactSecretsInText(`https://alice:${CUSTOM_SECRET}@openrouter.ai/api/v1`)).toBe(
      'https://[REDACTED]@openrouter.ai/api/v1',
    );
    expect(redactSecretsInText(`      - LITELLM_MASTER_KEY=${CUSTOM_SECRET}`)).toBe(
      '      - LITELLM_MASTER_KEY=[REDACTED]',
    );
    // Strict variable references stay readable
    expect(redactSecretsInText('  api_key: os.environ/OPENROUTER_API_KEY')).toBe(
      '  api_key: os.environ/OPENROUTER_API_KEY',
    );
    expect(redactSecretsInText('OPENAI_API_KEY=${WIRESEAL_API_KEY}')).toBe(
      'OPENAI_API_KEY=${WIRESEAL_API_KEY}',
    );
    expect(redactSecretsInText('OPENAI_API_KEY=$MY_KEY')).toBe('OPENAI_API_KEY=$MY_KEY');
    expect(redactSecretsInText('"apiKey": "{env:WIRESEAL_API_KEY}"')).toBe(
      '"apiKey": "{env:WIRESEAL_API_KEY}"',
    );
  });

  it('defaults to dry-run for OpenRouter .env, preserves subpaths, quotes apply hint with --zdr/--redact (H4 & L2)', async () => {
    const projectDir = await makeTempDir('wireseal migrate or ');
    const homeDir = await makeTempDir('wireseal-migrate-home-');
    const envPath = path.join(projectDir, '.env');
    const original = [
      `OPENROUTER_API_KEY=${FAKE_OR_KEY}`,
      'OPENROUTER_API_BASE=https://openrouter.ai/api/v1/',
      'OPENAI_CHAT_URL=https://openrouter.ai/api/v1/chat/completions',
      'OPENAI_MODELS_URL=https://openrouter.ai/api/v1/models',
      'OPENAI_MODEL=openrouter/free',
      '',
    ].join('\n');
    await fs.writeFile(envPath, original, 'utf8');

    const out: string[] = [];
    const code = await runCli(
      ['migrate', '--from', 'openrouter', '--path', projectDir, '--zdr', '--redact'],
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
    expect(stdout).toContain('https://api.wireseal.dev/v1/chat/completions');
    expect(stdout).not.toContain('/v1chat/completions');
    expect(stdout).toContain('https://api.wireseal.dev/v1/models');
    expect(stdout).toContain('wireseal/never-stop:redact:zdr');
    expect(stdout).toContain(`--path '${projectDir}' --zdr --redact --apply`);
    expect(await fs.readFile(envPath, 'utf8')).toBe(original);
  });

  it('structurally deduplicates duplicate *:free keys in JSON configs and keeps OpenCode provider prefix (M1)', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-json-');
    const homeDir = await makeTempDir('wireseal-migrate-json-home-');
    const opencodePath = path.join(projectDir, 'opencode.json');
    await fs.writeFile(
      opencodePath,
      JSON.stringify(
        {
          provider: {
            openrouter: {
              options: { baseURL: 'https://openrouter.ai/api/v1/' },
              models: {
                'meta-llama/llama-3.3-70b-instruct:free': { name: 'Llama Free' },
                'deepseek/deepseek-r1:free': { name: 'R1 Free' },
              },
            },
          },
          model: 'openrouter/deepseek/deepseek-r1:free',
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );

    const res = await runMigrate({
      from: 'openrouter',
      path: projectDir,
      homeDir,
      apply: true,
      zdr: true,
    });
    expect(res.ok).toBe(true);
    const rawUpdated = await fs.readFile(opencodePath, 'utf8');
    // Zero duplicate object keys inside JSON
    expect(rawUpdated.match(/"wireseal\/never-stop:zdr"\s*:/g)?.length).toBe(1);
    const parsed = JSON.parse(rawUpdated) as {
      model: string;
      provider: { openrouter: { options: { baseURL: string }; models: Record<string, unknown> } };
    };
    expect(parsed.provider.openrouter.options.baseURL).toBe('https://api.wireseal.dev/v1');
    expect(Object.keys(parsed.provider.openrouter.models)).toEqual(['wireseal/never-stop:zdr']);
    expect(parsed.model).toBe('openrouter/wireseal/never-stop:zdr');
  });

  it('applies OpenRouter migration with 0600 backups in ~/.wireseal/backups/ and preserves raw key on disk', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-or-apply-');
    const homeDir = await makeTempDir('wireseal-migrate-home-apply-');
    const envPath = path.join(projectDir, '.env');
    const originalEnv = [
      `OPENROUTER_API_KEY=${FAKE_OR_KEY}`,
      'OPENAI_BASE_URL=https://openrouter.ai/api/v1',
      'OPENAI_MODEL=meta-llama/llama-3.3-70b-instruct:free',
      '',
    ].join('\n');
    await fs.writeFile(envPath, originalEnv, { mode: 0o644 });

    const out: string[] = [];
    const code = await runCli(
      ['migrate', '--from', 'openrouter', '--path', projectDir, '--apply', '--zdr', '--redact'],
      { stdout: (l) => out.push(l), stderr: () => {}, homeDir, env: { HOME: homeDir, NO_COLOR: '1' } },
    );
    expect(code).toBe(0);
    expect(out.join('\n')).not.toContain(FAKE_OR_KEY);
    expect(await fs.readFile(envPath, 'utf8')).toContain(`OPENROUTER_API_KEY=${FAKE_OR_KEY}`);
    expect((await fs.stat(envPath)).mode & 0o777).toBe(0o600);

    const projectEntries = await fs.readdir(projectDir);
    expect(projectEntries.some((name) => name.endsWith('.bak'))).toBe(false);

    const backupsDir = path.join(homeDir, '.wireseal', 'backups');
    expect((await fs.stat(backupsDir)).mode & 0o777).toBe(0o700);
    const backupFiles = await fs.readdir(backupsDir);
    expect(backupFiles.length).toBe(1);
    expect((await fs.stat(path.join(backupsDir, backupFiles[0]!))).mode & 0o777).toBe(0o600);
    expect(await fs.readFile(path.join(backupsDir, backupFiles[0]!), 'utf8')).toBe(originalEnv);
  });

  it('migrates LiteLLM YAML indentation-aware (leaves ollama/anthropic alone, inserts missing api_base, preserves /health) (H4)', async () => {
    const projectDir = await makeTempDir('wireseal-migrate-litellm-');
    const homeDir = await makeTempDir('wireseal-migrate-litellm-home-');
    const litellmPath = path.join(projectDir, 'litellm_config.yaml');
    const composePath = path.join(projectDir, 'docker-compose.yml');

    const originalYaml = [
      'model_list:',
      '  - model_name: local-ollama',
      '    litellm_params:',
      '      model: ollama/llama3',
      '      api_base: http://ollama.local:11434',
      '  - model_name: paid-anthropic',
      '    litellm_params:',
      '      model: anthropic/claude-3-5-sonnet',
      '      api_key: os.environ/ANTHROPIC_API_KEY',
      '  - model_name: free-openrouter',
      '    litellm_params:',
      '      model: openrouter/meta-llama/llama-3.3-70b-instruct:free',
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
      '    healthcheck:',
      '      test: ["CMD", "curl", "-f", "http://localhost:4000/health/readiness"]',
      '',
    ].join('\n');
    await fs.writeFile(litellmPath, originalYaml, 'utf8');
    await fs.writeFile(composePath, originalCompose, 'utf8');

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
    expect(updatedYaml).toContain('model: ollama/llama3');
    expect(updatedYaml).toContain('api_base: http://ollama.local:11434');
    expect(updatedYaml).toContain('model: anthropic/claude-3-5-sonnet');
    expect(updatedYaml).toContain('model: openai/wireseal/never-stop');
    expect(updatedYaml).toContain('      api_base: https://api.wireseal.dev/v1');
    expect(updatedYaml).toContain(`api_key: ${FAKE_LITELLM_KEY}`);

    const updatedCompose = await fs.readFile(composePath, 'utf8');
    expect(updatedCompose).toContain('OPENAI_BASE_URL=https://api.wireseal.dev/v1');
    expect(updatedCompose).toContain('http://localhost:4000/health/readiness');
  });

  it('rejects conflicting --dry-run/--apply and unsupported --from values', async () => {
    const err: string[] = [];
    expect(
      await runCli(['migrate', '--from', 'openrouter', '--dry-run', '--apply'], {
        stdout: () => {},
        stderr: (l) => err.push(l),
      }),
    ).toBe(1);
    expect(err.join('\n')).toContain('cannot combine --dry-run with --apply');

    err.length = 0;
    expect(
      await runCli(['migrate', '--from', 'unknown-proxy'], {
        stdout: () => {},
        stderr: (l) => err.push(l),
      }),
    ).toBe(1);
    expect(err.join('\n')).toContain('Supported: openrouter, litellm');
  });
});
