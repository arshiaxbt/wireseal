#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Post-build security scrubber & public env verifier for `@opennextjs/cloudflare`.
 *
 * OpenNext copies keys from workspace `.env.local` into `.open-next/cloudflare/next-env.mjs`.
 * In production/staging Workers, all server/admin secrets MUST come strictly from
 * Cloudflare Worker runtime secrets/bindings — NEVER baked into the JS bundle.
 *
 * This script strips every non-`NEXT_PUBLIC_*` key from `production`, `development`, and `test`
 * inside `.open-next/cloudflare/next-env.mjs` and fails with exit code 1 if any secret remains.
 *
 * When `WIRESEAL_REQUIRE_PUBLIC_ENV=1` (set by `deploy:prod`), it also verifies that
 * `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_POSTHOG_KEY`, and `NEXT_PUBLIC_POSTHOG_HOST`
 * are non-empty, non-placeholder, and baked into the built client assets/HTML.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');
const NEXT_ENV_PATH = path.resolve(WEB_DIR, '.open-next/cloudflare/next-env.mjs');
const DEFAULT_CLIENT_CHUNKS_DIR = path.resolve(WEB_DIR, '.open-next/assets/_next/static/chunks');
const DEFAULT_SERVER_APP_DIR = path.resolve(WEB_DIR, '.next/server/app');

const ENV_EXPORTS = ['production', 'development', 'test'];

const FORBIDDEN_SUBSTRINGS = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'NEON_API_KEY',
  'SENTRY_AUTH_TOKEN',
  'WIRESEAL_ED25519_PRIVATE_KEY',
  'WIRESEAL_BYOK_MASTER_KEY',
  'INTERNAL_VERIFIER_SECRET',
  'WIRESEAL_INTERNAL_SECRET',
  'DATABASE_URL',
  'STAGING_DATABASE_URL',
  'STAGING_DATABASE_DIRECT_URL',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'POLLINATIONS_API_KEY',
  'NVIDIA_API_KEY',
  'GOOGLE_API_KEY',
  'KILO_API_KEY',
  'SAMBANOVA_API_KEY',
  'BETTER_AUTH_SECRET',
  'RESEND_API_KEY',
  'LOOPS_API_KEY',
  'TURNSTILE_SECRET_KEY',
  'GITHUB_CLIENT_SECRET',
  'GOOGLE_CLIENT_SECRET',
  'TWITTER_CLIENT_SECRET',
  'FEATUREFLIP_SERVER_KEY',
  'FEATUREFLIP_PERSONAL_TOKEN',
  'FEATUREFLIP_TOKEN',
  'POSTHOG_PERSONAL_API_KEY',
  'CLARITY_API_TOKEN',
  'BING_WEBMASTER_API_KEY',
  'RAILWAY_API_TOKEN',
  'postgresql://',
  'cfut_',
  'napi_',
  'sntryu_',
  'MC4CAQAw',
];

function filterPublicOnly(rawMap) {
  const clean = {};
  if (!rawMap || typeof rawMap !== 'object') return clean;
  for (const [key, value] of Object.entries(rawMap)) {
    if (key.startsWith('NEXT_PUBLIC_') && typeof value === 'string') {
      clean[key] = value;
    }
  }
  return clean;
}

function isPlaceholderOrEmpty(value) {
  return typeof value !== 'string' || value.trim().length === 0 || /^REPLACE_WITH_/i.test(value.trim());
}

async function collectFilesByExt(dir, ext) {
  const files = [];
  async function walk(current) {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(ext)) {
        files.push(fullPath);
      }
    }
  }
  await walk(dir);
  return files;
}

export async function verifyRequiredPublicEnv({
  nextEnvProduction = {},
  clientChunksDir = DEFAULT_CLIENT_CHUNKS_DIR,
  serverAppDir = DEFAULT_SERVER_APP_DIR,
  env = process.env,
} = {}) {
  const errors = [];
  const resolveVal = (key) => {
    const fromEnv = env?.[key];
    if (!isPlaceholderOrEmpty(fromEnv)) return fromEnv.trim();
    const fromNextEnv = nextEnvProduction?.[key];
    if (!isPlaceholderOrEmpty(fromNextEnv)) return fromNextEnv.trim();
    return '';
  };

  const turnstileKey = resolveVal('NEXT_PUBLIC_TURNSTILE_SITE_KEY');
  const posthogKey = resolveVal('NEXT_PUBLIC_POSTHOG_KEY');
  const posthogHost = resolveVal('NEXT_PUBLIC_POSTHOG_HOST');

  if (isPlaceholderOrEmpty(turnstileKey)) {
    errors.push('Missing or placeholder NEXT_PUBLIC_TURNSTILE_SITE_KEY');
  }
  if (isPlaceholderOrEmpty(posthogKey)) {
    errors.push('Missing or placeholder NEXT_PUBLIC_POSTHOG_KEY');
  }
  if (isPlaceholderOrEmpty(posthogHost)) {
    errors.push('Missing or placeholder NEXT_PUBLIC_POSTHOG_HOST');
  } else {
    try {
      const parsed = new URL(posthogHost);
      if (parsed.protocol !== 'https:') {
        errors.push(`NEXT_PUBLIC_POSTHOG_HOST must use https:// (got "${posthogHost}")`);
      }
    } catch {
      errors.push(`Invalid URL for NEXT_PUBLIC_POSTHOG_HOST: "${posthogHost}"`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const chunkFiles = await collectFilesByExt(clientChunksDir, '.js');
  const htmlFiles = await collectFilesByExt(serverAppDir, '.html');

  let foundTurnstile = false;
  let foundNullTurnstileInHtml = false;
  let foundPosthogKey = false;
  let foundPosthogHost = false;

  for (const file of chunkFiles) {
    const content = await fs.readFile(file, 'utf8');
    if (content.includes(turnstileKey)) foundTurnstile = true;
    if (content.includes(posthogKey)) foundPosthogKey = true;
    if (content.includes(posthogHost)) foundPosthogHost = true;
  }

  for (const file of htmlFiles) {
    const content = await fs.readFile(file, 'utf8');
    if (content.includes(turnstileKey)) foundTurnstile = true;
    if (content.includes('"turnstileSiteKey":null') || content.includes('\\"turnstileSiteKey\\":null')) {
      foundNullTurnstileInHtml = true;
    }
  }

  if (foundNullTurnstileInHtml) {
    errors.push('Built HTML still contains "turnstileSiteKey":null');
  }
  if (!foundTurnstile) {
    errors.push('NEXT_PUBLIC_TURNSTILE_SITE_KEY was not found in built client chunks or HTML');
  }
  if (!foundPosthogKey) {
    errors.push('NEXT_PUBLIC_POSTHOG_KEY was not found in built client chunks');
  }
  if (!foundPosthogHost) {
    errors.push('NEXT_PUBLIC_POSTHOG_HOST was not found in built client chunks');
  }

  return {
    ok: errors.length === 0,
    errors,
    checkedChunks: chunkFiles.length,
    checkedHtml: htmlFiles.length,
  };
}

async function main() {
  try {
    await fs.access(NEXT_ENV_PATH);
  } catch {
    console.error(`[scrub-open-next-env] ERROR: File not found: ${NEXT_ENV_PATH}`);
    process.exit(1);
  }

  const modUrl = `${pathToFileURL(NEXT_ENV_PATH).href}?t=${Date.now()}`;
  const mod = await import(modUrl);

  let strippedCount = 0;
  const keptKeys = new Set();
  const scrubbedMaps = {};

  for (const envName of ENV_EXPORTS) {
    const original = mod[envName] && typeof mod[envName] === 'object' ? mod[envName] : {};
    const filtered = filterPublicOnly(original);
    scrubbedMaps[envName] = filtered;
    for (const k of Object.keys(original)) {
      if (k.startsWith('NEXT_PUBLIC_')) {
        keptKeys.add(k);
      } else {
        strippedCount++;
      }
    }
  }

  const output =
    ENV_EXPORTS.map((envName) => `export const ${envName} = ${JSON.stringify(scrubbedMaps[envName])};`).join(
      '\n',
    ) + '\n';

  await fs.writeFile(NEXT_ENV_PATH, output, 'utf8');

  // Strict post-write verification
  const rawAfter = await fs.readFile(NEXT_ENV_PATH, 'utf8');
  for (const forbidden of FORBIDDEN_SUBSTRINGS) {
    if (rawAfter.includes(forbidden)) {
      console.error(
        `[scrub-open-next-env] FATAL: Forbidden secret token "${forbidden}" still present in ${NEXT_ENV_PATH}!`,
      );
      process.exit(1);
    }
  }

  const verifyUrl = `${pathToFileURL(NEXT_ENV_PATH).href}?verify=${Date.now()}`;
  const verifiedMod = await import(verifyUrl);
  for (const envName of ENV_EXPORTS) {
    const envObj = verifiedMod[envName];
    if (!envObj || typeof envObj !== 'object') {
      console.error(`[scrub-open-next-env] FATAL: Missing export "${envName}" after scrub.`);
      process.exit(1);
    }
    for (const key of Object.keys(envObj)) {
      if (!key.startsWith('NEXT_PUBLIC_')) {
        console.error(
          `[scrub-open-next-env] FATAL: Non-public key "${key}" leaked in "${envName}" export!`,
        );
        process.exit(1);
      }
    }
  }

  if (process.env.WIRESEAL_REQUIRE_PUBLIC_ENV === '1') {
    const publicCheck = await verifyRequiredPublicEnv({
      nextEnvProduction: verifiedMod.production,
    });
    if (!publicCheck.ok) {
      for (const err of publicCheck.errors) {
        console.error(`[scrub-open-next-env] FATAL: ${err}`);
      }
      process.exit(1);
    }
    console.log(
      `[scrub-open-next-env] OK: Verified Turnstile & PostHog public env in ${publicCheck.checkedChunks} JS chunk(s) and ${publicCheck.checkedHtml} HTML file(s).`,
    );
  }

  console.log(
    `[scrub-open-next-env] OK: Scrubbed ${strippedCount} non-public entries; preserved ${keptKeys.size} NEXT_PUBLIC_* key(s) (${[...keptKeys].join(', ') || 'none'}).`,
  );
}

const isDirectCliExecution =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error('[scrub-open-next-env] Unexpected error:', err);
    process.exit(1);
  });
}
