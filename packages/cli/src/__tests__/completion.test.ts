// SPDX-License-Identifier: Apache-2.0
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../index.js';

async function invoke(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const fetchFn = vi.fn(async () => new Response(null, { status: 500 }));
  const code = await runCli(argv, {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    env: { WIRESEAL_API_KEY: 'secret-for-test' },
    fetchFn,
  });
  expect(fetchFn).not.toHaveBeenCalled();
  return { code, stdout: out.join('\n'), stderr: err.join('\n') };
}

describe('wireseal completion', () => {
  const usage = 'wireseal completion <bash|zsh|fish>';

  it('advertises the command in general and command-specific help', async () => {
    for (const args of [[], ['--help'], ['completion', '-h']]) {
      const result = await invoke(...args);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(usage);
      expect(result.stderr).toBe('');
    }
    expect(await invoke('completion', '-v')).toEqual(await invoke('--version'));
  });

  it.each([
    [], ['powershell'], ['bash', 'fish'], ['bash', '--json'], ['$(echo unsafe)'],
  ])('rejects invalid arguments without emitting shell code (%s)', async (...args) => {
    const result = await invoke('completion', ...args);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`Usage: ${usage}`);
  });

  it.each(['bash', 'zsh', 'fish'])('emits only a static %s script covering the help surface', async (shell) => {
    const result = await invoke('completion', shell);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toMatch(/secret-for-test|Usage:|Star Wireseal|\x1b/);
    const help = (await invoke('--help')).stdout;
    const script = result.stdout.replace(/ -l ([\w-]+)/g, ' --$1').replace(/ -s (\w)/g, ' -$1');
    for (const [, command] of help.matchAll(/^  wireseal ([\w-]+)/gm)) {
      expect(script).toContain(command);
    }
    for (const flag of help.match(/--[\w-]+/g) ?? []) {
      expect(script).toContain(flag);
    }
    for (const word of ['clear', 'bash', 'zsh', 'fish', '-h', '-v', '--stdin']) {
      expect(script).toContain(word);
    }
  });
});

// Exercise the generated scripts directly on hosts with the corresponding shells.
describe.each(['bash', 'zsh', 'fish'])('%s completions', (shell) => {
  const available = spawnSync(shell, ['--version']).status === 0;
  it.skipIf(!available)('scopes options and values to the current command and argument', async () => {
    const { stdout: script } = await invoke('completion', shell);
    const complete = (...words: string[]) => {
      let args: string[];
      if (shell === 'fish') {
        args = ['--no-config', '-c', `${script}\ncomplete -C "$argv[1]"`, ['wireseal', ...words].join(' ')];
      } else if (shell === 'bash') {
        args = ['--norc', '-c', `${script}
          COMP_WORDS=(wireseal "$@")
          COMP_CWORD=$#
          _wireseal
          printf '%s\\n' "\${COMPREPLY[@]}"`, 'bash', ...words];
      } else {
        // Capture compadd candidates outside an interactive ZLE session.
        args = ['-f', '-c', `
          compdef() { : }
          compadd() { shift; print -l -- "$@" }
          ${script}
          words=(wireseal "$@")
          CURRENT=$#words
          PREFIX=$words[-1]
          _wireseal`, 'zsh', ...words];
      }
      const output = execFileSync(shell, args, { encoding: 'utf8' });
      return output.trim().split('\n').filter(Boolean);
    };

    expect(complete('')).toEqual(expect.arrayContaining(['diff', 'completion', 'log-verify', 'doctor']));
    const doctor = complete('doctor', '--');
    expect(doctor).toEqual(expect.arrayContaining(['--api', '--api-key', '--key', '--json']));
    const modalities = complete('models', '--modality', '');
    expect(modalities).toContain('embeddings');
    expect(modalities).not.toContain('embedding');
    expect(complete('completion', '')).toEqual(expect.arrayContaining(['bash', 'fish', 'zsh']));
    expect(complete('completion', 'bash', '')).not.toContain('fish');
    expect(complete('cooldowns', '')).toContain('clear');
    expect(complete('cooldowns', 'clear', '--')).toContain('--key-label');
    expect(complete('cooldowns', 'clear', '--provider', '')).toEqual([]);
    expect(complete('diff', 'model', '--provider', '')).toContain('groq');
    expect(complete('usage', '--window', '').sort()).toEqual(['24h', '30d', '7d']);
    expect(complete('init', '--client', '')).toContain('codex');
    expect(complete('chat', '--api-key', '')).toEqual([]);
    expect(complete('chat', 'init', '--')).not.toContain('--client');
    expect(complete('chat', 'init', '--')).toContain('--redact');
    expect(complete('chat', '--', '--')).toEqual([]);
    if (shell === 'bash') {
      expect(complete('chat', '--no-t')).toEqual(['--no-think']);
      expect(complete('usage', '--window', '=', '2')).toEqual(['24h']);
    }
    if (shell !== 'zsh') {
      expect(complete('usage', '--window=2')).toEqual(['--window=24h']);
    }
  });
});
