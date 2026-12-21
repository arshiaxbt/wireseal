'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import type { WiresealModel } from '@wireseal/shared/models';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { BrandSvgGlyph, getModelBrandKey } from './brand-icon';
import { RoutingSimulator } from './routing-simulator';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatContextLength } from '@/lib/utils';

export interface LiveSealResult {
  readonly receipt: WiresealReceipt;
  readonly durationMs: number;
  readonly kid: string;
}

export interface SealVisualizerProps {
  readonly entry: EnrichedModelEntry;
  readonly liveResult: LiveSealResult | null;
  readonly onLiveVerified: (modelId: string, result: LiveSealResult) => void;
}

export type MotionSignature = 'reasoning' | 'coding' | 'vision' | 'speed' | 'context';

interface ModelSeed {
  readonly phase: number;
  readonly variant: number;
  readonly cadence: number;
  readonly bits: number;
}

interface MotionConfig {
  readonly id: string;
  readonly signature: MotionSignature;
  readonly typicalTokPerSec: number;
  readonly seed: ModelSeed;
}

// Static preallocated reasoning tree topologies (zero per-frame array allocations)
const REASONING_IN: readonly (readonly [number, number])[] = [
  [0.11, 0.24],
  [0.11, 0.5],
  [0.11, 0.76],
];
const REASONING_MID_EVEN: readonly (readonly [number, number])[] = [
  [0.37, 0.18],
  [0.37, 0.4],
  [0.37, 0.62],
  [0.37, 0.84],
];
const REASONING_MID_ODD: readonly (readonly [number, number])[] = [
  [0.36, 0.22],
  [0.36, 0.5],
  [0.36, 0.78],
];
const REASONING_THIRD_MOD0: readonly (readonly [number, number])[] = [
  [0.63, 0.26],
  [0.63, 0.5],
  [0.63, 0.74],
];
const REASONING_THIRD_OTHER: readonly (readonly [number, number])[] = [
  [0.63, 0.31],
  [0.63, 0.69],
];
const REASONING_OUT: readonly (readonly [number, number])[] = [[0.89, 0.5]];

// Preallocated flat scratch buffer for up to 16 reasoning nodes (x, y pairs)
const REASONING_POS_BUF = new Float32Array(32);

export function getModelMotionSignature(model: WiresealModel): MotionSignature {
  const id = model.id.toLowerCase();
  if (
    model.contextLength >= 2_000_000 ||
    id.includes('hydrogen') ||
    id.includes('gemini-3.8') ||
    id === 'openrouter'
  ) {
    return 'context';
  }
  if (model.typicalTokPerSec >= 350 || model.category === 'fast') {
    return 'speed';
  }
  if (model.category === 'vision') {
    return 'vision';
  }
  if (model.category === 'coding') {
    return 'coding';
  }
  return 'reasoning';
}

function getMotionSignatureTag(model: WiresealModel, signature: MotionSignature): string {
  switch (signature) {
    case 'reasoning':
      return 'Waveform · Reasoning';
    case 'coding':
      return 'Waveform · Coding';
    case 'vision':
      return 'Waveform · Vision';
    case 'speed':
      return `Waveform · ${model.typicalTokPerSec} t/s`;
    case 'context':
      return `Waveform · ${formatContextLength(model.contextLength)}`;
  }
}

function hashModelId(id: string): ModelSeed {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = h >>> 0;
  return {
    phase: ((u & 0xfff) / 4096) * Math.PI * 2,
    variant: (u >>> 12) % 5,
    cadence: 0.86 + (((u >>> 16) & 0xff) / 255) * 0.34,
    bits: u,
  };
}

function formatCompactNodeLabel(name: string): string {
  const cleaned = name
    .replace(/^(OpenAI|Meta|xAI|Upstage)\s+/i, '')
    .replace(/\s*\([^)]*\)/g, '')
    .trim();
  if (cleaned.length <= 10) return cleaned;
  return `${cleaned.slice(0, 9).trimEnd()}…`;
}

function drawSignatureFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  t: number,
  surge: number,
  emeraldActive: boolean,
  dark: boolean,
  cfg: MotionConfig,
): void {
  ctx.clearRect(0, 0, w, h);

  const inkLow = dark ? 'rgba(244,244,246,0.14)' : 'rgba(17,18,22,0.14)';
  const inkMid = dark ? 'rgba(244,244,246,0.42)' : 'rgba(17,18,22,0.42)';
  const inkHigh = dark ? 'rgba(244,244,246,0.62)' : 'rgba(17,18,22,0.62)';
  const emSoft = 'rgba(16,185,129,0.52)';
  const emBright = 'rgba(16,185,129,0.92)';
  const emFull = 'rgba(16,185,129,1)';

  const { seed, signature, typicalTokPerSec } = cfg;
  const st = t * seed.cadence + seed.phase;
  const boosted = surge > 0.15 || emeraldActive;

  if (signature === 'reasoning') {
    // 1. THOUGHT-CONSTELLATION CONVERGENCE TREE (zero per-frame array/tuple churn)
    const midLayer = seed.variant % 2 === 0 ? REASONING_MID_EVEN : REASONING_MID_ODD;
    const thirdLayer = seed.variant % 3 === 0 ? REASONING_THIRD_MOD0 : REASONING_THIRD_OTHER;
    const layers = [REASONING_IN, midLayer, thirdLayer, REASONING_OUT];

    // Precompute all node positions into flat Float32Array
    const layerOffsets = [0, 0, 0, 0];
    let cursor = 0;
    for (let li = 0; li < 4; li++) {
      layerOffsets[li] = cursor;
      const lay = layers[li]!;
      for (let pi = 0; pi < lay.length; pi++) {
        const pt = lay[pi]!;
        REASONING_POS_BUF[cursor * 2] = pt[0] * w;
        REASONING_POS_BUF[cursor * 2 + 1] =
          (pt[1] + Math.sin(st * 0.9 + (pi + li * 3) * 0.9) * 0.028) * h;
        cursor++;
      }
    }

    ctx.lineWidth = 1.1 * dpr;
    for (let l = 0; l < 3; l++) {
      const currLen = layers[l]!.length;
      const nextLen = layers[l + 1]!.length;
      const currOff = layerOffsets[l]!;
      const nextOff = layerOffsets[l + 1]!;
      for (let ai = 0; ai < currLen; ai++) {
        const x1 = REASONING_POS_BUF[(currOff + ai) * 2]!;
        const y1 = REASONING_POS_BUF[(currOff + ai) * 2 + 1]!;
        for (let bi = 0; bi < nextLen; bi++) {
          const x2 = REASONING_POS_BUF[(nextOff + bi) * 2]!;
          const y2 = REASONING_POS_BUF[(nextOff + bi) * 2 + 1]!;
          const pulse = Math.sin(st * 1.45 - l * 1.15 + ai * 0.65 + bi * 0.45) * 0.5 + 0.5;
          ctx.strokeStyle = pulse > 0.76 || boosted ? emSoft : inkLow;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          const midX = (x1 + x2) * 0.5;
          ctx.bezierCurveTo(midX, y1, midX, y2, x2, y2);
          ctx.stroke();

          if ((ai + bi + seed.variant) % 2 === 0) {
            const prog = (st * 0.34 + ai * 0.23 + bi * 0.19 + l * 0.31) % 1;
            const p = prog < 0 ? prog + 1 : prog;
            const px = x1 + (x2 - x1) * p;
            const py = y1 + (y2 - y1) * (p * p * (3 - 2 * p));
            ctx.fillStyle = emBright;
            ctx.beginPath();
            ctx.arc(px, py, 1.9 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Batch non-final nodes into one path
    const finalIdx = cursor - 1;
    ctx.fillStyle = inkHigh;
    ctx.beginPath();
    const nodeR = 2.5 * dpr;
    for (let i = 0; i < finalIdx; i++) {
      const x = REASONING_POS_BUF[i * 2]!;
      const y = REASONING_POS_BUF[i * 2 + 1]!;
      ctx.moveTo(x + nodeR, y);
      ctx.arc(x, y, nodeR, 0, Math.PI * 2);
    }
    ctx.fill();

    // Final convergence node + emerald halo
    const fx = REASONING_POS_BUF[finalIdx * 2]!;
    const fy = REASONING_POS_BUF[finalIdx * 2 + 1]!;
    ctx.beginPath();
    ctx.arc(fx, fy, 5.1 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = emFull;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(fx, fy, (8.5 + Math.sin(st * 2.1) * 2.8) * dpr, 0, Math.PI * 2);
    ctx.strokeStyle = boosted ? 'rgba(16,185,129,0.62)' : 'rgba(16,185,129,0.38)';
    ctx.lineWidth = 1.2 * dpr;
    ctx.stroke();
    return;
  }

  if (signature === 'coding') {
    // 2. LIVE SYNTAX-CADENCE & DIFF RAIL
    const rows = 5;
    const rowH = h / (rows + 1);
    const activeRow = Math.floor(Math.abs(st * 1.15) % rows);

    for (let r = 0; r < rows; r++) {
      const y = (r + 1) * rowH;
      const indentSteps = (r + seed.variant) % 3;
      const indent = indentSteps * 15 * dpr + 14 * dpr;
      const segs = 3 + ((r + (seed.bits & 1)) % 2);
      let cx = indent;
      const isRowActive = r === activeRow;

      for (let s = 0; s < segs; s++) {
        const seedMix = (r * 19 + s * 31 + seed.variant * 13) % 42;
        const len = (22 + seedMix + Math.sin(st * 1.35 + r * 0.9 + s) * 7) * dpr;
        if (cx + len > w - 24 * dpr) break;

        ctx.fillStyle =
          isRowActive && s === segs - 1
            ? emBright
            : isRowActive
              ? inkHigh
              : boosted && s === segs - 1
                ? 'rgba(16,185,129,0.45)'
                : inkLow;
        ctx.beginPath();
        const barY = y - 2.4 * dpr;
        const barH = 4.8 * dpr;
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(cx, barY, len, barH, 2.5 * dpr);
        } else {
          ctx.rect(cx, barY, len, barH);
        }
        ctx.fill();
        cx += len + 7.5 * dpr;
      }

      ctx.beginPath();
      ctx.arc(w - 13 * dpr, y, (isRowActive ? 2.8 : 2.1) * dpr, 0, Math.PI * 2);
      ctx.fillStyle = isRowActive || boosted ? 'rgba(16,185,129,0.95)' : inkLow;
      ctx.fill();
    }
    return;
  }

  if (signature === 'vision') {
    // 3. OPTICAL APERTURE IRIS & SCANLINE SWEEP (zero per-frame gradient allocation)
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = Math.min(w, h) * 0.39;
    const bx = w * 0.09;
    const by = h * 0.13;
    const bw = w * 0.82;
    const bh = h * 0.74;
    const corner = 9 * dpr;

    ctx.strokeStyle = dark ? 'rgba(244,244,246,0.11)' : 'rgba(17,18,22,0.11)';
    ctx.lineWidth = 1 * dpr;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.strokeStyle = dark ? 'rgba(244,244,246,0.48)' : 'rgba(17,18,22,0.48)';
    ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath();
    ctx.moveTo(bx, by + corner);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + corner, by);
    ctx.moveTo(bx + bw - corner, by);
    ctx.lineTo(bx + bw, by);
    ctx.lineTo(bx + bw, by + corner);
    ctx.moveTo(bx + bw, by + bh - corner);
    ctx.lineTo(bx + bw, by + bh);
    ctx.lineTo(bx + bw - corner, by + bh);
    ctx.moveTo(bx + corner, by + bh);
    ctx.lineTo(bx, by + bh);
    ctx.lineTo(bx, by + bh - corner);
    ctx.stroke();

    // Layered emerald optical scanbeam (avoids createLinearGradient every frame)
    const scanX = bx + (Math.sin(st * 0.92) * 0.5 + 0.5) * bw;
    ctx.fillStyle = boosted ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.08)';
    ctx.fillRect(scanX - 22 * dpr, by, 44 * dpr, bh);
    ctx.fillStyle = boosted ? 'rgba(16,185,129,0.22)' : 'rgba(16,185,129,0.15)';
    ctx.fillRect(scanX - 9 * dpr, by, 18 * dpr, bh);
    ctx.strokeStyle = 'rgba(16,185,129,0.82)';
    ctx.lineWidth = 1.15 * dpr;
    ctx.beginPath();
    ctx.moveTo(scanX, by);
    ctx.lineTo(scanX, by + bh);
    ctx.stroke();

    const rotDir = seed.variant % 2 === 0 ? 1 : -1;
    ctx.lineWidth = 1.3 * dpr;
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + st * 0.36 * rotDir;
      const x1 = cx + Math.cos(ang) * radius;
      const y1 = cy + Math.sin(ang) * radius;
      const x2 = cx + Math.cos(ang + 1.15) * (radius * 0.44);
      const y2 = cy + Math.sin(ang + 1.15) * (radius * 0.44);
      ctx.strokeStyle = i % 2 === 0 ? inkMid : 'rgba(16,185,129,0.6)';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, radius * (0.34 + Math.sin(st * 1.65) * 0.055), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(16,185,129,0.95)';
    ctx.lineWidth = 1.75 * dpr;
    ctx.stroke();
    return;
  }

  if (signature === 'speed') {
    // 4. HYPERSONIC LAMINAR VELOCITY STREAM (zero createLinearGradient allocations per frame!)
    const vel = Math.max(0.8, Math.min(4.2, typicalTokPerSec / 140));
    const lanes = 7;
    const heroLane = 2 + (seed.variant % 3);
    ctx.lineCap = 'round';

    for (let i = 0; i < lanes; i++) {
      const y = ((i + 1) / (lanes + 1)) * h;
      const len = (32 + ((i * 23 + seed.variant * 11) % 56)) * dpr;
      const laneBoost = 0.85 + ((i * 3 + seed.variant) % 4) * 0.14;
      const travel = st * 118 * vel * laneBoost * dpr + i * 79 * dpr;
      const span = w + len * 2;
      const x = (((travel % span) + span) % span) - len;

      const isEm = i === heroLane || (boosted && i % 2 === 1);
      const splitX = x + len * 0.58;

      // Soft trailing wake
      ctx.strokeStyle = isEm
        ? 'rgba(16,185,129,0.28)'
        : dark
          ? 'rgba(244,244,246,0.18)'
          : 'rgba(17,18,22,0.16)';
      ctx.lineWidth = (isEm ? 1.7 : 1.0) * dpr;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(splitX, y);
      ctx.stroke();

      // Bright leading velocity dart
      ctx.strokeStyle = isEm ? 'rgba(16,185,129,0.95)' : inkHigh;
      ctx.lineWidth = (isEm ? 2.3 : 1.35) * dpr;
      ctx.beginPath();
      ctx.moveTo(splitX, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
    return;
  }

  // 5. ULTRA-CONTEXT DEPTH STRATA & NEEDLE-RECALL RADAR (1M–4M context)
  const bars = 28;
  const gap = w / (bars + 2);
  const sweep = (Math.sin(st * 0.85) * 0.5 + 0.5) * (bars - 1);
  const harmonicScale = 0.55 + (seed.variant % 3) * 0.15;

  ctx.lineCap = 'round';
  for (let i = 0; i < bars; i++) {
    const x = (i + 1.5) * gap;
    const dist = Math.abs(i - sweep);
    const focus = Math.max(0, 1 - dist / 4.5);
    const bh = (11 + focus * 34 + Math.sin(i * harmonicScale + st) * 5) * dpr;
    const isLocked = dist < 1.1;

    ctx.strokeStyle = isLocked
      ? emFull
      : boosted && focus > 0.35
        ? 'rgba(16,185,129,0.55)'
        : dark
          ? `rgba(244,244,246,${(0.16 + focus * 0.48).toFixed(2)})`
          : `rgba(17,18,22,${(0.16 + focus * 0.48).toFixed(2)})`;
    ctx.lineWidth = (isLocked ? 2.4 : 1.35) * dpr;
    ctx.beginPath();
    ctx.moveTo(x, h / 2 - bh / 2);
    ctx.lineTo(x, h / 2 + bh / 2);
    ctx.stroke();

    if (isLocked) {
      ctx.beginPath();
      ctx.arc(x, h / 2 - bh / 2 - 3.5 * dpr, 1.9 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16,185,129,0.95)';
      ctx.fill();
    }
  }
}

export function SealVisualizer({
  entry,
  liveResult,
  onLiveVerified,
}: SealVisualizerProps) {
  const { directory, theme, openProofForModel } = useWireseal();
  const { t } = useI18n();
  const [checking, setChecking] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [surgeActive, setSurgeActive] = React.useState(false);
  const [viewMode, setViewMode] = React.useState<'motion' | 'failover'>('motion');

  const signature = React.useMemo(() => getModelMotionSignature(entry.model), [entry.model]);
  const signatureTag = React.useMemo(
    () => getMotionSignatureTag(entry.model, signature),
    [entry.model, signature],
  );
  const brandKey = React.useMemo(() => getModelBrandKey(entry.model), [entry.model]);
  const modelSeed = React.useMemo(() => hashModelId(entry.model.id), [entry.model.id]);

  const motionCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const surgeRef = React.useRef<number>(0.65);
  const emeraldHighlightRef = React.useRef<boolean>(false);
  const themeRef = React.useRef(theme);
  const surgeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const modelConfigRef = React.useRef<MotionConfig>({
    id: entry.model.id,
    signature,
    typicalTokPerSec: entry.model.typicalTokPerSec,
    seed: modelSeed,
  });
  const redrawStaticRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  React.useEffect(() => {
    modelConfigRef.current = {
      id: entry.model.id,
      signature,
      typicalTokPerSec: entry.model.typicalTokPerSec,
      seed: modelSeed,
    };
    surgeRef.current = 0.95;
    setErrorMsg(null);
  }, [entry.model.id, entry.model.typicalTokPerSec, signature, modelSeed]);

  React.useEffect(() => {
    emeraldHighlightRef.current = checking || surgeActive || Boolean(liveResult);
  }, [checking, surgeActive, liveResult]);

  React.useEffect(() => {
    return () => {
      if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
    };
  }, []);

  // Persistent 60fps Per-Model Motion Visualizer Canvas:
  // - Zero forced layout reads in RAF (caches dimensions via ResizeObserver)
  // - Pauses automatically on `document.hidden` AND when scrolled offscreen (`IntersectionObserver`)
  React.useEffect(() => {
    const canvas = motionCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let isHidden = document.hidden;
    let isInViewport = true;
    let phase = 2.4;
    let rafId: number | null = null;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncSize = (cssW: number, cssH: number) => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nw = Math.max(1, Math.floor(cssW * dpr));
      const nh = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }
    };

    syncSize(canvas.clientWidth || 320, canvas.clientHeight || 88);

    const renderFrame = (advance: boolean) => {
      if (canvas.width <= 0 || canvas.height <= 0) return;
      if (advance) {
        phase += 0.032 + surgeRef.current * 0.045;
        surgeRef.current *= 0.94;
      }

      drawSignatureFrame(
        ctx,
        canvas.width,
        canvas.height,
        dpr,
        advance ? phase : 2.4,
        advance ? surgeRef.current : 0,
        emeraldHighlightRef.current,
        themeRef.current === 'dark',
        modelConfigRef.current,
      );
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = () => {
      if (reducedMotion || isHidden || !isInViewport) {
        rafId = null;
        return;
      }
      renderFrame(true);
      rafId = requestAnimationFrame(tick);
    };

    const startLoopIfAllowed = () => {
      if (reducedMotion || isHidden || !isInViewport) return;
      if (rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    redrawStaticRef.current = () => {
      if (reducedMotion) {
        renderFrame(false);
      }
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        stopLoop();
        renderFrame(false);
      } else {
        startLoopIfAllowed();
      }
    };

    const onVisibilityChange = () => {
      isHidden = document.hidden;
      if (isHidden) {
        stopLoop();
      } else {
        startLoopIfAllowed();
      }
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        syncSize(rect.width, rect.height);
        if (reducedMotion) {
          renderFrame(false);
        }
      });
      resizeObserver.observe(canvas);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          isInViewport = Boolean(entries[0]?.isIntersecting);
          if (!isInViewport) {
            stopLoop();
          } else if (!reducedMotion && !isHidden) {
            startLoopIfAllowed();
          }
        },
        { threshold: 0.01 },
      );
      intersectionObserver.observe(canvas);
    }

    motionQuery.addEventListener('change', onMotionChange);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (reducedMotion) {
      renderFrame(false);
    } else {
      startLoopIfAllowed();
    }

    return () => {
      redrawStaticRef.current = null;
      stopLoop();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Redraw reduced-motion static frame whenever model, theme, or live verification state changes
  React.useEffect(() => {
    redrawStaticRef.current?.();
  }, [entry.model.id, theme, liveResult, checking, surgeActive]);

  async function handleRunSealCheck() {
    if (checking) return;
    setErrorMsg(null);

    // If a real persisted Ed25519 receipt exists, verify its signature immediately in browser WebCrypto (<2ms)!
    if (entry.latestReceipt) {
      setChecking(true);
      setSurgeActive(true);
      surgeRef.current = 1.45;
      try {
        const verified = await verifyReceiptInBrowser(entry.latestReceipt, directory.jwks);
        if (!verified.ok) {
          setErrorMsg(verified.reason);
          setSurgeActive(false);
          return;
        }
        surgeRef.current = 1.45;
        onLiveVerified(entry.model.id, {
          receipt: entry.latestReceipt,
          durationMs: verified.durationMs,
          kid: verified.kid,
        });
        if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
        surgeTimerRef.current = setTimeout(() => {
          setSurgeActive(false);
        }, 2200);
      } catch {
        setErrorMsg('Browser WebCrypto Ed25519 verification failed.');
        setSurgeActive(false);
      } finally {
        setChecking(false);
      }
      return;
    }

    // Otherwise open ProofDrawer cleanly so the user can inspect live telemetry or run a real BYOK challenge!
    openProofForModel(entry.model.id);
  }

  const dark = theme === 'dark';
  const shortModelLabel = formatCompactNodeLabel(entry.model.name);
  const isSurging = checking || surgeActive;
  const primaryStroke = dark ? '#F4F4F6' : '#111216';
  const nodeFill = dark ? '#18181E' : '#F4F4F5';
  const hubFill = dark ? '#101116' : '#FFFFFF';
  const hubAccent = !entry.liveAvailable ? '#EF4444' : '#10B981';
  // WCAG AA compliant text color inside Light-mode SVG hub (#047857 = 5.48:1 on #FFFFFF)
  const hubTextAccent = !entry.liveAvailable
    ? dark
      ? '#EF4444'
      : '#DC2626'
    : dark
      ? '#10B981'
      : '#047857';

  const statusText = checking
    ? 'Checking Ed25519...'
    : liveResult
      ? `Verified in browser · ${liveResult.durationMs}ms`
      : !entry.liveAvailable
        ? 'Upstream offline'
        : entry.latestReceipt
          ? `Click hub to verify receipt (${entry.passive.observedCalls24h} calls)`
          : entry.passive.observedCalls24h > 0
            ? `${entry.passive.observedCalls24h} calls (24h)`
            : 'Live Catalog';

  return (
    <div className="platinum-beam rounded-2xl p-[1.15px] shadow-xl">
      <div
        className={cn(
          'beam-content space-y-3 rounded-[15px] p-4 backdrop-blur-2xl',
          dark ? 'bg-[#0F1015]/88' : 'bg-white/92',
        )}
      >
        {/* Dual Curved Animated SVG Routing Beams + Interactive Clickable SEAL Hub */}
        <div dir="ltr">
          <svg
            viewBox="0 0 360 74"
            direction="ltr"
            style={{ direction: 'ltr' }}
            className="h-auto w-full select-none"
            fill="none"
          >
          <defs>
            <clipPath id="seal-right-node-clip">
              <rect x="297" y="21" width="58" height="32" rx="4" />
            </clipPath>
          </defs>

          {/* Left curved rails */}
          <path
            d="M80 37 C110 37, 118 22, 152 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            d="M80 37 C110 37, 118 52, 152 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-fast'}
            d="M80 37 C110 37, 118 22, 152 37"
            stroke={primaryStroke}
            strokeWidth="2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-med'}
            d="M80 37 C110 37, 118 52, 152 37"
            stroke="#10B981"
            strokeWidth="2"
          />

          {/* Right curved rails */}
          <path
            d="M208 37 C240 37, 246 22, 276 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            d="M208 37 C240 37, 246 52, 276 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-fast'}
            d="M208 37 C240 37, 246 22, 276 37"
            stroke="#10B981"
            strokeWidth="2.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-med'}
            d="M208 37 C240 37, 246 52, 276 37"
            stroke={primaryStroke}
            strokeWidth="1.8"
          />

          {/* Left Node: API Key */}
          <rect
            x="2"
            y="19"
            width="78"
            height="36"
            rx="10"
            fill={nodeFill}
            stroke="currentColor"
            strokeOpacity="0.16"
          />
          <text
            x="41"
            y="41"
            textAnchor="middle"
            fill="currentColor"
            fontSize="11"
            fontWeight="600"
          >
            API Key
          </text>

          {/* Orbiting decorative dashed halo (pure stroke-dashoffset, zero SVG transform layout thrash) */}
          <circle
            cx="180"
            cy="37"
            r="30"
            pointerEvents="none"
            className="spin-halo"
            stroke={hubAccent}
            strokeOpacity={isSurging || liveResult ? '0.78' : '0.36'}
            strokeWidth="1.25"
            strokeDasharray="4 5"
          />

          {/* Interactive Clickable SEAL Ed25519 Hub */}
          {(() => {
            const hubTitle = checking
              ? 'CHECK'
              : liveResult
                ? 'REAL ✓'
                : !entry.liveAvailable
                  ? 'OFF'
                  : 'SEAL';
            const hubSub = checking
              ? '...'
              : liveResult
                ? `${liveResult.durationMs}ms`
                : entry.latestReceipt
                  ? 'Verify'
                  : 'Proof';
            const hubAriaLabel = entry.latestReceipt
              ? `${hubTitle} ${hubSub} — Verify Ed25519 receipt in browser WebCrypto for ${entry.model.name}`
              : `${hubTitle} ${hubSub} — Open cryptographic proof drawer for ${entry.model.name}`;
            return (
              <g
                role="button"
                tabIndex={0}
                aria-label={hubAriaLabel}
                onClick={() => void handleRunSealCheck()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handleRunSealCheck();
                  }
                }}
                className="seal-hub-focus cursor-pointer"
              >
                {/* High-contrast keyboard :focus-visible ring */}
                <circle
                  cx="180"
                  cy="37"
                  r="26"
                  fill="none"
                  stroke={primaryStroke}
                  strokeWidth="2"
                  className="seal-hub-focus-ring opacity-0 transition-opacity"
                />
                <circle
                  cx="180"
                  cy="37"
                  r="22"
                  fill={hubFill}
                  stroke={hubAccent}
                  strokeWidth={isSurging || liveResult ? '2.2' : '1.6'}
                />
                <text
                  x="180"
                  y="35"
                  textAnchor="middle"
                  fill="currentColor"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  {`${hubTitle} `}
                </text>
                <text
                  x="180"
                  y="46"
                  textAnchor="middle"
                  fill={hubTextAccent}
                  fontSize="8"
                  fontWeight="600"
                  fontFamily="ui-monospace, monospace"
                >
                  {hubSub}
                </text>
              </g>
            );
          })()}

          {/* Right Node: Selected Model + Official Maker SVG Glyph */}
          <rect
            x="276"
            y="19"
            width="82"
            height="36"
            rx="10"
            fill={nodeFill}
            stroke="currentColor"
            strokeOpacity="0.16"
          />
          <g transform="translate(282 31) scale(0.5)" fill="currentColor" opacity="0.9">
            <BrandSvgGlyph brandKey={brandKey} />
          </g>
          <text
            x="298"
            y="40.5"
            textAnchor="start"
            fill="currentColor"
            fontSize="8.8"
            fontWeight="600"
            clipPath="url(#seal-right-node-clip)"
          >
            {shortModelLabel}
          </text>
        </svg>
        </div>

        {/* Per-Model 60fps Motion Signature Visualizer OR Interactive Failover Simulator */}
        <div className="border-t border-border pt-2.5">
          <div className="mb-2 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-inset p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'motion'}
                onClick={() => setViewMode('motion')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-0.5 font-sans text-[10px] font-medium transition-colors',
                  viewMode === 'motion'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.simulator.tabMotion}
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'failover'}
                onClick={() => setViewMode('failover')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-0.5 font-sans text-[10px] font-medium transition-colors',
                  viewMode === 'failover'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.simulator.tabFailover}
              </button>
            </div>

            <button
              type="button"
              onClick={() => openProofForModel(entry.model.id, liveResult?.receipt)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-sans text-[11px] font-medium text-verified hover:underline underline-offset-4"
            >
              Inspect Proof
              <ArrowUpRight className="size-3" />
            </button>
          </div>

          {viewMode === 'failover' ? (
            <RoutingSimulator entry={entry} compact />
          ) : (
            <>
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground tabular-nums">
                <span className="shrink-0 font-medium text-secondary-foreground">
                  {signatureTag}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 font-mono text-[10px]">
                  {checking && <Loader2 className="size-3 shrink-0 animate-spin text-verified" />}
                  <span className="truncate">{statusText}</span>
                </span>
              </div>

              <canvas
                ref={motionCanvasRef}
                aria-hidden="true"
                className={cn(
                  'block h-[88px] w-full rounded-xl',
                  dark ? 'bg-black/30' : 'bg-zinc-100/80',
                )}
              />
            </>
          )}

          {errorMsg && <p className="mt-1.5 text-[11px] text-failed">{errorMsg}</p>}
        </div>
      </div>
    </div>
  );
}
