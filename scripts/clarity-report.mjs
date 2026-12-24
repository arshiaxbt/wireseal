#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Microsoft Clarity Live Insights Reporter (Read-Only)
 *
 * Reads gitignored `/root/freeapi/.env.clarity.local` (`CLARITY_API_TOKEN=...`)
 * and calls Clarity's Data Export API (`project-live-insights`).
 * Never prints the token. Mind Clarity's 10 requests/day project cap!
 *
 * Usage:
 *   node scripts/clarity-report.mjs [--days 1|2|3] [--dim URL|Device|Country|Browser|OS] [--json]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CLARITY_ENV_PATH = path.join(ROOT, '.env.clarity.local');

function parseEnv(raw) {
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    out[key] = val;
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const daysIdx = args.indexOf('--days');
  const dimIdx = args.indexOf('--dim');
  const days = Math.min(3, Math.max(1, Number.parseInt(daysIdx > -1 ? args[daysIdx + 1] : '3', 10) || 3));
  const dim1 = dimIdx > -1 ? args[dimIdx + 1] : 'URL';
  const asJson = args.includes('--json');

  let rawEnv;
  try {
    rawEnv = await fs.readFile(CLARITY_ENV_PATH, 'utf8');
  } catch {
    console.error(`[clarity-report] Missing ${CLARITY_ENV_PATH}`);
    process.exit(1);
  }
  const env = parseEnv(rawEnv);
  const token = env.CLARITY_API_TOKEN;
  if (!token) {
    console.error('[clarity-report] CLARITY_API_TOKEN not set in .env.clarity.local');
    process.exit(1);
  }

  const url = new URL('https://www.clarity.ms/export-data/api/v1/project-live-insights');
  url.searchParams.set('numOfDays', String(days));
  if (dim1) url.searchParams.set('dimension1', dim1);

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(20_000),
  });

  const text = await res.text();
  if (!res.ok) {
    console.error(`[clarity-report] HTTP ${res.status}: ${text.slice(0, 300)}`);
    process.exit(1);
  }

  const data = JSON.parse(text);
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  console.log(`=== MICROSOFT CLARITY (last ${days}d, dim1=${dim1}) ===`);
  if (!Array.isArray(data) || data.length === 0) {
    console.log('No Clarity insight buckets returned yet.');
    return;
  }
  for (const metric of data) {
    const name = metric?.metricName ?? 'Unknown';
    const info = Array.isArray(metric?.information) ? metric.information : [];
    console.log(`\n• ${name} (${info.length} row(s))`);
    for (const row of info.slice(0, 8)) {
      const pairs = Object.entries(row)
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
      console.log(`  - ${pairs.join(' | ')}`);
    }
  }
}

main().catch((err) => {
  console.error('[clarity-report] ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
