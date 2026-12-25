// SPDX-License-Identifier: AGPL-3.0-only

export const WIRESEAL_SKILL_NAME = 'wireseal-gateway';

export const WIRESEAL_SKILL_DESCRIPTION =
  'Configure, query, and cryptographically verify zero-card $0.00 recurring AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway with 0% BYOK markup and Ed25519 receipts. Use when setting up free AI models, connecting coding agents, or verifying Wireseal receipts.';

export const WIRESEAL_SKILL_MARKDOWN = `---
name: wireseal-gateway
description: Configure, query, and cryptographically verify zero-card $0.00 recurring AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway with 0% BYOK markup and Ed25519 receipts.
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev"
---

# Wireseal Gateway — Agent Setup, SDKs & Cryptographic Verification

Use this skill when configuring an IDE, coding agent, SDK, or script to route through **Wireseal** (\`https://api.wireseal.dev\`) for verified zero-card free AI inference with 0% BYOK markup and Ed25519 cryptographic receipts.

## Public Endpoints
- **OpenAI Base URL:** \`https://api.wireseal.dev/v1\` (\`/chat/completions\`, \`/responses\`, \`/embeddings\`, \`/images/generations\`, \`/audio/speech\`, \`/audio/transcriptions\`, \`/rerank\`, \`/ocr\`, \`/3d/generations\`, \`/videos/generations\`, \`/decisions\`)
- **Anthropic Messages API (Claude Code):** \`https://api.wireseal.dev\` (\`POST /v1/messages\`)
- **Streamable HTTP MCP Server:** \`https://api.wireseal.dev/mcp\` (OAuth 2.1 PKCE + Bearer \`wsl_live_...\`)
- **Public Model Catalog (zero-auth):** \`GET https://api.wireseal.dev/v1/models?include_media=true\`
- **Live Provider Observatory:** \`GET https://api.wireseal.dev/v1/observatory\` · \`https://wireseal.dev/observatory\`
- **Live Status & Incidents:** \`GET https://api.wireseal.dev/v1/status\` · \`GET https://api.wireseal.dev/v1/incidents\`
- **Public Ed25519 JWKS:** \`GET https://api.wireseal.dev/v1/jwks\` · \`GET https://api.wireseal.dev/.well-known/wireseal-jwks.json\`
- **RFC 6962 C2SP Merkle Checkpoint:** \`GET https://api.wireseal.dev/v1/transparency/checkpoint\`
- **Developer Portal & OpenAPI 3.1:** \`https://wireseal.dev/developers\` · \`https://wireseal.dev/openapi.json\`
- **Pricing & Limits:** \`https://wireseal.dev/pricing.md\`

## CLI (\`@wireseal/cli\` / \`wireseal-verify\`)
\`\`\`bash
# Authenticate and store key in ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Auto-configure Claude Code, Cursor, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Explore catalog, run prompts, inspect usage, manage combos & cooldowns
npx @wireseal/cli models --zdr --modality chat
npx @wireseal/cli chat "Summarize this diff" --model wireseal/never-stop --zdr --redact
npx @wireseal/cli usage --window 7d
npx @wireseal/cli combos
npx @wireseal/cli cooldowns clear --provider groq
npx @wireseal/cli doctor
npx @wireseal/cli receipt <receipt-id>
npx @wireseal/cli log-verify
npx @wireseal/cli mcp
\`\`\`

## Official SDKs (Zero Mandatory Runtime Dependencies)

### TypeScript / JavaScript (\`@wireseal/sdk@2.0.0\`)
Covers all gateway endpoints plus offline WebCrypto Ed25519 receipt verification (\`client.receipts.verify(receiptOrId)\`):
\`\`\`ts
import { createWiresealClient } from '@wireseal/sdk';

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
const { data, meta } = await client.chat.completions.create(
  {
    model: 'wireseal/never-stop',
    messages: [{ role: 'user', content: 'Explain Ed25519 receipts.' }],
    modifiers: { zdr: true, redact: true },
  },
  { headers: { 'X-Wireseal-Persist-Receipt': 'true' } },
);
if (meta.receiptId) {
  const check = await client.receipts.verify(meta.receiptId);
  console.log(check.valid);
}
\`\`\`

### Vercel AI SDK (\`@wireseal/ai-sdk-provider\`)
Native \`ProviderV2\` / \`LanguageModelV2\` with concurrency-safe per-call \`providerMetadata.wireseal\` (including SSE \`: wireseal-receipt\` trailer extraction on \`streamText\`):
\`\`\`ts
import { generateText } from 'ai';
import { wireseal } from '@wireseal/ai-sdk-provider';

const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/never-stop', { modifiers: { zdr: true, cache: true } }),
  prompt: 'Verify routing integrity.',
});
console.log(providerMetadata?.wireseal.receiptId, providerMetadata?.wireseal.signature);
\`\`\`

### Python (\`wireseal\` v2)
Typed (\`py.typed\`) sync \`Wireseal\` and async \`AsyncWireseal\` across all gateway endpoints plus \`verify_receipt()\` (uses \`httpx\` / \`cryptography\` when installed, zero-dep stdlib otherwise):
\`\`\`python
from wireseal import AsyncWireseal

async with AsyncWireseal(api_key="wsl_live_YOUR_KEY") as client:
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
Connect directly via Streamable HTTP (\`https://api.wireseal.dev/mcp\`) or stdio (\`npx @wireseal/cli mcp\`):
- \`wireseal_list_live_models\` — live catalog, availability, quantization, p50 TTFT, and tokens/sec
- \`wireseal_verify_receipt\` — Ed25519 JWKS + model-match + C2SP Merkle inclusion verification
- \`wireseal_check_pool_health\` — connected providers, active 429 cooldowns, usage totals, and custom combos
- \`wireseal_delegate_subtask\` — route coding/reasoning subtasks with modifiers & provider preferences
- \`wireseal_decide\` — calibrated yes/no, multiple-choice, and rubric scoring via \`/v1/decisions\`
- \`wireseal_ocr\` — document, table, and image OCR via \`/v1/ocr\`
- \`wireseal_embed\` — dense vector embeddings via \`/v1/embeddings\`
- \`wireseal_image\` — image generation via \`/v1/images/generations\`

## Composable Modifiers (Append in Any Order)
- \`:never-stop\` — automatic cross-provider HTTP 402/429 peer failover
- \`:zdr\` — fail-closed (\`HTTP 422\`) Zero Data Retention routing
- \`:redact\` — reversible RAM-only secret & PII scrubbing before upstream egress
- \`:compact\` — deterministic lossless-semantics prompt compaction
- \`:cache\` — \`$0\` edge exact-match response caching
- \`:online\` — zero-key live web search grounding with dated citations
- \`:fast\` — lowest time-to-first-token route selection
- \`:fallback\` — enable cross-provider fallback chain

## Offline Cryptographic Verification
Every response includes \`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Model-Served\`, \`X-Wireseal-Upstream-Provider\`, and \`X-Wireseal-Signature\` (or the \`: wireseal-receipt {...}\` SSE trailer on streams). Include \`X-Wireseal-Persist-Receipt: true\` when you need guaranteed D1 persistence for later lookup via \`GET https://api.wireseal.dev/v1/receipts/<receipt_id>\`, \`npx @wireseal/cli receipt <id>\`, \`client.receipts.verify(<id>)\`, or \`https://wireseal.dev/verify\`.

## Pricing & Constraints
- Wireseal is 100% \`$0.00\` recurring with 0% BYOK markup (Zero-Operator-AI-Spend).
- Bare pinned model IDs enforce strict Zero-Silent-Fallback (honest HTTP 429/503 instead of silent downgrades unless \`:never-stop\` / \`:fallback\` / chains are requested).
- Do not bypass user consent or hardcode API keys in committed source files.
`;

export const WIRESEAL_VERIFY_SKILL_NAME = 'wireseal-verify';
export const WIRESEAL_VERIFY_SKILL_DESCRIPTION =
  'Cryptographically verify Wireseal Ed25519 receipts, C2SP RFC 6962 Merkle transparency checkpoints and inclusion proofs, silent model swaps, and blind A/B provider diffs offline using wireseal-verify CLI or SDKs.';

export const WIRESEAL_VERIFY_SKILL_MARKDOWN = `---
name: wireseal-verify
description: Cryptographically verify Wireseal Ed25519 receipts, C2SP RFC 6962 Merkle transparency checkpoints and inclusion proofs, silent model swaps, and blind A/B provider diffs offline using wireseal-verify CLI or SDKs.
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev/verify"
---

# Wireseal Verify — Offline Ed25519 & C2SP Merkle Transparency Auditing

Use this skill when auditing AI inference authenticity, verifying Ed25519 receipt headers (\`X-Wireseal-Receipt-Id\`, \`X-Wireseal-Signature\`), validating RFC 6962 C2SP Merkle transparency logs, or running blind A/B differential probes against upstream providers.

## Public Verification Endpoints (Zero-Auth)
- **Public Ed25519 JWKS:** \`GET https://api.wireseal.dev/.well-known/wireseal-jwks.json\`
- **C2SP Merkle Checkpoint:** \`GET https://api.wireseal.dev/v1/transparency/checkpoint\`
- **Signed Receipt Lookup:** \`GET https://api.wireseal.dev/v1/receipts/<receipt_id>\`
- **Browser Offline Verifier:** \`https://wireseal.dev/verify\`

## CLI Commands (\`wireseal-verify\`)
\`\`\`bash
npx wireseal-verify receipt rcpt_01JXYZ... --api https://api.wireseal.dev
npx wireseal-verify log-verify --api https://api.wireseal.dev
npx wireseal-verify probe prime-intellect/intellect-4:free --api https://api.wireseal.dev
npx wireseal-verify diff qwen/qwen3.8-27b --provider groq --byok "$GROQ_API_KEY" --api https://api.wireseal.dev
\`\`\`
`;

export const WIRESEAL_MCP_SKILL_NAME = 'wireseal-mcp';
export const WIRESEAL_MCP_SKILL_DESCRIPTION =
  'Connect coding agents, IDEs, and MCP hosts to Wireseal Streamable HTTP Product MCP (/mcp), Zero-Auth Docs MCP (/docs/mcp), OAuth 2.1 PKCE/CIMD flows, MCP resources, and the zero-spend sandbox (/v1/sandbox).';

export const WIRESEAL_MCP_SKILL_MARKDOWN = `---
name: wireseal-mcp
description: Connect coding agents, IDEs, and MCP hosts to Wireseal Streamable HTTP Product MCP (/mcp), Zero-Auth Docs MCP (/docs/mcp), OAuth 2.1 PKCE/CIMD flows, MCP resources, and the zero-spend sandbox (/v1/sandbox).
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev/connect"
---

# Wireseal MCP & Sandbox — Agent Host Integration

Use this skill when connecting Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, ChatGPT, or custom autonomous agents to Wireseal's Streamable HTTP MCP servers and zero-spend testing sandbox.

## MCP Servers (Streamable HTTP, Protocol \`2025-03-26\`)
- **Product Gateway MCP:** \`https://api.wireseal.dev/mcp\` (OAuth 2.1 + S256 PKCE / CIMD / DCR or \`Authorization: Bearer wsl_live_...\`)
- **Zero-Auth Docs MCP:** \`https://api.wireseal.dev/docs/mcp\`
- **Server Cards:** \`https://wireseal.dev/.well-known/mcp/server-card.json\` · \`https://api.wireseal.dev/docs/mcp/server-card\`
- **Zero-Spend Sandbox:** \`https://api.wireseal.dev/v1/sandbox\` (no API key required; optional \`Bearer wsl_test_sandbox\`)
`;

const cachedDigestPromises = new Map<string, Promise<string>>();

async function computeMarkdownSha256(key: string, markdown: string): Promise<string> {
  const existing = cachedDigestPromises.get(key);
  if (existing) return existing;
  const p = (async () => {
    const bytes = new TextEncoder().encode(markdown);
    const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sha256:${hex}`;
  })();
  cachedDigestPromises.set(key, p);
  return p;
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
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
