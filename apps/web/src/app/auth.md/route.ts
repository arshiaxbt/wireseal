// SPDX-License-Identifier: AGPL-3.0-only
import { ACCOUNT_HELP, CATALOG_SUMMARY, EXHAUSTION_HELP, ROUTING_HELP } from '@wireseal/shared/discovery';
import { NextResponse } from 'next/server';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

const AUTH_MD_HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: AUTH_MD_HEADERS,
  });
}

function buildAuthMarkdown(appUrl: string, apiBase: string): string {
  return `# auth.md — Wireseal Agent Authentication

Wireseal is a Zero-Operator-AI-Spend open-source AI gateway (\`${apiBase}\`) unifying recurring \`$0.00\` zero-card free providers with 0% BYOK markup and Ed25519 cryptographic receipts. Public catalog, verification, and documentation endpoints require zero authentication, while inference endpoints use either OAuth 2.1 + S256 PKCE or scoped \`wsl_live_\` virtual keys.

${CATALOG_SUMMARY} [Browse the guides](${appUrl}/guides). ${ACCOUNT_HELP}
Manage keys at [Keys](${appUrl}/keys). A full account returns HTTP 400 \`max_active_keys_reached\`. The rolling hourly mint limit returns HTTP 429 \`api_key_rate_limit_exceeded\` with \`Retry-After\`.

## Discover

1. **Zero-Auth Public Endpoints (No Token Needed):**
   - \`GET ${apiBase}/v1/models?include_media=true\` — Live LLM, decision, and multimodal catalog. ${ROUTING_HELP}
   - \`GET https://sandbox.wireseal.dev\` & \`POST https://sandbox.wireseal.dev/v1/chat/completions\` (docs at \`${appUrl}/sandbox\`, also mirrored at \`${apiBase}/v1/sandbox\`) — Zero-spend deterministic sandbox environment (no API key required, optional \`Bearer wsl_test_sandbox\`, real Ed25519 receipts, isolated from production quotas)
   - \`GET ${apiBase}/v1/status\` — Real-time route health, TTFT, and quantization status
   - \`GET ${apiBase}/.well-known/wireseal-jwks.json\` — Public Ed25519 receipt verification keys
   - \`GET ${apiBase}/v1/transparency/publication\` — Signed tree size and pending receipt status
   - \`GET ${apiBase}/v1/transparency/checkpoint\` — RFC 6962 C2SP Merkle transparency checkpoint
   - \`POST ${apiBase}/docs/mcp\` — Zero-auth read-only Documentation & Catalog MCP server
   - \`GET ${appUrl}/ask?query=...\` — Zero-auth NLWeb v0.55 search & ask endpoint
2. **OAuth 2.1 & Agent Auth Discovery Metadata:**
   - **Protected Resource Metadata (RFC 9728):** \`GET ${apiBase}/.well-known/oauth-protected-resource\` (also mirrored at \`${appUrl}/.well-known/oauth-protected-resource\`)
   - **Authorization Server Metadata (RFC 8414 + \`agent_auth\`):** \`GET ${appUrl}/.well-known/oauth-authorization-server\`
   - **Agentic Resource Discovery (ARD):** \`GET ${appUrl}/.well-known/ard.json\`
   - **RFC 9727 API Catalog:** \`GET ${appUrl}/.well-known/api-catalog\`

## Pick a method

Choose the lightest method that matches your task and runtime:

- **Method A — Zero-Auth Public Read:** If you only need model discovery, provider quotas, setup guides, or Ed25519/Merkle receipt verification, call the public endpoints above directly with no credentials.
- **Method B — Existing Scoped API Key (\`wsl_live_...\`):** If \`WIRESEAL_API_KEY\` (or user-supplied \`wsl_live_...\`) is present in the environment, pass it directly via \`Authorization: Bearer wsl_live_...\` (OpenAI / MCP / Decisions) or \`x-api-key: wsl_live_...\` (Anthropic \`/v1/messages\`).
- **Method C — OAuth 2.1 + S256 PKCE (\`user_claimed\` / CIMD / DCR):** For autonomous MCP hosts, IDEs, and desktop/web agents without a pre-provisioned key, register or present a Client ID Metadata Document (CIMD) and complete the S256 PKCE authorization flow so the user can claim and scope the connection at \`${appUrl}/oauth/authorize\`.
- **Method D — Stateless BYOK Header:** For single-provider stateless calls without vault storage, pass an upstream zero-card key in \`X-Provider-Key\` alongside your request.

## Register

Public OAuth 2.1 clients have two SSRF-hardened registration paths (\`token_endpoint_auth_method: "none"\`):

1. **Client ID Metadata Document (CIMD — Preferred when hosted on HTTPS):**
   Host a JSON metadata document on a public \`https://\` URL and pass that URL directly as \`client_id\` during authorization (\`client_id_metadata_document_supported: true\`).
2. **Dynamic Client Registration (RFC 7591):**
   \`\`\`bash
   curl -X POST ${appUrl}/api/oauth/mcp/register \\
     -H "Content-Type: application/json" \\
     -d '{
       "client_name": "My Coding Agent",
       "redirect_uris": ["http://127.0.0.1:43210/oauth/callback"],
       "grant_types": ["authorization_code"],
       "response_types": ["code"],
       "token_endpoint_auth_method": "none",
       "scope": "mcp:read mcp:inference"
     }'
   \`\`\`
   Returns \`201 Created\` with \`client_id\`, \`redirect_uris\`, and normalized \`scope\`. Loopback \`http://127.0.0.1\`, \`http://localhost\`, \`http://[::1]\`, public \`https://\`, and approved IDE schemes (\`cursor://\`, \`vscode://\`, \`windsurf://\`, \`claude://\`, \`chatgpt://\`) are supported.

## Claim

Generate a cryptographically random PKCE \`code_verifier\` (43–128 chars) and its base64url SHA-256 \`code_challenge\`, then direct the user to claim and approve the scoped session:

\`\`\`text
${appUrl}/oauth/authorize
  ?response_type=code
  &client_id=<CLIENT_ID_OR_CIMD_URL>
  &redirect_uri=<REGISTERED_REDIRECT_URI>
  &code_challenge=<BASE64URL_SHA256_CHALLENGE>
  &code_challenge_method=S256
  &scope=mcp:read%20mcp:inference
  &resource=${encodeURIComponent(`${apiBase}/mcp`)}
  &state=<RANDOM_STATE>
\`\`\`

During the claim ceremony at \`${appUrl}/oauth/authorize\`, the user signs in (no credit card required: GitHub, Google, or Email Magic Link at \`${appUrl}/keys\`; X can be linked as a secondary method inside \`${appUrl}/account\`), optionally enforces fail-closed Zero Data Retention (\`zdrOnly\`), and approves issuance of a single-use 5-minute authorization \`code\`. Authenticated session identity status can also be inspected via \`GET ${appUrl}/api/account/identities\`.

## Exchange

Exchange the single-use authorization \`code\` and \`code_verifier\` at the token endpoint:

\`\`\`bash
curl -X POST ${appUrl}/api/oauth/mcp/token \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=authorization_code" \\
  -d "client_id=<CLIENT_ID_OR_CIMD_URL>" \\
  -d "code=<MCP_AUTH_CODE>" \\
  -d "redirect_uri=<REGISTERED_REDIRECT_URI>" \\
  -d "code_verifier=<PKCE_CODE_VERIFIER>" \\
  -d "resource=${apiBase}/mcp"
\`\`\`

Returns JSON containing \`access_token\` (a scoped \`wsl_live_...\` virtual key), \`token_type: "Bearer"\`, and granted \`scope\` (\`mcp:read mcp:inference\`).

## Use the access_token

A token with only \`mcp:read\` cannot run inference. Request \`mcp:inference\` for the following examples. Portal key management requires a signed-in session.

- **OpenAI Chat Completions / Responses / Calibrated Decisions:**
  \`\`\`bash
  curl ${apiBase}/v1/chat/completions \\
    -H "Authorization: Bearer wsl_live_YOUR_TOKEN" \\
    -H "Content-Type: application/json" \\
    -d '{"model":"wireseal/never-stop:zdr:redact","messages":[{"role":"user","content":"Hello"}]}'
  \`\`\`
- **Anthropic Messages (\`/v1/messages\` for Claude Code):**
  \`\`\`bash
  curl ${apiBase}/v1/messages \\
    -H "x-api-key: wsl_live_YOUR_TOKEN" \\
    -H "anthropic-version: 2023-06-01" \\
    -H "Content-Type: application/json" \\
    -d '{"model":"wireseal/never-stop","max_tokens":512,"messages":[{"role":"user","content":"Hello"}]}'
  \`\`\`
- **Streamable HTTP MCP (\`${apiBase}/mcp\`):**
  Send \`Authorization: Bearer wsl_live_YOUR_TOKEN\` on JSON-RPC 2.0 \`POST ${apiBase}/mcp\` calls.

## Errors

${EXHAUSTION_HELP}

| HTTP Status | OAuth / API Error Code | Meaning & Agent Recovery Action |
| :--- | :--- | :--- |
| \`400\` | \`invalid_request\` / \`invalid_redirect_uri\` | Malformed parameters, missing \`S256\` PKCE challenge, or disallowed redirect URI. Fix request parameters before retrying. |
| \`400\` | \`invalid_grant\` | Authorization code expired (>5 min), already consumed, or PKCE \`code_verifier\` mismatch. Restart the \`## Claim\` step. |
| \`401\` | \`unauthorized\` / \`invalid_api_key\` | Missing, expired, or revoked \`wsl_live_\` token. Discover \`WWW-Authenticate\` / PRM and re-authenticate. |
| \`403\` | \`insufficient_scope\` / \`model_not_allowed\` | Virtual key scope or model allowlist blocks this operation. Request \`mcp:inference\` or mint an unrestricted key at \`${appUrl}/keys\`. |
| \`422\` | \`zdr_route_unavailable\` / \`zdr_online_conflict\` | Fail-closed \`:zdr\` guard blocked non-ZDR upstream routing. Keep \`:zdr\` and pick a ZDR-capable model from \`GET ${apiBase}/v1/models\`. |
| \`429\` | \`rate_limit_exceeded\` | Virtual key RPM cap or upstream free-tier window reached. Respect \`Retry-After\` and \`RateLimit-Reset\` headers or append \`:never-stop\`. |

## Revocation

- **RFC 7009 OAuth 2.0 Token Revocation Endpoint:** Call \`POST ${appUrl}/api/oauth/mcp/revoke\` (\`Content-Type: application/x-www-form-urlencoded\`, body \`token=wsl_live_YOUR_TOKEN\`) to revoke a scoped virtual key programmatically across Neon Postgres and edge KV caches.
- **Self-Serve Console & API Revocation:** Users and authorized first-party sessions can disable, rotate, or permanently delete any \`wsl_live_\` virtual key immediately at \`${appUrl}/keys\` (backed by \`PATCH / DELETE ${appUrl}/api/keys\`), which purges edge KV caches and invalidates the token across all gateway PoPs.
- **Usage & Security Audit Events:** Per-key request telemetry, active provider cooldowns, and recent receipt IDs are exposed to the authenticated account via \`GET ${appUrl}/api/keys/telemetry\`.
`;
}

export async function GET() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const body = buildAuthMarkdown(appUrl, apiBase);
  return new NextResponse(body, {
    status: 200,
    headers: {
      ...AUTH_MD_HEADERS,
      'x-markdown-tokens': String(Math.ceil(body.length / 4)),
    },
  });
}

export async function HEAD() {
  const { appUrl, apiBase } = await resolvePublicPortalUrls();
  const body = buildAuthMarkdown(appUrl, apiBase);
  return new NextResponse(null, {
    status: 200,
    headers: {
      ...AUTH_MD_HEADERS,
      'x-markdown-tokens': String(Math.ceil(body.length / 4)),
    },
  });
}
