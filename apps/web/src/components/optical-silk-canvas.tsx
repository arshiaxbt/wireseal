'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useWireseal } from './app-providers';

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

  float d1 = sin(p.x * 1.15 - p.y * 2.1 + t) * 0.65 + cos(p.x * 0.55 + p.y * 1.1 - t * 0.5) * 0.35;
  float d2 = cos(p.x * 0.95 + p.y * 1.7 - t * 0.65) * 0.6 + sin(p.y * 2.0 + t * 0.4) * 0.4;
  float ribbon = exp(-pow(d1 * 2.6, 2.0));
  float rim = exp(-pow(d2 * 3.1, 2.0));

  float cursorCatch = exp(-length(p - m) * 2.2);
  float specLine = smoothstep(0.74, 1.0, ribbon) * 0.36;

  vec3 darkBg  = vec3(0.022, 0.024, 0.028);
  vec3 lightBg = vec3(0.988, 0.989, 0.991);
  vec3 emCore  = vec3(0.035, 0.55, 0.40);
  vec3 emSpec  = vec3(0.28, 0.85, 0.65);
  vec3 silver  = vec3(0.92, 0.94, 0.98);

  vec3 cDark  = darkBg  + emCore * ribbon * 0.22 + emSpec * specLine * 0.20 + silver * (rim * 0.032 + cursorCatch * 0.06);
  vec3 cLight = lightBg + (emCore - lightBg) * ribbon * 0.085 + (emSpec - lightBg) * specLine * 0.065;

  vec3 col = mix(cLight, cDark, u_dark);
  col += (hash(gl_FragCoord.xy + fract(u_time)) - 0.5) * 0.008;
  gl_FragColor = vec4(col, 1.0);
}
`;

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
  const { theme } = useWireseal();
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
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      antialias: true,
      alpha: false,
      powerPreference: 'low-power',
    });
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

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        syncSize(entry.contentRect.width, entry.contentRect.height);
        if (reduced) {
          draw(0.8);
        }
      }
    });
    ro.observe(canvas);

    let mx = 0.65;
    let my = 0.35;
    let smX = 0.65;
    let smY = 0.35;
    let curSeed = seedRef.current;

    const onPointerMove = (e: PointerEvent) => {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      mx = e.clientX / vw;
      my = e.clientY / vh;
    };

    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionMq.matches;
    let hidden = document.hidden;
    let inViewport = true;
    let rafId: number | null = null;
    const t0 = performance.now();

    const draw = (tSec: number) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform2f(uMouse, smX, 1.0 - smY);
      gl.uniform1f(uTime, tSec);
      gl.uniform1f(uDark, themeRef.current === 'dark' ? 1.0 : 0.0);
      gl.uniform1f(uSeed, curSeed);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    redrawStaticRef.current = () => {
      if (reduced || !inViewport) {
        curSeed = seedRef.current;
        draw(0.8);
      }
    };

    const tick = (now: number) => {
      if (hidden || reduced || !inViewport) {
        rafId = null;
        return;
      }
      smX += (mx - smX) * 0.065;
      smY += (my - smY) * 0.065;
      curSeed += (seedRef.current - curSeed) * 0.06;
      draw((now - t0) * 0.001);
      rafId = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (reduced) {
        draw(0.8);
        return;
      }
      if (!hidden && inViewport && rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const visible = entries[0]?.isIntersecting ?? true;
          if (visible !== inViewport) {
            inViewport = visible;
            if (!inViewport && rafId !== null) {
              window.cancelAnimationFrame(rafId);
              rafId = null;
            } else if (inViewport) {
              start();
            }
          }
        },
        { threshold: 0.01 },
      );
      io.observe(canvas);
    }

    const onVisChange = () => {
      hidden = document.hidden;
      if (hidden && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      } else {
        start();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      reduced = ev.matches;
      if (reduced && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        draw(0.8);
      } else {
        start();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisChange);
    motionMq.addEventListener('change', onMotionChange);
    start();

    return () => {
      redrawStaticRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      io?.disconnect();
      ro.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisChange);
      motionMq.removeEventListener('change', onMotionChange);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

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
