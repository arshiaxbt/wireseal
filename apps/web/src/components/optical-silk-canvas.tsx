'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useWiresealTheme } from './app-providers';

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform vec2 u_res;
uniform vec2 u_mouse;
uniform vec2 u_ribbon;
uniform float u_catch;
uniform float u_time;
uniform float u_dark;
uniform float u_seed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 asp = vec2(u_res.x / max(1.0, u_res.y), 1.0);
  vec2 p = (v_uv - 0.5) * asp;
  vec2 m = (u_mouse - 0.5) * asp;
  float t = u_time * 0.16 + u_seed * 0.5;

  vec2 slow = (v_uv - u_ribbon) * asp;
  vec2 fast = p - m;
  float catchLight = u_catch * exp(-dot(fast, fast) * 4.0);
  float pull = u_catch * exp(-dot(slow, slow) * 1.35);
  float fold = sin(p.x * 1.15 - p.y * 2.1 + t) * 0.65
             + cos(p.x * 0.55 + p.y * 1.1 - t * 0.5) * 0.35 - pull * slow.y * 0.65;
  float ridge = cos(p.x * 0.95 + p.y * 1.7 - t * 0.65) * 0.6
              + sin(p.y * 2.0 + t * 0.4) * 0.4 + catchLight * fast.y;
  float ribbon = exp(-fold * fold * 7.0);
  float thread = exp(-fold * fold * 130.0);
  float rim = exp(-ridge * ridge * 11.0);
  float silver = rim * 0.048 + catchLight * (0.095 + 0.14 * rim);

  vec3 dark = vec3(5.0, 6.0, 8.0) / 255.0
            + vec3(0.035, 0.55, 0.40) * (ribbon * 0.21 + thread * 0.12 + pull * 0.12)
            + vec3(0.92, 0.95, 1.0) * silver;
  vec3 pearl = vec3(0.988, 0.99, 0.995)
             - vec3(0.12, 0.11, 0.09) * (rim + ribbon * 0.42)
             - vec3(0.12, 0.033, 0.06) * (thread * 0.45 + pull)
             + vec3(0.11) * catchLight;

  vec3 col = mix(pearl, dark, u_dark);
  col += (hash(mod(gl_FragCoord.xy, 128.0)) - 0.5) * 0.008;
  gl_FragColor = vec4(col, 1.0);
}
`;

function silkContext(canvas: HTMLCanvasElement): WebGLRenderingContext | null {
  if (typeof ResizeObserver !== 'function' || typeof window.matchMedia !== 'function') return null;
  try {
    return canvas.getContext('webgl', {
      antialias: false,
      alpha: false,
      powerPreference: 'low-power',
    });
  } catch {
    // Browsers can deny graphics access by throwing instead of returning null.
    return null;
  }
}

export interface OpticalSilkCanvasProps {
  readonly seed?: number;
  readonly className?: string;
}

/**
 * Pure obsidian / porcelain GPU WebGL optical silk ribbon for Wireseal's A3 Precision Strip.
 * - Zero forced layouts per frame (ResizeObserver-cached dimensions)
 * - Smooth pointer-reactive specular catch
 * - Pauses RAF completely when tab is hidden or under `prefers-reduced-motion`
 * - Graceful CSS fallback when WebGL is unavailable
 */
export function OpticalSilkCanvas({ seed = 1.1, className }: OpticalSilkCanvasProps) {
  const { theme } = useWiresealTheme();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const themeRef = React.useRef(theme);
  const seedRef = React.useRef(seed);
  const redrawStaticRef = React.useRef<(() => void) | null>(null);
  const [fallback, setFallback] = React.useState(false);

  React.useEffect(() => {
    themeRef.current = theme;
    redrawStaticRef.current?.();
  }, [theme]);

  React.useEffect(() => {
    seedRef.current = seed;
    redrawStaticRef.current?.();
  }, [seed]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || fallback) return;

    const gl = silkContext(canvas);
    if (!gl) {
      setFallback(true);
      return;
    }

    const compile = (type: number, source: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      setFallback(true);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      setFallback(true);
      return;
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      setFallback(true);
      return;
    }

    const buf = gl.createBuffer();
    if (!buf) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      setFallback(true);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uMouse = gl.getUniformLocation(prog, 'u_mouse');
    const uRibbon = gl.getUniformLocation(prog, 'u_ribbon');
    const uCatch = gl.getUniformLocation(prog, 'u_catch');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uDark = gl.getUniformLocation(prog, 'u_dark');
    const uSeed = gl.getUniformLocation(prog, 'u_seed');

    let cssW = Math.max(1, canvas.clientWidth || 960);
    let cssH = Math.max(1, canvas.clientHeight || 116);
    const syncSize = (w?: number, h?: number) => {
      cssW = Math.max(1, w ?? canvas.clientWidth ?? 960);
      cssH = Math.max(1, h ?? canvas.clientHeight ?? 116);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const pw = Math.max(1, Math.floor(cssW * dpr));
      const ph = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
    };
    syncSize();

    let cachedRect: DOMRect | null = null;
    const invalidateRect = () => {
      cachedRect = null;
    };
    const measureRect = () => {
      if (!cachedRect) cachedRect = canvas.getBoundingClientRect();
      return cachedRect;
    };

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        invalidateRect();
        syncSize(entry.contentRect.width, entry.contentRect.height);
        redrawStaticRef.current?.();
      }
    });
    ro.observe(canvas);

    let mx = 0.65;
    let my = 0.35;
    let smX = 0.65;
    let smY = 0.35;
    let ribbonX = mx;
    let ribbonY = my;
    let intensity = 0;
    let hovered = false;
    let curSeed = seedRef.current;

    // Cache rect on pointerenter/resize/scroll so pointermove stays layout-free.
    const strip = canvas.parentElement ?? canvas;
    const onPointerEnter = () => {
      if (hidden || reduced || !inViewport) return;
      cachedRect = canvas.getBoundingClientRect();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (hidden || reduced || !inViewport) return;
      const rect = measureRect();
      hovered =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom &&
        rect.width > 0 &&
        rect.height > 0;
      if (!hovered) return;
      mx = (e.clientX - rect.left) / rect.width;
      my = (e.clientY - rect.top) / rect.height;
    };
    const onPointerLeave = () => {
      hovered = false;
    };

    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionMq.matches;
    let hidden = document.hidden;
    let disposed = false;
    let inViewport = true;
    let rafId: number | null = null;
    let lastTime = 0;
    let elapsed = 0.8;

    const draw = (tSec: number) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform2f(uMouse, smX, 1.0 - smY);
      gl.uniform2f(uRibbon, ribbonX, 1.0 - ribbonY);
      gl.uniform1f(uCatch, intensity);
      gl.uniform1f(uTime, tSec);
      gl.uniform1f(uDark, themeRef.current === 'dark' ? 1.0 : 0.0);
      gl.uniform1f(uSeed, curSeed);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    redrawStaticRef.current = () => {
      if (reduced && inViewport && !hidden) {
        curSeed = seedRef.current;
        draw(elapsed);
      }
    };

    const tick = (now: number) => {
      if (disposed || hidden || reduced || !inViewport) {
        rafId = null;
        return;
      }
      const dtSeconds = Math.min(0.05, Math.max(0, (now - lastTime) * 0.001));
      lastTime = now;
      elapsed += dtSeconds;
      const glide = 1 - Math.exp(-3.71 * dtSeconds);
      const flash = 1 - Math.exp(-15 * dtSeconds);
      smX += (mx - smX) * flash;
      smY += (my - smY) * flash;
      ribbonX += (mx - ribbonX) * glide;
      ribbonY += (my - ribbonY) * glide;
      intensity += ((hovered ? 1 : 0) - intensity) * (hovered ? flash : glide);
      curSeed += (seedRef.current - curSeed) * glide;
      draw(elapsed);
      rafId = window.requestAnimationFrame(tick);
    };

    const syncPlayback = () => {
      if (disposed) return;
      if (hidden || !inViewport || reduced) {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = null;
        hovered = false;
        intensity = 0;
        redrawStaticRef.current?.();
      } else if (rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            inViewport = entry?.isIntersecting ?? true;
            syncPlayback();
          });
    io?.observe(canvas);
    const onVisChange = () => {
      hidden = document.hidden;
      syncPlayback();
    };
    const onMotionChange = (ev: MediaQueryListEvent) => {
      reduced = ev.matches;
      syncPlayback();
    };

    const onContextLost = () => setFallback(true);
    canvas.addEventListener('webglcontextlost', onContextLost);
    strip.addEventListener('pointerenter', onPointerEnter, { passive: true });
    strip.addEventListener('pointermove', onPointerMove, { passive: true });
    strip.addEventListener('pointerleave', onPointerLeave);
    strip.addEventListener('pointercancel', onPointerLeave);
    window.addEventListener('scroll', invalidateRect, { passive: true, capture: true });
    window.addEventListener('resize', invalidateRect, { passive: true });
    document.addEventListener('visibilitychange', onVisChange);
    motionMq.addEventListener?.('change', onMotionChange);
    syncPlayback();

    return () => {
      disposed = true;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      redrawStaticRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      io?.disconnect();
      ro.disconnect();
      strip.removeEventListener('pointerenter', onPointerEnter);
      strip.removeEventListener('pointermove', onPointerMove);
      strip.removeEventListener('pointerleave', onPointerLeave);
      strip.removeEventListener('pointercancel', onPointerLeave);
      window.removeEventListener('scroll', invalidateRect, { capture: true });
      window.removeEventListener('resize', invalidateRect);
      document.removeEventListener('visibilitychange', onVisChange);
      motionMq.removeEventListener?.('change', onMotionChange);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [fallback]);

  if (fallback) {
    return (
      <div
        aria-hidden="true"
        className={className}
        style={{
          background:
            theme === 'dark'
              ? 'radial-gradient(ellipse 70% 120% at 62% 20%, rgba(16,185,129,0.16), transparent 65%), #050608'
              : 'radial-gradient(ellipse 70% 120% at 62% 20%, rgba(5,150,105,0.08), transparent 65%), #fcfcfd',
        }}
      />
    );
  }

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
