'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useWireseal } from './app-providers';
import { formatMessage, LOCALE_META, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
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
  readonly label: Readonly<Record<Locale, string>>;
  readonly tone: 'silver' | 'emerald';
  readonly href: string;
}

const ORBITAL_MODALITIES: readonly OrbitalModality[] = [
  { ring: 0, label: { en: 'LLM', fa: 'مدل زبانی', zh: '大语言模型', es: 'LLM' }, tone: 'silver', href: '/models' },
  { ring: 1, label: { en: 'Decision', fa: 'تصمیم‌گیری', zh: '决策模型', es: 'Decisión' }, tone: 'emerald', href: '/models?tab=decision' },
  { ring: 2, label: { en: 'Image', fa: 'تصویر', zh: '图像生成', es: 'Imagen' }, tone: 'silver', href: '/models?tab=image' },
  { ring: 3, label: { en: 'Audio', fa: 'صدا', zh: '音频语音', es: 'Audio' }, tone: 'emerald', href: '/models?tab=audio' },
  { ring: 4, label: { en: '3D', fa: 'سه‌بعدی', zh: '3D 建模', es: '3D' }, tone: 'silver', href: '/models?tab=3d-video' },
  { ring: 5, label: { en: 'RAG', fa: 'جستجوی معنایی', zh: '向量检索', es: 'RAG' }, tone: 'emerald', href: '/models?tab=rag-ocr' },
] as const;

interface OverviewStrings {
  readonly heading: string;
  readonly subheading: string;
  readonly colCapability: string;
  readonly colWireseal: string;
  readonly colOpenRouter: string;
  readonly colLiteLLM: string;
  readonly rows: readonly {
    readonly feature: string;
    readonly wireseal: string;
    readonly openrouter: string;
    readonly litellm: string;
  }[];
  readonly colPlatform: string;
  readonly colFlagship: string;
  readonly colGuides: string;
  readonly colResources: string;
  readonly pricingLabel: string;
}

const OVERVIEW_COPY: Readonly<Record<Locale, OverviewStrings>> = {
  en: {
    heading: 'One endpoint for free AI providers',
    subheading: 'Zero-card free pools · 0% BYOK markup · Ed25519 receipts',
    colCapability: 'Capability',
    colWireseal: 'Wireseal',
    colOpenRouter: 'OpenRouter',
    colLiteLLM: 'LiteLLM',
    rows: [
      {
        feature: 'BYOK markup',
        wireseal: '0% (Dec 2026 policy; $0.00)',
        openrouter: '5% BYOK fee above 1M req/mo (Dec 2026)',
        litellm: 'Self-hosted / paid enterprise',
      },
      {
        feature: 'Zero-card free providers',
        wireseal: 'Recurring zero-card pools + auto-failover',
        openrouter: '1 aggregator (capped free routes)',
        litellm: 'DIY provider credentials',
      },
      {
        feature: 'Model proof',
        wireseal: 'Ed25519 receipts + Merkle log',
        openrouter: 'None',
        litellm: 'None',
      },
      {
        feature: 'Secret shield (:redact)',
        wireseal: 'Built-in RAM-only redaction',
        openrouter: 'None',
        litellm: 'Paid / custom guardrails',
      },
      {
        feature: 'Live web search (:online)',
        wireseal: 'Included ($0.00 modifier)',
        openrouter: '$4 / 1,000 results',
        litellm: 'External tool integration',
      },
    ],
    colPlatform: 'Platform',
    colFlagship: 'Flagship Models',
    colGuides: 'Guides & Compare',
    colResources: 'Resources',
    pricingLabel: 'Pricing (0% Fee)',
  },
  fa: {
    heading: 'یک اندپوینت واحد برای ارائه‌دهندگان رایگان هوش مصنوعی',
    subheading: 'منابع بدون کارت بانکی · ۰٪ کارمزد BYOK · رسیدهای رمزنگاری Ed25519',
    colCapability: 'قابلیت',
    colWireseal: 'Wireseal',
    colOpenRouter: 'OpenRouter',
    colLiteLLM: 'LiteLLM',
    rows: [
      {
        feature: 'کارمزد BYOK',
        wireseal: '۰٪ (سیاست دسامبر ۲۰۲۶؛ رایگان)',
        openrouter: '۵٪ کارمزد BYOK بالای ۱M درخواست/ماه (دسامبر ۲۰۲۶)',
        litellm: 'نیاز به میزبانی شخصی / سازمانی',
      },
      {
        feature: 'منابع رایگان بدون کارت',
        wireseal: 'چندین منبع رایگان + سوئیچ خودکار',
        openrouter: 'یک تجمیع‌کننده (سهمیه محدود)',
        litellm: 'تنظیم دستی تک‌تک ارائه‌دهندگان',
      },
      {
        feature: 'اثبات اصالت مدل',
        wireseal: 'رسید Ed25519 + لاگ شفافیت مرکل',
        openrouter: 'ندارد',
        litellm: 'ندارد',
      },
      {
        feature: 'سپر محرمانگی (:redact)',
        wireseal: 'حذف خودکار کلیدها در حافظه RAM',
        openrouter: 'ندارد',
        litellm: 'نیازمند ماژول پولی / دستی',
      },
      {
        feature: 'جستجوی زنده وب (:online)',
        wireseal: 'رایگان (داخلی)',
        openrouter: '۴ دلار به ازای ۱۰۰۰ جستجو',
        litellm: 'نیازمند ابزار جداگانه',
      },
    ],
    colPlatform: 'پلتفرم',
    colFlagship: 'مدل‌های پرچم‌دار',
    colGuides: 'راهنماها و مقایسه',
    colResources: 'منابع توسعه‌دهندگان',
    pricingLabel: 'تعرفه (۰٪ کارمزد)',
  },
  zh: {
    heading: '一个端点，统一免卡免费 AI 提供商',
    subheading: '免卡免费配额池 · 0% BYOK 加价 · Ed25519 加密回执',
    colCapability: '能力',
    colWireseal: 'Wireseal',
    colOpenRouter: 'OpenRouter',
    colLiteLLM: 'LiteLLM',
    rows: [
      {
        feature: 'BYOK 加价',
        wireseal: '0%（2026 年 12 月政策；$0.00）',
        openrouter: '超过 100 万次/月收 5% BYOK 费（2026 年 12 月）',
        litellm: '自托管 / 付费企业版',
      },
      {
        feature: '免卡免费提供商',
        wireseal: '多池聚合 + 自动故障转移',
        openrouter: '单一聚合器（限额较紧）',
        litellm: '自行配置各提供商密钥',
      },
      {
        feature: '模型真实性证明',
        wireseal: 'Ed25519 回执 + Merkle 透明日志',
        openrouter: '无',
        litellm: '无',
      },
      {
        feature: '密钥脱敏 (:redact)',
        wireseal: '内置纯内存可逆脱敏',
        openrouter: '无',
        litellm: '付费 / 自定义护栏',
      },
      {
        feature: '实时联网搜索 (:online)',
        wireseal: '免费内置 ($0.00)',
        openrouter: '$4 / 1,000 次结果',
        litellm: '需外部工具集成',
      },
    ],
    colPlatform: '平台',
    colFlagship: '旗舰模型',
    colGuides: '指南与对比',
    colResources: '开发者资源',
    pricingLabel: '定价（0% 加价）',
  },
  es: {
    heading: 'Un solo endpoint para proveedores de IA gratis',
    subheading: 'Pools gratis sin tarjeta · 0% margen BYOK · Recibos Ed25519',
    colCapability: 'Capacidad',
    colWireseal: 'Wireseal',
    colOpenRouter: 'OpenRouter',
    colLiteLLM: 'LiteLLM',
    rows: [
      {
        feature: 'Comisión BYOK',
        wireseal: '0% (política dic. 2026; $0.00)',
        openrouter: '5% tarifa BYOK > 1M req/mes (dic. 2026)',
        litellm: 'Autoalojado / plan de pago',
      },
      {
        feature: 'Proveedores gratis sin tarjeta',
        wireseal: 'Múltiples pools + conmutación automática',
        openrouter: '1 agregador (rutas limitadas)',
        litellm: 'Configuración manual por proveedor',
      },
      {
        feature: 'Prueba de modelo',
        wireseal: 'Recibos Ed25519 + log Merkle',
        openrouter: 'Ninguna',
        litellm: 'Ninguna',
      },
      {
        feature: 'Escudo de secretos (:redact)',
        wireseal: 'Redacción integrada solo en RAM',
        openrouter: 'Ninguna',
        litellm: 'De pago / personalizado',
      },
      {
        feature: 'Búsqueda web en vivo (:online)',
        wireseal: 'Incluida ($0.00)',
        openrouter: '$4 / 1,000 resultados',
        litellm: 'Integración externa',
      },
    ],
    colPlatform: 'Plataforma',
    colFlagship: 'Modelos Insignia',
    colGuides: 'Guías y Comparativas',
    colResources: 'Recursos',
    pricingLabel: 'Precios (0% tarifa)',
  },
};

const HERO_ACCESS_STRIP: Readonly<Record<Locale, readonly [string, string, string]>> = {
  en: ['No-signup pools', '1-click OAuth', 'Free BYOK (0% fee)'],
  fa: ['منابع بدون ثبت‌نام', 'اتصال یک‌کلیکی OAuth', 'کلید رایگان BYOK (۰٪)'],
  zh: ['免注册云池', '一键 OAuth', '免费 BYOK（0% 加价）'],
  es: ['Pools sin registro', 'OAuth en 1 clic', 'BYOK gratis (0%)'],
};

const HOME_HUB_LINKS = [
  { href: '/developers', label: 'API & Developer Portal' },
  { href: '/free-ai-api', label: 'Free AI API' },
  { href: '/providers', label: 'Zero-Card Providers' },
  { href: '/compare', label: 'All Gateway Comparisons' },
  { href: '/compare/openrouter-vs-wireseal', label: 'OpenRouter vs Wireseal' },
  { href: '/compare/litellm-vs-wireseal', label: 'LiteLLM vs Wireseal' },
  { href: '/guides/free-claude-code-api', label: 'Free Claude Code API' },
  { href: '/guides/free-cursor-api', label: 'Free Cursor API' },
  { href: '/about', label: 'About & Licensing' },
  { href: '/contact', label: 'Support & Contact' },
] as const;

const HOME_FLAGSHIP_MODELS = [
  { href: '/models/openai/gpt-6.2-sol', label: 'OpenAI GPT-6.2 Sol' },
  { href: '/models/deepseek/deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash' },
  { href: '/models/google/gemini-helium', label: 'Google Gemini Helium' },
  { href: '/models/moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
  { href: '/models/z-ai/glm-5.3-free', label: 'Z.ai GLM-5.3' },
  { href: '/models/qwen/qwen3.8-27b', label: 'Qwen3.8 27B' },
  { href: '/models/google/gemma-4-31b-it-free', label: 'Google Gemma 4 31B' },
  { href: '/models/nvidia/nemotron-3.5-super-vl-free', label: 'NVIDIA Nemotron 3.5 Super VL' },
] as const;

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

function createPinpointSprite(
  coreRgb: string,
  midRgb: string,
  outerRgb: string,
  size: number,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, `rgba(${coreRgb}, 1)`);
  grad.addColorStop(0.16, `rgba(${coreRgb}, 0.92)`);
  grad.addColorStop(0.32, `rgba(${midRgb}, 0.32)`);
  grad.addColorStop(0.62, `rgba(${outerRgb}, 0.08)`);
  grad.addColorStop(1.0, `rgba(${outerRgb}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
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

function computeMorphWeights(s: number): readonly [number, number, number, number] {
  const t01 = smoothstep(0.11, 0.29, s);
  const t12 = smoothstep(0.45, 0.61, s);
  const t23 = smoothstep(0.75, 0.90, s);
  return [1 - t01, t01 * (1 - t12), t12 * (1 - t23), t23];
}

function getFailoverState(timeSec: number): {
  readonly failedLane: number;
  readonly altLane: number;
  readonly strength: number;
  readonly phase: number;
} {
  const period = 4.4;
  const phase = ((timeSec + 0.65) % period) / period;
  const cycleIdx = Math.floor((timeSec + 0.65) / period);
  const failedLane = FAILING_ORDER[cycleIdx % FAILING_ORDER.length] ?? 2;
  const altLane = failedLane < LANE_COUNT - 1 ? failedLane + 1 : failedLane - 1;
  const fadeIn = smoothstep(0.0, 0.08, phase);
  const fadeOut = 1 - smoothstep(0.92, 1.0, phase);
  return { failedLane, altLane, strength: Math.max(0.22, fadeIn * fadeOut), phase };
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

export function LandingLusionFlow() {
  const router = useRouter();
  const { theme, themePreference, cycleTheme, openKeyModal, githubRepoUrl } = useWireseal();
  const { locale, isRtl, setLocale, t } = useI18n();

  const [demoPhase, setDemoPhase] = React.useState<'idle' | 'running-429' | 'done'>('idle');
  const [demoZdrOnly, setDemoZdrOnly] = React.useState(false);
  const demoTimersRef = React.useRef<number[]>([]);

  React.useEffect(() => {
    return () => {
      for (const id of demoTimersRef.current) {
        window.clearTimeout(id);
      }
      demoTimersRef.current = [];
    };
  }, []);

  const runRecoveryDemo = React.useCallback(() => {
    for (const id of demoTimersRef.current) {
      window.clearTimeout(id);
    }
    demoTimersRef.current = [];
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setDemoPhase('done');
      return;
    }
    setDemoPhase('running-429');
    const tDone = window.setTimeout(() => {
      setDemoPhase('done');
    }, 520);
    demoTimersRef.current.push(tDone);
  }, []);

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const scrollCueRef = React.useRef<HTMLDivElement | null>(null);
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
  initialThemeRef.current = theme;

  // Backward-compat redirect: /?tab=... or /?model=... or /?compare=... -> /models?...
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('tab') || params.has('model') || params.has('compare')) {
      router.replace(`/models${window.location.search}${window.location.hash}`);
    }
  }, [router]);

  // Synchronously snap canvas palette on theme change so radial View Transitions capture the new theme cleanly
  useIsomorphicLayoutEffect(() => {
    themeSyncRef.current?.(theme === 'dark');
  }, [theme]);

  // Main 1,860-particle Spring-Physics + Batched Silk Velocity Trail Canvas Engine
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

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
    let activeN = isNarrowMobile ? 160 : width <= 1024 ? 900 : N;
    let cachedMaxScroll = 1;

    const recomputeScrollBounds = () => {
      const docMax = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ch4Top = chapterRefs.current[3]?.offsetTop ?? 0;
      cachedMaxScroll = Math.max(1, ch4Top > 0 ? Math.min(ch4Top, docMax) : docMax);
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      isNarrowMobile = width < 768;
      dpr = Math.min(window.devicePixelRatio || 1, isNarrowMobile ? 1 : 2);
      activeN = isNarrowMobile ? 160 : width <= 1024 ? 900 : N;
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

    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionMq.matches;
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
        const center = CHAPTER_CENTERS[i] ?? 0;
        const d = Math.abs(s - center);
        if (d < bestDist) {
          bestDist = d;
          activeIdx = i;
        }
      }

      for (let i = 0; i < 4; i++) {
        const center = CHAPTER_CENTERS[i] ?? 0;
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
        if (railDot) {
          railDot.setAttribute('data-active', i === activeIdx ? 'true' : 'false');
        }
      }

      if (scrollCueRef.current) {
        scrollCueRef.current.setAttribute('data-hidden', s > 0.06 ? 'true' : 'false');
      }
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
      const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraRadius);
      aura.addColorStop(
        0.0,
        `rgba(16, 185, 129, ${(emAlpha * (0.88 + w3 * 0.45)).toFixed(3)})`,
      );
      aura.addColorStop(0.36, `rgba(16, 185, 129, ${(emAlpha * 0.34).toFixed(3)})`);
      aura.addColorStop(0.74, `rgba(148, 163, 184, ${(silAlpha * 0.22).toFixed(3)})`);
      aura.addColorStop(1.0, 'rgba(16, 185, 129, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, width, height);

      const offX = width * (0.18 + w3 * 0.32);
      const offY = height * (0.24 + w1 * 0.44);
      const sheen = ctx.createRadialGradient(offX, offY, 0, offX, offY, width * 0.5);
      sheen.addColorStop(
        0.0,
        themeBlend > 0.5 ? 'rgba(220, 228, 244, 0.036)' : 'rgba(5, 150, 105, 0.036)',
      );
      sheen.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, width, height);

      // State 0: Precision Hairline Wireframe on L5 Stepped Harness Seal
      if (w0 > 0.04) {
        const rotY = Math.sin(t * 0.48) * 0.24 + ptrNormX * 0.22;
        const rotX = Math.cos(t * 0.36) * 0.14 - ptrNormY * 0.16;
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
          const isAlt = l === failover.altLane && failover.strength > 0.05;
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
            ctx.strokeStyle = `rgba(16, 185, 129, ${(w1 * (0.3 + failover.strength * 0.38)).toFixed(3)})`;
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

        if (failover.strength > 0.08) {
          const zFrom = (failover.failedLane - 3) * 0.08;
          const zTo = (failover.altLane - 3) * 0.08;

          ctx.beginPath();
          for (let k = 0; k <= 34; k++) {
            const u = k / 34;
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
          ctx.strokeStyle = `rgba(52, 211, 153, ${(w1 * failover.strength * 0.72).toFixed(3)})`;
          ctx.lineWidth = 2.1;
          ctx.stroke();

          const wallX = xStart + (xEnd - xStart) * 0.42;
          const wallY = highwayLaneY(failover.failedLane, wallX, t);
          const wp = project3D(wallX, wallY, zFrom, cx, cy, scale);
          ctx.beginPath();
          ctx.moveTo(wp.sx, wp.sy - 11);
          ctx.lineTo(wp.sx, wp.sy + 11);
          ctx.strokeStyle = `rgba(239, 68, 68, ${(w1 * failover.strength * 0.55).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.stroke();

          const nodeX = xStart + (xEnd - xStart) * 0.08;
          const nodeY = highwayLaneY(failover.failedLane, nodeX, t);
          const np = project3D(nodeX, nodeY, zFrom, cx, cy, scale);
          const pulseR = 6.5 + Math.sin(t * 5.0) * 2.0;
          ctx.beginPath();
          ctx.arc(np.sx, np.sy, pulseR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(16, 185, 129, ${(w1 * failover.strength * 0.75).toFixed(3)})`;
          ctx.lineWidth = 1.25;
          ctx.stroke();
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
            const ax = p.sx + (dx / len) * pushOut;
            const ay = p.sy + (dy / len) * pushOut;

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
            const maxSafeX = isSmallMobile ? width - 92 : width - 116;
            const minSafeY = isSmallMobile ? 74 : 86;
            const maxSafeY = isSmallMobile ? height * 0.53 : height - 42;
            const lx = clamp(ax - (dx < 0 ? 64 : -4), minSafeX, Math.max(minSafeX, maxSafeX));
            const ly = clamp(ay - 12, minSafeY, Math.max(minSafeY, maxSafeY));
            const labelOpacity = smoothstep(0.25, 0.72, w2);
            const interactive = labelOpacity > 0.15;
            const isLabelActive = !reducedMotion && labelOpacity > 0.01;
            if (labelEl.classList.contains('is-active') !== isLabelActive) {
              labelEl.classList.toggle('is-active', isLabelActive);
            }
            labelEl.style.opacity = labelOpacity.toFixed(3);
            labelEl.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
            labelEl.style.pointerEvents = interactive ? 'auto' : 'none';
            labelEl.tabIndex = interactive ? 0 : -1;
            labelEl.setAttribute('aria-hidden', interactive ? 'false' : 'true');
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
            labelEl.setAttribute('aria-hidden', 'true');
          }
        }
      }

      // State 3: Luminous Emerald Portal Halo Caustic Rings framing the final CTA
      if (w3 > 0.04) {
        const innerR = scale * 0.635;
        const midR = scale * 0.765;

        const portalGlow = ctx.createRadialGradient(cx, cy, innerR * 0.78, cx, cy, scale * 1.18);
        portalGlow.addColorStop(0.0, 'rgba(16, 185, 129, 0)');
        portalGlow.addColorStop(
          0.32,
          `rgba(16, 185, 129, ${(w3 * lerp(0.11, 0.24, themeBlend)).toFixed(3)})`,
        );
        portalGlow.addColorStop(
          0.54,
          `rgba(52, 211, 153, ${(w3 * lerp(0.08, 0.16, themeBlend)).toFixed(3)})`,
        );
        portalGlow.addColorStop(1.0, 'rgba(16, 185, 129, 0)');
        ctx.fillStyle = portalGlow;
        ctx.fillRect(0, 0, width, height);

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
      const t = reducedMotion ? 1.15 : elapsed;

      targetScroll = readScrollRatio();
      if (reducedMotion || forceStatic) {
        scrollProgress = targetScroll;
        scrollVelocity = 0;
        themeBlend = isDark ? 1.0 : 0.0;
      } else {
        const prevS = scrollProgress;
        scrollProgress += (targetScroll - scrollProgress) * (1 - Math.exp(-dt * 9.0));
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

      const [w0, w1, w2, w3] = computeMorphWeights(scrollProgress);
      updateChapterTypography(scrollProgress);

      const isDesktop = width > 900;
      const isSmallMobile = width <= 640;
      const minDim = Math.min(width, height);
      const baseScale = isDesktop
        ? minDim * 0.365
        : isSmallMobile
          ? minDim * 0.275
          : minDim * 0.32;

      const c0x = isDesktop ? width * 0.67 : width * 0.5;
      const c0y = isDesktop ? height * 0.51 : isSmallMobile ? height * 0.28 : height * 0.32;
      const c1x = width * 0.5;
      const c1y = isDesktop ? height * 0.61 : isSmallMobile ? height * 0.64 : height * 0.6;
      const c2x = isDesktop ? width * 0.67 : width * 0.5;
      const c2y = isDesktop ? height * 0.52 : isSmallMobile ? height * 0.3 : height * 0.35;
      const c3x = width * 0.5;
      const c3y = isDesktop ? height * 0.5 : isSmallMobile ? height * 0.46 : height * 0.48;

      const cx = c0x * w0 + c1x * w1 + c2x * w2 + c3x * w3;
      const cy = c0y * w0 + c1y * w1 + c2y * w2 + c3y * w3;
      const portalMult = isSmallMobile ? 1.62 : 1.18;
      const scale = baseScale * (0.94 * w0 + 1.05 * w1 + 1.02 * w2 + portalMult * w3);

      const failover = getFailoverState(t);

      drawBackgroundAndConduits(t, w0, w1, w2, w3, cx, cy, scale, failover);

      const s0RotY = Math.sin(t * 0.48) * 0.24 + ptrNormX * 0.22;
      const s0RotX = Math.cos(t * 0.36) * 0.14 - ptrNormY * 0.16;
      const s0Breathe = 1 + Math.sin(t * 1.15) * 0.022;

      const s2TiltX = 1.04 + Math.sin(t * 0.32) * 0.042 - ptrNormY * 0.12;
      const s2TiltY = Math.cos(t * 0.25) * 0.065 + ptrNormX * 0.14;
      const s2TiltZ = -0.21;

      const xSpan = (width / scale) * 0.56;
      const xFailStart = -xSpan * 0.26;
      const xFailEnd = xSpan * 0.24;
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

      for (let i = 0; i < activeN; i++) {
        const seed = pSeed[i] ?? 0;

        // Target 0: 3D Extruded Wireseal L5 Stepped Harness Seal
        let t0x = 0;
        let t0y = 0;
        let t0z = 0;
        let e0 = 0;
        if (w0 > 0.001) {
          const role = s0Role[i] ?? 2;
          let lx = (s0x[i] ?? 0) * s0Breathe;
          let ly = (s0y[i] ?? 0) * s0Breathe;
          let lz = s0z[i] ?? 0;
          if (role === 0) {
            const pulse = 1 + Math.sin(t * 2.2 + seed) * 0.048;
            lx *= pulse;
            ly *= pulse;
            lz *= pulse;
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
            lz += Math.sin(t * 1.4 + lx * 3.5 + seed) * 0.012;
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
          let yNorm = highwayLaneY(lane, xNorm, t) + jY;
          let zNorm = (lane - 3) * 0.08 + jZ;

          const isFailed = lane === failover.failedLane && failover.strength > 0.05;
          const isAlt = lane === failover.altLane && failover.strength > 0.05;

          if (isFailed) {
            if (xNorm > xFailStart) {
              if (i % 20 < 17) {
                const uCurve = smoothstep(xFailStart, xFailEnd, xNorm);
                const yAlt = highwayLaneY(failover.altLane, xNorm, t) + jY;
                const zAlt = (failover.altLane - 3) * 0.08 + jZ;
                yNorm = lerp(yNorm, yAlt, uCurve * failover.strength);
                zNorm = lerp(zNorm, zAlt, uCurve * failover.strength);
                e1 = clamp(uCurve * 1.4 * failover.strength, 0, 1);
              } else {
                dim1 = failover.strength * 0.88;
              }
            }
          } else if (isAlt) {
            e1 = 0.94;
          } else {
            e1 = lane === 3 ? 0.62 : i % 7 === 0 ? 0.38 : 0.0;
          }

          t1x = xNorm;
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

        if (reducedMotion || forceStatic || wrappedHighway) {
          px[i] = tx;
          py[i] = ty;
          pz[i] = tz;
          vx[i] = 0;
          vy[i] = 0;
          vz[i] = 0;
          pEmWeight[i] = targetEm;
          if (wrappedHighway) trailReady[i] = 0;
        } else {
          const morphActivity = 1 - Math.max(w0, w1, w2, w3);
          const swirl = morphActivity * 0.65;
          const stiff = (pStiff[i] ?? 24) * (1 + w1 * 0.65);
          const damp = Math.exp(-(pDamp[i] ?? 8) * dt);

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
        const alpha = clamp(depthAlpha * roleFade * (1 - dimFactor * 0.74), 0.14, 0.96);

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
    };

    let lastMobileDraw = 0;

    const tick = (now: number) => {
      if (
        disposed ||
        document.hidden ||
        reducedMotion ||
        overviewOccludesCanvas ||
        !canvasInView
      ) {
        rafId = null;
        return;
      }
      if (isNarrowMobile && now - lastMobileDraw < 42) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastMobileDraw = now;
      renderFrame(now, false);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed) return;
      if (reducedMotion) {
        renderFrame(performance.now(), true);
        return;
      }
      if (!document.hidden && !overviewOccludesCanvas && canvasInView && rafId === null) {
        lastNow = performance.now();
        lastMobileDraw = lastNow;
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
    if (typeof IntersectionObserver !== 'undefined' && overviewRef.current) {
      overviewObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          const hideRail =
            entry.isIntersecting &&
            (entry.intersectionRatio > 0.12 || entry.boundingClientRect.top <= 80);
          chapterRailRef.current?.setAttribute('data-hidden', hideRail ? 'true' : 'false');
          topbarRef.current?.setAttribute('data-over-overview', hideRail ? 'true' : 'false');
          const occluded =
            entry.isIntersecting &&
            (entry.boundingClientRect.top <= 4 || entry.intersectionRatio > 0.75);
          if (occluded !== overviewOccludesCanvas) {
            overviewOccludesCanvas = occluded;
            if (occluded && rafId !== null) {
              window.cancelAnimationFrame(rafId);
              rafId = null;
            } else if (!occluded) {
              startLoop();
            }
          }
        },
        { threshold: [0, 0.12, 0.4, 0.75, 0.95] },
      );
      overviewObserver.observe(overviewRef.current);
    }
    if (typeof ResizeObserver !== 'undefined' && overviewRef.current) {
      overviewResizeObserver = new ResizeObserver(() => {
        recomputeScrollBounds();
      });
      overviewResizeObserver.observe(overviewRef.current);
    }

    themeSyncRef.current = (nextDark: boolean) => {
      isDark = nextDark;
      themeBlend = nextDark ? 1.0 : 0.0;
      renderFrame(performance.now(), reducedMotion);
    };

    const onResize = () => {
      resize();
      if (reducedMotion) renderFrame(performance.now(), true);
    };

    const onScroll = () => {
      targetScroll = readScrollRatio();
      if (reducedMotion) {
        renderFrame(performance.now(), true);
      }
    };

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
    motionMq.addEventListener('change', onMotionChange);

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

    return () => {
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
      motionMq.removeEventListener('change', onMotionChange);
    };
  }, []);

  const handleThemeClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      cycleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
    [cycleTheme],
  );

  const handleCycleLocale = React.useCallback(() => {
    const idx = SUPPORTED_LOCALES.indexOf(locale);
    const next: Locale = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? 'en';
    setLocale(next);
  }, [locale, setLocale]);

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
    `${t.landing.ch1Eyebrow}: ${t.landing.ch1Line1} ${t.landing.ch1Line2}`,
    `${t.landing.ch2Eyebrow}: ${t.landing.ch2Headline}`,
    `${t.landing.ch3Eyebrow}: ${t.landing.ch3Line1} ${t.landing.ch3Line2}`,
    `${t.landing.ch4Eyebrow}: ${t.landing.ch4Line1} ${t.landing.ch4Line2}`,
  ] as const;

  const overviewCopy = OVERVIEW_COPY[locale] ?? OVERVIEW_COPY.en;

  return (
    <div className="lusion-root" dir="ltr">
      {/* Fixed Living Lusion/Stripe Spring-Physics Particle & Silk Trail Canvas */}
      <canvas ref={canvasRef} className="lusion-canvas" aria-hidden="true" />

      {/* Minimal Floating 3D-Projected Clickable Modality Labels (Chapter 3) */}
      <div className="lusion-orbital-labels">
        {ORBITAL_MODALITIES.map((mod, idx) => (
          <Link
            key={mod.href}
            href={mod.href}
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
            <span>{mod.label[locale] ?? mod.label.en}</span>
          </Link>
        ))}
      </div>

      {/* Minimal Floating Top Bar */}
      <header ref={topbarRef} className="lusion-topbar" data-over-overview="false">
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
            <g transform="translate(6.4 6.4) scale(0.8)">
              <path
                d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z"
                fill="var(--lusion-icon-bracket)"
              />
              <path
                d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z"
                fill="var(--lusion-icon-bracket)"
              />
              <rect
                x="28"
                y="28"
                width="8"
                height="8"
                transform="rotate(45 32 32)"
                fill="#10B981"
              />
            </g>
          </svg>
          <span className="lusion-brand-name">Wireseal</span>
        </a>

        <div className="lusion-nav-actions">
          <button
            type="button"
            className="lusion-lang-btn"
            onClick={handleCycleLocale}
            aria-label={langAriaLabel}
            title={langAriaLabel}
            data-landing-lang="true"
          >
            {LOCALE_META[locale].shortLabel}
          </button>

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

          <Link href="/models" prefetch={false} className="lusion-cta-pill">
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
            aria-label={label}
            onClick={() => scrollToChapter(idx)}
          />
        ))}
      </nav>

      {/* Subtle Scroll Hint (Hero) */}
      <div ref={scrollCueRef} className="lusion-scroll-cue" aria-hidden="true">
        <span className="lusion-scroll-cue-text">{t.landing.scrollCue}</span>
        <span className="lusion-scroll-cue-line" />
      </div>

      {/* 4 Generous 100vh Minimalist Editorial Chapters */}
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
            <div className="lusion-chapter-index">
              <span className="lusion-chapter-index-dot" aria-hidden="true" />
              <span>{t.landing.ch1Eyebrow}</span>
            </div>
            <h1 className="lusion-headline">
              {t.landing.ch1Line1}{' '}
              <br />
              {t.landing.ch1Line2}
              <span className="lusion-emerald-dot">.</span>
            </h1>
            <p className="lusion-subtitle">{t.landing.ch1Subtitle}</p>
            <div className="lusion-hero-actions">
              <Link href="/models" prefetch={false} className="lusion-cta-pill lusion-cta-pill-lg">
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
              <Link
                href="/verify?sample=1"
                prefetch={false}
                className="lusion-cta-link"
              >
                {t.landing.inspectSampleReceipt} →
              </Link>
            </div>
            <ul className="mt-4 flex flex-wrap items-center justify-start gap-x-4 gap-y-1.5 font-mono text-[11px] text-muted-foreground">
              {HERO_ACCESS_STRIP[locale].map((label) => (
                <li key={label} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-1 shrink-0 rounded-full bg-verified/70"
                  />
                  <span>{label}</span>
                </li>
              ))}
            </ul>

            {/* Interactive 20-Second No-Account 429 Recovery Demo */}
            <div
              data-hero-429-demo="true"
              className="lusion-demo-card mt-5 rounded-xl border border-border-strong/70 p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t.landing.demoEyebrow}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-secondary-foreground">
                  <input
                    type="checkbox"
                    checked={demoZdrOnly}
                    onChange={(e) => setDemoZdrOnly(e.target.checked)}
                    className="size-3.5 accent-emerald-500"
                  />
                  <span>{t.landing.demoZdrLabel}</span>
                </label>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <code
                  dir="ltr"
                  className="max-w-full truncate font-mono text-[11px] text-foreground"
                >
                  POST /v1/chat/completions · wireseal/never-stop{demoZdrOnly ? ':zdr' : ''}
                </code>
                <button
                  type="button"
                  onClick={runRecoveryDemo}
                  data-hero-429-demo-trigger="true"
                  className="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[11.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  {demoPhase === 'idle'
                    ? t.landing.demoRunBtn
                    : demoPhase === 'running-429'
                      ? t.landing.demoRunningBtn
                      : t.landing.demoReplayBtn}
                </button>
              </div>

              {demoPhase === 'idle' ? (
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                  {t.landing.demoIdleHint}
                </p>
              ) : (
                <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2.5 text-[11px]">
                  <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                    <span className="font-medium text-foreground">{t.landing.demoPrimaryLabel}</span>
                    <span dir="ltr" className="font-mono text-failed">
                      {t.landing.demo429Title}
                    </span>
                  </div>

                  {demoPhase === 'done' && (
                    <>
                      <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                        <span className="font-medium text-foreground">{t.landing.demoFailoverLabel}</span>
                        <span
                          dir="ltr"
                          className={demoZdrOnly ? 'font-mono text-degraded' : 'font-mono text-verified'}
                        >
                          {demoZdrOnly
                            ? t.landing.demoZdrBlockedTitle
                            : t.landing.demoRecoveredTitle}
                        </span>
                      </div>

                      {!demoZdrOnly && (
                        <div className="space-y-1 rounded-lg border border-verified-border/50 bg-verified-bg/15 p-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-verified">
                              {t.landing.demoReceiptLabel}
                            </span>
                            <Link
                              href="/verify?sample=1"
                              prefetch={false}
                              className="font-mono text-[10.5px] text-foreground underline underline-offset-4 hover:text-verified"
                            >
                              {t.landing.inspectSampleReceipt} →
                            </Link>
                          </div>
                          <div
                            dir="ltr"
                            className="break-all font-mono text-[10.5px] text-secondary-foreground"
                          >
                            X-Wireseal-Receipt-Id: rcpt_01JWG8K4Q9 · Model-Served: deepseek/deepseek-v4.1-flash-1214 · Failover-Count: 1 · X-Wireseal-Signature: ed25519:7f9c…4a12
                          </div>
                          <p className="text-[10.5px] text-muted-foreground">
                            {t.landing.demoReceiptSummary}
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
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
            <div className="lusion-chapter-index">
              <span className="lusion-chapter-index-dot" aria-hidden="true" />
              <span>{t.landing.ch2Eyebrow}</span>
            </div>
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
            <div className="lusion-chapter-index">
              <span className="lusion-chapter-index-dot" aria-hidden="true" />
              <span>{t.landing.ch3Eyebrow}</span>
            </div>
            <h2 className="lusion-headline">
              {t.landing.ch3Line1}{' '}
              <br />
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
            className="lusion-chapter-inner"
          >
            <div className="lusion-chapter-index">
              <span className="lusion-chapter-index-dot" aria-hidden="true" />
              <span>{t.landing.ch4Eyebrow}</span>
            </div>
            <h2 className="lusion-headline">
              {t.landing.ch4Line1}{' '}
              <br />
              {t.landing.ch4Line2}
              <span className="lusion-emerald-dot">.</span>
            </h2>
            <p className="lusion-subtitle">{t.landing.ch4Subtitle}</p>
            <Link href="/models" prefetch={false} className="lusion-cta-pill lusion-cta-pill-portal">
              <span>{t.landing.openModels}</span>
              <span className="lusion-cta-arrow" aria-hidden="true">
                &rarr;
              </span>
            </Link>
          </div>
        </section>

        {/* Clean Full-Bleed Architectural Overview & 4-Column Footer Directory (zero floating pill soup over particles) */}
        <section
          id="overview"
          ref={overviewRef}
          dir={isRtl ? 'rtl' : 'ltr'}
          aria-label="Wireseal Overview & Directory"
          className="pointer-events-auto relative z-20 w-full border-t border-border bg-background"
        >
          <div className="mx-auto w-full max-w-[1160px] space-y-10 px-6 py-12 sm:px-10">
            <div className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                  {overviewCopy.heading}
                </h2>
                <p className="text-xs text-muted-foreground">{overviewCopy.subheading}</p>
              </div>

              <div className="overflow-x-auto border-y border-border" tabIndex={0}>
                <table className="w-full min-w-[540px] border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-border font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                      <th className="py-2.5 pe-4 font-medium">{overviewCopy.colCapability}</th>
                      <th className="px-4 py-2.5 font-semibold text-verified">
                        {overviewCopy.colWireseal}
                      </th>
                      <th className="px-4 py-2.5 font-medium">{overviewCopy.colOpenRouter}</th>
                      <th className="py-2.5 ps-4 font-medium">{overviewCopy.colLiteLLM}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {overviewCopy.rows.map((row) => (
                      <tr key={row.feature} className="text-xs">
                        <th scope="row" className="py-2.5 pe-4 font-medium text-foreground">
                          {row.feature}
                        </th>
                        <td className="px-4 py-2.5 font-medium text-verified">{row.wireseal}</td>
                        <td className="px-4 py-2.5 text-muted-foreground">{row.openrouter}</td>
                        <td className="py-2.5 ps-4 text-muted-foreground">{row.litellm}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <footer
              aria-label="Wireseal links"
              className="grid grid-cols-2 gap-8 border-t border-border/70 pt-8 text-xs sm:grid-cols-4"
            >
              <div className="space-y-2.5">
                <h3 className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  {overviewCopy.colPlatform}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  <li><Link href="/models" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.models}</Link></li>
                  <li><Link href="/keys" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.keys}</Link></li>
                  <li><Link href="/connect" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.connect}</Link></li>
                  <li><Link href="/verify" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.verify}</Link></li>
                  <li><Link href="/status" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.nav.status}</Link></li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  {overviewCopy.colFlagship}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  {HOME_FLAGSHIP_MODELS.map((model) => (
                    <li key={model.href}>
                      <Link href={model.href} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">
                        {model.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  {overviewCopy.colGuides}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  {HOME_HUB_LINKS.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href} prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  {overviewCopy.colResources}
                </h3>
                <ul className="space-y-1 text-secondary-foreground">
                  <li><a href="/openapi.json" className="inline-flex min-h-6 items-center hover:text-foreground">OpenAPI 3.1</a></li>
                  <li><a href="/llms.txt" className="inline-flex min-h-6 items-center hover:text-foreground">llms.txt</a></li>
                  <li><Link href="/pricing" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{overviewCopy.pricingLabel}</Link></li>
                  <li><a href="/pricing.md" className="inline-flex min-h-6 items-center hover:text-foreground">pricing.md</a></li>
                  <li><Link href="/security" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.common.security}</Link></li>
                  <li><Link href="/privacy" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.common.privacy}</Link></li>
                  <li><Link href="/terms" prefetch={false} className="inline-flex min-h-6 items-center hover:text-foreground">{t.common.terms}</Link></li>
                  <li>
                    <a href={githubRepoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center hover:text-foreground">
                      GitHub
                    </a>
                  </li>
                  <li>
                    <a href="https://x.com/Wireseal" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center hover:text-foreground">
                      X (@Wireseal)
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
