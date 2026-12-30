// SPDX-License-Identifier: Apache-2.0
export interface ParsedArgs {
  readonly command: string | undefined;
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

const BOOLEAN_FLAGS = new Set([
  'json',
  'report',
  'help',
  'h',
  'version',
  'v',
  'zdr',
  'no-zdr',
  'never-stop',
  'no-never-stop',
  'non-interactive',
  'dry-run',
  'redact',
  'online',
  'compact',
  'cache',
  'no-open',
  'no-stream',
  'no-think',
  'stdin',
  'fast',
  'fallback',
  'apply',
  'allow-local',
  'live',
]);

/**
 * Lightweight zero-dependency CLI argument parser.
 * Supports `--flag value`, `--flag=value`, boolean flags (`--json`, `--help`, `--version`),
 * and positional arguments.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  let i = 0;
  let afterDoubleDash = false;

  while (i < argv.length) {
    const token = argv[i]!;

    if (afterDoubleDash) {
      positionals.push(token);
      i++;
      continue;
    }

    if (token === '--') {
      afterDoubleDash = true;
      i++;
      continue;
    }

    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eqIdx = body.indexOf('=');
      if (eqIdx !== -1) {
        const key = body.slice(0, eqIdx);
        const value = body.slice(eqIdx + 1);
        flags[key] = value;
        i++;
        continue;
      }

      if (BOOLEAN_FLAGS.has(body)) {
        flags[body] = true;
        i++;
        continue;
      }

      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[body] = next;
        i += 2;
      } else {
        flags[body] = true;
        i++;
      }
      continue;
    }

    if (token === '-h') {
      flags['help'] = true;
      i++;
      continue;
    }

    if (token === '-v') {
      flags['version'] = true;
      i++;
      continue;
    }

    positionals.push(token);
    i++;
  }

  return {
    command: positionals[0],
    positionals: positionals.slice(1),
    flags,
  };
}

export function getStringFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): string | undefined {
  const val = flags[name];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

export function getBooleanFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): boolean {
  const value = flags[name];
  return value === true || (typeof value === 'string' && /^(?:true|1)$/i.test(value.trim()));
}

export function validateFlags(flags: ParsedArgs['flags']): void {
  for (const name of BOOLEAN_FLAGS) {
    const value = flags[name];
    if (typeof value === 'string' && !/^(?:true|false|1|0)$/i.test(value.trim())) {
      throw new Error(`Invalid --${name}. Use true, false, 1 or 0.`);
    }
  }
  // An explicit but empty target must never become "all" or the current directory.
  for (const name of ['provider', 'key-label', 'path', 'client', 'model', 'key', 'api-key',
    'gateway', 'base-url', 'api-base', 'api', 'web-url']) {
    if (hasFlag(flags, name) && !getStringFlag(flags, name)?.trim()) {
      throw new Error(`Missing value for --${name}.`);
    }
  }
}

export function routingFlag(flags: ParsedArgs['flags'], name: 'zdr' | 'never-stop'): boolean | undefined {
  if (getBooleanFlag(flags, 'no-' + name)) {
    if (getBooleanFlag(flags, name)) throw new Error(`Cannot combine --${name} with --no-${name}.`);
    return false;
  }
  return hasFlag(flags, name) ? getBooleanFlag(flags, name) : undefined;
}

export function hasFlag(
  flags: Readonly<Record<string, string | boolean>>,
  name: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(flags, name);
}
