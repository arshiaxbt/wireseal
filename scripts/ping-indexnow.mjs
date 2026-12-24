#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Submits all public URLs from https://wireseal.dev/sitemap.xml directly to IndexNow
 * (notifying Bing, Microsoft Copilot, ChatGPT Search, DuckDuckGo, Yandex, Naver, Seznam).
 * Needed because Cloudflare Crawler Hints does not fire on Worker-routed URLs.
 */

const HOST = 'wireseal.dev';
const SITEMAP_URL = `https://${HOST}/sitemap.xml`;
const INDEXNOW_KEY = '896207be313aed937143c5d1ecf8a6a8';
const KEY_LOCATION = `https://${HOST}/${INDEXNOW_KEY}.txt`;
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

async function main() {
  const sitemapRes = await fetch(SITEMAP_URL, {
    headers: { 'User-Agent': 'Wireseal-IndexNow/1.0' },
  });
  if (!sitemapRes.ok) {
    throw new Error(`Failed to fetch sitemap (${sitemapRes.status})`);
  }
  const xml = await sitemapRes.text();
  const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1].trim()).filter(
    (u) => u === `https://${HOST}` || u.startsWith(`https://${HOST}/`),
  );

  if (urls.length === 0) {
    throw new Error('No wireseal.dev URLs extracted from sitemap.xml');
  }

  const payload = {
    host: HOST,
    key: INDEXNOW_KEY,
    keyLocation: KEY_LOCATION,
    urlList: urls,
  };

  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (res.status !== 200 && res.status !== 202) {
    const body = await res.text().catch(() => '');
    throw new Error(`IndexNow returned HTTP ${res.status}: ${body.slice(0, 300)}`);
  }

  console.log(`IndexNow accepted ${urls.length} URLs for ${HOST} (HTTP ${res.status}).`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
