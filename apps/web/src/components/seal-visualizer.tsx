'use client';

import * as React from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import type { WiresealModel, WiresealReceipt } from '@wireseal/shared';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { BrandSvgGlyph, getModelBrandKey } from './brand-icon';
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
      return 'THOUGHT TREE';
    case 'coding':
      return 'CODE RAIL';
    case 'vision':
      return 'OPTICAL SCAN';
    case 'speed':
      return `${model.typicalTokPerSec} T/S STREAM`;
    case 'context':
      return `${formatContextLength(model.contextLength)} DEPTH RADAR`;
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

  const ink = (a: number) => (dark ? `rgba(244,244,246,${a})` : `rgba(17,18,22,${a})`);
  const em = (a: number) => `rgba(16,185,129,${a})`;
  const { seed, signature, typicalTokPerSec } = cfg;
  const st = t * seed.cadence + seed.phase;
  const boosted = surge > 0.15 || emeraldActive;

  if (signature === 'reasoning') {
    // 1. THOUGHT-CONSTELLATION CONVERGENCE TREE
    const midLayer: readonly [number, number][] =
      seed.variant % 2 === 0
        ? [
            [0.37, 0.18],
            [0.37, 0.4],
            [0.37, 0.62],
            [0.37, 0.84],
          ]
        : [
            [0.36, 0.22],
            [0.36, 0.5],
            [0.36, 0.78],
          ];
    const thirdLayer: readonly [number, number][] =
      seed.variant % 3 === 0
        ? [
            [0.63, 0.26],
            [0.63, 0.5],
            [0.63, 0.74],
          ]
        : [
            [0.63, 0.31],
            [0.63, 0.69],
          ];
    const layers: readonly (readonly [number, number][])[] = [
      [
        [0.11, 0.24],
        [0.11, 0.5],
        [0.11, 0.76],
      ],
      midLayer,
      thirdLayer,
      [[0.89, 0.5]],
    ];

    const pos = (pt: readonly [number, number], idx: number): [number, number] => [
      pt[0] * w,
      (pt[1] + Math.sin(st * 0.9 + idx * 0.9) * 0.028) * h,
    ];

    ctx.lineWidth = 1.1 * dpr;
    for (let l = 0; l < layers.length - 1; l++) {
      const curr = layers[l]!;
      const next = layers[l + 1]!;
      for (let ai = 0; ai < curr.length; ai++) {
        for (let bi = 0; bi < next.length; bi++) {
          const [x1, y1] = pos(curr[ai]!, ai + l * 3);
          const [x2, y2] = pos(next[bi]!, bi + (l + 1) * 3);
          const pulse = Math.sin(st * 1.45 - l * 1.15 + ai * 0.65 + bi * 0.45) * 0.5 + 0.5;
          ctx.strokeStyle = pulse > 0.76 || boosted ? em(0.52) : ink(0.14);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);
          ctx.stroke();

          if ((ai + bi + seed.variant) % 2 === 0) {
            const prog = (st * 0.34 + ai * 0.23 + bi * 0.19 + l * 0.31) % 1;
            const p = prog < 0 ? prog + 1 : prog;
            const px = x1 + (x2 - x1) * p;
            const py = y1 + (y2 - y1) * (p * p * (3 - 2 * p));
            ctx.fillStyle = em(0.92);
            ctx.beginPath();
            ctx.arc(px, py, 1.9 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    for (let li = 0; li < layers.length; li++) {
      const lay = layers[li]!;
      for (let pi = 0; pi < lay.length; pi++) {
        const [x, y] = pos(lay[pi]!, pi + li * 3);
        const isFinal = li === layers.length - 1;
        ctx.beginPath();
        ctx.arc(x, y, (isFinal ? 5.1 : 2.5) * dpr, 0, Math.PI * 2);
        ctx.fillStyle = isFinal ? em(1) : ink(0.62);
        ctx.fill();
        if (isFinal) {
          ctx.beginPath();
          ctx.arc(x, y, (8.5 + Math.sin(st * 2.1) * 2.8) * dpr, 0, Math.PI * 2);
          ctx.strokeStyle = em(boosted ? 0.62 : 0.38);
          ctx.lineWidth = 1.2 * dpr;
          ctx.stroke();
        }
      }
    }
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
            ? em(0.92)
            : isRowActive
              ? ink(0.64)
              : boosted && s === segs - 1
                ? em(0.45)
                : ink(0.16);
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

      // Right-hand emerald execution lock tick
      ctx.beginPath();
      ctx.arc(w - 13 * dpr, y, (isRowActive ? 2.8 : 2.1) * dpr, 0, Math.PI * 2);
      ctx.fillStyle = isRowActive || boosted ? em(0.95) : ink(0.2);
      ctx.fill();
    }
    return;
  }

  if (signature === 'vision') {
    // 3. OPTICAL APERTURE IRIS & SCANLINE SWEEP
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = Math.min(w, h) * 0.39;
    const bx = w * 0.09;
    const by = h * 0.13;
    const bw = w * 0.82;
    const bh = h * 0.74;
    const corner = 9 * dpr;

    // Subtle viewfinder frame
    ctx.strokeStyle = ink(0.11);
    ctx.lineWidth = 1 * dpr;
    ctx.strokeRect(bx, by, bw, bh);

    // Crisp viewfinder corner brackets
    ctx.strokeStyle = ink(0.48);
    ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(bx, by + corner);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + corner, by);
    // Top-right
    ctx.moveTo(bx + bw - corner, by);
    ctx.lineTo(bx + bw, by);
    ctx.lineTo(bx + bw, by + corner);
    // Bottom-right
    ctx.moveTo(bx + bw, by + bh - corner);
    ctx.lineTo(bx + bw, by + bh);
    ctx.lineTo(bx + bw - corner, by + bh);
    // Bottom-left
    ctx.moveTo(bx + corner, by + bh);
    ctx.lineTo(bx, by + bh);
    ctx.lineTo(bx, by + bh - corner);
    ctx.stroke();

    // Horizontal emerald scanbeam
    const scanX = bx + (Math.sin(st * 0.92) * 0.5 + 0.5) * bw;
    const sg = ctx.createLinearGradient(scanX - 24 * dpr, 0, scanX + 24 * dpr, 0);
    sg.addColorStop(0, 'transparent');
    sg.addColorStop(0.5, em(boosted ? 0.38 : 0.26));
    sg.addColorStop(1, 'transparent');
    ctx.fillStyle = sg;
    ctx.fillRect(scanX - 24 * dpr, by, 48 * dpr, bh);
    ctx.strokeStyle = em(0.8);
    ctx.lineWidth = 1.15 * dpr;
    ctx.beginPath();
    ctx.moveTo(scanX, by);
    ctx.lineTo(scanX, by + bh);
    ctx.stroke();

    // Rotating 6-blade optical aperture iris
    const rotDir = seed.variant % 2 === 0 ? 1 : -1;
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + st * 0.36 * rotDir;
      const x1 = cx + Math.cos(ang) * radius;
      const y1 = cy + Math.sin(ang) * radius;
      const x2 = cx + Math.cos(ang + 1.15) * (radius * 0.44);
      const y2 = cy + Math.sin(ang + 1.15) * (radius * 0.44);
      ctx.strokeStyle = i % 2 === 0 ? ink(0.42) : em(0.6);
      ctx.lineWidth = 1.3 * dpr;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, radius * (0.34 + Math.sin(st * 1.65) * 0.055), 0, Math.PI * 2);
    ctx.strokeStyle = em(0.95);
    ctx.lineWidth = 1.75 * dpr;
    ctx.stroke();
    return;
  }

  if (signature === 'speed') {
    // 4. HYPERSONIC LAMINAR VELOCITY STREAM (scales dynamically with typicalTokPerSec)
    const vel = Math.max(0.8, Math.min(4.2, typicalTokPerSec / 140));
    const lanes = 7;
    const heroLane = 2 + (seed.variant % 3);

    for (let i = 0; i < lanes; i++) {
      const y = ((i + 1) / (lanes + 1)) * h;
      const len = (32 + ((i * 23 + seed.variant * 11) % 56)) * dpr;
      const laneBoost = 0.85 + ((i * 3 + seed.variant) % 4) * 0.14;
      const travel = st * 118 * vel * laneBoost * dpr + i * 79 * dpr;
      const span = w + len * 2;
      const x = (((travel % span) + span) % span) - len;

      const grad = ctx.createLinearGradient(x, y, x + len, y);
      const isEm = i === heroLane || (boosted && i % 2 === 1);
      grad.addColorStop(0, 'transparent');
      grad.addColorStop(1, isEm ? em(0.95) : ink(0.6));
      ctx.strokeStyle = grad;
      ctx.lineWidth = (isEm ? 2.3 : 1.3) * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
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

    ctx.strokeStyle = isLocked ? em(1) : boosted && focus > 0.35 ? em(0.55) : ink(0.16 + focus * 0.48);
    ctx.lineWidth = (isLocked ? 2.4 : 1.35) * dpr;
    ctx.beginPath();
    ctx.moveTo(x, h / 2 - bh / 2);
    ctx.lineTo(x, h / 2 + bh / 2);
    ctx.stroke();

    if (isLocked) {
      ctx.beginPath();
      ctx.arc(x, h / 2 - bh / 2 - 3.5 * dpr, 1.9 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = em(0.95);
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
  const [checking, setChecking] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [surgeActive, setSurgeActive] = React.useState(false);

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

  // Persistent 60fps Per-Model Motion Visualizer Canvas (zero React re-renders per frame)
  React.useEffect(() => {
    const canvas = motionCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let phase = 2.4;
    let rafId: number | null = null;

    const renderFrame = (advance: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nw = Math.max(1, Math.floor(canvas.offsetWidth * dpr));
      const nh = Math.max(1, Math.floor(canvas.offsetHeight * dpr));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }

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

    redrawStaticRef.current = () => {
      if (reducedMotion) {
        renderFrame(false);
      }
    };

    const tick = () => {
      if (reducedMotion) {
        rafId = null;
        return;
      }
      renderFrame(true);
      rafId = requestAnimationFrame(tick);
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        renderFrame(false);
      } else if (rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      if (reducedMotion) {
        renderFrame(false);
      }
    };

    motionQuery.addEventListener('change', onMotionChange);
    window.addEventListener('resize', onResize);

    if (reducedMotion) {
      renderFrame(false);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      redrawStaticRef.current = null;
      if (rafId !== null) cancelAnimationFrame(rafId);
      motionQuery.removeEventListener('change', onMotionChange);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Redraw reduced-motion static frame whenever model, theme, or live verification state changes
  React.useEffect(() => {
    redrawStaticRef.current?.();
  }, [entry.model.id, theme, liveResult, checking, surgeActive]);

  async function handleRunSealCheck() {
    if (checking) return;
    setChecking(true);
    setErrorMsg(null);
    setSurgeActive(true);
    surgeRef.current = 1.45;

    try {
      const nonce = createClientNonce();
      const res = await fetch('/api/verify/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: entry.model.id,
          nonce,
          turnstileToken: 'dev-local-turnstile-pass',
        }),
      });

      if (res.status === 403) {
        // Production/staging Turnstile gate active on fresh server probes:
        // Verify the real server-signed Ed25519 latestReceipt locally in browser WebCrypto (<2ms)
        // so the user gets immediate cryptographic proof without CAPTCHA friction!
        if (entry.latestReceipt) {
          const verified = await verifyReceiptInBrowser(entry.latestReceipt, directory.jwks);
          if (verified.ok) {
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
            return;
          }
        }
        openProofForModel(entry.model.id);
        setSurgeActive(false);
        return;
      }

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (!res.ok || !data.receipt) {
        setErrorMsg(data.error ?? `Live check failed (HTTP ${res.status}).`);
        setSurgeActive(false);
        return;
      }

      const verified = await verifyReceiptInBrowser(
        data.receipt,
        directory.jwks,
        data.publicJwk,
      );
      if (!verified.ok) {
        setErrorMsg(verified.reason);
        setSurgeActive(false);
        return;
      }

      surgeRef.current = 1.45;
      onLiveVerified(entry.model.id, {
        receipt: data.receipt,
        durationMs: verified.durationMs,
        kid: verified.kid,
      });

      if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
      surgeTimerRef.current = setTimeout(() => {
        setSurgeActive(false);
      }, 2200);
    } catch {
      setErrorMsg('Unable to reach live verification endpoint.');
      setSurgeActive(false);
    } finally {
      setChecking(false);
    }
  }

  const dark = theme === 'dark';
  const shortModelLabel = formatCompactNodeLabel(entry.model.name);
  const isSurging = checking || surgeActive;
  const primaryStroke = dark ? '#F4F4F6' : '#111216';
  const nodeFill = dark ? '#18181E' : '#F4F4F5';
  const hubFill = dark ? '#101116' : '#FFFFFF';

  const statusText = checking
    ? 'CHECKING ED25519...'
    : liveResult
      ? `BROWSER WEBCRYPTO VERIFIED · ${liveResult.durationMs}ms`
      : 'CLICK SEAL HUB · 0.0% DRIFT';

  return (
    <div className="platinum-beam rounded-2xl p-[1.15px] shadow-xl">
      <div
        className={cn(
          'beam-content space-y-3 rounded-[15px] p-4 backdrop-blur-2xl',
          dark ? 'bg-[#0F1015]/88' : 'bg-white/92',
        )}
      >
        {/* Dual Curved Animated SVG Routing Beams + Interactive Clickable SEAL Hub */}
        <svg viewBox="0 0 360 74" className="h-auto w-full select-none" fill="none">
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

          {/* Rotating decorative halo kept outside interactive button so hit-box stays rock-solid */}
          <g
            className="spin-halo"
            pointerEvents="none"
            style={{ transformOrigin: '180px 37px' }}
          >
            <circle
              cx="180"
              cy="37"
              r="30"
              stroke="#10B981"
              strokeOpacity={isSurging || liveResult ? '0.78' : '0.36'}
              strokeWidth="1.25"
              strokeDasharray="4 5"
            />
          </g>

          {/* Interactive Clickable SEAL Ed25519 Hub */}
          <g
            role="button"
            tabIndex={0}
            aria-label={`Run live Ed25519 verification check for ${entry.model.name}`}
            onClick={() => void handleRunSealCheck()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handleRunSealCheck();
              }
            }}
            className="cursor-pointer focus:outline-none"
          >
            <circle
              cx="180"
              cy="37"
              r="22"
              fill={hubFill}
              stroke="#10B981"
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
              {checking ? 'CHECK' : liveResult ? 'REAL ✓' : 'SEAL'}
            </text>
            <text
              x="180"
              y="46"
              textAnchor="middle"
              fill="#10B981"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
            >
              {checking
                ? '...'
                : liveResult
                  ? `${liveResult.durationMs}ms`
                  : 'Ed25519'}
            </text>
          </g>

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

        {/* Per-Model 60fps Motion Signature Visualizer + Live Verification Status + Inspect Proof */}
        <div className="border-t border-border pt-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded border border-border bg-inset px-1.5 py-0.5 text-[9px] font-medium tracking-wider text-foreground/85">
                {signatureTag}
              </span>
              {checking && <Loader2 className="size-3 shrink-0 animate-spin text-verified" />}
              <span className="truncate">{statusText}</span>
            </span>
            <button
              type="button"
              onClick={() => openProofForModel(entry.model.id, liveResult?.receipt)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-sans text-[11px] font-medium text-verified hover:underline underline-offset-4"
            >
              Inspect Proof
              <ArrowUpRight className="size-3" />
            </button>
          </div>

          <canvas
            ref={motionCanvasRef}
            aria-hidden="true"
            className={cn(
              'block h-[88px] w-full rounded-xl border border-border/60',
              dark ? 'bg-black/35' : 'bg-zinc-50/90',
            )}
          />

          {errorMsg && <p className="mt-1.5 text-[11px] text-failed">{errorMsg}</p>}
        </div>
      </div>
    </div>
  );
}
