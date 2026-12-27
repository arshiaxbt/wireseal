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
import { verifyReceiptInBrowser } from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { trackFunnelEvent } from '@/lib/analytics';
import { useI18n } from '@/lib/i18n/context';
import { formatMessage, type Locale } from '@/lib/i18n';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { ClientIcon, type ClientIconKey } from './client-icons';
import { McpConnectShowcase } from './mcp-connect-showcase';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { cn, formatContextLength, formatModelMaker, truncateMiddle } from '@/lib/utils';
import { formatModelUnlockHint, formatProviderShort, getModelDirectOAuthStart, isModelOAuthAccessible } from '@/lib/catalog-utils';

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
    label: 'Python SDK',
    icon: 'python',
    hint: 'wireseal',
    installCmd: 'pip install wireseal',
  },
  { id: 'curl', label: 'cURL', icon: 'curl', hint: 'Direct HTTP REST' },
  {
    id: 'ts-sdk',
    label: '@wireseal/sdk',
    icon: 'javascript',
    hint: 'TypeScript SDK',
    installCmd: 'npm i @wireseal/sdk',
  },
  {
    id: 'ai-sdk',
    label: 'Vercel AI SDK',
    icon: 'javascript',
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
  { id: 'claude', label: 'Claude Code', icon: 'claudecode', hint: 'Anthropic /v1/messages' },
  { id: 'codex', label: 'Codex CLI', icon: 'chatgpt', hint: '~/.codex/config.toml · /v1/responses' },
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
  { id: 'factorydroid', label: 'Factory Droid', icon: 'cli', hint: '~/.factory/settings.json · BYOK' },
  { id: 'raycast', label: 'Raycast AI', icon: 'openwebui', hint: '~/.config/raycast/ai/providers.yaml' },
  { id: 'cherrystudio', label: 'Cherry Studio', icon: 'openwebui', hint: 'Desktop + MCP' },
  { id: 'lobechat', label: 'LobeChat', icon: 'openwebui', hint: 'OPENAI_PROXY_URL · LobeHub' },
  { id: 'sillytavern', label: 'SillyTavern', icon: 'openwebui', hint: 'Chat Completion · Custom OpenAI' },
  { id: 'anythingllm', label: 'AnythingLLM', icon: 'openwebui', hint: 'Generic OpenAI · Desktop & Docker' },
  { id: 'cline', label: 'Cline', icon: 'cline', hint: 'OpenAI Compatible' },
  { id: 'roocode', label: 'Roo Code', icon: 'cline', hint: 'OpenAI Compatible' },
  { id: 'kilo', label: 'Kilo Code', icon: 'kilo', hint: 'OpenAI Compatible' },
  { id: 'openwebui', label: 'OpenWebUI', icon: 'openwebui', hint: 'Connections → OpenAI API' },
  { id: 'n8n', label: 'n8n', icon: 'n8n', hint: 'OpenAI Chat Model node' },
];

const ALL_TARGETS: readonly TargetDef[] = [...CODE_CLI_TARGETS, ...IDE_APP_TARGETS];

const PRIMARY_TARGET_IDS: readonly ConnectTarget[] = [
  'py-sdk',
  'curl',
  'ts-sdk',
  'cursor',
  'claude',
  'codex',
];

const PRIMARY_TARGETS: readonly TargetDef[] = PRIMARY_TARGET_IDS.map(
  (id) => ALL_TARGETS.find((item) => item.id === id)!,
);

const MORE_TARGETS: readonly TargetDef[] = ALL_TARGETS.filter(
  (item) => !PRIMARY_TARGET_IDS.includes(item.id),
);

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
  readonly moreTargets: (count: number) => string;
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
  readonly requiresByokHeader: boolean;
  readonly modifiers: readonly ComposableSlugModifier[];
  readonly advanced: boolean;
}): string {
  const { tab, baseModelId, apiBase, apiKey, zdrHeader, requiresByokHeader, modifiers, advanced } = options;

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
  const simplePyModsLines =
    simplePyMods.length > 0 ? `\n    ${simplePyMods.join(',\n    ')},` : '';

  if (!advanced) {
    switch (tab) {
      case 'ts-sdk':
        return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${apiBase}/v1",${simpleTsModsLine}${requiresByokHeader ? '\n  headers: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },' : ''}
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

  const selectedTsMods = [...simpleTsMods];
  const selectedAiMods = [...simpleTsMods];
  const selectedPyMods = [...simplePyMods];
  const advTsDefaultMods = selectedTsMods;
  const advAiDefaultMods = selectedAiMods;
  const advPyCallMods = selectedPyMods;
  const advPyOaiMods = selectedPyMods;
  const tsByokHeadersBlock = requiresByokHeader
    ? '\n  headers: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY ?? "" },'
    : '';
  const pyByokExtraHeadersArg = requiresByokHeader
    ? '\n    extra_headers={"X-Provider-Key": process.env.UPSTREAM_FREE_KEY or ""},'
    : '';
  const tsModsLineAdv =
    advTsDefaultMods.length > 0 ? `\n  defaultModifiers: { ${advTsDefaultMods.join(', ')} },` : '';
  const aiModsLineAdv =
    advAiDefaultMods.length > 0 ? `\n  defaultModifiers: { ${advAiDefaultMods.join(', ')} },` : '';
  const pyModsBlockAdv =
    advPyCallMods.length > 0 ? `\n    ${advPyCallMods.join(',\n    ')},` : '';
  const pyOaiModsSuffix = advPyOaiMods.length > 0 ? `, ${advPyOaiMods.join(', ')}` : '';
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
  baseUrl: "${apiBase}/v1",${tsModsLineAdv}${tsByokHeadersBlock}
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
  baseURL: "${apiBase}/v1",${aiModsLineAdv}${tsByokHeadersBlock}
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
    messages=[{"role": "user", "content": "Check the latest RFC 6962 status."}],${pyModsBlockAdv}${pyByokExtraHeadersArg}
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
  const {
    target,
    media,
    modelId,
    baseModelId,
    apiBase,
    requiresByokHeader,
    zdrHeader,
    apiKey,
  } = options;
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

const { data, meta } = await client.images.generate({
  model: "${baseModelId}",
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",${tsByokHeadersLine}
});

console.log(data.data[0]?.url ?? data.data[0]?.b64_json?.slice(0, 48), meta.receiptId);`;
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

    case 'codex':
      return `# ~/.codex/config.toml (OpenAI Responses API)
model_provider = "wireseal"
model = "${modelId}"

[model_providers.wireseal]
name = "Wireseal"
base_url = "${apiBase}/v1"
env_key = "WIRESEAL_API_KEY"
wire_api = "responses"

# Terminal:
export WIRESEAL_API_KEY="${apiKey}"
codex`;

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
      ANTHROPIC_AUTH_TOKEN: "${apiKey}",${
        zdrHeader ? `\n      WIRESEAL_ZDR_ONLY: "true",` : ''
      }
    },
  },
})) {
  console.log(message);
}`;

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

    case 'roocode': {
      const rooHeaders =
        extraHeadersList.length > 0
          ? `\n# Custom Headers: { ${extraHeadersList
              .map(([k, v]) => `"${k}": "${k === 'X-Provider-Key' ? '$UPSTREAM_FREE_KEY' : v}"`)
              .join(', ')} }`
          : '';
      return `# Roo Code (VS Code) → Settings → Providers
API Provider:   OpenAI Compatible
Base URL:       ${apiBase}/v1
API Key:        ${apiKey}
Model ID:       ${modelId}${rooHeaders ? `\n${rooHeaders}` : ''}`;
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
      moreTargets: (count) => formatMessage(c.moreTargetsTemplate, { count }),
    };
  }, [t.extras.connect]);
  const reduceMotion = useReducedMotion();

  const comboParam = searchParams.get('combo')?.trim() ?? null;
  const sharedComboTemplate = React.useMemo(() => decodeComboQueryParam(comboParam), [comboParam]);

  const initialModelParam = searchParams.get('model')?.trim();
  const zdrQueryParam = searchParams.get('zdr')?.trim().toLowerCase();
  const urlRequestsZdr =
    zdrQueryParam === '1' ||
    zdrQueryParam === 'true' ||
    Boolean(initialModelParam?.endsWith(':zdr'));

  const defaultModelId = React.useMemo(() => {
    if (sharedComboTemplate) {
      return `${COMBO_MODEL_PREFIX}${sharedComboTemplate.slug}`;
    }
    if (initialModelParam) {
      const normalized = initialModelParam.endsWith(':zdr')
        ? initialModelParam.slice(0, -':zdr'.length).trim()
        : initialModelParam;
      const matched = directory.models.find((m) => m.model.id === normalized);
      if (matched) return matched.model.id;
      const matchedMedia = MEDIA_MODELS.find((m) => m.id === normalized);
      if (matchedMedia) return matchedMedia.id;
      const matchedAlias = directory.aliases.find((a) => a.id === normalized);
      if (matchedAlias) return matchedAlias.id;
      const matchedMediaAlias = MEDIA_SEMANTIC_ALIASES.find((a) => a.id === normalized);
      if (matchedMediaAlias) return matchedMediaAlias.id;
      if (normalized.startsWith(COMBO_MODEL_PREFIX)) return normalized;
      if (normalized.includes(',')) {
        const segments = normalized
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean);
        if (segments.length >= 2) {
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

  const [selectedModelId, setSelectedModelId] = React.useState<string>(defaultModelId);
  const [target, setTarget] = React.useState<ConnectTarget>('py-sdk');
  const [moreTargetsOpen, setMoreTargetsOpen] = React.useState(false);
  const moreTargetsRef = React.useRef<HTMLDivElement | null>(null);
  const [zdrHeaderEnabled, setZdrHeaderEnabled] = React.useState<boolean>(
    Boolean(sharedComboTemplate?.zdrOnly || urlRequestsZdr || zdrOnly),
  );
  const [activeModifiers, setActiveModifiers] = React.useState<readonly ComposableSlugModifier[]>(
    () => (sharedComboTemplate?.zdrOnly || urlRequestsZdr || zdrOnly ? [':zdr'] : []),
  );
  const [zdrOnlineConflict, setZdrOnlineConflict] = React.useState(false);
  const [optionsOpen, setOptionsOpen] = React.useState(false);

  React.useEffect(() => {
    if (urlRequestsZdr) {
      setZdrOnly(true);
      setZdrHeaderEnabled(true);
      setActiveModifiers((prev) =>
        COMPOSABLE_MODIFIER_ORDER.filter(
          (item) => item !== ':online' && (item === ':zdr' || prev.includes(item)),
        ),
      );
    }
  }, [setZdrOnly, urlRequestsZdr]);

  React.useEffect(() => {
    if (!sharedComboTemplate) {
      setZdrHeaderEnabled(zdrOnly);
      setActiveModifiers((prev) =>
        zdrOnly
          ? COMPOSABLE_MODIFIER_ORDER.filter(
              (item) => item !== ':online' && (item === ':zdr' || prev.includes(item)),
            )
          : prev.filter((item) => item !== ':zdr'),
      );
    }
  }, [sharedComboTemplate, zdrOnly]);

  const updateZdrState = React.useCallback(
    (next: boolean) => {
      setZdrHeaderEnabled(next);
      setZdrOnly(next);
      if (next) {
        setActiveModifiers((prev) => {
          if (prev.includes(':online')) {
            setZdrOnlineConflict(true);
          } else {
            setZdrOnlineConflict(false);
          }
          return COMPOSABLE_MODIFIER_ORDER.filter(
            (item) => item !== ':online' && (item === ':zdr' || prev.includes(item)),
          );
        });
      } else {
        setZdrOnlineConflict(false);
        setActiveModifiers((prev) => prev.filter((item) => item !== ':zdr'));
      }
    },
    [setZdrOnly],
  );

  const toggleModifier = React.useCallback(
    (mod: ComposableSlugModifier) => {
      const zdrActive = zdrHeaderEnabled || activeModifiers.includes(':zdr');
      if (mod === ':online' && zdrActive && !activeModifiers.includes(':online')) {
        setZdrOnlineConflict(true);
        return;
      }
      if (mod === ':zdr') {
        updateZdrState(!zdrActive);
        return;
      }
      setZdrOnlineConflict(false);
      setActiveModifiers((prev) =>
        prev.includes(mod)
          ? prev.filter((item) => item !== mod)
          : COMPOSABLE_MODIFIER_ORDER.filter((item) => item === mod || prev.includes(item)),
      );
    },
    [activeModifiers, updateZdrState, zdrHeaderEnabled],
  );

  const handleTargetChange = React.useCallback(
    (next: ConnectTarget) => {
      setMoreTargetsOpen(false);
      if (next === target) return;
      setTarget(next);
    },
    [target],
  );

  React.useEffect(() => {
    if (!moreTargetsOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (moreTargetsRef.current && !moreTargetsRef.current.contains(e.target as Node)) {
        setMoreTargetsOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMoreTargetsOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreTargetsOpen]);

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
  const [showAdvancedSdk, setShowAdvancedSdk] = React.useState(false);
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
  const selectedCombo = userCombos.find((c) => `${COMBO_MODEL_PREFIX}${c.slug}` === selectedModelId);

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
  }, [directory.models, offlineProviderSet, selectedAvailability, selectedEntry, selectedMediaModel]);

  const activeTargetDef = ALL_TARGETS.find((item) => item.id === target) ?? CODE_CLI_TARGETS[0]!;
  const activeOverflowTarget = MORE_TARGETS.find((item) => item.id === target) ?? null;
  const totalCatalogCount =
    directory.models.length > 0 ? directory.models.length + MEDIA_MODELS.length : modelCount;
  const apiBase = apiBaseUrl;
  const snippetApiKey = lastMintedKey || 'wsl_live_YOUR_API_KEY';
  const zdrEnforcedInSnippet = zdrHeaderEnabled || activeModifiers.includes(':zdr');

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
        !offlineProviderSet.has(r.provider) &&
        (!zdrEnforcedInSnippet || r.privacyPolicy === 'zdr'),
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
      if (zdrMediaProvider) return zdrMediaProvider;
    }
    return unlockHint?.primaryProvider ?? selectedMediaModel?.routes[0]?.provider ?? null;
  }, [directOAuth, offlineProviderSet, selectedEntry, selectedMediaModel, unlockHint, zdrEnforcedInSnippet]);

  const effectiveModifiers = React.useMemo(() => {
    const filtered = activeModifiers.filter((mod) => {
      if (selectedModelId.endsWith(mod)) return false;
      if (mod === ':never-stop' && selectedModelId === 'wireseal/never-stop') return false;
      if (mod === ':online' && zdrEnforcedInSnippet) return false;
      return true;
    });
    if (zdrEnforcedInSnippet && !filtered.includes(':zdr') && !selectedModelId.endsWith(':zdr')) {
      return [':zdr' as const, ...filtered];
    }
    return filtered;
  }, [activeModifiers, selectedModelId, zdrEnforcedInSnippet]);
  const effectiveModelId = `${selectedModelId}${effectiveModifiers.join('')}`;
  const snippet = buildCodeSnippet({
    target,
    modelId: effectiveModelId,
    baseModelId: selectedModelId,
    mediaModel: selectedMediaModel,
    apiBase,
    requiresByokHeader,
    zdrHeader: zdrEnforcedInSnippet,
    modifiers: effectiveModifiers,
    apiKey: snippetApiKey,
    advancedSdk: showAdvancedSdk,
  });
  const isSdkTarget = target === 'ts-sdk' || target === 'ai-sdk' || target === 'py-sdk';
  const usesCoreSdkFallback = target === 'ai-sdk' && snippet.includes('from "@wireseal/sdk"');
  const effectiveInstallCmd = usesCoreSdkFallback
    ? 'npm i @wireseal/sdk'
    : activeTargetDef.installCmd ?? null;
  const effectiveTargetHint =
    target === 'curl' && selectedMediaModel
      ? `POST ${selectedMediaModel.endpoint}`
      : usesCoreSdkFallback
        ? '@wireseal/sdk'
        : activeTargetDef.hint;

  const keysHandoffHref = primaryProviderId
    ? `/keys?provider=${encodeURIComponent(primaryProviderId)}&model=${encodeURIComponent(selectedModelId)}${zdrEnforcedInSnippet ? '&zdr=1' : ''}`
    : zdrEnforcedInSnippet
      ? '/keys?zdr=1'
      : '/keys';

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

      const res = await fetch(`${apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify({
          model: smokeModelId,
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
    <div className="mx-auto w-full max-w-[1360px] space-y-7 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      {/* Signature OpticalSilkCanvas Precision Strip Hero (matches /models & /keys) */}
      <header className="relative overflow-hidden rounded-2xl border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <OpticalSilkCanvas seed={3.1} className="absolute inset-0 block h-full w-full" />
        <div className="relative z-10 flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
          <div className="min-w-0 space-y-1">
            <h1 className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[26px]">
              {t.connect.title}
            </h1>
            <p className="text-xs text-muted-foreground">
              {t.connect.subtitlePrefix}{' '}
              <span dir="ltr" className="inline-block font-mono font-medium text-foreground">
                {selectedEntry?.model.name ??
                  selectedMediaModel?.name ??
                  selectedCombo?.name ??
                  selectedAlias?.id ??
                  selectedMediaAlias?.id ??
                  effectiveModelId}
              </span>
              {selectedMediaModel && (
                <span
                  dir="ltr"
                  className="ms-2 inline-block rounded border border-border bg-background/55 px-1.5 py-0.5 font-mono text-[10.5px] text-verified backdrop-blur-md"
                >
                  POST {selectedMediaModel.endpoint}
                </span>
              )}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <div
              dir="ltr"
              className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border-strong bg-background/55 py-0.5 ps-3 pe-1.5 backdrop-blur-md"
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

            {!lastMintedKey && (
              <button
                type="button"
                onClick={() =>
                  openKeyModal(
                    selectedEntry?.model.id ??
                      selectedMediaModel?.id ??
                      selectedAlias?.targetModelId,
                  )
                }
                className="cta-glint inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>{t.common.getFreeKey}</span>
              </button>
            )}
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
                {selectedEntry?.model.name ?? selectedMediaModel?.name ?? selectedModelId} is currently offline / pruned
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

      {/* Section 1: Direct API, SDKs & Coding IDEs (Leads before MCP Showcase) */}
      <section aria-label={copy.directSectionTitle} className="space-y-4">
        {/* Clean Single-Row Model & Modifiers Control Bar */}
        <div
          ref={pickerRef}
          className={cn(
            'relative z-30 space-y-2.5',
            pickerOpen && 'z-40',
          )}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Searchable Model Dropdown Trigger */}
            <div className="flex min-w-0 flex-1 items-center gap-3 sm:max-w-md">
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
                      selectedAvailability && !selectedAvailability.liveAvailable
                        ? 'bg-failed'
                        : 'bg-verified',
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
                      : selectedMediaModel
                        ? `${selectedMediaModel.modality} · ${selectedMediaModel.endpoint}`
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

            {/* Clean Modifiers Toggle */}
            <div className="flex items-center">
              <button
                type="button"
                aria-expanded={optionsOpen}
                onClick={() => setOptionsOpen((prev) => !prev)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors instrument-press',
                  optionsOpen || activeModifiers.length > 0 || zdrEnforcedInSnippet
                    ? 'border-verified-border bg-verified-bg text-verified'
                    : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                <span>
                  {effectiveModifiers.length > 0
                    ? `${copy.routingOptions} (${effectiveModifiers.length})`
                    : copy.routingOptions}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3 shrink-0 transition-transform duration-150',
                    optionsOpen && 'rotate-180',
                  )}
                />
              </button>
            </div>
          </div>

          {/* Clean Toggle Chips Strip (Zero Prose Essays, Zero Nested JSON Drawer) */}
          <AnimatePresence initial={false}>
            {optionsOpen && (
              <motion.div
                key="connect-routing-modifiers"
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={{
                  height: 'auto',
                  opacity: 1,
                  transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.06 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.12, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <div
                  dir="ltr"
                  role="group"
                  aria-label={t.connect.slugModifiersTitle}
                  className="flex flex-wrap items-center gap-1.5 pt-1 text-[11.5px]"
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
                      onClick={() => {
                        updateZdrState(false);
                        setActiveModifiers([]);
                      }}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      {t.connect.defaultModifier}
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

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
                className="absolute start-0 top-[calc(100%+4px)] z-40 w-full max-w-xl origin-top-left overflow-hidden rounded-2xl border border-border-strong bg-surface-solid shadow-2xl rtl:origin-top-right"
              >
                <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 focus-within:ring-2 focus-within:ring-inset focus-within:ring-foreground/50">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    ref={pickerInputRef}
                    type="text"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    aria-label="Filter models or providers"
                    placeholder={copy.searchPlaceholder(totalCatalogCount)}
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
                                setPickerOpen(false);
                                setPickerQuery('');
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start hover:bg-surface-hover',
                                selectedModelId === alias.id && 'bg-surface-hover text-foreground',
                              )}
                            >
                              <span dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                                {alias.id}
                              </span>
                              <span dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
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
                                  setPickerOpen(false);
                                  setPickerQuery('');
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
                                  <div dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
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

        {/* Single-Row Top 6 Targets + More (13) Dropdown */}
        <LayoutGroup id="connect-target-tabs">
          <div ref={moreTargetsRef} className="relative flex flex-wrap items-center gap-1.5">
            <div
              role="tablist"
              aria-label="Client language or IDE"
              className="flex flex-wrap items-center gap-1.5"
            >
              {PRIMARY_TARGETS.map((tab) => {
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
                        className="pointer-events-none absolute -inset-px z-0 rounded-lg border border-verified/60 bg-verified/10"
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
            </div>

            <button
              type="button"
              aria-expanded={moreTargetsOpen}
              aria-haspopup="menu"
              onClick={() => setMoreTargetsOpen((prev) => !prev)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors instrument-press',
                activeOverflowTarget
                  ? 'border-verified/60 bg-verified/10 text-foreground'
                  : moreTargetsOpen
                    ? 'border-border-strong bg-surface text-foreground'
                    : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              {activeOverflowTarget && (
                <ClientIcon
                  client={activeOverflowTarget.icon}
                  size={14}
                  className="text-verified"
                />
              )}
              <span dir="auto">
                {activeOverflowTarget
                  ? `${activeOverflowTarget.label} · ${copy.moreTargets(MORE_TARGETS.length)}`
                  : copy.moreTargets(MORE_TARGETS.length)}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  moreTargetsOpen && 'rotate-180',
                )}
              />
            </button>

            {moreTargetsOpen && (
              <div
                role="menu"
                aria-label={copy.moreTargets(MORE_TARGETS.length)}
                className="panel-enter absolute start-0 top-[calc(100%+6px)] z-40 grid max-h-80 w-72 max-w-[calc(100vw-2.5rem)] grid-cols-1 gap-0.5 overflow-y-auto rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl sm:w-96 sm:grid-cols-2"
              >
                {MORE_TARGETS.map((item) => {
                  const active = target === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => handleTargetChange(item.id)}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs font-medium transition-colors',
                        active
                          ? 'bg-verified-bg/70 text-verified'
                          : 'text-secondary-foreground hover:bg-surface-hover hover:text-foreground',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ClientIcon client={item.icon} size={14} className="shrink-0" />
                        <span dir="ltr" className="truncate">
                          {item.label}
                        </span>
                      </span>
                      {active && <Check className="size-3.5 shrink-0 text-verified" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </LayoutGroup>

        {/* Clean Syntax-Highlighted Code Surface */}
        <div className="overflow-hidden rounded-xl border border-border bg-inset">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface-solid/60 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <ClientIcon client={activeTargetDef.icon} size={14} className="text-foreground" />
              <span dir="ltr" className="font-semibold text-foreground">
                {activeTargetDef.label}
              </span>
              <span dir="ltr" className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
                · {effectiveTargetHint}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isSdkTarget && !selectedMediaModel && (
                <button
                  type="button"
                  aria-pressed={showAdvancedSdk}
                  onClick={() => setShowAdvancedSdk((prev) => !prev)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors instrument-press',
                    showAdvancedSdk
                      ? 'border-border-strong bg-surface text-foreground'
                      : 'border-border text-muted-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  {showAdvancedSdk ? 'Simple' : 'Advanced'}
                </button>
              )}

              <CopyButton
                value={snippet}
                label={t.connect.copyCode}
                copiedLabel={t.common.copied}
                onCopied={() =>
                  void trackFunnelEvent('wireseal_connect_copied', {
                    target,
                    kind: 'snippet',
                    zdrOnly: zdrEnforcedInSnippet,
                  })
                }
                className="h-7 rounded-full border-transparent bg-primary px-3 text-primary-foreground hover:border-transparent hover:bg-primary hover:text-primary-foreground hover:opacity-90"
              />
            </div>
          </div>

          {effectiveInstallCmd && (
            <div
              dir="ltr"
              className="flex items-center justify-between gap-2 border-b border-border/70 bg-background/40 px-4 py-1.5 font-mono text-[11px]"
            >
              <code className="truncate text-foreground">$ {effectiveInstallCmd}</code>
              <CopyButton
                value={effectiveInstallCmd}
                label={t.common.copy}
                copiedLabel={t.common.copied}
                onCopied={() =>
                  void trackFunnelEvent('wireseal_connect_copied', {
                    target,
                    kind: 'install',
                  })
                }
                className="h-6 shrink-0 rounded-full border-border bg-surface px-2.5 text-[10.5px]"
              />
            </div>
          )}

          <div className="relative overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.pre
                key={`${target}:${effectiveModelId}:${zdrEnforcedInSnippet ? 'zdr' : 'any'}`}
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
              onClick={() => setZdrOnlineConflict(false)}
              className="cursor-pointer text-[11px] font-medium text-foreground underline underline-offset-4"
            >
              {t.common.close}
            </button>
          </div>
        )}

        {(directOAuth || primaryProviderId) && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {directOAuth && (
              <a
                href={`${directOAuth.startPath}${zdrEnforcedInSnippet ? '&zdr=1' : ''}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
              >
                <span>
                  {copy.connectFreeOneClick} ({directOAuth.providerName})
                </span>
              </a>
            )}
            {primaryProviderId && (
              <Link
                href={keysHandoffHref}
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
      </section>

      {/* Unobtrusive 1-Line Collapsible Failover Reference */}
      <details
        data-failover-clarity="true"
        className="group text-xs"
      >
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
          <span>{t.extras.connect.failoverModes}</span>
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 shrink-0 transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="mt-2.5 grid gap-2.5 md:grid-cols-3">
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
              <Link href="/keys" className="text-foreground underline underline-offset-4">
                /keys
              </Link>
              .
            </p>
          </div>
        </div>
      </details>

      {/* Section 2: Wireseal MCP Server Showcase (follows Direct API & SDKs) */}
      <McpConnectShowcase
        apiBase={apiBase}
        apiKey={snippetApiKey}
        hasMintedKey={Boolean(lastMintedKey)}
        zdrOnly={zdrEnforcedInSnippet}
        onOpenKeyModal={() =>
          openKeyModal(
            selectedEntry?.model.id ?? selectedMediaModel?.id ?? selectedAlias?.targetModelId,
          )
        }
      />

      {/* Section 3: Quiet Collapsible "Chat Key Smoke Test" Drawer */}
      <section className="border-t border-border pt-5">
        <button
          type="button"
          onClick={() => setTesterOpen((prev) => !prev)}
          aria-expanded={testerOpen}
          className="flex w-full cursor-pointer items-center justify-between gap-3 py-1 text-start transition-colors"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{t.connect.testOwnKey}</span>
              <code
                dir="ltr"
                className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
              >
                POST /v1/chat/completions
              </code>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t.connect.testOwnKeyDesc}
              {selectedMediaModel
                ? ` (Smoke-tests your wsl_live_ key via POST /v1/chat/completions; ${selectedMediaModel.id} itself uses POST ${selectedMediaModel.endpoint}.)`
                : ''}
            </p>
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
                {selectedMediaModel && (
                  <div
                    data-connect-nonchat-smoke-note="true"
                    className="rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs text-secondary-foreground"
                  >
                    <strong className="font-semibold text-foreground">
                      {t.extras.connect.smokeTestLabel}
                    </strong>{' '}
                    Selected model{' '}
                    <code dir="ltr" className="font-mono text-foreground">
                      {selectedMediaModel.id}
                    </code>{' '}
                    uses{' '}
                    <code dir="ltr" className="font-mono text-verified">
                      POST {selectedMediaModel.endpoint}
                    </code>
                    . Running this test validates your <code dir="ltr" className="font-mono">wsl_live_</code>{' '}
                    key against <code dir="ltr" className="font-mono">/v1/chat/completions</code> via{' '}
                    <code dir="ltr" className="font-mono">
                      {zdrEnforcedInSnippet ? 'wireseal/never-stop:zdr' : 'wireseal/never-stop'}
                    </code>
                    .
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
                    {testingCall
                      ? t.connect.callingGateway
                      : selectedMediaModel
                        ? 'Chat Key Smoke Test (/v1/chat/completions)'
                        : t.connect.runDirectCall}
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
