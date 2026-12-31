// SPDX-License-Identifier: AGPL-3.0-only

// Only these identifiers can follow the user through key setup and back to Connect.
const CLIENTS = [
  'ts-sdk', 'ai-sdk', 'py-sdk', 'python', 'javascript', 'curl', 'cli',
  'cursor', 'claude', 'codex', 'opencode', 'windsurf', 'zed', 'continue',
  'aider', 'goose', 'crush', 'cherrystudio', 'cline', 'roocode', 'kilo',
  'openwebui', 'n8n', 'pi', 'openclaw', 'qwencode', 'nanobot', 'factorydroid',
  'raycast', 'lobechat', 'sillytavern', 'anythingllm', 'mastra', 'openai-agents', 'claude-agent',
] as const;
export type ConnectTarget = (typeof CLIENTS)[number];

const TARGET_ALIASES = new Map<string, ConnectTarget>([
  ['grok-build', 'cursor'],
  ['grokbuild', 'cursor'],
  ['grok', 'cursor'],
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

export function parseConnectClient(value: string | null | undefined): ConnectTarget | null {
  const raw = value?.trim().toLowerCase();
  if (!raw) return null;
  return TARGET_ALIASES.get(raw) ?? CLIENTS.find(id => id === raw) ?? null;
}

export function resolveConnectTarget(params: Pick<URLSearchParams, 'get'>): ConnectTarget | null {
  return parseConnectClient(params.get('client')) ?? parseConnectClient(params.get('target'));
}
