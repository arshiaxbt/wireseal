'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  GitBranch,
  KeyRound,
  Loader2,
  Package,
  Play,
  Route,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  type UserRoutingPreset,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import type { Locale } from '@/lib/i18n';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { ClientIcon, type ClientIconKey } from './client-icons';
import { McpConnectShowcase } from './mcp-connect-showcase';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import {
  cn,
  formatContextLength,
  formatModelMaker,
  formatModelUnlockHint,
  formatProviderShort,
  getModelDirectOAuthStart,
  isModelOAuthAccessible,
  truncateMiddle,
} from '@/lib/utils';

type ConnectTarget =
  | 'ts-sdk'
  | 'ai-sdk'
  | 'py-sdk'
  | 'python'
  | 'javascript'
  | 'curl'
  | 'cli'
  | 'cursor'
  | 'claude'
  | 'cline'
  | 'kilo'
  | 'openwebui'
  | 'n8n';

type SdkShowcaseTab = 'ts-sdk' | 'ai-sdk' | 'py-sdk';

type ComposableSlugModifier =
  | ':zdr'
  | ':fast'
  | ':never-stop'
  | ':redact'
  | ':compact'
  | ':online'
  | ':cache'
  | ':fallback';

const COMPOSABLE_MODIFIER_ORDER: readonly ComposableSlugModifier[] = [
  ':zdr',
  ':fast',
  ':never-stop',
  ':redact',
  ':compact',
  ':online',
  ':cache',
  ':fallback',
];

interface TargetDef {
  readonly id: ConnectTarget;
  readonly label: string;
  readonly icon: ClientIconKey;
  readonly hint: string;
  readonly installCmd?: string;
}

const CODE_CLI_TARGETS: readonly TargetDef[] = [
  {
    id: 'ts-sdk',
    label: '@wireseal/sdk',
    icon: 'javascript',
    hint: 'TypeScript SDK · 0 deps',
    installCmd: 'npm i @wireseal/sdk',
  },
  {
    id: 'ai-sdk',
    label: 'Vercel AI SDK',
    icon: 'javascript',
    hint: '@wireseal/sdk/ai-sdk',
    installCmd: 'npm i @wireseal/sdk @ai-sdk/openai-compatible ai',
  },
  {
    id: 'py-sdk',
    label: 'Python SDK',
    icon: 'python',
    hint: 'wireseal · 0 deps',
    installCmd: 'pip install wireseal',
  },
  { id: 'python', label: 'OpenAI Python', icon: 'python', hint: 'openai SDK · /v1' },
  { id: 'javascript', label: 'OpenAI JS', icon: 'javascript', hint: 'openai SDK · /v1' },
  { id: 'curl', label: 'cURL', icon: 'curl', hint: 'POST /v1/chat/completions' },
  { id: 'cli', label: 'CLI (npx)', icon: 'cli', hint: 'wireseal init' },
];

const IDE_APP_TARGETS: readonly TargetDef[] = [
  { id: 'cursor', label: 'Cursor', icon: 'cursor', hint: 'Settings → Models' },
  { id: 'claude', label: 'Claude Code', icon: 'claudecode', hint: 'Anthropic /v1/messages' },
  { id: 'cline', label: 'Cline', icon: 'cline', hint: 'OpenAI Compatible' },
  { id: 'kilo', label: 'Kilo Code', icon: 'kilo', hint: 'OpenAI Compatible' },
  { id: 'openwebui', label: 'OpenWebUI', icon: 'openwebui', hint: 'Connections → OpenAI API' },
  { id: 'n8n', label: 'n8n', icon: 'n8n', hint: 'OpenAI Chat Model node' },
];

const ALL_TARGETS: readonly TargetDef[] = [...CODE_CLI_TARGETS, ...IDE_APP_TARGETS];

interface ConnectLocalCopy {
  readonly protocolPill: string;
  readonly baseUrlLabel: string;
  readonly keyReady: string;
  readonly directSectionTitle: string;
  readonly directSectionSubtitle: string;
  readonly groupCodeCli: string;
  readonly groupIdesApps: string;
  readonly modelLabel: string;
  readonly routingOptions: string;
  readonly hideOptions: string;
  readonly optionPrefix: string;
  readonly searchPlaceholder: (count: number) => string;
  readonly noMatchingModels: string;
  readonly semanticAliases: string;
  readonly connectFreeOneClick: string;
  readonly connectInKeys: (provider: string) => string;
  readonly openAiSignedNote: string;
  readonly responseHeaders: string;
  readonly optionalPlaceholder: string;
  readonly promptPlaceholder: string;
  readonly verifiedLabel: string;
  readonly networkError: string;
  readonly sdkSectionTitle: string;
  readonly sdkSectionSubtitle: string;
  readonly sdkZeroDepBadge: string;
  readonly sdkInstallLabel: string;
  readonly modifiersTitle: string;
  readonly modifiersSubtitle: string;
  readonly modifiersClickHint: string;
  readonly routingCardTitle: string;
  readonly routingCardSubtitle: string;
  readonly modDescZdr: string;
  readonly modDescFast: string;
  readonly modDescNeverStop: string;
  readonly modDescRedact: string;
  readonly modDescCompact: string;
  readonly modDescOnline: string;
  readonly modDescCache: string;
}

const CONNECT_COPY: Readonly<Record<Locale, ConnectLocalCopy>> = {
  en: {
    protocolPill: 'OpenAI · Anthropic · MCP · SDKs',
    baseUrlLabel: 'Base URL',
    keyReady: 'Key ready',
    directSectionTitle: 'Direct API, SDKs & Coding IDEs',
    directSectionSubtitle: 'Drop-in OpenAI and Anthropic endpoints with cryptographic receipts on every reply.',
    groupCodeCli: 'SDKs, Code & CLI',
    groupIdesApps: 'IDEs & Apps',
    modelLabel: 'Model',
    routingOptions: 'Routing modifiers',
    hideOptions: 'Hide modifiers',
    optionPrefix: 'Modifiers',
    searchPlaceholder: (count) => `Search all ${count} models or providers...`,
    noMatchingModels: 'No matching models.',
    semanticAliases: 'Semantic Aliases',
    connectFreeOneClick: 'Connect free in 1 click',
    connectInKeys: (provider) => `Connect ${provider} in Keys`,
    openAiSignedNote: 'OpenAI and Anthropic compatible. Every reply is cryptographically signed.',
    responseHeaders: 'Response headers',
    optionalPlaceholder: 'Optional',
    promptPlaceholder: 'Say hello...',
    verifiedLabel: 'Verified',
    networkError: 'Network Error',
    sdkSectionTitle: 'Official SDKs & V5.0 Routing Reference',
    sdkSectionSubtitle:
      'Zero-dependency Apache-2.0 clients for TypeScript, Vercel AI SDK, and Python with typed receipt metadata, composable modifiers, and granular provider routing.',
    sdkZeroDepBadge: '0 deps · Apache-2.0',
    sdkInstallLabel: 'Install',
    modifiersTitle: 'Composable Modifiers Quick Reference',
    modifiersSubtitle:
      'Append any combination to a model slug or toggle per-request headers. Click any row to toggle it in the snippet above.',
    modifiersClickHint: 'Click to toggle',
    routingCardTitle: 'Granular provider Routing & Sticky Cache',
    routingCardSubtitle:
      'Control exact provider order, allow/block lists, latency/ZDR sorting, strict json_schema auto-repair, and session-sticky prompt caching.',
    modDescZdr: 'Fail-closed Zero Data Retention (HTTP 422 if no ZDR route)',
    modDescFast: 'Sort eligible providers by lowest latency / TTFT',
    modDescNeverStop: 'Auto 4-model distinct-provider peer failover on 402/429',
    modDescRedact: 'Reversible RAM-only secret & PII shield across JSON & SSE',
    modDescCompact: 'Deterministic stack-trace & verbose log context compactor',
    modDescOnline: 'Live zero-key web search grounding with cited sources',
    modDescCache: '$0 edge exact-match cache (auto-bypasses :zdr & :online)',
  },
  fa: {
    protocolPill: 'OpenAI · Anthropic · MCP · SDKs',
    baseUrlLabel: 'Base URL',
    keyReady: 'کلید آماده است',
    directSectionTitle: 'اتصال مستقیم API، SDKها و محیط‌های کدنویسی',
    directSectionSubtitle: 'نقاط اتصال آماده OpenAI و Anthropic با رسید رمزنگاری‌شده در هر پاسخ.',
    groupCodeCli: 'SDK، کد و ترمینال',
    groupIdesApps: 'IDEها و ابزارها',
    modelLabel: 'مدل',
    routingOptions: 'پسوندهای مسیریابی',
    hideOptions: 'بستن پسوندها',
    optionPrefix: 'پسوندها',
    searchPlaceholder: (count) => `جستجو در میان ${count} مدل یا سرویس‌دهنده...`,
    noMatchingModels: 'مدلی یافت نشد.',
    semanticAliases: 'نام‌های مستعار هوشمند',
    connectFreeOneClick: 'اتصال رایگان با ۱ کلیک',
    connectInKeys: (provider) => `اتصال ${provider} در بخش کلیدها`,
    openAiSignedNote: 'سازگار با OpenAI و Anthropic. هر پاسخ امضای رمزنگاری دارد.',
    responseHeaders: 'هدرهای پاسخ',
    optionalPlaceholder: 'اختیاری',
    promptPlaceholder: 'سلام بنویسید...',
    verifiedLabel: 'تایید شد',
    networkError: 'خطای شبکه',
    sdkSectionTitle: 'SDKهای رسمی و مرجع مسیریابی V5.0',
    sdkSectionSubtitle:
      'کلاینت‌های بدون وابستگی (Apache-2.0) برای TypeScript، Vercel AI SDK و Python با فراداده رسید، پسوندهای ترکیبی و مسیریابی دقیق سرویس‌دهنده.',
    sdkZeroDepBadge: '0 deps · Apache-2.0',
    sdkInstallLabel: 'نصب',
    modifiersTitle: 'مرجع سریع پسوندهای ترکیبی',
    modifiersSubtitle:
      'هر ترکیبی را به انتهای نام مدل اضافه کنید یا روی هر ردیف کلیک کنید تا در کد بالا فعال/غیرفعال شود.',
    modifiersClickHint: 'کلیک برای تغییر',
    routingCardTitle: 'مسیریابی دقیق provider و کش چسبان نشست',
    routingCardSubtitle:
      'کنترل دقیق ترتیب، مسدودسازی یا محدودسازی سرویس‌دهنده، مرتب‌سازی سرعت/ZDR، تعمیر خودکار json_schema و کش چسبان پرامپت.',
    modDescZdr: 'حفظ حریم خصوصی بدون آموزش (خطای ۴۲۲ در نبود مسیر ZDR)',
    modDescFast: 'اولویت به کم‌ترین تاخیر و سریع‌ترین سرویس‌دهنده',
    modDescNeverStop: 'جایگزینی خودکار ۴ مدله میان سرویس‌دهنده‌ها هنگام ۴۰۲/۴۲۹',
    modDescRedact: 'سپر برگشت‌پذیر حذف کلیدهای محرمانه و PII فقط در RAM',
    modDescCompact: 'فشرده‌ساز هوشمند لاگ‌ها و ردپشته‌های تکراری برای صرفه‌جویی سهمیه',
    modDescOnline: 'جستجوی زنده وب بدون نیاز به کلید با درج منابع',
    modDescCache: 'کش لبه‌ای رایگان پاسخ‌های تکراری (خاموش خودکار در :zdr و :online)',
  },
  zh: {
    protocolPill: 'OpenAI · Anthropic · MCP · SDKs',
    baseUrlLabel: 'Base URL',
    keyReady: '密钥就绪',
    directSectionTitle: '直连 API、SDK 与编程 IDE',
    directSectionSubtitle: '即插即用的 OpenAI 与 Anthropic 协议端点，每次回复均附带加密回执。',
    groupCodeCli: 'SDK、代码与 CLI',
    groupIdesApps: 'IDE 与应用',
    modelLabel: '模型',
    routingOptions: '路由修饰符',
    hideOptions: '收起修饰符',
    optionPrefix: '修饰符',
    searchPlaceholder: (count) => `搜索全部 ${count} 个模型或供应商...`,
    noMatchingModels: '没有匹配的模型。',
    semanticAliases: '语义别名',
    connectFreeOneClick: '一键免费连接',
    connectInKeys: (provider) => `在密钥页连接 ${provider}`,
    openAiSignedNote: '兼容 OpenAI 与 Anthropic 协议，每次回复均有加密签名。',
    responseHeaders: '响应头',
    optionalPlaceholder: '可选',
    promptPlaceholder: '输入测试消息...',
    verifiedLabel: '已验证',
    networkError: '网络错误',
    sdkSectionTitle: '官方 SDK 与 V5.0 路由速查',
    sdkSectionSubtitle:
      '零运行时依赖的 Apache-2.0 TypeScript、Vercel AI SDK 与 Python 客户端，内置回执元数据、可组合修饰符与精细供应商路由。',
    sdkZeroDepBadge: '0 deps · Apache-2.0',
    sdkInstallLabel: '安装',
    modifiersTitle: '可组合修饰符速查',
    modifiersSubtitle: '可在模型名后任意组合追加，或点击任意行立即切换上方代码片段。',
    modifiersClickHint: '点击切换',
    routingCardTitle: '精细 provider 路由与会话粘性缓存',
    routingCardSubtitle:
      '自定义供应商优先级、黑白名单、延迟/ZDR 排序、严格 json_schema 自动修复与会话级提示词缓存亲和。',
    modDescZdr: '严格零数据留存（无 ZDR 路由时快速失败返回 HTTP 422）',
    modDescFast: '按最低延迟与首字时间优先排序供应商',
    modDescNeverStop: '遇 402/429 自动跨 4 家独立供应商对等故障转移',
    modDescRedact: '纯内存可逆密钥与 PII 脱敏护盾（支持 JSON 与 SSE 流）',
    modDescCompact: '确定性上下文压缩，折叠重复堆栈与冗长日志',
    modDescOnline: '零密钥实时联网搜索增强并返回引用来源',
    modDescCache: '$0 边缘精确匹配缓存（开启 :zdr 或 :online 时自动旁路）',
  },
  es: {
    protocolPill: 'OpenAI · Anthropic · MCP · SDKs',
    baseUrlLabel: 'URL Base',
    keyReady: 'Clave lista',
    directSectionTitle: 'API Directa, SDKs e IDEs de Código',
    directSectionSubtitle: 'Endpoints compatibles con OpenAI y Anthropic con recibos criptográficos en cada respuesta.',
    groupCodeCli: 'SDKs, Código y CLI',
    groupIdesApps: 'IDEs y Apps',
    modelLabel: 'Modelo',
    routingOptions: 'Modificadores de ruta',
    hideOptions: 'Ocultar modificadores',
    optionPrefix: 'Modificadores',
    searchPlaceholder: (count) => `Buscar entre ${count} modelos o proveedores...`,
    noMatchingModels: 'Sin modelos coincidentes.',
    semanticAliases: 'Alias Semánticos',
    connectFreeOneClick: 'Conectar gratis en 1 clic',
    connectInKeys: (provider) => `Conectar ${provider} en Claves`,
    openAiSignedNote: 'Compatible con OpenAI y Anthropic. Cada respuesta lleva firma criptográfica.',
    responseHeaders: 'Cabeceras de respuesta',
    optionalPlaceholder: 'Opcional',
    promptPlaceholder: 'Di hola...',
    verifiedLabel: 'Verificado',
    networkError: 'Error de red',
    sdkSectionTitle: 'SDKs Oficiales y Referencia V5.0',
    sdkSectionSubtitle:
      'Clientes Apache-2.0 sin dependencias para TypeScript, Vercel AI SDK y Python con recibos tipados, modificadores componibles y enrutamiento granular.',
    sdkZeroDepBadge: '0 deps · Apache-2.0',
    sdkInstallLabel: 'Instalar',
    modifiersTitle: 'Referencia Rápida de Modificadores',
    modifiersSubtitle:
      'Combina cualquier sufijo en el modelo o haz clic en una fila para alternarlo en el código superior.',
    modifiersClickHint: 'Clic para alternar',
    routingCardTitle: 'Enrutamiento provider y Caché Sticky',
    routingCardSubtitle:
      'Define orden, listas ignore/only, ordenación por latencia/ZDR, reparación automática json_schema y afinidad de caché por sesión.',
    modDescZdr: 'Zero Data Retention estricto (HTTP 422 si no hay ruta ZDR)',
    modDescFast: 'Ordena proveedores elegibles por menor latencia / TTFT',
    modDescNeverStop: 'Failover automático en cadena de 4 proveedores ante 402/429',
    modDescRedact: 'Escudo reversible de secretos y PII en RAM (JSON y SSE)',
    modDescCompact: 'Compactador determinista de stack traces y logs extensos',
    modDescOnline: 'Búsqueda web en vivo sin clave con fuentes citadas',
    modDescCache: 'Caché exacta $0 en el edge (omite automáticamente :zdr y :online)',
  },
};

interface DecodedComboTemplate {
  readonly slug: string;
  readonly name: string;
  readonly zdrOnly: boolean;
  readonly steps: readonly { readonly modelId: string; readonly provider?: string }[];
}

function decodeComboQueryParam(raw: string | null): DecodedComboTemplate | null {
  if (!raw) return null;
  try {
    let jsonStr = raw;
    if (!raw.trim().startsWith('{')) {
      const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
      const padLen = (4 - (padded.length % 4)) % 4;
      const binary = atob(padded + '='.repeat(padLen));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonStr = new TextDecoder().decode(bytes);
    }
    const parsed = JSON.parse(jsonStr) as Partial<DecodedComboTemplate>;
    if (
      typeof parsed.slug !== 'string' ||
      !COMBO_SLUG_REGEX.test(parsed.slug) ||
      typeof parsed.name !== 'string' ||
      !Array.isArray(parsed.steps) ||
      parsed.steps.length === 0
    ) {
      return null;
    }
    const validSteps = parsed.steps
      .filter(
        (s): s is { modelId: string; provider?: string } =>
          Boolean(s && typeof s.modelId === 'string' && s.modelId.trim().length > 0),
      )
      .slice(0, 8);
    if (validSteps.length === 0) return null;
    return {
      slug: parsed.slug,
      name: parsed.name.slice(0, 64),
      zdrOnly: Boolean(parsed.zdrOnly),
      steps: validSteps,
    };
  } catch {
    return null;
  }
}

function buildSdkShowcaseSnippet(options: {
  readonly tab: SdkShowcaseTab;
  readonly baseModelId: string;
  readonly apiBase: string;
  readonly apiKey: string;
  readonly zdrHeader: boolean;
}): string {
  const { tab, baseModelId, apiBase, apiKey, zdrHeader } = options;

  switch (tab) {
    case 'ts-sdk':
      return `import { createWiresealClient, buildWiresealModelId } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${apiBase}/v1",
  defaultModifiers: {${zdrHeader ? ' zdr: true,' : ''} neverStop: true, redact: true, compact: true, cache: true },
  defaultProviderRouting: { order: ["groq", "google-ai-studio"], sort: "latency" },
  sessionId: "agent_session_01",
});

const { data, meta } = await client.chat.completions.create({
  model: buildWiresealModelId("${baseModelId}", { online: true }),
  messages: [{ role: "user", content: "Summarize today's release notes." }],
  provider: { order: ["groq", "openrouter"], sort: "latency" },
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.redactedCount, meta.cacheStatus, meta.signature);`;

    case 'ai-sdk':
      return `import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import { createWireseal } from "@wireseal/sdk/ai-sdk";

const wiresealConfig = createWireseal({
  apiKey: "${apiKey}",
  baseURL: "${apiBase}/v1",
  defaultModifiers: {${zdrHeader ? ' zdr: true,' : ''} neverStop: true, redact: true, compact: true, online: true, cache: true },
  defaultProviderRouting: { order: ["groq", "google-ai-studio"], sort: "latency" },
  sessionId: "nextjs_agent_01",
});

const wireseal = createOpenAICompatible({ name: "wireseal", ...wiresealConfig });

const { text } = await generateText({
  model: wireseal("${baseModelId}"),
  prompt: "Audit this diff safely with reversible secret redaction.",
});

console.log(text);
console.log(wiresealConfig.lastMeta?.receiptId, wiresealConfig.lastMeta?.servedProvider);`;

    case 'py-sdk':
      return `from wireseal import Wireseal, create_openai_client

# 1. Zero-dependency Python SDK (stdlib only)
client = Wireseal(api_key="${apiKey}", base_url="${apiBase}/v1", session_id="py_agent_01")
res = client.chat_completions(
    model="${baseModelId}",
    messages=[{"role": "user", "content": "Check the latest RFC 6962 status."}],
    never_stop=True,${zdrHeader ? '\n    zdr=True,' : ''}
    redact=True,
    compact=True,
    online=True,
    cache=True,
    provider_routing={"order": ["groq", "google-ai-studio"], "sort": "latency"},
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider, res.meta.redacted_count)

# 2. Drop-in openai.OpenAI helper (pip install "wireseal[openai]")
oai = create_openai_client(api_key="${apiKey}", base_url="${apiBase}/v1", redact=True, online=True, cache=True)`;
  }
}

function buildProviderRoutingSnippet(options: {
  readonly modelId: string;
  readonly apiBase: string;
  readonly apiKey: string;
}): string {
  const { modelId, apiBase, apiKey } = options;
  return `curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "X-Wireseal-Session-Id: repo_refactor_42" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "messages": [{"role": "user", "content": "Extract package version as JSON."}],
    "provider": {
      "order": ["groq", "google-ai-studio", "openrouter"],
      "ignore": ["aihorde"],
      "only": ["groq", "google-ai-studio", "openrouter"],
      "sort": "latency",
      "allow_fallbacks": true
    },
    "response_format": {
      "type": "json_schema",
      "json_schema": {
        "name": "release",
        "strict": true,
        "schema": {
          "type": "object",
          "properties": { "version": { "type": "string" } },
          "required": ["version"]
        }
      }
    }
  }'`;
}

function buildCodeSnippet(options: {
  readonly target: ConnectTarget;
  readonly modelId: string;
  readonly baseModelId: string;
  readonly apiBase: string;
  readonly requiresByokHeader: boolean;
  readonly zdrHeader: boolean;
  readonly apiKey: string;
}): string {
  const { target, modelId, baseModelId, apiBase, requiresByokHeader, zdrHeader, apiKey } = options;

  const extraHeadersList: Array<[string, string]> = [];
  if (zdrHeader) {
    extraHeadersList.push(['X-Wireseal-Zdr-Only', 'true']);
  }
  if (requiresByokHeader) {
    extraHeadersList.push(['X-Provider-Key', 'YOUR_FREE_BYOK_KEY']);
  }

  switch (target) {
    case 'ts-sdk':
    case 'ai-sdk':
    case 'py-sdk':
      return buildSdkShowcaseSnippet({
        tab: target,
        baseModelId,
        apiBase,
        apiKey,
        zdrHeader,
      });

    case 'cli': {
      const flags: string[] = [];
      const isNeverStopAlias =
        modelId === 'wireseal/never-stop' || modelId === 'wireseal/never-stop:zdr';
      const hasNeverStopSuffix = modelId.endsWith(':never-stop');
      if (zdrHeader || modelId.endsWith(':zdr')) flags.push('--zdr');
      if (isNeverStopAlias) {
        flags.push('--never-stop');
      } else if (hasNeverStopSuffix) {
        flags.push(`--model "${modelId.slice(0, -':never-stop'.length)}"`, '--never-stop');
      } else if (modelId) {
        flags.push(`--model "${modelId}"`);
      }
      if (apiKey !== 'wsl_live_YOUR_API_KEY') flags.push(`--key "${apiKey}"`);
      const flagsSuffix = flags.length > 0 ? ` ${flags.join(' ')}` : '';
      return `# Auto-detects Cursor, Claude Code, Cline, and .env
# Never-Stop defaults to wireseal/never-stop; enforces ZDR inside git repos
npx --package=wireseal-verify wireseal init${flagsSuffix}`;
    }

    case 'python': {
      const pyHeaders =
        extraHeadersList.length > 0
          ? `\n    default_headers={${extraHeadersList
              .map(([k, v]) => `"${k}": "${v}"`)
              .join(', ')}},`
          : '';
      return `from openai import OpenAI

client = OpenAI(
    base_url="${apiBase}/v1",
    api_key="${apiKey}",${pyHeaders}
)

response = client.chat.completions.create(
    model="${modelId}",
    messages=[{"role": "user", "content": "Verify this response."}],
)
print(response.choices[0].message.content)`;
    }

    case 'javascript': {
      const jsHeaders =
        extraHeadersList.length > 0
          ? `\n  defaultHeaders: { ${extraHeadersList
              .map(([k, v]) =>
                k === 'X-Provider-Key'
                  ? `"${k}": process.env.UPSTREAM_FREE_KEY ?? ""`
                  : `"${k}": "${v}"`,
              )
              .join(', ')} },`
          : '';
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${apiBase}/v1",
  apiKey: "${apiKey}",${jsHeaders}
});

const response = await client.chat.completions.create({
  model: "${modelId}",
  messages: [{ role: "user", content: "Verify this response." }],
});
console.log(response.choices[0]?.message.content);`;
    }

    case 'cursor':
      return `# Cursor Settings → Models → OpenAI API Key
Override OpenAI Base URL:  ${apiBase}/v1
OpenAI API Key:            ${apiKey}
Custom Model Name:         ${modelId}${
        zdrHeader
          ? `\n\n# ZDR-Only: Toggle "ZDR-Only" on your key in /keys so Cursor enforces no-training routes automatically.`
          : `\n\n# Tip: Connect OpenRouter, Kilo, BazaarLink, or OrcaRouter (1-click OAuth) or save\n# your free recurring BYOK key once in Wireseal /keys so Cursor requires zero extra headers.`
      }`;

    case 'claude':
      return `# Claude Code & Anthropic Messages API (/v1/messages)
export ANTHROPIC_BASE_URL="${apiBase}"
export ANTHROPIC_AUTH_TOKEN="${apiKey}"${
        zdrHeader ? `\nexport WIRESEAL_ZDR_ONLY="true"` : ''
      }
claude --model "${modelId}"`;

    case 'cline': {
      const clineHeaders =
        extraHeadersList.length > 0
          ? `\n# Custom Headers: { ${extraHeadersList
              .map(([k, v]) => `"${k}": "${k === 'X-Provider-Key' ? '$UPSTREAM_FREE_KEY' : v}"`)
              .join(', ')} }`
          : '';
      return `# Cline (VS Code) → API Configuration
API Provider:   OpenAI Compatible
Base URL:       ${apiBase}/v1
API Key:        ${apiKey}
Model ID:       ${modelId}${clineHeaders ? `\n${clineHeaders}` : ''}`;
    }

    case 'kilo':
      return `# Kilo Code → Settings → Providers
API Provider:   OpenAI Compatible
Base URL:       ${apiBase}/v1
API Key:        ${apiKey}
Model ID:       ${modelId}

# Every completion returns X-Wireseal-Receipt-Id & X-Wireseal-Model-Served
# with strict Zero-Silent-Fallback and Anti-StealC tool safety.`;

    case 'openwebui':
      return `# OpenWebUI → Admin Panel → Settings → Connections → OpenAI API
URL:            ${apiBase}/v1
API Key:        ${apiKey}
Model IDs:      ${modelId}

# Or via Docker environment variables:
OPENAI_API_BASE_URL=${apiBase}/v1
OPENAI_API_KEY=${apiKey}`;

    case 'n8n':
      return `# n8n → Credentials → OpenAI API (or AI Agent / OpenAI Chat Model node)
API Key:        ${apiKey}
Base URL:       ${apiBase}/v1
Model:          ${modelId}

# HTTP Request Node (JSON Body):
# POST ${apiBase}/v1/chat/completions
# Header Authorization: Bearer ${apiKey}${
        zdrHeader ? `\n# Header X-Wireseal-Zdr-Only: true` : ''
      }${requiresByokHeader ? `\n# Header X-Provider-Key: {{$env.UPSTREAM_FREE_KEY}}` : ''}`;

    case 'curl':
      return `curl -i ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "X-Wireseal-Persist-Receipt: true" \\${
    zdrHeader ? `\n  -H "X-Wireseal-Zdr-Only: true" \\` : ''
  }${requiresByokHeader ? `\n  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\` : ''}
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "messages": [{"role": "user", "content": "Hello from Wireseal"}]
  }'`;
  }
}

interface DirectTestResult {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly durationMs: number;
  readonly replyText?: string;
  readonly errorText?: string;
  readonly headers: {
    readonly receiptId: string | null;
    readonly signature: string | null;
    readonly modelRequested: string | null;
    readonly modelServed: string | null;
    readonly upstreamProvider: string | null;
    readonly proofTier: string | null;
    readonly quotaSource: string | null;
    readonly zdrEnforced: string | null;
    readonly toolSafety: string | null;
    readonly failoverCount: string | null;
    readonly neverStopActive: string | null;
    readonly cacheStatus: string | null;
    readonly cacheReadTokens: string | null;
    readonly redactedCount: string | null;
    readonly compactedChars: string | null;
    readonly webSearch: string | null;
    readonly structuredOutput: string | null;
  };
  readonly verifiedReceipt?: {
    readonly receipt: WiresealReceipt;
    readonly webCryptoOk: boolean;
    readonly webCryptoMs?: number;
    readonly kid?: string;
    readonly reason?: string;
  };
}

export function ConnectGuide() {
  const searchParams = useSearchParams();
  const { directory, apiBaseUrl, openKeyModal, openProofForModel, lastMintedKey, zdrOnly } =
    useWireseal();
  const { locale, t } = useI18n();
  const copy = CONNECT_COPY[locale] ?? CONNECT_COPY.en;
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const sharedComboTemplate = React.useMemo(() => decodeComboQueryParam(comboParam), [comboParam]);

  const initialModelParam = searchParams.get('model')?.trim();
  const defaultModelId = React.useMemo(() => {
    if (sharedComboTemplate) {
      return `${COMBO_MODEL_PREFIX}${sharedComboTemplate.slug}`;
    }
    if (initialModelParam) {
      const matched = directory.models.find((m) => m.model.id === initialModelParam);
      if (matched) return matched.model.id;
      const matchedAlias = directory.aliases.find((a) => a.id === initialModelParam);
      if (matchedAlias) return matchedAlias.id;
      if (initialModelParam.startsWith(COMBO_MODEL_PREFIX)) return initialModelParam;
    }
    const neverStopAlias = directory.aliases.find((a) => a.id === 'wireseal/never-stop');
    return neverStopAlias?.id ?? directory.models[0]?.model.id ?? 'google/gemini-helium';
  }, [directory.aliases, directory.models, initialModelParam, sharedComboTemplate]);

  const [selectedModelId, setSelectedModelId] = React.useState<string>(defaultModelId);
  const [target, setTarget] = React.useState<ConnectTarget>('ts-sdk');
  const [sdkTab, setSdkTab] = React.useState<SdkShowcaseTab>('ts-sdk');
  const lastCodeTargetRef = React.useRef<ConnectTarget>('ts-sdk');
  const lastIdeTargetRef = React.useRef<ConnectTarget>('cursor');
  const [zdrHeaderEnabled, setZdrHeaderEnabled] = React.useState<boolean>(
    sharedComboTemplate?.zdrOnly ?? zdrOnly,
  );
  const [activeModifiers, setActiveModifiers] = React.useState<readonly ComposableSlugModifier[]>(
    [],
  );
  const [optionsOpen, setOptionsOpen] = React.useState(false);

  const toggleModifier = React.useCallback((mod: ComposableSlugModifier) => {
    setActiveModifiers((prev) =>
      prev.includes(mod)
        ? prev.filter((item) => item !== mod)
        : COMPOSABLE_MODIFIER_ORDER.filter((item) => item === mod || prev.includes(item)),
    );
  }, []);

  const activeGroup: 'code' | 'ides' = IDE_APP_TARGETS.some((item) => item.id === target)
    ? 'ides'
    : 'code';
  const activeGroupTargets = activeGroup === 'ides' ? IDE_APP_TARGETS : CODE_CLI_TARGETS;

  const handleTargetChange = React.useCallback(
    (next: ConnectTarget) => {
      if (next === target) return;
      if (IDE_APP_TARGETS.some((item) => item.id === next)) {
        lastIdeTargetRef.current = next;
      } else {
        lastCodeTargetRef.current = next;
      }
      setTarget(next);
    },
    [target],
  );

  const handleGroupChange = React.useCallback(
    (nextGroup: 'code' | 'ides') => {
      if (nextGroup === activeGroup) return;
      const nextTarget =
        nextGroup === 'ides' ? lastIdeTargetRef.current : lastCodeTargetRef.current;
      handleTargetChange(nextTarget);
    },
    [activeGroup, handleTargetChange],
  );

  // Searchable Curated Model Picker Popover
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [pickerQuery, setPickerQuery] = React.useState('');
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);
  const pickerRef = React.useRef<HTMLDivElement | null>(null);
  const pickerInputRef = React.useRef<HTMLInputElement | null>(null);

  // Quietly load authenticated user's saved combos into Target Model picker (gated behind /api/auth/get-session so unauth visitors emit 0 console 401s)
  React.useEffect(() => {
    let cancelled = false;
    void fetch('/api/auth/get-session', { credentials: 'same-origin' })
      .then(async (sessionRes) => {
        if (cancelled || !sessionRes.ok) return;
        const sessionData = (await sessionRes.json().catch(() => null)) as {
          user?: { id?: string } | null;
        } | null;
        if (cancelled || !sessionData?.user?.id) return;
        const res = await fetch('/api/combos', { credentials: 'same-origin' });
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { combos?: UserRoutingPreset[] };
        if (Array.isArray(data.combos)) {
          setUserCombos(data.combos);
        }
      })
      .catch(() => {
        // Optional enrichment for signed-in users
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Collapsible "Test Your Own Key" direct browser gateway caller (100% user quota)
  const [testerOpen, setTesterOpen] = React.useState(false);
  const [headersOpen, setHeadersOpen] = React.useState(false);
  const [userApiKey, setUserApiKey] = React.useState<string>(lastMintedKey ?? '');
  const [statelessProviderKey, setStatelessProviderKey] = React.useState('');
  const [testPrompt, setTestPrompt] = React.useState('Reply with "OK" and your model name.');
  const [testingCall, setTestingCall] = React.useState(false);
  const [testResult, setTestResult] = React.useState<DirectTestResult | null>(null);

  const syncedMintedKeyRef = React.useRef<string | null>(lastMintedKey ?? null);

  // Sync RAM-only `lastMintedKey` only when a brand-new key is minted (allows user to clear input freely)
  React.useEffect(() => {
    if (lastMintedKey && lastMintedKey !== syncedMintedKeyRef.current) {
      syncedMintedKeyRef.current = lastMintedKey;
      setUserApiKey(lastMintedKey);
    } else if (!lastMintedKey) {
      syncedMintedKeyRef.current = null;
    }
  }, [lastMintedKey]);

  React.useEffect(() => {
    if (sharedComboTemplate) {
      setSelectedModelId(`${COMBO_MODEL_PREFIX}${sharedComboTemplate.slug}`);
      setZdrHeaderEnabled(sharedComboTemplate.zdrOnly);
    } else if (initialModelParam) {
      setSelectedModelId(defaultModelId);
    }
  }, [defaultModelId, initialModelParam, sharedComboTemplate]);

  React.useEffect(() => {
    if (!pickerOpen) return;
    requestAnimationFrame(() => pickerInputRef.current?.focus());
    function handleClickOutside(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setPickerOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [pickerOpen]);

  const pickerFiltered = React.useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const matchEntry = (entry: (typeof directory.models)[number]) => {
      if (!q) return true;
      const maker = formatModelMaker(entry.model).toLowerCase();
      return (
        entry.model.name.toLowerCase().includes(q) ||
        entry.model.id.toLowerCase().includes(q) ||
        entry.model.bestFor.toLowerCase().includes(q) ||
        maker.includes(q) ||
        entry.model.routes.some(
          (r) =>
            r.provider.toLowerCase().includes(q) ||
            formatProviderShort(r.provider).toLowerCase().includes(q),
        )
      );
    };

    const elite = directory.eliteModels.filter(matchEntry);
    const byok = directory.optionalByokModels.filter(matchEntry);
    const aliases = directory.aliases.filter(
      (a) =>
        !q ||
        a.id.toLowerCase().includes(q) ||
        a.targetModelId.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q),
    );
    const combos = userCombos.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        `${COMBO_MODEL_PREFIX}${c.slug}`.toLowerCase().includes(q),
    );
    return {
      elite,
      byok,
      aliases,
      combos,
      total: elite.length + byok.length + aliases.length + combos.length,
    };
  }, [
    directory.aliases,
    directory.eliteModels,
    directory.optionalByokModels,
    pickerQuery,
    userCombos,
  ]);

  const selectedEntry = directory.models.find((m) => m.model.id === selectedModelId);
  const selectedAlias = directory.aliases.find((a) => a.id === selectedModelId);
  const selectedCombo = userCombos.find((c) => `${COMBO_MODEL_PREFIX}${c.slug}` === selectedModelId);
  const activeTargetDef = ALL_TARGETS.find((item) => item.id === target) ?? CODE_CLI_TARGETS[0]!;
  const totalCatalogCount = directory.models.length + MEDIA_MODELS.length;
  const apiBase = apiBaseUrl;
  // Remove redundant X-Provider-Key on OAuth-accessible models (including Kimi K3.1 Pro & GLM-5.3 Flash!)
  const requiresByokHeader = Boolean(selectedEntry && !isModelOAuthAccessible(selectedEntry.model));
  const unlockHint = selectedEntry ? formatModelUnlockHint(selectedEntry.model) : null;
  const directOAuth = selectedEntry ? getModelDirectOAuthStart(selectedEntry.model) : null;
  const snippetApiKey = lastMintedKey || 'wsl_live_YOUR_API_KEY';
  const effectiveModifiers = React.useMemo(
    () =>
      activeModifiers.filter(
        (mod) =>
          !selectedModelId.endsWith(mod) &&
          !(mod === ':never-stop' && selectedModelId === 'wireseal/never-stop'),
      ),
    [activeModifiers, selectedModelId],
  );
  const effectiveModelId = `${selectedModelId}${effectiveModifiers.join('')}`;
  const snippet = buildCodeSnippet({
    target,
    modelId: effectiveModelId,
    baseModelId: selectedModelId,
    apiBase,
    requiresByokHeader,
    zdrHeader: zdrHeaderEnabled,
    apiKey: snippetApiKey,
  });
  const sdkShowcaseSnippet = React.useMemo(
    () =>
      buildSdkShowcaseSnippet({
        tab: sdkTab,
        baseModelId: selectedModelId,
        apiBase,
        apiKey: snippetApiKey,
        zdrHeader: zdrHeaderEnabled,
      }),
    [apiBase, sdkTab, selectedModelId, snippetApiKey, zdrHeaderEnabled],
  );
  const providerRoutingSnippet = React.useMemo(
    () =>
      buildProviderRoutingSnippet({
        modelId: effectiveModelId,
        apiBase,
        apiKey: snippetApiKey,
      }),
    [apiBase, effectiveModelId, snippetApiKey],
  );

  function handleDownloadEnv() {
    const envLines = [
      '# Wireseal Gateway Configuration (OpenAI + Anthropic Dual Protocol)',
      `OPENAI_BASE_URL=${apiBase}/v1`,
      `OPENAI_API_KEY=${snippetApiKey}`,
      `ANTHROPIC_BASE_URL=${apiBase}`,
      `ANTHROPIC_AUTH_TOKEN=${snippetApiKey}`,
      `WIRESEAL_MODEL=${effectiveModelId}`,
      `WIRESEAL_ZDR_ONLY=${zdrHeaderEnabled ? 'true' : 'false'}`,
      ...(requiresByokHeader
        ? ['# Optional stateless BYOK key (or save once in /keys):', '# UPSTREAM_FREE_KEY=']
        : []),
      '',
    ];
    const blob = new Blob([envLines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wireseal.env';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleRunDirectGatewayTest(event: React.FormEvent) {
    event.preventDefault();
    const trimmedKey = userApiKey.trim();
    if (!trimmedKey || testingCall) return;

    setTestingCall(true);
    setTestResult(null);
    const started = performance.now();

    try {
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${trimmedKey}`,
        [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
      };
      if (zdrHeaderEnabled) {
        reqHeaders[WIRESEAL_HEADERS.ZDR_ONLY] = 'true';
      }
      if (statelessProviderKey.trim()) {
        reqHeaders[WIRESEAL_HEADERS.PROVIDER_KEY] = statelessProviderKey.trim();
      }

      const res = await fetch(`${apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          model: effectiveModelId,
          messages: [{ role: 'user', content: testPrompt.trim() || 'Hello' }],
          max_tokens: 256,
          stream: false,
        }),
      });

      const durationMs = Math.round(performance.now() - started);
      const wireHeaders = {
        receiptId: res.headers.get(WIRESEAL_HEADERS.RECEIPT_ID),
        signature: res.headers.get(WIRESEAL_HEADERS.SIGNATURE),
        modelRequested: res.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED),
        modelServed: res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED),
        upstreamProvider: res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER),
        proofTier: res.headers.get(WIRESEAL_HEADERS.PROOF_TIER),
        quotaSource: res.headers.get(WIRESEAL_HEADERS.QUOTA_SOURCE),
        zdrEnforced: res.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED),
        toolSafety: res.headers.get(WIRESEAL_HEADERS.TOOL_SAFETY),
        failoverCount: res.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT),
        neverStopActive: res.headers.get(WIRESEAL_HEADERS.NEVER_STOP_ACTIVE),
        cacheStatus: res.headers.get(WIRESEAL_HEADERS.CACHE),
        cacheReadTokens: res.headers.get(WIRESEAL_HEADERS.CACHE_READ_TOKENS),
        redactedCount: res.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT),
        compactedChars: res.headers.get(WIRESEAL_HEADERS.COMPACTED_CHARS),
        webSearch: res.headers.get(WIRESEAL_HEADERS.WEB_SEARCH),
        structuredOutput: res.headers.get(WIRESEAL_HEADERS.STRUCTURED_OUTPUT),
      };

      const rawJson = (await res.json().catch(() => ({}))) as {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string } | string;
      };

      if (!res.ok) {
        const errMsg =
          typeof rawJson.error === 'string'
            ? rawJson.error
            : rawJson.error?.message ?? `Gateway returned HTTP ${res.status}.`;
        setTestResult({
          ok: false,
          httpStatus: res.status,
          durationMs,
          errorText: errMsg,
          headers: wireHeaders,
        });
        return;
      }

      const replyText = rawJson.choices?.[0]?.message?.content ?? '(empty response)';

      let verifiedReceipt: DirectTestResult['verifiedReceipt'];
      if (wireHeaders.receiptId) {
        try {
          let receiptJson: WiresealReceipt | null = null;
          const gwReceiptRes = await fetch(
            `${apiBase}/v1/receipts/${encodeURIComponent(wireHeaders.receiptId)}`,
          ).catch(() => null);
          if (gwReceiptRes?.ok) {
            receiptJson = (await gwReceiptRes.json()) as WiresealReceipt;
          } else {
            const localRes = await fetch(
              `/api/receipts/${encodeURIComponent(wireHeaders.receiptId)}`,
            ).catch(() => null);
            if (localRes?.ok) {
              receiptJson = (await localRes.json()) as WiresealReceipt;
            }
          }

          if (receiptJson) {
            const check = await verifyReceiptInBrowser(receiptJson, directory.jwks);
            verifiedReceipt = check.ok
              ? {
                  receipt: receiptJson,
                  webCryptoOk: true,
                  webCryptoMs: check.durationMs,
                  kid: check.kid,
                }
              : {
                  receipt: receiptJson,
                  webCryptoOk: false,
                  reason: check.reason,
                };
          }
        } catch {
          // Receipt fetch is optional enrichment
        }
      }

      setTestResult({
        ok: true,
        httpStatus: res.status,
        durationMs,
        replyText,
        headers: wireHeaders,
        verifiedReceipt,
      });
    } catch {
      setTestResult({
        ok: false,
        httpStatus: 0,
        durationMs: Math.round(performance.now() - started),
        errorText: `Unable to reach ${apiBase}/v1/chat/completions from browser (check network or CORS).`,
        headers: {
          receiptId: null,
          signature: null,
          modelRequested: null,
          modelServed: null,
          upstreamProvider: null,
          proofTier: null,
          quotaSource: null,
          zdrEnforced: null,
          toolSafety: null,
          failoverCount: null,
          neverStopActive: null,
          cacheStatus: null,
          cacheReadTokens: null,
          redactedCount: null,
          compactedChars: null,
          webSearch: null,
          structuredOutput: null,
        },
      });
    } finally {
      setTestingCall(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-8 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Compact OpticalSilkCanvas Precision Strip Hero (matches /models & /keys) */}
      <header className="relative overflow-hidden rounded-2xl border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <OpticalSilkCanvas seed={2.4} className="absolute inset-0 block h-full w-full" />
        <div className="relative z-10 flex flex-col gap-4 px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]">
                {t.connect.title}
              </h1>
              <span
                dir="ltr"
                className="rounded-full border border-border-strong bg-background/55 px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-secondary-foreground backdrop-blur-md"
              >
                {copy.protocolPill}
              </span>
              {lastMintedKey && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 text-[10.5px] font-medium text-verified',
                    locale === 'en' && 'font-mono',
                  )}
                >
                  <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                  {copy.keyReady}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <p className="text-muted-foreground">
                {t.connect.subtitlePrefix}{' '}
                <span dir="ltr" className="inline-block font-mono font-medium text-foreground">
                  {selectedEntry?.model.name ??
                    selectedCombo?.name ??
                    selectedAlias?.id ??
                    effectiveModelId}
                </span>
              </p>

              {/* Quick-copy Base URL mono pill */}
              <div
                dir="ltr"
                className="inline-flex max-w-full items-center gap-2 rounded-full border border-border-strong bg-background/60 py-0.5 pl-3 pr-1 backdrop-blur-md"
              >
                <span className="hidden shrink-0 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground sm:inline">
                  {copy.baseUrlLabel}:
                </span>
                <code className="truncate font-mono text-[11px] font-medium text-foreground">
                  {apiBase}/v1
                </code>
                <CopyButton
                  value={`${apiBase}/v1`}
                  label={t.common.copy}
                  copiedLabel={t.common.copied}
                  ariaLabel="Copy Base URL"
                  className="h-6 rounded-full border-border/80 bg-surface px-2 text-[10.5px]"
                />
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadEnv}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-background/45 px-3.5 text-xs font-medium text-foreground backdrop-blur-md transition-colors hover:border-verified/60 hover:text-verified instrument-press"
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>{t.connect.downloadEnv}</span>
            </button>
            <button
              type="button"
              onClick={() => openKeyModal(selectedEntry?.model.id ?? selectedAlias?.targetModelId)}
              className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>{t.common.getFreeKey}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Read-Only Shared Combo Template Banner (?combo=...) */}
      {sharedComboTemplate && (
        <section className="space-y-2 border-s-2 border-verified ps-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <GitBranch className="size-3.5 text-verified" />
              <span className="font-semibold text-foreground">{sharedComboTemplate.name}</span>
              <code dir="ltr" className="font-mono text-verified">
                {COMBO_MODEL_PREFIX}
                {sharedComboTemplate.slug}
              </code>
              {sharedComboTemplate.zdrOnly && (
                <span className="font-mono text-[10.5px] text-verified">ZDR</span>
              )}
            </div>
            <Link
              href={comboParam ? `/keys?combo=${encodeURIComponent(comboParam)}` : '/keys'}
              className="text-xs font-semibold text-foreground hover:underline underline-offset-4"
            >
              {t.connect.comboTemplateSave}
            </Link>
          </div>
          <div
            dir="ltr"
            className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
          >
            {sharedComboTemplate.steps.map((step, idx) => (
              <React.Fragment key={`${idx}-${step.modelId}`}>
                {idx > 0 && <span>→</span>}
                <span className="text-secondary-foreground">
                  {step.modelId}
                  {step.provider ? ` (${formatProviderShort(step.provider)})` : ''}
                </span>
              </React.Fragment>
            ))}
          </div>
        </section>
      )}

      {/* Section 1: Flagship Wireseal MCP Server Showcase */}
      <McpConnectShowcase
        apiBase={apiBase}
        apiKey={snippetApiKey}
        hasMintedKey={Boolean(lastMintedKey)}
        modelCount={totalCatalogCount}
        onOpenKeyModal={() => openKeyModal(selectedEntry?.model.id ?? selectedAlias?.targetModelId)}
      />

      {/* Section 2: Direct API, SDKs & Coding IDEs */}
      <section aria-label={copy.directSectionTitle} className="space-y-5 pt-1">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-foreground sm:text-[17px]">
            {copy.directSectionTitle}
          </h2>
          <p className="text-xs text-muted-foreground">{copy.directSectionSubtitle}</p>
        </div>

        {/* Clean Single-Row Model & Preset Control Bar */}
        <div
          ref={pickerRef}
          className={cn(
            'relative z-30 space-y-2.5 border-y border-border py-4',
            pickerOpen && 'z-40',
          )}
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Searchable Model Dropdown Trigger */}
            <div className="flex min-w-0 flex-1 items-center gap-3 lg:max-w-md">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">
                {copy.modelLabel}
              </span>
              <button
                type="button"
                onClick={() => setPickerOpen((prev) => !prev)}
                aria-expanded={pickerOpen}
                aria-haspopup="listbox"
                className="flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-inset px-3 text-start text-xs text-foreground transition-colors hover:border-border-strong focus:border-foreground focus:outline-none"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      selectedEntry && !selectedEntry.liveAvailable ? 'bg-failed' : 'bg-verified',
                    )}
                    aria-hidden="true"
                  />
                  <span dir="ltr" className="truncate font-mono text-xs font-medium">
                    {effectiveModelId}
                  </span>
                  <span
                    dir="ltr"
                    className="hidden shrink-0 font-mono text-[10.5px] text-muted-foreground sm:inline"
                  >
                    {selectedEntry
                      ? formatContextLength(selectedEntry.model.contextLength)
                      : selectedCombo
                        ? 'Combo'
                        : 'Alias'}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground motion-reduce:transition-none"
                  style={{
                    transform: pickerOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                  }}
                />
              </button>
            </div>

            {/* Quick Presets + Collapsible Routing Modifiers Trigger */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {
                    id: 'wireseal/never-stop',
                    prefix: t.home.neverStop,
                    slug: 'wireseal/never-stop',
                    title: t.home.neverStopHint,
                    accent: true,
                  },
                  { id: 'wireseal/auto-code', prefix: null, slug: 'wireseal/auto-code', accent: false },
                  { id: 'wireseal/fast', prefix: null, slug: 'wireseal/fast', accent: false },
                ] as const
              ).map((preset) => {
                const active = selectedModelId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-connect-preset={preset.id}
                    aria-pressed={active}
                    title={'title' in preset ? preset.title : undefined}
                    onClick={() => {
                      setSelectedModelId(preset.id);
                      if (preset.id === 'wireseal/never-stop') {
                        setActiveModifiers((prev) => prev.filter((item) => item !== ':never-stop'));
                      }
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[10.5px] font-medium transition-colors instrument-press',
                      active
                        ? 'border-verified/55 bg-verified/12 text-verified'
                        : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                    )}
                  >
                    {preset.accent && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          active ? 'bg-verified' : 'bg-muted-foreground/50',
                        )}
                      />
                    )}
                    {preset.prefix && (
                      <>
                        <span>{preset.prefix}</span>
                        <span aria-hidden="true" className="opacity-50">
                          ·
                        </span>
                      </>
                    )}
                    <span dir="ltr" className="font-mono">
                      {preset.slug}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                aria-expanded={optionsOpen || activeModifiers.length > 0}
                onClick={() => setOptionsOpen((prev) => !prev)}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                  optionsOpen || activeModifiers.length > 0
                    ? 'border-verified-border bg-verified-bg text-verified'
                    : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <SlidersHorizontal className="size-3" aria-hidden="true" />
                <span>
                  {activeModifiers.length > 0
                    ? `${copy.optionPrefix}: ${activeModifiers.join('')}`
                    : optionsOpen
                      ? copy.hideOptions
                      : copy.routingOptions}
                </span>
              </button>
            </div>
          </div>

          {/* Collapsible Inline Composable V5.0 Routing Modifiers */}
          <AnimatePresence initial={false}>
            {(optionsOpen || activeModifiers.length > 0) && (
              <motion.div
                key="connect-routing-modifiers"
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={{
                  height: 'auto',
                  opacity: 1,
                  transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.06 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div
                    dir="ltr"
                    role="group"
                    aria-label={t.connect.slugModifiersTitle}
                    className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]"
                  >
                    <button
                      type="button"
                      aria-pressed={activeModifiers.length === 0}
                      onClick={() => setActiveModifiers([])}
                      className={cn(
                        'cursor-pointer rounded-md border px-2 py-0.5 transition-colors instrument-press',
                        activeModifiers.length === 0
                          ? 'border-verified-border bg-verified-bg font-semibold text-verified'
                          : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {t.connect.defaultModifier}
                    </button>
                    {COMPOSABLE_MODIFIER_ORDER.map((mod) => {
                      const active = activeModifiers.includes(mod);
                      return (
                        <button
                          key={mod}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleModifier(mod)}
                          className={cn(
                            'cursor-pointer rounded-md border px-2 py-0.5 transition-colors instrument-press',
                            active
                              ? 'border-verified-border bg-verified-bg font-semibold text-verified'
                              : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                          )}
                        >
                          {mod}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground">{t.connect.slugModifiersDesc}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Searchable Model Picker Popover */}
          <AnimatePresence>
            {pickerOpen && (
              <motion.div
                key="connect-model-picker-dropdown"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, transform: 'scale(0.97) translateY(-4px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'scale(1) translateY(0px)',
                  transition: { duration: reduceMotion ? 0.1 : 0.18, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : {
                        opacity: 0,
                        transform: 'scale(0.97) translateY(-4px)',
                        transition: { duration: 0.13, ease: EASE_OUT },
                      }
                }
                style={{ transformOrigin: 'top left' }}
                className="absolute left-0 top-[calc(100%+4px)] z-40 w-full max-w-xl overflow-hidden rounded-2xl border border-border-strong bg-surface-solid shadow-2xl"
              >
                <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 focus-within:ring-2 focus-within:ring-inset focus-within:ring-foreground/50">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    ref={pickerInputRef}
                    type="text"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    aria-label="Filter models or providers"
                    placeholder={copy.searchPlaceholder(directory.models.length)}
                    className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  {pickerQuery && (
                    <button
                      type="button"
                      onClick={() => setPickerQuery('')}
                      aria-label="Clear model search"
                      className="cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <div role="listbox" className="max-h-72 overflow-y-auto py-1.5 text-xs">
                  {pickerFiltered.total === 0 ? (
                    <div className="px-3 py-6 text-center text-muted-foreground">
                      {copy.noMatchingModels}
                    </div>
                  ) : (
                    <>
                      {pickerFiltered.combos.length > 0 && (
                        <div className="mb-1">
                          <div
                            className={cn(
                              'px-3 py-1 text-verified',
                              locale === 'en'
                                ? 'font-mono text-[10px] uppercase tracking-wider'
                                : 'text-[11px] font-medium',
                            )}
                          >
                            {t.connect.yourCustomCombos} ({pickerFiltered.combos.length})
                          </div>
                          {pickerFiltered.combos.map((combo) => {
                            const comboModelId = `${COMBO_MODEL_PREFIX}${combo.slug}`;
                            return (
                              <button
                                key={combo.id}
                                type="button"
                                role="option"
                                aria-selected={selectedModelId === comboModelId}
                                onClick={() => {
                                  setSelectedModelId(comboModelId);
                                  setZdrHeaderEnabled(combo.zdrOnly);
                                  setPickerOpen(false);
                                  setPickerQuery('');
                                }}
                                className={cn(
                                  'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                                  selectedModelId === comboModelId &&
                                    'bg-surface-hover text-foreground',
                                )}
                              >
                                <span className="min-w-0 truncate font-medium text-foreground">
                                  {combo.name}
                                </span>
                                <span
                                  dir="ltr"
                                  className="shrink-0 font-mono text-[10px] text-verified"
                                >
                                  {comboModelId}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {pickerFiltered.aliases.length > 0 && (
                        <div className="mb-1">
                          <div
                            className={cn(
                              'px-3 py-1 text-muted-foreground',
                              locale === 'en'
                                ? 'font-mono text-[10px] uppercase tracking-wider'
                                : 'text-[11px] font-medium',
                            )}
                          >
                            {copy.semanticAliases} ({pickerFiltered.aliases.length})
                          </div>
                          {pickerFiltered.aliases.map((alias) => (
                            <button
                              key={alias.id}
                              type="button"
                              role="option"
                              aria-selected={selectedModelId === alias.id}
                              onClick={() => {
                                setSelectedModelId(alias.id);
                                if (alias.id === 'wireseal/never-stop') {
                                  setActiveModifiers((prev) =>
                                    prev.filter((item) => item !== ':never-stop'),
                                  );
                                }
                                setPickerOpen(false);
                                setPickerQuery('');
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                                selectedModelId === alias.id && 'bg-surface-hover text-foreground',
                              )}
                            >
                              <span
                                dir="ltr"
                                className={cn(
                                  'truncate font-mono text-[11px]',
                                  alias.id === 'wireseal/never-stop' &&
                                    'font-semibold text-verified',
                                )}
                              >
                                {alias.id}
                              </span>
                              <span
                                dir="ltr"
                                className="truncate font-mono text-[10px] text-muted-foreground"
                              >
                                → {alias.targetModelId}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      <PickerGroup
                        title={`1-Click OAuth Free (${pickerFiltered.elite.length})`}
                        entries={pickerFiltered.elite}
                        selectedId={selectedModelId}
                        onSelect={(id) => {
                          setSelectedModelId(id);
                          setPickerOpen(false);
                          setPickerQuery('');
                        }}
                      />
                      <PickerGroup
                        title={`Zero-Card Free Recurring BYOK (${pickerFiltered.byok.length})`}
                        entries={pickerFiltered.byok}
                        selectedId={selectedModelId}
                        onSelect={(id) => {
                          setSelectedModelId(id);
                          setPickerOpen(false);
                          setPickerQuery('');
                        }}
                      />
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Clean 2-Category Group Switcher + Sliding Active Target Tabs */}
        <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:gap-4">
          <LayoutGroup id="connect-group-tabs">
            <div
              role="tablist"
              aria-label="Integration category"
              className="inline-flex h-8 w-fit shrink-0 items-center rounded-full border border-border bg-inset p-0.5 text-[11px]"
            >
              {(
                [
                  { id: 'code' as const, label: copy.groupCodeCli, count: CODE_CLI_TARGETS.length },
                  { id: 'ides' as const, label: copy.groupIdesApps, count: IDE_APP_TARGETS.length },
                ]
              ).map((group) => {
                const active = activeGroup === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleGroupChange(group.id)}
                    className={cn(
                      'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 font-medium transition-colors duration-150 instrument-press',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="connect-group-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-0 z-0 rounded-full border border-border-strong bg-surface-solid shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{group.label}</span>
                    <span
                      dir="ltr"
                      className={cn(
                        'relative z-10 font-mono text-[10px] tabular-nums',
                        active ? 'text-verified' : 'text-muted-foreground/80',
                      )}
                    >
                      {group.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <span
            aria-hidden="true"
            className="hidden h-5 w-px shrink-0 bg-border-strong/70 lg:inline-block"
          />

          <LayoutGroup id="connect-target-tabs">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeGroup}
                role="tablist"
                aria-label="Client language or IDE"
                initial={
                  reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(4px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0.01 : 0.15, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : {
                        opacity: 0,
                        transform: 'translateY(3px)',
                        transition: { duration: 0.09, ease: EASE_OUT },
                      }
                }
                className="flex flex-wrap items-center gap-1.5"
              >
                {activeGroupTargets.map((tab) => {
                  const active = target === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleTargetChange(tab.id)}
                      className={cn(
                        'relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 instrument-press',
                        active
                          ? 'border-transparent text-foreground'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="connect-target-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute -inset-px z-0 rounded-lg border border-verified/60 bg-verified/10 shadow-[0_0_16px_-6px_rgba(16,185,129,0.45)]"
                        />
                      )}
                      <ClientIcon
                        client={tab.icon}
                        size={14}
                        className={cn('relative z-10', active ? 'text-verified' : 'text-current')}
                      />
                      <span dir="ltr" className="relative z-10">
                        {tab.label}
                      </span>
                    </button>
                  );
                })}
              </motion.div>
            </AnimatePresence>
          </LayoutGroup>
        </div>

        {/* Clean Syntax-Highlighted Code Surface */}
        <div className="overflow-hidden rounded-xl border border-border bg-inset">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface-solid/60 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <ClientIcon client={activeTargetDef.icon} size={14} className="text-foreground" />
              <span dir="ltr" className="font-semibold text-foreground">
                {activeTargetDef.label}
              </span>
              <span dir="ltr" className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
                · {activeTargetDef.hint}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-pressed={zdrHeaderEnabled}
                onClick={() => setZdrHeaderEnabled((prev) => !prev)}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                  zdrHeaderEnabled
                    ? 'border-verified-border bg-verified-bg text-verified'
                    : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <Shield className="size-3" aria-hidden="true" />
                <span>{t.connect.zdrHeader}</span>
              </button>

              <CopyButton
                value={snippet}
                label={t.connect.copyCode}
                copiedLabel={t.common.copied}
                className="h-7 rounded-full border-transparent bg-primary px-3 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
              />
            </div>
          </div>

          {activeTargetDef.installCmd && (
            <div
              dir="ltr"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-background/40 px-4 py-2 font-mono text-[11px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-muted-foreground">{copy.sdkInstallLabel}:</span>
                <code className="truncate text-foreground">{activeTargetDef.installCmd}</code>
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified sm:inline-flex">
                  {copy.sdkZeroDepBadge}
                </span>
                <CopyButton
                  value={activeTargetDef.installCmd}
                  label={t.common.copy}
                  copiedLabel={t.common.copied}
                  className="h-6 rounded-full border-border bg-surface px-2.5 text-[10.5px]"
                />
              </div>
            </div>
          )}

          <div className="relative overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.pre
                key={`${target}:${effectiveModelId}:${zdrHeaderEnabled ? 'zdr' : 'any'}`}
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, transform: 'translateY(5px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : {
                        opacity: 0,
                        transform: 'translateY(4px)',
                        transition: { duration: 0.11, ease: EASE_OUT },
                      }
                }
                dir="ltr"
                tabIndex={0}
                role="region"
                aria-label={`${target} integration code snippet`}
                className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-secondary-foreground"
              >
                <HighlightedCode code={snippet} />
              </motion.pre>
            </AnimatePresence>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          {unlockHint ? (
            <span className="flex flex-wrap items-center gap-2">
              {directOAuth ? (
                <a
                  href={directOAuth.startPath}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {copy.connectFreeOneClick} ({directOAuth.providerName})
                </a>
              ) : (
                <Link
                  href={`/keys?provider=${encodeURIComponent(unlockHint.primaryProvider)}`}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {copy.connectInKeys(formatProviderShort(unlockHint.primaryProvider))}
                </Link>
              )}
              {selectedEntry && (() => {
                const hasZdr = selectedEntry.model.routes.some((r) => r.privacyPolicy === 'zdr');
                const hasLogsNoTrain =
                  !hasZdr &&
                  selectedEntry.model.routes.some(
                    (r) => r.privacyPolicy === 'upstream-logs-no-train',
                  );
                return (
                  <span
                    dir="ltr"
                    className={cn(
                      'rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium',
                      hasZdr
                        ? 'border-verified-border bg-verified-bg text-verified'
                        : hasLogsNoTrain
                          ? 'border-border bg-surface text-secondary-foreground'
                          : 'border-degraded/45 bg-degraded/10 text-degraded',
                    )}
                  >
                    {hasZdr ? 'ZDR' : hasLogsNoTrain ? 'Logs · No Train' : 'Non-ZDR / Trains'}
                  </span>
                );
              })()}
            </span>
          ) : (
            <span>{copy.openAiSignedNote}</span>
          )}
          <span className={cn('text-[11px] text-verified', locale === 'en' && 'font-mono')}>
            {t.connect.zeroSilentSwaps}
          </span>
        </div>
      </section>

      {/* Section 2B: Official V5.0 SDKs, Composable Modifiers & Granular Provider Routing */}
      <section aria-label={copy.sdkSectionTitle} className="space-y-5 border-t border-border pt-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-[-0.02em] text-foreground sm:text-[17px]">
                {copy.sdkSectionTitle}
              </h2>
              <span
                dir="ltr"
                className="inline-flex items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10.5px] font-medium text-verified"
              >
                <Package className="size-3" aria-hidden="true" />
                {copy.sdkZeroDepBadge}
              </span>
            </div>
            <p className="max-w-3xl text-xs text-muted-foreground">{copy.sdkSectionSubtitle}</p>
          </div>
        </div>

        {/* Official SDK Showcase Card: TypeScript SDK, Vercel AI SDK, Python SDK */}
        <div className="overflow-hidden rounded-xl border border-border bg-inset">
          <div className="flex flex-col gap-3 border-b border-border/80 bg-surface-solid/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <LayoutGroup id="connect-v50-sdk-tabs">
              <div
                role="tablist"
                aria-label="Official Wireseal SDKs"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    {
                      id: 'ts-sdk' as const,
                      label: '@wireseal/sdk',
                      sub: 'TypeScript',
                      icon: 'javascript' as const,
                      install: 'npm i @wireseal/sdk',
                    },
                    {
                      id: 'ai-sdk' as const,
                      label: '@wireseal/sdk/ai-sdk',
                      sub: 'Vercel AI SDK',
                      icon: 'javascript' as const,
                      install: 'npm i @wireseal/sdk @ai-sdk/openai-compatible ai',
                    },
                    {
                      id: 'py-sdk' as const,
                      label: 'wireseal',
                      sub: 'Python 3.10+',
                      icon: 'python' as const,
                      install: 'pip install wireseal',
                    },
                  ] as const
                ).map((item) => {
                  const active = sdkTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSdkTab(item.id)}
                      className={cn(
                        'relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-150 instrument-press',
                        active
                          ? 'border-transparent text-foreground'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="connect-v50-sdk-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="pointer-events-none absolute -inset-px z-0 rounded-lg border border-verified/60 bg-verified/10"
                        />
                      )}
                      <ClientIcon
                        client={item.icon}
                        size={14}
                        className={cn('relative z-10', active ? 'text-verified' : 'text-current')}
                      />
                      <span dir="ltr" className="relative z-10 font-mono text-[11.5px]">
                        {item.label}
                      </span>
                      <span
                        dir="ltr"
                        className="relative z-10 hidden text-[10.5px] text-muted-foreground md:inline"
                      >
                        · {item.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>

            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const installCmd =
                  sdkTab === 'ts-sdk'
                    ? 'npm i @wireseal/sdk'
                    : sdkTab === 'ai-sdk'
                      ? 'npm i @wireseal/sdk @ai-sdk/openai-compatible ai'
                      : 'pip install wireseal';
                return (
                  <div
                    dir="ltr"
                    className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-background/60 py-0.5 pl-3 pr-1 font-mono text-[11px]"
                  >
                    <code className="truncate text-foreground">{installCmd}</code>
                    <CopyButton
                      value={installCmd}
                      label={t.common.copy}
                      copiedLabel={t.common.copied}
                      className="h-6 rounded-full border-border bg-surface px-2 text-[10px]"
                    />
                  </div>
                );
              })()}
              <CopyButton
                value={sdkShowcaseSnippet}
                label={t.connect.copyCode}
                copiedLabel={t.common.copied}
                className="h-7 rounded-full border-transparent bg-primary px-3 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
              />
            </div>
          </div>

          <div className="relative overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.pre
                key={`${sdkTab}:${selectedModelId}:${zdrHeaderEnabled ? 'zdr' : 'any'}`}
                initial={
                  reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(4px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : {
                        opacity: 0,
                        transform: 'translateY(3px)',
                        transition: { duration: 0.1, ease: EASE_OUT },
                      }
                }
                dir="ltr"
                tabIndex={0}
                role="region"
                aria-label={`${sdkTab} official SDK example`}
                className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-secondary-foreground"
              >
                <HighlightedCode code={sdkShowcaseSnippet} />
              </motion.pre>
            </AnimatePresence>
          </div>
        </div>

        {/* Composable Modifiers Ledger + Granular Provider Routing Card */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Interactive Composable Modifiers Quick Reference */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface-solid/60 px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-foreground">{copy.modifiersTitle}</h3>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{copy.modifiersSubtitle}</p>
              </div>
              <span className="shrink-0 rounded-full border border-border bg-inset px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {copy.modifiersClickHint}
              </span>
            </div>

            <div className="divide-y divide-border/70">
              {(
                [
                  {
                    mod: ':zdr' as const,
                    header: WIRESEAL_HEADERS.ZDR_ONLY,
                    desc: copy.modDescZdr,
                  },
                  {
                    mod: ':fast' as const,
                    header: `${WIRESEAL_HEADERS.SORT}: latency`,
                    desc: copy.modDescFast,
                  },
                  {
                    mod: ':never-stop' as const,
                    header: WIRESEAL_HEADERS.NEVER_STOP,
                    desc: copy.modDescNeverStop,
                  },
                  {
                    mod: ':redact' as const,
                    header: WIRESEAL_HEADERS.REDACT,
                    desc: copy.modDescRedact,
                  },
                  {
                    mod: ':compact' as const,
                    header: WIRESEAL_HEADERS.COMPACT,
                    desc: copy.modDescCompact,
                  },
                  {
                    mod: ':online' as const,
                    header: WIRESEAL_HEADERS.ONLINE,
                    desc: copy.modDescOnline,
                  },
                  {
                    mod: ':cache' as const,
                    header: WIRESEAL_HEADERS.CACHE,
                    desc: copy.modDescCache,
                  },
                ] as const
              ).map((row) => {
                const active = activeModifiers.includes(row.mod);
                return (
                  <button
                    key={row.mod}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleModifier(row.mod)}
                    className={cn(
                      'flex w-full cursor-pointer flex-col gap-1.5 px-4 py-2.5 text-start transition-colors hover:bg-surface-hover sm:flex-row sm:items-center sm:justify-between sm:gap-3',
                      active && 'bg-verified/6',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        dir="ltr"
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold',
                          active
                            ? 'border-verified-border bg-verified-bg text-verified'
                            : 'border-border bg-inset text-foreground',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 rounded-full',
                            active ? 'bg-verified' : 'bg-muted-foreground/40',
                          )}
                        />
                        {row.mod}
                      </span>
                      <span className="min-w-0 text-xs text-secondary-foreground">{row.desc}</span>
                    </div>
                    <code
                      dir="ltr"
                      className="shrink-0 font-mono text-[10.5px] text-muted-foreground"
                    >
                      {row.header}
                    </code>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Granular provider: { order, ignore, only, sort } + json_schema Snippet */}
          <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-inset lg:col-span-5">
            <div className="flex items-start justify-between gap-2 border-b border-border/80 bg-surface-solid/60 px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Route className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-foreground">{copy.routingCardTitle}</h3>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {copy.routingCardSubtitle}
                </p>
              </div>
              <CopyButton
                value={providerRoutingSnippet}
                label={t.common.copy}
                copiedLabel={t.common.copied}
                className="h-7 shrink-0 rounded-full border-border bg-surface px-2.5 text-[10.5px]"
              />
            </div>

            <pre
              dir="ltr"
              tabIndex={0}
              role="region"
              aria-label="Granular provider routing snippet"
              className="flex-1 overflow-x-auto p-4 font-mono text-[11.5px] leading-relaxed text-secondary-foreground"
            >
              <HighlightedCode code={providerRoutingSnippet} />
            </pre>
          </div>
        </div>
      </section>

      {/* Section 3: Quiet Collapsible "Test Your Key" Drawer */}
      <section className="border-t border-border pt-5">
        <button
          type="button"
          onClick={() => setTesterOpen((prev) => !prev)}
          aria-expanded={testerOpen}
          className="flex w-full cursor-pointer items-center justify-between gap-3 py-1 text-start transition-colors"
        >
          <div className="min-w-0">
            <span className="text-sm font-semibold text-foreground">{t.connect.testOwnKey}</span>
            <p className="mt-0.5 text-xs text-muted-foreground">{t.connect.testOwnKeyDesc}</p>
          </div>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground motion-reduce:transition-none"
            style={{
              transform: testerOpen ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
            }}
          />
        </button>

        <AnimatePresence initial={false}>
          {testerOpen && (
            <motion.div
              key="connect-tester-accordion"
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.01 } }
                  : { height: 'auto', opacity: 1, transition: { duration: 0.24, ease: EASE_DRAWER } }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.17, ease: EASE_OUT } }
              }
              className="overflow-hidden"
            >
              <form onSubmit={handleRunDirectGatewayTest} className="space-y-4 pt-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t.connect.yourWiresealKey}
                    </span>
                    <input
                      type="password"
                      dir="ltr"
                      required
                      value={userApiKey}
                      onChange={(e) => setUserApiKey(e.target.value)}
                      placeholder="wsl_live_..."
                      className="h-9 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t.connect.optionalProviderKey}
                    </span>
                    <input
                      type="password"
                      dir="ltr"
                      value={statelessProviderKey}
                      onChange={(e) => setStatelessProviderKey(e.target.value)}
                      placeholder={copy.optionalPlaceholder}
                      className="h-9 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={testPrompt}
                    onChange={(e) => setTestPrompt(e.target.value)}
                    aria-label="Test prompt"
                    placeholder={copy.promptPlaceholder}
                    className="h-9 min-w-52 flex-1 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={testingCall || !userApiKey.trim()}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
                  >
                    {testingCall ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    {testingCall ? t.connect.callingGateway : t.connect.runDirectCall}
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {testResult && (
                    <motion.div
                      key="connect-test-result"
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.1 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.22, ease: EASE_OUT },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
                      }
                      className="overflow-hidden"
                    >
                      <div className="space-y-3 border-t border-dashed border-border pt-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              dir="ltr"
                              className={cn(
                                'font-mono font-semibold',
                                testResult.ok ? 'text-verified' : 'text-failed',
                              )}
                            >
                              {testResult.httpStatus
                                ? `HTTP ${testResult.httpStatus}`
                                : copy.networkError}
                            </span>
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] text-muted-foreground tabular-nums"
                            >
                              {testResult.durationMs}ms
                            </span>
                          </div>

                          {testResult.verifiedReceipt && (
                            <span
                              dir="ltr"
                              className={cn(
                                'inline-flex items-center gap-1 font-mono text-[11px]',
                                testResult.verifiedReceipt.webCryptoOk
                                  ? 'text-verified'
                                  : 'text-failed',
                              )}
                            >
                              {testResult.verifiedReceipt.webCryptoOk ? (
                                <>
                                  <CheckCircle2 className="size-3.5" />
                                  {copy.verifiedLabel} ({testResult.verifiedReceipt.webCryptoMs}ms)
                                </>
                              ) : (
                                <>
                                  <AlertTriangle className="size-3.5" />
                                  {testResult.verifiedReceipt.reason}
                                </>
                              )}
                            </span>
                          )}
                        </div>

                        {testResult.replyText && (
                          <div className="rounded-lg border border-border bg-inset p-3.5 font-mono text-xs text-foreground">
                            {testResult.replyText}
                          </div>
                        )}

                        {testResult.errorText && (
                          <div className="border-s-2 border-failed ps-3 text-xs text-failed">
                            {testResult.errorText}
                          </div>
                        )}

                        <div className="text-xs">
                          <button
                            type="button"
                            aria-expanded={headersOpen}
                            onClick={() => setHeadersOpen((prev) => !prev)}
                            className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <span>{copy.responseHeaders}</span>
                            <ChevronDown
                              aria-hidden="true"
                              className={cn(
                                'size-3 shrink-0 motion-reduce:transition-none',
                                !reduceMotion && 'transition-transform duration-200',
                              )}
                              style={{
                                transform: headersOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                              }}
                            />
                          </button>

                          <AnimatePresence initial={false}>
                            {headersOpen && (
                              <motion.div
                                key="connect-response-headers"
                                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                animate={
                                  reduceMotion
                                    ? { opacity: 1, transition: { duration: 0.01 } }
                                    : {
                                        height: 'auto',
                                        opacity: 1,
                                        transition: { duration: 0.2, ease: EASE_DRAWER },
                                      }
                                }
                                exit={
                                  reduceMotion
                                    ? { opacity: 0, transition: { duration: 0.01 } }
                                    : {
                                        height: 0,
                                        opacity: 0,
                                        transition: { duration: 0.14, ease: EASE_OUT },
                                      }
                                }
                                className="overflow-hidden"
                              >
                                <div className="mt-2 divide-y divide-border/70 border-y border-border/70 font-mono text-[11px]">
                                  <HeaderLine
                                    name="X-Wireseal-Receipt-Id"
                                    value={testResult.headers.receiptId ?? '—'}
                                  />
                                  <HeaderLine
                                    name="X-Wireseal-Model-Served"
                                    value={testResult.headers.modelServed ?? '—'}
                                  />
                                  <HeaderLine
                                    name="X-Wireseal-Upstream-Provider"
                                    value={testResult.headers.upstreamProvider ?? '—'}
                                  />
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.QUOTA_SOURCE}
                                    value={testResult.headers.quotaSource ?? '—'}
                                  />
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.ZDR_ENFORCED}
                                    value={testResult.headers.zdrEnforced ?? '—'}
                                  />
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.TOOL_SAFETY}
                                    value={testResult.headers.toolSafety ?? '—'}
                                  />
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.FAILOVER_COUNT}
                                    value={testResult.headers.failoverCount ?? '0'}
                                  />
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.NEVER_STOP_ACTIVE}
                                    value={testResult.headers.neverStopActive ?? '—'}
                                  />
                                  {testResult.headers.cacheStatus && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.CACHE}
                                      value={testResult.headers.cacheStatus}
                                    />
                                  )}
                                  {testResult.headers.cacheReadTokens && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.CACHE_READ_TOKENS}
                                      value={testResult.headers.cacheReadTokens}
                                    />
                                  )}
                                  {testResult.headers.redactedCount && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.REDACTED_COUNT}
                                      value={testResult.headers.redactedCount}
                                    />
                                  )}
                                  {testResult.headers.compactedChars && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.COMPACTED_CHARS}
                                      value={testResult.headers.compactedChars}
                                    />
                                  )}
                                  {testResult.headers.webSearch && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.WEB_SEARCH}
                                      value={testResult.headers.webSearch}
                                    />
                                  )}
                                  {testResult.headers.structuredOutput && (
                                    <HeaderLine
                                      name={WIRESEAL_HEADERS.STRUCTURED_OUTPUT}
                                      value={testResult.headers.structuredOutput}
                                    />
                                  )}
                                  <HeaderLine
                                    name={WIRESEAL_HEADERS.SIGNATURE}
                                    value={
                                      testResult.headers.signature
                                        ? truncateMiddle(testResult.headers.signature, 16, 10)
                                        : '—'
                                    }
                                  />
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        {testResult.verifiedReceipt?.receipt && (
                          <button
                            type="button"
                            onClick={() =>
                              openProofForModel(
                                testResult.verifiedReceipt!.receipt.modelServed,
                                testResult.verifiedReceipt!.receipt,
                              )
                            }
                            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-verified hover:underline underline-offset-4"
                          >
                            <ShieldCheck className="size-3.5" />
                            {t.connect.inspectReceiptDrawer}
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </form>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </div>
  );
}

function PickerGroup({
  title,
  entries,
  selectedId,
  onSelect,
}: {
  readonly title: string;
  readonly entries: readonly ReturnType<typeof useWireseal>['directory']['models'][number][];
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="mb-1">
      <div className="px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        {title}
      </div>
      {entries.map((entry) => {
        const selected = entry.model.id === selectedId;
        return (
          <button
            key={entry.model.id}
            type="button"
            role="option"
            aria-selected={selected}
            onClick={() => onSelect(entry.model.id)}
            className={cn(
              'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
              selected && 'bg-surface-hover text-foreground',
            )}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {selected && <Check className="size-3 shrink-0 text-verified" />}
                <span dir="ltr" className="truncate font-medium text-foreground">
                  {entry.model.name}
                </span>
              </div>
              <div dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                {entry.model.id}
              </div>
            </div>
            <span
              dir="ltr"
              className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums"
            >
              {formatContextLength(entry.model.contextLength)} · {entry.model.typicalTokPerSec} t/s
            </span>
          </button>
        );
      })}
    </div>
  );
}

function HeaderLine({ name, value }: { readonly name: string; readonly value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <span dir="ltr" className="shrink-0 text-muted-foreground">
        {name}
      </span>
      <span dir="ltr" className="truncate text-foreground">
        {value}
      </span>
    </div>
  );
}
