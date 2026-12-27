#!/usr/bin/env node
/**
 * Post-build security scrubber for `@opennextjs/cloudflare`.
 *
 * OpenNext copies keys from workspace `.env.local` into `.open-next/cloudflare/next-env.mjs`.
 * In production/staging Workers, all server/admin secrets MUST come strictly from
 * Cloudflare Worker runtime secrets/bindings — NEVER baked into the JS bundle.
 *
 * This script strips every non-`NEXT_PUBLIC_*` key from `production`, `development`, and `test`
 * inside `.open-next/cloudflare/next-env.mjs` and fails with exit code 1 if any secret remains.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const NEXT_ENV_PATH = path.resolve(__dirname, '../.open-next/cloudflare/next-env.mjs');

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

  console.log(
    `[scrub-open-next-env] OK: Scrubbed ${strippedCount} non-public entries; preserved ${keptKeys.size} NEXT_PUBLIC_* key(s) (${[...keptKeys].join(', ') || 'none'}).`,
  );
}

main().catch((err) => {
  console.error('[scrub-open-next-env] Unexpected error:', err);
  process.exit(1);
});
