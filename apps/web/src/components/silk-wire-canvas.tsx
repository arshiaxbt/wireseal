'use client';

import * as React from 'react';
import { useWireseal } from './app-providers';

interface SilkNode {
  readonly bx: number;
  readonly by: number;
  readonly sp: number;
  readonly ph: number;
}

const SILK_NODES: readonly SilkNode[] = Array.from({ length: 24 }, (_, i) => ({
  bx: ((i * 0.173 + 0.05) % 0.92) + 0.04,
  by: ((i * 0.291 + 0.07) % 0.86) + 0.07,
  sp: 0.28 + (i % 5) * 0.12,
  ph: i * 1.17,
}));

/**
 * Persistent 60fps Mouse-Reactive Silk-Wire Constellation + Soft Cursor Light Field.
 * Mounted once in AppShell so switching models or routes NEVER resets mouse tracking.
 * Zero React re-renders per frame; honors prefers-reduced-motion cleanly.
 */
export function SilkWireCanvas() {
  const { theme } = useWireseal();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const themeRef = React.useRef(theme);

  React.useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;

    let mx = 0.55;
    let my = 0.42;
    let tx = 0.55;
    let ty = 0.42;
    let t = 0;
    let rafId: number | null = null;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      tx = (e.clientX - rect.left) / rect.width;
      ty = (e.clientY - rect.top) / rect.height;
    };

    const drawFrame = (animate: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nw = Math.max(1, Math.floor(canvas.offsetWidth * dpr));
      const nh = Math.max(1, Math.floor(canvas.offsetHeight * dpr));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }

      const w = canvas.width;
      const h = canvas.height;
      if (animate) {
        t += 0.0085;
        mx += (tx - mx) * 0.055;
        my += (ty - my) * 0.055;
      }

      ctx.clearRect(0, 0, w, h);
      const dark = themeRef.current === 'dark';

      // 1. Soft cursor-following silver/emerald atmospheric field
      const rad = Math.max(w, h) * 0.42;
      const g = ctx.createRadialGradient(mx * w, my * h, 0, mx * w, my * h, rad);
      g.addColorStop(0, dark ? 'rgba(255,255,255,0.065)' : 'rgba(15,23,42,0.05)');
      g.addColorStop(0.45, dark ? 'rgba(16,185,129,0.032)' : 'rgba(16,185,129,0.035)');
      g.addColorStop(1, 'transparent');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // 2. Reactive silk-wire constellation bending subtly around cursor
      const reach = Math.max(w, h) * 0.24;
      const pts: Array<[number, number, number]> = SILK_NODES.map((n) => {
        let x = (n.bx + Math.sin(t * n.sp + n.ph) * 0.026) * w;
        let y = (n.by + Math.cos(t * n.sp * 0.85 + n.ph) * 0.028) * h;
        const dx = x - mx * w;
        const dy = y - my * h;
        const d = Math.hypot(dx, dy);
        if (animate && d < reach && d > 1) {
          const push = (1 - d / reach) * 26 * dpr;
          x += (dx / d) * push;
          y += (dy / d) * push;
        }
        return [x, y, d < reach ? 1 - d / reach : 0];
      });

      ctx.lineWidth = 1 * dpr;
      const linkDist = Math.max(w, h) * 0.19;
      for (let i = 0; i < pts.length; i++) {
        const pi = pts[i]!;
        for (let j = i + 1; j < pts.length; j++) {
          const pj = pts[j]!;
          const d = Math.hypot(pi[0] - pj[0], pi[1] - pj[1]);
          if (d < linkDist) {
            const prox = Math.max(pi[2], pj[2]);
            const alpha = (1 - d / linkDist) * ((dark ? 0.095 : 0.085) + prox * 0.11);
            ctx.strokeStyle =
              prox > 0.35
                ? `rgba(16,185,129,${(alpha * 0.85).toFixed(3)})`
                : dark
                  ? `rgba(255,255,255,${alpha.toFixed(3)})`
                  : `rgba(15,23,42,${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(pi[0], pi[1]);
            ctx.lineTo(pj[0], pj[1]);
            ctx.stroke();
          }
        }
      }

      // 3. Micro-nodes illuminated near cursor
      for (const p of pts) {
        const a = (dark ? 0.16 : 0.14) + p[2] * 0.38;
        ctx.beginPath();
        ctx.arc(p[0], p[1], (1.3 + p[2] * 1.1) * dpr, 0, Math.PI * 2);
        ctx.fillStyle =
          p[2] > 0.45
            ? `rgba(16,185,129,${a.toFixed(3)})`
            : dark
              ? `rgba(255,255,255,${a.toFixed(3)})`
              : `rgba(15,23,42,${a.toFixed(3)})`;
        ctx.fill();
      }
    };

    const tick = () => {
      if (reducedMotion) {
        rafId = null;
        return;
      }
      drawFrame(true);
      rafId = requestAnimationFrame(tick);
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        drawFrame(false);
      } else if (rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleResize = () => {
      if (reducedMotion) {
        drawFrame(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('resize', handleResize);
    motionQuery.addEventListener('change', handleMotionChange);

    if (reducedMotion) {
      drawFrame(false);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, []);

  // Re-render static reduced-motion frame when theme toggles
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.dispatchEvent(new Event('resize'));
    }
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 size-full"
    />
  );
}
