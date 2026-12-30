#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Post-build Sentry Source Maps uploader + strict public `.map` stripper.
 *
 * 1. If `SENTRY_AUTH_TOKEN` is available (from environment or repo-root `.env.sentry.local`),
 *    injects Sentry debug IDs and uploads client `.map` files from `.open-next/assets/_next/static`
 *    to Sentry (`arshia-lr/wireseal`) under the matching release (`5.5.0`).
 * 2. Unconditionally deletes EVERY `.map` file under `.open-next/assets` BEFORE `wrangler deploy`
 *    so raw source maps are NEVER served publicly from Cloudflare Workers Assets.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_DIR, '../..');
const ASSETS_DIR = path.join(WEB_DIR, '.open-next', 'assets');
const STATIC_DIR = path.join(ASSETS_DIR, '_next', 'static');
const SENTRY_LOCAL_ENV = path.join(REPO_ROOT, '.env.sentry.local');

function parseDotEnv(content) {
  const out = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export async function collectSourceMapFiles(rootDir) {
  const found = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.map')) {
        found.push(fullPath);
      }
    }
  }
  await walk(rootDir);
  return found.sort();
}

export async function stripPublicSourceMaps(rootDir) {
  const maps = await collectSourceMapFiles(rootDir);
  for (const mapFile of maps) {
    await fs.unlink(mapFile);
  }
  return maps.length;
}

async function resolveSentryConfig() {
  let localEnv = {};
  try {
    const raw = await fs.readFile(SENTRY_LOCAL_ENV, 'utf8');
    localEnv = parseDotEnv(raw);
  } catch {
    // Optional local env file
  }
  const authToken = (process.env.SENTRY_AUTH_TOKEN || localEnv.SENTRY_AUTH_TOKEN || '').trim();
  const org = (process.env.SENTRY_ORG || localEnv.SENTRY_ORG || 'arshia-lr').trim();
  const project = (process.env.SENTRY_PROJECT || localEnv.SENTRY_PROJECT || 'wireseal').trim();
  const release = (process.env.SENTRY_RELEASE || localEnv.SENTRY_RELEASE || '5.5.0').trim();
  return { authToken, org, project, release };
}

async function main() {
  const { authToken, org, project, release } = await resolveSentryConfig();
  const mapsBefore = await collectSourceMapFiles(ASSETS_DIR);

  if (mapsBefore.length > 0 && authToken) {
    console.log(
      `[upload-sentry-sourcemaps] Injecting & uploading ${mapsBefore.length} source map(s) to ${org}/${project} (release ${release})...`,
    );
    const childEnv = {
      ...process.env,
      SENTRY_AUTH_TOKEN: authToken,
      SENTRY_ORG: org,
      SENTRY_PROJECT: project,
    };
    try {
      execFileSync(
        'npx',
        ['--yes', '@sentry/cli', 'sourcemaps', 'inject', STATIC_DIR],
        { stdio: 'inherit', env: childEnv },
      );
      execFileSync(
        'npx',
        [
          '--yes',
          '@sentry/cli',
          'sourcemaps',
          'upload',
          '--org',
          org,
          '--project',
          project,
          '--release',
          release,
          '--url-prefix',
          '~/_next/static',
          STATIC_DIR,
        ],
        { stdio: 'inherit', env: childEnv },
      );
      console.log('[upload-sentry-sourcemaps] OK: Source maps uploaded to Sentry.');
    } catch (err) {
      console.warn(
        `[upload-sentry-sourcemaps] WARN: Sentry upload failed (non-fatal; proceeding to strip public .map files): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  } else if (mapsBefore.length > 0) {
    console.log(
      `[upload-sentry-sourcemaps] SENTRY_AUTH_TOKEN not set; skipping Sentry upload for ${mapsBefore.length} map file(s).`,
    );
  } else {
    console.log(
      '[upload-sentry-sourcemaps] No .map files generated (set SENTRY_UPLOAD_SOURCEMAPS=1 + SENTRY_AUTH_TOKEN to enable).',
    );
  }

  // Always strip every .map file from public Workers Assets so source maps never leak publicly.
  const removed = await stripPublicSourceMaps(ASSETS_DIR);
  const remaining = await collectSourceMapFiles(ASSETS_DIR);
  if (remaining.length > 0) {
    console.error(
      `[upload-sentry-sourcemaps] FATAL: ${remaining.length} .map file(s) still remain in ${ASSETS_DIR}!`,
    );
    process.exit(1);
  }
  if (removed > 0) {
    console.log(`[upload-sentry-sourcemaps] OK: Stripped ${removed} .map file(s) from public Workers Assets.`);
  }
}

const isDirectCliExecution =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === __filename;

if (isDirectCliExecution) {
  main().catch((err) => {
    console.error('[upload-sentry-sourcemaps] ERROR:', err);
    process.exit(1);
  });
}
