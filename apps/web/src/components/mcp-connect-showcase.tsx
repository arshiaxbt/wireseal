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

type McpClientId = 'claude' | 'chatgpt' | 'cursor' | 'claudecode' | 'vscode' | 'windsurf';
type McpTransport = 'http' | 'stdio';

interface McpCopy {
  readonly title: string;
  readonly pitch: string;
  readonly serverUrlLabel: string;
  readonly remoteHttp: string;
  readonly localStdio: string;
  readonly keyAutoFilled: string;
  readonly keyPlaceholderHint: string;
  readonly getKeyLink: string;
  readonly addToCursor: string;
  readonly installInVsCode: string;
  readonly oneClickHint: string;
  readonly orPasteConfig: string;
  readonly addToConfig: string;
  readonly runInTerminal: string;
  readonly copyCommand: string;
  readonly copyConfig: string;
  readonly claudeConnectorTitle: string;
  readonly claudeConnectorStep: string;
  readonly claudeStdioHint: string;
  readonly switchToLocalStdio: string;
  readonly chatgptStepsTitle: string;
  readonly chatgptStep1: string;
  readonly chatgptStep2: string;
  readonly chatgptStep3: string;
  readonly chatgptRemoteNote: string;
  readonly switchToRemoteHttp: string;
  readonly mcpUrlField: string;
  readonly authHeaderField: string;
  readonly windsurfHint: string;
}

const MCP_COPY: Readonly<Record<Locale, McpCopy>> = {
  en: {
    title: 'Wireseal MCP Server',
    pitch: 'Zero-card free models & live Ed25519 verification in your AI apps.',
    serverUrlLabel: 'MCP Server URL',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    keyAutoFilled: 'Key auto-filled (RAM-only)',
    keyPlaceholderHint: 'Using placeholder key.',
    getKeyLink: 'Get free key to auto-fill',
    addToCursor: 'Add to Cursor',
    installInVsCode: 'Install in VS Code',
    oneClickHint: 'Opens preconfigured in your editor.',
    orPasteConfig: 'Or add to',
    addToConfig: 'Add to',
    runInTerminal: 'Run one command in your terminal',
    copyCommand: 'Copy Command',
    copyConfig: 'Copy Config',
    claudeConnectorTitle: 'Claude.ai Web & Desktop Connector',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeStdioHint: 'Using claude_desktop_config.json instead?',
    switchToLocalStdio: 'Switch to Local Stdio',
    chatgptStepsTitle: 'ChatGPT Custom Connector (3 steps)',
    chatgptStep1: 'Open Settings → Apps & Connectors → Create Connector.',
    chatgptStep2: 'Paste the MCP Server URL below.',
    chatgptStep3: 'Choose Bearer auth and paste your Authorization header.',
    chatgptRemoteNote: 'ChatGPT Connectors connect directly over Remote Streamable HTTP.',
    switchToRemoteHttp: 'Switch to Remote HTTP',
    mcpUrlField: 'MCP Server URL',
    authHeaderField: 'Authorization Header',
    windsurfHint: 'Add to Windsurf MCP settings',
  },
  fa: {
    title: 'سرور MCP وایرسیل',
    pitch: 'مدل‌های رایگان بدون کارت و راستی‌آزمایی زنده Ed25519 در اپ‌های هوش مصنوعی.',
    serverUrlLabel: 'نشانی سرور MCP',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    keyAutoFilled: 'کلید جای‌گذاری شد (فقط در رم)',
    keyPlaceholderHint: 'در حال نمایش کلید نمونه.',
    getKeyLink: 'دریافت کلید رایگان برای جای‌گذاری خودکار',
    addToCursor: 'افزودن به Cursor',
    installInVsCode: 'نصب در VS Code',
    oneClickHint: 'با تنظیمات آماده در ویرایشگر باز می‌شود.',
    orPasteConfig: 'یا اضافه کنید به',
    addToConfig: 'اضافه کنید به',
    runInTerminal: 'این دستور را در ترمینال اجرا کنید',
    copyCommand: 'کپی دستور',
    copyConfig: 'کپی تنظیمات',
    claudeConnectorTitle: 'کانکتور وب و دسکتاپ Claude.ai',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeStdioHint: 'از claude_desktop_config.json استفاده می‌کنید؟',
    switchToLocalStdio: 'تغییر به Local Stdio',
    chatgptStepsTitle: 'اتصال به ChatGPT در ۳ مرحله',
    chatgptStep1: 'تنظیمات ChatGPT را باز کنید و در Apps & Connectors گزینه Create Connector را بزنید.',
    chatgptStep2: 'نشانی سرور MCP زیر را وارد کنید.',
    chatgptStep3: 'احراز هویت Bearer را انتخاب کرده و هدر Authorization را قرار دهید.',
    chatgptRemoteNote: 'کانکتورهای ChatGPT مستقیماً از طریق Remote Streamable HTTP متصل می‌شوند.',
    switchToRemoteHttp: 'تغییر به Remote HTTP',
    mcpUrlField: 'نشانی سرور MCP',
    authHeaderField: 'هدر Authorization',
    windsurfHint: 'به فایل تنظیمات MCP در Windsurf اضافه کنید',
  },
  zh: {
    title: 'Wireseal MCP 服务器',
    pitch: '在你的 AI 应用中使用免卡免费模型与实时 Ed25519 验证。',
    serverUrlLabel: 'MCP 服务器地址',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    keyAutoFilled: '密钥已自动填入（仅内存）',
    keyPlaceholderHint: '当前为示例密钥。',
    getKeyLink: '获取免费密钥以自动填入',
    addToCursor: '添加到 Cursor',
    installInVsCode: '安装到 VS Code',
    oneClickHint: '直接拉起编辑器并预填配置。',
    orPasteConfig: '或粘贴至',
    addToConfig: '添加至',
    runInTerminal: '在终端运行一行命令',
    copyCommand: '复制命令',
    copyConfig: '复制配置',
    claudeConnectorTitle: 'Claude.ai 网页与桌面连接器',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeStdioHint: '如需配置 claude_desktop_config.json？',
    switchToLocalStdio: '切换至 Local Stdio',
    chatgptStepsTitle: 'ChatGPT 自定义连接器（3 步）',
    chatgptStep1: '打开 Settings → Apps & Connectors → Create Connector。',
    chatgptStep2: '粘贴下方 MCP Server URL。',
    chatgptStep3: '选择 Bearer 认证并填入 Authorization 请求头。',
    chatgptRemoteNote: 'ChatGPT 连接器直接通过 Remote Streamable HTTP 连接。',
    switchToRemoteHttp: '切换至 Remote HTTP',
    mcpUrlField: 'MCP 服务器地址',
    authHeaderField: 'Authorization 请求头',
    windsurfHint: '添加到 Windsurf MCP 配置文件',
  },
  es: {
    title: 'Servidor MCP de Wireseal',
    pitch: 'Modelos gratis sin tarjeta y verificación Ed25519 en vivo en tus apps de IA.',
    serverUrlLabel: 'URL del Servidor MCP',
    remoteHttp: 'Remote HTTP',
    localStdio: 'Local Stdio',
    keyAutoFilled: 'Clave autocompletada (solo RAM)',
    keyPlaceholderHint: 'Usando clave de ejemplo.',
    getKeyLink: 'Obtén una clave gratis para autocompletar',
    addToCursor: 'Añadir a Cursor',
    installInVsCode: 'Instalar en VS Code',
    oneClickHint: 'Abre tu editor ya preconfigurado.',
    orPasteConfig: 'O añade a',
    addToConfig: 'Añade a',
    runInTerminal: 'Ejecuta un comando en tu terminal',
    copyCommand: 'Copiar comando',
    copyConfig: 'Copiar config',
    claudeConnectorTitle: 'Conector Claude.ai Web y Escritorio',
    claudeConnectorStep: 'Settings → Connectors → Add custom connector',
    claudeStdioHint: '¿Usas claude_desktop_config.json?',
    switchToLocalStdio: 'Cambiar a Local Stdio',
    chatgptStepsTitle: 'Conector personalizado de ChatGPT (3 pasos)',
    chatgptStep1: 'Abre Settings → Apps & Connectors → Create Connector.',
    chatgptStep2: 'Pega la URL del Servidor MCP debajo.',
    chatgptStep3: 'Elige autenticación Bearer y pega la cabecera Authorization.',
    chatgptRemoteNote: 'Los conectores de ChatGPT se conectan por Remote Streamable HTTP.',
    switchToRemoteHttp: 'Cambiar a Remote HTTP',
    mcpUrlField: 'URL del Servidor MCP',
    authHeaderField: 'Cabecera Authorization',
    windsurfHint: 'Añade a la configuración MCP de Windsurf',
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
  readonly zdrOnly?: boolean;
  readonly onOpenKeyModal: () => void;
}

export function McpConnectShowcase({
  apiBase,
  apiKey,
  hasMintedKey,
  zdrOnly = false,
  onOpenKeyModal,
}: McpConnectShowcaseProps) {
  const { locale, t } = useI18n();
  const copy = MCP_COPY[locale] ?? MCP_COPY.en;
  const reduceMotion = useReducedMotion();

  const [selectedClient, setSelectedClient] = React.useState<McpClientId>('claude');
  const [transport, setTransport] = React.useState<McpTransport>('http');

  const mcpUrl = `${apiBase}/mcp`;
  const authHeaderValue = `Bearer ${apiKey}`;

  const handleSelectClient = React.useCallback(
    (next: McpClientId) => {
      if (next === selectedClient) return;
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
              ...(zdrOnly ? { 'X-Wireseal-Zdr-Only': 'true' } : {}),
            },
          }
        : {
            command: 'npx',
            args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
            env: {
              WIRESEAL_API_KEY: apiKey,
              WIRESEAL_API_URL: apiBase,
              ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
            },
          };
    const encoded = encodeBase64Utf8(JSON.stringify(configObj));
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=wireseal&config=${encodeURIComponent(encoded)}`;
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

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
              ...(zdrOnly ? { 'X-Wireseal-Zdr-Only': 'true' } : {}),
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
              ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
            },
          };
    return `vscode:mcp/install?${encodeURIComponent(JSON.stringify(configObj))}`;
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

  const cursorSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              url: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
                ...(zdrOnly ? { 'X-Wireseal-Zdr-Only': 'true' } : {}),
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
              ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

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
                ...(zdrOnly ? { 'X-Wireseal-Zdr-Only': 'true' } : {}),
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
              ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

  const claudeCodeCommand = React.useMemo(() => {
    if (transport === 'http') {
      const zdrHeader = zdrOnly ? ` --header "X-Wireseal-Zdr-Only: true"` : '';
      return `claude mcp add --transport http wireseal ${mcpUrl} --header "Authorization: ${authHeaderValue}"${zdrHeader}`;
    }
    const zdrEnv = zdrOnly ? ' -e WIRESEAL_ZDR_ONLY=true' : '';
    return `claude mcp add wireseal -e WIRESEAL_API_KEY=${apiKey} -e WIRESEAL_API_URL=${apiBase}${zdrEnv} -- npx --package=wireseal-verify wireseal mcp`;
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

  const claudeDesktopSnippet = React.useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              command: 'npx',
              args: ['--package=wireseal-verify', 'wireseal', 'mcp'],
              env: {
                WIRESEAL_API_KEY: apiKey,
                WIRESEAL_API_URL: apiBase,
                ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
              },
            },
          },
        },
        null,
        2,
      ),
    [apiBase, apiKey, zdrOnly],
  );

  const windsurfSnippet = React.useMemo(() => {
    if (transport === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            wireseal: {
              serverUrl: mcpUrl,
              headers: {
                Authorization: authHeaderValue,
                ...(zdrOnly ? { 'X-Wireseal-Zdr-Only': 'true' } : {}),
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
              ...(zdrOnly ? { WIRESEAL_ZDR_ONLY: 'true' } : {}),
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiBase, apiKey, authHeaderValue, mcpUrl, transport, zdrOnly]);

  return (
    <section
      aria-label={copy.title}
      data-mcp-showcase="true"
      className="space-y-4 border-t border-border pt-7"
    >
      <div className="space-y-4">
        {/* Top Row: Title/Pitch | MCP URL Pill + Transport Toggle */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-base font-semibold tracking-[-0.02em] text-foreground">
              {copy.title}
            </h2>
            <p className="text-xs text-muted-foreground">
              {copy.pitch}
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

        {/* Single-Row Segmented Client Tab Bar */}
        <LayoutGroup id="mcp-client-selector">
          <div
            role="tablist"
            aria-label="MCP compatible AI clients"
            className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-inset p-1"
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
                    'relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors duration-150 instrument-press',
                    selected
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {selected && (
                    <motion.span
                      layoutId="mcp-client-active-ring"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                      className="pointer-events-none absolute inset-0 z-0 rounded-lg border border-border-strong bg-surface-solid shadow-xs"
                    />
                  )}
                  <ClientIcon
                    client={client.icon}
                    size={14}
                    className={cn('relative z-10 shrink-0', selected && 'text-verified')}
                  />
                  <span dir="ltr" className="relative z-10 whitespace-nowrap">
                    {client.name}
                  </span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>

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

          <div className="relative p-4 sm:min-h-[172px] sm:p-5">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${selectedClient}:${transport}`}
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
                        tabIndex={0}
                        role="region"
                        aria-label="Cursor MCP configuration snippet"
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
                        tabIndex={0}
                        role="region"
                        aria-label="VS Code MCP configuration snippet"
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
                      tabIndex={0}
                      role="region"
                      aria-label="Claude Code MCP command snippet"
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

                {selectedClient === 'claude' &&
                  (transport === 'stdio' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{copy.addToConfig}</span>
                          <code dir="ltr" className="font-mono text-foreground">
                            claude_desktop_config.json
                          </code>
                        </div>
                        <CopyButton
                          value={claudeDesktopSnippet}
                          label={copy.copyConfig}
                          copiedLabel={t.common.copied}
                          className="rounded-full border-transparent bg-primary px-3.5 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
                        />
                      </div>

                      <pre
                        dir="ltr"
                        tabIndex={0}
                        role="region"
                        aria-label="Claude Desktop MCP configuration snippet"
                        className="overflow-x-auto rounded-lg border border-border/80 bg-background/70 p-3.5 font-mono text-xs leading-relaxed text-secondary-foreground"
                      >
                        <HighlightedCode code={claudeDesktopSnippet} />
                      </pre>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-foreground">
                          {copy.claudeConnectorTitle}
                        </div>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                          {copy.claudeConnectorStep}
                        </p>
                      </div>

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

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
                        <span>{copy.claudeStdioHint}</span>
                        <button
                          type="button"
                          onClick={() => setTransport('stdio')}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                        >
                          <span>{copy.switchToLocalStdio}</span>
                        </button>
                      </div>
                    </div>
                  ))}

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
                      tabIndex={0}
                      role="region"
                      aria-label="Windsurf MCP configuration snippet"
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
