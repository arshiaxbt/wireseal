// SPDX-License-Identifier: AGPL-3.0-only

import {
  ACCOUNT_HELP, AUTHENTICATED_MCP_TOOLS, CATALOG_SUMMARY, EXHAUSTION_HELP,
  GATEWAY_VERSION, MCP_PROTOCOL, PUBLIC_MCP_TOOLS, ROUTING_HELP,
} from '@wireseal/shared/discovery';

function toolList(names: readonly string[]) {
  return names.map((name) => '`' + name + '`').join(', ');
}

const ANONYMOUS_MCP_TOOLS = Array.from(
  new Set([...PUBLIC_MCP_TOOLS, 'wireseal_get_live_observatory', 'wireseal_can_run']),
);

const MCP_TOOLS = `- Anonymous tools include ${toolList(ANONYMOUS_MCP_TOOLS)}.
- Authenticated tools include ${toolList(AUTHENTICATED_MCP_TOOLS)}.`;

const FAST_ROUTING = 'Use `POST /v1/route/explain` with your chat body to preview `eligibleCandidates`, `skippedCandidates` and any `hedgeDelayMs` without running inference. With `:fast` pre-first-byte hedging, the first valid JSON response or usable SSE event wins. On inference, `X-Wireseal-Hedged: true` confirms a second attempt started and `X-Wireseal-Hedge-Delay-Ms` reports how long the gateway waited to launch it.';

export const WIRESEAL_SKILL_NAME = 'wireseal-gateway';

export const WIRESEAL_SKILL_DESCRIPTION =
  'Configure, query, and cryptographically verify zero-card $0.00 recurring AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway with 0% BYOK markup and Ed25519 receipts. Use when setting up free AI models, connecting coding agents, or verifying Wireseal receipts.';

export const WIRESEAL_SKILL_MARKDOWN = `---
name: ${WIRESEAL_SKILL_NAME}
description: ${WIRESEAL_SKILL_DESCRIPTION}
metadata:
  version: "${GATEWAY_VERSION}"
  homepage: "https://wireseal.dev"
---

# Wireseal Gateway — Agent Setup, SDKs & Cryptographic Verification

Use this skill when configuring an IDE, coding agent, SDK, or script to route through **Wireseal** (\`https://api.wireseal.dev\`) for verified zero-card free AI inference with 0% BYOK markup and Ed25519 cryptographic receipts.

## Choose a route

${CATALOG_SUMMARY} [Browse the guides](https://wireseal.dev/guides) or read [auth.md](https://wireseal.dev/auth.md).
${ACCOUNT_HELP} Create a key at https://wireseal.dev/keys and store it in \`WIRESEAL_API_KEY\`. Keep secrets out of prompts and source control.

${ROUTING_HELP} Add \`include_media=true\` for media and decisions. Authenticated requests default to usable models. Pass \`include_unconnected=true\` to see other live routes and \`include_offline=true&connected_only=false\` to inspect offline routes. Check \`x_accessible\` and \`routes[].live_available\` before dispatch.
${EXHAUSTION_HELP} Respect \`Retry-After\` and per-provider cooldowns. On \`503 model_offline\`, check status before reconnecting a credential.

## Public Endpoints
- **OpenAI Base URL:** \`https://api.wireseal.dev/v1\` (\`/chat/completions\`, \`/responses\`, \`/embeddings\`, \`/images/generations\`, \`/audio/speech\`, \`/audio/transcriptions\`, \`/rerank\`, \`/ocr\`, \`/3d/generations\`, \`/videos/generations\`, \`/decisions\`)
- **Anthropic Messages API (Claude Code):** \`https://api.wireseal.dev\` (\`POST /v1/messages\`)
- **Streamable HTTP MCP Server:** \`https://api.wireseal.dev/mcp\` (OAuth 2.1 PKCE + Bearer \`wsl_live_...\`)
- **Public Model Catalog (zero-auth):** \`GET https://api.wireseal.dev/v1/models?include_media=true\`
- **Live Provider Observatory:** \`GET https://api.wireseal.dev/v1/observatory\` · \`https://wireseal.dev/observatory\`
- **Live Status & Incidents:** \`GET https://api.wireseal.dev/v1/status\` · \`GET https://api.wireseal.dev/v1/incidents\`
- **Public Ed25519 JWKS:** \`GET https://api.wireseal.dev/v1/jwks\` · \`GET https://api.wireseal.dev/.well-known/wireseal-jwks.json\`
- Read **publication status** with \`GET https://api.wireseal.dev/v1/transparency/publication\`. Queue and storage times are observations. Verify individual inclusion separately.
- **RFC 6962 C2SP Merkle Checkpoint:** \`GET https://api.wireseal.dev/v1/transparency/checkpoint\`
- **Developer Portal & OpenAPI 3.1:** \`https://wireseal.dev/developers\` · \`https://wireseal.dev/openapi.json\`
- **Pricing & Limits:** \`https://wireseal.dev/pricing.md\`

- **Sandbox without credentials** — \`https://api.wireseal.dev/v1/sandbox\`

## CLI (\`@wireseal/cli\` / \`wireseal-verify\`)
\`\`\`bash
# Authenticate and store key in ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Auto-configure Claude Code, Grok Build, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Explore catalog, launch coding agents, run prompts, inspect usage, manage combos & cooldowns
npx @wireseal/cli run -- claude
npx @wireseal/cli models --zdr
npx @wireseal/cli chat "Summarize this diff" --model wireseal/never-stop --zdr --redact
npx @wireseal/cli usage --window 7d
npx @wireseal/cli combos
npx @wireseal/cli cooldowns clear --provider groq
npx @wireseal/cli doctor
npx @wireseal/cli receipt "$RECEIPT_ID"
npx @wireseal/cli log-verify
npx @wireseal/cli mcp
\`\`\`

## Official SDKs (Zero Mandatory Runtime Dependencies)

### TypeScript / JavaScript (\`@wireseal/sdk\`)
Covers all gateway endpoints plus offline WebCrypto Ed25519 receipt verification (\`client.receipts.verify(receiptOrId)\`):
\`\`\`ts
import { createWiresealClient } from '@wireseal/sdk';

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
const { data, meta } = await client.chat.completions.create({
  model: 'wireseal/never-stop',
  messages: [{ role: 'user', content: 'Explain Ed25519 receipts.' }],
  modifiers: { zdr: true, redact: true },
  headers: { 'X-Wireseal-Persist-Receipt': 'true' },
});
if (meta.receiptId) {
  const check = await client.receipts.verify(meta.receiptId);
  console.log(check.valid);
}
\`\`\`

### Vercel AI SDK (\`@wireseal/ai-sdk-provider\`)
Native \`ProviderV3\` / \`LanguageModelV3\` (Vercel AI SDK v6) with concurrency-safe per-call \`providerMetadata.wireseal\` (including SSE \`: wireseal-receipt\` trailer extraction on \`streamText\`):
\`\`\`ts
import { generateText } from 'ai';
import { wireseal } from '@wireseal/ai-sdk-provider';

const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/never-stop', { modifiers: { zdr: true, redact: true } }),
  prompt: 'Verify routing integrity.',
});
console.log(providerMetadata?.wireseal.receiptId, providerMetadata?.wireseal.signature);
\`\`\`

### Python (\`wireseal\` v2)
Typed (\`py.typed\`) sync \`Wireseal\` and async \`AsyncWireseal\` across all gateway endpoints plus \`verify_receipt()\` (zero-dep stdlib HTTP by default; install the optional \`cryptography\` extra via \`pip install "wireseal[crypto]"\` for Ed25519 signature verification, or \`pip install "wireseal[async]"\` for \`httpx\`):
\`\`\`python
import os
from wireseal import AsyncWireseal

async def example():
    async with AsyncWireseal(api_key=os.environ["WIRESEAL_API_KEY"]) as client:
        res = await client.chat_completions(
            model="wireseal/never-stop",
            messages=[{"role": "user", "content": "Hello"}],
            zdr=True,
            extra_headers={"X-Wireseal-Persist-Receipt": "true"},
        )
        if res.meta.receipt_id:
            verified = await client.verify_receipt(res.meta.receipt_id)
\`\`\`

## MCP Server Tools
Use Streamable HTTP at \`https://api.wireseal.dev/mcp\` or the local stdio bridge \`npx @wireseal/cli mcp\`. For read-only documentation use \`https://api.wireseal.dev/docs/mcp\`.
${MCP_TOOLS}

## Composable Modifiers (Append in Any Order)
- \`:never-stop\` — automatic cross-provider HTTP 402/429 peer failover
- \`:zdr\` — fail-closed (\`HTTP 422\`) Zero Data Retention routing
- \`:redact\` — reversible RAM-only secret & PII scrubbing before upstream egress
- \`:compact\` — deterministic prompt compaction
- \`:cache\` — \`$0\` edge exact-match response caching (always bypasses on streaming, \`:zdr\`, \`:online\`, and active \`:redact\`)
- \`:online\` — zero-key live web search grounding with dated citations
- \`:fast\` — prioritize low time to first token and allow a second eligible attempt if the first stalls
- \`:fallback\` — enable cross-provider fallback chain

${FAST_ROUTING}

## Offline Cryptographic Verification
Signed inference responses include \`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Model-Served\`, \`X-Wireseal-Upstream-Provider\`, and \`X-Wireseal-Signature\` (or the \`: wireseal-receipt {...}\` SSE trailer on streams). Include \`X-Wireseal-Persist-Receipt: true\` to request persistence for later lookup via \`GET https://api.wireseal.dev/v1/receipts/<receipt_id>\`, \`npx @wireseal/cli receipt <id>\`, \`client.receipts.verify(<id>)\`, or \`https://wireseal.dev/verify\`.

## Pricing & Constraints
- Wireseal charges $0.00 with 0% BYOK markup. Upstream quotas still apply.
- Bare pinned model IDs enforce strict Zero-Silent-Fallback (honest HTTP 429/503 instead of silent downgrades unless \`:never-stop\` / \`:fallback\` / chains are requested).
- Do not bypass user consent or hardcode API keys in committed source files.
`;

export const WIRESEAL_VERIFY_SKILL_NAME = 'wireseal-verify';
export const WIRESEAL_VERIFY_SKILL_DESCRIPTION =
  'Verify Wireseal Ed25519 receipts, inspect model identity and check RFC 6962 Merkle transparency proofs using the CLI or SDKs.';

export const WIRESEAL_VERIFY_SKILL_MARKDOWN = `---
name: ${WIRESEAL_VERIFY_SKILL_NAME}
description: ${WIRESEAL_VERIFY_SKILL_DESCRIPTION}
metadata:
  version: "${GATEWAY_VERSION}"
  homepage: "https://wireseal.dev/verify"
---

# Wireseal Verify — Offline Ed25519 & C2SP Merkle Transparency Auditing

Use this skill when auditing AI inference authenticity, verifying Ed25519 receipt headers (\`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Signature\`), or validating RFC 6962 C2SP Merkle transparency logs.

## Public Verification Endpoints (Zero-Auth)
- **Public Ed25519 JWKS:** \`GET https://api.wireseal.dev/.well-known/wireseal-jwks.json\`
- Read **publication status** with \`GET https://api.wireseal.dev/v1/transparency/publication\`. Queue and storage times are observations. Verify individual inclusion separately.
- **C2SP Merkle Checkpoint:** \`GET https://api.wireseal.dev/v1/transparency/checkpoint\`
- **Signed Receipt Lookup:** \`GET https://api.wireseal.dev/v1/receipts/<receipt_id>\`
- **Browser Offline Verifier:** \`https://wireseal.dev/verify\`

Set \`X-Wireseal-Persist-Receipt: true\` on inference to request later lookup. A missing receipt may be unsampled or expired. Fetching a receipt, public keys or log data requires a network connection. Verify locally with saved inputs using the browser verifier.
Compare the requested and served model and inspect any authorized failover before reporting a mismatch.

## CLI Commands (\`wireseal-verify\`)
\`\`\`bash
npx wireseal-verify receipt "$RECEIPT_ID" --api https://api.wireseal.dev
npx wireseal-verify log-verify --api https://api.wireseal.dev
\`\`\`

For SDK verification use \`await client.receipts.verify(receiptId)\` in TypeScript or \`await client.verify_receipt(receipt_id)\` with AsyncWireseal in Python. The anonymous MCP tool is \`wireseal_verify_receipt\`.
`;

export const WIRESEAL_MCP_SKILL_NAME = 'wireseal-mcp';
export const WIRESEAL_MCP_SKILL_DESCRIPTION =
  'Connect coding agents, IDEs, and MCP hosts to Wireseal Streamable HTTP Product MCP (/mcp), Zero-Auth Docs MCP (/docs/mcp), OAuth 2.1 PKCE/CIMD flows, MCP resources, and the zero-spend sandbox (/v1/sandbox).';

export const WIRESEAL_MCP_SKILL_MARKDOWN = `---
name: ${WIRESEAL_MCP_SKILL_NAME}
description: ${WIRESEAL_MCP_SKILL_DESCRIPTION}
metadata:
  version: "${GATEWAY_VERSION}"
  homepage: "https://wireseal.dev/connect"
---

# Wireseal MCP & Sandbox — Agent Host Integration

Use this skill when connecting Claude Desktop, Claude Code, Grok Build, Windsurf, VS Code, ChatGPT, or custom autonomous agents to Wireseal's Streamable HTTP MCP servers and zero-spend testing sandbox.

## MCP Servers (Streamable HTTP, Protocol \`${MCP_PROTOCOL}\`, negotiates up to \`2026-07-28\` + SEP-1865 MCP Apps)
- **Product Gateway MCP:** \`https://api.wireseal.dev/mcp\` (OAuth 2.1 + S256 PKCE / CIMD / DCR or \`Authorization: Bearer wsl_live_...\`)
- **Zero-Auth Docs MCP:** \`https://api.wireseal.dev/docs/mcp\`
- **Interactive MCP Apps (\`text/html;profile=mcp-app\`):** \`ui://wireseal/model-picker\`, \`ui://wireseal/receipt-verifier\`, \`ui://wireseal/live-observatory\`
- **Server Cards:** \`https://wireseal.dev/.well-known/mcp/server-card.json\` · \`https://api.wireseal.dev/docs/mcp/server-card\`
- **Zero-Spend Sandbox:** \`https://api.wireseal.dev/v1/sandbox\` (no API key required; optional \`Bearer wsl_test_sandbox\`)

## Discover and authenticate

Start with \`initialize\`, then send \`notifications/initialized\` and \`tools/list\`. Use [auth.md](https://wireseal.dev/auth.md) for authorization code exchange with S256 PKCE. Request only the necessary scopes (\`mcp:read\`, \`mcp:inference\`).
${ACCOUNT_HELP}
${MCP_TOOLS}

Use \`search_docs\`, \`get_docs_page\` or \`get_endpoint\` on the separate documentation server. Read catalog, checkpoint and sandbox instructions via \`resources/list\` and \`resources/read\` on the product server.
${CATALOG_SUMMARY} ${ROUTING_HELP} ${EXHAUSTION_HELP}

${FAST_ROUTING}

Test the sandbox without a secret:
\`\`\`bash
curl -sS https://api.wireseal.dev/v1/sandbox/chat/completions \\
  -H 'Content-Type: application/json' \\
  -d '{"model":"wireseal/sandbox-echo","messages":[{"role":"user","content":"Hello"}]}'
\`\`\`
`;

const cachedDigestValues = new Map<string, string>();

async function computeMarkdownSha256(key: string, markdown: string): Promise<string> {
  const existing = cachedDigestValues.get(key);
  if (existing) return existing;
  const bytes = new TextEncoder().encode(markdown);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const digest = `sha256:${hex}`;
  cachedDigestValues.set(key, digest);
  return digest;
}

export async function buildAgentSkillsIndexResponse(): Promise<Response> {
  const [gatewayDigest, verifyDigest, mcpDigest] = await Promise.all([
    computeMarkdownSha256(WIRESEAL_SKILL_NAME, WIRESEAL_SKILL_MARKDOWN),
    computeMarkdownSha256(WIRESEAL_VERIFY_SKILL_NAME, WIRESEAL_VERIFY_SKILL_MARKDOWN),
    computeMarkdownSha256(WIRESEAL_MCP_SKILL_NAME, WIRESEAL_MCP_SKILL_MARKDOWN),
  ]);
  const payload = {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [
      {
        name: WIRESEAL_SKILL_NAME,
        type: 'skill-md',
        description: WIRESEAL_SKILL_DESCRIPTION,
        url: `/.well-known/agent-skills/${WIRESEAL_SKILL_NAME}/SKILL.md`,
        digest: gatewayDigest,
      },
      {
        name: WIRESEAL_VERIFY_SKILL_NAME,
        type: 'skill-md',
        description: WIRESEAL_VERIFY_SKILL_DESCRIPTION,
        url: `/.well-known/agent-skills/${WIRESEAL_VERIFY_SKILL_NAME}/SKILL.md`,
        digest: verifyDigest,
      },
      {
        name: WIRESEAL_MCP_SKILL_NAME,
        type: 'skill-md',
        description: WIRESEAL_MCP_SKILL_DESCRIPTION,
        url: `/.well-known/agent-skills/${WIRESEAL_MCP_SKILL_NAME}/SKILL.md`,
        digest: mcpDigest,
      },
    ],
  };

  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}

export function buildSkillMarkdownResponse(markdown: string = WIRESEAL_SKILL_MARKDOWN): Response {
  return new Response(markdown, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
      'x-markdown-tokens': String(Math.ceil(markdown.length / 4)),
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
