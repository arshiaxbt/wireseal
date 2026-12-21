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
  '/root/workspace/node_modules/playwright-core',
  '/root/job/karchin/node_modules/playwright-core',
  'playwright-core',
];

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
  throw new Error('playwright-core not found on host.');
}

const CHROMIUM_EXECUTABLE = '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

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
    canvas: dark ? '#08090c' : '#f6f7fa',
    surface: dark ? '#101116' : '#ffffff',
    inset: dark ? '#0b0c10' : '#f4f5f8',
    border: dark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(17, 18, 22, 0.085)',
    borderStrong: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(17, 18, 22, 0.16)',
    text: dark ? '#f4f4f6' : '#111216',
    textSec: dark ? '#d4d4d8' : '#3f3f46',
    muted: dark ? '#a1a1aa' : '#52525b',
    ctaBg: dark ? '#ffffff' : '#111216',
    ctaInk: dark ? '#08090c' : '#ffffff',
    verified: dark ? '#10b981' : '#065f46',
    emeraldStroke: '#10b981',
    verifiedBg: dark ? 'rgba(16, 185, 129, 0.10)' : 'rgba(16, 185, 129, 0.09)',
    verifiedBorder: dark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(16, 185, 129, 0.26)',
    meshLine: dark ? 'rgba(244, 244, 246, 0.045)' : 'rgba(17, 18, 22, 0.05)',
    meshNode: dark ? 'rgba(244, 244, 246, 0.14)' : 'rgba(17, 18, 22, 0.15)',
    traceLow: dark ? 'rgba(244, 244, 246, 0.14)' : 'rgba(17, 18, 22, 0.14)',
    traceMid: dark ? 'rgba(244, 244, 246, 0.42)' : 'rgba(17, 18, 22, 0.40)',
  };
}

/** Wireseal's official Emerald-Core Seal Prism SVG (3-tone isometric facets + surgical emerald interior seal). */
function wiresealMarkSvg(t, size = 34) {
  const mid = '#71717a';
  const dim = t.dark ? '#27272a' : '#d4d4d8';
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
    <polygon points="32,6 55,19 32,32 9,19" fill="${dim}" />
    <polygon points="9,19 32,32 32,58 9,45" fill="${mid}" />
    <polygon points="55,19 55,45 32,58 32,32" fill="${dim}" />
    <polygon points="9,19 22,11.5 32,32 42,11.5 55,19 32,58" fill="${t.text}" />
    <polygon points="32,32 19,24.5 32,17" fill="#059669" fill-opacity="0.88" />
    <polygon points="32,32 45,24.5 32,48" fill="#10B981" />
  </svg>`;
}

/** Wireseal's actual SealVisualizer Optical Conduit (`API Key -> SEAL Proof -> Model`) + Thought-Constellation Waveform. */
function sealInstrumentSvg(t, { width = 436, modelLabel = '33 Models' } = {}) {
  return `
  <div class="seal-shell">
    <svg viewBox="0 0 420 104" width="100%" height="104" fill="none" style="display:block;">
      <!-- Optical conduit rails (exact Beam Split dual cubic arcs) -->
      <path d="M98 52 C132 52, 144 36, 174 52" stroke="${t.traceLow}" stroke-width="1.25" />
      <path d="M98 52 C132 52, 144 68, 174 52" stroke="${t.traceLow}" stroke-width="1.25" />
      <path d="M108 51 C134 49, 148 42, 168 50" stroke="${t.text}" stroke-opacity="0.68" stroke-width="1.6" stroke-linecap="round" />

      <path d="M246 52 C276 36, 288 52, 322 52" stroke="${t.traceLow}" stroke-width="1.25" />
      <path d="M246 52 C276 68, 288 52, 322 52" stroke="${t.traceLow}" stroke-width="1.25" />
      <path d="M252 50 C272 42, 286 49, 312 51" stroke="${t.emeraldStroke}" stroke-opacity="0.88" stroke-width="1.7" stroke-linecap="round" />

      <!-- Left Node: API Key -->
      <rect x="8" y="32" width="90" height="40" rx="11" fill="${t.surface}" stroke="${t.borderStrong}" stroke-width="1" />
      <text x="53" y="56" text-anchor="middle" fill="${t.text}" font-family="'Geist', system-ui, sans-serif" font-size="12.5" font-weight="600" letter-spacing="-0.01em">API Key</text>

      <!-- Center Hub: SEAL Proof with dashed orbiting emerald halo -->
      <circle cx="210" cy="52" r="34" stroke="${t.emeraldStroke}" stroke-opacity="0.45" stroke-width="1.2" stroke-dasharray="4 4" />
      <circle cx="210" cy="52" r="27" fill="${t.inset}" stroke="${t.emeraldStroke}" stroke-opacity="0.85" stroke-width="1.4" />
      <text x="210" y="49" text-anchor="middle" fill="${t.text}" font-family="'Geist Mono', ui-monospace, monospace" font-size="10.5" font-weight="600" letter-spacing="0.08em">SEAL</text>
      <text x="210" y="63" text-anchor="middle" fill="${t.verified}" font-family="'Geist', system-ui, sans-serif" font-size="10" font-weight="500">Proof</text>

      <!-- Right Node: Models -->
      <rect x="322" y="32" width="90" height="40" rx="11" fill="${t.surface}" stroke="${t.borderStrong}" stroke-width="1" />
      <circle cx="337" cy="52" r="3" fill="${t.emeraldStroke}" />
      <text x="373" y="56" text-anchor="middle" fill="${t.text}" font-family="'Geist', system-ui, sans-serif" font-size="12" font-weight="600" letter-spacing="-0.01em">${modelLabel}</text>
    </svg>

    <!-- Exact Beam Split Inset Waveform Panel -->
    <div class="wave-inset">
      <div class="wave-head">
        <span class="wave-title">Waveform · Ed25519 + C2SP</span>
        <span class="wave-meta">0% silent swaps</span>
      </div>
      <svg viewBox="0 0 388 76" width="100%" height="76" fill="none" style="display:block;">
        <!-- Layer 1 -> Layer 2 neutral & emerald convergence arcs (from SealVisualizer REASONING topology) -->
        <path d="M36 18 C82 18, 96 14, 142 14" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M36 18 C82 18, 96 30, 142 30" stroke="${t.emeraldStroke}" stroke-opacity="0.42" stroke-width="1.15" />
        <path d="M36 38 C82 38, 96 14, 142 14" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M36 38 C82 38, 96 46, 142 46" stroke="${t.emeraldStroke}" stroke-opacity="0.52" stroke-width="1.2" />
        <path d="M36 58 C82 58, 96 46, 142 46" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M36 58 C82 58, 96 62, 142 62" stroke="${t.traceLow}" stroke-width="1" />

        <!-- Layer 2 -> Layer 3 -->
        <path d="M142 14 C192 14, 202 21, 248 21" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M142 30 C192 30, 202 21, 248 21" stroke="${t.emeraldStroke}" stroke-opacity="0.58" stroke-width="1.25" />
        <path d="M142 30 C192 30, 202 38, 248 38" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M142 46 C192 46, 202 38, 248 38" stroke="${t.emeraldStroke}" stroke-opacity="0.65" stroke-width="1.3" />
        <path d="M142 46 C192 46, 202 55, 248 55" stroke="${t.traceLow}" stroke-width="1" />
        <path d="M142 62 C192 62, 202 55, 248 55" stroke="${t.traceLow}" stroke-width="1" />

        <!-- Layer 3 -> Output Verified Emerald Convergence Node -->
        <path d="M248 21 C298 21, 310 38, 354 38" stroke="${t.emeraldStroke}" stroke-opacity="0.72" stroke-width="1.35" />
        <path d="M248 38 C298 38, 310 38, 354 38" stroke="${t.emeraldStroke}" stroke-opacity="0.92" stroke-width="1.6" />
        <path d="M248 55 C298 55, 310 38, 354 38" stroke="${t.traceLow}" stroke-width="1" />

        <!-- Layer 1 Nodes -->
        <circle cx="36" cy="18" r="2.6" fill="${t.traceMid}" />
        <circle cx="36" cy="38" r="2.8" fill="${t.emeraldStroke}" fill-opacity="0.75" />
        <circle cx="36" cy="58" r="2.6" fill="${t.traceMid}" />

        <!-- Layer 2 Nodes -->
        <circle cx="142" cy="14" r="2.4" fill="${t.traceMid}" />
        <circle cx="142" cy="30" r="2.8" fill="${t.emeraldStroke}" fill-opacity="0.82" />
        <circle cx="142" cy="46" r="2.8" fill="${t.emeraldStroke}" fill-opacity="0.88" />
        <circle cx="142" cy="62" r="2.4" fill="${t.traceMid}" />

        <!-- Layer 3 Nodes -->
        <circle cx="248" cy="21" r="2.7" fill="${t.emeraldStroke}" fill-opacity="0.85" />
        <circle cx="248" cy="38" r="3.0" fill="${t.emeraldStroke}" />
        <circle cx="248" cy="55" r="2.4" fill="${t.traceMid}" />

        <!-- Output Seal Node -->
        <circle cx="354" cy="38" r="9.5" stroke="${t.emeraldStroke}" stroke-opacity="0.28" stroke-width="1.2" />
        <circle cx="354" cy="38" r="4.6" fill="${t.emeraldStroke}" />
      </svg>
    </div>
  </div>`;
}

/** Subtle Living Canvas architectural constellation mesh (monochrome, ultra-restrained). */
function livingCanvasBgSvg(t) {
  return `<svg class="mesh-bg" viewBox="0 0 1200 400" preserveAspectRatio="none" fill="none">
    <path d="M70 60 L230 140 L410 75 L590 190 L790 110 L990 170 L1140 85" stroke="${t.meshLine}" stroke-width="1" />
    <path d="M40 280 L230 140 L370 310 L590 190 L750 320 L990 170 L1160 295" stroke="${t.meshLine}" stroke-width="1" />
    <path d="M230 140 L590 190 M410 75 L750 320 M790 110 L750 320" stroke="${t.meshLine}" stroke-width="1" />
    <circle cx="70" cy="60" r="2" fill="${t.meshNode}" />
    <circle cx="230" cy="140" r="2.5" fill="${t.meshNode}" />
    <circle cx="410" cy="75" r="2" fill="${t.meshNode}" />
    <circle cx="590" cy="190" r="2.5" fill="${t.meshNode}" />
    <circle cx="790" cy="110" r="2" fill="${t.meshNode}" />
    <circle cx="990" cy="170" r="2.5" fill="${t.meshNode}" />
    <circle cx="370" cy="310" r="2" fill="${t.meshNode}" />
    <circle cx="750" cy="320" r="2" fill="${t.meshNode}" />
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
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
    max-width: 480px;
  }
  .stat {
    border-radius: 12px;
    border: 1px solid ${t.border};
    background: ${t.surface};
    padding: 10px 13px;
  }
  .stat-k {
    font-size: 10.5px;
    color: ${t.muted};
    margin-bottom: 3px;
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
  .seal-shell {
    border-radius: 15px;
    border: 1px solid ${t.borderStrong};
    background: ${t.surface};
    padding: 14px 16px 14px;
  }
  .wave-inset {
    margin-top: 6px;
    border-radius: 11px;
    border: 1px solid ${t.border};
    background: ${t.inset};
    padding: 8px 12px 6px;
  }
  .wave-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 2px;
  }
  .wave-title {
    font-size: 11px;
    font-weight: 500;
    color: ${t.muted};
  }
  .wave-meta {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 10.5px;
    color: ${t.verified};
    font-weight: 500;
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
        <span class="ver-chip">v3.5</span>
      </div>
      <p class="copy">
        <strong>Cryptographically verified free AI gateway.</strong>
        OpenAI, Anthropic &amp; MCP routing with Ed25519 receipts, C2SP Merkle anti-swap proofs, and Anti-StealC tool guard.
      </p>
      <div class="stats-grid">
        <div class="stat">
          <div class="stat-k">Free Models</div>
          <div class="stat-v">33 live</div>
        </div>
        <div class="stat">
          <div class="stat-k">Zero-Card Sources</div>
          <div class="stat-v">12 providers</div>
        </div>
        <div class="stat">
          <div class="stat-k">BYOK Markup</div>
          <div class="stat-v em">0% forever</div>
        </div>
      </div>
    </div>
    <div class="right">
      ${sealInstrumentSvg(t, { modelLabel: '33 Models' })}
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
  .seal-shell {
    border-radius: 18px;
    border: 1px solid ${t.borderStrong};
    background: ${t.surface};
    padding: 20px 22px 18px;
  }
  .wave-inset {
    margin-top: 10px;
    border-radius: 12px;
    border: 1px solid ${t.border};
    background: ${t.inset};
    padding: 12px 14px 10px;
  }
  .wave-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 4px;
  }
  .wave-title { font-size: 12px; color: ${t.muted}; }
  .wave-meta {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 11.5px;
    color: ${t.verified};
  }
  .mini-bars {
    margin-top: 14px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .mini-stat {
    border-radius: 11px;
    border: 1px solid ${t.border};
    background: ${t.inset};
    padding: 10px 12px;
  }
  .mini-k { font-size: 10.5px; color: ${t.muted}; margin-bottom: 3px; }
  .mini-v {
    font-family: 'Geist Mono', ui-monospace, monospace;
    font-size: 13.5px;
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
      <h1>Curated free models.<br/>Cryptographically sealed.</h1>
      <p class="sub">
        OpenAI, Anthropic &amp; MCP gateway with Ed25519 receipts, C2SP Merkle anti-swap proofs, and Anti-StealC firewall — zero operator spend, 0% BYOK markup.
      </p>
      <div class="cta-row">
        <div class="cmd-pill">$ npx wireseal-verify log-verify</div>
        <div class="sec-pill"><span class="dot-em"></span>0 silent swaps</div>
      </div>
    </div>
    <div>
      ${sealInstrumentSvg(t, { modelLabel: '33 Models' })}
      <div class="mini-bars">
        <div class="mini-stat"><div class="mini-k">Zero-Card Sources</div><div class="mini-v">12 providers</div></div>
        <div class="mini-stat"><div class="mini-k">BYOK Markup</div><div class="mini-v">0.00%</div></div>
        <div class="mini-stat"><div class="mini-k">Verifier Deps</div><div class="mini-v">0 runtime</div></div>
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
      <div class="live-chip"><i></i>33 live</div>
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

  try {
    // 1. Official Animated L6 Logo Stack (static PNG + transparent GIF)
    console.log('[1/5] Rendering animated Emerald-Core Seal Prism logo stack...');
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

    // 3. GitHub Social Preview (1280x640 Design B Beam Split)
    console.log('[3/5] Rendering Design B 1280x640 social preview...');
    {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 640 },
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.setContent(socialPreviewHtml(), { waitUntil: 'networkidle' });
      await waitFonts(page);
      await page.screenshot({ path: path.join(assetsDir, 'social-preview.png') });
      await ctx.close();
    }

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

    // 5. Real Framed Product UI Showcases (Dark + Light, Design B architectural frame)
    console.log('[5/5] Capturing & framing real Wireseal UI previews (dark & light)...');
    const previewTargetUrl = process.env.WIRESEAL_PREVIEW_URL || '';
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
        await page.waitForTimeout(700);
        const rawBuf = await page.screenshot({ type: 'png' });
        await ctx.close();

        const dataUrl = `data:image/png;base64,${rawBuf.toString('base64')}`;
        const frameCtx = await browser.newContext({
          viewport: { width: 1280, height: 760 },
          deviceScaleFactor: 1,
        });
        const framePage = await frameCtx.newPage();
        await framePage.setContent(
          framedUiHtml({ theme, dataUrl, urlLabel: 'wireseal.dev' }),
          { waitUntil: 'networkidle' },
        );
        await waitFonts(framePage);
        await framePage.screenshot({ path: path.join(assetsDir, `preview-${theme}.png`) });
        await frameCtx.close();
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
