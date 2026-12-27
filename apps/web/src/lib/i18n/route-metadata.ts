// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { SUPPORTED_LOCALES, type Locale } from './types';
import {
  buildLocalizedAlternates,
  LOCALE_OG_CODES,
  localizePath,
  type LocalizedRoute,
} from './routing';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

interface RouteCopy {
  readonly title: string;
  readonly absoluteTitle?: boolean;
  readonly description: string;
  readonly ogAlt: string;
}

const ROUTE_METADATA: Readonly<Record<LocalizedRoute, Readonly<Record<Locale, RouteCopy>>>> = {
  '/': {
    en: {
      title: 'Wireseal — Open-Source Verified Free AI Gateway',
      absoluteTitle: true,
      description:
        'Auto-recover from OpenAI/Anthropic/Gemini 429s across zero-card free AI providers with Ed25519 receipts, RFC 6962 transparency, and 0% BYOK markup.',
      ogAlt:
        'Wireseal — Cryptographically verified free AI API gateway with Ed25519 receipts and 0% BYOK markup',
    },
    fa: {
      title: 'Wireseal — درگاه متن‌باز و تأییدشده API رایگان هوش مصنوعی',
      absoluteTitle: true,
      description:
        'یک کلید رایگان برای همه محدودیت‌های OpenAI، Anthropic و MCP بدون کارت بانکی، با سوییچ خودکار 429، امضای Ed25519 و ۰٪ کارمزد BYOK.',
      ogAlt: 'Wireseal — درگاه متن‌باز API رایگان هوش مصنوعی با رسید Ed25519 و ۰٪ کارمزد BYOK',
    },
    zh: {
      title: 'Wireseal — 开源可验证免费 AI API 网关',
      absoluteTitle: true,
      description:
        '聚合免信用卡免费 AI 供应商，兼容 OpenAI、Anthropic 与 MCP，内置 429 自动故障转移、Ed25519 签名回执与 0% BYOK 加价。',
      ogAlt: 'Wireseal — 支持 Ed25519 签名回执与 0% BYOK 加价的开源免费 AI API 网关',
    },
    es: {
      title: 'Wireseal — Pasarela Open-Source de API de IA Gratis',
      absoluteTitle: true,
      description:
        'Unifica proveedores de IA gratuitos sin tarjeta tras OpenAI, Anthropic y MCP con recuperación 429, recibos Ed25519 y 0% comisión BYOK.',
      ogAlt: 'Wireseal — Pasarela de API de IA gratis verificada con recibos Ed25519 y 0% BYOK',
    },
  },
  '/models': {
    en: {
      title: 'Verified Free AI Models — LLMs & Media',
      description:
        'Browse and compare live-verified free AI models across zero-card providers: LLMs, Decision, Image, Audio, 3D, and RAG with Ed25519 receipts.',
      ogAlt: 'Wireseal — Verified Free AI Models',
    },
    fa: {
      title: 'فهرست مدل‌های رایگان هوش مصنوعی — LLM و چندرسانه‌ای',
      description: `مقایسه و بررسی ${TOTAL_MODELS} مدل رایگان هوش مصنوعی در ${PROVIDER_COUNT} سرویس‌دهنده بدون کارت بانکی: LLM، تصمیم‌گیری، تصویر، صدا و RAG با رسید Ed25519.`,
      ogAlt: 'Wireseal — فهرست مدل‌های رایگان هوش مصنوعی',
    },
    zh: {
      title: '免费 AI 模型目录 — 大语言与多模态',
      description: `浏览并对比 ${PROVIDER_COUNT} 家免卡供应商的 ${TOTAL_MODELS} 个免费 AI 模型：涵盖大语言模型、决策、图像、音频、3D 与 RAG，支持 Ed25519 验证。`,
      ogAlt: 'Wireseal — 免费 AI 模型目录',
    },
    es: {
      title: 'Modelos de IA Gratis Verificados — LLMs y Multimedia',
      description: `Explora y compara ${TOTAL_MODELS} modelos de IA gratis en ${PROVIDER_COUNT} proveedores sin tarjeta: LLMs, Decisión, Imagen, Audio, 3D y RAG con recibos Ed25519.`,
      ogAlt: 'Wireseal — Modelos de IA Gratis Verificados',
    },
  },
  '/chat': {
    en: {
      title: 'AI Chat — Direct Ed25519-Verified Streaming',
      description:
        'Stream free verified AI models in your browser across zero-card providers with local IndexedDB history, Vision, OCR, /imagine, and Ed25519 receipts.',
      ogAlt: 'Wireseal AI Chat Workspace',
    },
    fa: {
      title: 'گفتگوی هوش مصنوعی — استریم مستقیم با رسید Ed25519',
      description:
        'چت مستقیم در مرورگر با مدل‌های رایگان هوش مصنوعی، تاریخچه ۱۰۰٪ محلی در IndexedDB، بینایی، OCR، تولید تصویر و امضای رمزنگاری Ed25519.',
      ogAlt: 'فضای گفتگوی هوش مصنوعی Wireseal',
    },
    zh: {
      title: 'AI 对话工作台 — Ed25519 实时流式验证',
      description:
        '在浏览器中直连免费 AI 模型流式对话，对话历史仅存本地 IndexedDB，支持视觉、OCR、/imagine 绘图与每条 Ed25519 签名回执。',
      ogAlt: 'Wireseal AI 对话工作台',
    },
    es: {
      title: 'Chat IA — Streaming Directo Verificado con Ed25519',
      description:
        'Chatea en tu navegador con modelos de IA gratis en proveedores sin tarjeta: historial local IndexedDB, Visión, OCR, /imagine y recibos Ed25519.',
      ogAlt: 'Espacio de Chat IA de Wireseal',
    },
  },
  '/keys': {
    en: {
      title: 'API Keys & Encrypted BYOK Vault',
      description:
        'Mint free scoped wsl_live_ keys with 1-Click OAuth, encrypted AES-256-GCM BYOK vault, failover combos, and 0% markup across zero-card AI providers.',
      ogAlt: 'Wireseal API Keys & Encrypted BYOK Vault',
    },
    fa: {
      title: 'کلیدهای API و خزانه رمزنگاری‌شده BYOK',
      description:
        'ساخت کلید رایگان wsl_live_ با اتصال یک‌کلیکی OAuth، خزانه رمزنگاری‌شده AES-256-GCM برای BYOK، کمبوهای سوییچ خودکار و ۰٪ کارمزد.',
      ogAlt: 'کلیدهای API و خزانه BYOK در Wireseal',
    },
    zh: {
      title: 'API 密钥与 AES-256-GCM 加密 BYOK 密钥库',
      description:
        '免费签发限权 wsl_live_ 虚拟密钥，支持一键 OAuth、AES-256-GCM 加密 BYOK 密钥库、自定义容灾组合，0% 平台加价。',
      ogAlt: 'Wireseal API 密钥与加密 BYOK 密钥库',
    },
    es: {
      title: 'Claves API y Bóveda BYOK Cifrada',
      description:
        'Genera claves wsl_live_ gratis con OAuth en 1 clic, bóveda BYOK cifrada AES-256-GCM, combos de respaldo y 0% comisión en proveedores sin tarjeta.',
      ogAlt: 'Claves API y Bóveda BYOK de Wireseal',
    },
  },
  '/verify': {
    en: {
      title: 'Authenticity Center & Receipt Verifier',
      description: `Verify Ed25519 receipts & RFC 6962 C2SP Merkle proofs offline in your browser, inspect live silent-swap drift telemetry & JWKS across ${TOTAL_MODELS} models.`,
      ogAlt: 'Wireseal Authenticity Center & Ed25519 Receipt Verifier',
    },
    fa: {
      title: 'مرکز اصالت و بررسی آفلاین رسید Ed25519',
      description: `راستی‌آزمایی آفلاین رسیدهای Ed25519 و اثبات مرکل RFC 6962 C2SP در مرورگر و رصد زنده جایگزینی پنهان در ${TOTAL_MODELS} مدل هوش مصنوعی.`,
      ogAlt: 'مرکز راستی‌آزمایی رسید Ed25519 در Wireseal',
    },
    zh: {
      title: '真实性验证中心与 Ed25519 回执校验器',
      description: `在浏览器中离线验证 Ed25519 签名回执与 RFC 6962 C2SP 默克尔树证明，实时监控 ${TOTAL_MODELS} 个模型的静默替换与漂移遥测。`,
      ogAlt: 'Wireseal 真实性验证中心与 Ed25519 回执校验器',
    },
    es: {
      title: 'Centro de Autenticidad y Verificador Ed25519',
      description: `Verifica recibos Ed25519 y pruebas Merkle RFC 6962 C2SP sin conexión en el navegador e inspecciona telemetría anti-intercambio en ${TOTAL_MODELS} modelos.`,
      ogAlt: 'Centro de Autenticidad y Verificador Ed25519 de Wireseal',
    },
  },
  '/connect': {
    en: {
      title: 'Wireseal MCP Server, SDK & CLI Connect Guide',
      description: `Drop-in Wireseal MCP server, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline, and OpenAI/Anthropic setup across ${TOTAL_MODELS} verified free AI models.`,
      ogAlt: 'Wireseal Connect Guide for OpenAI, Anthropic, Claude Code & MCP',
    },
    fa: {
      title: 'راهنمای اتصال MCP، SDK و CLI به Wireseal',
      description: `اتصال سریع Claude Code، Cursor، Cline، سرور MCP و SDKهای TypeScript و Python به ${TOTAL_MODELS} مدل رایگان هوش مصنوعی با یک دستور CLI.`,
      ogAlt: 'راهنمای اتصال Wireseal به OpenAI، Anthropic، Claude Code و MCP',
    },
    zh: {
      title: 'Wireseal MCP 服务器、SDK 与 CLI 接入指南',
      description: `一行命令配置 Claude Code、Cursor、Cline、TypeScript/Python SDK 与 MCP 服务器，无缝接入 ${TOTAL_MODELS} 个免费 AI 模型。`,
      ogAlt: 'Wireseal OpenAI、Anthropic、Claude Code 与 MCP 接入指南',
    },
    es: {
      title: 'Guía de Conexión Wireseal MCP, SDK y CLI',
      description: `Configura en un comando Claude Code, Cursor, Cline, servidor MCP y SDK de TypeScript/Python con ${TOTAL_MODELS} modelos de IA gratis verificados.`,
      ogAlt: 'Guía de Conexión Wireseal para OpenAI, Anthropic, Claude Code y MCP',
    },
  },
  '/status': {
    en: {
      title: 'Live Model Registry & Status',
      description: `Live status registry for ${TOTAL_MODELS} verified free AI models across ${PROVIDER_COUNT} zero-card providers: 24h uptime, p50 TTFT, quantization, ZDR & quota reset clocks.`,
      ogAlt: 'Wireseal Live Model Registry & Status',
    },
    fa: {
      title: 'وضعیت زنده مدل‌ها و رجیستری سرویس‌دهنده‌ها',
      description: `وضعیت آنلاین ${TOTAL_MODELS} مدل رایگان هوش مصنوعی در ${PROVIDER_COUNT} سرویس‌دهنده بدون کارت: آپتایم ۲۴ ساعته، تأخیر TTFT، وضعیت ZDR و ساعت ریست سهمیه.`,
      ogAlt: 'وضعیت زنده مدل‌ها در Wireseal',
    },
    zh: {
      title: '模型实时状态与免卡供应商注册表',
      description: `实时监控 ${PROVIDER_COUNT} 家免卡供应商的 ${TOTAL_MODELS} 个免费 AI 模型：24 小时在线率、p50 首字延迟、量化精度、ZDR 隐私与额度重置倒计时。`,
      ogAlt: 'Wireseal 模型实时状态注册表',
    },
    es: {
      title: 'Estado en Vivo y Registro de Modelos',
      description: `Registro en vivo de ${TOTAL_MODELS} modelos de IA gratis en ${PROVIDER_COUNT} proveedores sin tarjeta: uptime 24h, TTFT p50, cuantización, ZDR y reinicio de cuota.`,
      ogAlt: 'Estado en Vivo y Registro de Modelos de Wireseal',
    },
  },
};

export function buildLocalizedRouteMetadata(
  route: LocalizedRoute,
  locale: Locale,
): Metadata {
  const copy = ROUTE_METADATA[route][locale] ?? ROUTE_METADATA[route].en;
  const canonicalPath = localizePath(route, locale);
  const fullTitle = copy.absoluteTitle ? copy.title : `${copy.title} · Wireseal`;
  const alternateOgLocales = SUPPORTED_LOCALES.filter((l) => l !== locale).map(
    (l) => LOCALE_OG_CODES[l],
  );

  return {
    title: copy.absoluteTitle ? { absolute: copy.title } : copy.title,
    description: copy.description,
    alternates: buildLocalizedAlternates(route, locale),
    openGraph: {
      type: 'website',
      url: canonicalPath,
      siteName: 'Wireseal',
      locale: LOCALE_OG_CODES[locale],
      alternateLocale: alternateOgLocales,
      title: fullTitle,
      description: copy.description,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: copy.ogAlt,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@Wireseal',
      creator: '@Wireseal',
      title: fullTitle,
      description: copy.description,
      images: [OG_IMAGE_URL],
    },
  };
}
