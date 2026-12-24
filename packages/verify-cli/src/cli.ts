#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_VERSION, runCli, type CliIo } from './run-cli.js';

export { CLI_VERSION, runCli, type CliIo };

function resolveCanonicalPath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

export function isCliMainModule(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return resolveCanonicalPath(argv1) === resolveCanonicalPath(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

if (isCliMainModule(import.meta.url, process.argv[1])) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
