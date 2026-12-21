// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Deterministic generator for Wireseal's GitHub README visual showcase & Social Preview assets.
 * Uses local Playwright Chromium + FFmpeg to render:
 *  1. docs/assets/wireseal-logo-static.png & wireseal-logo-animated.gif (from canonical recipe)
 *  2. docs/assets/hero-dark.png & hero-light.png (1600x440 adaptive GitHub banners)
 *  3. docs/assets/terminal-verify-{dark,light}.{gif,png} (animated CLI receipt verification)
 *  4. docs/assets/preview-{dark,light}.png (framed live portal UI captures)
 *  5. docs/assets/social-preview.png (1280x640 GitHub Open Graph card)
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

// Resolve playwright-core cleanly without adding runtime dependencies to Wireseal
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
  throw new Error('playwright-core not found on host; install playwright-core to re-render GitHub assets.');
}

const CHROMIUM_EXECUTABLE = '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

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

function heroHtml(theme) {
  const isDark = theme === 'dark';
  const bg = isDark ? '#0D1117' : '#FFFFFF';
  const surface = isDark ? '#121821' : '#F8FAFC';
  const border = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.10)';
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.05)' : 'rgba(15, 23, 42, 0.045)';
  const titleColor = isDark ? '#F8FAFC' : '#09090B';
  const subtitleColor = isDark ? '#94A3B8' : '#475569';
  const pillBg = isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.88)';
  const pillText = isDark ? '#E2E8F0' : '#0F172A';
  const accent = isDark ? '#10B981' : '#059669';
  const logoFrame = isDark ? '#E2E8F0' : '#0F172A';
  const glow = isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 185, 129, 0.09)';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1200px;
    height: 330px;
    background: ${bg};
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .card {
    position: relative;
    width: 1168px;
    height: 298px;
    border-radius: 22px;
    background:
      radial-gradient(620px 300px at 84% 50%, ${glow}, transparent 72%),
      radial-gradient(460px 260px at 14% 18%, ${glow}, transparent 70%),
      linear-gradient(${gridColor} 1px, transparent 1px),
      linear-gradient(90deg, ${gridColor} 1px, transparent 1px),
      ${surface};
    background-size: 100% 100%, 100% 100%, 36px 36px, 36px 36px, 100% 100%;
    border: 1px solid ${border};
    padding: 44px 56px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    overflow: hidden;
  }
  .beam-line {
    position: absolute;
    right: -40px;
    top: -120px;
    width: 480px;
    height: 540px;
    pointer-events: none;
    opacity: ${isDark ? '0.85' : '0.65'};
  }
  .left {
    position: relative;
    z-index: 2;
    max-width: 720px;
  }
  .brand-row {
    display: flex;
    align-items: center;
    gap: 18px;
    margin-bottom: 16px;
  }
  .logo-badge {
    width: 58px;
    height: 58px;
    border-radius: 15px;
    background: ${isDark ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.07)'};
    border: 1px solid ${isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(5, 150, 105, 0.24)'};
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .wordmark {
    font-size: 52px;
    font-weight: 760;
    letter-spacing: -0.04em;
    color: ${titleColor};
    line-height: 1;
  }
  .version-tag {
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    font-size: 13px;
    font-weight: 600;
    color: ${accent};
    background: ${isDark ? 'rgba(16, 185, 129, 0.12)' : 'rgba(5, 150, 105, 0.09)'};
    border: 1px solid ${isDark ? 'rgba(16, 185, 129, 0.30)' : 'rgba(5, 150, 105, 0.22)'};
    padding: 5px 11px;
    border-radius: 999px;
    margin-top: 6px;
  }
  .tagline {
    font-size: 21px;
    font-weight: 500;
    color: ${subtitleColor};
    letter-spacing: -0.015em;
    line-height: 1.4;
    margin-bottom: 24px;
  }
  .tagline strong {
    color: ${titleColor};
    font-weight: 600;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    border-radius: 999px;
    background: ${pillBg};
    border: 1px solid ${border};
    font-size: 13px;
    font-weight: 550;
    color: ${pillText};
    letter-spacing: -0.01em;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: ${accent};
  }
  .right-card {
    position: relative;
    z-index: 2;
    width: 320px;
    border-radius: 14px;
    background: ${isDark ? 'rgba(9, 13, 20, 0.88)' : 'rgba(255, 255, 255, 0.94)'};
    border: 1px solid ${border};
    padding: 18px 20px;
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    box-shadow: ${isDark ? '0 18px 40px rgba(0,0,0,0.45)' : '0 14px 32px rgba(15,23,42,0.08)'};
  }
  .rc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: ${subtitleColor};
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid ${border};
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .rc-pass {
    color: ${accent};
    font-weight: 700;
  }
  .rc-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    line-height: 2.0;
  }
  .rc-k { color: ${subtitleColor}; }
  .rc-v { color: ${titleColor}; font-weight: 600; }
  .rc-v.ok { color: ${accent}; }
</style>
</head>
<body>
  <div class="card">
    <svg class="beam-line" viewBox="0 0 480 540" fill="none">
      <line x1="60" y1="500" x2="460" y2="40" stroke="${accent}" stroke-opacity="0.16" stroke-width="2" />
      <line x1="120" y1="520" x2="490" y2="90" stroke="${accent}" stroke-opacity="0.09" stroke-width="1" />
      <rect x="260" y="170" width="120" height="120" rx="14" stroke="${accent}" stroke-opacity="0.14" stroke-width="1.5" />
    </svg>
    <div class="left">
      <div class="brand-row">
        <div class="logo-badge">
          <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
            <path d="M7 33L33 7" stroke="${logoFrame}" stroke-opacity="0.45" stroke-width="2.1" stroke-linecap="round" />
            <path d="M13 13H27V27H13V13Z" fill="${accent}" fill-opacity="0.09" stroke="${logoFrame}" stroke-width="2.1" stroke-linejoin="round" />
            <path d="M15.5 24.5L24.5 15.5" stroke="#10B981" stroke-width="2.7" stroke-linecap="round" />
            <circle cx="20" cy="20" r="2.7" fill="#10B981" />
          </svg>
        </div>
        <div class="wordmark">Wireseal</div>
        <span class="version-tag">v3.5</span>
      </div>
      <p class="tagline">
        <strong>Cryptographically verified free AI gateway.</strong><br/>
        Ed25519 receipts, C2SP Merkle anti-swap proofs &amp; Anti-StealC firewall across 12 zero-card providers.
      </p>
      <div class="pills">
        <span class="pill"><span class="dot"></span>33 Live Free Models</span>
        <span class="pill"><span class="dot"></span>0% BYOK Markup Forever</span>
        <span class="pill"><span class="dot"></span>OpenAI · Anthropic · MCP</span>
      </div>
    </div>
    <div class="right-card">
      <div class="rc-head">
        <span>RECEIPT SEAL</span>
        <span class="rc-pass">● VERIFIED</span>
      </div>
      <div class="rc-row"><span class="rc-k">signature</span><span class="rc-v ok">Ed25519 VALID</span></div>
      <div class="rc-row"><span class="rc-k">merkle_log</span><span class="rc-v ok">C2SP PASS</span></div>
      <div class="rc-row"><span class="rc-k">silent_swap</span><span class="rc-v ok">0 DOWNGRADES</span></div>
      <div class="rc-row"><span class="rc-k">tool_guard</span><span class="rc-v">Anti-StealC</span></div>
      <div class="rc-row"><span class="rc-k">privacy</span><span class="rc-v">ZDR Enforced</span></div>
      <div class="rc-row"><span class="rc-k">byok_markup</span><span class="rc-v ok">0.00%</span></div>
    </div>
  </div>
</body>
</html>`;
}

function socialPreviewHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px;
    height: 640px;
    background:
      radial-gradient(760px 440px at 86% 24%, rgba(16, 185, 129, 0.18), transparent 70%),
      radial-gradient(560px 380px at 12% 88%, rgba(16, 185, 129, 0.12), transparent 68%),
      linear-gradient(rgba(148, 163, 184, 0.055) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.055) 1px, transparent 1px),
      #090C11;
    background-size: 100% 100%, 100% 100%, 40px 40px, 40px 40px, 100% 100%;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    color: #F8FAFC;
    padding: 64px 72px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 18px;
  }
  .logo-box {
    width: 64px;
    height: 64px;
    border-radius: 16px;
    background: rgba(16, 185, 129, 0.10);
    border: 1px solid rgba(16, 185, 129, 0.34);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .brand-name {
    font-size: 38px;
    font-weight: 760;
    letter-spacing: -0.035em;
  }
  .badge {
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    font-size: 15px;
    color: #34D399;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.32);
    padding: 8px 16px;
    border-radius: 999px;
  }
  .main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 48px;
  }
  .headline {
    max-width: 650px;
  }
  h1 {
    font-size: 56px;
    font-weight: 780;
    line-height: 1.08;
    letter-spacing: -0.04em;
    margin-bottom: 20px;
  }
  h1 span {
    color: #10B981;
  }
  .sub {
    font-size: 22px;
    line-height: 1.45;
    color: #94A3B8;
  }
  .term {
    width: 448px;
    border-radius: 16px;
    background: rgba(15, 20, 29, 0.94);
    border: 1px solid rgba(148, 163, 184, 0.18);
    padding: 20px 22px;
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  }
  .dots {
    display: flex;
    gap: 7px;
    margin-bottom: 16px;
  }
  .d { width: 10px; height: 10px; border-radius: 999px; background: rgba(148,163,184,0.28); }
  .d.g { background: #10B981; }
  .cmd { color: #F8FAFC; font-size: 13.5px; margin-bottom: 14px; }
  .cmd .p { color: #10B981; }
  .line { font-size: 13px; line-height: 1.95; color: #CBD5E1; display: flex; justify-content: space-between; }
  .ok { color: #34D399; font-weight: 700; }
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid rgba(148, 163, 184, 0.14);
    padding-top: 22px;
    font-size: 16px;
    color: #94A3B8;
  }
  .stats {
    display: flex;
    gap: 28px;
    color: #E2E8F0;
    font-weight: 600;
  }
  .stats span { color: #10B981; margin-right: 6px; }
</style>
</head>
<body>
  <div class="top">
    <div class="brand">
      <div class="logo-box">
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
          <path d="M7 33L33 7" stroke="#E2E8F0" stroke-opacity="0.5" stroke-width="2.1" stroke-linecap="round" />
          <path d="M13 13H27V27H13V13Z" fill="#10B981" fill-opacity="0.10" stroke="#F8FAFC" stroke-width="2.1" stroke-linejoin="round" />
          <path d="M15.5 24.5L24.5 15.5" stroke="#10B981" stroke-width="2.8" stroke-linecap="round" />
          <circle cx="20" cy="20" r="2.8" fill="#10B981" />
        </svg>
      </div>
      <div class="brand-name">Wireseal</div>
    </div>
    <div class="badge">AGPL-3.0 + Apache-2.0 CLI</div>
  </div>
  <div class="main">
    <div class="headline">
      <h1>Free AI APIs.<br/><span>Cryptographically proven.</span></h1>
      <p class="sub">Stop trusting opaque AI proxies. Seal every response with Ed25519 receipts, RFC 6962 Merkle proofs, and zero-markup BYOK routing.</p>
    </div>
    <div class="term">
      <div class="dots"><div class="d g"></div><div class="d"></div><div class="d"></div></div>
      <div class="cmd"><span class="p">$</span> npx wireseal-verify receipt rcpt_01JWG8...</div>
      <div class="line"><span>Ed25519 Signature</span><span class="ok">✓ VALID</span></div>
      <div class="line"><span>C2SP Merkle Inclusion</span><span class="ok">✓ PASS</span></div>
      <div class="line"><span>Silent Model Swap</span><span class="ok">✓ 0 DETECTED</span></div>
      <div class="line"><span>Anti-StealC Firewall</span><span class="ok">✓ CLEAN</span></div>
      <div class="line"><span>ZDR Privacy Header</span><span class="ok">✓ ENFORCED</span></div>
    </div>
  </div>
  <div class="footer">
    <div class="stats">
      <div><span>12</span>Zero-Card Providers</div>
      <div><span>33</span>Verified Free Models</div>
      <div><span>0%</span>BYOK Markup</div>
      <div><span>$0</span>Operator AI Spend</div>
    </div>
    <div>wireseal.dev</div>
  </div>
</body>
</html>`;
}

function terminalFrameHtml({ theme, typedChars, visibleRows, showFinal, cursorOn }) {
  const isDark = theme === 'dark';
  const outerBg = isDark ? '#0D1117' : '#FFFFFF';
  const winBg = isDark ? '#11161F' : '#F8FAFC';
  const barBg = isDark ? '#161C27' : '#F1F5F9';
  const border = isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(15, 23, 42, 0.12)';
  const text = isDark ? '#E2E8F0' : '#0F172A';
  const muted = isDark ? '#64748B' : '#64748B';
  const accent = isDark ? '#34D399' : '#059669';
  const cmdFull = 'npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev';
  const cmdShown = cmdFull.slice(0, typedChars);

  const rows = [
    { label: 'JWKS key', val: 'wireseal-prod-v1 (Ed25519 · OKP)', badge: 'FETCHED' },
    { label: 'Signature', val: 'canonical payload SHA-256 verified offline', badge: 'VALID' },
    { label: 'Model match', val: 'deepseek/deepseek-v4.1-flash (exact route)', badge: 'EXACT' },
    { label: 'Silent swap', val: '0 downgrades · ZDR header enforced', badge: 'CLEAN' },
    { label: 'C2SP Merkle', val: 'leaf #4,812 ∈ root 9f3c…a1e4 (tree=4,896)', badge: 'PASS' },
    { label: 'Tool guard', val: 'Anti-StealC schema firewall active', badge: 'CLEAN' },
  ];

  const rowsHtml = rows
    .slice(0, visibleRows)
    .map(
      (r) => `
      <div class="row">
        <span class="check">✓</span>
        <span class="lbl">${r.label}</span>
        <span class="val">${r.val}</span>
        <span class="tag">${r.badge}</span>
      </div>`,
    )
    .join('');

  const finalHtml = showFinal
    ? `<div class="summary"><span class="pill">VERIFIED</span> Receipt cryptographically authentic · 0 runtime deps · verified in 38ms</div>`
    : '';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 920px;
    height: 368px;
    background: ${outerBg};
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
    overflow: hidden;
  }
  .win {
    width: 896px;
    height: 344px;
    border-radius: 14px;
    background: ${winBg};
    border: 1px solid ${border};
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .bar {
    height: 38px;
    background: ${barBg};
    border-bottom: 1px solid ${border};
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .dots { display: flex; gap: 7px; }
  .dot { width: 10px; height: 10px; border-radius: 999px; background: ${isDark ? '#334155' : '#CBD5E1'}; }
  .dot.active { background: ${accent}; }
  .title { font-size: 12px; color: ${muted}; }
  .body {
    padding: 20px 24px;
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .cmd-line {
    font-size: 14.5px;
    color: ${text};
    font-weight: 600;
    margin-bottom: 16px;
    white-space: pre;
  }
  .prompt { color: ${accent}; margin-right: 10px; }
  .cursor {
    display: inline-block;
    width: 8px;
    height: 16px;
    background: ${cursorOn ? accent : 'transparent'};
    vertical-align: -2px;
    margin-left: 2px;
  }
  .rows { display: flex; flex-direction: column; gap: 9px; }
  .row {
    display: grid;
    grid-template-columns: 20px 118px 1fr auto;
    align-items: center;
    gap: 10px;
    font-size: 13px;
  }
  .check { color: ${accent}; font-weight: 700; }
  .lbl { color: ${muted}; }
  .val { color: ${text}; }
  .tag {
    font-size: 11px;
    font-weight: 700;
    color: ${accent};
    background: ${isDark ? 'rgba(16, 185, 129, 0.12)' : 'rgba(5, 150, 105, 0.10)'};
    border: 1px solid ${isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(5, 150, 105, 0.22)'};
    padding: 2px 8px;
    border-radius: 6px;
  }
  .summary {
    margin-top: auto;
    padding-top: 14px;
    border-top: 1px solid ${border};
    font-size: 12.5px;
    color: ${muted};
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .pill {
    font-size: 11px;
    font-weight: 700;
    color: ${isDark ? '#052E16' : '#FFFFFF'};
    background: ${accent};
    padding: 3px 9px;
    border-radius: 999px;
    letter-spacing: 0.04em;
  }
</style>
</head>
<body>
  <div class="win">
    <div class="bar">
      <div class="dots"><span class="dot active"></span><span class="dot"></span><span class="dot"></span></div>
      <div class="title">wireseal-verify — offline cryptographic receipt check</div>
      <div class="title">Apache-2.0</div>
    </div>
    <div class="body">
      <div class="cmd-line"><span class="prompt">$</span>${cmdShown}<span class="cursor"></span></div>
      <div class="rows">${rowsHtml}</div>
      ${finalHtml}
    </div>
  </div>
</body>
</html>`;
}

function framedUiHtml({ theme, dataUrl, urlLabel }) {
  const isDark = theme === 'dark';
  const outerBg = isDark ? '#0D1117' : '#FFFFFF';
  const frameBg = isDark ? '#11161F' : '#F8FAFC';
  const border = isDark ? 'rgba(148, 163, 184, 0.20)' : 'rgba(15, 23, 42, 0.12)';
  const pillBg = isDark ? '#0B0F17' : '#FFFFFF';
  const text = isDark ? '#94A3B8' : '#64748B';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px;
    height: 760px;
    background: ${outerBg};
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  }
  .browser {
    width: 1244px;
    height: 724px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid ${border};
    background: ${frameBg};
    box-shadow: ${isDark ? '0 24px 60px rgba(0,0,0,0.55)' : '0 20px 50px rgba(15,23,42,0.10)'};
    display: flex;
    flex-direction: column;
  }
  .chrome {
    height: 38px;
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid ${border};
    background: ${frameBg};
  }
  .dots { display: flex; gap: 7px; }
  .dot { width: 10px; height: 10px; border-radius: 999px; background: ${isDark ? '#334155' : '#CBD5E1'}; }
  .dot.g { background: #10B981; }
  .url {
    font-family: ui-monospace, Menlo, Consolas, monospace;
    font-size: 12px;
    color: ${text};
    background: ${pillBg};
    border: 1px solid ${border};
    padding: 4px 28px;
    border-radius: 7px;
  }
  .viewport {
    flex: 1;
    overflow: hidden;
    background: ${isDark ? '#09090B' : '#FFFFFF'};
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
  <div class="browser">
    <div class="chrome">
      <div class="dots"><span class="dot g"></span><span class="dot"></span><span class="dot"></span></div>
      <div class="url">${urlLabel}</div>
      <div style="width:44px"></div>
    </div>
    <div class="viewport"><img src="${dataUrl}" alt="Wireseal UI" /></div>
  </div>
</body>
</html>`;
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
    // -------------------------------------------------------------------------
    // 1. Official Animated L6 Logo Stack (static PNG + transparent GIF)
    // -------------------------------------------------------------------------
    console.log('[1/5] Rendering animated L6 logo stack...');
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

    // -------------------------------------------------------------------------
    // 2. Dark & Light Adaptive Hero Banners (2x Retina PNG)
    // -------------------------------------------------------------------------
    console.log('[2/5] Rendering dark & light adaptive hero banners...');
    for (const theme of ['dark', 'light']) {
      const ctx = await browser.newContext({
        viewport: { width: 1200, height: 330 },
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.setContent(heroHtml(theme));
      await page.screenshot({ path: path.join(assetsDir, `hero-${theme}.png`) });
      await ctx.close();
    }

    // -------------------------------------------------------------------------
    // 3. GitHub Social Preview (1280x640 Open Graph PNG)
    // -------------------------------------------------------------------------
    console.log('[3/5] Rendering 1280x640 GitHub social preview...');
    {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 640 },
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.setContent(socialPreviewHtml());
      await page.screenshot({ path: path.join(assetsDir, 'social-preview.png') });
      await ctx.close();
    }

    // -------------------------------------------------------------------------
    // 4. Live Animated Terminal Verification Demo (Dark + Light GIF + Static PNG)
    // -------------------------------------------------------------------------
    console.log('[4/5] Rendering animated terminal verification demos (dark & light)...');
    const cmdLen = 'npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev'.length;
    // Build clean 52-frame @ 10fps (5.2s) deterministic timeline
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

      for (let i = 0; i < timeline.length; i++) {
        await page.setContent(terminalFrameHtml({ theme, ...timeline[i] }));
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

    // -------------------------------------------------------------------------
    // 5. Real Framed Product UI Showcases (Dark + Light from live staging portal)
    // -------------------------------------------------------------------------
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
          // Scrub any staging hostname strings from visible text before screenshot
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
          framedUiHtml({ theme, dataUrl, urlLabel: 'https://wireseal.dev' }),
        );
        await framePage.screenshot({ path: path.join(assetsDir, `preview-${theme}.png`) });
        await frameCtx.close();
      }
    }
  } finally {
    await browser.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('All Wireseal GitHub assets rendered cleanly in docs/assets/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
