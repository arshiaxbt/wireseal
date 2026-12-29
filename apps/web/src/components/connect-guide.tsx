'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { MinimalDisclosure } from '@/components/minimal-disclosure';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  animate,
  AnimatePresence,
  LayoutGroup,
  motion,
  useIsPresent,
  useReducedMotion,
} from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Ellipsis,
  Eye,
  EyeOff,
  Plus,
  ChevronDown,
  GitBranch,
  KeyRound,
  Loader2,
  Play,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  MAX_COMBO_STEPS,
  detectProviderFromKeyPrefix,
  parseModelSlugModifiers,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UpstreamProviderId,
  type UserRoutingPreset,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  resolveMediaModelOrAlias,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  toOfflineProviderSet,
  type LiveModelAvailability,
} from '@/lib/live-availability';
import { WIRESEAL_HEADERS } from '@wireseal/shared/header-constants';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { parseGatewayTestReply } from '@/lib/gateway-test';
import { useWireseal } from './app-providers';
import { trackFunnelEvent } from '@/lib/analytics';
import { useI18n } from '@/lib/i18n/context';
import { formatMessage } from '@/lib/i18n';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { WiresealLogo } from './wireseal-logo';
import { buildOpenCodeConfig } from '@/lib/opencode-config';
import { localizePath } from '@/lib/i18n/routing';
import { WorkspaceHeaderStrip, StripActionLabel } from './workspace-header-strip';
import { workspaceLayout, workspaceAction } from '@/lib/page-layout';
import { ClientIcon, type ClientIconKey } from './client-icons';
import { McpConnectShowcase } from './mcp-connect-showcase';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL, fadeMotion } from '@/lib/motion';
import { cn, formatContextLength, formatModelMaker, truncateMiddle } from '@/lib/utils';
import {
  formatModelUnlockHint,
  formatProviderShort,
  getModelDirectOAuthStart,
  isModelOAuthAccessible,
} from '@/lib/catalog-utils';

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
  | 'codex'
  | 'opencode'
  | 'windsurf'
  | 'zed'
  | 'continue'
  | 'aider'
  | 'goose'
  | 'crush'
  | 'cherrystudio'
  | 'cline'
  | 'roocode'
  | 'kilo'
  | 'openwebui'
  | 'n8n'
  | 'pi'
  | 'openclaw'
  | 'qwencode'
  | 'nanobot'
  | 'factorydroid'
  | 'raycast'
  | 'lobechat'
  | 'sillytavern'
  | 'anythingllm'
  | 'mastra'
  | 'openai-agents'
  | 'claude-agent';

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

function parseStudioSelection(raw: string) {
  const parts = raw.split(',').map(parseModelSlugModifiers);
  const model = parts.map(({ baseModelId }) => baseModelId).join(',');
  const modifiers = COMPOSABLE_MODIFIER_ORDER.filter((suffix) =>
    parts.some(({ modifiers }) => {
      const key = suffix === ':never-stop' ? 'neverStop' : suffix.slice(1);
      return modifiers[key as keyof typeof modifiers];
    }),
  );
  return { model, modifiers };
}

interface TargetDef {
  readonly id: ConnectTarget;
  readonly label: string;
  readonly icon: ClientIconKey;
  readonly hint: string;
  readonly installCmd?: string;
}

const CODE_CLI_TARGETS: readonly TargetDef[] = [
  {
    id: 'py-sdk',
    label: 'Python',
    icon: 'python',
    hint: 'wireseal',
    installCmd: 'pip install wireseal',
  },
  { id: 'curl', label: 'cURL', icon: 'curl', hint: 'Direct HTTP REST' },
  {
    id: 'ts-sdk',
    label: 'TypeScript',
    icon: 'typescript',
    hint: 'TypeScript SDK',
    installCmd: 'npm i @wireseal/sdk',
  },
  {
    id: 'ai-sdk',
    label: 'Vercel AI',
    icon: 'vercel',
    hint: '@wireseal/ai-sdk-provider',
    installCmd: 'npm i @wireseal/ai-sdk-provider ai',
  },
  { id: 'python', label: 'OpenAI Python', icon: 'python', hint: 'openai SDK · /v1' },
  { id: 'javascript', label: 'OpenAI JS', icon: 'javascript', hint: 'openai SDK · /v1' },
  { id: 'cli', label: 'CLI (npx)', icon: 'cli', hint: 'wireseal init' },
  {
    id: 'mastra',
    label: 'Mastra',
    icon: 'javascript',
    hint: '@mastra/core · TypeScript Agent',
    installCmd: 'npm i @mastra/core',
  },
  {
    id: 'openai-agents',
    label: 'OpenAI Agents SDK',
    icon: 'python',
    hint: 'openai-agents · /v1/responses',
    installCmd: 'pip install openai-agents',
  },
  {
    id: 'claude-agent',
    label: 'Claude Agent SDK',
    icon: 'claudecode',
    hint: '@anthropic-ai/claude-agent-sdk · /v1/messages',
    installCmd: 'npm i @anthropic-ai/claude-agent-sdk',
  },
];

const IDE_APP_TARGETS: readonly TargetDef[] = [
  { id: 'cursor', label: 'Cursor', icon: 'cursor', hint: 'Settings → Models' },
  { id: 'claude', label: 'Claude Code', icon: 'claudecode', hint: 'Terminal' },
  { id: 'codex', label: 'Codex CLI', icon: 'chatgpt', hint: '~/.codex/config.toml' },
  { id: 'opencode', label: 'OpenCode', icon: 'opencode', hint: 'opencode.json · v1' },
  { id: 'windsurf', label: 'Windsurf', icon: 'windsurf', hint: 'BYOK /v1 + MCP' },
  { id: 'zed', label: 'Zed', icon: 'cli', hint: '~/.config/zed/settings.json' },
  { id: 'continue', label: 'Continue', icon: 'vscode', hint: '~/.continue/config.yaml' },
  { id: 'aider', label: 'Aider', icon: 'cli', hint: 'OPENAI_API_BASE · terminal' },
  { id: 'goose', label: 'Goose', icon: 'cli', hint: '~/.config/goose/custom_providers' },
  { id: 'crush', label: 'Crush', icon: 'cli', hint: 'crush.json · Charmbracelet' },
  { id: 'pi', label: 'Pi / Oh-My-Pi', icon: 'cli', hint: '~/.pi/agent/models.json · 3 protocols' },
  { id: 'openclaw', label: 'OpenClaw', icon: 'cli', hint: 'openclaw config set · /v1' },
  { id: 'qwencode', label: 'Qwen Code', icon: 'cli', hint: '~/.qwen/settings.json' },
  { id: 'nanobot', label: 'Nanobot', icon: 'cli', hint: '~/.nanobot/config.json' },
  {
    id: 'factorydroid',
    label: 'Factory Droid',
    icon: 'cli',
    hint: '~/.factory/settings.json · BYOK',
  },
  {
    id: 'raycast',
    label: 'Raycast AI',
    icon: 'openwebui',
    hint: '~/.config/raycast/ai/providers.yaml',
  },
  { id: 'cherrystudio', label: 'Cherry Studio', icon: 'openwebui', hint: 'Desktop + MCP' },
  { id: 'lobechat', label: 'LobeChat', icon: 'openwebui', hint: 'OPENAI_PROXY_URL · LobeHub' },
  {
    id: 'sillytavern',
    label: 'SillyTavern',
    icon: 'openwebui',
    hint: 'Chat Completion · Custom OpenAI',
  },
  {
    id: 'anythingllm',
    label: 'AnythingLLM',
    icon: 'openwebui',
    hint: 'Generic OpenAI · Desktop & Docker',
  },
  { id: 'cline', label: 'Cline', icon: 'cline', hint: 'API Configuration → OpenAI Compatible' },
  {
    id: 'roocode',
    label: 'Roo Code',
    icon: 'roo',
    hint: 'Settings → Providers → OpenAI Compatible',
  },
  { id: 'kilo', label: 'Kilo Code', icon: 'kilo', hint: 'OpenAI Compatible' },
  { id: 'openwebui', label: 'OpenWebUI', icon: 'openwebui', hint: 'Connections → OpenAI API' },
  { id: 'n8n', label: 'n8n', icon: 'n8n', hint: 'OpenAI Chat Model node' },
];

const ALL_TARGETS: readonly TargetDef[] = [...CODE_CLI_TARGETS, ...IDE_APP_TARGETS];

const APP_IDS: readonly ConnectTarget[] = [
  'claude',
  'cursor',
  'codex',
  'cline',
  'opencode',
  'roocode',
  'windsurf',
];
const SDK_IDS: readonly ConnectTarget[] = ['py-sdk', 'ts-sdk', 'ai-sdk', 'curl'];
const appsFor = (ids: readonly ConnectTarget[]) =>
  ids.map((id) => ALL_TARGETS.find((item) => item.id === id)!);
const STUDIO_APPS = appsFor(APP_IDS);
const STUDIO_SDKS = appsFor(SDK_IDS);
const MORE_TARGETS = ALL_TARGETS.filter(
  (app) => !APP_IDS.includes(app.id) && !SDK_IDS.includes(app.id),
);
const TARGET_ALIASES = new Map<string, ConnectTarget>([
  ['claude-code', 'claude'],
  ['claudecode', 'claude'],
  ['codex-cli', 'codex'],
  ['roo-code', 'roocode'],
  ['roo', 'roocode'],
  ['open-code', 'opencode'],
  ['typescript', 'ts-sdk'],
  ['vercel-ai', 'ai-sdk'],
  ['python-sdk', 'py-sdk'],
]);

function resolveConnectTarget(params: URLSearchParams): ConnectTarget | null {
  for (const key of ['client', 'target']) {
    const raw = params.get(key)?.trim().toLowerCase();
    if (!raw) continue;
    const target = TARGET_ALIASES.get(raw) ?? ALL_TARGETS.find((app) => app.id === raw)?.id;
    if (target) return target;
  }
  return null;
}

function updateStudioUrl(edit: (params: URLSearchParams) => void, push = false) {
  const url = new URL(window.location.href);
  edit(url.searchParams);
  // Next's native history integration keeps useSearchParams and Back/Forward in sync.
  if (push) window.history.pushState({ studio: true }, '', url);
  else window.history.replaceState(window.history.state?.studio ? { studio: true } : null, '', url);
}

function studioSeed(effectiveModelId: string, target: ConnectTarget | null) {
  let hash = 0;
  for (const char of effectiveModelId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    3.1 + (hash % 47) / 10 + (target ? ALL_TARGETS.findIndex((a) => a.id === target) * 0.37 : 0)
  );
}

interface ConnectLocalCopy {
  readonly protocolPill: string;
  readonly baseUrlLabel: string;
  readonly keyReady: string;
  readonly directSectionTitle: string;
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
  readonly modelsReadyNote: string;
  readonly responseHeaders: string;
  readonly optionalPlaceholder: string;
  readonly promptPlaceholder: string;
  readonly verifiedLabel: string;
  readonly networkError: string;
  readonly sdkInstallLabel: string;
  readonly modDescZdr: string;
  readonly modDescFast: string;
  readonly modDescFallback: string;
  readonly modDescNeverStop: string;
  readonly modDescRedact: string;
  readonly modDescCompact: string;
  readonly modDescOnline: string;
  readonly modDescCache: string;
}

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
      .filter((s): s is { modelId: string; provider?: string } =>
        Boolean(
          s &&
          typeof s.modelId === 'string' &&
          s.modelId.trim().length > 0 &&
          (s.provider === undefined || typeof s.provider === 'string'),
        ),
      )
      .slice(0, MAX_COMBO_STEPS);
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
  readonly requiresByokHeader: boolean;
  readonly modifiers: readonly ComposableSlugModifier[];
  readonly advanced: boolean;
}): string {
  const { tab, baseModelId, apiBase, apiKey, zdrHeader, requiresByokHeader, modifiers, advanced } =
    options;

  const hasZdr = zdrHeader || modifiers.includes(':zdr');
  const hasFast = modifiers.includes(':fast');
  const hasNeverStop = modifiers.includes(':never-stop');
  const hasRedact = modifiers.includes(':redact');
  const hasCompact = modifiers.includes(':compact');
  const hasOnline = !hasZdr && modifiers.includes(':online');
  const hasCache = modifiers.includes(':cache');
  const hasFallback = modifiers.includes(':fallback');

  const simpleTsMods: string[] = [];
  if (hasZdr) simpleTsMods.push('zdr: true');
  if (hasFast) simpleTsMods.push('fast: true');
  if (hasNeverStop) simpleTsMods.push('neverStop: true');
  if (hasRedact) simpleTsMods.push('redact: true');
  if (hasCompact) simpleTsMods.push('compact: true');
  if (hasOnline) simpleTsMods.push('online: true');
  if (hasCache) simpleTsMods.push('cache: true');
  if (hasFallback) simpleTsMods.push('fallback: true');
  const simpleTsModsLine =
    simpleTsMods.length > 0 ? `\n  defaultModifiers: { ${simpleTsMods.join(', ')} },` : '';

  const simplePyMods: string[] = [];
  if (hasZdr) simplePyMods.push('zdr=True');
  if (hasFast) simplePyMods.push('fast=True');
  if (hasNeverStop) simplePyMods.push('never_stop=True');
  if (hasRedact) simplePyMods.push('redact=True');
  if (hasCompact) simplePyMods.push('compact=True');
  if (hasOnline) simplePyMods.push('online=True');
  if (hasCache) simplePyMods.push('cache=True');
  if (hasFallback) simplePyMods.push('fallback=True');
  const simplePyModsLines = simplePyMods.length > 0 ? `\n    ${simplePyMods.join(',\n    ')},` : '';

  if (!advanced) {
    switch (tab) {
      case 'ts-sdk':
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${apiBase}/v1",${simpleTsModsLine}${requiresByokHeader ? '\n  defaultHeaders: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },' : ''}
});

const { data, meta } = await client.chat.completions.create({
  model: "${baseModelId}",
  messages: [{ role: "user", content: "Hello!" }],
});
console.log(data.choices[0]?.message.content, meta.receiptId);`;

      case 'ai-sdk':
        return `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: "${apiKey}",
  baseURL: "${apiBase}/v1",${simpleTsModsLine}${requiresByokHeader ? '\n  headers: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },' : ''}
});

const { text, providerMetadata } = await generateText({
  model: wireseal("${baseModelId}"),
  prompt: "Hello!",
});
console.log(text, providerMetadata?.wireseal);`;

      case 'py-sdk':
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${apiBase}/v1")
res = client.chat_completions(
    model="${baseModelId}",
    messages=[{"role": "user", "content": "Hello!"}],${simplePyModsLines}${requiresByokHeader ? '\n    extra_headers={"X-Provider-Key": "YOUR_FREE_BYOK_KEY"},' : ''}
)
print(res.data["choices"][0]["message"]["content"])`;
    }
  }

  const tsClientByokHeadersBlock = requiresByokHeader
    ? '\n  defaultHeaders: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },'
    : '';
  const tsByokHeadersBlock = requiresByokHeader
    ? '\n  headers: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },'
    : '';
  const pyByokExtraHeadersArg = requiresByokHeader
    ? '\n    extra_headers={"X-Provider-Key": os.environ.get("UPSTREAM_FREE_KEY", "")},'
    : '';
  const pyOaiModsSuffix = simplePyMods.length > 0 ? `, ${simplePyMods.join(', ')}` : '';
  const pyOaiHeadersArg = requiresByokHeader
    ? ', default_headers={"X-Provider-Key": os.environ.get("UPSTREAM_FREE_KEY", "")}'
    : '';
  const buildModelExpr =
    hasZdr || hasOnline
      ? `buildWiresealModelId("${baseModelId}", { ${hasZdr ? 'zdr: true' : 'online: true'} })`
      : `"${baseModelId}"`;

  switch (tab) {
    case 'ts-sdk':
      return `import { createWiresealClient${hasZdr || hasOnline ? ', buildWiresealModelId' : ''} } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${apiBase}/v1",${simpleTsModsLine}${tsClientByokHeadersBlock}
  defaultProviderRouting: { order: ["groq", "google-ai-studio"], sort: "latency" },
  sessionId: "agent_session_01",
});

const { data, meta } = await client.chat.completions.create({
  model: ${buildModelExpr},
  messages: [{ role: "user", content: "Summarize today's release notes." }],
  provider: { order: ["groq", "openrouter"], sort: "latency" },
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.redactedCount, meta.cacheStatus, meta.signature);`;

    case 'ai-sdk':
      return `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: "${apiKey}",
  baseURL: "${apiBase}/v1",${simpleTsModsLine}${tsByokHeadersBlock}
  defaultProviderRouting: { order: ["groq", "google-ai-studio"], sort: "latency" },
  sessionId: "nextjs_agent_01",
});

const { text, providerMetadata } = await generateText({
  model: wireseal("${baseModelId}"),
  prompt: "Audit this diff safely.",
});

console.log(text);
console.log(providerMetadata?.wireseal);`;

    case 'py-sdk':
      return `${requiresByokHeader ? 'import os\n' : ''}from wireseal import Wireseal, create_openai_client

# 1. Zero-dependency Python SDK (stdlib only)
client = Wireseal(api_key="${apiKey}", base_url="${apiBase}/v1", session_id="py_agent_01")
res = client.chat_completions(
    model="${baseModelId}",
    messages=[{"role": "user", "content": "Check the latest RFC 6962 status."}],${simplePyModsLines}${pyByokExtraHeadersArg}
    provider_routing={"order": ["groq", "google-ai-studio"], "sort": "latency"},
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider, res.meta.redacted_count)

# 2. Drop-in openai.OpenAI helper (pip install "wireseal[openai]")
oai = create_openai_client(api_key="${apiKey}", base_url="${apiBase}/v1"${pyOaiModsSuffix}${pyOaiHeadersArg})`;
  }
}

function buildMediaCodeSnippet(options: {
  readonly target: ConnectTarget;
  readonly media: WiresealMediaModel;
  readonly modelId: string;
  readonly baseModelId: string;
  readonly apiBase: string;
  readonly requiresByokHeader: boolean;
  readonly zdrHeader: boolean;
  readonly apiKey: string;
}): string {
  const { target, media, modelId, baseModelId, apiBase, requiresByokHeader, zdrHeader, apiKey } =
    options;
  const baseUrl = `${apiBase}/v1`;
  const fullEndpoint = `${apiBase}${media.endpoint}`;
  const tsModLine = zdrHeader ? '\n  defaultModifiers: { zdr: true },' : '';
  const tsByokHeadersLine = requiresByokHeader
    ? '\n  headers: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },'
    : '';
  const pyZdrArg = zdrHeader ? '\n    zdr=True,' : '';
  const pyByokExtraHeadersArg = requiresByokHeader
    ? '\n    extra_headers={"X-Provider-Key": "YOUR_FREE_BYOK_KEY"},'
    : '';
  const extraHeadersList: Array<[string, string]> = [];
  if (zdrHeader) extraHeadersList.push(['X-Wireseal-Zdr-Only', 'true']);
  if (requiresByokHeader) extraHeadersList.push(['X-Provider-Key', 'YOUR_FREE_BYOK_KEY']);

  const curlHeaders = [
    `  -H "Authorization: Bearer ${apiKey}"`,
    `  -H "X-Wireseal-Persist-Receipt: true"`,
    ...(zdrHeader ? [`  -H "X-Wireseal-Zdr-Only: true"`] : []),
    ...(requiresByokHeader ? [`  -H "X-Provider-Key: $UPSTREAM_FREE_KEY"`] : []),
  ];

  const pyReqHeaders = `{"Authorization": "Bearer ${apiKey}"${zdrHeader ? ', "X-Wireseal-Zdr-Only": "true"' : ''}${requiresByokHeader ? ', "X-Provider-Key": "YOUR_FREE_BYOK_KEY"' : ''}}`;
  const jsReqHeaders = `{ Authorization: "Bearer ${apiKey}"${zdrHeader ? ', "X-Wireseal-Zdr-Only": "true"' : ''}${requiresByokHeader ? ', "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? ""' : ''} }`;
  const jsJsonHeaders = `{ Authorization: "Bearer ${apiKey}", "Content-Type": "application/json"${zdrHeader ? ', "X-Wireseal-Zdr-Only": "true"' : ''}${requiresByokHeader ? ', "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? ""' : ''} }`;

  const oaiPyHeaders =
    extraHeadersList.length > 0
      ? `\n    default_headers={${extraHeadersList.map(([k, v]) => `"${k}": "${v}"`).join(', ')}},`
      : '';
  const oaiJsHeaders =
    extraHeadersList.length > 0
      ? `\n  defaultHeaders: { ${extraHeadersList
          .map(([k, v]) =>
            k === 'X-Provider-Key'
              ? `"${k}": process.env.UPSTREAM_FREE_KEY ?? ""`
              : `"${k}": "${v}"`,
          )
          .join(', ')} },`
      : '';

  if (target === 'cli') {
    const flags: string[] = [];
    if (zdrHeader || modelId.endsWith(':zdr')) flags.push('--zdr');
    flags.push(`--model "${baseModelId}"`);
    if (apiKey !== 'wsl_live_YOUR_API_KEY') flags.push(`--key "${apiKey}"`);
    return `# Non-chat endpoint: POST ${fullEndpoint} (${media.modality})\nnpx --package=wireseal-verify wireseal init ${flags.join(' ')}`;
  }

  if (
    target !== 'ts-sdk' &&
    target !== 'ai-sdk' &&
    target !== 'py-sdk' &&
    target !== 'python' &&
    target !== 'javascript' &&
    target !== 'curl'
  ) {
    return `# ${media.name} (${media.modality})\n# Endpoint: POST ${fullEndpoint}\nBase URL:  ${baseUrl}\nAPI Key:   ${apiKey}\nModel ID:  ${modelId}${
      zdrHeader ? '\nHeader:    X-Wireseal-Zdr-Only: true' : ''
    }${requiresByokHeader ? '\nHeader:    X-Provider-Key: YOUR_FREE_BYOK_KEY' : ''}`;
  }

  switch (media.endpoint) {
    case '/v1/decisions':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.decisions.create({
  model: "${baseModelId}",
  input: "Customer requests a refund for an order delivered 4 days ago.",
  questions: {
    refund_eligible: {
      type: "noul",
      criteria: {
        true: "Within 30-day return policy",
        false: "Outside return window",
      },
    },
  },${tsByokHeadersLine}
});

console.log(data, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.decisions(
    model="${baseModelId}",
    input_text="Customer requests a refund for an order delivered 4 days ago.",
    questions={
        "refund_eligible": {
            "type": "noul",
            "criteria": {"true": "Within 30-day return policy", "false": "Outside return window"},
        }
    },${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data, res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `import requests

res = requests.post(
    "${fullEndpoint}",
    headers=${pyReqHeaders},
    json={
        "model": "${modelId}",
        "input": "Customer requests a refund for an order delivered 4 days ago.",
        "questions": {
            "refund_eligible": {
                "type": "noul",
                "criteria": {"true": "Within 30-day return policy", "false": "Outside return window"},
            }
        },
    },
).json()
print(res)`;
      }
      if (target === 'javascript') {
        return `const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsJsonHeaders},
  body: JSON.stringify({
    model: "${modelId}",
    input: "Customer requests a refund for an order delivered 4 days ago.",
    questions: {
      refund_eligible: {
        type: "noul",
        criteria: { true: "Within 30-day return policy", false: "Outside return window" },
      },
    },
  }),
}).then((r) => r.json());
console.log(res);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "input": "Customer requests a refund for an order delivered 4 days ago.",
    "questions": {
      "refund_eligible": {
        "type": "noul",
        "criteria": {
          "true": "Within 30-day return policy",
          "false": "Outside return window"
        }
      }
    }
  }'`;

    case '/v1/images/generations':
      if (target === 'ai-sdk') {
        return `import { experimental_generateImage as generateImage } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: "${apiKey}",
  baseURL: "${baseUrl}",${tsModLine}${tsByokHeadersLine}
});

const { image, providerMetadata } = await generateImage({
  model: wireseal.imageModel("${baseModelId}"),
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",
});

console.log(image.mediaType, providerMetadata?.wireseal);`;
      }
      if (target === 'ts-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const res = await client.images.generate({
  model: "${baseModelId}",
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",${tsByokHeadersLine}
});

if (res.status === 202) {
  console.log("Pending image job:", res.job.requestId, res.job.location);
} else {
  console.log(res.data.data[0]?.url ?? res.data.data[0]?.b64_json?.slice(0, 48), res.meta.receiptId);
}`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.images_generate(
    "Minimal emerald crystal prism on matte obsidian glass",
    model="${baseModelId}",
    size="1024x1024",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data["data"][0], res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",${oaiPyHeaders}
)
img = client.images.generate(
    model="${modelId}",
    prompt="Minimal emerald crystal prism on matte obsidian glass",
    size="1024x1024",
)
print(img.data[0].url or img.data[0].b64_json[:48])`;
      }
      if (target === 'javascript') {
        return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",${oaiJsHeaders}
});
const img = await client.images.generate({
  model: "${modelId}",
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",
});
console.log(img.data[0]);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "prompt": "Minimal emerald crystal prism on matte obsidian glass",
    "size": "1024x1024"
  }'`;

    case '/v1/audio/speech': {
      const voice = media.defaultVoice ?? 'alloy';
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";
import { writeFile } from "node:fs/promises";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const audio = await client.audio.speech({
  model: "${baseModelId}",
  voice: "${voice}",
  input: "Hello from Wireseal verified free TTS.",${tsByokHeadersLine}
});

await writeFile("speech-sample.mp3", audio.data);
console.log("Bytes:", audio.data.byteLength, audio.meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
audio = client.audio_speech(
    "Hello from Wireseal verified free TTS.",
    model="${baseModelId}",
    voice="${voice}",${pyZdrArg}${pyByokExtraHeadersArg}
)
Path("speech-sample.mp3").write_bytes(audio.content)
print("Bytes:", len(audio.content), audio.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",${oaiPyHeaders}
)
with client.audio.speech.with_streaming_response.create(
    model="${modelId}",
    voice="${voice}",
    input="Hello from Wireseal verified free TTS.",
) as res:
    res.stream_to_file("speech-sample.mp3")`;
      }
      if (target === 'javascript') {
        return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",${oaiJsHeaders}
});
const audio = await client.audio.speech.create({
  model: "${modelId}",
  voice: "${voice}",
  input: "Hello from Wireseal verified free TTS.",
});
console.log(await audio.arrayBuffer());`;
      }
      return `curl -fSL ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","voice":"${voice}","input":"Hello from Wireseal verified free TTS."}' \\
  --output speech-sample.mp3`;
    }

    case '/v1/audio/transcriptions':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";
import { readFile } from "node:fs/promises";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const bytes = await readFile("speech-sample.wav");
const { data, meta } = await client.audio.transcriptions({
  model: "${baseModelId}",
  file: bytes,
  filename: "speech-sample.wav",${tsByokHeadersLine}
});

console.log(data.text, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.audio_transcriptions(
    Path("speech-sample.wav"),
    model="${baseModelId}",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data["text"], res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",${oaiPyHeaders}
)
with open("speech-sample.wav", "rb") as audio_file:
    res = client.audio.transcriptions.create(model="${modelId}", file=audio_file)
print(res.text)`;
      }
      if (target === 'javascript') {
        return `const audioRes = await fetch("speech-sample.wav");
const audioBlob = await audioRes.blob();
const form = new FormData();
form.append("model", "${modelId}");
form.append("file", audioBlob, "speech-sample.wav");
const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsReqHeaders},
  body: form,
}).then((r) => r.json());
console.log(res.text);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -F "model=${modelId}" \\
  -F "file=@speech-sample.wav"`;

    case '/v1/embeddings':
      if (target === 'ai-sdk') {
        return `import { embed } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: "${apiKey}",
  baseURL: "${baseUrl}",${tsModLine}${tsByokHeadersLine}
});

const { embedding, providerMetadata } = await embed({
  model: wireseal.textEmbeddingModel("${baseModelId}"),
  value: "Ed25519 verified AI receipts",
});

console.log("Dimensions:", embedding.length, providerMetadata?.wireseal);`;
      }
      if (target === 'ts-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.embeddings.create({
  model: "${baseModelId}",
  input: "Ed25519 verified AI receipts",${tsByokHeadersLine}
});

console.log("Dimensions:", data.data[0]?.embedding.length, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.embeddings(
    model="${baseModelId}",
    input_data="Ed25519 verified AI receipts",${pyZdrArg}${pyByokExtraHeadersArg}
)
print("Dimensions:", len(res.data["data"][0]["embedding"]), res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",${oaiPyHeaders}
)
res = client.embeddings.create(model="${modelId}", input="Ed25519 verified AI receipts")
print(len(res.data[0].embedding))`;
      }
      if (target === 'javascript') {
        return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",${oaiJsHeaders}
});
const res = await client.embeddings.create({
  model: "${modelId}",
  input: "Ed25519 verified AI receipts",
});
console.log(res.data[0]?.embedding.length);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","input":"Ed25519 verified AI receipts"}'`;

    case '/v1/rerank':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.rerank.create({
  model: "${baseModelId}",
  query: "Ed25519 cryptographic receipts",
  documents: [
    "Unverified API proxy response",
    "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
  ],${tsByokHeadersLine}
});

console.log(data.results, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.rerank(
    "Ed25519 cryptographic receipts",
    [
        "Unverified API proxy response",
        "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
    ],
    model="${baseModelId}",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data["results"], res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `import requests

res = requests.post(
    "${fullEndpoint}",
    headers=${pyReqHeaders},
    json={
        "model": "${modelId}",
        "query": "Ed25519 cryptographic receipts",
        "documents": [
            "Unverified API proxy response",
            "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
        ],
    },
).json()
print(res["results"])`;
      }
      if (target === 'javascript') {
        return `const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsJsonHeaders},
  body: JSON.stringify({
    model: "${modelId}",
    query: "Ed25519 cryptographic receipts",
    documents: [
      "Unverified API proxy response",
      "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
    ],
  }),
}).then((r) => r.json());
console.log(res.results);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "query": "Ed25519 cryptographic receipts",
    "documents": [
      "Unverified API proxy response",
      "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles"
    ]
  }'`;

    case '/v1/ocr':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.ocr.create({
  model: "${baseModelId}",
  image_url: "https://wireseal.dev/samples/invoice-sample.png",${tsByokHeadersLine}
});

console.log(data.markdown ?? data.text, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.ocr(
    "https://wireseal.dev/samples/invoice-sample.png",
    model="${baseModelId}",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data.get("markdown") or res.data.get("text"), res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `import requests

res = requests.post(
    "${fullEndpoint}",
    headers=${pyReqHeaders},
    json={
        "model": "${modelId}",
        "image_url": "https://wireseal.dev/samples/invoice-sample.png",
    },
).json()
print(res)`;
      }
      if (target === 'javascript') {
        return `const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsJsonHeaders},
  body: JSON.stringify({
    model: "${modelId}",
    image_url: "https://wireseal.dev/samples/invoice-sample.png",
  }),
}).then((r) => r.json());
console.log(res);`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","image_url":"https://wireseal.dev/samples/invoice-sample.png"}'`;

    case '/v1/3d/generations':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.threeD.generate({
  model: "${baseModelId}",
  prompt: "Emerald geometric prism artifact with studio lighting",${tsByokHeadersLine}
});

console.log(data, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.generate_3d(
    "Emerald geometric prism artifact with studio lighting",
    model="${baseModelId}",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data, res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `import requests

res = requests.post(
    "${fullEndpoint}",
    headers=${pyReqHeaders},
    json={
        "model": "${modelId}",
        "prompt": "Emerald geometric prism artifact with studio lighting",
    },
)
print(res.status_code, res.headers.get("Content-Type"))`;
      }
      if (target === 'javascript') {
        return `const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsJsonHeaders},
  body: JSON.stringify({
    model: "${modelId}",
    prompt: "Emerald geometric prism artifact with studio lighting",
  }),
});
console.log(res.status, res.headers.get("Content-Type"));`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald geometric prism artifact with studio lighting"}'`;

    case '/v1/videos/generations':
      if (target === 'ts-sdk' || target === 'ai-sdk') {
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.videos.generate({
  model: "${baseModelId}",
  prompt: "Emerald geometric prism artifact rotating in soft studio light",${tsByokHeadersLine}
});

console.log(data, meta.receiptId);`;
      }
      if (target === 'py-sdk') {
        return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.generate_video(
    "Emerald geometric prism artifact rotating in soft studio light",
    model="${baseModelId}",${pyZdrArg}${pyByokExtraHeadersArg}
)
print(res.data, res.meta.receipt_id)`;
      }
      if (target === 'python') {
        return `import requests

res = requests.post(
    "${fullEndpoint}",
    headers=${pyReqHeaders},
    json={
        "model": "${modelId}",
        "prompt": "Emerald geometric prism artifact rotating in soft studio light",
    },
)
print(res.status_code, res.headers.get("Content-Type"))`;
      }
      if (target === 'javascript') {
        return `const res = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: ${jsJsonHeaders},
  body: JSON.stringify({
    model: "${modelId}",
    prompt: "Emerald geometric prism artifact rotating in soft studio light",
  }),
});
console.log(res.status, res.headers.get("Content-Type"));`;
      }
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald geometric prism artifact rotating in soft studio light"}'`;

    default:
      return `curl -i ${fullEndpoint} \\
${curlHeaders.join(' \\\n')} \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}"}'`;
  }
}

function buildCodeSnippet(options: {
  readonly target: ConnectTarget;
  readonly modelId: string;
  readonly baseModelId: string;
  readonly mediaModel?: WiresealMediaModel | null;
  readonly apiBase: string;
  readonly requiresByokHeader: boolean;
  readonly zdrHeader: boolean;
  readonly modifiers?: readonly ComposableSlugModifier[];
  readonly apiKey: string;
  readonly advancedSdk?: boolean;
}): string {
  const {
    target,
    modelId,
    baseModelId,
    mediaModel = null,
    apiBase,
    requiresByokHeader,
    zdrHeader,
    modifiers = [],
    apiKey,
    advancedSdk = false,
  } = options;

  if (mediaModel) {
    return buildMediaCodeSnippet({
      target,
      media: mediaModel,
      modelId,
      baseModelId,
      apiBase,
      requiresByokHeader,
      zdrHeader,
      apiKey,
    });
  }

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
        requiresByokHeader,
        modifiers,
        advanced: advancedSdk,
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
      return `# Auto-detects Cursor, Claude Code, Cline, OpenCode, and .env
# /v1/models auto-exposes only models ready on your connected pools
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
    case 'cline':
    case 'roocode':
      return ''; // These clients use individual settings fields.

    case 'claude':
      return `export ANTHROPIC_BASE_URL="${apiBase}"
export ANTHROPIC_AUTH_TOKEN="${apiKey}"
claude --model "${modelId}"`;

    case 'opencode':
      return buildOpenCodeConfig(apiBase, modelId);

    case 'codex':
      return `model_provider = "wireseal"
model = "${modelId}"

[model_providers.wireseal]
name = "Wireseal"
base_url = "${apiBase}/v1"
env_key = "WIRESEAL_API_KEY"
wire_api = "responses"`;

    case 'windsurf':
      return `# Windsurf → Settings → Models (OpenAI Compatible)
Base URL:  ${apiBase}/v1
API Key:   ${apiKey}
Model ID:  ${modelId}

# Optional Cascade MCP (~/.codeium/windsurf/mcp_config.json):
# { "mcpServers": { "wireseal": { "serverUrl": "${apiBase}/mcp", "headers": { "Authorization": "Bearer ${apiKey}" } } } }`;

    case 'zed':
      return `// ~/.config/zed/settings.json
{
  "language_models": {
    "openai": {
      "api_url": "${apiBase}/v1",
      "available_models": [
        { "name": "${modelId}", "display_name": "Wireseal", "max_tokens": 128000 }
      ]
    }
  }
}
// Export in shell: OPENAI_API_KEY="${apiKey}"`;

    case 'continue':
      return `# ~/.continue/config.yaml (VS Code & JetBrains)
models:
  - name: Wireseal
    provider: openai
    model: ${modelId}
    apiBase: ${apiBase}/v1
    apiKey: ${apiKey}
    roles: [chat, edit, apply]`;

    case 'aider':
      return `# Aider (Terminal)
export OPENAI_API_BASE="${apiBase}/v1"
export OPENAI_API_KEY="${apiKey}"
aider --model "openai/${modelId}"`;

    case 'goose':
      return `# Block Goose (~/.config/goose/custom_providers/wireseal.json)
# Or run: npx @wireseal/cli init --client goose
{
  "name": "wireseal",
  "engine": "openai",
  "display_name": "Wireseal",
  "base_url": "${apiBase}/v1/chat/completions",
  "api_key_env": "WIRESEAL_API_KEY",
  "models": [{ "name": "${modelId}", "context_limit": 128000 }],
  "supports_streaming": true
}

# Terminal:
export WIRESEAL_API_KEY="${apiKey}"
goose session --provider wireseal --model "${modelId}"`;

    case 'crush':
      return `// crush.json (Charmbracelet Crush — project root or ~/.config/crush/crush.json)
// Or run: npx @wireseal/cli init --client crush
{
  "$schema": "https://charm.land/crush.json",
  "providers": {
    "wireseal": {
      "name": "Wireseal",
      "type": "openai-compat",
      "base_url": "${apiBase}/v1",
      "api_key": "$WIRESEAL_API_KEY",
      "models": [
        { "id": "${modelId}", "name": "Wireseal", "context_window": 128000, "default_max_tokens": 8192, "can_reason": true }
      ]
    }
  }
}
// Export in shell: export WIRESEAL_API_KEY="${apiKey}"`;

    case 'cherrystudio':
      return `# Cherry Studio → Settings → Model Provider → Add (OpenAI)
API Host:        ${apiBase}/v1
API Key:         ${apiKey}
Model ID:        ${modelId}

# Optional Streamable HTTP MCP (Settings → MCP Servers):
# Type: Streamable HTTP · URL: ${apiBase}/mcp
# Header: Authorization: Bearer ${apiKey}`;

    case 'pi':
      return `// ~/.pi/agent/models.json (Pi / Oh-My-Pi — all 3 Wireseal protocols)
// Or run: npx @wireseal/cli init --client pi
{
  "providers": {
    "wireseal": {
      "baseUrl": "${apiBase}/v1",
      "api": "openai-completions",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [{ "id": "${modelId}", "name": "Wireseal Chat", "contextWindow": 128000, "maxTokens": 8192 }]
    },
    "wireseal-responses": {
      "baseUrl": "${apiBase}/v1",
      "api": "openai-responses",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [{ "id": "${modelId}", "name": "Wireseal Responses", "contextWindow": 128000, "maxTokens": 8192 }]
    },
    "wireseal-anthropic": {
      "baseUrl": "${apiBase}",
      "api": "anthropic-messages",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [{ "id": "${modelId}", "name": "Wireseal Messages", "contextWindow": 128000, "maxTokens": 8192 }]
    }
  }
}
// Export in shell: export WIRESEAL_API_KEY="${apiKey}"`;

    case 'openclaw': {
      const openclawModel = modelId.includes(':redact') ? modelId : `${modelId}:redact`;
      return `# OpenClaw CLI (or run: npx @wireseal/cli init --client openclaw)
export WIRESEAL_API_KEY="${apiKey}"

openclaw config set models.providers.wireseal --strict-json '{
  "baseUrl": "${apiBase}/v1",
  "apiKey": "\${WIRESEAL_API_KEY}",
  "api": "openai-completions",
  "models": [
    { "id": "${openclawModel}", "name": "Wireseal Never-Stop", "contextWindow": 128000, "maxTokens": 8192 }
  ]
}'
openclaw config set agents.defaults.model.primary "wireseal/${openclawModel}"`;
    }

    case 'qwencode':
      return `// ~/.qwen/settings.json (Qwen Code CLI)
// Or run: npx @wireseal/cli init --client qwen-code
{
  "modelProviders": {
    "openai": [
      {
        "id": "${modelId}",
        "name": "Wireseal (${modelId})",
        "envKey": "WIRESEAL_API_KEY",
        "baseUrl": "${apiBase}/v1"
      }
    ]
  },
  "security": { "auth": { "selectedType": "openai" } },
  "model": { "name": "${modelId}" }
}
// Export in shell: export WIRESEAL_API_KEY="${apiKey}"`;

    case 'nanobot':
      return `// ~/.nanobot/config.json (Nanobot)
// Or run: npx @wireseal/cli init --client nanobot
{
  "providers": {
    "custom": {
      "apiKey": "${apiKey}",
      "apiBase": "${apiBase}/v1"
    }
  },
  "agents": {
    "defaults": {
      "provider": "custom",
      "model": "${modelId}"
    }
  }
}`;

    case 'factorydroid':
      return `// ~/.factory/settings.json (Factory Droid BYOK)
// Or run: npx @wireseal/cli init --client factory-droid
{
  "customModels": [
    {
      "model": "${modelId}",
      "id": "custom:wireseal",
      "displayName": "Wireseal (${modelId})",
      "baseUrl": "${apiBase}/v1",
      "apiKey": "\${WIRESEAL_API_KEY}",
      "provider": "generic-chat-completion-api",
      "maxOutputTokens": 8192
    }
  ]
}
// Export in shell: export WIRESEAL_API_KEY="${apiKey}"`;

    case 'raycast':
      return `# ~/.config/raycast/ai/providers.yaml (macOS & Windows)
# Or run: npx @wireseal/cli init --client raycast
providers:
  - id: wireseal
    name: Wireseal
    base_url: ${apiBase}/v1
    api_keys:
      wireseal: ${apiKey}
    models:
      - id: ${modelId}
        name: Wireseal (${modelId})
        provider: wireseal
        context: 128000
        abilities:
          tools:
            supported: true`;

    case 'lobechat':
      return `# LobeChat / LobeHub → Settings → Language Model → OpenAI (or + Custom Provider)
API Proxy Address:  ${apiBase}/v1
API Key:            ${apiKey}
Model ID:           ${modelId}

# Self-Hosted Docker (.env):
OPENAI_PROXY_URL=${apiBase}/v1
OPENAI_API_KEY=${apiKey}
OPENAI_MODEL_LIST=+${modelId}`;

    case 'sillytavern':
      return `# SillyTavern → API Connections (Plug Icon)
API:                     Chat Completion
Chat Completion Source:  Custom (OpenAI-compatible)
Custom Endpoint:         ${apiBase}/v1
Custom API Key:          ${apiKey}
Model ID:                ${modelId}

# Click Connect to fetch ready models from GET /v1/models automatically.`;

    case 'anythingllm':
      return `# AnythingLLM Desktop → Settings → LLM Preference → Generic OpenAI
Base URL:            ${apiBase}/v1
API Key:             ${apiKey}
Chat Model Name:     ${modelId}
Token Context Window: 128000

# Docker RAG (.env):
LLM_PROVIDER=generic-openai
GENERIC_OPEN_AI_BASE_PATH=${apiBase}/v1
GENERIC_OPEN_AI_API_KEY=${apiKey}
GENERIC_OPEN_AI_MODEL_PREF=${modelId}
EMBEDDING_ENGINE=generic-openai
EMBEDDING_BASE_PATH=${apiBase}/v1
EMBEDDING_MODEL_PREF=wireseal/embed`;

    case 'mastra': {
      const mastraHeaders =
        extraHeadersList.length > 0
          ? `\n    headers: { ${extraHeadersList
              .map(([k, v]) =>
                k === 'X-Provider-Key'
                  ? `"${k}": process.env.UPSTREAM_FREE_KEY ?? ""`
                  : `"${k}": "${v}"`,
              )
              .join(', ')} },`
          : '';
      return `import { Agent } from "@mastra/core/agent";

export const wiresealAgent = new Agent({
  id: "wireseal-agent",
  name: "Wireseal Agent",
  instructions: "You are a precise coding assistant.",
  model: {
    providerId: "wireseal",
    modelId: "${modelId}",
    url: "${apiBase}/v1",
    apiKey: "${apiKey}",${mastraHeaders}
  },
});

const result = await wiresealAgent.generate("Summarize Ed25519 receipt proofs.");
console.log(result.text);`;
    }

    case 'openai-agents': {
      const pyHeaders =
        extraHeadersList.length > 0
          ? `\n    default_headers={${extraHeadersList
              .map(([k, v]) => `"${k}": "${v}"`)
              .join(', ')}},`
          : '';
      return `import asyncio
from openai import AsyncOpenAI
from agents import Agent, Runner, set_tracing_disabled
from agents.models.openai_responses import OpenAIResponsesModel

set_tracing_disabled(disabled=True)

client = AsyncOpenAI(
    base_url="${apiBase}/v1",
    api_key="${apiKey}",${pyHeaders}
)

agent = Agent(
    name="Wireseal Agent",
    instructions="Answer concisely.",
    model=OpenAIResponsesModel(model="${modelId}", openai_client=client),
)

async def main():
    result = await Runner.run(agent, "Verify routing with /v1/responses.")
    print(result.final_output)

asyncio.run(main())`;
    }

    case 'claude-agent':
      return `import { query } from "@anthropic-ai/claude-agent-sdk";

// Uses Wireseal's native Anthropic Messages endpoint (POST /v1/messages)
// Do NOT append /v1 to ANTHROPIC_BASE_URL.
for await (const message of query({
  prompt: "Inspect this repository and summarize test coverage.",
  options: {
    model: "${modelId}",
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: "${apiBase}",
      ANTHROPIC_AUTH_TOKEN: "${apiKey}",${zdrHeader ? `\n      WIRESEAL_ZDR_ONLY: "true",` : ''}
    },
  },
})) {
  console.log(message);
}`;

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
    readonly webCryptoMs: number;
  };
}

async function readTestReceipt(apiBase: string, id: string, signal: AbortSignal) {
  const encoded = encodeURIComponent(id);
  for (const url of [`${apiBase}/v1/receipts/${encoded}`, `/api/receipts/${encoded}`]) {
    signal.throwIfAborted();
    const timer = new AbortController();
    const stop = () => timer.abort();
    const timeout = setTimeout(stop, 3_000);
    signal.addEventListener('abort', stop, { once: true });
    try {
      const res = await fetch(url, { redirect: 'manual', signal: timer.signal });
      if (!res.ok) continue;
      const receipt = (await res.json()) as WiresealReceipt;
      if (receipt) return receipt;
    } catch {
      // Persistence can lag. Try the portal lookup before leaving the reply unverified.
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    }
  }
  return null;
}

// The outer provider can restore a local preference while this Suspense boundary is hydrating.
const subscribeToHydration = () => () => {};

export function ConnectGuide() {
  const searchParams = useSearchParams();
  const {
    directory,
    modelCount,
    apiBaseUrl,
    openKeyModal,
    openProofForModel,
    lastMintedKey,
    zdrOnly,
    setZdrOnly,
  } = useWireseal();
  const { locale, t } = useI18n();
  const copy = React.useMemo<ConnectLocalCopy>(() => {
    const c = t.extras.connect;
    return {
      ...c,
      searchPlaceholder: (count) => formatMessage(c.searchPlaceholderTemplate, { count }),
      connectInKeys: (provider) => formatMessage(c.connectInKeysTemplate, { provider }),
    };
  }, [t.extras.connect]);
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const sharedComboTemplate = React.useMemo(() => decodeComboQueryParam(comboParam), [comboParam]);

  const rawModelParam = searchParams.get('model')?.trim() ?? '';
  const selection = React.useMemo(() => parseStudioSelection(rawModelParam), [rawModelParam]);
  const initialModelParam = selection.model;
  const zdrQueryParam = searchParams.get('zdr')?.trim().toLowerCase();
  const urlRequestsZdr =
    zdrQueryParam === '1' ||
    zdrQueryParam === 'true' ||
    selection.modifiers.includes(':zdr');

  const defaultModelId = React.useMemo(() => {
    if (sharedComboTemplate) {
      return `${COMBO_MODEL_PREFIX}${sharedComboTemplate.slug}`;
    }
    if (initialModelParam) {
      const normalized = initialModelParam;
      const lower = normalized.toLowerCase();
      const withoutFree = lower.endsWith(':free') ? lower.slice(0, -':free'.length) : lower;
      const matchLlm = (candidate: string) =>
        directory.models.find((m) => m.model.id === candidate) ??
        directory.models.find((m) => m.model.id.toLowerCase() === candidate.toLowerCase());
      const matched =
        matchLlm(normalized) ??
        matchLlm(withoutFree) ??
        (() => {
          const suffixMatches = directory.models.filter((m) => {
            const idLower = m.model.id.toLowerCase();
            const slug = idLower.split('/').pop() ?? '';
            return slug === lower || slug === withoutFree;
          });
          return suffixMatches.length === 1 ? suffixMatches[0] : undefined;
        })();
      if (matched) return matched.model.id;
      const matchedMedia =
        MEDIA_MODELS.find((m) => m.id === normalized) ??
        MEDIA_MODELS.find((m) => m.id.toLowerCase() === lower);
      if (matchedMedia) return matchedMedia.id;
      const matchedAlias =
        directory.aliases.find((a) => a.id === normalized) ??
        directory.aliases.find((a) => a.id.toLowerCase() === lower);
      if (matchedAlias) return matchedAlias.id;
      const matchedMediaAlias =
        MEDIA_SEMANTIC_ALIASES.find((a) => a.id === normalized) ??
        MEDIA_SEMANTIC_ALIASES.find((a) => a.id.toLowerCase() === lower);
      if (matchedMediaAlias) return matchedMediaAlias.id;
      if (
        normalized.startsWith(COMBO_MODEL_PREFIX) &&
        COMBO_SLUG_REGEX.test(normalized.slice(COMBO_MODEL_PREFIX.length))
      )
        return normalized;
      if (normalized.includes(',')) {
        const segments = normalized
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean);
        if (segments.length >= 2 && segments.length <= MAX_COMBO_STEPS) {
          const validSegments: string[] = [];
          let allValid = true;
          for (const seg of segments) {
            const segModel = directory.models.find((m) => m.model.id === seg);
            if (segModel) {
              validSegments.push(segModel.model.id);
              continue;
            }
            const segAlias = directory.aliases.find((a) => a.id === seg);
            if (segAlias) {
              validSegments.push(segAlias.id);
              continue;
            }
            allValid = false;
            break;
          }
          if (allValid && validSegments.length >= 2) {
            return validSegments.join(',');
          }
        }
      }
    }
    const neverStopAlias = directory.aliases.find((a) => a.id === 'wireseal/never-stop');
    return neverStopAlias?.id ?? directory.models[0]?.model.id ?? 'google/gemini-helium';
  }, [directory.aliases, directory.models, initialModelParam, sharedComboTemplate]);

  const strings = t.workspace;
  const selectedModelId = defaultModelId;
  const target = resolveConnectTarget(searchParams) ?? (sharedComboTemplate ? 'py-sdk' : null);
  const [query, setQuery] = React.useState('');
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [flight, setFlight] = React.useState<ConnectTarget | null>(null);
  const [panel, setPanel] = React.useState<'mcp' | 'tester' | null>(null);
  const [requestedOnlineConflict, setZdrOnlineConflict] = React.useState(false);
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);
  const selectedCombo = userCombos.find(
    (c) => `${COMBO_MODEL_PREFIX}${c.slug}` === selectedModelId,
  );
  const comboZdr = sharedComboTemplate?.zdrOnly || selectedCombo?.zdrOnly;
  const localZdr = React.useSyncExternalStore(
    subscribeToHydration,
    () => zdrOnly,
    () => false,
  );
  const zdrEnforcedInSnippet = Boolean(comboZdr || urlRequestsZdr || localZdr);
  const zdrOnlineConflict = zdrEnforcedInSnippet &&
    (requestedOnlineConflict || selection.modifiers.includes(':online'));
  const activeModifiers = React.useMemo(() => selection.modifiers.filter((mod) =>
    mod !== ':zdr' &&
    !(mod === ':online' && zdrEnforcedInSnippet) &&
    !(mod === ':never-stop' && selectedModelId === 'wireseal/never-stop'),
  ), [selection.modifiers, selectedModelId, zdrEnforcedInSnippet]);

  function writeRouting(
    params: URLSearchParams,
    model: string,
    modifiers: readonly ComposableSlugModifier[],
    strict: boolean,
  ) {
    const suffixes = modifiers.filter((mod) =>
      !(mod === ':online' && strict) && !(mod === ':never-stop' && model === 'wireseal/never-stop'),
    );
    params.set('model', model + suffixes.join(''));
    if (strict) params.set('zdr', '1');
    else params.delete('zdr');
  }

  React.useEffect(() => {
    const restore = () => {
      setFlight(null);
      setMoreOpen(false);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  function setSelectedModelId(id: string) {
    updateStudioUrl((params) => {
      writeRouting(params, id, activeModifiers, zdrEnforcedInSnippet);
      if (sharedComboTemplate && target) params.set('client', target);
      params.delete('combo');
    });
    setPickerOpen(false);
    setPickerQuery('');
  }

  function openApp(id: ConnectTarget) {
    setFlight(moreOpen || reduceMotion ? null : id);
    setMoreOpen(false);
    setPickerOpen(false);
    setPanel(null);
    updateStudioUrl((params) => {
      params.delete('target');
      params.set('client', id);
    }, true);
  }

  function closeSheet() {
    if (moreOpen) {
      setMoreOpen(false);
    } else if (window.history.state?.studio) {
      window.history.back();
    } else {
      updateStudioUrl((params) => {
        params.delete('client');
        params.delete('target');
        if (sharedComboTemplate) {
          params.delete('combo');
          writeRouting(params, selectedModelId, activeModifiers, zdrEnforcedInSnippet);
        }
      });
    }
    setPickerOpen(false);
  }

  function updateZdrState(next: boolean, reset = false) {
    if (comboZdr && !next && !reset) return;
    if (!comboZdr) setZdrOnly(next);
    setZdrOnlineConflict(!reset && next && activeModifiers.includes(':online'));
    updateStudioUrl((params) => {
      writeRouting(params, selectedModelId, reset ? [] : activeModifiers, next || Boolean(comboZdr));
    });
  }

  function toggleModifier(mod: ComposableSlugModifier) {
    if (mod === ':online' && zdrEnforcedInSnippet) {
      setZdrOnlineConflict(true);
      return;
    }
    if (mod === ':zdr') {
      updateZdrState(!zdrEnforcedInSnippet);
      return;
    }
    setZdrOnlineConflict(false);
    const next = activeModifiers.includes(mod)
      ? activeModifiers.filter((item) => item !== mod)
      : COMPOSABLE_MODIFIER_ORDER.filter((item) => item === mod || activeModifiers.includes(item));
    updateStudioUrl((params) => writeRouting(params, selectedModelId, next, zdrEnforcedInSnippet));
  }

  // Searchable Curated Model Picker Popover
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [pickerQuery, setPickerQuery] = React.useState('');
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
  const [headersOpen, setHeadersOpen] = React.useState(false);
  const [userApiKey, setUserApiKey] = React.useState<string>(lastMintedKey ?? '');
  const providerKeyMistake = Boolean(detectProviderFromKeyPrefix(userApiKey));
  const [statelessProviderKey, setStatelessProviderKey] = React.useState('');
  const [testPrompt, setTestPrompt] = React.useState('Reply with "OK" and your model name.');
  const [testingCall, setTestingCall] = React.useState(false);
  const [testResult, setTestResult] = React.useState<DirectTestResult | null>(null);
  const testController = React.useRef<AbortController | null>(null);

  const syncedMintedKeyRef = React.useRef<string | null>(lastMintedKey ?? null);

  // Sync RAM-only `lastMintedKey` only when a brand-new key is minted (allows user to clear input freely)
  React.useEffect(() => {
    if (lastMintedKey && lastMintedKey !== syncedMintedKeyRef.current) {
      syncedMintedKeyRef.current = lastMintedKey;
      setUserApiKey(lastMintedKey);
    } else if (!lastMintedKey && syncedMintedKeyRef.current) {
      const previous = syncedMintedKeyRef.current;
      setUserApiKey((key) => key === previous ? '' : key);
      syncedMintedKeyRef.current = null;
    }
  }, [lastMintedKey]);

  React.useEffect(() => {
    if (!pickerOpen) return;
    const frame = requestAnimationFrame(() => pickerInputRef.current?.focus());
    function handleClickOutside(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPickerOpen(false);
        pickerRef.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      cancelAnimationFrame(frame);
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

    const matchMedia = (m: WiresealMediaModel) => {
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        m.modality.toLowerCase().includes(q) ||
        m.endpoint.toLowerCase().includes(q) ||
        m.bestFor.toLowerCase().includes(q) ||
        m.routes.some(
          (r) =>
            r.provider.toLowerCase().includes(q) ||
            formatProviderShort(r.provider).toLowerCase().includes(q),
        )
      );
    };

    const elite = directory.eliteModels.filter(matchEntry);
    const byok = directory.optionalByokModels.filter(matchEntry);
    const media = MEDIA_MODELS.filter(matchMedia);
    const aliases = directory.aliases.filter(
      (a) =>
        !q ||
        a.id.toLowerCase().includes(q) ||
        a.targetModelId.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q),
    );
    const mediaAliases = MEDIA_SEMANTIC_ALIASES.filter(
      (a) =>
        !q ||
        a.id.toLowerCase().includes(q) ||
        a.targetModelId.toLowerCase().includes(q) ||
        a.endpoint.toLowerCase().includes(q) ||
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
      media,
      aliases,
      mediaAliases,
      combos,
      total:
        elite.length +
        byok.length +
        media.length +
        aliases.length +
        mediaAliases.length +
        combos.length,
    };
  }, [
    directory.aliases,
    directory.eliteModels,
    directory.optionalByokModels,
    pickerQuery,
    userCombos,
  ]);

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );
  const selectedEntry = directory.models.find((m) => m.model.id === selectedModelId);
  const selectedMediaAlias = MEDIA_SEMANTIC_ALIASES.find((a) => a.id === selectedModelId) ?? null;
  const selectedMediaModel: WiresealMediaModel | null = React.useMemo(() => {
    if (selectedEntry) return null;
    const direct = MEDIA_MODELS.find((m) => m.id === selectedModelId);
    if (direct) return direct;
    if (selectedMediaAlias) {
      return resolveMediaModelOrAlias(selectedMediaAlias.id)?.model ?? null;
    }
    return null;
  }, [selectedEntry, selectedMediaAlias, selectedModelId]);
  const selectedAlias = directory.aliases.find((a) => a.id === selectedModelId);

  const selectedAvailability: LiveModelAvailability | null = React.useMemo(() => {
    if (selectedEntry) {
      return evaluateLlmModelAvailability(selectedEntry.model, {
        entry: selectedEntry,
        offlineProviders: offlineProviderSet,
      });
    }
    if (selectedMediaModel) {
      return evaluateMediaModelAvailability(selectedMediaModel, {
        offlineProviders: offlineProviderSet,
      });
    }
    return null;
  }, [offlineProviderSet, selectedEntry, selectedMediaModel]);

  const offlineAlternatives = React.useMemo(() => {
    if (!selectedAvailability || selectedAvailability.liveAvailable) return [];
    if (selectedMediaModel) {
      return MEDIA_MODELS.filter(
        (m) =>
          m.id !== selectedMediaModel.id &&
          m.modality === selectedMediaModel.modality &&
          evaluateMediaModelAvailability(m, { offlineProviders: offlineProviderSet }).liveAvailable,
      ).slice(0, 3);
    }
    if (selectedEntry) {
      return directory.models
        .filter(
          (e) =>
            e.model.id !== selectedEntry.model.id &&
            e.model.category === selectedEntry.model.category &&
            evaluateLlmModelAvailability(e.model, {
              entry: e,
              offlineProviders: offlineProviderSet,
            }).liveAvailable,
        )
        .slice(0, 3)
        .map((e) => ({ id: e.model.id, name: e.model.name }));
    }
    return [];
  }, [
    directory.models,
    offlineProviderSet,
    selectedAvailability,
    selectedEntry,
    selectedMediaModel,
  ]);

  const activeTargetDef = ALL_TARGETS.find((item) => item.id === target);
  const totalCatalogCount =
    directory.models.length > 0 ? directory.models.length + MEDIA_MODELS.length : modelCount;
  const apiBase = apiBaseUrl;
  const snippetApiKey = lastMintedKey || 'wsl_live_YOUR_API_KEY';

  // Remove redundant X-Provider-Key on OAuth-accessible models (including Kimi K3.1 Pro & GLM-5.3 Flash!)
  const requiresByokHeader = React.useMemo(() => {
    if (selectedEntry) return !isModelOAuthAccessible(selectedEntry.model);
    if (selectedMediaModel) {
      if (selectedMediaModel.accessMode === 'openrouter-free') return false;
      return !selectedMediaModel.routes.some(
        (r) =>
          r.provider === 'openrouter' ||
          r.provider === 'kilo-gateway' ||
          r.provider === 'bazaarlink' ||
          r.provider === 'orcarouter' ||
          ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider),
      );
    }
    return false;
  }, [selectedEntry, selectedMediaModel]);

  // Always filter 1-Click OAuth routes through offlineProviderSet (and strictly ZDR routes when :zdr is active)
  const directOAuth = React.useMemo(() => {
    if (!selectedEntry) return null;
    const eligibleRoutes = selectedEntry.model.routes.filter(
      (r) =>
        !offlineProviderSet.has(r.provider) && (!zdrEnforcedInSnippet || r.privacyPolicy === 'zdr'),
    );
    if (eligibleRoutes.length === 0) return null;
    const hasEligibleOpenRouter = eligibleRoutes.some((r) => r.provider === 'openrouter');
    return getModelDirectOAuthStart({
      ...selectedEntry.model,
      accessMode:
        selectedEntry.model.accessMode === 'openrouter-free' && hasEligibleOpenRouter
          ? 'openrouter-free'
          : 'free-byok',
      routes: eligibleRoutes,
    });
  }, [offlineProviderSet, selectedEntry, zdrEnforcedInSnippet]);

  const unlockHint = selectedEntry ? formatModelUnlockHint(selectedEntry.model) : null;
  const primaryProviderId: UpstreamProviderId | null = React.useMemo(() => {
    if (zdrEnforcedInSnippet) {
      if (directOAuth) return directOAuth.provider;
      const zdrLlmProvider = selectedEntry?.model.routes.find(
        (r) => r.privacyPolicy === 'zdr' && !offlineProviderSet.has(r.provider),
      )?.provider;
      if (zdrLlmProvider) return zdrLlmProvider;
      const zdrMediaProvider = selectedMediaModel?.routes.find(
        (r) => r.privacyPolicy === 'zdr' && !offlineProviderSet.has(r.provider),
      )?.provider;
      return zdrMediaProvider ?? null;
    }
    return unlockHint?.primaryProvider ?? selectedMediaModel?.routes[0]?.provider ?? null;
  }, [
    directOAuth,
    offlineProviderSet,
    selectedEntry,
    selectedMediaModel,
    unlockHint,
    zdrEnforcedInSnippet,
  ]);

  const effectiveModifiers = zdrEnforcedInSnippet ? [':zdr' as const, ...activeModifiers] : activeModifiers;
  const effectiveModelId = `${selectedModelId}${effectiveModifiers.join('')}`;
  const snippetOptions = {
    modelId: effectiveModelId,
    baseModelId: selectedModelId,
    mediaModel: selectedMediaModel,
    apiBase,
    requiresByokHeader,
    zdrHeader: zdrEnforcedInSnippet,
    modifiers: effectiveModifiers,
    apiKey: snippetApiKey,
  };
  const snippet = target ? buildCodeSnippet({ ...snippetOptions, target }) : '';
  const isSdkTarget = target === 'ts-sdk' || target === 'ai-sdk' || target === 'py-sdk';
  const usesCoreSdkFallback = target === 'ai-sdk' && snippet.includes('from "@wireseal/sdk"');
  const effectiveInstallCmd = usesCoreSdkFallback
    ? 'npm i @wireseal/sdk'
    : (activeTargetDef?.installCmd ?? null);
  const effectiveTargetHint =
    target === 'curl' && selectedMediaModel
      ? `POST ${selectedMediaModel.endpoint}`
      : usesCoreSdkFallback
        ? '@wireseal/sdk'
        : (activeTargetDef?.hint ?? '');

  const modelQuery = `model=${encodeURIComponent(effectiveModelId)}${zdrEnforcedInSnippet ? '&zdr=1' : ''}`;
  const keysHandoffHref = `/keys?${primaryProviderId ? `provider=${encodeURIComponent(primaryProviderId)}&` : ''}${modelQuery}`;

  function openSelectedKeyModal() {
    if (zdrEnforcedInSnippet && !zdrOnly) setZdrOnly(true);
    openKeyModal(selectedEntry?.model.id ?? selectedMediaModel?.id ?? selectedAlias?.targetModelId);
  }

  React.useEffect(() => {
    setTestResult(null);
    setTestingCall(false);
    return () => {
      testController.current?.abort();
      testController.current = null;
    };
  }, [apiBase, effectiveModelId, panel, statelessProviderKey, testPrompt, userApiKey]);

  async function handleRunDirectGatewayTest(event: React.FormEvent) {
    event.preventDefault();
    const trimmedKey = userApiKey.trim();
    if (!trimmedKey || providerKeyMistake || testController.current) return;

    const controller = new AbortController();
    testController.current = controller;
    const deadline = setTimeout(() => controller.abort(), 55_000);
    setTestingCall(true);
    setTestResult(null);
    const started = performance.now();

    try {
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${trimmedKey}`,
        [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
      };
      if (zdrEnforcedInSnippet) {
        reqHeaders[WIRESEAL_HEADERS.ZDR_ONLY] = 'true';
      }
      if (statelessProviderKey.trim()) {
        reqHeaders[WIRESEAL_HEADERS.PROVIDER_KEY] = statelessProviderKey.trim();
      }

      const smokeModelId = selectedMediaModel
        ? zdrEnforcedInSnippet
          ? 'wireseal/never-stop:zdr'
          : 'wireseal/never-stop'
        : effectiveModelId;

      const requestBody = JSON.stringify({
        model: smokeModelId,
        messages: [{ role: 'user', content: testPrompt.trim() || 'Hello' }],
        max_tokens: 256,
        stream: false,
      });
      const res = await fetch(`${apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: reqHeaders,
        body: requestBody,
        redirect: 'manual',
        signal: controller.signal,
      });

      const responseBody = await res.text();
      if (testController.current !== controller) return;
      controller.signal.throwIfAborted();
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

      let parsed: unknown;
      try {
        parsed = JSON.parse(responseBody);
      } catch {
        parsed = null;
      }
      const reply = parseGatewayTestReply(parsed);
      const missingZdr = zdrEnforcedInSnippet && wireHeaders.zdrEnforced !== 'true';
      if (!res.ok || !reply.content || missingZdr) {
        const errorText = reply.error?.message ?? (!res.ok
          ? formatMessage(t.proofDrawer.liveFailed, { status: res.status })
          : missingZdr ? t.extras.connect.missingZdr : t.extras.connect.unusableReply);
        setTestResult({ ok: false, httpStatus: res.status, durationMs, errorText, headers: wireHeaders });
        return;
      }

      let verifiedReceipt: DirectTestResult['verifiedReceipt'];
      let errorText: string | undefined;
      if (wireHeaders.receiptId) {
        const receipt = await readTestReceipt(apiBase, wireHeaders.receiptId, controller.signal);
        if (receipt) {
          const { verifyGatewayExchangeInBrowser } = await import('@/lib/verify-client');
          const check = await verifyGatewayExchangeInBrowser(receipt, directory.jwks, {
            receiptId: wireHeaders.receiptId,
            signature: wireHeaders.signature,
            requestBody,
            responseBody,
            requireZdr: zdrEnforcedInSnippet,
          });
          if (check.ok) {
            verifiedReceipt = { receipt, webCryptoMs: check.durationMs };
          } else {
            switch (check.code) {
              case 'missingZdr':
                errorText = t.extras.connect.missingZdr;
                break;
              case 'invalidReceipt':
              case 'invalidSignature':
              case 'missingJwk':
                errorText = t.proofDrawer[check.code];
                break;
              default:
                errorText = t.extras.connect.receiptMismatch;
            }
          }
        }
      }

      if (testController.current !== controller) return;
      controller.signal.throwIfAborted();
      setTestResult({
        ok: !errorText,
        httpStatus: res.status,
        durationMs,
        replyText: reply.content,
        errorText,
        headers: wireHeaders,
        verifiedReceipt,
      });
    } catch {
      if (testController.current !== controller) return;
      setTestResult({
        ok: false,
        httpStatus: 0,
        durationMs: Math.round(performance.now() - started),
        errorText: controller.signal.aborted ? t.extras.connect.testTimeout : copy.networkError,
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
      clearTimeout(deadline);
      if (testController.current === controller) {
        testController.current = null;
        setTestingCall(false);
      }
    }
  }

  const term = query.trim().toLowerCase();
  const matches = (app: TargetDef) =>
    [app.label, app.id, app.hint, app.installCmd].some((value) =>
      value?.toLowerCase().includes(term),
    );
  const apps = term ? [...STUDIO_APPS, ...MORE_TARGETS].filter(matches) : STUDIO_APPS;
  const sdks = term ? STUDIO_SDKS.filter(matches) : STUDIO_SDKS;
  const tileClass =
    'group flex min-h-24 min-w-0 cursor-pointer flex-col items-start justify-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-start text-sm font-medium text-foreground shadow-[var(--inset-highlight)] transition-[background-color,border-color,translate,scale] duration-200 hover:border-border-strong hover:bg-surface-hover motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 motion-safe:active:scale-[0.98] motion-reduce:transition-none lg:flex-row lg:items-center lg:justify-start lg:gap-3 lg:px-5';
  const tile = (app: TargetDef) => (
    <motion.button
      layout={reduceMotion ? false : 'position'}
      transition={{ layout: SPRING_CONTROL }}
      {...fadeMotion(reduceMotion, 0.18, 0.13)}
      key={app.id}
      type="button"
      className={tileClass}
      aria-haspopup="dialog"
      data-connect-app={app.id}
      onClick={() => openApp(app.id)}
    >
      <>
        <AppMark app={app} glide={!reduceMotion && !moreOpen} />
        <bdi dir="ltr" className="min-w-0 break-words">
          {app.label}
        </bdi>
        <ChevronRight className="ms-auto hidden size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 lg:block rtl:rotate-180" />
      </>
    </motion.button>
  );

  const pickerButton = (
    <button
      type="button"
      aria-haspopup="listbox"
      aria-label={`${copy.modelLabel}: ${effectiveModelId}`}
      onClick={() => setPickerOpen((prev) => !prev)}
      aria-expanded={pickerOpen}
      className="instrument-press flex h-10 w-full min-w-0 cursor-pointer items-center gap-2 rounded-full border border-border-strong bg-background/80 px-3.5 text-xs text-foreground backdrop-blur-md transition-colors hover:bg-surface-solid"
    >
      <span className="shrink-0 text-muted-foreground">{copy.modelLabel}</span>
      <bdi dir="ltr" className="truncate font-mono">
        {effectiveModelId}
      </bdi>
      <ChevronDown
        className={cn(
          'ms-auto size-4 shrink-0 text-muted-foreground transition-transform duration-[180ms] motion-reduce:transition-none',
          pickerOpen && 'rotate-180',
        )}
      />
    </button>
  );
  const picker = (
    <div ref={pickerRef} className="relative z-30 min-w-0">
      {pickerButton}
      {/* Searchable Model Picker Popover (Logical start-0 for RTL) */}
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
            className="absolute start-0 top-[calc(100%+4px)] z-40 w-full max-w-xl origin-top-left overflow-hidden rounded-xl border border-border-strong bg-surface-solid shadow-2xl rtl:origin-top-right"
          >
            <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 focus-within:ring-2 focus-within:ring-inset focus-within:ring-foreground/50">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={pickerInputRef}
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                aria-label={t.chat.searchModels}
                placeholder={copy.searchPlaceholder(totalCatalogCount)}
                className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {pickerQuery && (
                <button
                  type="button"
                  onClick={() => setPickerQuery('')}
                  aria-label={t.common.reset}
                  className="cursor-pointer text-muted-foreground hover:text-foreground instrument-press"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <div
              role="listbox"
              className="max-h-[min(42dvh,18rem)] overflow-y-auto overscroll-contain py-1.5 text-xs"
            >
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
                          onClick={() => setSelectedModelId(alias.id)}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                            selectedModelId === alias.id && 'bg-surface-hover text-foreground',
                          )}
                        >
                          <span
                            dir="ltr"
                            className={cn(
                              'truncate font-mono text-[11px]',
                              alias.id === 'wireseal/never-stop' && 'font-semibold text-verified',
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
                    }}
                  />
                  <PickerGroup
                    title={`Zero-Card Free Recurring BYOK (${pickerFiltered.byok.length})`}
                    entries={pickerFiltered.byok}
                    selectedId={selectedModelId}
                    onSelect={(id) => {
                      setSelectedModelId(id);
                    }}
                  />
                  {pickerFiltered.mediaAliases.length > 0 && (
                    <div className="mb-1">
                      <div className="px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Multimodal &amp; Decision Aliases ({pickerFiltered.mediaAliases.length})
                      </div>
                      {pickerFiltered.mediaAliases.map((alias) => (
                        <button
                          key={alias.id}
                          type="button"
                          role="option"
                          aria-selected={selectedModelId === alias.id}
                          onClick={() => {
                            setSelectedModelId(alias.id);
                          }}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                            selectedModelId === alias.id && 'bg-surface-hover text-foreground',
                          )}
                        >
                          <span
                            dir="ltr"
                            className="truncate font-mono text-[11px] text-foreground"
                          >
                            {alias.id}
                          </span>
                          <span
                            dir="ltr"
                            className="truncate font-mono text-[10px] text-muted-foreground"
                          >
                            {alias.endpoint}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {pickerFiltered.media.length > 0 && (
                    <div className="mb-1">
                      <div className="px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Decision &amp; Multimodal ({pickerFiltered.media.length})
                      </div>
                      {pickerFiltered.media.map((media) => {
                        const selected = media.id === selectedModelId;
                        return (
                          <button
                            key={media.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              setSelectedModelId(media.id);
                            }}
                            className={cn(
                              'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                              selected && 'bg-surface-hover text-foreground',
                            )}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                {selected && <Check className="size-3 shrink-0 text-verified" />}
                                <span dir="ltr" className="truncate font-medium text-foreground">
                                  {media.name}
                                </span>
                              </div>
                              <div
                                dir="ltr"
                                className="truncate font-mono text-[10px] text-muted-foreground"
                              >
                                {media.id}
                              </div>
                            </div>
                            <span
                              dir="ltr"
                              className="shrink-0 font-mono text-[10px] text-muted-foreground"
                            >
                              {media.endpoint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  const routing = (
    <MinimalDisclosure
      compact
      className="group rounded-xl border border-border px-4 text-xs"
      summaryClassName="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium"
      title={
        <>
          <SlidersHorizontal className="size-4 text-muted-foreground" />
          {copy.routingOptions}
          {effectiveModifiers.length > 0 && (
            <bdi dir="ltr" className="truncate font-mono text-verified">
              {effectiveModifiers.join('')}
            </bdi>
          )}
        </>
      }
    >
      <div
        dir="ltr"
        role="group"
        aria-label={t.connect.slugModifiersTitle}
        className="flex flex-wrap items-center gap-1.5 pb-4 text-[11.5px]"
      >
        {(
          [
            { mod: ':zdr' as const, desc: copy.modDescZdr },
            { mod: ':fast' as const, desc: copy.modDescFast },
            { mod: ':never-stop' as const, desc: copy.modDescNeverStop },
            { mod: ':redact' as const, desc: copy.modDescRedact },
            { mod: ':compact' as const, desc: copy.modDescCompact },
            { mod: ':online' as const, desc: copy.modDescOnline },
            { mod: ':cache' as const, desc: copy.modDescCache },
            { mod: ':fallback' as const, desc: copy.modDescFallback },
          ] as const
        ).map(({ mod, desc }) => {
          const active =
            mod === ':zdr'
              ? zdrEnforcedInSnippet || activeModifiers.includes(':zdr')
              : activeModifiers.includes(mod);
          return (
            <button
              key={mod}
              type="button"
              aria-pressed={active}
              title={desc}
              onClick={() => toggleModifier(mod)}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center rounded-md border px-2.5 font-mono font-medium transition-colors instrument-press',
                active
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              {mod}
            </button>
          );
        })}

        {(activeModifiers.length > 0 || zdrEnforcedInSnippet) && (
          <button
            type="button"
            onClick={() => updateZdrState(false, true)}
            className="inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground instrument-press"
          >
            {t.connect.defaultModifier}
          </button>
        )}
      </div>
    </MinimalDisclosure>
  );

  const modelState = (
    <>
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
              href={localizePath(
                comboParam ? `/keys?combo=${encodeURIComponent(comboParam)}` : '/keys',
                locale,
              )}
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

      {/* Offline / Pruned Model Stop Banner */}
      {selectedAvailability && !selectedAvailability.liveAvailable && (
        <section
          role="alert"
          data-connect-offline-warning="true"
          className="space-y-3 rounded-2xl border border-failed-border bg-failed-bg/60 p-4 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-failed" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-semibold text-failed">
                {selectedEntry?.model.name ?? selectedMediaModel?.name ?? selectedModelId} is
                currently offline / pruned
              </h2>
              <p className="leading-relaxed text-secondary-foreground">
                {selectedAvailability.prunedReason ??
                  '0 live upstream routes are healthy for this model right now. Requests will fail closed rather than silently swapping models.'}
              </p>
            </div>
          </div>

          {offlineAlternatives.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t.extras.connect.switchLiveAlt}
              </span>
              {offlineAlternatives.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => setSelectedModelId(alt.id)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-verified-border bg-verified-bg px-3 py-1 font-mono text-[11px] font-medium text-verified hover:opacity-90 instrument-press"
                >
                  <span>{alt.name}</span>
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      {zdrOnlineConflict && (
        <div
          role="alert"
          data-connect-zdr-online-conflict="true"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-degraded-border bg-degraded-bg/50 px-3.5 py-2.5 text-xs text-degraded"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-mono font-semibold">HTTP 422 (zdr_online_conflict)</strong>:{' '}
              {t.chat.zdrOnlineConflict}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setZdrOnlineConflict(false);
              if (selection.modifiers.includes(':online')) {
                updateStudioUrl((params) => writeRouting(params, selectedModelId, activeModifiers, true));
              }
            }}
            className="cursor-pointer text-[11px] font-medium text-foreground underline underline-offset-4 instrument-press"
          >
            {t.common.close}
          </button>
        </div>
      )}
    </>
  );

  const codeProps = { secret: lastMintedKey, zdrOnly: zdrEnforcedInSnippet };
  const editorFields = target === 'cursor' || target === 'cline' || target === 'roocode';
  const glide = target !== null && flight === target && !reduceMotion;
  const setup = target && activeTargetDef && (
    <>
      {picker}
      {modelState}
      {editorFields && !selectedMediaModel ? (
        <div className="space-y-4">
          <div className="text-sm font-medium">
            <bdi dir="ltr">{activeTargetDef.hint}</bdi>
          </div>
          <SetupField label={copy.baseUrlLabel} value={`${apiBase}/v1`} />
          <SetupField
            label={t.connect.yourWiresealKey}
            value={userApiKey}
            secret
            onChange={setUserApiKey}
          />
          <SetupField label={copy.modelLabel} value={effectiveModelId} />
        </div>
      ) : (
        <div className="min-w-0 space-y-3">
          {effectiveInstallCmd && (
            <SetupCode
              {...codeProps}
              target={target}
              title={copy.sdkInstallLabel}
              code={effectiveInstallCmd}
              install
            />
          )}
          <SetupCode
            {...codeProps}
            target={target}
            title={selectedMediaModel ? `POST ${selectedMediaModel.endpoint}` : effectiveTargetHint}
            code={snippet}
          />
          {!selectedMediaModel && (target === 'codex' || target === 'opencode') && (
            <SetupCode
              {...codeProps}
              target={target}
              title="Terminal"
              code={`export WIRESEAL_API_KEY="${snippetApiKey}"\n${target === 'codex' ? 'codex' : `opencode --model "wireseal/${effectiveModelId}"`}`}
            />
          )}
          {target === 'opencode' && !selectedMediaModel && (
            <Link
              prefetch={false}
              href="/guides/free-opencode-api"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-xs font-medium text-foreground transition-colors hover:border-verified/55 hover:text-verified instrument-press"
            >
              <span>OpenCode v2 · opencode.json</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          )}
          {isSdkTarget && (
            <MinimalDisclosure
              compact
              className="group text-xs"
              summaryClassName="flex min-h-10 cursor-pointer list-none items-center gap-1 font-medium"
              title={<>{strings.advanced}</>}
            >
              <SetupCode
                {...codeProps}
                target={selectedMediaModel ? 'curl' : target}
                title={selectedMediaModel ? 'cURL' : strings.advanced}
                code={buildCodeSnippet({
                  ...snippetOptions,
                  target: selectedMediaModel ? 'curl' : target,
                  advancedSdk: true,
                })}
              />
            </MinimalDisclosure>
          )}
        </div>
      )}
      {routing}
      {editorFields && !userApiKey && !primaryProviderId && (
        <Link
          href={localizePath(keysHandoffHref, locale)}
          className="inline-flex min-h-9 items-center gap-2 text-xs font-medium text-verified hover:underline"
        >
          <KeyRound className="size-3.5" />
          <StripActionLabel short={t.common.getKey}>{t.home.getApiKey}</StripActionLabel>
        </Link>
      )}
      {(directOAuth || primaryProviderId) && (
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {directOAuth && (
            <a
              href={`${directOAuth.startPath.split('?')[0]}?${modelQuery}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <span>
                {copy.connectFreeOneClick} ({directOAuth.providerName})
              </span>
            </a>
          )}
          {primaryProviderId && (
            <Link
              href={localizePath(keysHandoffHref, locale)}
              data-connect-keys-handoff="true"
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors instrument-press',
                directOAuth
                  ? 'border-border-strong bg-surface text-foreground hover:border-verified/60 hover:text-verified'
                  : 'border-verified-border bg-verified-bg text-verified hover:opacity-90',
              )}
            >
              <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{copy.connectInKeys(formatProviderShort(primaryProviderId))}</span>
              <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>
      )}
      <div className="text-xs leading-relaxed text-muted-foreground">{copy.modelsReadyNote}</div>
      {/* Unobtrusive 1-Line Collapsible Failover Reference */}
      <MinimalDisclosure
        compact
        data-failover-clarity="true"
        className="group text-xs"
        summaryClassName="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        title={
          <>
            <span>{t.extras.connect.failoverModes}</span>
          </>
        }
      >
        <div className="mt-2.5 grid gap-2.5">
          <div className="rounded-xl border border-border bg-surface p-3 text-xs">
            <div dir="ltr" className="font-mono text-[11px] font-semibold text-verified">
              wireseal/never-stop
            </div>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              {t.extras.connect.neverStopDesc}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-surface p-3 text-xs">
            <div dir="ltr" className="font-mono text-[11px] font-semibold text-foreground">
              &lt;model&gt;:never-stop
            </div>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              {t.extras.connect.peerFailoverDesc}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-surface p-3 text-xs">
            <div dir="ltr" className="font-mono text-[11px] font-semibold text-foreground">
              wireseal/combo/&lt;slug&gt;
            </div>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              Custom ordered chain of up to 8 models configured in{' '}
              <Link
                href={localizePath('/keys', locale)}
                className="text-foreground underline underline-offset-4"
              >
                /keys
              </Link>
              .
            </p>
          </div>
        </div>
      </MinimalDisclosure>
    </>
  );

  return (
    <LayoutGroup id="connect-app-studio">
      <div className={workspaceLayout}>
        <WorkspaceHeaderStrip title={t.connect.title} seed={studioSeed(effectiveModelId, target)}>
          <button
            type="button"
            onClick={openSelectedKeyModal}
            aria-label={t.home.getApiKey}
            className={workspaceAction}
          >
            <KeyRound className="hidden size-3.5 shrink-0 sm:block" />
            <StripActionLabel short={t.common.getKey}>{t.home.getApiKey}</StripActionLabel>
          </button>
        </WorkspaceHeaderStrip>
        <div className="flex w-full min-w-0 flex-col gap-2.5 md:flex-row">
          <BaseUrlPill label={copy.baseUrlLabel} value={`${apiBase}/v1`} />
          <div className="min-w-0 md:w-[20rem]">{target ? pickerButton : picker}</div>
        </div>

        <div className="flex h-11 items-center gap-3 rounded-xl border border-border bg-inset px-4 text-muted-foreground focus-within:border-border-strong">
          <Search className="size-4 shrink-0" />
          <input
            type="search"
            autoComplete="off"
            placeholder={strings.find}
            aria-label={strings.find}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>

        <section aria-label={copy.directSectionTitle} className="space-y-6">
          {apps.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <AnimatePresence initial={false} mode="popLayout">
                {apps.map(tile)}
              </AnimatePresence>
              {!term && (
                <button
                  type="button"
                  className={tileClass}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setMoreOpen(true);
                    setPanel(null);
                  }}
                >
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-dashed border-border-strong text-muted-foreground">
                    <Ellipsis className="size-5" />
                  </span>
                  <span>{strings.more}</span>
                </button>
              )}
            </div>
          )}
          {sdks.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-secondary-foreground">{strings.sdk}</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <AnimatePresence initial={false} mode="popLayout">
                  {sdks.map(tile)}
                </AnimatePresence>
              </div>
            </div>
          )}
          <AnimatePresence initial={false}>
            {!apps.length && !sdks.length && (
              <motion.div
                {...fadeMotion(reduceMotion)}
                role="status"
                className="flex items-center justify-center gap-3 py-10 text-sm text-muted-foreground"
              >
                {strings.empty}
                <button
                  type="button"
                  className="cursor-pointer text-foreground underline instrument-press"
                  onClick={() => setQuery('')}
                >
                  {t.common.reset}
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <AnimatePresence>
          {(activeTargetDef || moreOpen) && (
            <SetupSheet
              key="studio-setup"
              title={activeTargetDef?.label ?? strings.more}
              glide={glide}
              icon={
                activeTargetDef ? <AppMark app={activeTargetDef} glide={glide} /> : <Ellipsis />
              }
              onClose={closeSheet}
              pickerOpen={pickerOpen}
              onDismissPicker={() => setPickerOpen(false)}
            >
              {moreOpen ? (
                <div className="grid grid-cols-2 gap-3">{MORE_TARGETS.map(tile)}</div>
              ) : (
                setup
              )}
            </SetupSheet>
          )}
        </AnimatePresence>

        <div className="divide-y divide-border border-y border-border">
          {(['mcp', 'tester'] as const).map((id) => (
            <section key={id}>
              <button
                type="button"
                aria-expanded={panel === id}
                aria-controls={`connect-${id}`}
                onClick={() => setPanel(panel === id ? null : id)}
                className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-1 text-start text-sm font-medium text-foreground"
              >
                {id === 'mcp' ? <ClientIcon client="mcp" /> : <Play className="size-5" />}
                {id === 'mcp' ? t.connect.mcpTab : t.connect.testOwnKey}
                <Plus
                  className={cn(
                    'ms-auto size-5 text-muted-foreground transition-transform motion-reduce:transition-none',
                    panel === id && 'rotate-45',
                  )}
                />
              </button>
              <div id={`connect-${id}`}>
                <AnimatePresence initial={false}>
                  {panel === id && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: reduceMotion ? 0 : 0.2, ease: EASE_DRAWER }}
                      className="overflow-hidden"
                    >
                      {id === 'mcp' ? (
                        <McpConnectShowcase
                          apiBase={apiBase}
                          apiKey={snippetApiKey}
                          hasMintedKey={Boolean(lastMintedKey)}
                          zdrOnly={zdrEnforcedInSnippet}
                          onOpenKeyModal={openSelectedKeyModal}
                        />
                      ) : (
                        <div className="space-y-3 pb-6">
                          <p className="text-xs text-muted-foreground">
                            {t.connect.testOwnKeyDesc}
                          </p>
                          {modelState}
                          {routing}
                          <form onSubmit={handleRunDirectGatewayTest} className="space-y-4 pt-5">
                            {selectedMediaModel && (
                              <div
                                data-connect-nonchat-smoke-note="true"
                                className="rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs text-secondary-foreground"
                              >
                                <strong className="font-semibold text-foreground">
                                  {t.extras.connect.smokeTestLabel}
                                </strong>{' '}
                                {formatMessage(t.extras.connect.mediaTest, {
                                  model: `\u2066${selectedMediaModel.id}\u2069`,
                                  endpoint: `\u2066POST ${selectedMediaModel.endpoint}\u2069`,
                                  testModel: zdrEnforcedInSnippet ? 'wireseal/never-stop:zdr' : 'wireseal/never-stop',
                                })}
                              </div>
                            )}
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
                                  aria-invalid={providerKeyMistake}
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

                            {providerKeyMistake && (
                              <p role="alert" className="text-xs text-degraded">{t.chat.providerKeyWarning}</p>
                            )}
                            <div className="flex flex-wrap items-center gap-3">
                              <input
                                type="text"
                                value={testPrompt}
                                onChange={(e) => setTestPrompt(e.target.value)}
                                aria-label={copy.promptPlaceholder}
                                placeholder={copy.promptPlaceholder}
                                className="h-9 min-w-52 flex-1 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={testingCall || providerKeyMistake || !userApiKey.trim()}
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
                                  initial={
                                    reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                                  }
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
                                      : {
                                          height: 0,
                                          opacity: 0,
                                          transition: { duration: 0.16, ease: EASE_OUT },
                                        }
                                  }
                                  className="overflow-hidden"
                                >
                                  <div className="space-y-3 border-t border-dashed border-border pt-4 text-xs">
                                    <div role="status" className="flex flex-wrap items-center justify-between gap-2">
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

                                      {testResult.verifiedReceipt ? (
                                        <span dir="ltr" className="inline-flex items-center gap-1 font-mono text-[11px] text-verified">
                                          <WiresealLogo size={24} verifiedPulse />
                                          {copy.verifiedLabel} ({testResult.verifiedReceipt.webCryptoMs}ms)
                                        </span>
                                      ) : testResult.ok && testResult.headers.receiptId ? (
                                        <span className="text-degraded">{t.workspace.lookupError}</span>
                                      ) : null}
                                    </div>

                                    {testResult.replyText && (
                                      <div className="rounded-lg border border-border bg-inset p-3.5 font-mono text-xs text-foreground">
                                        {testResult.replyText}
                                      </div>
                                    )}

                                    {testResult.errorText && (
                                      <div role="alert" className="border-s-2 border-failed ps-3 text-xs text-failed">
                                        {testResult.errorText}
                                      </div>
                                    )}

                                    <div className="text-xs">
                                      <button
                                        type="button"
                                        aria-expanded={headersOpen}
                                        onClick={() => setHeadersOpen((prev) => !prev)}
                                        className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground instrument-press"
                                      >
                                        <span>{copy.responseHeaders}</span>
                                        <ChevronDown
                                          aria-hidden="true"
                                          className={cn(
                                            'size-3 shrink-0 motion-reduce:transition-none',
                                            !reduceMotion && 'transition-transform duration-200',
                                          )}
                                          style={{
                                            transform: headersOpen
                                              ? 'rotate(180deg)'
                                              : 'rotate(0deg)',
                                          }}
                                        />
                                      </button>

                                      <AnimatePresence initial={false}>
                                        {headersOpen && (
                                          <motion.div
                                            key="connect-response-headers"
                                            initial={
                                              reduceMotion
                                                ? { opacity: 0 }
                                                : { height: 0, opacity: 0 }
                                            }
                                            animate={
                                              reduceMotion
                                                ? { opacity: 1, transition: { duration: 0.01 } }
                                                : {
                                                    height: 'auto',
                                                    opacity: 1,
                                                    transition: {
                                                      duration: 0.2,
                                                      ease: EASE_DRAWER,
                                                    },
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
                                                    ? truncateMiddle(
                                                        testResult.headers.signature,
                                                        16,
                                                        10,
                                                      )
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
                                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-verified hover:underline underline-offset-4 instrument-press"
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
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </section>
          ))}
        </div>
      </div>
    </LayoutGroup>
  );
}

function AppMark({ app, glide }: { app: TargetDef; glide: boolean }) {
  const { id } = app;
  const present = useIsPresent();
  return (
    <motion.span
      layoutId={glide && present ? `app-${id}` : undefined}
      transition={SPRING_CONTROL}
      className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-foreground shadow-[0_1px_3px_#0001]"
    >
      <ClientIcon client={app.icon} size={24} />
    </motion.span>
  );
}

function SetupSheet({
  title,
  glide,
  icon,
  children,
  onClose,
  pickerOpen,
  onDismissPicker,
}: {
  title: string;
  glide: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
  onClose: () => void;
  pickerOpen: boolean;
  onDismissPicker: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const sheet = React.useRef<HTMLDivElement>(null);
  const mark = React.useRef<HTMLSpanElement>(null);
  const scroll = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [title]);
  const initialGlide = React.useRef(glide);
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const slideOut = () => {
    const style = getComputedStyle(sheet.current!);
    return {
      transform: [
        'translate(0%, 0%)',
        `translate(${style.getPropertyValue('--sheet-x')}, ${style.getPropertyValue('--sheet-y')})`,
      ],
    };
  };

  React.useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    if (!node.open) node.showModal();
    // A native dialog becomes measurable only in the top layer. Share the same
    // spring for both transforms so the moving sheet never displaces the icon.
    const frame = sheet.current;
    const icon = mark.current;
    if (!frame || !icon) {
      return () => {
        if (node.open) node.close();
        document.documentElement.style.overflow = previousOverflow;
      };
    }
    const rect = frame.getBoundingClientRect();
    const style = getComputedStyle(frame);
    const dx = (rect.width * parseFloat(style.getPropertyValue('--sheet-x'))) / 100;
    const dy = (rect.height * parseFloat(style.getPropertyValue('--sheet-y'))) / 100;
    const slide = (element: HTMLElement, x: number, y: number) =>
      animate(
        element,
        {
          transform: [`translate(${x}px, ${y}px)`, 'translate(0px, 0px)'],
        },
        SPRING_CONTROL,
      );
    const enter = reduced ? null : slide(frame, dx, dy);
    // Cancel only the panel's offset. The shared layoutId controls the icon's entire flight.
    const counterSlide = initialGlide.current && !reduced ? slide(icon, -dx, -dy) : null;
    return () => {
      enter?.cancel();
      counterSlide?.cancel();
      if (node.open) node.close();
      document.documentElement.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <motion.dialog
      ref={dialog}
      layoutRoot
      aria-labelledby="setup-title"
      onCancel={(event) => {
        event.preventDefault();
        if (pickerOpen) onDismissPicker();
        else onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.16, ease: EASE_OUT }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-black/45 p-0 text-foreground backdrop:bg-transparent"
    >
      <motion.div
        ref={sheet}
        initial={false}
        variants={{ slideOut }}
        exit={reduced ? { opacity: 0 } : 'slideOut'}
        transition={{ duration: reduced ? 0 : 0.18, ease: EASE_DRAWER }}
        className="absolute end-0 bottom-0 flex max-h-[92dvh] w-full flex-col [--sheet-x:0%] [--sheet-y:100%] sm:[--sheet-x:100%] sm:[--sheet-y:0%] sm:rtl:[--sheet-x:-100%] rounded-t-3xl border border-border-strong bg-surface-solid shadow-2xl sm:h-full sm:max-h-none sm:max-w-[34rem] sm:rounded-none sm:border-y-0 sm:border-e-0"
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-4 sm:px-7 sm:py-6">
          <span ref={mark} className="inline-flex shrink-0">
            {icon}
          </span>
          <h2 id="setup-title" className="flex-1 text-lg font-semibold tracking-tight">
            <AnimatePresence initial={false} mode="wait">
              <motion.bdi key={title} {...fadeMotion(reduced)}>
                {title}
              </motion.bdi>
            </AnimatePresence>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="instrument-press flex size-10 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="size-5" />
          </button>
        </div>
        <motion.div
          ref={scroll}
          layoutScroll
          className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-7 sm:py-6"
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.div key={title} {...fadeMotion(reduced, 0.18, 0.1)} className="space-y-5">
              {children}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </motion.div>
    </motion.dialog>
  );
}

function BaseUrlPill({ label, value }: { readonly label: string; readonly value: string }) {
  const { t } = useI18n();
  const { status, copy } = useClipboardFeedback(value);
  const copied = status === 'copied';
  return (
    <div
      className={cn(
        'inline-flex h-10 min-w-0 items-center gap-2 rounded-full border bg-background/80 ps-3.5 pe-1.5 backdrop-blur-md transition-colors',
        copied
          ? 'border-verified-border'
          : 'border-border-strong hover:border-foreground/45',
      )}
    >
      <button
        type="button"
        onClick={() => void copy(value)}
        aria-label={`${t.common.copy} ${label}: ${value}`}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-start"
      >
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{label}</span>
        <bdi
          dir="ltr"
          className={cn(
            'min-w-0 truncate font-mono text-xs font-medium',
            copied ? 'text-verified' : 'text-foreground',
          )}
        >
          {copied ? t.common.copied : value}
        </bdi>
      </button>
      <CopyButton
        iconOnly
        value={value}
        copiedLabel={t.common.copied}
        ariaLabel={`${t.common.copy} ${label}`}
        className="ms-auto size-8 rounded-full border-transparent text-foreground"
      />
    </div>
  );
}

function SetupField({
  label,
  value,
  secret = false,
  onChange,
}: {
  label: string;
  value: string;
  secret?: boolean;
  onChange?: (key: string) => void;
}) {
  const { t } = useI18n();
  const strings = t.workspace;
  const [visible, setVisible] = React.useState(false);
  const { status, copy } = useClipboardFeedback(value);
  const copied = status === 'copied';
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="text-xs font-medium text-secondary-foreground">{label}</div>
      <div
        className={cn(
          'flex min-h-12 items-center gap-2 rounded-xl border bg-inset ps-3 pe-1.5 transition-colors focus-within:border-border-strong',
          copied ? 'border-verified-border' : 'border-border hover:border-border-strong',
        )}
      >
        {secret ? (
          <>
            <input
              type={visible ? 'text' : 'password'}
              dir="ltr"
              aria-label={label}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
              placeholder="••••"
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(event) => onChange?.(event.target.value.trim())}
            />
            <button
              type="button"
              aria-label={visible ? strings.hide : strings.reveal}
              aria-pressed={visible}
              onClick={() => setVisible((v) => !v)}
              className="flex size-9 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground instrument-press"
            >
              {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void copy(value)}
            aria-label={`${t.common.copy} ${label}`}
            className="min-w-0 flex-1 cursor-pointer py-2 text-start font-mono text-xs break-all"
          >
            <bdi dir="ltr" className={copied ? 'text-verified' : 'text-foreground'}>
              {copied ? t.common.copied : value}
            </bdi>
          </button>
        )}
        {value && (
          <CopyButton
            iconOnly
            className="size-8"
            value={value}
            ariaLabel={`${t.common.copy} ${label}`}
            copiedLabel={t.common.copied}
          />
        )}
      </div>
    </div>
  );
}

function SetupCode({
  title,
  code,
  target,
  secret,
  zdrOnly,
  install = false,
}: {
  title: string;
  code: string;
  target: ConnectTarget;
  secret?: string | null;
  zdrOnly: boolean;
  install?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-inset">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-4 py-2">
        <bdi dir="ltr" className="truncate font-mono text-xs text-secondary-foreground">
          {title}
        </bdi>
        <CopyButton
          value={code}
          label={install ? t.common.copy : t.connect.copyCode}
          copiedLabel={t.common.copied}
          onCopied={() =>
            void trackFunnelEvent('wireseal_connect_copied', {
              target,
              kind: install ? 'install' : 'snippet',
              zdrOnly,
            })
          }
          className="h-8 rounded-full px-3"
        />
      </div>
      <pre
        dir="ltr"
        tabIndex={0}
        role="region"
        aria-label={title}
        className="overflow-x-auto p-4 font-mono text-[12px] leading-5 text-foreground"
      >
        <bdi dir="ltr">
          <HighlightedCode code={secret ? code.replaceAll(secret, '••••') : code} />
        </bdi>
      </pre>
    </div>
  );
}

export function ConnectSkeleton({ title }: { title: string }) {
  const tileGrid = (count: number) => (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-hidden="true">
      {Array.from({ length: count }, (_, n) => (
        <div
          key={n}
          className="h-24 rounded-2xl border border-border bg-surface motion-safe:animate-pulse"
        />
      ))}
    </div>
  );
  return (
    <section className={workspaceLayout}>
      <WorkspaceHeaderStrip title={title} seed={studioSeed('', null)} />
      <div className="flex min-w-0 flex-col gap-2.5 md:flex-row">
        <BaseUrlPill label="Base URL" value="https://api.wireseal.dev/v1" />
        <div
          aria-hidden="true"
          className="h-10 rounded-full border border-border bg-surface md:w-[20rem]"
        />
      </div>
      <div
        aria-hidden="true"
        className="flex h-11 items-center gap-3 rounded-xl border border-border bg-inset px-4 text-muted-foreground"
      >
        <Search className="size-4 shrink-0" />
      </div>
      <div aria-busy="true" className="space-y-6">
        {tileGrid(STUDIO_APPS.length + 1)}
        <div className="space-y-3">
          <div className="h-5 w-28 rounded bg-surface-hover" />
          {tileGrid(STUDIO_SDKS.length)}
        </div>
      </div>
      <div className="divide-y divide-border border-y border-border">
        <div className="py-7" />
        <div className="py-7" />
      </div>
    </section>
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
