'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, KeyRound, Terminal } from 'lucide-react';
import { useI18n } from '@/lib/i18n/context';
import type { Locale } from '@/lib/i18n';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ClientIcon, type ClientIconKey } from './client-icons';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { WiresealLogo } from './wireseal-logo';

type McpClientId = 'claude' | 'chatgpt' | 'cursor' | 'claudecode' | 'vscode' | 'windsurf';
type McpTransport = 'http' | 'stdio';

interface McpCopy {
  readonly title: string;
  readonly protocolPill: string;
  readonly pitch: (count: number) => string;
  readonly serverUrlLabel: string;
  readonly remoteHttp: string;
  readonly localStdio: string;
  readonly badges: Readonly<Record<McpClientId, string>>;
  readonly keyAutoFilled: string;
  readonly keyPlaceholderHint: string;
  readonly getKeyLink: string;
  readonly addToCursor: string;
  readonly installInVsCode: string;
  readonly oneClickHint: string;
  readonly orPasteConfig: string;
  readonly runInTerminal: string;
  readonly copyCommand: string;
  readonly copyConfig: string;
  readonly claudeConnectorTitle: string;
  readonly claudeConnectorStep: string;
  readonly claudeDesktopTitle: string;
  readonly chatgptStepsTitle: string;
  readonly chatgptStep1: string;
  readonly chatgptStep2: string;
  readonly chatgptStep3: string;
  readonly chatgptRemoteNote: string;
  readonly switchToRemoteHttp: string;
  readonly mcpUrlField: string;
  readonly authHeaderField: string;
  readonly windsurfHint: string;
  readonly toolsLabel: string;
  readonly oauthReadyBadge: string;
  readonly oauthReadyNote: string;
  readonly toolDesc: Readonly<Record<McpToolName, string>>;
}

type McpToolName =
  | 'wireseal_delegate_subtask'
  | 'wireseal_list_live_models'
  | 'wireseal_verify_receipt'
  | 'wireseal_check_pool_health';

const MCP_TOOLS: readonly McpToolName[] = [
  'wireseal_delegate_subtask',
  'wireseal_list_live_models',
  'wireseal_verify_receipt',
  'wireseal_check_pool_health',
];

const MCP_COPY: Readonly<Record<Locale, McpCopy>> = {
  en: {
    title: 'Wireseal MCP Server',
    protocolPill: 'Streamable HTTP · Stdio',
    pitch: (count) =>
      `Use ${count} verified free AI models and live Ed25519 receipt checks natively inside Claude, ChatGPT, Cursor & VS Code.`,
    serverUrlLabel: 'MCP Server URL',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    badges: {
      claude: 'Desktop · Web',
      chatgpt: 'Connectors',
      cursor: '1-Click',
      claudecode: 'CLI',
      vscode: '1-Click',
      windsurf: 'IDE',
    },
    keyAutoFilled: 'Key auto-filled (RAM-only)',
    keyPlaceholderHint: 'Using placeholder key.',
    getKeyLink: 'Get free key to auto-fill',
    addToCursor: 'Add to Cursor',
    installInVsCode: 'Install in VS Code',
    oneClickHint: 'Opens your editor directly with Wireseal MCP preconfigured.',
    orPasteConfig: 'Or add to',
    runInTerminal: 'Run one command in your terminal',
    copyCommand: 'Copy Command',
    copyConfig: 'Copy Config',
    claudeConnectorTitle: 'Claude.ai Web & Desktop Connector',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeDesktopTitle: 'Claude Desktop config',
    chatgptStepsTitle: 'ChatGPT Custom Connector (3 steps)',
    chatgptStep1: 'Open Settings → Apps & Connectors → Create Connector.',
    chatgptStep2: 'Paste the MCP Server URL below.',
    chatgptStep3: 'Choose Bearer auth and paste your Authorization header.',
    chatgptRemoteNote: 'ChatGPT Connectors connect directly over Remote Streamable HTTP.',
    switchToRemoteHttp: 'Switch to Remote HTTP',
    mcpUrlField: 'MCP Server URL',
    authHeaderField: 'Authorization Header',
    windsurfHint: 'Add to Windsurf MCP settings',
    toolsLabel: '4 Live Gateway Tools',
    oauthReadyBadge: 'OAuth 2.1 Ready',
    oauthReadyNote:
      'Claude, ChatGPT, Cursor & VS Code auto-discover PKCE sign-in from the MCP URL, or use a wsl_live_ Bearer key.',
    toolDesc: {
      wireseal_delegate_subtask: 'Run verified free models via your vault',
      wireseal_list_live_models: 'Inspect live catalog, ZDR & speeds',
      wireseal_verify_receipt: 'Verify Ed25519 & Merkle inclusion',
      wireseal_check_pool_health: 'Check connected pools & cooldowns',
    },
  },
  fa: {
    title: 'سرور MCP وایرسیل',
    protocolPill: 'Streamable HTTP · Stdio',
    pitch: (count) =>
      `از ${count} مدل رایگان تاییدشده و راستی‌آزمایی زنده Ed25519 مستقیماً درون Claude، ChatGPT، Cursor و VS Code استفاده کنید.`,
    serverUrlLabel: 'نشانی سرور MCP',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    badges: {
      claude: 'دسکتاپ · وب',
      chatgpt: 'کانکتورها',
      cursor: 'نصب ۱ کلیک',
      claudecode: 'ترمینال',
      vscode: 'نصب ۱ کلیک',
      windsurf: 'محیط کدنویسی',
    },
    keyAutoFilled: 'کلید جای‌گذاری شد (فقط در رم)',
    keyPlaceholderHint: 'در حال نمایش کلید نمونه.',
    getKeyLink: 'دریافت کلید رایگان برای جای‌گذاری خودکار',
    addToCursor: 'افزودن به Cursor',
    installInVsCode: 'نصب در VS Code',
    oneClickHint: 'ویرایشگر شما را مستقیم با تنظیمات آماده MCP باز می‌کند.',
    orPasteConfig: 'یا اضافه کنید به',
    runInTerminal: 'این دستور را در ترمینال اجرا کنید',
    copyCommand: 'کپی دستور',
    copyConfig: 'کپی تنظیمات',
    claudeConnectorTitle: 'کانکتور وب و دسکتاپ Claude.ai',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeDesktopTitle: 'فایل تنظیمات Claude Desktop',
    chatgptStepsTitle: 'اتصال به ChatGPT در ۳ مرحله',
    chatgptStep1: 'تنظیمات ChatGPT را باز کنید و در Apps & Connectors گزینه Create Connector را بزنید.',
    chatgptStep2: 'نشانی سرور MCP زیر را وارد کنید.',
    chatgptStep3: 'احراز هویت Bearer را انتخاب کرده و هدر Authorization را قرار دهید.',
    chatgptRemoteNote: 'کانکتورهای ChatGPT مستقیماً از طریق Remote Streamable HTTP متصل می‌شوند.',
    switchToRemoteHttp: 'تغییر به Remote HTTP',
    mcpUrlField: 'نشانی سرور MCP',
    authHeaderField: 'هدر Authorization',
    windsurfHint: 'به فایل تنظیمات MCP در Windsurf اضافه کنید',
    toolsLabel: '۴ ابزار زنده درگاه',
    oauthReadyBadge: 'آماده OAuth 2.1',
    oauthReadyNote:
      'کلاینت‌های Claude، ChatGPT، Cursor و VS Code ورود PKCE را خودکار از نشانی MCP کشف می‌کنند یا می‌توانید کلید Bearer وارد کنید.',
    toolDesc: {
      wireseal_delegate_subtask: 'اجرای مدل‌های رایگان تاییدشده از خزانه شما',
      wireseal_list_live_models: 'بررسی فهرست زنده، ZDR و سرعت‌ها',
      wireseal_verify_receipt: 'راستی‌آزمایی امضای Ed25519 و اثبات Merkle',
      wireseal_check_pool_health: 'وضعیت سرویس‌دهنده‌های متصل و سهمیه‌ها',
    },
  },
  zh: {
    title: 'Wireseal MCP 服务器',
    protocolPill: 'Streamable HTTP · Stdio',
    pitch: (count) =>
      `在 Claude、ChatGPT、Cursor 与 VS Code 中原生调用 ${count} 个已验证免费模型，并实时核验 Ed25519 回执。`,
    serverUrlLabel: 'MCP 服务器地址',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    badges: {
      claude: '桌面 · 网页',
      chatgpt: '连接器',
      cursor: '一键安装',
      claudecode: 'CLI',
      vscode: '一键安装',
      windsurf: 'IDE',
    },
    keyAutoFilled: '密钥已自动填入（仅内存）',
    keyPlaceholderHint: '当前为示例密钥。',
    getKeyLink: '获取免费密钥以自动填入',
    addToCursor: '添加到 Cursor',
    installInVsCode: '安装到 VS Code',
    oneClickHint: '直接拉起编辑器并预填 Wireseal MCP 配置。',
    orPasteConfig: '或粘贴至',
    runInTerminal: '在终端运行一行命令',
    copyCommand: '复制命令',
    copyConfig: '复制配置',
    claudeConnectorTitle: 'Claude.ai 网页与桌面连接器',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeDesktopTitle: 'Claude Desktop 配置',
    chatgptStepsTitle: 'ChatGPT 自定义连接器（3 步）',
    chatgptStep1: '打开 Settings → Apps & Connectors → Create Connector。',
    chatgptStep2: '粘贴下方 MCP Server URL。',
    chatgptStep3: '选择 Bearer 认证并填入 Authorization 请求头。',
    chatgptRemoteNote: 'ChatGPT 连接器直接通过 Remote Streamable HTTP 连接。',
    switchToRemoteHttp: '切换至 Remote HTTP',
    mcpUrlField: 'MCP 服务器地址',
    authHeaderField: 'Authorization 请求头',
    windsurfHint: '添加到 Windsurf MCP 配置文件',
    toolsLabel: '4 个实时网关工具',
    oauthReadyBadge: '支持 OAuth 2.1',
    oauthReadyNote:
      'Claude、ChatGPT、Cursor 与 VS Code 可直接从 MCP 地址自动发现 PKCE 登录，也可手动使用 Bearer 密钥。',
    toolDesc: {
      wireseal_delegate_subtask: '通过你的密钥池执行免费模型任务',
      wireseal_list_live_models: '查询实时模型目录、ZDR 与速率',
      wireseal_verify_receipt: '核验 Ed25519 签名与 Merkle 证明',
      wireseal_check_pool_health: '查看已连接池状态与冷却时间',
    },
  },
  es: {
    title: 'Servidor MCP de Wireseal',
    protocolPill: 'Streamable HTTP · Stdio',
    pitch: (count) =>
      `Usa ${count} modelos gratuitos verificados y comprobaciones Ed25519 en vivo dentro de Claude, ChatGPT, Cursor y VS Code.`,
    serverUrlLabel: 'URL del Servidor MCP',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    badges: {
      claude: 'Escritorio · Web',
      chatgpt: 'Conectores',
      cursor: '1 Clic',
      claudecode: 'CLI',
      vscode: '1 Clic',
      windsurf: 'IDE',
    },
    keyAutoFilled: 'Clave autocompletada (solo RAM)',
    keyPlaceholderHint: 'Usando clave de ejemplo.',
    getKeyLink: 'Obtén una clave gratis para autocompletar',
    addToCursor: 'Añadir a Cursor',
    installInVsCode: 'Instalar en VS Code',
    oneClickHint: 'Abre tu editor directamente con Wireseal MCP preconfigurado.',
    orPasteConfig: 'O añade a',
    runInTerminal: 'Ejecuta un comando en tu terminal',
    copyCommand: 'Copiar comando',
    copyConfig: 'Copiar config',
    claudeConnectorTitle: 'Conector Claude.ai Web y Escritorio',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeDesktopTitle: 'Configuración de Claude Desktop',
    chatgptStepsTitle: 'Conector personalizado de ChatGPT (3 pasos)',
    chatgptStep1: 'Abre Settings → Apps & Connectors → Create Connector.',
    chatgptStep2: 'Pega la URL del Servidor MCP debajo.',
    chatgptStep3: 'Elige autenticación Bearer y pega la cabecera Authorization.',
    chatgptRemoteNote: 'Los conectores de ChatGPT se conectan por Remote Streamable HTTP.',
    switchToRemoteHttp: 'Cambiar a Remote HTTP',
    mcpUrlField: 'URL del Servidor MCP',
    authHeaderField: 'Cabecera Authorization',
    windsurfHint: 'Añade a la configuración MCP de Windsurf',
    toolsLabel: '4 Herramientas en Vivo',
    oauthReadyBadge: 'Listo para OAuth 2.1',
    oauthReadyNote:
      'Claude, ChatGPT, Cursor y VS Code autodescubren el inicio PKCE desde la URL MCP, o usa una clave Bearer.',
    toolDesc: {
      wireseal_delegate_subtask: 'Ejecuta modelos verificados desde tu bóveda',
      wireseal_list_live_models: 'Consulta catálogo en vivo, ZDR y velocidades',
      wireseal_verify_receipt: 'Verifica firmas Ed25519 e inclusión Merkle',
      wireseal_check_pool_health: 'Revisa proveedores conectados y enfriamientos',
    },
  },
};

const MCP_CLIENTS: readonly {
  readonly id: McpClientId;
  readonly name: string;
  readonly icon: ClientIconKey;
}[] = [
  { id: 'claude', name: 'Claude', icon: 'claude' },
  { id: 'chatgpt', name: 'ChatGPT', icon: 'chatgpt' },
  { id: 'cursor', name: 'Cursor', icon: 'cursor' },
  { id: 'claudecode', name: 'Claude Code', icon: 'claudecode' },
  { id: 'vscode', name: 'VS Code', icon: 'vscode' },
  { id: 'windsurf', name: 'Windsurf', icon: 'windsurf' },
];

function encodeBase64Utf8(value: string): string {
  try {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]!);
    }
    return btoa(binary);
  } catch {
    return '';
  }
}

export interface McpConnectShowcaseProps {
  readonly apiBase: string;
  readonly apiKey: string;
  readonly hasMintedKey: boolean;
  readonly modelCount: number;
  readonly onOpenKeyModal: () => void;
}

export function McpConnectShowcase({
  apiBase,
  apiKey,
  hasMintedKey,
  modelCount,
  onOpenKeyModal,
}: McpConnectShowcaseProps) {
  const { locale, t } = useI18n();
  const copy = MCP_COPY[locale] ?? MCP_COPY.en;
  const reduceMotion = useReducedMotion();

  const [selectedClient, setSelectedClient] = React.useState<McpClientId>('claude');
  const [clientDirection, setClientDirection] = React.useState<1 | -1>(1);
  const [transport, setTransport] = React.useState<McpTransport>('http');

  const mcpUrl = `${apiBase}/mcp`;
  const authHeaderValue = `Bearer ${apiKey}`;

  const handleSelectClient = React.useCallback(
    (next: McpClientId) => {
      if (next === selectedClient) return;
      const prevIdx = MCP_CLIENTS.findIndex((c) => c.id === selectedClient);
      const nextIdx = MCP_CLIENTS.findIndex((c) => c.id === next);
      setClientDirection(nextIdx >= prevIdx ? 1 : -1);
      setSelectedClient(next);
    },
    [selectedClient],
  );

  const handleClientKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      let nextIndex: number | null = null;
      if (event.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % MCP_CLIENTS.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (currentIndex - 1 + MCP_CLIENTS.length) % MCP_CLIENTS.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = MCP_CLIENTS.length - 1;
      }
      if (nextIndex === null) return;
      event.preventDefault();
      const targetClient = MCP_CLIENTS[nextIndex];
      if (!targetClient) return;
      handleSelectClient(targetClient.id);
      const container = event.currentTarget.parentElement;
      const nextBtn = container?.querySelector<HTMLButtonElement>(
        `[data-mcp-client="${targetClient.id}"]`,
      );
      nextBtn?.focus();
    },
    [handleSelectClient],
  );

  // Real Cursor MCP deeplink (Remote HTTP or Local Stdio)
  const cursorDeeplink = React.useMemo(() => {
    const configObj =
      transport === 'http'
        ? {
            url: mcpUrl,
            headers: {
              Authorization: authHeaderValue,
            },
          }
        : {
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          };
    const encoded = encodeBase64Utf8(JSON.stringify(configObj));
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=wireseal&config=${encodeURIComponent(encoded)}`;
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  // Real VS Code MCP deeplink (Remote HTTP or Local Stdio)
  const vscodeDeeplink = React.useMemo(() => {
    const configObj =
      transport === 'http'
        ? {
            name: 'wireseal',
            type: 'http',
            url: mcpUrl,
            headers: {
              Authorization: authHeaderValue,
            },
          }
        : {
            name: 'wireseal',
            type: 'stdio',
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          };
    return `vscode:mcp/install?${encodeURIComponent(JSON.stringify(configObj))}`;
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  const cursorSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              url: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          wireseal: {
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  const vscodeSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          servers: {
            wireseal: {
              type: 'http',
              url: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        servers: {
          wireseal: {
            type: 'stdio',
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  const claudeCodeCommand = React.useMemo(() => {
    if (transport === 'http') {
      return `claude mcp add --transport http wireseal ${mcpUrl} --header "Authorization: ${authHeaderValue}"`;
    }
    return `claude mcp add wireseal -- npx --package=wireseal-verify wireseal mcp`;
  }, [authHeaderValue, mcpUrl, transport]);

  const claudeDesktopSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              url: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          wireseal: {
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  const windsurfSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              serverUrl: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          wireseal: {
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport]);

  return (
    <section
      aria-label={copy.title}
      data-mcp-showcase="true"
      className="relative overflow-hidden rounded-2xl border border-border bg-surface-solid shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
    >
      {/* Subtle emerald specular top hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-verified/65 to-transparent"
      />
      {/* Restrained radial emerald wash behind the Wireseal-to-MCP bridge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-12 h-52 w-96 rounded-full bg-verified/[0.07] blur-3xl"
      />

      <div className="relative z-10 space-y-5 p-5 sm:p-6">
        {/* Top Row: Brand Bridge + Title/Pitch | MCP URL Pill + Transport Toggle */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Wireseal L5 <-> MCP Protocol visual bridge */}
              <div
                dir="ltr"
                aria-hidden="true"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-background/80 px-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
              >
                <WiresealLogo size={16} className="text-foreground" />
                <span className="h-px w-3 bg-gradient-to-r from-verified/40 via-verified to-verified/40" />
                <span className="size-1.5 rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
                <span className="h-px w-3 bg-gradient-to-r from-verified/40 via-verified to-verified/40" />
                <ClientIcon client="mcp" size={15} className="text-foreground" />
              </div>

              <h2 className="text-base font-semibold tracking-[-0.02em] text-foreground sm:text-[17px]">
                {copy.title}
              </h2>

              <span
                dir="ltr"
                className="inline-flex items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-verified"
              >
                <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                {copy.protocolPill}
              </span>
            </div>

            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
              {copy.pitch(modelCount)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
            {/* Quick-copy MCP Server URL pill */}
            <div
              dir="ltr"
              className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border-strong bg-inset px-3 text-xs"
            >
              <span className="hidden font-mono text-[10px] uppercase tracking-wider text-muted-foreground sm:inline">
                MCP
              </span>
              <code className="truncate font-mono text-[11.5px] text-foreground">{mcpUrl}</code>
              <CopyButton
                value={mcpUrl}
                label={t.common.copy}
                copiedLabel={t.common.copied}
                ariaLabel={`Copy ${copy.serverUrlLabel}`}
                className="h-6 rounded-full border-border/80 bg-surface px-2 text-[10.5px]"
              />
            </div>

            {/* Clean Remote HTTP | Local Stdio segmented toggle */}
            <LayoutGroup id="mcp-transport-toggle">
              <div
                dir="ltr"
                role="tablist"
                aria-label="MCP transport protocol"
                className="inline-flex h-9 items-center rounded-full border border-border bg-inset p-0.5 font-mono text-[11px]"
              >
                {(
                  [
                    { id: 'http', label: copy.remoteHttp },
                    { id: 'stdio', label: copy.localStdio },
                  ] as const
                ).map((item) => {
                  const active = transport === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTransport(item.id)}
                      className={cn(
                        'relative z-10 inline-flex h-7 cursor-pointer items-center rounded-full px-3 font-medium transition-colors instrument-press',
                        active
                          ? 'text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="mcp-transport-active-pill"
                          aria-hidden="true"
                          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                          className="absolute inset-0 -z-10 rounded-full border border-border-strong bg-surface-solid shadow-xs"
                        />
                      )}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          </div>
        </div>

        {/* Visual AI Client Selector Dock: 6 Side-by-Side Brand Cards */}
        <div
          role="tablist"
          aria-label="MCP compatible AI clients"
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
        >
          {MCP_CLIENTS.map((client, index) => {
            const selected = selectedClient === client.id;
            return (
              <button
                key={client.id}
                type="button"
                role="tab"
                tabIndex={selected ? 0 : -1}
                data-mcp-client={client.id}
                aria-selected={selected}
                onClick={() => handleSelectClient(client.id)}
                onKeyDown={(e) => handleClientKeyDown(e, index)}
                className={cn(
                  'group relative flex cursor-pointer flex-col items-start gap-2.5 overflow-hidden rounded-xl border px-3.5 py-3 text-start transition-colors duration-150 instrument-press',
                  selected
                    ? 'border-verified/60 bg-verified/[0.06] shadow-[0_0_24px_-8px_rgba(16,185,129,0.4)]'
                    : 'border-border bg-surface hover:border-border-strong hover:bg-surface-hover',
                )}
              >
                {selected && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-3 top-0 h-[1.5px] rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                  />
                )}

                <div className="flex w-full items-center justify-between gap-2">
                  <span
                    className={cn(
                      'inline-flex size-9 items-center justify-center rounded-lg border transition-colors duration-150',
                      selected
                        ? 'border-verified/45 bg-verified/12 text-foreground'
                        : 'border-border bg-background/70 text-secondary-foreground group-hover:border-border-strong group-hover:text-foreground',
                    )}
                  >
                    <ClientIcon client={client.icon} size={19} />
                  </span>

                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 rounded-full transition-opacity duration-150',
                      selected
                        ? 'bg-verified opacity-100 shadow-[0_0_6px_rgba(16,185,129,0.8)]'
                        : 'bg-border-strong opacity-0 group-hover:opacity-60',
                    )}
                  />
                </div>

                <div className="min-w-0 space-y-0.5">
                  <div
                    dir="ltr"
                    className="truncate text-[13px] font-semibold leading-tight tracking-[-0.01em] text-foreground"
                  >
                    {client.name}
                  </div>
                  <div
                    className={cn(
                      'truncate leading-tight',
                      locale === 'en' ? 'font-mono text-[10.5px]' : 'text-[11px]',
                      selected ? 'text-verified' : 'text-muted-foreground',
                    )}
                  >
                    {copy.badges[client.id]}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Dynamic Client Install Surface */}
        <div className="relative overflow-hidden rounded-xl border border-border bg-inset">
          {/* Subtle top bar showing active client + key prefill state */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <ClientIcon
                client={MCP_CLIENTS.find((c) => c.id === selectedClient)?.icon ?? 'mcp'}
                size={15}
                className="text-foreground"
              />
              <span dir="ltr" className="font-semibold text-foreground">
                {MCP_CLIENTS.find((c) => c.id === selectedClient)?.name}
              </span>
              <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                · {transport === 'http' ? copy.remoteHttp : copy.localStdio}
              </span>
            </div>

            {hasMintedKey ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 text-[11px] text-verified',
                  locale === 'en' && 'font-mono',
                )}
              >
                <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
                {copy.keyAutoFilled}
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-muted-foreground">{copy.keyPlaceholderHint}</span>
                <button
                  type="button"
                  onClick={onOpenKeyModal}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-verified hover:underline underline-offset-4 instrument-press"
                >
                  <KeyRound className="size-3" aria-hidden="true" />
                  <span>{copy.getKeyLink}</span>
                </button>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5">
            <AnimatePresence mode="popLayout" initial={false} custom={clientDirection}>
              <motion.div
                key={`${selectedClient}:${transport}`}
                custom={clientDirection}
                variants={{
                  initial: (dir: number) =>
                    reduceMotion
                      ? { opacity: 0 }
                      : {
                          opacity: 0,
                          transform: `translateX(${dir * 8}px)`,
                          filter: 'blur(2px)',
                        },
                  animate: {
                    opacity: 1,
                    transform: 'translateX(0px)',
                    filter: 'blur(0px)',
                    transition: { duration: reduceMotion ? 0.08 : 0.18, ease: EASE_OUT },
                  },
                  exit: (dir: number) =>
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.06 } }
                      : {
                          opacity: 0,
                          transform: `translateX(${dir * -8}px)`,
                          filter: 'blur(2px)',
                          transition: { duration: 0.12, ease: EASE_OUT },
                        },
                }}
                initial="initial"
                animate="animate"
                exit="exit"
                role="tabpanel"
                aria-label={`${selectedClient} MCP setup`}
              >
                {selectedClient === 'cursor' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <a
                          href={cursorDeeplink}
                          className="cta-glint inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                        >
                          <ClientIcon client="cursor" size={15} />
                          <span>{copy.addToCursor}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </a>
                        <span className="text-xs text-muted-foreground">{copy.oneClickHint}</span>
                      </div>

                      <CopyButton
                        value={cursorSnippet}
                        label={copy.copyConfig}
                        copiedLabel={t.common.copied}
                        className="rounded-full px-3"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{copy.orPasteConfig}</span>
                        <code dir="ltr" className="font-mono text-foreground">
                          .cursor/mcp.json
                        </code>
                      </div>
                      <pre
                        dir="ltr"
                        className="overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                      >
                        <HighlightedCode code={cursorSnippet} />
                      </pre>
                    </div>
                  </div>
                )}

                {selectedClient === 'vscode' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <a
                          href={vscodeDeeplink}
                          className="cta-glint inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                        >
                          <ClientIcon client="vscode" size={15} />
                          <span>{copy.installInVsCode}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </a>
                        <span className="text-xs text-muted-foreground">{copy.oneClickHint}</span>
                      </div>

                      <CopyButton
                        value={vscodeSnippet}
                        label={copy.copyConfig}
                        copiedLabel={t.common.copied}
                        className="rounded-full px-3"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{copy.orPasteConfig}</span>
                        <code dir="ltr" className="font-mono text-foreground">
                          .vscode/mcp.json
                        </code>
                      </div>
                      <pre
                        dir="ltr"
                        className="overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                      >
                        <HighlightedCode code={vscodeSnippet} />
                      </pre>
                    </div>
                  </div>
                )}

                {selectedClient === 'claudecode' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Terminal className="size-3.5 text-verified" aria-hidden="true" />
                        <span>{copy.runInTerminal}</span>
                      </div>
                      <CopyButton
                        value={claudeCodeCommand}
                        label={copy.copyCommand}
                        copiedLabel={t.common.copied}
                        className="rounded-full border-transparent bg-primary px-3.5 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
                      />
                    </div>

                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                    >
                      <HighlightedCode code={claudeCodeCommand} />
                    </pre>
                  </div>
                )}

                {selectedClient === 'chatgpt' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-foreground">
                        {copy.chatgptStepsTitle}
                      </div>
                      {transport === 'stdio' && (
                        <button
                          type="button"
                          onClick={() => setTransport('http')}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 text-[11px] font-medium text-verified hover:opacity-90 instrument-press"
                        >
                          <span>{copy.switchToRemoteHttp}</span>
                        </button>
                      )}
                    </div>

                    {transport === 'stdio' && (
                      <p className="text-xs text-muted-foreground">{copy.chatgptRemoteNote}</p>
                    )}

                    <ol className="grid gap-2.5 text-xs text-secondary-foreground sm:grid-cols-3">
                      {[copy.chatgptStep1, copy.chatgptStep2, copy.chatgptStep3].map(
                        (stepText, index) => (
                          <li
                            key={index}
                            className="flex items-start gap-2.5 rounded-lg border border-border/80 bg-background/60 p-3"
                          >
                            <span
                              dir="ltr"
                              className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-verified-border bg-verified-bg font-mono text-[10.5px] font-semibold text-verified"
                            >
                              {index + 1}
                            </span>
                            <span className="leading-relaxed">{stepText}</span>
                          </li>
                        ),
                      )}
                    </ol>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <ConnectorCopyField
                        label={copy.mcpUrlField}
                        value={mcpUrl}
                        copyLabel={t.common.copy}
                        copiedLabel={t.common.copied}
                      />
                      <ConnectorCopyField
                        label={copy.authHeaderField}
                        value={authHeaderValue}
                        copyLabel={t.common.copy}
                        copiedLabel={t.common.copied}
                      />
                    </div>
                  </div>
                )}

                {selectedClient === 'claude' && (
                  <div className="grid gap-4 lg:grid-cols-12">
                    {/* Left: Claude.ai Web & Desktop Custom Connector */}
                    <div className="flex flex-col justify-between gap-3 rounded-lg border border-border/80 bg-background/60 p-3.5 lg:col-span-5">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-foreground">
                          {copy.claudeConnectorTitle}
                        </div>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                          {copy.claudeConnectorStep}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <ConnectorCopyField
                          label={copy.mcpUrlField}
                          value={mcpUrl}
                          copyLabel={t.common.copy}
                          copiedLabel={t.common.copied}
                        />
                        <ConnectorCopyField
                          label={copy.authHeaderField}
                          value={authHeaderValue}
                          copyLabel={t.common.copy}
                          copiedLabel={t.common.copied}
                        />
                      </div>
                    </div>

                    {/* Right: claude_desktop_config.json */}
                    <div className="flex min-w-0 flex-col gap-2 lg:col-span-7">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{copy.claudeDesktopTitle}</span>
                          <code dir="ltr" className="font-mono text-foreground">
                            claude_desktop_config.json
                          </code>
                        </div>
                        <CopyButton
                          value={claudeDesktopSnippet}
                          label={copy.copyConfig}
                          copiedLabel={t.common.copied}
                          className="rounded-full px-3"
                        />
                      </div>

                      <pre
                        dir="ltr"
                        className="flex-1 overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                      >
                        <HighlightedCode code={claudeDesktopSnippet} />
                      </pre>
                    </div>
                  </div>
                )}

                {selectedClient === 'windsurf' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{copy.windsurfHint}</span>
                        <code dir="ltr" className="font-mono text-foreground">
                          ~/.codeium/windsurf/mcp_config.json
                        </code>
                      </div>
                      <CopyButton
                        value={windsurfSnippet}
                        label={copy.copyConfig}
                        copiedLabel={t.common.copied}
                        className="rounded-full border-transparent bg-primary px-3.5 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
                      />
                    </div>

                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                    >
                      <HighlightedCode code={windsurfSnippet} />
                    </pre>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Subtle 1-Line OAuth 2.1 Discovery Note */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 font-medium text-verified',
              locale === 'en' && 'font-mono text-[10.5px]',
            )}
          >
            <span className="size-1.5 rounded-full bg-verified" aria-hidden="true" />
            <span>{copy.oauthReadyBadge}</span>
          </span>
          <span aria-hidden="true" className="opacity-35">
            ·
          </span>
          <span>{copy.oauthReadyNote}</span>
        </div>

        {/* Quiet Tool Capabilities Strip at Bottom of Showcase */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/80 pt-3.5">
          <span
            className={cn(
              'text-muted-foreground',
              locale === 'en'
                ? 'font-mono text-[10.5px] uppercase tracking-wider'
                : 'text-[11.5px] font-medium',
            )}
          >
            {copy.toolsLabel}
          </span>
          <div dir="ltr" className="flex flex-wrap items-center gap-1.5">
            {MCP_TOOLS.map((toolName) => (
              <span
                key={toolName}
                title={copy.toolDesc[toolName]}
                className="inline-flex items-center gap-1.5 rounded-md border border-border/90 bg-inset px-2 py-0.5 font-mono text-[10.5px] text-secondary-foreground transition-colors hover:border-verified/45 hover:text-foreground"
              >
                <span className="size-1 rounded-full bg-verified/80" aria-hidden="true" />
                <span>{toolName}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function ConnectorCopyField({
  label,
  value,
  copyLabel,
  copiedLabel,
}: {
  readonly label: string;
  readonly value: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/80 bg-inset px-3 py-2">
      <span className="text-[10.5px] font-medium text-muted-foreground">{label}</span>
      <div dir="ltr" className="flex min-w-0 items-center justify-between gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">
          {value}
        </code>
        <CopyButton
          value={value}
          label={copyLabel}
          copiedLabel={copiedLabel}
          ariaLabel={`Copy ${label}`}
          className="h-6 rounded-md px-2 text-[10.5px]"
        />
      </div>
    </div>
  );
}
