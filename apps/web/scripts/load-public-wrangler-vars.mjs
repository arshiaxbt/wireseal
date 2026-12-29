#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Build-time public environment loader for `@opennextjs/cloudflare` / `next build`.
 *
 * Reads ONLY public `NEXT_PUBLIC_*` vars from `wrangler.<env>.local.jsonc` (when present)
 * plus `TURNSTILE_SITE_KEY` -> `NEXT_PUBLIC_TURNSTILE_SITE_KEY` fallback so static HTML
 * and client bundles include Turnstile & PostHog EU config without ever reading or
 * exposing server secrets into client build env.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_WEB_DIR = path.resolve(__dirname, '..');

export function isPlaceholderValue(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed.length === 0 || /^REPLACE_WITH_/i.test(trimmed);
}

/**
 * Strips JSONC `//` line comments, `/* ... *\/` block comments, and trailing commas
 * while preserving quoted string literals (such as `https://...` URLs).
 */
export function stripJsoncCommentsAndTrailingCommas(raw) {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function extractPublicWranglerVars(wranglerFilePath, targetEnv = 'production') {
  if (!wranglerFilePath || !fs.existsSync(wranglerFilePath)) {
    return {};
  }
  const raw = fs.readFileSync(wranglerFilePath, 'utf8');
  const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw));
  const topVars =
    parsed && typeof parsed.vars === 'object' && parsed.vars !== null ? parsed.vars : {};
  const envVars =
    parsed?.env?.[targetEnv] &&
    typeof parsed.env[targetEnv].vars === 'object' &&
    parsed.env[targetEnv].vars !== null
      ? parsed.env[targetEnv].vars
      : {};

  const merged = { ...topVars, ...envVars };
  const publicOnly = {};
  for (const [key, value] of Object.entries(merged)) {
    if (!key.startsWith('NEXT_PUBLIC_')) continue;
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (isPlaceholderValue(trimmed)) continue;
    publicOnly[key] = trimmed;
  }
  return publicOnly;
}

export function resolveBuildPublicEnv({
  webDir = DEFAULT_WEB_DIR,
  targetEnv = process.env.WIRESEAL_WRANGLER_ENV || 'production',
  baseEnv = process.env,
} = {}) {
  const normalizedEnv = targetEnv === 'staging' ? 'staging' : 'production';
  const localConfigPath = path.join(webDir, `wrangler.${normalizedEnv}.local.jsonc`);
  const sourceFile = fs.existsSync(localConfigPath) ? localConfigPath : null;
  const fromWrangler = sourceFile ? extractPublicWranglerVars(sourceFile, normalizedEnv) : {};

  const mergedEnv = { ...baseEnv };
  const loaded = {};

  for (const [key, value] of Object.entries(fromWrangler)) {
    if (isPlaceholderValue(mergedEnv[key])) {
      mergedEnv[key] = value;
      loaded[key] = value;
    }
  }

  if (
    isPlaceholderValue(mergedEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY) &&
    !isPlaceholderValue(mergedEnv.TURNSTILE_SITE_KEY)
  ) {
    const fallbackKey = mergedEnv.TURNSTILE_SITE_KEY.trim();
    mergedEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY = fallbackKey;
    loaded.NEXT_PUBLIC_TURNSTILE_SITE_KEY = fallbackKey;
  }

  return {
    loaded,
    mergedEnv,
    sourceFile,
    targetEnv: normalizedEnv,
  };
}

function runCli(argv) {
  let targetEnv = process.env.WIRESEAL_WRANGLER_ENV || 'production';
  let separatorIdx = argv.indexOf('--');
  const flagArgs = separatorIdx === -1 ? argv : argv.slice(0, separatorIdx);

  for (let i = 0; i < flagArgs.length; i++) {
    if (flagArgs[i] === '--env' && flagArgs[i + 1]) {
      targetEnv = flagArgs[i + 1];
      i += 1;
    }
  }

  const commandArgs = separatorIdx === -1 ? [] : argv.slice(separatorIdx + 1);
  const { loaded, mergedEnv, sourceFile, targetEnv: resolvedEnv } = resolveBuildPublicEnv({
    targetEnv,
  });

  const loadedKeys = Object.keys(loaded);
  console.log(
    `[load-public-wrangler-vars] env=${resolvedEnv} source=${sourceFile ? path.basename(sourceFile) : 'process.env'} loaded=${loadedKeys.join(', ') || 'none'}`,
  );

  if (commandArgs.length === 0) {
    return;
  }

  const [cmd, ...args] = commandArgs;
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: mergedEnv,
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
  child.on('error', (err) => {
    console.error('[load-public-wrangler-vars] Failed to spawn command:', err);
    process.exit(1);
  });
}

const isDirectCliExecution =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isDirectCliExecution) {
  runCli(process.argv.slice(2));
}
