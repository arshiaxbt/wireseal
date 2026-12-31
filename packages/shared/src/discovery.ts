// SPDX-License-Identifier: Apache-2.0
import { EXHAUSTED_PROVIDER_KINDS } from './header-constants.js';
import { MEDIA_MODELS, DECISION_MODELS } from './media-models.js';
import { ALL_MODELS, MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR, PROVIDER_LIST } from './models.js';

export const GATEWAY_VERSION = '8.0.0';
export const MCP_PROTOCOL = '2025-03-26';
export const MCP_STATELESS_PROTOCOL = '2026-07-28';
export const MCP_SUPPORTED_PROTOCOLS = [
  '2026-07-28',
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
] as const;
export const PORTAL_SIGN_IN = 'Sign in with GitHub, Google, or Email (magic links). X can be linked as a secondary method inside /account.';

// The docs MCP server can link to web guides without importing the portal.
// Contract tests check this ordered index against the actual guide pages.
export const GUIDE_SLUGS = [
  'free-claude-code-api',
  'free-cursor-api',
  'free-cline-opencode-api',
  'zero-data-retention-free-llm-api',
  'free-cline-roo-code-api',
  'free-opencode-api',
  'verify-ai-model-authenticity-ed25519',
  'free-aider-api',
  'free-codex-cli-api',
  'free-windsurf-api',
  'free-continue-dev-api',
  'free-open-webui-api',
  'free-librechat-api',
  'free-vercel-ai-sdk-api',
  'free-langchain-api',
  'fix-openai-429-insufficient-quota-free',
  'openrouter-50-requests-per-day-limit',
  'openrouter-alternatives-free',
  'cloudflare-workers-ai-gateway-9-bugs-postmortem',
  'free-goose-api',
  'free-crush-api',
  'free-cherry-studio-api',
  'free-openclaw-api',
  'free-pi-agent-api',
  'free-qwen-code-api',
  'free-raycast-ai-api',
  'free-factory-droid-api',
  'free-lobechat-api',
  'free-sillytavern-api',
  'free-anythingllm-api',
  'free-mastra-api',
  'free-openai-claude-agent-sdk-api',
  'deploy-on-railway',
  'claude-code-gateway',
  'litellm-to-wireseal',
  'helicone-to-wireseal',
] as const;

export const CATALOG = {
  models: ALL_MODELS.length + MEDIA_MODELS.length,
  llms: ALL_MODELS.length,
  media: MEDIA_MODELS.length,
  decisions: DECISION_MODELS.length,
  providers: PROVIDER_LIST.length,
  providerIds: PROVIDER_LIST.map(({ id }) => id),
  guides: GUIDE_SLUGS.length,
} as const;

export const CATALOG_SUMMARY = `${CATALOG.models} models (${CATALOG.llms} LLMs and ${CATALOG.media} media and decision models) across ${CATALOG.providers} providers, with ${CATALOG.guides} guides.`;
export const KEY_LIMITS = `${MAX_ACTIVE_KEYS_PER_USER} active keys per account, up to ${MAX_KEYS_MINTED_PER_HOUR} new keys per hour`;
export const ROUTING_HELP = 'Check routes[].live_available for each provider on GET /v1/models. Model availability alone does not establish access to a route. Preview your eligible chat routes and exclusions with authenticated GET /v1/route/explain?model=wireseal/never-stop:fast or POST /v1/route/explain. With :fast, a slow first response can trigger a second eligible request. Both attempts may consume upstream quota.';
export const EXHAUSTION_HELP = `When present, error.wireseal.exhaustedProviders[] contains WiresealExhaustedProviderInfo entries. Optional status is the upstream HTTP status and kind is one of ${EXHAUSTED_PROVIDER_KINDS.join(', ')}.`;

// Keep the two MCP implementations and the public skill in agreement.
export const PUBLIC_MCP_TOOLS = [
  'wireseal_list_live_models',
  'wireseal_verify_receipt',
  'wireseal_get_live_observatory',
  'wireseal_can_run',
] as const;
export const AUTHENTICATED_MCP_TOOLS = [
  'wireseal_check_pool_health',
  'wireseal_list_recent_receipts',
  'wireseal_delegate_subtask',
  'wireseal_score_decision',
  'wireseal_extract_ocr',
  'wireseal_create_embeddings',
  'wireseal_generate_image',
  'wireseal_transcribe_audio',
  'wireseal_web_search',
] as const;

export const PUBLICATION_RESPONSE_SCHEMA = {
  type: 'object',
  description: 'Public log observation. Discard after two minutes. A checkpoint or pending receipt aged 30 minutes is stale or overdue, respectively.',
  required: ['observedAt', 'checkpoint', 'pendingKnown', 'oldestPendingAt', 'status'],
  properties: {
    observedAt: { type: 'string', format: 'date-time' },
    checkpoint: {
      type: ['object', 'null'],
      required: ['treeSize', 'storedAt'],
      properties: {
        treeSize: { type: 'integer', minimum: 0, description: 'Leaf count verified against the signed checkpoint.' },
        storedAt: { type: 'string', format: 'date-time', description: 'Unsigned storage timestamp.' },
      },
    },
    pendingKnown: { type: 'boolean', description: 'False when the oldest pending receipt cannot be determined.' },
    oldestPendingAt: { type: ['string', 'null'], format: 'date-time', description: 'Null means empty only when pendingKnown is true.' },
    status: { type: 'string', enum: ['current', 'pending', 'overdue', 'stale', 'unknown'] },
  },
} as const;

export const MODEL_ROUTE_SCHEMA = {
  type: 'object',
  description: 'One configured upstream route. A live route can still require credentials.',
  required: ['provider', 'live_available'],
  properties: {
    provider: { type: 'string', enum: CATALOG.providerIds },
    live_available: { type: 'boolean', description: 'Current availability of this route only.' },
    requires_user_credential: { type: 'boolean' },
    credential_mode: { type: 'string', enum: ['zero-signup', 'oauth-or-byok', 'byok'] },
    zero_kyc: { type: 'boolean' },
    privacy_policy: { type: 'string' },
    compliance_gate: { type: ['string', 'null'] },
    priority: { type: 'integer' },
  },
} as const;

const BYOK_EXAMPLES = ['llm-kiwi', 'z-ai'] as const satisfies readonly (typeof CATALOG.providerIds)[number][];
export const ACCOUNT_HELP = `${PORTAL_SIGN_IN} The limits are ${KEY_LIMITS}. BYOK options include ${BYOK_EXAMPLES.join(' and ')} (regional opt-in for z-ai).`;
export const GATEWAY_MCP_DESCRIPTION =
  'Free AI inference, model discovery and Ed25519 receipt verification over Streamable HTTP.';
export const DOCS_MCP_DESCRIPTION =
  'Read-only Wireseal documentation, setup guides and API schemas. No credentials required.';

// SEP-2127 limits descriptions to 100 characters. Keep detailed vendor data in _meta.
export const MCP_DISCOVERY_META = {
  'dev.wireseal/discovery': {
    catalog: CATALOG,
    summary: CATALOG_SUMMARY,
    account: ACCOUNT_HELP,
    availability: ROUTING_HELP,
    routingErrors: EXHAUSTION_HELP,
  },
} as const;
