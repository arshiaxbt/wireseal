'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useWireseal } from './app-providers';

interface SilkNode {
  readonly bx: number;
  readonly by: number;
  readonly sp: number;
  readonly ph: number;
}

const NODE_COUNT = 24;
const SILK_NODES: readonly SilkNode[] = Array.from({ length: NODE_COUNT }, (_, i) => ({
  bx: ((i * 0.173 + 0.05) % 0.92) + 0.04,
  by: ((i * 0.291 + 0.07) % 0.86) + 0.07,
  sp: 0.28 + (i % 5) * 0.12,
  ph: i * 1.17,
}));

const IDLE_THRESHOLD_MS = 2_000;
const IDLE_FRAME_INTERVAL_MS = 33; // ~30fps ambient drift when cursor is idle

/**
 * Persistent 60fps Mouse-Reactive Silk-Wire Constellation + Soft Cursor Light Field.
 * Performance hardened:
 * - Zero forced layouts per frame (caches size via ResizeObserver / resize listener)
 * - Zero getBoundingClientRect() in pointermove (fixed inset-0 uses cached viewport size)
 * - Preallocated Float32Array(24 * 3) + squared distances + batched strokes
 * - Pauses RAF completely when tab is hidden (`document.hidden`)
 * - Capped ambient DPR (1.25 desktop / 1.0 mobile) + 30fps idle drift throttling
 */
export function SilkWireCanvas() {
  const { theme } = useWireseal();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const themeRef = React.useRef(theme);
  const triggerStaticRedrawRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    themeRef.current = theme;
    triggerStaticRedrawRef.current?.();
  }, [theme]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let isHidden = document.hidden;

    let cssW = Math.max(1, window.innerWidth);
    let cssH = Math.max(1, window.innerHeight);
    let dpr = cssW < 768 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);

    const syncCanvasSize = (nextCssW?: number, nextCssH?: number) => {
      cssW = Math.max(1, nextCssW ?? window.innerWidth);
      cssH = Math.max(1, nextCssH ?? window.innerHeight);
      dpr = cssW < 768 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);
      const nw = Math.max(1, Math.floor(cssW * dpr));
      const nh = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }
    };

    syncCanvasSize();

    // Preallocated coordinate buffer: [x0, y0, prox0, x1, y1, prox1, ...]
    const pts = new Float32Array(NODE_COUNT * 3);

    let mx = 0.55;
    let my = 0.42;
    let tx = 0.55;
    let ty = 0.42;
    let t = 0;
    let rafId: number | null = null;
    let lastPointerMoveAt = 0;
    let lastDrawAt = 0;

    // Cached radial gradient to avoid reallocating 60x/sec when cursor is idle
    let cachedGrad: CanvasGradient | null = null;
    let gradMx = -1;
    let gradMy = -1;
    let gradW = 0;
    let gradH = 0;
    let gradDark: boolean | null = null;

    const handlePointerMove = (e: PointerEvent) => {
      if (cssW <= 0 || cssH <= 0) return;
      tx = e.clientX / cssW;
      ty = e.clientY / cssH;
      lastPointerMoveAt = performance.now();
    };

    const drawFrame = (animate: boolean, dtScale: number) => {
      const w = canvas.width;
      const h = canvas.height;
      if (w <= 0 || h <= 0) return;

      if (animate) {
        t += 0.0085 * dtScale;
        const follow = 1 - Math.pow(1 - 0.055, dtScale);
        mx += (tx - mx) * follow;
        my += (ty - my) * follow;
      }

      ctx.clearRect(0, 0, w, h);
      const dark = themeRef.current === 'dark';

      // 1. Soft cursor-following silver/emerald atmospheric field (cached while stationary)
      if (
        !cachedGrad ||
        gradDark !== dark ||
        gradW !== w ||
        gradH !== h ||
        Math.abs(mx - gradMx) > 0.0018 ||
        Math.abs(my - gradMy) > 0.0018
      ) {
        const rad = Math.max(w, h) * 0.42;
        const g = ctx.createRadialGradient(mx * w, my * h, 0, mx * w, my * h, rad);
        g.addColorStop(0, dark ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.05)');
        g.addColorStop(0.45, dark ? 'rgba(16,185,129,0.032)' : 'rgba(16,185,129,0.035)');
        g.addColorStop(1, 'transparent');
        cachedGrad = g;
        gradMx = mx;
        gradMy = my;
        gradW = w;
        gradH = h;
        gradDark = dark;
      }
      ctx.fillStyle = cachedGrad;
      ctx.fillRect(0, 0, w, h);

      // 2. Reactive silk-wire constellation bending subtly around cursor (zero allocations)
      const reach = Math.max(w, h) * 0.24;
      const reachSq = reach * reach;
      const mxW = mx * w;
      const myH = my * h;

      for (let i = 0; i < NODE_COUNT; i++) {
        const n = SILK_NODES[i]!;
        let x = (n.bx + Math.sin(t * n.sp + n.ph) * 0.026) * w;
        let y = (n.by + Math.cos(t * n.sp * 0.85 + n.ph) * 0.028) * h;
        const dx = x - mxW;
        const dy = y - myH;
        const dSq = dx * dx + dy * dy;
        let prox = 0;
        if (dSq < reachSq) {
          const d = Math.sqrt(dSq);
          prox = 1 - d / reach;
          if (animate && d > 1) {
            const push = prox * 26 * dpr;
            x += (dx / d) * push;
            y += (dy / d) * push;
          }
        }
        const base = i * 3;
        pts[base] = x;
        pts[base + 1] = y;
        pts[base + 2] = prox;
      }

      // 3. Batched edges using squared distances (3 neutral alpha buckets + 1 emerald bucket)
      ctx.lineWidth = 1 * dpr;
      const linkDist = Math.max(w, h) * 0.19;
      const linkDistSq = linkDist * linkDist;

      // Batch 0: faint neutral, Batch 1: medium neutral, Batch 2: bright emerald
      const b0: number[] = [];
      const b1: number[] = [];
      const b2: number[] = [];

      for (let i = 0; i < NODE_COUNT; i++) {
        const bi = i * 3;
        const ix = pts[bi]!;
        const iy = pts[bi + 1]!;
        const ip = pts[bi + 2]!;
        for (let j = i + 1; j < NODE_COUNT; j++) {
          const bj = j * 3;
          const jx = pts[bj]!;
          const jy = pts[bj + 1]!;
          const dx = ix - jx;
          const dy = iy - jy;
          const dSq = dx * dx + dy * dy;
          if (dSq < linkDistSq) {
            const prox = ip > pts[bj + 2]! ? ip : pts[bj + 2]!;
            if (prox > 0.35) {
              b2.push(ix, iy, jx, jy);
            } else if (dSq < linkDistSq * 0.38) {
              b1.push(ix, iy, jx, jy);
            } else {
              b0.push(ix, iy, jx, jy);
            }
          }
        }
      }

      if (b0.length > 0) {
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.04)';
        ctx.beginPath();
        for (let k = 0; k < b0.length; k += 4) {
          ctx.moveTo(b0[k]!, b0[k + 1]!);
          ctx.lineTo(b0[k + 2]!, b0[k + 3]!);
        }
        ctx.stroke();
      }
      if (b1.length > 0) {
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)';
        ctx.beginPath();
        for (let k = 0; k < b1.length; k += 4) {
          ctx.moveTo(b1[k]!, b1[k + 1]!);
          ctx.lineTo(b1[k + 2]!, b1[k + 3]!);
        }
        ctx.stroke();
      }
      if (b2.length > 0) {
        ctx.strokeStyle = dark ? 'rgba(16,185,129,0.145)' : 'rgba(16,185,129,0.135)';
        ctx.beginPath();
        for (let k = 0; k < b2.length; k += 4) {
          ctx.moveTo(b2[k]!, b2[k + 1]!);
          ctx.lineTo(b2[k + 2]!, b2[k + 3]!);
        }
        ctx.stroke();
      }

      // 4. Micro-nodes illuminated near cursor (batched by neutral vs emerald)
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)';
      ctx.beginPath();
      for (let i = 0; i < NODE_COUNT; i++) {
        const base = i * 3;
        const p = pts[base + 2]!;
        if (p <= 0.45) {
          const x = pts[base]!;
          const y = pts[base + 1]!;
          const r = (1.3 + p * 1.1) * dpr;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
      }
      ctx.fill();

      ctx.fillStyle = dark ? 'rgba(16,185,129,0.44)' : 'rgba(4,120,87,0.38)';
      ctx.beginPath();
      for (let i = 0; i < NODE_COUNT; i++) {
        const base = i * 3;
        const p = pts[base + 2]!;
        if (p > 0.45) {
          const x = pts[base]!;
          const y = pts[base + 1]!;
          const r = (1.3 + p * 1.1) * dpr;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      if (reducedMotion || isHidden) {
        rafId = null;
        return;
      }

      const isIdle = now - lastPointerMoveAt > IDLE_THRESHOLD_MS;
      const minInterval = isIdle ? IDLE_FRAME_INTERVAL_MS : 0;
      const elapsed = lastDrawAt > 0 ? now - lastDrawAt : 16.67;

      if (elapsed >= minInterval) {
        const dtScale = Math.min(2.5, Math.max(0.5, elapsed / 16.67));
        drawFrame(true, dtScale);
        lastDrawAt = now;
      }

      rafId = requestAnimationFrame(tick);
    };

    const startLoopIfAllowed = () => {
      if (reducedMotion || isHidden) return;
      if (rafId === null) {
        lastDrawAt = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    triggerStaticRedrawRef.current = () => {
      cachedGrad = null;
      if (reducedMotion) {
        drawFrame(false, 1);
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        stopLoop();
        drawFrame(false, 1);
      } else {
        startLoopIfAllowed();
      }
    };

    const handleVisibilityChange = () => {
      isHidden = document.hidden;
      if (isHidden) {
        stopLoop();
      } else if (!reducedMotion) {
        startLoopIfAllowed();
      }
    };

    const handleResize = () => {
      syncCanvasSize();
      cachedGrad = null;
      if (reducedMotion) {
        drawFrame(false, 1);
      }
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        syncCanvasSize(rect.width, rect.height);
        cachedGrad = null;
        if (reducedMotion) {
          drawFrame(false, 1);
        }
      });
      resizeObserver.observe(canvas);
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    motionQuery.addEventListener('change', handleMotionChange);

    if (reducedMotion) {
      drawFrame(false, 1);
    } else if (!isHidden) {
      startLoopIfAllowed();
    }

    return () => {
      triggerStaticRedrawRef.current = null;
      stopLoop();
      resizeObserver?.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 size-full"
    />
  );
}
