'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Monitor, Moon, Star, Sun } from 'lucide-react';
import type { LandingFlagship } from '@/lib/landing-flagships';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import { trackFunnelEvent } from '@/lib/analytics';
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { feedModelId, readLiveModelFeed } from '@/lib/live-model-feed';
import { WiresealLogo } from './wireseal-logo';
import { useWireseal } from './app-providers';
import { formatMessage, LOCALE_META, SUPPORTED_LOCALES } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import './landing-lusion-flow.css';

interface PolySeg {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly start: number;
  readonly len: number;
}

interface PolyInfo {
  readonly segs: readonly PolySeg[];
  readonly total: number;
}

interface OrbitalModality {
  readonly ring: number;
  readonly labelKey:
    | 'modalityLlm'
    | 'modalityDecision'
    | 'modalityImage'
    | 'modalityAudio'
    | 'modality3d'
    | 'modalityRag';
  readonly tone: 'silver' | 'emerald';
  readonly href: string;
}

const ORBITAL_MODALITIES: readonly OrbitalModality[] = [
  { ring: 0, labelKey: 'modalityLlm', tone: 'silver', href: '/models' },
  { ring: 1, labelKey: 'modalityDecision', tone: 'emerald', href: '/models?tab=decision' },
  { ring: 2, labelKey: 'modalityImage', tone: 'silver', href: '/models?tab=image' },
  { ring: 3, labelKey: 'modalityAudio', tone: 'emerald', href: '/models?tab=audio' },
  { ring: 4, labelKey: 'modality3d', tone: 'silver', href: '/models?tab=3d-video' },
  { ring: 5, labelKey: 'modalityRag', tone: 'emerald', href: '/models?tab=rag-ocr' },
] as const;

const HOME_GUIDE_LINKS: readonly {
  readonly href: string;
  readonly key:
    | 'guideSetup'
    | 'guideFreeApi'
    | 'guideProviders'
    | 'guideCompare'
    | 'guideDevelopers'
    | 'pricingLabel';
}[] = [
  { href: '/guides', key: 'guideSetup' },
  { href: '/free-ai-api', key: 'guideFreeApi' },
  { href: '/providers', key: 'guideProviders' },
  { href: '/compare', key: 'guideCompare' },
  { href: '/developers', key: 'guideDevelopers' },
  { href: '/pricing', key: 'pricingLabel' },
];

interface LandingProps {
  readonly flagshipCandidates: readonly LandingFlagship[];
}

export function FlagshipLinks({ flagshipCandidates }: LandingProps) {
  const { locale, t } = useI18n();
  const list = React.useRef<HTMLUListElement>(null);
  const [liveIds, setLiveIds] = React.useState<ReadonlySet<string> | null>(null);

  React.useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { response, rawResponseBody } = await fetchBoundedText(
          fetch, '/api/models?flagship=true&view=availability',
          { signal: controller.signal }, { timeoutMs: 6_000, maxBytes: 256 * 1024 },
        );
        if (!response.ok || controller.signal.aborted) return;
        const feed = readLiveModelFeed(JSON.parse(rawResponseBody));
        if (!feed) return;
        const ids = new Set<string>();
        for (const entry of feed.models) {
          const id = feedModelId(entry);
          if (id && entry.liveAvailable && entry.verificationState !== 'offline' &&
              entry.healthState !== 'pruned' && entry.healthyRoutes !== 0) ids.add(id);
        }
        setLiveIds(ids);
      } catch {
        // Retain the catalog snapshot when live telemetry is unavailable.
      }
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              if (!entry?.isIntersecting) return;
              observer?.disconnect();
              void refresh();
            },
            { rootMargin: '600px' },
          );
    if (observer && list.current) observer.observe(list.current);
    else void refresh();
    return () => {
      observer?.disconnect();
      controller.abort();
    };
  }, []);

  const models = flagshipCandidates
    .filter((model) => !liveIds || liveIds.has(model.id))
    .slice(0, 5);
  return (
    <ul ref={list} className="space-y-1 text-secondary-foreground">
      {models.length === 0 && (
        <li>
          <Link
            href={localizePath('/models', locale)}
            prefetch={false}
            className="inline-flex min-h-6 items-center hover:text-foreground"
          >
            {t.landing.openModels}
          </Link>
        </li>
      )}
      {models.map((model) => (
        <li key={model.id}>
          <Link
            href={model.href}
            prefetch={false}
            className="inline-flex min-h-6 items-center hover:text-foreground"
          >
            <bdi dir="ltr">{model.name}</bdi>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const N = 1860;
const LANE_COUNT = 7;
const TRAIL_LEN = 4;
const RING_RADII = [0.27, 0.43, 0.59, 0.75, 0.91, 1.08] as const;
const RING_SPEEDS = [0.36, -0.27, 0.22, -0.175, 0.14, -0.115] as const;
const RING_EMERALD = [false, true, false, true, false, true] as const;
const LABEL_ANGLES = [-1.52, -0.58, 0.22, 1.08, 2.18, -2.35] as const;
const MOBILE_LABEL_ANGLES = [-1.78, -0.82, 0.42, 1.32, 2.3, -2.6] as const;
const FAILING_ORDER = [2, 4, 1, 3] as const;
const CHAPTER_CENTERS = [0.0, 1 / 3, 2 / 3, 1.0] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const REQUIRED_CANVAS_2D_METHODS = [
  'arc',
  'beginPath',
  'closePath',
  'createRadialGradient',
  'drawImage',
  'fill',
  'fillRect',
  'fillText',
  'lineTo',
  'moveTo',
  'restore',
  'save',
  'setTransform',
  'stroke',
] as const;

export function hasFullCanvas2D(ctx: unknown): ctx is CanvasRenderingContext2D {
  if (!ctx || typeof ctx !== 'object') return false;
  const record = ctx as Record<string, unknown>;
  return REQUIRED_CANVAS_2D_METHODS.every((method) => typeof record[method] === 'function');
}

export function getSafeCanvas2DContext(
  canvas: Pick<HTMLCanvasElement, 'getContext'>,
  options?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | null {
  try {
    if (typeof canvas.getContext !== 'function') return null;
    const ctx = options ? canvas.getContext('2d', options) : canvas.getContext('2d');
    return hasFullCanvas2D(ctx) ? ctx : null;
  } catch {
    return null;
  }
}

export function createPinpointSprite(
  coreRgb: string,
  midRgb: string,
  outerRgb: string,
  size: number,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  let g: CanvasRenderingContext2D | null = null;
  try {
    g = typeof c.getContext === 'function' ? c.getContext('2d') : null;
  } catch {
    return c;
  }
  if (
    !g ||
    typeof g.createRadialGradient !== 'function' ||
    typeof g.fillRect !== 'function'
  ) {
    return c;
  }
  const half = size * 0.5;
  try {
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    if (!grad || typeof grad.addColorStop !== 'function') return c;
    grad.addColorStop(0.0, `rgba(${coreRgb}, 1)`);
    grad.addColorStop(0.16, `rgba(${coreRgb}, 0.92)`);
    grad.addColorStop(0.32, `rgba(${midRgb}, 0.32)`);
    grad.addColorStop(0.62, `rgba(${outerRgb}, 0.08)`);
    grad.addColorStop(1.0, `rgba(${outerRgb}, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  } catch {
    return c;
  }
  return c;
}

function makeSoftGlowSprite(
  stops: readonly (readonly [number, string])[],
  size = 128,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  let g: CanvasRenderingContext2D | null = null;
  try {
    g = typeof c.getContext === 'function' ? c.getContext('2d') : null;
  } catch {
    return null;
  }
  if (!g || typeof g.createRadialGradient !== 'function' || typeof g.fillRect !== 'function') {
    return null;
  }
  const half = size * 0.5;
  try {
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    if (!grad || typeof grad.addColorStop !== 'function') return null;
    for (const [offset, color] of stops) {
      grad.addColorStop(offset, color);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  } catch {
    return null;
  }
  return c;
}

function setAttrIfChanged(el: Element | null | undefined, name: string, value: string): void {
  if (el && el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

function buildTopBracketPolygon(): readonly (readonly [number, number])[] {
  const pts: [number, number][] = [];
  const arcSteps = 7;
  for (let i = 0; i <= arcSteps; i++) {
    const a = Math.PI + (Math.PI * 0.5 * i) / arcSteps;
    pts.push([18 + Math.cos(a) * 6, 18 + Math.sin(a) * 6]);
  }
  pts.push([44, 12]);
  pts.push([36.5, 20.5]);
  pts.push([20.5, 20.5]);
  pts.push([20.5, 34.5]);
  pts.push([12, 43]);
  return pts;
}

const TOP_BRACKET_POLY = buildTopBracketPolygon();
const BOT_BRACKET_POLY: readonly (readonly [number, number])[] = TOP_BRACKET_POLY.map(
  ([x, y]) => [64 - x, 64 - y] as const,
);

function pointInPoly(
  px: number,
  py: number,
  poly: readonly (readonly [number, number])[],
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i];
    const pj = poly[j];
    if (!pi || !pj) continue;
    const xi = pi[0];
    const yi = pi[1];
    const xj = pj[0];
    const yj = pj[1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function computePolyLengths(poly: readonly (readonly [number, number])[]): PolyInfo {
  const segs: PolySeg[] = [];
  let total = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], start: total, len });
    total += len;
  }
  return { segs, total };
}

function samplePolyPerimeter(polyInfo: PolyInfo, t: number): readonly [number, number] {
  const dist = (t % 1) * polyInfo.total;
  const { segs } = polyInfo;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!s) continue;
    if (dist <= s.start + s.len || i === segs.length - 1) {
      const local = s.len > 0 ? (dist - s.start) / s.len : 0;
      return [s.ax + (s.bx - s.ax) * local, s.ay + (s.by - s.ay) * local];
    }
  }
  const first = segs[0];
  return first ? [first.ax, first.ay] : [32, 32];
}

const TOP_POLY_INFO = computePolyLengths(TOP_BRACKET_POLY);
const BOT_POLY_INFO = computePolyLengths(BOT_BRACKET_POLY);

function toSealSpace(x: number, y: number): readonly [number, number] {
  return [(x - 32) / 21.0, (y - 32) / 21.0];
}

function computeMorphWeights(
  s: number,
  centers: readonly [number, number, number, number] = [0, 0.333, 0.666, 1.0],
): readonly [number, number, number, number] {
  const c0 = centers[0];
  const c1 = centers[1];
  const c2 = centers[2];
  const c3 = centers[3];
  const t01 = smoothstep(lerp(c0, c1, 0.32), lerp(c0, c1, 0.86), s);
  const t12 = smoothstep(lerp(c1, c2, 0.34), lerp(c1, c2, 0.84), s);
  const t23 = smoothstep(lerp(c2, c3, 0.28), lerp(c2, c3, 0.78), s);
  return [1 - t01, t01 * (1 - t12), t12 * (1 - t23), t23];
}

export function getFailoverState(timeSec: number) {
  const cycle = timeSec / 5.2;
  const phase = cycle % 1;
  const failedLane = FAILING_ORDER[Math.floor(cycle) % FAILING_ORDER.length] ?? 2;
  const altLane = failedLane + 2;
  // Leave both ends completely neutral so the next failure can move lanes invisibly.
  const fade = 1 - smoothstep(0.78, 0.94, phase);
  const strength = smoothstep(0.14, 0.2, phase) * fade;
  const compression = strength * (1 - smoothstep(0.28, 0.44, phase));
  const detour = smoothstep(0.29, 0.46, phase) * fade;
  const recovery = smoothstep(0.46, 0.78, phase);
  return { failedLane, altLane, strength, compression, detour, recovery };
}

function highwayLaneY(laneIndex: number, xNorm: number, timeSec: number): number {
  const laneSpacing = 0.138;
  const base = (laneIndex - (LANE_COUNT - 1) * 0.5) * laneSpacing;
  const wave1 = Math.sin(xNorm * 2.05 - timeSec * 0.72 + laneIndex * 0.36) * 0.052;
  const wave2 = Math.cos(xNorm * 1.05 + timeSec * 0.40 - laneIndex * 0.24) * 0.022;
  return base + wave1 + wave2;
}

function project3D(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  scale: number,
): { readonly sx: number; readonly sy: number; readonly persp: number } {
  const fov = 3.25;
  const persp = fov / (fov - z * 0.78);
  return {
    sx: cx + x * scale * persp,
    sy: cy + y * scale * persp,
    persp,
  };
}

function rotate3D(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
): readonly [number, number, number] {
  let x1 = x;
  let y1 = y;
  if (rz !== 0) {
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    x1 = x * cz - y * sz;
    y1 = x * sz + y * cz;
  }
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x2 = x1 * cy + z * sy;
  const z2 = -x1 * sy + z * cy;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y3 = y1 * cx - z2 * sx;
  const z3 = y1 * sx + z2 * cx;
  return [x2, y3, z3];
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function setControlHidden(element: HTMLElement | null, hidden: boolean) {
  if (!element || element.dataset.hidden === String(hidden)) return;
  element.dataset.hidden = String(hidden);
  element.inert = hidden;
}

export function LandingLusionFlow({ flagshipCandidates }: LandingProps) {
  const router = useRouter();
  const { theme, themePreference, cycleTheme, openKeyModal, githubRepoUrl } = useWireseal();
  const { locale, isRtl, setLocale, t } = useI18n();

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const scrollCueRef = React.useRef<HTMLButtonElement | null>(null);
  const overviewRef = React.useRef<HTMLElement | null>(null);
  const topbarRef = React.useRef<HTMLElement | null>(null);
  const chapterRailRef = React.useRef<HTMLElement | null>(null);
  const chapterRefs = React.useRef<(HTMLElement | null)[]>([null, null, null, null]);
  const chapterInnerRefs = React.useRef<(HTMLDivElement | null)[]>([null, null, null, null]);
  const railDotRefs = React.useRef<(HTMLButtonElement | null)[]>([null, null, null, null]);
  const orbitLabelRefs = React.useRef<(HTMLAnchorElement | null)[]>([
    null,
    null,
    null,
    null,
    null,
    null,
  ]);

  const themeSyncRef = React.useRef<((nextDark: boolean) => void) | null>(null);
  const initialThemeRef = React.useRef<'dark' | 'light'>(theme);
  useIsomorphicLayoutEffect(() => {
    initialThemeRef.current = theme;
  }, [theme]);

  // Backward-compat redirect: /?tab=... or /?model=... or /?compare=... -> /models?...
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('tab') || params.has('model') || params.has('compare')) {
      router.replace(`${localizePath('/models', locale)}${window.location.search}${window.location.hash}`);
    }
  }, [router, locale]);

  // Synchronously snap canvas palette on theme change so radial View Transitions capture the new theme cleanly
  useIsomorphicLayoutEffect(() => {
    themeSyncRef.current?.(theme === 'dark');
  }, [theme]);

  // Main 1,860-particle Spring-Physics + Batched Silk Velocity Trail Canvas Engine
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = getSafeCanvas2DContext(canvas, { alpha: false });
    if (!ctx) return;

    let cancelledBeforeInit = false;
    let teardownEngine: (() => void) | null = null;
    let deferTimer: number | null = null;

    const initEngine = () => {
      if (cancelledBeforeInit) return;
      let disposed = false;
    const rand = mulberry32(20261222);

    const sprites = {
      darkSilver: createPinpointSprite('250, 252, 255', '192, 204, 226', '128, 144, 174', 24),
      darkEmerald: createPinpointSprite('146, 252, 212', '16, 185, 129', '5, 150, 105', 26),
      darkDim: createPinpointSprite('140, 148, 166', '86, 94, 110', '52, 58, 72', 20),
      lightSilver: createPinpointSprite('15, 18, 26', '62, 70, 88', '132, 142, 162', 22),
      lightEmerald: createPinpointSprite('4, 118, 84', '16, 185, 129', '52, 211, 153', 24),
      lightDim: createPinpointSprite('144, 152, 170', '174, 182, 198', '205, 210, 222', 20),
    };

    const px = new Float32Array(N);
    const py = new Float32Array(N);
    const pz = new Float32Array(N);
    const vx = new Float32Array(N);
    const vy = new Float32Array(N);
    const vz = new Float32Array(N);

    const txHist = new Float32Array(N * TRAIL_LEN);
    const tyHist = new Float32Array(N * TRAIL_LEN);
    const trailReady = new Uint8Array(N);

    const s0x = new Float32Array(N);
    const s0y = new Float32Array(N);
    const s0z = new Float32Array(N);
    const s0Role = new Uint8Array(N);

    const s1Lane = new Uint8Array(N);
    const s1Phase = new Float32Array(N);
    const s1Speed = new Float32Array(N);
    const s1JitterY = new Float32Array(N);
    const s1JitterZ = new Float32Array(N);

    const s2Ring = new Uint8Array(N);
    const s2Angle = new Float32Array(N);
    const s2RadialOff = new Float32Array(N);
    const s2ZOff = new Float32Array(N);

    const s3Angle = new Float32Array(N);
    const s3Radius = new Float32Array(N);
    const s3Speed = new Float32Array(N);
    const s3Z = new Float32Array(N);
    const s3Emerald = new Uint8Array(N);

    const pSize = new Float32Array(N);
    const pStiff = new Float32Array(N);
    const pDamp = new Float32Array(N);
    const pSeed = new Float32Array(N);
    const pEmWeight = new Float32Array(N);

    const diamondVerts: readonly (readonly [number, number])[] = [
      [0, -0.29],
      [0.29, 0],
      [0, 0.29],
      [-0.29, 0],
    ];

    for (let i = 0; i < N; i++) {
      pSeed[i] = rand() * Math.PI * 2;
      pStiff[i] = 21.0 + rand() * 13.0;
      pDamp[i] = 7.0 + rand() * 2.2;

      // STATE 0: Wireseal L5 Stepped Harness Seal
      if (i < 270) {
        s0Role[i] = 0;
        const isRim = i < 124;
        let lx = 0;
        let ly = 0;
        let lz = 0;
        if (isRim) {
          const edgeT = (i / 124) * 4;
          const edgeIdx = Math.floor(edgeT) % 4;
          const f = edgeT - Math.floor(edgeT);
          const va = diamondVerts[edgeIdx] ?? [0, -0.29];
          const vb = diamondVerts[(edgeIdx + 1) % 4] ?? [0.29, 0];
          lx = lerp(va[0], vb[0], f) + (rand() - 0.5) * 0.011;
          ly = lerp(va[1], vb[1], f) + (rand() - 0.5) * 0.011;
          lz = (rand() - 0.5) * 0.08;
        } else {
          const u = (rand() - 0.5) * 2;
          const v = (rand() - 0.5) * 2;
          lx = (u - v) * 0.145;
          ly = (u + v) * 0.145;
          const manhattan = Math.abs(lx) + Math.abs(ly);
          const peakZ = Math.max(0.02, 0.28 - manhattan * 0.92);
          lz = (rand() - 0.5) * 2 * peakZ;
        }
        s0x[i] = lx;
        s0y[i] = ly;
        s0z[i] = lz;
        pSize[i] = isRim ? 1.55 + rand() * 0.85 : 1.15 + rand() * 0.85;
      } else if (i < 1560) {
        const bIdx = i - 270;
        const isTop = bIdx < 645;
        const localIdx = isTop ? bIdx : bIdx - 645;
        const poly = isTop ? TOP_BRACKET_POLY : BOT_BRACKET_POLY;
        const info = isTop ? TOP_POLY_INFO : BOT_POLY_INFO;

        if (localIdx < 300) {
          s0Role[i] = 1;
          const t = (localIdx % 150) / 150 + (rand() - 0.5) * 0.003;
          const [bx, by] = samplePolyPerimeter(info, (t + 1) % 1);
          const [nx, ny] = toSealSpace(bx, by);
          s0x[i] = nx + (rand() - 0.5) * 0.007;
          s0y[i] = ny + (rand() - 0.5) * 0.007;
          s0z[i] =
            localIdx < 150 ? 0.15 + (rand() - 0.5) * 0.02 : -0.15 + (rand() - 0.5) * 0.02;
          pSize[i] = 1.4 + rand() * 0.75;
        } else {
          s0Role[i] = 2;
          let sx = 32;
          let sy = 32;
          for (let attempt = 0; attempt < 40; attempt++) {
            const rx = isTop ? 12 + rand() * 32 : 20 + rand() * 32;
            const ry = isTop ? 12 + rand() * 31 : 21 + rand() * 31;
            if (pointInPoly(rx, ry, poly)) {
              sx = rx;
              sy = ry;
              break;
            }
          }
          const [nx, ny] = toSealSpace(sx, sy);
          s0x[i] = nx;
          s0y[i] = ny;
          s0z[i] = (rand() - 0.5) * 0.28;
          pSize[i] = 1.0 + rand() * 0.78;
        }
      } else {
        s0Role[i] = 3;
        const a = rand() * Math.PI * 2;
        const r = 1.16 + Math.pow(rand(), 0.74) * 1.12;
        s0x[i] = Math.cos(a) * r * 1.25 - 0.18;
        s0y[i] = Math.sin(a) * r * 0.88;
        s0z[i] = (rand() - 0.5) * 0.95;
        pSize[i] = 0.85 + rand() * 0.8;
      }

      // STATE 1: 7 Stripe-like Parallel Luminous Highway Streams
      const lane = i % LANE_COUNT;
      s1Lane[i] = lane;
      s1Phase[i] = rand();
      s1Speed[i] = 0.15 + (lane % 3) * 0.024 + rand() * 0.028;
      const spread = rand() < 0.82 ? 0.01 : 0.028;
      s1JitterY[i] = (rand() - 0.5) * spread;
      s1JitterZ[i] = (rand() - 0.5) * 0.07;

      // STATE 2: 6 Concentric Tilted 3D Orbital Rings
      if (i < 1720) {
        const ringWeight = i / 1720;
        let ringIdx = 0;
        if (ringWeight < 0.1) ringIdx = 0;
        else if (ringWeight < 0.23) ringIdx = 1;
        else if (ringWeight < 0.39) ringIdx = 2;
        else if (ringWeight < 0.57) ringIdx = 3;
        else if (ringWeight < 0.77) ringIdx = 4;
        else ringIdx = 5;
        s2Ring[i] = ringIdx;
        s2Angle[i] = rand() * Math.PI * 2;
        s2RadialOff[i] = (rand() - 0.5) * (rand() < 0.84 ? 0.013 : 0.034);
        s2ZOff[i] = (rand() - 0.5) * 0.018;
      } else {
        s2Ring[i] = 6;
        s2Angle[i] = rand() * Math.PI * 2;
        s2RadialOff[i] = 1.24 + rand() * 0.7;
        s2ZOff[i] = (rand() - 0.5) * 0.62;
      }

      // STATE 3: Luminous Emerald Portal Halo
      const pAngle = rand() * Math.PI * 2;
      s3Angle[i] = pAngle;
      const bandPick = rand();
      if (bandPick < 0.44) {
        s3Radius[i] = 0.645 + Math.pow(rand(), 1.7) * 0.105;
        s3Speed[i] = 0.25 + rand() * 0.16;
        s3Z[i] = (rand() - 0.5) * 0.14;
        s3Emerald[i] = 1;
      } else if (bandPick < 0.85) {
        s3Radius[i] = 0.72 + Math.pow(rand(), 1.18) * 0.24;
        s3Speed[i] = -(0.12 + rand() * 0.12);
        s3Z[i] = (rand() - 0.5) * 0.32;
        s3Emerald[i] = rand() < 0.34 ? 1 : 0;
      } else {
        s3Radius[i] = 0.95 + rand() * 0.46;
        s3Speed[i] = 0.05 + rand() * 0.07;
        s3Z[i] = (rand() - 0.5) * 0.58;
        s3Emerald[i] = rand() < 0.42 ? 1 : 0;
      }

      px[i] = s0x[i] ?? 0;
      py[i] = s0y[i] ?? 0;
      pz[i] = s0z[i] ?? 0;
      pEmWeight[i] = s0Role[i] === 0 ? 1 : 0;
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    let isNarrowMobile = width < 768;
    let dpr = Math.min(window.devicePixelRatio || 1, isNarrowMobile ? 1 : 2);
    let activeN = 0;
    let previousN = 0;
    let frameSum = 0;
    let frameSamples = 0;
    let cachedMaxScroll = 1;
    let cachedFooterTop = height;
    let heroCenterY = height * 0.51;
    let heroScaleLimit = width * 0.21;
    let chapterCenters: [number, number, number, number] = [0, 0.333, 0.666, 1.0];

    // Pre-bake atmospheric glows onto 128x128 offscreen canvases to avoid per-frame gradient allocations.
    const auraSprite = makeSoftGlowSprite(
      [
        [0.0, 'rgba(16, 185, 129, 1)'],
        [0.36, 'rgba(16, 185, 129, 0.38)'],
        [0.74, 'rgba(148, 163, 184, 0.08)'],
        [1.0, 'rgba(16, 185, 129, 0)'],
      ],
      128,
    );
    const sheenDarkSprite = makeSoftGlowSprite(
      [
        [0.0, 'rgba(220, 228, 244, 1)'],
        [1.0, 'rgba(0, 0, 0, 0)'],
      ],
      128,
    );
    const sheenLightSprite = makeSoftGlowSprite(
      [
        [0.0, 'rgba(5, 150, 105, 1)'],
        [1.0, 'rgba(0, 0, 0, 0)'],
      ],
      128,
    );
    const portalGlowSprite = makeSoftGlowSprite(
      [
        [0.0, 'rgba(16, 185, 129, 0)'],
        [0.52, 'rgba(16, 185, 129, 0)'],
        [0.68, 'rgba(16, 185, 129, 1)'],
        [0.79, 'rgba(52, 211, 153, 0.68)'],
        [1.0, 'rgba(16, 185, 129, 0)'],
      ],
      128,
    );
    const canBlitSprite = typeof ctx.drawImage === 'function';

    const recomputeScrollBounds = () => {
      const hero = chapterInnerRefs.current[0];
      const cue = scrollCueRef.current;
      // Measure once per layout change. Keep the seal clear of localized copy and the cue.
      if (width <= 900 && hero && cue) {
        const mobile = width <= 640;
        const top = mobile
          ? hero.offsetTop + hero.offsetHeight
          : (topbarRef.current?.offsetHeight ?? 0);
        const bottom = mobile ? cue.offsetTop : hero.offsetTop;
        heroCenterY = (top + bottom) / 2;
        heroScaleLimit = Math.max(1, (bottom - top) / 2 - 12);
      } else {
        heroCenterY = height * 0.51;
        heroScaleLimit = width * 0.21;
      }
      const docMax = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ch4Top = chapterRefs.current[3]?.offsetTop ?? 0;
      cachedMaxScroll = Math.max(1, ch4Top > 0 ? Math.min(ch4Top, docMax) : docMax);
      const c1 = clamp((chapterRefs.current[1]?.offsetTop ?? cachedMaxScroll * 0.333) / cachedMaxScroll, 0.15, 0.52);
      const c2 = clamp((chapterRefs.current[2]?.offsetTop ?? cachedMaxScroll * 0.666) / cachedMaxScroll, c1 + 0.15, 0.85);
      chapterCenters = [0, c1, c2, 1.0];
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      isNarrowMobile = width < 768;
      dpr = Math.min(window.devicePixelRatio || 1, isNarrowMobile ? 1 : 2);
      activeN = isNarrowMobile ? 320 : width <= 1024 ? 900 : N;
      previousN = frameSum = frameSamples = 0;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      trailReady.fill(0);
      recomputeScrollBounds();
    };
    resize();

    const docTheme = document.documentElement.dataset.theme;
    let isDark =
      docTheme === 'light'
        ? false
        : docTheme === 'dark'
          ? true
          : initialThemeRef.current === 'dark';
    let themeBlend = isDark ? 1.0 : 0.0;

    const motionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionMq?.matches ?? true;
    let overviewOccludesCanvas = false;
    let canvasInView = true;

    const readScrollRatio = () => clamp(window.scrollY / cachedMaxScroll, 0, 1);

    let targetScroll = readScrollRatio();
    let scrollProgress = targetScroll;
    let scrollVelocity = 0;
    let lastTypographyScroll = -1;

    let pointerActive = false;
    let pointerDown = false;
    let ptrTargetX = width * 0.5;
    let ptrTargetY = height * 0.5;
    let ptrX = width * 0.5;
    let ptrY = height * 0.5;
    let ptrNormX = 0;
    let ptrNormY = 0;

    let lastNow = performance.now();
    let elapsed = 0;
    let rafId: number | null = null;

    const trailEmBright: number[] = [];
    const trailEmSoft: number[] = [];
    const trailSilBright: number[] = [];
    const trailSilSoft: number[] = [];

    const updateChapterTypography = (s: number) => {
      if (Math.abs(s - lastTypographyScroll) < 0.0004) return;
      lastTypographyScroll = s;
      let activeIdx = 0;
      let bestDist = Infinity;

      for (let i = 0; i < 4; i++) {
        const center = chapterCenters[i] ?? CHAPTER_CENTERS[i] ?? 0;
        const d = Math.abs(s - center);
        if (d < bestDist) {
          bestDist = d;
          activeIdx = i;
        }
      }

      for (let i = 0; i < 4; i++) {
        const center = chapterCenters[i] ?? CHAPTER_CENTERS[i] ?? 0;
        const d = Math.abs(s - center);
        const focus = 1 - smoothstep(0.08, 0.34, d);
        const opacity = 0.85 + focus * 0.15;
        const signed = s - center;
        const translateY = reducedMotion ? 0 : clamp(-signed * 42, -20, 20);
        const scale = reducedMotion ? 1 : 0.976 + focus * 0.024;

        const inner = chapterInnerRefs.current[i];
        if (inner) {
          const isChapterActive = !reducedMotion && focus > 0.05;
          if (inner.classList.contains('is-active') !== isChapterActive) {
            inner.classList.toggle('is-active', isChapterActive);
          }
          inner.style.opacity = opacity.toFixed(3);
          inner.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
        }

        const railDot = railDotRefs.current[i];
        if (railDot && railDot.dataset.active !== String(i === activeIdx)) {
          railDot.dataset.active = String(i === activeIdx);
          if (i === activeIdx) railDot.setAttribute('aria-current', 'step');
          else railDot.removeAttribute('aria-current');
        }
      }

      const chapter = String(activeIdx + 1);
      if (canvas.dataset.chapter !== chapter) canvas.dataset.chapter = chapter;

      setControlHidden(scrollCueRef.current, s > 0.06);
    };

    const drawBackgroundAndConduits = (
      t: number,
      w0: number,
      w1: number,
      w2: number,
      w3: number,
      cx: number,
      cy: number,
      scale: number,
      failover: ReturnType<typeof getFailoverState>,
    ) => {
      const bgR = Math.round(lerp(255, 5, themeBlend));
      const bgG = Math.round(lerp(255, 6, themeBlend));
      const bgB = Math.round(lerp(255, 8, themeBlend));
      ctx.fillStyle = `rgb(${bgR},${bgG},${bgB})`;
      ctx.fillRect(0, 0, width, height);

      const emAlpha = lerp(0.07, 0.18, themeBlend);
      const silAlpha = lerp(0.035, 0.065, themeBlend);

      const auraRadius = Math.max(width, height) * (0.42 + w3 * 0.14);
      const auraAlpha = emAlpha * (0.88 + w3 * 0.45);
      if (canBlitSprite && auraSprite) {
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = auraAlpha;
        ctx.drawImage(auraSprite, cx - auraRadius, cy - auraRadius, auraRadius * 2, auraRadius * 2);
        ctx.globalAlpha = prevAlpha;
      }

      const offX = width * (0.18 + w3 * 0.32);
      const offY = height * (0.24 + w1 * 0.44);
      const sheenR = width * 0.5;
      const sheenSprite = themeBlend > 0.5 ? sheenDarkSprite : sheenLightSprite;
      if (canBlitSprite && sheenSprite) {
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = 0.036;
        ctx.drawImage(sheenSprite, offX - sheenR, offY - sheenR, sheenR * 2, sheenR * 2);
        ctx.globalAlpha = prevAlpha;
      }

      // State 0: Precision Hairline Wireframe on L5 Stepped Harness Seal
      if (w0 > 0.04) {
        const rotY = ptrNormX * 0.22;
        const rotX = -ptrNormY * 0.16;
        const drawPolyWire = (
          poly: readonly (readonly [number, number])[],
          zOff: number,
          strokeStyle: string,
          lineW: number,
        ) => {
          ctx.beginPath();
          for (let k = 0; k < poly.length; k++) {
            const pt = poly[k];
            if (!pt) continue;
            const [nx, ny] = toSealSpace(pt[0], pt[1]);
            const [rx, ry, rz] = rotate3D(nx, ny, zOff, rotX, rotY, 0);
            const p = project3D(rx, ry, rz, cx, cy, scale);
            if (k === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }
          ctx.closePath();
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineW;
          ctx.stroke();
        };

        const wireAlpha = w0 * lerp(0.18, 0.22, themeBlend);
        const strokeCol =
          themeBlend > 0.5
            ? `rgba(228, 234, 246, ${wireAlpha.toFixed(3)})`
            : `rgba(18, 22, 32, ${wireAlpha.toFixed(3)})`;
        drawPolyWire(TOP_BRACKET_POLY, 0.15, strokeCol, 1.0);
        drawPolyWire(BOT_BRACKET_POLY, 0.15, strokeCol, 1.0);
        drawPolyWire(TOP_BRACKET_POLY, -0.15, strokeCol, 0.55);
        drawPolyWire(BOT_BRACKET_POLY, -0.15, strokeCol, 0.55);

        ctx.beginPath();
        const dVerts: readonly (readonly [number, number])[] = [
          [0, -0.305],
          [0.305, 0],
          [0, 0.305],
          [-0.305, 0],
        ];
        for (let k = 0; k < 4; k++) {
          const dv = dVerts[k];
          if (!dv) continue;
          const [rx, ry, rz] = rotate3D(dv[0], dv[1], 0.04, rotX, rotY, 0);
          const p = project3D(rx, ry, rz, cx, cy, scale);
          if (k === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(16, 185, 129, ${(w0 * 0.52).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      // State 1: Stripe Parallel Luminous Highway Rails + Live Emerald Failover S-Curve
      if (w1 > 0.04) {
        const xSpan = (width / scale) * 0.56;
        const xStart = -xSpan * 0.26;
        const xEnd = xSpan * 0.24;
        const steps = 44;

        for (let l = 0; l < LANE_COUNT; l++) {
          const isFailed = l === failover.failedLane && failover.strength > 0.05;
          const isAlt = l === failover.altLane && failover.detour > 0;
          const zLane = (l - 3) * 0.08;

          ctx.beginPath();
          for (let k = 0; k <= steps; k++) {
            const frac = k / steps;
            const xNorm = lerp(-xSpan, xSpan, frac);
            const yNorm = highwayLaneY(l, xNorm, t);
            const p = project3D(xNorm, yNorm, zLane, cx, cy, scale);
            if (k === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }

          if (isAlt) {
            ctx.strokeStyle = `rgba(16, 185, 129, ${(w1 * (0.12 + failover.detour * 0.58)).toFixed(3)})`;
            ctx.lineWidth = 1.65;
          } else if (isFailed) {
            const baseCol = themeBlend > 0.5 ? '125, 134, 152' : '120, 128, 145';
            ctx.strokeStyle = `rgba(${baseCol}, ${(w1 * 0.14).toFixed(3)})`;
            ctx.lineWidth = 0.85;
          } else {
            const baseCol = themeBlend > 0.5 ? '210, 220, 238' : '24, 28, 38';
            ctx.strokeStyle = `rgba(${baseCol}, ${(w1 * lerp(0.11, 0.14, themeBlend)).toFixed(3)})`;
            ctx.lineWidth = 0.9;
          }
          ctx.stroke();
        }

        if (failover.strength > 0) {
          const zFrom = (failover.failedLane - 3) * 0.08;
          const zTo = (failover.altLane - 3) * 0.08;

          ctx.beginPath();
          for (let k = 0; k <= 34; k++) {
            const u = (k / 34) * failover.detour;
            const xNorm = lerp(xStart, xEnd, u);
            const sCurve = u * u * (3 - 2 * u);
            const yA = highwayLaneY(failover.failedLane, xNorm, t);
            const yB = highwayLaneY(failover.altLane, xNorm, t);
            const yNorm = lerp(yA, yB, sCurve);
            const zNorm = lerp(zFrom, zTo, sCurve);
            const p = project3D(xNorm, yNorm, zNorm, cx, cy, scale);
            if (k === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }
          ctx.strokeStyle = `rgba(52, 211, 153, ${(w1 * failover.detour * 0.94).toFixed(3)})`;
          ctx.lineWidth = 2.1;
          ctx.stroke();

          if (failover.detour > 0) {
            const waveX = lerp(xEnd, xSpan, failover.recovery);
            const waveY = highwayLaneY(failover.altLane, waveX, t);
            const wave = project3D(waveX, waveY, zTo, cx, cy, scale);
            ctx.beginPath();
            ctx.arc(wave.sx, wave.sy, 4 + 11 * failover.recovery, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(16, 185, 129, ${w1 * failover.detour * (1 - failover.recovery)})`;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
      }

      // State 2: Six Serene Concentric 3D Orbital Hairlines + Clickable Floating Labels Sync
      if (w2 > 0.03) {
        const tiltX = 1.04 + Math.sin(t * 0.32) * 0.042 - ptrNormY * 0.12;
        const tiltY = Math.cos(t * 0.25) * 0.065 + ptrNormX * 0.14;
        const tiltZ = -0.21;
        const isSmallMobile = width <= 640;

        for (let rIdx = 0; rIdx < 6; rIdx++) {
          const rad = RING_RADII[rIdx] ?? 0.5;
          const isEmRing = RING_EMERALD[rIdx] ?? false;
          const segs = 96;

          ctx.beginPath();
          for (let k = 0; k <= segs; k++) {
            const a = (k / segs) * Math.PI * 2;
            const ox = Math.cos(a) * rad;
            const oy = Math.sin(a) * rad;
            const [rx, ry, rz] = rotate3D(ox, oy, 0, tiltX, tiltY, tiltZ);
            const p = project3D(rx, ry, rz, cx, cy, scale);
            if (k === 0) ctx.moveTo(p.sx, p.sy);
            else ctx.lineTo(p.sx, p.sy);
          }
          ctx.closePath();

          if (isEmRing) {
            ctx.strokeStyle = `rgba(16, 185, 129, ${(w2 * lerp(0.3, 0.38, themeBlend)).toFixed(3)})`;
            ctx.lineWidth = 1.15;
          } else {
            const rgb = themeBlend > 0.5 ? '215, 224, 240' : '24, 28, 38';
            ctx.strokeStyle = `rgba(${rgb}, ${(w2 * lerp(0.15, 0.21, themeBlend)).toFixed(3)})`;
            ctx.lineWidth = 0.9;
          }
          ctx.stroke();

          const labelEl = orbitLabelRefs.current[rIdx];
          if (labelEl) {
            const angles = isSmallMobile ? MOBILE_LABEL_ANGLES : LABEL_ANGLES;
            const baseAngle = angles[rIdx] ?? 0;
            const la = baseAngle + Math.sin(t * 0.32 + rIdx) * 0.03;
            const ox = Math.cos(la) * rad;
            const oy = Math.sin(la) * rad;
            const [rx, ry, rz] = rotate3D(ox, oy, 0, tiltX, tiltY, tiltZ);
            const p = project3D(rx, ry, rz, cx, cy, scale);

            ctx.beginPath();
            ctx.arc(p.sx, p.sy, 3.0, 0, Math.PI * 2);
            ctx.fillStyle = isEmRing
              ? `rgba(16, 185, 129, ${(w2 * 0.95).toFixed(3)})`
              : themeBlend > 0.5
                ? `rgba(245, 246, 250, ${(w2 * 0.88).toFixed(3)})`
                : `rgba(15, 17, 24, ${(w2 * 0.86).toFixed(3)})`;
            ctx.fill();

            const dx = p.sx - cx;
            const dy = p.sy - cy;
            const len = Math.max(1, Math.hypot(dx, dy));
            const pushOut = isSmallMobile ? (rIdx === 0 ? 10 : 14) : rIdx === 0 ? 14 : 18;
            // Give each small-screen label a stable slot and attach its leader to the ring.
            const left = isSmallMobile ? rIdx === 0 || rIdx >= 4 : dx < 0;
            const row = rIdx < 2 ? -1 : rIdx === 2 || rIdx === 5 ? 0 : 1;
            const ax = isSmallMobile
              ? cx + (left ? -1 : 1) * Math.min(width * 0.13, 74)
              : p.sx + (dx / len) * pushOut;
            const ay = isSmallMobile
              ? Math.max(130, cy) + row * clamp(height * 0.07, 36, 54)
              : p.sy + (dy / len) * pushOut;

            ctx.beginPath();
            ctx.moveTo(p.sx, p.sy);
            ctx.lineTo(ax, ay);
            ctx.strokeStyle = isEmRing
              ? `rgba(16, 185, 129, ${(w2 * 0.55).toFixed(3)})`
              : themeBlend > 0.5
                ? `rgba(220, 228, 244, ${(w2 * 0.35).toFixed(3)})`
                : `rgba(24, 28, 38, ${(w2 * 0.32).toFixed(3)})`;
            ctx.lineWidth = 0.85;
            ctx.stroke();

            const minSafeX = width > 900 ? width * 0.44 : 12;
            const lx = isSmallMobile ? ax : clamp(ax - (left ? 64 : -4), minSafeX, width - 116);
            const ly = isSmallMobile ? ay - 15 : clamp(ay - 12, 86, height - 42);
            const labelOpacity = smoothstep(0.25, 0.72, w2);
            const interactive = labelOpacity > 0.15;
            const isLabelActive = !reducedMotion && labelOpacity > 0.01;
            if (labelEl.classList.contains('is-active') !== isLabelActive) {
              labelEl.classList.toggle('is-active', isLabelActive);
            }
            labelEl.style.opacity = labelOpacity.toFixed(3);
            labelEl.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)${isSmallMobile && left ? ' translateX(-100%)' : ''}`;
            labelEl.style.pointerEvents = interactive ? 'auto' : 'none';
            labelEl.tabIndex = interactive ? 0 : -1;
            setAttrIfChanged(labelEl, 'aria-hidden', interactive ? 'false' : 'true');
          }
        }
      } else {
        for (let rIdx = 0; rIdx < orbitLabelRefs.current.length; rIdx++) {
          const labelEl = orbitLabelRefs.current[rIdx];
          if (labelEl && (labelEl.style.opacity !== '0' || labelEl.classList.contains('is-active'))) {
            labelEl.classList.remove('is-active');
            labelEl.style.opacity = '0';
            labelEl.style.pointerEvents = 'none';
            labelEl.tabIndex = -1;
            setAttrIfChanged(labelEl, 'aria-hidden', 'true');
          }
        }
      }

      // State 3: Luminous Emerald Portal Halo Caustic Rings framing the final CTA
      if (w3 > 0.04) {
        const innerR = scale * 0.635;
        const midR = scale * 0.765;

        if (canBlitSprite && portalGlowSprite) {
          const portalR = scale * 1.18;
          const prevAlpha = ctx.globalAlpha;
          ctx.globalAlpha = w3 * lerp(0.11, 0.24, themeBlend);
          ctx.drawImage(portalGlowSprite, cx - portalR, cy - portalR, portalR * 2, portalR * 2);
          ctx.globalAlpha = prevAlpha;
        }

        ctx.beginPath();
        ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(16, 185, 129, ${(w3 * lerp(0.3, 0.42, themeBlend)).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, midR, 0, Math.PI * 2);
        const outerCol = themeBlend > 0.5 ? '220, 230, 246' : '24, 28, 38';
        ctx.strokeStyle = `rgba(${outerCol}, ${(w3 * lerp(0.1, 0.14, themeBlend)).toFixed(3)})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    };

    const renderFrame = (now: number, forceStatic: boolean) => {
      if (disposed) return;
      const rawDt = (now - lastNow) * 0.001;
      lastNow = now;
      const dt = forceStatic ? 0.016 : clamp(rawDt, 0.004, 0.033);

      if (!reducedMotion) {
        elapsed += dt;
      }
      const t = reducedMotion ? 2.75 : elapsed;

      targetScroll = readScrollRatio();
      let scrollLag = 0;
      if (reducedMotion || forceStatic) {
        scrollProgress = targetScroll;
        scrollVelocity = 0;
        themeBlend = isDark ? 1.0 : 0.0;
      } else {
        const prevS = scrollProgress;
        scrollLag = Math.abs(targetScroll - scrollProgress);
        if (scrollLag < 0.0005) {
          scrollProgress = targetScroll;
        } else {
          // Adaptive follow speed so fast wheel/scrollbar jumps settle briskly without stalling
          const followRate = scrollLag > 0.2 ? 22.0 : 13.0;
          scrollProgress += (targetScroll - scrollProgress) * (1 - Math.exp(-dt * followRate));
        }
        scrollVelocity = (scrollProgress - prevS) / dt;
        themeBlend += ((isDark ? 1.0 : 0.0) - themeBlend) * (1 - Math.exp(-dt * 11));
      }

      if (pointerActive && !reducedMotion) {
        ptrX += (ptrTargetX - ptrX) * (1 - Math.exp(-dt * 11));
        ptrY += (ptrTargetY - ptrY) * (1 - Math.exp(-dt * 11));
        ptrNormX = clamp((ptrX / Math.max(1, width) - 0.5) * 2, -1, 1);
        ptrNormY = clamp((ptrY / Math.max(1, height) - 0.5) * 2, -1, 1);
      } else {
        ptrNormX += (0 - ptrNormX) * 0.05;
        ptrNormY += (0 - ptrNormY) * 0.05;
      }

      const [w0, w1, w2, w3] = computeMorphWeights(scrollProgress, chapterCenters);
      updateChapterTypography(scrollProgress);

      const isDesktop = width > 900;
      const isSmallMobile = width <= 640;
      const minDim = Math.min(width, height);
      const baseScale = isDesktop
        ? minDim * 0.365
        : isSmallMobile
          ? minDim * 0.275
          : minDim * 0.32;

      const c0x = isDesktop ? width * 0.72 : width * 0.5;
      const c1x = width * 0.5;
      const c1y = isDesktop
        ? height * 0.61
        : isSmallMobile
          ? Math.min(height * 0.49, 368)
          : height * 0.6;
      const c2x = isDesktop ? width * 0.67 : width * 0.5;
      const c2y = isDesktop
        ? height * 0.52
        : isSmallMobile
          ? Math.min(height * 0.25, 180)
          : height * 0.35;
      const c3x = width * 0.5;
      const baseC3y = isDesktop ? height * 0.5 : isSmallMobile ? height * 0.46 : height * 0.48;
      const visibleBottom = clamp(cachedFooterTop, height * 0.52, height);
      const c3y = Math.min(baseC3y, visibleBottom * 0.5);

      const cx = c0x * w0 + c1x * w1 + c2x * w2 + c3x * w3;
      const cy = heroCenterY * w0 + c1y * w1 + c2y * w2 + c3y * w3;
      const portalMult = isSmallMobile ? 1.62 : 1.18;
      const heroScale = Math.min(baseScale * 0.94, heroScaleLimit);
      const scale = heroScale * w0 + baseScale * (1.05 * w1 + 1.02 * w2 + portalMult * w3);

      const failover = getFailoverState(t);

      drawBackgroundAndConduits(t, w0, w1, w2, w3, cx, cy, scale, failover);

      const s0RotY = ptrNormX * 0.22;
      const s0RotX = -ptrNormY * 0.16;
      const diamondLight = 0.78 + Math.cos((t * Math.PI * 2) / 3.4) * 0.22;

      const s2TiltX = 1.04 + Math.sin(t * 0.32) * 0.042 - ptrNormY * 0.12;
      const s2TiltY = Math.cos(t * 0.25) * 0.065 + ptrNormX * 0.14;
      const s2TiltZ = -0.21;

      const xSpan = (width / scale) * 0.56;
      const xFailStart = -xSpan * 0.26;
      const xFailEnd = xSpan * 0.24;
      const wall = lerp(xFailStart, xFailEnd, 0.56);
      const front = lerp(xFailEnd, xSpan, failover.recovery);
      const scrollBoost = clamp(Math.abs(scrollVelocity) * 0.9, 0, 1.5);

      trailEmBright.length = 0;
      trailEmSoft.length = 0;
      trailSilBright.length = 0;
      trailSilSoft.length = 0;

      const magR = 165;
      const magR2 = magR * magR;
      const magForce = pointerDown ? -1.15 : 1.0;

      const useDarkSprites = themeBlend > 0.48;
      const spSilver = useDarkSprites ? sprites.darkSilver : sprites.lightSilver;
      const spEmerald = useDarkSprites ? sprites.darkEmerald : sprites.lightEmerald;
      const spDim = useDarkSprites ? sprites.darkDim : sprites.lightDim;

      ctx.save();
      if (useDarkSprites) {
        ctx.globalCompositeOperation = 'lighter';
      }

      // A coprime stride distributes every budget across both brackets, all rings and lanes.
      for (let slot = 0; slot < activeN; slot++) {
        const i = (slot * 719) % N;
        const seed = pSeed[i] ?? 0;

        // Target 0: 3D Extruded Wireseal L5 Stepped Harness Seal
        let t0x = 0;
        let t0y = 0;
        let t0z = 0;
        let e0 = 0;
        if (w0 > 0.001) {
          const role = s0Role[i] ?? 2;
          let lx = s0x[i] ?? 0;
          let ly = s0y[i] ?? 0;
          const lz = s0z[i] ?? 0;
          if (role === 0) {
            e0 = 1.0;
          } else if (role === 3) {
            const driftA = t * 0.14;
            const ca = Math.cos(driftA);
            const sa = Math.sin(driftA);
            const rx0 = lx * ca - ly * sa;
            const ry0 = lx * sa + ly * ca;
            lx = rx0;
            ly = ry0 + Math.sin(t * 0.7 + seed) * 0.036;
            e0 = (i & 3) === 0 ? 0.72 : 0.0;
          } else {
            const distCenter = Math.hypot(lx, ly);
            e0 = distCenter < 0.44 ? 0.34 : 0.0;
          }
          const rot = rotate3D(lx, ly, lz, s0RotX, s0RotY, 0);
          t0x = rot[0];
          t0y = rot[1];
          t0z = rot[2];
        }

        // Target 1: Stripe Parallel Highway Streams + Real-Time Emerald Failover
        let t1x = 0;
        let t1y = 0;
        let t1z = 0;
        let e1 = 0;
        let dim1 = 0;
        let wrappedHighway = false;
        if (w1 > 0.001) {
          const lane = s1Lane[i] ?? 0;
          const rawFlow = (s1Phase[i] ?? 0) + t * (s1Speed[i] ?? 0.16);
          const flow = rawFlow - Math.floor(rawFlow);
          const xNorm = lerp(-xSpan, xSpan, flow);
          const jY = s1JitterY[i] ?? 0;
          const jZ = s1JitterZ[i] ?? 0;
          const failed = lane === failover.failedLane && failover.strength > 0;
          const queue = failed
            ? failover.compression * (1 - smoothstep(wall, xFailEnd, xNorm))
            : 0;
          // Pack the stream against the barrier before releasing it into the S-curve.
          t1x = lerp(xNorm, Math.min(xNorm, wall - 0.035 - (i % 9) * 0.009), queue);
          let yNorm = highwayLaneY(lane, t1x, t) + jY;
          let zNorm = (lane - 3) * 0.08 + jZ;
          if (failed) {
            const bend = smoothstep(xFailStart, xFailEnd, t1x) * failover.detour;
            const yAlt = highwayLaneY(failover.altLane, t1x, t) + jY;
            const zAlt = (failover.altLane - 3) * 0.08 + jZ;
            yNorm = lerp(yNorm, yAlt, bend);
            zNorm = lerp(zNorm, zAlt, bend);
            e1 = Math.min(1, bend * 1.6);
            // The downstream tail fades in place until the recovery front reaches it.
            dim1 =
              failover.strength *
              smoothstep(wall, xFailEnd, xNorm) *
              (1 - failover.detour * smoothstep(xNorm - xSpan * 0.15, xNorm, front));
          } else if (lane === failover.altLane && failover.detour > 0) {
            const wave = 1 - smoothstep(0, xSpan * 0.21, Math.abs(xNorm - front));
            e1 = failover.detour * (0.53 + 0.47 * wave);
          }

          t1y = yNorm;
          t1z = zNorm;

          if (w1 > 0.55 && (px[i] ?? 0) - t1x > xSpan * 1.35) {
            wrappedHighway = true;
          }
        }

        // Target 2: 6 Serene Concentric 3D Orbital Rings
        let t2x = 0;
        let t2y = 0;
        let t2z = 0;
        let e2 = 0;
        if (w2 > 0.001) {
          const rIdx = s2Ring[i] ?? 6;
          if (rIdx < 6) {
            const ang = (s2Angle[i] ?? 0) + t * (RING_SPEEDS[rIdx] ?? 0.2);
            const rad = (RING_RADII[rIdx] ?? 0.5) + (s2RadialOff[i] ?? 0);
            const ox = Math.cos(ang) * rad;
            const oy = Math.sin(ang) * rad;
            const audioWave = rIdx === 3 ? Math.sin(ang * 6 - t * 2.4) * 0.022 : 0;
            const oz = (s2ZOff[i] ?? 0) + audioWave;
            const rot = rotate3D(ox, oy, oz, s2TiltX, s2TiltY, s2TiltZ);
            t2x = rot[0];
            t2y = rot[1];
            t2z = rot[2];
            e2 = RING_EMERALD[rIdx] ? 0.94 : i % 7 === 0 ? 0.32 : 0.0;
          } else {
            const ang = (s2Angle[i] ?? 0) + t * 0.06;
            const rad = s2RadialOff[i] ?? 1.4;
            t2x = Math.cos(ang) * rad * 1.15;
            t2y = Math.sin(ang) * rad * 0.78;
            t2z = s2ZOff[i] ?? 0;
            e2 = (i & 1) === 0 ? 0.48 : 0.0;
          }
        }

        // Target 3: Luminous Emerald Portal Halo
        let t3x = 0;
        let t3y = 0;
        let t3z = 0;
        let e3 = 0;
        if (w3 > 0.001) {
          const s3a = s3Angle[i] ?? 0;
          const ang = s3a + t * (s3Speed[i] ?? 0.15);
          const breathe = 1 + Math.sin(t * 1.45 + s3a * 3) * 0.02;
          const r = (s3Radius[i] ?? 0.7) * breathe;
          t3x = Math.cos(ang) * r;
          t3y = Math.sin(ang) * r;
          t3z = (s3Z[i] ?? 0) + Math.sin(ang * 2 - t * 1.2) * 0.075;
          e3 = s3Emerald[i] ? 0.96 : 0.14;
        }

        const tx = t0x * w0 + t1x * w1 + t2x * w2 + t3x * w3;
        const ty = t0y * w0 + t1y * w1 + t2y * w2 + t3y * w3;
        const tz = t0z * w0 + t1z * w1 + t2z * w2 + t3z * w3;
        const targetEm = e0 * w0 + e1 * w1 + e2 * w2 + e3 * w3;
        const dimFactor = dim1 * w1;

        if (reducedMotion || forceStatic || wrappedHighway || slot >= previousN) {
          px[i] = tx;
          py[i] = ty;
          pz[i] = tz;
          vx[i] = 0;
          vy[i] = 0;
          vz[i] = 0;
          pEmWeight[i] = targetEm;
          trailReady[i] = 0;
        } else {
          const morphActivity = 1 - Math.max(w0, w1, w2, w3);
          const swirl = morphActivity * 0.65;
          const jumpBoost = scrollLag > 0.15 ? 2.1 : 1.0;
          const stiff = (pStiff[i] ?? 24) * (1 + w1 * 0.65) * jumpBoost;
          const damp = Math.exp(-(pDamp[i] ?? 8) * (scrollLag > 0.15 ? 1.45 : 1.0) * dt);

          const curPx = px[i] ?? 0;
          const curPy = py[i] ?? 0;
          const curPz = pz[i] ?? 0;
          const dx = tx - curPx;
          const dy = ty - curPy;
          const dz = tz - curPz;

          const nextVx = ((vx[i] ?? 0) + (dx * stiff - dy * swirl * 2.2) * dt) * damp;
          const nextVy = ((vy[i] ?? 0) + (dy * stiff + dx * swirl * 2.2) * dt) * damp;
          const nextVz = ((vz[i] ?? 0) + dz * stiff * dt) * damp;
          vx[i] = nextVx;
          vy[i] = nextVy;
          vz[i] = nextVz;

          px[i] = curPx + nextVx * dt;
          py[i] = curPy + nextVy * dt;
          pz[i] = curPz + nextVz * dt;
          const curEm = pEmWeight[i] ?? 0;
          pEmWeight[i] = curEm + (targetEm - curEm) * (1 - Math.exp(-dt * 8.5));
        }

        const proj = project3D(px[i] ?? 0, py[i] ?? 0, pz[i] ?? 0, cx, cy, scale);
        let sx = proj.sx;
        let sy = proj.sy;

        if (!isNarrowMobile && pointerActive && !reducedMotion) {
          const mdx = sx - ptrX;
          const mdy = sy - ptrY;
          const dist2 = mdx * mdx + mdy * mdy;
          if (dist2 < magR2 && dist2 > 0.01) {
            const dist = Math.sqrt(dist2);
            const falloff = 1 - dist / magR;
            const push = falloff * falloff * 52 * magForce;
            const nx = mdx / dist;
            const ny = mdy / dist;
            sx += nx * push - ny * push * 0.28;
            sy += ny * push + nx * push * 0.28;
          }
        }

        if (sx < -32 || sx > width + 32 || sy < -32 || sy > height + 32) {
          trailReady[i] = 0;
          continue;
        }

        const em = pEmWeight[i] ?? 0;
        if (!isNarrowMobile) {
          const base = i * TRAIL_LEN;
          if (!trailReady[i] || reducedMotion || forceStatic) {
            for (let k = 0; k < TRAIL_LEN; k++) {
              txHist[base + k] = sx;
              tyHist[base + k] = sy;
            }
            trailReady[i] = 1;
          } else {
            for (let k = TRAIL_LEN - 1; k > 0; k--) {
              txHist[base + k] = txHist[base + k - 1] ?? sx;
              tyHist[base + k] = tyHist[base + k - 1] ?? sy;
            }
            txHist[base] = sx;
            tyHist[base] = sy;
          }

          const tailX = txHist[base + TRAIL_LEN - 1] ?? sx;
          const tailY = tyHist[base + TRAIL_LEN - 1] ?? sy;
          const trailDx = sx - tailX;
          const trailDy = sy - tailY;
          const trailDist2 = trailDx * trailDx + trailDy * trailDy;

          if (trailDist2 > 1.8 && trailDist2 < 12000 && !reducedMotion) {
            const dist = Math.sqrt(trailDist2);
            const stretch = 1.35 + w1 * 1.15 + w2 * 0.65 + w3 * 0.75 + scrollBoost * 0.35;
            const maxTrail = w1 > 0.4 ? 38 : 26;
            const targetLen = Math.min(dist * stretch, maxTrail);
            const scaleT = targetLen / dist;
            const ex = sx - trailDx * scaleT;
            const ey = sy - trailDy * scaleT;
            if (em > 0.45) {
              if (em > 0.72) trailEmBright.push(sx, sy, ex, ey);
              else trailEmSoft.push(sx, sy, ex, ey);
            } else if (dimFactor < 0.4) {
              if (proj.persp > 1.0) trailSilBright.push(sx, sy, ex, ey);
              else trailSilSoft.push(sx, sy, ex, ey);
            }
          }
        }

        const depthAlpha = clamp(0.46 + (proj.persp - 0.78) * 1.15, 0.24, 1.0);
        const roleFade = w0 > 0.5 && s0Role[i] === 3 ? 0.5 : 1.0;
        const luminance = s0Role[i] === 0 ? lerp(1, diamondLight, w0) : 1;
        const alpha = clamp(
          depthAlpha * luminance * roleFade * (1 - dimFactor * 0.74),
          0.14,
          0.96,
        );

        const spriteRadius =
          (pSize[i] ?? 1.2) * proj.persp * (useDarkSprites ? 2.55 : 2.15) * (1 + em * 0.18);
        const sprite = dimFactor > 0.45 ? spDim : em > 0.42 ? spEmerald : spSilver;

        ctx.globalAlpha = alpha;
        ctx.drawImage(
          sprite,
          sx - spriteRadius,
          sy - spriteRadius,
          spriteRadius * 2,
          spriteRadius * 2,
        );
      }

      previousN = activeN;

      // Batched Silk Velocity Trails (4 crisp strokes total -> blazing 60fps)
      ctx.globalAlpha = 1;
      ctx.lineCap = 'round';

      const drawTrailBatch = (arr: readonly number[], color: string, lineW: number) => {
        if (arr.length === 0) return;
        ctx.beginPath();
        for (let k = 0; k < arr.length; k += 4) {
          ctx.moveTo(arr[k] ?? 0, arr[k + 1] ?? 0);
          ctx.lineTo(arr[k + 2] ?? 0, arr[k + 3] ?? 0);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = lineW;
        ctx.stroke();
      };

      drawTrailBatch(
        trailSilSoft,
        useDarkSprites ? 'rgba(188, 200, 224, 0.20)' : 'rgba(42, 48, 62, 0.15)',
        0.9,
      );
      drawTrailBatch(
        trailSilBright,
        useDarkSprites ? 'rgba(240, 244, 254, 0.36)' : 'rgba(18, 22, 30, 0.26)',
        1.2,
      );
      drawTrailBatch(
        trailEmSoft,
        useDarkSprites ? 'rgba(16, 185, 129, 0.32)' : 'rgba(5, 150, 105, 0.26)',
        1.15,
      );
      drawTrailBatch(
        trailEmBright,
        useDarkSprites ? 'rgba(52, 211, 153, 0.56)' : 'rgba(5, 150, 105, 0.48)',
        1.45,
      );

      ctx.restore();

      // Paint the gate after restoring normal blending, above the compressed stream.
      if (w1 > 0.04 && failover.strength > 0) {
        const zFrom = (failover.failedLane - 3) * 0.08;
        const wp = project3D(
          wall,
          highwayLaneY(failover.failedLane, wall, t),
          zFrom,
          cx,
          cy,
          scale,
        );
        const amber = themeBlend > 0.5 ? '251, 191, 36' : '180, 83, 9';
        ctx.save();
        ctx.globalAlpha = w1 * failover.strength;
        ctx.fillStyle = `rgba(${amber}, 0.18)`;
        ctx.fillRect(wp.sx - 5, wp.sy - 13, 10, 26);
        ctx.fillStyle = `rgb(${amber})`;
        ctx.fillRect(wp.sx - 1.5, wp.sy - 13, 3, 26);
        ctx.fillStyle = themeBlend > 0.5 ? '#261c0b' : '#fff3d4';
        ctx.fillRect(wp.sx - 19, wp.sy - 35, 38, 20);
        ctx.font = 'bold 13px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgb(${amber})`;
        ctx.fillText('429', wp.sx, wp.sy - 20);
        ctx.restore();
      }
    };

    const frameBudget = 1000 / 60;

    const tick = (now: number) => {
      const stillCatchingUp = Math.abs(targetScroll - scrollProgress) > 0.001;
      if (
        disposed ||
        document.hidden ||
        reducedMotion ||
        (overviewOccludesCanvas && !stillCatchingUp) ||
        !canvasInView
      ) {
        rafId = null;
        return;
      }
      if (isNarrowMobile) {
        // Measure delivered frames, including browser work. Adjust density, never skip a frame.
        frameSum += Math.min(now - lastNow, frameBudget * 3);
        if (++frameSamples >= 30) {
          const mean = frameSum / frameSamples;
          if (mean > frameBudget * 1.12) activeN = Math.max(140, Math.floor(activeN * 0.8));
          else if (mean < frameBudget * 1.035) activeN = Math.min(600, activeN + 32);
          frameSamples = frameSum = 0;
        }
      }
      renderFrame(now, false);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed) return;
      if (reducedMotion) {
        renderFrame(performance.now(), true);
        return;
      }
      const stillCatchingUp = Math.abs(targetScroll - scrollProgress) > 0.001;
      if (
        !document.hidden &&
        (!overviewOccludesCanvas || stillCatchingUp) &&
        canvasInView &&
        rafId === null
      ) {
        lastNow = performance.now();
        frameSamples = frameSum = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    let overviewObserver: IntersectionObserver | null = null;
    let canvasObserver: IntersectionObserver | null = null;
    let overviewResizeObserver: ResizeObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      canvasObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          canvasInView = entry.isIntersecting;
          if (!canvasInView && rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          } else if (canvasInView) {
            startLoop();
          }
        },
        { threshold: 0.01 },
      );
      canvasObserver.observe(canvas);
    }
    const syncOverviewChrome = () => {
      const ov = overviewRef.current;
      if (!ov) {
        cachedFooterTop = height;
        return;
      }
      const rect = ov.getBoundingClientRect();
      cachedFooterTop = rect.top;
      const overFooter = rect.top <= 96;
      const scrolled = window.scrollY > 32;
      setAttrIfChanged(topbarRef.current, 'data-over-overview', overFooter ? 'true' : 'false');
      setAttrIfChanged(topbarRef.current, 'data-scrolled', scrolled ? 'true' : 'false');
      setControlHidden(chapterRailRef.current, rect.top <= window.innerHeight * 0.55);
    };

    if (typeof IntersectionObserver !== 'undefined' && overviewRef.current) {
      overviewObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          syncOverviewChrome();
          // Only treat #overview as occluding the fixed canvas if it truly spans the full viewport
          // (never freeze the canvas just because the ~345px footer is fully visible at the bottom!).
          const occluded =
            entry.isIntersecting &&
            entry.boundingClientRect.top <= 4 &&
            entry.boundingClientRect.bottom >= window.innerHeight - 4;
          if (occluded !== overviewOccludesCanvas) {
            overviewOccludesCanvas = occluded;
            if (occluded && rafId !== null && Math.abs(targetScroll - scrollProgress) <= 0.001) {
              window.cancelAnimationFrame(rafId);
              rafId = null;
            } else if (!occluded) {
              startLoop();
            }
          }
        },
        { threshold: [0, 0.25, 0.75, 1.0] },
      );
      overviewObserver.observe(overviewRef.current);
    }
    if (typeof ResizeObserver !== 'undefined' && overviewRef.current) {
      overviewResizeObserver = new ResizeObserver(() => {
        recomputeScrollBounds();
        syncOverviewChrome();
      });
      overviewResizeObserver.observe(overviewRef.current);
      const hero = chapterInnerRefs.current[0];
      if (hero) overviewResizeObserver.observe(hero);
    }

    themeSyncRef.current = (nextDark: boolean) => {
      isDark = nextDark;
      themeBlend = nextDark ? 1.0 : 0.0;
      renderFrame(performance.now(), reducedMotion);
    };

    const onResize = () => {
      resize();
      syncOverviewChrome();
      if (reducedMotion) renderFrame(performance.now(), true);
    };

    const onScroll = () => {
      targetScroll = readScrollRatio();
      syncOverviewChrome();
      if (reducedMotion) {
        renderFrame(performance.now(), true);
      } else if (rafId === null) {
        startLoop();
      }
    };
    syncOverviewChrome();

    const onPointerMove = (e: PointerEvent) => {
      pointerActive = true;
      ptrTargetX = e.clientX;
      ptrTargetY = e.clientY;
    };

    const onPointerDown = () => {
      pointerDown = true;
    };

    const onPointerUp = () => {
      pointerDown = false;
    };

    const onPointerLeave = () => {
      pointerActive = false;
      pointerDown = false;
    };

    const onVisibilityChange = () => {
      if (document.hidden && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      } else if (!document.hidden) {
        startLoop();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      lastTypographyScroll = -1;
      if (reducedMotion && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        renderFrame(performance.now(), true);
      } else {
        startLoop();
      }
    };

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionMq?.addEventListener?.('change', onMotionChange);

    // Render frame 0 synchronously so there is NEVER a blank or black frame;
    // defer continuous rAF startup on narrow mobile viewports to cut initial TBT.
    renderFrame(performance.now(), true);
    let mobileIdleHandle: number | null = null;
    let mobileDelayTimer: number | null = null;
    if (isNarrowMobile && !reducedMotion) {
      const winWithIdle = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof winWithIdle.requestIdleCallback === 'function') {
        mobileIdleHandle = winWithIdle.requestIdleCallback(() => startLoop(), { timeout: 600 });
      } else {
        mobileDelayTimer = window.setTimeout(() => startLoop(), 250);
      }
    } else {
      startLoop();
    }

    teardownEngine = () => {
      disposed = true;
      themeSyncRef.current = null;
      canvasObserver?.disconnect();
      overviewObserver?.disconnect();
      overviewResizeObserver?.disconnect();
      if (mobileIdleHandle !== null) {
        const winWithIdle = window as Window & { cancelIdleCallback?: (id: number) => void };
        winWithIdle.cancelIdleCallback?.(mobileIdleHandle);
      }
      if (mobileDelayTimer !== null) {
        window.clearTimeout(mobileDelayTimer);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionMq?.removeEventListener?.('change', onMotionChange);
    };
    };

    // Yield to hydration before allocating mobile particle buffers.
    if (window.innerWidth <= 640) {
      deferTimer = window.setTimeout(initEngine, 80);
    } else {
      initEngine();
    }

    return () => {
      cancelledBeforeInit = true;
      if (deferTimer !== null) {
        window.clearTimeout(deferTimer);
      }
      teardownEngine?.();
    };
  }, []);

  const handleThemeClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      cycleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
    [cycleTheme],
  );

  const [langMenuOpen, setLangMenuOpen] = React.useState(false);
  const langMenuRef = React.useRef<HTMLDivElement | null>(null);
  const langTriggerRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!langMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLangMenuOpen(false);
        langTriggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [langMenuOpen]);

  const scrollToChapter = React.useCallback((index: number) => {
    const target = chapterRefs.current[index];
    if (!target) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth' });
  }, []);

  const themeLabel =
    themePreference === 'system'
      ? t.nav.themeSystem
      : themePreference === 'dark'
        ? t.nav.themeDark
        : t.nav.themeLight;
  const nextThemeLabel =
    themePreference === 'system'
      ? t.nav.themeDark
      : themePreference === 'dark'
        ? t.nav.themeLight
        : t.nav.themeSystem;
  const themeAriaLabel = formatMessage(t.nav.themeSwitchTemplate, {
    theme: t.nav.theme,
    current: themeLabel,
    next: nextThemeLabel,
  });

  const ThemeIcon =
    themePreference === 'system' ? Monitor : themePreference === 'dark' ? Moon : Sun;

  const langAriaLabel = `${LOCALE_META[locale].shortLabel} · ${t.nav.language}: ${LOCALE_META[locale].nativeName}`;

  const chapterAriaLabels = [
    `${t.landing.ch1Line1} ${t.landing.ch1Line2}`,
    t.landing.ch2Headline,
    `${t.landing.ch3Line1} ${t.landing.ch3Line2}`,
    `${t.landing.ch4Line1} ${t.landing.ch4Line2}`,
  ] as const;

  const footerCopy = t.extras.landing;

  return (
    <div className="lusion-root" dir="ltr">
      {/* Fixed Living Lusion/Stripe Spring-Physics Particle & Silk Trail Canvas */}
      <canvas ref={canvasRef} className="lusion-canvas" data-chapter="1" aria-hidden="true" />

      {/* Minimal Floating 3D-Projected Clickable Modality Labels (Chapter 3) */}
      <div className="lusion-orbital-labels">
        {ORBITAL_MODALITIES.map((mod, idx) => (
          <Link
            key={mod.href}
            href={localizePath(mod.href, locale)}
            rel={mod.href.includes('?') ? 'nofollow' : undefined}
            prefetch={false}
            ref={(el) => {
              orbitLabelRefs.current[idx] = el;
            }}
            className="lusion-orbit-label"
            data-ring={mod.ring}
            data-tone={mod.tone}
            tabIndex={-1}
            aria-hidden="true"
          >
            <span className="lusion-orbit-label-dot" aria-hidden="true" />
            <span>{footerCopy[mod.labelKey]}</span>
          </Link>
        ))}
      </div>

      {/* Minimal Floating Top Bar */}
      <header ref={topbarRef} className="lusion-topbar" data-over-overview="false" data-scrolled="false">
        <a
          className="lusion-brand"
          href="#chapter-1"
          aria-label={t.nav.homeAriaLabel}
          onClick={(e) => {
            e.preventDefault();
            scrollToChapter(0);
          }}
        >
          <svg
            className="lusion-brand-mark"
            width="30"
            height="30"
            viewBox="0 0 64 64"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="1.5"
              width="61"
              height="61"
              rx="15"
              fill="var(--lusion-icon-bg)"
              stroke="var(--lusion-icon-stroke)"
              strokeWidth="1.5"
            />
            <g transform="translate(6.4 6.4)" color="var(--lusion-icon-bracket)">
              <WiresealLogo size={51.2} />
            </g>
          </svg>
          <span className="lusion-brand-name">Wireseal</span>
        </a>

        <div className="lusion-nav-actions">
          <div ref={langMenuRef} className="relative">
            <button
              ref={langTriggerRef}
              type="button"
              className="lusion-lang-btn"
              aria-haspopup="menu"
              aria-expanded={langMenuOpen}
              onClick={() => setLangMenuOpen((prev) => !prev)}
              aria-label={langAriaLabel}
              title={langAriaLabel}
              data-landing-lang="true"
            >
              {LOCALE_META[locale].shortLabel}
            </button>
            {langMenuOpen && (
              <div
                role="menu"
                aria-label={t.nav.language}
                dir={isRtl ? 'rtl' : 'ltr'}
                className="lusion-popover-in absolute end-0 top-full z-50 mt-2 grid w-64 grid-cols-2 gap-1 rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl backdrop-blur-xl"
              >
                {SUPPORTED_LOCALES.map((code) => {
                  const meta = LOCALE_META[code];
                  const active = code === locale;
                  return (
                    <button
                      key={code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        setLocale(code);
                        setLangMenuOpen(false);
                        langTriggerRef.current?.focus();
                      }}
                      className={
                        active
                          ? 'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-start text-xs font-semibold text-primary-foreground transition-colors'
                          : 'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-start text-xs text-foreground transition-colors hover:bg-surface-hover'
                      }
                    >
                      <span className="truncate">{meta.nativeName}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-75">
                        {meta.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            className="lusion-icon-btn"
            onClick={handleThemeClick}
            aria-label={themeAriaLabel}
            title={themeAriaLabel}
            data-landing-theme="true"
          >
            <ThemeIcon className="size-4" aria-hidden="true" />
          </button>

          <a
            href={githubRepoUrl}
            target="_blank"
            rel="noopener"
            onClick={() => {
              void trackFunnelEvent('wireseal_github_outbound', { source: 'landing' });
            }}
            className="lusion-star-pill"
            aria-label={t.chat.starCta}
            title={t.chat.starCta}
            data-landing-github="true"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-3.5 shrink-0">
              <path d="M12 0.296C5.37 0.296 0 5.67 0 12.297c0 5.302 3.438 9.8 8.205 11.387.6.111.82-.261.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.51 11.51 0 0 1 12 6.1c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222 0 1.606-.014 2.898-.014 3.293 0 .319.216.694.825.576C20.565 22.092 24 17.592 24 12.297 24 5.67 18.627 0.296 12 0.296Z" />
            </svg>
            <span className="lusion-star-pill-label">{t.chat.starCta}</span>
            <span className="lusion-star-pill-sep" aria-hidden="true" />
            <Star className="lusion-star-pill-star size-3.5 shrink-0" aria-hidden="true" />
          </a>

          <Link href={localizePath('/models', locale)} prefetch={false} className="lusion-cta-pill">
            <span>{t.landing.openModels}</span>
            <span className="lusion-cta-arrow" aria-hidden="true">
              &rarr;
            </span>
          </Link>
        </div>
      </header>

      {/* Quiet Chapter Progress Rail */}
      <nav ref={chapterRailRef} className="lusion-chapter-rail" aria-label="Chapters">
        {chapterAriaLabels.map((label, idx) => (
          <button
            key={idx}
            ref={(el) => {
              railDotRefs.current[idx] = el;
            }}
            className="lusion-rail-dot"
            type="button"
            data-chapter={idx}
            data-active={idx === 0 ? 'true' : 'false'}
            aria-current={idx === 0 ? 'step' : undefined}
            aria-label={label}
            onClick={() => scrollToChapter(idx)}
          />
        ))}
      </nav>

      {/* 4 Minimalist Editorial Chapters */}
      <main id="main-content" className="lusion-main">
        <section
          id="chapter-1"
          ref={(el) => {
            chapterRefs.current[0] = el;
          }}
          className="lusion-chapter lusion-chapter--hero"
          data-chapter-idx="0"
        >
          <div
            ref={(el) => {
              chapterInnerRefs.current[0] = el;
            }}
            dir={isRtl ? 'rtl' : 'ltr'}
            className="lusion-chapter-inner"
          >
            <h1 className="lusion-headline">
              {t.landing.ch1Line1} <br />
              {t.landing.ch1Line2}
              <span className="lusion-emerald-dot">.</span>
            </h1>
            <p className="lusion-subtitle">{t.landing.ch1Subtitle}</p>
            <div className="lusion-hero-actions">
              <Link href={localizePath('/models', locale)} prefetch={false} className="lusion-cta-pill lusion-cta-pill-lg">
                <span>{t.landing.openModels}</span>
                <span className="lusion-cta-arrow" aria-hidden="true">
                  &rarr;
                </span>
              </Link>
              <button
                type="button"
                className="lusion-cta-secondary"
                onClick={() => openKeyModal()}
              >
                {t.landing.getFreeKey}
              </button>
            </div>
          </div>
          <button
            ref={scrollCueRef}
            type="button"
            className="lusion-scroll-cue"
            aria-label={t.landing.scrollCue}
            onClick={() => scrollToChapter(1)}
          >
            <span className="lusion-scroll-cue-text">{t.landing.scrollCue}</span>
            <span className="lusion-scroll-cue-line" aria-hidden="true" />
          </button>
        </section>

        <section
          id="chapter-2"
          ref={(el) => {
            chapterRefs.current[1] = el;
          }}
          className="lusion-chapter lusion-chapter--highway"
          data-chapter-idx="1"
        >
          <div
            ref={(el) => {
              chapterInnerRefs.current[1] = el;
            }}
            dir={isRtl ? 'rtl' : 'ltr'}
            className="lusion-chapter-inner"
          >
            <h2 className="lusion-headline">
              {t.landing.ch2Headline}
              <span className="lusion-emerald-dot">.</span>
            </h2>
            <p className="lusion-subtitle">{t.landing.ch2Subtitle}</p>
          </div>
        </section>

        <section
          id="chapter-3"
          ref={(el) => {
            chapterRefs.current[2] = el;
          }}
          className="lusion-chapter lusion-chapter--modalities"
          data-chapter-idx="2"
        >
          <div
            ref={(el) => {
              chapterInnerRefs.current[2] = el;
            }}
            dir={isRtl ? 'rtl' : 'ltr'}
            className="lusion-chapter-inner"
          >
            <h2 className="lusion-headline">
              {t.landing.ch3Line1} <br />
              <span className="lusion-nowrap">
                {t.landing.ch3Line2}
                <span className="lusion-emerald-dot">.</span>
              </span>
            </h2>
            <p className="lusion-subtitle">{t.landing.ch3Subtitle}</p>
          </div>
        </section>

        <section
          id="chapter-4"
          ref={(el) => {
            chapterRefs.current[3] = el;
          }}
          className="lusion-chapter lusion-chapter--portal"
          data-chapter-idx="3"
        >
          <div
            ref={(el) => {
              chapterInnerRefs.current[3] = el;
            }}
            dir={isRtl ? 'rtl' : 'ltr'}
            className="lusion-chapter-inner"
          >
            <h2 className="lusion-headline">
              {t.landing.ch4Line1} <br />
              {t.landing.ch4Line2}
              <span className="lusion-emerald-dot">.</span>
            </h2>
            <p className="lusion-subtitle">{t.landing.ch4Subtitle}</p>
            <Link href={localizePath('/models', locale)} prefetch={false} className="lusion-cta-pill lusion-cta-pill-portal">
              <span>{t.landing.openModels}</span>
              <span className="lusion-cta-arrow" aria-hidden="true">
                &rarr;
              </span>
            </Link>
          </div>
        </section>

        {/* Clean Minimal 4-Column Architectural Footer */}
        <section
          id="overview"
          ref={overviewRef}
          dir={isRtl ? 'rtl' : 'ltr'}
          aria-label="Wireseal Directory"
          className="pointer-events-auto relative z-20 w-full border-t border-border bg-background"
        >
          <div className="mx-auto w-full max-w-[1160px] px-6 py-8 sm:px-10 sm:py-12 sm:pt-20">
            <footer
              aria-label="Wireseal links"
              className="grid grid-cols-2 gap-8 text-xs sm:grid-cols-4"
            >
              <div className="space-y-2.5">
                <h3
                  className={
                    locale === 'en'
                      ? 'font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground'
                      : 'text-[11px] font-semibold tracking-normal text-muted-foreground'
                  }
                >
                  {footerCopy.colPlatform}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  <li><Link href={localizePath('/models', locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.models}</Link></li>
                  <li><Link href={localizePath('/chat', locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.chat}</Link></li>
                  <li><Link href={localizePath('/keys', locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.keys}</Link></li>
                  <li><Link href={localizePath('/verify', locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.verify}</Link></li>
                  <li><Link href={localizePath('/connect', locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.connect}</Link></li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3
                  className={
                    locale === 'en'
                      ? 'font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground'
                      : 'text-[11px] font-semibold tracking-normal text-muted-foreground'
                  }
                >
                  {footerCopy.colFlagship}
                </h3>
                <FlagshipLinks flagshipCandidates={flagshipCandidates} />
              </div>

              <div className="space-y-2.5">
                <h3
                  className={
                    locale === 'en'
                      ? 'font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground'
                      : 'text-[11px] font-semibold tracking-normal text-muted-foreground'
                  }
                >
                  {footerCopy.colGuides}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  {HOME_GUIDE_LINKS.map((item) => (
                    <li key={item.href}>
                      <Link href={localizePath(item.href, locale)} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">
                        {footerCopy[item.key]}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3
                  className={
                    locale === 'en'
                      ? 'font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground'
                      : 'text-[11px] font-semibold tracking-normal text-muted-foreground'
                  }
                >
                  {footerCopy.colResources}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  <li>
                    <Link
                      href={localizePath('/status', locale)}
                      prefetch={false}
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      {t.nav.status}
                    </Link>
                  </li>
                  <li>
                    <a
                      href="/openapi.json"
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      OpenAPI 3.1
                    </a>
                  </li>
                  <li>
                    <a
                      href="/llms.txt"
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      llms.txt
                    </a>
                  </li>
                  <li>
                    <Link
                      href={localizePath('/security', locale)}
                      prefetch={false}
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      {t.common.security}
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/privacy"
                      prefetch={false}
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      {t.common.privacy}
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/terms"
                      prefetch={false}
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      {t.common.terms}
                    </Link>
                  </li>
                  <li>
                    <a
                      href={githubRepoUrl}
                      target="_blank"
                      rel="noopener"
                      onClick={() => {
                        void trackFunnelEvent('wireseal_github_outbound', { source: 'landing' });
                      }}
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      GitHub
                    </a>
                  </li>
                  <li>
                    <a
                      href={WIRESEAL_X_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-footer-x="true"
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      X
                    </a>
                  </li>
                  <li>
                    <a
                      href={WIRESEAL_LINKEDIN_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-footer-linkedin="true"
                      className="inline-flex min-h-6 items-center hover:text-foreground"
                    >
                      LinkedIn
                    </a>
                  </li>
                </ul>
              </div>
            </footer>
          </div>
        </section>
      </main>
    </div>
  );
}
