// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Deterministic generator for Wireseal's GitHub README visual showcase & Social Preview assets.
 * Strictly mirrors Wireseal's Design B architectural token system (`apps/web/src/app/globals.css`):
 *   - 92%+ restrained monochrome neutrals (`#08090c` / `#101116` dark; `#f6f7fa` / `#ffffff` light)
 *   - Geist & Geist Mono typography (`tabular-nums`, tight tracking)
 *   - ONE surgical emerald (`#10b981`) accent strictly for authentic verification states
 *   - Wireseal's signature optical `API Key -> SEAL Proof -> Model` hub & Thought-Constellation waveform
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const assetsDir = path.join(repoRoot, 'docs', 'assets');
const require = createRequire(import.meta.url);

const playwrightCoreCandidates = [
  process.env.PLAYWRIGHT_CORE_PATH,
  path.join(repoRoot, '.github', 'ci-e2e', 'node_modules', 'playwright-core'),
  'playwright-core',
].filter(Boolean);

let playwrightCore = null;
for (const candidate of playwrightCoreCandidates) {
  try {
    playwrightCore = require(candidate);
    break;
  } catch {
    // try next
  }
}
if (!playwrightCore) {
  throw new Error('playwright-core not found. Set PLAYWRIGHT_CORE_PATH or install .github/ci-e2e.');
}

function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE && existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  }
  const browsersRoot = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  if (existsSync(browsersRoot)) {
    const dirs = readdirSync(browsersRoot)
      .filter((name) => name.startsWith('chromium-'))
      .sort((a, b) => Number(b.slice('chromium-'.length)) - Number(a.slice('chromium-'.length)));
    for (const dir of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = path.join(browsersRoot, dir, sub);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

const CHROMIUM_EXECUTABLE = findChromiumExecutable();

const GEIST_FONT_LINK = `<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap" rel="stylesheet" />`;

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });
}

function encodeGifFromFrames({ framesPattern, fps, outPath, maxColors = 128, transparent = false }) {
  const palettePath = `${outPath}.palette.png`;
  const paletteFilter = transparent
    ? `fps=${fps},palettegen=max_colors=${maxColors}:reserve_transparent=1:stats_mode=diff`
    : `fps=${fps},palettegen=max_colors=${maxColors}:reserve_transparent=0:stats_mode=diff`;
  const useFilter = transparent
    ? `fps=${fps}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle:alpha_threshold=128`
    : `fps=${fps}[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;

  runFfmpeg(['-framerate', String(fps), '-i', framesPattern, '-vf', paletteFilter, palettePath]);
  runFfmpeg([
    '-framerate',
    String(fps),
    '-i',
    framesPattern,
    '-i',
    palettePath,
    '-lavfi',
    useFilter,
    '-loop',
    '0',
    '-map_metadata',
    '-1',
    outPath,
  ]);
  return fs.rm(palettePath, { force: true });
}

function tokensFor(theme) {
  const dark = theme === 'dark';
  return {
    dark,
    ghBleed: dark ? '#0d1117' : '#ffffff',
    canvas: dark ? '#050608' : '#ffffff',
    surface: dark ? '#08090c' : '#ffffff',
    inset: dark ? '#020304' : '#fafbfd',
    border: dark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(9, 9, 11, 0.095)',
    borderStrong: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(9, 9, 11, 0.18)',
    text: dark ? '#f5f5f7' : '#09090b',
    textSec: dark ? '#a1a4ae' : '#4e5058',
    muted: dark ? '#727684' : '#6c6f7a',
    ctaBg: dark ? '#ffffff' : '#09090b',
    ctaInk: dark ? '#050608' : '#ffffff',
    verified: dark ? '#10b981' : '#059669',
    emeraldStroke: '#10b981',
    verifiedBg: dark ? 'rgba(16, 185, 129, 0.10)' : 'rgba(16, 185, 129, 0.09)',
    verifiedBorder: dark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(16, 185, 129, 0.26)',
    meshLine: dark ? 'rgba(245, 245, 247, 0.04)' : 'rgba(9, 9, 11, 0.045)',
    meshNode: dark ? 'rgba(245, 245, 247, 0.12)' : 'rgba(9, 9, 11, 0.12)',
    traceLow: dark ? 'rgba(245, 245, 247, 0.13)' : 'rgba(9, 9, 11, 0.13)',
    traceMid: dark ? 'rgba(245, 245, 247, 0.42)' : 'rgba(9, 9, 11, 0.40)',
  };
}

/** Wireseal's official Stepped Harness Seal (L5) SVG: two interlocking machined brackets + emerald diamond core. */
function wiresealMarkSvg(t, size = 34) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
    <path d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z" fill="${t.text}" />
    <path d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z" fill="${t.text}" />
    <rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#10B981" />
  </svg>`;
}

/** Evergreen Wireseal Never-Stop Verification specimen preview (zero volatile counts or retired pools). */
function sealInstrumentSvg(t) {
  return `
  <div class="ledger-card">
    <div class="ledger-top">
      <div class="ledger-title-group">
        <span class="ledger-model">wireseal/never-stop</span>
        <span class="ledger-role">429 Recovery</span>
      </div>
      <div class="ledger-specs">
        <span class="hi">HTTP 200</span>
        <span>38ms</span>
      </div>
    </div>
    <div class="ledger-cols">
      <div class="ledger-col">
        <div class="lc-k">Signed Verification</div>
        <div class="lc-v em">${wiresealMarkSvg(t, 14)}<span>Ed25519 Receipt</span></div>
        <div class="lc-sub">RFC 6962 C2SP Merkle</div>
      </div>
      <div class="ledger-col sep">
        <div class="lc-k">Zero-Card Failover</div>
        <div class="lc-v">OpenRouter → NVIDIA → Groq</div>
        <div class="lc-sub mono">Fail-closed :zdr · :redact</div>
      </div>
    </div>
    <div class="ledger-foot">
      <span class="lf-meta">Signed model &amp; SHA-256 digest verified · 0% BYOK</span>
      <span class="lf-cta">Inspect Receipt</span>
    </div>
  </div>`;
}

/** Subtle diagonal optical silk light ribbon matching Wireseal's A3 Precision Strip. */
function livingCanvasBgSvg(t) {
  return `<svg class="mesh-bg" viewBox="0 0 1200 400" preserveAspectRatio="none" fill="none">
    <defs>
      <linearGradient id="silkBeam" x1="0.2" y1="0" x2="0.85" y2="1">
        <stop offset="0%" stop-color="${t.emeraldStroke}" stop-opacity="0" />
        <stop offset="44%" stop-color="${t.emeraldStroke}" stop-opacity="${t.dark ? '0.16' : '0.075'}" />
        <stop offset="56%" stop-color="${t.text}" stop-opacity="${t.dark ? '0.07' : '0.03'}" />
        <stop offset="100%" stop-color="${t.emeraldStroke}" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path d="M520 -40 L940 -40 L680 440 L260 440 Z" fill="url(#silkBeam)" />
  </svg>`;
}

function heroHtml(theme) {
  const t = tokensFor(theme);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${GEIST_FONT_LINK}
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1200px;
    height: 330px;
    background: ${t.ghBleed};
    font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    -webkit-font-smoothing: antialiased;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .frame {
    position: relative;
    width: 1176px;
    height: 306px;
    border-radius: 18px;
    background: ${t.canvas};
    border: 1px solid ${t.border};
    padding: 30px 42px;
    display: grid;
    grid-template-columns: 1.18fr 0.96fr;
    gap: 36px;
    align-items: center;
    overflow: hidden;
  }
  /* Subtle top architectural shimmer hairline matching Wireseal's brand ribbon */
  .top-ribbon {
    position: absolute;
    top: 0;
    left: 26%;
    right: 26%;
    height: 1px;
    background: linear-gradient(90deg, transparent, ${t.emeraldStroke} 50%, transparent);
    opacity: ${t.dark ? '0.62' : '0.45'};
  }
  .mesh-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .left {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .brand-line {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .wordmark {
    font-size: 40px;
    font-weight: 680;
    letter-spacing: -0.04em;
    color: ${t.text};
    line-height: 1;
  }
  .ver-chip {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 11.5px;
    font-weight: 500;
    color: ${t.muted};
    background: ${t.surface};
    border: 1px solid ${t.border};
    padding: 3px 9px;
    border-radius: 999px;
    margin-top: 4px;
  }
  .copy {
    font-size: 16px;
    line-height: 1.5;
    color: ${t.muted};
    letter-spacing: -0.01em;
    max-width: 540px;
  }
  .copy strong {
    color: ${t.text};
    font-weight: 550;
  }
  .stats-grid {
    display: flex;
    align-items: center;
    gap: 28px;
    padding-top: 12px;
    border-top: 1px solid ${t.border};
    max-width: 480px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .stat-k {
    font-size: 10.5px;
    color: ${t.muted};
  }
  .stat-v {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 14px;
    font-weight: 600;
    color: ${t.text};
    font-variant-numeric: tabular-nums;
  }
  .stat-v.em {
    color: ${t.verified};
  }
  .right {
    position: relative;
    z-index: 2;
  }
  .ledger-card {
    border-top: 1px solid ${t.borderStrong};
    border-bottom: 1px solid ${t.borderStrong};
    padding: 16px 4px;
  }
  .ledger-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 12px;
    border-bottom: 1px dashed ${t.border};
  }
  .ledger-title-group {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .ledger-model {
    font-size: 15px;
    font-weight: 600;
    color: ${t.text};
    letter-spacing: -0.015em;
  }
  .ledger-role {
    font-size: 11.5px;
    color: ${t.muted};
  }
  .ledger-specs {
    display: flex;
    align-items: center;
    gap: 14px;
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 11.5px;
    color: ${t.muted};
    font-variant-numeric: tabular-nums;
  }
  .ledger-specs .hi { color: ${t.textSec}; }
  .ledger-cols {
    display: grid;
    grid-template-columns: 1fr 1.15fr;
    gap: 16px;
    padding: 14px 0;
  }
  .ledger-col.sep {
    border-left: 1px solid ${t.border};
    padding-left: 16px;
  }
  .lc-k {
    font-size: 10.5px;
    color: ${t.muted};
    margin-bottom: 5px;
  }
  .lc-v {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 500;
    color: ${t.text};
  }
  .lc-v.em { color: ${t.verified}; }
  .lc-sub {
    margin-top: 4px;
    font-size: 11px;
    color: ${t.muted};
  }
  .lc-sub.mono { font-family: 'Geist Mono', ui-monospace, monospace; }
  .ledger-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 10px;
    border-top: 1px solid ${t.border};
  }
  .lf-meta {
    font-size: 11px;
    color: ${t.muted};
  }
  .lf-cta {
    font-size: 11.5px;
    font-weight: 600;
    background: ${t.ctaBg};
    color: ${t.ctaInk};
    padding: 6px 14px;
    border-radius: 999px;
  }
</style>
</head>
<body>
  <div class="frame">
    <div class="top-ribbon"></div>
    ${livingCanvasBgSvg(t)}
    <div class="left">
      <div class="brand-line">
        ${wiresealMarkSvg(t, 38)}
        <div class="wordmark">Wireseal</div>
        <span class="ver-chip">Open-Source</span>
      </div>
      <p class="copy">
        <strong>Cryptographically verified free AI gateway.</strong>
        OpenAI, Anthropic, Responses &amp; MCP routing with Ed25519 receipts, C2SP Merkle proofs, and <code>:redact</code> / <code>:zdr</code> shields.
      </p>
      <div class="stats-grid">
        <div class="stat">
          <div class="stat-k">Zero-Card Pools</div>
          <div class="stat-v">1-Click OAuth &amp; BYOK</div>
        </div>
        <div class="stat">
          <div class="stat-k">Global Portal</div>
          <div class="stat-v">12 Languages · RTL</div>
        </div>
        <div class="stat">
          <div class="stat-k">BYOK Markup</div>
          <div class="stat-v em">$0.00 · 0%</div>
        </div>
      </div>
    </div>
    <div class="right">
      ${sealInstrumentSvg(t)}
    </div>
  </div>
</body>
</html>`;
}

function socialPreviewHtml() {
  const t = tokensFor('dark');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${GEIST_FONT_LINK}
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px;
    height: 640px;
    background: ${t.canvas};
    font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    -webkit-font-smoothing: antialiased;
    color: ${t.text};
    position: relative;
    padding: 56px 68px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .top-ribbon {
    position: absolute;
    top: 0;
    left: 20%;
    right: 20%;
    height: 1.5px;
    background: linear-gradient(90deg, transparent, ${t.emeraldStroke} 50%, transparent);
    opacity: 0.72;
  }
  .mesh-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .header {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-name {
    font-size: 28px;
    font-weight: 660;
    letter-spacing: -0.035em;
  }
  .lic-pill {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13px;
    color: ${t.muted};
    background: ${t.surface};
    border: 1px solid ${t.border};
    padding: 7px 14px;
    border-radius: 999px;
  }
  .split {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1.12fr 0.96fr;
    gap: 52px;
    align-items: center;
  }
  h1 {
    font-size: 54px;
    font-weight: 680;
    line-height: 1.08;
    letter-spacing: -0.042em;
    color: ${t.text};
    margin-bottom: 18px;
  }
  .sub {
    font-size: 19px;
    line-height: 1.5;
    color: ${t.muted};
    max-width: 540px;
    margin-bottom: 28px;
  }
  .cta-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .cmd-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    background: ${t.ctaBg};
    color: ${t.ctaInk};
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 14px;
    font-weight: 600;
    padding: 11px 18px;
    border-radius: 10px;
  }
  .sec-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: ${t.surface};
    color: ${t.textSec};
    border: 1px solid ${t.borderStrong};
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13px;
    padding: 11px 16px;
    border-radius: 10px;
  }
  .dot-em {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: ${t.emeraldStroke};
  }
  .ledger-card {
    border-top: 1px solid ${t.borderStrong};
    border-bottom: 1px solid ${t.borderStrong};
    padding: 20px 6px;
  }
  .ledger-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 14px;
    border-bottom: 1px dashed ${t.border};
  }
  .ledger-title-group { display: flex; align-items: baseline; gap: 10px; }
  .ledger-model { font-size: 17px; font-weight: 600; color: ${t.text}; letter-spacing: -0.015em; }
  .ledger-role { font-size: 12.5px; color: ${t.muted}; }
  .ledger-specs {
    display: flex; align-items: center; gap: 16px;
    font-family: 'Geist Mono', ui-monospace, monospace; font-size: 12px; color: ${t.muted};
  }
  .ledger-specs .hi { color: ${t.textSec}; }
  .ledger-cols { display: grid; grid-template-columns: 1fr 1.15fr; gap: 18px; padding: 18px 0; }
  .ledger-col.sep { border-left: 1px solid ${t.border}; padding-left: 18px; }
  .lc-k { font-size: 11px; color: ${t.muted}; margin-bottom: 6px; }
  .lc-v { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; color: ${t.text}; }
  .lc-v.em { color: ${t.verified}; }
  .lc-sub { margin-top: 5px; font-size: 11.5px; color: ${t.muted}; }
  .lc-sub.mono { font-family: 'Geist Mono', ui-monospace, monospace; }
  .ledger-foot {
    display: flex; align-items: center; justify-content: space-between;
    padding-top: 14px; border-top: 1px solid ${t.border};
  }
  .lf-meta { font-size: 12px; color: ${t.muted}; }
  .lf-cta {
    font-size: 12px; font-weight: 600;
    background: ${t.ctaBg}; color: ${t.ctaInk};
    padding: 7px 16px; border-radius: 999px;
  }
  .mini-bars {
    margin-top: 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 18px;
    padding: 0 6px;
  }
  .mini-stat { display: flex; flex-direction: column; gap: 3px; }
  .mini-k { font-size: 11px; color: ${t.muted}; }
  .mini-v {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 14.5px;
    font-weight: 600;
    color: ${t.text};
    font-variant-numeric: tabular-nums;
  }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid ${t.border};
    padding-top: 18px;
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13px;
    color: ${t.muted};
  }
</style>
</head>
<body>
  <div class="top-ribbon"></div>
  ${livingCanvasBgSvg(t)}
  <div class="header">
    <div class="brand">
      ${wiresealMarkSvg(t, 36)}
      <div class="brand-name">Wireseal</div>
    </div>
    <div class="lic-pill">AGPL-3.0 Server · Apache-2.0 CLI</div>
  </div>
  <div class="split">
    <div>
      <h1>Zero-Card Free AI.<br/><span style="color:${t.verified}">429s recovered.</span> Sealed.</h1>
      <p class="sub">
        OpenAI, Anthropic, Responses, Decision &amp; MCP routing across recurring zero-card free AI pools — Ed25519 receipts, C2SP Merkle proofs &amp; 0% BYOK markup.
      </p>
      <div class="cta-row">
        <div class="cmd-pill">$ npx wireseal-verify log-verify</div>
        <div class="sec-pill"><span class="dot-em"></span>Zero-Silent-Swap</div>
      </div>
    </div>
    <div>
      ${sealInstrumentSvg(t)}
      <div class="mini-bars">
        <div class="mini-stat"><div class="mini-k">Catalog Routing</div><div class="mini-v">Live Health</div></div>
        <div class="mini-stat"><div class="mini-k">Zero-Card Pools</div><div class="mini-v">1-Click OAuth</div></div>
        <div class="mini-stat"><div class="mini-k">BYOK Markup</div><div class="mini-v">$0.00 / 0%</div></div>
      </div>
    </div>
  </div>
  <div class="footer">
    <div>Ed25519 · RFC 6962 C2SP tlog-tiles · Anti-StealC · ZDR-Only</div>
    <div>wireseal.dev</div>
  </div>
</body>
</html>`;
}

function webOgImageHtml() {
  const t = tokensFor('dark');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${GEIST_FONT_LINK}
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1200px;
    height: 630px;
    background: ${t.canvas};
    font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    -webkit-font-smoothing: antialiased;
    color: ${t.text};
    position: relative;
    padding: 50px 60px 44px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .top-ribbon {
    position: absolute;
    top: 0;
    left: 18%;
    right: 18%;
    height: 1.5px;
    background: linear-gradient(90deg, transparent, ${t.emeraldStroke} 50%, transparent);
    opacity: 0.78;
  }
  .mesh-bg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .header {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-name {
    font-size: 27px;
    font-weight: 680;
    letter-spacing: -0.038em;
    color: ${t.text};
  }
  .header-pills {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .pill {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 12.5px;
    color: ${t.textSec};
    background: ${t.surface};
    border: 1px solid ${t.border};
    padding: 7px 14px;
    border-radius: 999px;
  }
  .pill.em {
    color: ${t.verified};
    background: ${t.verifiedBg};
    border-color: ${t.verifiedBorder};
  }
  .split {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1.04fr 1.02fr;
    gap: 40px;
    align-items: center;
  }
  h1 {
    font-size: 52px;
    font-weight: 680;
    line-height: 1.07;
    letter-spacing: -0.044em;
    color: ${t.text};
    margin-bottom: 18px;
  }
  .sub {
    font-size: 18px;
    line-height: 1.52;
    color: ${t.textSec};
    max-width: 520px;
    margin-bottom: 26px;
  }
  .sub strong {
    color: ${t.text};
    font-weight: 560;
  }
  .cta-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .cmd-pill {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    background: ${t.ctaBg};
    color: ${t.ctaInk};
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13.5px;
    font-weight: 600;
    padding: 11px 18px;
    border-radius: 10px;
  }
  .sec-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: ${t.surface};
    color: ${t.textSec};
    border: 1px solid ${t.borderStrong};
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13px;
    padding: 11px 16px;
    border-radius: 10px;
  }
  .dot-em {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: ${t.emeraldStroke};
  }
  .ledger-card {
    border-top: 1px solid ${t.borderStrong};
    border-bottom: 1px solid ${t.borderStrong};
    padding: 18px 6px;
  }
  .ledger-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 13px;
    border-bottom: 1px dashed ${t.border};
  }
  .ledger-title-group { display: flex; align-items: baseline; gap: 10px; }
  .ledger-model { font-size: 16px; font-weight: 600; color: ${t.text}; letter-spacing: -0.015em; }
  .ledger-role { font-size: 12px; color: ${t.muted}; }
  .ledger-specs {
    display: flex; align-items: center; gap: 14px;
    font-family: 'Geist Mono', ui-monospace, monospace; font-size: 11.5px; color: ${t.muted};
  }
  .ledger-specs .hi { color: ${t.textSec}; }
  .ledger-cols { display: grid; grid-template-columns: 0.92fr 1.22fr; gap: 14px; padding: 16px 0; }
  .ledger-col.sep { border-left: 1px solid ${t.border}; padding-left: 14px; }
  .lc-k { font-size: 11px; color: ${t.muted}; margin-bottom: 5px; }
  .lc-v { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 500; color: ${t.text}; white-space: nowrap; }
  .lc-v.em { color: ${t.verified}; }
  .lc-sub { margin-top: 4px; font-size: 11px; color: ${t.muted}; }
  .lc-sub.mono { font-family: 'Geist Mono', ui-monospace, monospace; }
  .ledger-foot {
    display: flex; align-items: center; justify-content: space-between;
    padding-top: 13px; border-top: 1px solid ${t.border};
  }
  .lf-meta { font-size: 11.5px; color: ${t.muted}; }
  .lf-cta {
    font-size: 11.5px; font-weight: 600;
    background: ${t.ctaBg}; color: ${t.ctaInk};
    padding: 6px 15px; border-radius: 999px;
  }
  .mini-bars {
    margin-top: 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 6px;
  }
  .mini-stat { display: flex; flex-direction: column; gap: 3px; }
  .mini-k { font-size: 11px; color: ${t.muted}; }
  .mini-v {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 14px;
    font-weight: 600;
    color: ${t.text};
    font-variant-numeric: tabular-nums;
  }
  .mini-v.em { color: ${t.verified}; }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid ${t.border};
    padding-top: 16px;
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 12.5px;
    color: ${t.muted};
  }
  .footer-url {
    color: ${t.textSec};
    font-weight: 500;
  }
</style>
</head>
<body>
  <div class="top-ribbon"></div>
  ${livingCanvasBgSvg(t)}
  <div class="header">
    <div class="brand">
      ${wiresealMarkSvg(t, 36)}
      <div class="brand-name">Wireseal</div>
    </div>
    <div class="header-pills">
      <div class="pill em">0% BYOK Markup</div>
      <div class="pill">OpenAI · Anthropic · MCP</div>
    </div>
  </div>
  <div class="split">
    <div>
      <h1>Zero-Card Free AI.<br/><span style="color:${t.verified}">429s recovered.</span><br/>Sealed.</h1>
      <p class="sub">
        <strong>Live recurring zero-card pools</strong> behind one endpoint — automatic 429 failover, Ed25519 receipts, and RFC 6962 C2SP Merkle transparency.
      </p>
      <div class="cta-row">
        <div class="cmd-pill">$ npx wireseal-verify log-verify</div>
        <div class="sec-pill"><span class="dot-em"></span>Zero-Silent-Swap</div>
      </div>
    </div>
    <div>
      ${sealInstrumentSvg(t)}
      <div class="mini-bars">
        <div class="mini-stat"><div class="mini-k">Catalog Routing</div><div class="mini-v">Live Health</div></div>
        <div class="mini-stat"><div class="mini-k">Zero-Card Pools</div><div class="mini-v">1-Click OAuth</div></div>
        <div class="mini-stat"><div class="mini-k">BYOK Markup</div><div class="mini-v em">$0.00 / 0%</div></div>
      </div>
    </div>
  </div>
  <div class="footer">
    <div>Ed25519 Receipts · RFC 6962 C2SP tlog-tiles · Anti-StealC · Fail-Closed :zdr</div>
    <div class="footer-url">https://wireseal.dev</div>
  </div>
</body>
</html>`;
}

function terminalFrameHtml({ theme, typedChars, visibleRows, showFinal, cursorOn }) {
  const t = tokensFor(theme);
  const cmdFull = 'npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev';
  const cmdShown = cmdFull.slice(0, typedChars);

  const rows = [
    { key: 'jwks', val: 'wireseal-prod-v1 (OKP · Ed25519)', status: 'OK', em: false },
    { key: 'signature', val: 'canonical SHA-256 payload verified offline', status: 'VALID', em: true },
    { key: 'model', val: 'deepseek/deepseek-v4.1-flash (exact route)', status: 'MATCH', em: false },
    { key: 'swap_check', val: '0 silent downgrades · ZDR header enforced', status: 'CLEAN', em: false },
    { key: 'merkle_c2sp', val: 'leaf #4,812 in root 9f3c…a1e4 (tree=4,896)', status: 'PASS', em: true },
    { key: 'tool_guard', val: 'Anti-StealC schema validation active', status: 'CLEAN', em: false },
  ];

  const rowsHtml = rows
    .slice(0, visibleRows)
    .map(
      (r) => `
      <div class="row">
        <span class="k">${r.key}</span>
        <span class="v">${r.val}</span>
        <span class="s ${r.em ? 'em' : ''}">${r.status}</span>
      </div>`,
    )
    .join('');

  const finalHtml = showFinal
    ? `<div class="foot">
        <span class="seal-pill"><span class="dot"></span>SEAL VERIFIED</span>
        <span class="foot-meta">offline · 0 runtime deps · 38ms</span>
      </div>`
    : `<div class="foot muted-foot"><span>waiting for verification…</span><span></span></div>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${GEIST_FONT_LINK}
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 920px;
    height: 368px;
    background: ${t.ghBleed};
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  .console {
    width: 900px;
    height: 348px;
    border-radius: 15px;
    background: ${t.surface};
    border: 1px solid ${t.borderStrong};
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .head {
    height: 40px;
    padding: 0 18px;
    border-bottom: 1px solid ${t.border};
    background: ${t.canvas};
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: ${t.muted};
  }
  .head-left {
    display: flex;
    align-items: center;
    gap: 10px;
    color: ${t.text};
    font-weight: 500;
  }
  .head-tag {
    font-size: 10.5px;
    color: ${t.muted};
    border: 1px solid ${t.border};
    background: ${t.surface};
    padding: 2px 8px;
    border-radius: 999px;
  }
  .body {
    flex: 1;
    padding: 18px 22px 16px;
    display: flex;
    flex-direction: column;
    background: ${t.inset};
  }
  .cmd {
    font-size: 13.5px;
    font-weight: 500;
    color: ${t.text};
    padding-bottom: 14px;
    margin-bottom: 12px;
    border-bottom: 1px solid ${t.border};
    white-space: pre;
  }
  .prompt { color: ${t.muted}; margin-right: 10px; }
  .cur {
    display: inline-block;
    width: 7px;
    height: 15px;
    background: ${cursorOn ? t.text : 'transparent'};
    vertical-align: -2px;
    margin-left: 2px;
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .row {
    display: grid;
    grid-template-columns: 112px 1fr auto;
    align-items: center;
    gap: 12px;
    font-size: 12.5px;
  }
  .k { color: ${t.muted}; }
  .v { color: ${t.textSec}; }
  .s {
    font-size: 10.5px;
    font-weight: 600;
    color: ${t.text};
    background: ${t.surface};
    border: 1px solid ${t.border};
    padding: 2px 8px;
    border-radius: 6px;
    letter-spacing: 0.03em;
  }
  .s.em {
    color: ${t.verified};
    background: ${t.verifiedBg};
    border-color: ${t.verifiedBorder};
  }
  .foot {
    margin-top: auto;
    padding-top: 12px;
    border-top: 1px solid ${t.border};
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: ${t.muted};
  }
  .muted-foot { opacity: 0.45; }
  .seal-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    font-weight: 600;
    color: ${t.ctaInk};
    background: ${t.ctaBg};
    padding: 4px 11px;
    border-radius: 999px;
    letter-spacing: 0.04em;
  }
  .seal-pill .dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: ${t.emeraldStroke};
  }
  .foot-meta {
    font-variant-numeric: tabular-nums;
  }
</style>
</head>
<body>
  <div class="console">
    <div class="head">
      <div class="head-left">
        ${wiresealMarkSvg(t, 18)}
        <span>wireseal-verify</span>
      </div>
      <span class="head-tag">Apache-2.0 · Offline Verifier</span>
    </div>
    <div class="body">
      <div class="cmd"><span class="prompt">$</span>${cmdShown}<span class="cur"></span></div>
      <div class="rows">${rowsHtml}</div>
      ${finalHtml}
    </div>
  </div>
</body>
</html>`;
}

function framedUiHtml({ theme, dataUrl, urlLabel }) {
  const t = tokensFor(theme);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
${GEIST_FONT_LINK}
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px;
    height: 760px;
    background: ${t.ghBleed};
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: 'Geist', -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .window {
    width: 1252px;
    height: 732px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid ${t.borderStrong};
    background: ${t.canvas};
    display: flex;
    flex-direction: column;
  }
  .chrome {
    height: 36px;
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid ${t.border};
    background: ${t.surface};
  }
  .brand-mini {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    font-weight: 600;
    color: ${t.text};
    letter-spacing: -0.01em;
  }
  .url {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 11.5px;
    color: ${t.muted};
    background: ${t.inset};
    border: 1px solid ${t.border};
    padding: 3px 22px;
    border-radius: 999px;
  }
  .live-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 10.5px;
    color: ${t.muted};
  }
  .live-chip i {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: ${t.emeraldStroke};
    display: inline-block;
  }
  .viewport {
    flex: 1;
    overflow: hidden;
    background: ${t.canvas};
  }
  .viewport img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
    display: block;
  }
</style>
</head>
<body>
  <div class="window">
    <div class="chrome">
      <div class="brand-mini">${wiresealMarkSvg(t, 16)}<span>Wireseal</span></div>
      <div class="url">${urlLabel}</div>
      <div class="live-chip"><i></i>Ed25519 · C2SP</div>
    </div>
    <div class="viewport"><img src="${dataUrl}" alt="Wireseal Portal UI" /></div>
  </div>
</body>
</html>`;
}

async function waitFonts(page) {
  await page.evaluate(async () => {
    try {
      await document.fonts.ready;
    } catch {}
  });
}

async function main() {
  await fs.mkdir(assetsDir, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wireseal-gh-assets-'));

  const browser = await playwrightCore.chromium.launch({
    executablePath: CHROMIUM_EXECUTABLE,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const onlySocial = process.argv.includes('--only-social');
  const onlyBanners = process.argv.includes('--only-banners');
  const refreshLive = process.argv.includes('--refresh-live');

  try {
    if (!onlySocial && !onlyBanners && !refreshLive) {
      // 1. Official Animated L5 Logo Stack (static PNG + transparent GIF)
      console.log('[1/5] Rendering animated Stepped Harness Seal (L5) logo stack...');
      const recipeMod = await import(pathToFileURL(path.join(assetsDir, 'wireseal-logo-animation.mjs')).href);
      const recipe = recipeMod.default;
      const sourceSvg = await fs.readFile(path.join(repoRoot, recipe.source), 'utf8');
      const logoFramesDir = path.join(tmpDir, 'logo');
      await fs.mkdir(logoFramesDir, { recursive: true });

      const logoCtx = await browser.newContext({
        viewport: { width: recipe.width, height: recipe.height },
        deviceScaleFactor: 1,
      });
      const logoPage = await logoCtx.newPage();

      for (let i = 0; i < recipe.frameCount; i++) {
        const svg = recipe.renderFrame({
          sourceSvg,
          frameIndex: i,
          timeSeconds: i / recipe.fps,
          width: recipe.width,
          height: recipe.height,
          fps: recipe.fps,
          frameCount: recipe.frameCount,
        });
        await logoPage.setContent(
          `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;">${svg}</body></html>`,
        );
        const framePath = path.join(logoFramesDir, `frame_${String(i).padStart(3, '0')}.png`);
        await logoPage.screenshot({ path: framePath, omitBackground: true });
        if (i === 0) {
          await fs.copyFile(framePath, path.join(repoRoot, recipe.staticOutput));
        }
      }
      await logoCtx.close();

      await encodeGifFromFrames({
        framesPattern: path.join(logoFramesDir, 'frame_%03d.png'),
        fps: recipe.fps,
        outPath: path.join(repoRoot, recipe.animatedOutput),
        maxColors: recipe.gifMaxColors,
        transparent: true,
      });
    }

    if (!onlySocial) {
      // 2. Dark & Light Adaptive Hero Banners (Design B Beam Split + SealVisualizer)
      console.log('[2/5] Rendering Design B dark & light hero banners...');
      for (const theme of ['dark', 'light']) {
        const ctx = await browser.newContext({
          viewport: { width: 1200, height: 330 },
          deviceScaleFactor: 2,
        });
        const page = await ctx.newPage();
        await page.setContent(heroHtml(theme), { waitUntil: 'networkidle' });
        await waitFonts(page);
        await page.screenshot({ path: path.join(assetsDir, `hero-${theme}.png`) });
        await ctx.close();
      }
    }

    // 3. GitHub Social Preview (1280x640) & Web OpenGraph Card (1200x630)
    //    Rendered directly on top of Wireseal's live 3D particle Stepped Harness Seal canvas!
    console.log('[3/5] Rendering authentic live-canvas 1280x640 social preview & 1200x630 web OG image...');
    const liveCardBaseUrl = (process.env.WIRESEAL_PREVIEW_BASE_URL || 'https://wireseal.dev').replace(/\/+$/, '');
    const socialSpecs = [
      {
        width: 1200,
        height: 630,
        out: path.join(repoRoot, 'apps', 'web', 'public', 'og-image.png'),
        pill: 'OpenAI · Anthropic · MCP',
        footerRight: 'wireseal.dev',
      },
    ];
    for (const spec of socialSpecs) {
      const hiResTmp = path.join(tmpDir, `${path.basename(spec.out)}.2x.png`);
      const ctx = await browser.newContext({
        viewport: { width: spec.width, height: spec.height },
        deviceScaleFactor: 2,
        colorScheme: 'dark',
      });
      await ctx.addInitScript(() => {
        try {
          window.localStorage.setItem('wireseal-theme', 'dark');
        } catch {}
      });
      const page = await ctx.newPage();
      await page.goto(`${liveCardBaseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
      await waitFonts(page);
      await page.waitForTimeout(1400);
      await page.evaluate(({ pill, footerRight }) => {
        const canvas = document.querySelector('canvas');
        for (const el of Array.from(document.body.children)) {
          if (canvas && el.contains(canvas)) continue;
          el.style.display = 'none';
        }
        document
          .querySelectorAll(
            'header, nav, footer, main > section, [data-landing-scroll-hint], .lusion-rail, .lusion-topbar, .lusion-scroll-cue, .lusion-chapters',
          )
          .forEach((el) => {
            el.style.display = 'none';
          });
        document.querySelectorAll('h1, h2, p, a, button, span').forEach((el) => {
          if (!el.closest('#ws-social-overlay')) {
            el.style.visibility = 'hidden';
          }
        });

        const overlay = document.createElement('div');
        overlay.id = 'ws-social-overlay';
        overlay.style.cssText = `
          position: fixed; inset: 0; z-index: 99999;
          display: flex; flex-direction: column; justify-content: space-between;
          padding: 46px 64px 40px;
          font-family: var(--font-geist), "Geist", -apple-system, BlinkMacSystemFont, sans-serif;
          color: #f5f5f7;
          pointer-events: none;
          background: radial-gradient(circle at 22% 52%, rgba(5, 5, 7, 0.74) 0%, rgba(5, 5, 7, 0.25) 45%, transparent 72%);
        `;
        overlay.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:14px;">
              <div style="width:38px;height:38px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.11);display:flex;align-items:center;justify-content:center;">
                <svg width="22" height="22" viewBox="0 0 64 64" fill="none">
                  <path d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z" fill="#f5f5f7" />
                  <path d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z" fill="#f5f5f7" />
                  <rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#10B981" />
                </svg>
              </div>
              <span style="font-size:23px;font-weight:600;letter-spacing:-0.03em;color:#f5f5f7;">Wireseal</span>
            </div>
            <div style="font-family:var(--font-geist-mono),ui-monospace,monospace;font-size:12.5px;letter-spacing:0.01em;color:rgba(245,245,247,0.72);background:rgba(10,11,14,0.68);border:1px solid rgba(255,255,255,0.10);padding:8px 16px;border-radius:999px;backdrop-filter:blur(8px);">
              ${pill}
            </div>
          </div>

          <div style="max-width:560px;margin-top:-10px;">
            <div style="font-size:66px;font-weight:600;line-height:1.03;letter-spacing:-0.045em;color:#f5f5f7;">
              One key for<br/>all your free AI<span style="display:inline-block;width:11px;height:11px;background:#10b981;margin-left:5px;vertical-align:baseline;border-radius:1.5px;"></span>
            </div>
            <p style="margin-top:22px;font-size:19px;line-height:1.5;letter-spacing:-0.012em;color:rgba(245,245,247,0.68);max-width:500px;">
              Open-source gateway across zero-card free AI providers.<br/>Auto-failover on 429s, 0% BYOK fee, Ed25519 verified.
            </p>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;padding-top:18px;border-top:1px solid rgba(255,255,255,0.08);font-family:var(--font-geist-mono),ui-monospace,monospace;font-size:13px;color:rgba(245,245,247,0.56);">
            <div style="display:flex;align-items:center;gap:14px;">
              <span style="display:inline-flex;align-items:center;gap:7px;color:#10b981;font-weight:500;">
                <span style="width:7px;height:7px;border-radius:999px;background:#10b981;box-shadow:0 0 10px rgba(16,185,129,0.75);"></span>
                Ed25519 + C2SP Merkle
              </span>
              <span style="opacity:0.35;">·</span>
              <span>OpenAI · Anthropic · MCP</span>
              <span style="opacity:0.35;">·</span>
              <span>:zdr · :redact</span>
            </div>
            <div style="color:rgba(245,245,247,0.82);font-weight:500;">${footerRight}</div>
          </div>
        `;
        document.body.appendChild(overlay);
      }, { pill: spec.pill, footerRight: spec.footerRight });
      await page.waitForTimeout(200);
      await page.screenshot({ path: hiResTmp });
      await ctx.close();

      // Downsample 2x retina capture cleanly with Lanczos to exact OG/GitHub dimensions (~150-220 KB)
      runFfmpeg([
        '-i',
        hiResTmp,
        '-vf',
        `scale=${spec.width}:${spec.height}:flags=lanczos`,
        '-frames:v',
        '1',
        '-compression_level',
        '9',
        spec.out,
      ]);
    }

    if (!onlySocial && !onlyBanners && !refreshLive) {
      // 4. Design B Proof Inspector Console GIFs (Dark + Light)
    console.log('[4/5] Rendering Design B terminal verification demos (dark & light)...');
    const cmdLen = 'npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev'.length;
    const timeline = [];
    for (let s = 0; s < 16; s++) {
      const chars = Math.min(cmdLen, Math.round(((s + 1) / 16) * cmdLen));
      timeline.push({ typedChars: chars, visibleRows: 0, showFinal: false, cursorOn: s % 2 === 0 });
    }
    for (let r = 1; r <= 6; r++) {
      timeline.push({ typedChars: cmdLen, visibleRows: r, showFinal: false, cursorOn: false });
      timeline.push({ typedChars: cmdLen, visibleRows: r, showFinal: false, cursorOn: false });
    }
    for (let hold = 0; hold < 24; hold++) {
      timeline.push({ typedChars: cmdLen, visibleRows: 6, showFinal: true, cursorOn: hold % 6 < 3 });
    }

    for (const theme of ['dark', 'light']) {
      const termDir = path.join(tmpDir, `term-${theme}`);
      await fs.mkdir(termDir, { recursive: true });
      const ctx = await browser.newContext({
        viewport: { width: 920, height: 368 },
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();

      // Preload Google Fonts once per page context so every frame renders Geist Mono cleanly
      await page.setContent(terminalFrameHtml({ theme, ...timeline[0] }), { waitUntil: 'networkidle' });
      await waitFonts(page);

      for (let i = 0; i < timeline.length; i++) {
        if (i > 0) {
          await page.setContent(terminalFrameHtml({ theme, ...timeline[i] }), { waitUntil: 'domcontentloaded' });
          await waitFonts(page);
        }
        const framePath = path.join(termDir, `frame_${String(i).padStart(3, '0')}.png`);
        await page.screenshot({ path: framePath });
        if (i === timeline.length - 1) {
          await fs.copyFile(framePath, path.join(assetsDir, `terminal-verify-${theme}-static.png`));
        }
      }
      await ctx.close();

      await encodeGifFromFrames({
        framesPattern: path.join(termDir, 'frame_%03d.png'),
        fps: 10,
        outPath: path.join(assetsDir, `terminal-verify-${theme}.gif`),
        maxColors: 96,
        transparent: false,
      });
    }
    }

    if (!onlySocial && !onlyBanners) {
    // 5. Real Framed Product UI Showcases (Dark + Light, Design B architectural frame)
    console.log('[5/5] Capturing & framing real Wireseal UI previews (dark & light)...');
    const previewBaseUrl = (process.env.WIRESEAL_PREVIEW_BASE_URL || 'https://wireseal.dev').replace(/\/+$/, '');
    const previewTargetUrl = process.env.WIRESEAL_PREVIEW_URL || `${previewBaseUrl}/models`;
    if (previewTargetUrl) {
      for (const theme of ['dark', 'light']) {
        const ctx = await browser.newContext({
          viewport: { width: 1360, height: 780 },
          deviceScaleFactor: 2,
          colorScheme: theme,
        });
        await ctx.addInitScript((t) => {
          try {
            window.localStorage.setItem('wireseal-theme', t);
          } catch {}
        }, theme);
        const page = await ctx.newPage();
        await page.goto(previewTargetUrl, { waitUntil: 'networkidle', timeout: 30000 });
        await page.evaluate((t) => {
          document.documentElement.classList.remove('dark', 'light');
          document.documentElement.classList.add(t);
          document.documentElement.setAttribute('data-theme', t);
          document.documentElement.style.colorScheme = t;
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            if (node.nodeValue && /workers\.dev|staging/i.test(node.nodeValue)) {
              node.nodeValue = node.nodeValue
                .replace(/https?:\/\/[a-z0-9.-]+workers\.dev/gi, 'https://api.wireseal.dev')
                .replace(/\bstaging\b/gi, 'live');
            }
          }
        }, theme);
        await waitFonts(page);
        await page.waitForTimeout(800);
        const rawBuf = await page.screenshot({ type: 'png' });
        await ctx.close();

        const dataUrl = `data:image/png;base64,${rawBuf.toString('base64')}`;
        const frameCtx = await browser.newContext({
          viewport: { width: 1280, height: 760 },
          deviceScaleFactor: 1,
        });
        const framePage = await frameCtx.newPage();
        await framePage.setContent(
          framedUiHtml({ theme, dataUrl, urlLabel: 'wireseal.dev/models' }),
          { waitUntil: 'networkidle' },
        );
        await waitFonts(framePage);
        await framePage.screenshot({ path: path.join(assetsDir, `preview-${theme}.png`) });
        await frameCtx.close();
      }

      // 6. Refresh editorial post screenshots (docs/assets/posts/wireseal-*.png)
      const postsDir = path.join(assetsDir, 'posts');
      await fs.mkdir(postsDir, { recursive: true });
      const postScreens = [
        { route: '/models', file: 'wireseal-models.png' },
        { route: '/chat', file: 'wireseal-chat.png' },
        { route: '/connect', file: 'wireseal-connect.png' },
        { route: '/verify', file: 'wireseal-verify.png' },
      ];
      for (const item of postScreens) {
        const ctx = await browser.newContext({
          viewport: { width: 1360, height: 820 },
          deviceScaleFactor: 1,
          colorScheme: 'dark',
        });
        await ctx.addInitScript(() => {
          try {
            window.localStorage.setItem('wireseal-theme', 'dark');
          } catch {}
        });
        const page = await ctx.newPage();
        await page.goto(`${previewBaseUrl}${item.route}`, {
          waitUntil: 'networkidle',
          timeout: 30000,
        });
        await waitFonts(page);
        await page.waitForTimeout(700);
        await page.screenshot({ path: path.join(postsDir, item.file) });
        await ctx.close();
      }
    }
    }
  } finally {
    await browser.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('All Design B Wireseal GitHub assets rendered cleanly in docs/assets/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
