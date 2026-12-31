<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal Stepped Harness Seal emblem" src="docs/assets/wireseal-logo-static.png" width="52">
</picture>

<h1>Wireseal</h1>

<p>
  <strong>Let's Encrypt + Certificate Transparency for Free AI Inference.</strong><br />
  Stack recurring zero-card <code>$0.00</code> free AI tiers across 1-Click OAuth providers and BYOK into one OpenAI, Anthropic, Responses, MCP, Decision, and multimodal gateway — with RAM-only <code>:redact</code> secret scrubbing, fail-closed <code>:zdr</code>, Anti-StealC tool firewall, Ed25519 receipts, an RFC 6962 Merkle log for persisted receipts, and 0% BYOK markup.
</p>

<p>
  <a href="https://github.com/arshiaxbt/wireseal/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/arshiaxbt/wireseal/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <a href="https://www.bestpractices.dev/projects/18713"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/18713/badge"></a>
  <a href="https://www.npmjs.com/package/@wireseal/sdk"><img alt="npm @wireseal/sdk" src="https://img.shields.io/npm/v/@wireseal/sdk?style=flat-square&label=%40wireseal%2Fsdk&color=10B981"></a>
  <a href="https://pypi.org/project/wireseal/"><img alt="PyPI wireseal" src="https://img.shields.io/pypi/v/wireseal?style=flat-square&label=pypi%20wireseal&color=059669"></a>
  <a href="LICENSE"><img alt="Server License: AGPL-3.0-only" src="https://img.shields.io/badge/Server-AGPL--3.0--only-18181B?style=flat-square"></a>
  <a href="LICENSE-APACHE-2.0"><img alt="SDK & CLI License: Apache-2.0" src="https://img.shields.io/badge/SDK%20%26%20CLI-Apache--2.0-10B981?style=flat-square"></a>
</p>

<p>
  <a href="https://wireseal.dev">Portal</a> ·
  <a href="https://wireseal.dev/observatory">Observatory</a> ·
  <a href="https://status.wireseal.dev">Status</a> ·
  <a href="https://wireseal.dev/verify">Verifier</a> ·
  <a href="https://wireseal.dev/developers">Docs</a> ·
  <a href="https://wireseal.dev/openapi.json">OpenAPI 3.1</a> ·
  <a href="https://github.com/arshiaxbt/wireseal/discussions">Discussions</a> ·
  <a href="https://x.com/Wireseal">@Wireseal</a>
</p>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png">
  <img alt="Wireseal — Cryptographically Verified Free AI API Gateway" src="docs/assets/hero-dark.png" width="100%">
</picture>

## Try It in 10 Seconds (Zero Signup)

Verify the live RFC 6962 C2SP Merkle transparency log right now, or auto-configure your coding IDE (`Claude Code`, `Grok Build`, `Cline`, `OpenCode`, `Codex CLI`, `Windsurf`, `Zed`, `Continue`, `Aider`, `Roo Code`):

```bash
# 1. Fetch the checkpoint and JWKS, then verify the signature locally (no account)
npx wireseal-verify log-verify --api https://api.wireseal.dev

# 2. Auto-configure your IDE with Never-Stop failover & receipt checks
npx @wireseal/cli init --client claude-code

# 3. Install the official agent skill for Claude Code / Grok Build / Codex / OpenCode
npx skills add arshiaxbt/wireseal
```

`log-verify` saves the first verified checkpoint locally. On later runs it checks for rollback or a conflicting root and downloads hash tiles as needed to verify append-only growth. Both the CLI and the SDKs perform the cryptographic checks locally. A fully offline check requires saved inputs, including trusted public keys and any Merkle proofs.

**Homebrew**

```bash
brew tap arshiaxbt/tap
brew install wireseal
```

> **Stacking Zero-Card Free Quotas (`$0.00` AI Spend, `0%` BYOK Markup):**
> - A single free tier (such as OpenRouter's `$0` tier at `50 req/day`) often exhausts mid-session.
> - Wireseal stacks your connected **1-Click OAuth providers**, **default-on zero-signup pools**, and **personal BYOK keys** behind automatic `402`/`429` failover (`wireseal/never-stop`), deriving per-provider quota windows dynamically from the shared catalog ([`@wireseal/shared/provider-quotas`](packages/shared/src/provider-quotas.ts)) and live upstream `x-ratelimit-*` headers.
> - Estimate daily request & token capacity for your exact connected stack in the **[Pool Advisor & Quota Calculator](https://wireseal.dev/keys)** or inspect live routes at **[wireseal.dev/models](https://wireseal.dev/models)** — and stretch eligible non-streaming calls further with **`:cache`**, **`:compact`**, and session-sticky prompt caching.

---

## Why Wireseal

Two reasons developers avoid free AI tiers — and how Wireseal solves both together:

1. **Fragmented quotas:** Free tiers stop at `50` requests per day and break mid-task. Wireseal stacks 1-Click OAuth providers, zero-signup pools, and up to `100` AES-256-GCM BYOK slots behind one `wsl_live_` key with deterministic `402`/`429` failover (`wireseal/never-stop`, `:never-stop`, or custom `wireseal/combo/<slug>`).
2. **Zero trust in free proxies:** Developers skip free frontier pools because they fear leaked API keys, silent model downgrades, stealth quantization, or forged tool calls. Wireseal strips secrets in RAM before egress (`:redact`), enforces fail-closed Zero-Data-Retention (`:zdr` → `HTTP 422`), blocks undeclared tool calls (`Anti-StealC`), and signs inference receipts with **Ed25519**. Persisted receipts can be checked for inclusion after the next log compaction.

| Capability | **Wireseal** | OpenRouter | Cloudflare AI GW / Portkey | LiteLLM |
| :--- | :---: | :---: | :---: | :---: |
| 1-Click Zero-Card OAuth + `Never-Stop` `402`/`429` failover | **Yes** | Partial | Manual | Manual |
| Reversible RAM-only Secret & PII Shield (`:redact`, JSON + SSE) | **Yes** | No | Enterprise / Plugin | Plugin |
| Per-response Ed25519 receipts + RFC 6962 C2SP Merkle log | **Yes** | No | No | No |
| Anti-StealC streaming tool-call firewall + fail-closed `:zdr` | **Yes** | No | Guardrail Plugin | Plugin |
| `$0` Edge Cache (`:cache`), `:compact`, zero-key `:online` search | **Yes** | Paid (`$4/1K`) | Cache Only | Redis / Plugin |
| Scoped Keys (RPM/RPD/TPD, expiry, allowlists) + Broadcast OTLP/Langfuse | **Yes** | Yes | Yes | Yes |
| BYOK Vault & Markup | **100 slots · `0%`** | `5%` overage | SaaS / Usage | `0%` (VPS) |
| Self-Hosting | **Docker · Railway · CF Workers + Neon** *(infra tier-dependent)* | SaaS only | Managed / SaaS | VPS / Docker |

**When to use Wireseal vs. OpenRouter/Portkey:**
- **Use Wireseal** when you want `$0.00` recurring free models across multiple zero-card pools, `0%` BYOK markup, RAM-only secret redaction before calling non-ZDR hosts, or a signed record of the gateway’s routing observations.
- **Use OpenRouter or Portkey** when you want one prepaid billing wallet for paid proprietary APIs or enterprise SLA contracts. Wireseal is not a credit reseller and enforces **Zero-Operator-AI-Spend**.

---

## Quickstart (SDKs, Vercel AI SDK, Python & MCP)

Mint a free scoped key at [wireseal.dev/keys](https://wireseal.dev/keys) (or import an existing `.env` file in one paste):

### TypeScript (`@wireseal/sdk`) & Native Vercel AI SDK (`@wireseal/ai-sdk-provider`)

```bash
npm install @wireseal/sdk
```

```ts
import { createWiresealClient, WiresealError } from '@wireseal/sdk';

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { compact: true },
  sessionId: 'agent_session_01',
});

const { data, meta } = await client.chat.completions.create({
  model: 'wireseal/never-stop:zdr:redact',
  messages: [{ role: 'user', content: 'Summarize Wireseal receipts in one sentence.' }],
  headers: { 'X-Wireseal-Persist-Receipt': 'true' },
});
console.log(data.choices[0]?.message.content, meta.receiptId, meta.servedProvider);

if (meta.receiptId) {
  try {
    const verified = await client.receipts.verify(meta.receiptId);
    console.log(verified.valid, verified.matchedKid, verified.reason);
  } catch (error) {
    if (!(error instanceof WiresealError) || error.status !== 404) throw error;
    console.warn('Receipt unavailable. Retry this ID later.', meta.receiptId);
  }
}
```

By default the gateway stores a 1% sample of ordinary receipts. The header requests storage for this call. A 404 can mean storage is pending, the write failed or the receipt expired. Retry the lookup with bounded backoff. Verification by ID fetches the receipt and JWKS. The [TypeScript](packages/sdk/README.md) and [Python](packages/python-sdk/README.md) SDKs also accept a complete receipt and trusted keys for local verification.

For signed SSE streams, read the `: wireseal-receipt {...}` comment **before** the terminal frame (`data: [DONE]` or Anthropic `event: message_stop`). This summary and the HTTP headers omit some signed fields. See the [receipt format](docs/CRYPTOGRAPHY.md).

**Privacy and caching.** `:redact` masks recognized secrets in supported content in RAM. It does not enable `:zdr`; request both (`:zdr:redact`) for private code. Response caching (`:cache`) **always bypasses (`X-Wireseal-Cache: BYPASS`) on streaming requests (`stream: true`) and on active `:redact` requests (even when zero secrets are matched)**, as well as when `:zdr`, `:online`, or `X-Wireseal-Cache: no-store` is active. Send `X-Wireseal-Cache: no-store` to opt out even when caching is enabled on the key. See the [cache rules](docs/MODIFIERS.md#response-cache).

The [native provider](packages/ai-sdk-provider) in this tree targets Vercel AI SDK v6 (`ai@6`, provider 2.x, `ProviderV3`). Provider 1.x targets AI SDK v5. Use the matching major versions for per-request `providerMetadata.wireseal`:

```bash
npm install ai@6 @wireseal/ai-sdk-provider@2
```

```ts
import { generateText } from 'ai';
import { createWiresealProvider } from '@wireseal/ai-sdk-provider';

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, redact: true, zdr: true },
});

const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/auto'),
  prompt: 'Audit this TypeScript diff for race conditions.',
});
console.log(text, providerMetadata?.wireseal);
```

### Python (`wireseal` — Sync + `AsyncWireseal`, 0 Mandatory Deps)

```bash
pip install wireseal
# Optional OpenAI/httpx extras: pip install "wireseal[openai]"
```

```python
import os
from wireseal import Wireseal, AsyncWireseal

client = Wireseal(api_key=os.environ["WIRESEAL_API_KEY"], session_id="py_agent_01")
res = client.chat_completions(
    model="wireseal/never-stop",
    messages=[{"role": "user", "content": "Check today's C2SP transparency log."}],
    redact=True,
    zdr=True,
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider)
```

### GitHub Action (`$0.00` Verified PR Code Review)

Run automated Pull Request reviews with `:redact` secret scrubbing, optional fail-closed `:zdr`, and local Ed25519 signature checks using the [Wireseal action](https://github.com/arshiaxbt/wireseal-action).

```yaml
- uses: arshiaxbt/wireseal-action@6a5927e93e45fc460e10fb6081e39a9f3bcd4ab8 # v1.1.0
  with:
    wireseal-api-key: ${{ secrets.WIRESEAL_API_KEY }}
```

### Self-Host in 1 Click (Railway · Render · Docker · Cloudflare)

<p>
  <a href="https://railway.com/deploy/xEMd_h"><img src="https://railway.com/button.svg" alt="Deploy on Railway" height="36"></a>
  &nbsp;
  <a href="https://render.com/deploy?repo=https://github.com/arshiaxbt/wireseal"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render" height="36"></a>
  &nbsp;
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/gateway"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" height="36"></a>
</p>

Run the non-root gateway container (`ghcr.io/arshiaxbt/wireseal:latest`) on loopback. Generate a key once and keep it in your secret manager for subsequent starts.

```bash
export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"
docker run -d --name wireseal -p 127.0.0.1:8787:8787 \
  -e WIRESEAL_SELFHOST_API_KEY ghcr.io/arshiaxbt/wireseal:latest
# From a checkout, use docker compose up -d --build instead of docker run.

curl -fsS http://127.0.0.1:8787/ready
curl -fsS -H "Authorization: Bearer $WIRESEAL_SELFHOST_API_KEY" http://127.0.0.1:8787/v1/jwks
```

The standalone defaults keep receipts in memory and generate a temporary signing key. Both are lost on restart. See [durable receipt storage and signing keys](docker/README.md#storage-and-signing-keys).

With a key configured, send it as a Bearer token or `x-api-key` on `/v1/*`. A stateless upstream `X-Provider-Key` is separate. Use `/health` for liveness and `/ready` for signing readiness. On Railway, keep `HOST=::` for Private Networking and target the injected `PORT` (normally **8080**, local Docker **8787**).

[Railway, Render & Docker Guide](https://wireseal.dev/guides/deploy-on-railway) · [Full Docker, Bun & 3-Worker Cloudflare Guide](docs/SELF_HOSTING.md)

### Remote MCP Server & Glama Inspector

Connect directly over Streamable HTTP (`https://api.wireseal.dev/mcp` · OAuth 2.1 PKCE + Bearer) or run `npx @wireseal/cli mcp` for local stdio agents. Browse tools and health checks on [Glama](https://glama.ai/mcp/servers/arshiaxbt/wireseal):

<a href="https://glama.ai/mcp/servers/arshiaxbt/wireseal">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/arshiaxbt/wireseal/badge" alt="Wireseal MCP server" />
</a>

<p>
  <a href="https://m8ven.ai/mcp/arshiaxbt-wireseal-hdaz6v?s=readme&mp=tqp500._m_97LcEXvbfijf5s5MGpy"><img alt="M8ven Score" src="https://m8ven.ai/badge/mcp/arshiaxbt-wireseal-hdaz6v?v=a276d26d4b574d726ec652242d6b5278"></a>
  <a href="https://mcprush.com/to/wireseal-verified-free-ai-gateway-mcp?ref=badge"><img alt="Wireseal on mcprush" src="https://mcprush.com/badge/wireseal-verified-free-ai-gateway-mcp/score.svg"></a>
  <a href="https://mcpservers.org/servers/arshiaxbt/wireseal"><img alt="Listed on mcpservers.org" src="https://mcpservers.org/badge.svg"></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-arshiaxbt-wireseal-8ccce542"><img src="https://mcp-index.tensorblock.co/v1/servers/github-arshiaxbt-wireseal-8ccce542/badge.svg" alt="Indexed on TensorBlock MCP Index" /></a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light)" srcset="docs/assets/terminal-verify-light-static.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/terminal-verify-dark-static.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/terminal-verify-dark.gif" type="image/gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/terminal-verify-light.gif" type="image/gif">
  <img alt="Terminal verification of a Wireseal Ed25519 receipt, C2SP Merkle proof, and Anti-StealC check" src="docs/assets/terminal-verify-dark-static.png" width="100%">
</picture>

---

## Deep-Dive Documentation

- **[Modifiers, Virtual Aliases & Routing](docs/MODIFIERS.md)** — `:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`, granular `provider` preferences, and session-sticky prompt caching.
- **[Cryptography & Transparency Log](docs/CRYPTOGRAPHY.md)** — Ed25519 receipts, RFC 6962 C2SP `tlog-tiles`, JWKS, local verification, Anti-StealC firewall, and AES-256-GCM vault encryption.
- **[Self-Hosting Guide](docs/SELF_HOSTING.md)** — 1-command `docker compose up -d`, standalone Node/Bun, or 3-Worker Cloudflare Workers + [Neon Serverless Postgres](https://neon.com) deployment (`0%` BYOK markup and Zero-Operator-AI-Spend; hosting infrastructure costs depend on your workload and cloud/VPS tier, starting on Cloudflare & Neon free tiers for low-volume personal use).
- **[Live Observatory](https://wireseal.dev/observatory)** · **[Changelog](CHANGELOG.md)** · **[Roadmap](ROADMAP.md)** · **[Live Machine Docs (`llms-full.txt`)](https://wireseal.dev/llms-full.txt)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview-light.png">
  <img alt="Wireseal Portal — Live-verified free AI model catalog with cryptographic signature inspector and failover pools" src="docs/assets/preview-dark.png" width="100%">
</picture>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Agent<br/>@wireseal/sdk · AI SDK · Python · CLI · MCP"] -->|"OpenAI / Anthropic / MCP"| Gateway["Wireseal Gateway<br/>Hono Worker · 8 Modifiers · Live Telemetry Router<br/>Scoped Keys (RPM/RPD/TPD) · Anti-StealC · Ed25519"]
    Gateway -->|"User OAuth / BYOK<br/>0% Markup"| Upstreams["Zero-Card $0 Providers<br/>1-Click OAuth · Zero-Signup · BYOK Vault"]
    Gateway -->|"Receipts + Telemetry"| Store["D1 + Neon Postgres<br/>C2SP tlog-tiles · USAGE_AE"]
    Gateway -.->|"ctx.waitUntil()"| Obs["Broadcast Observability<br/>OTLP · Langfuse · PostHog · Webhooks"]
    Verifier["Wireseal Verifier<br/>15m Merkle Compactor · BYOK Probes"] <-->|"RPC"| Store
    Web["Next.js 16 Portal<br/>wireseal.dev · /observatory · /keys · /verify"] <--> Store
```

---

## Packages, Releases & Licensing

Wireseal uses a Day-1 **Hybrid Open-Core** split so teams can embed SDKs, providers, and cryptographic verification anywhere under **Apache-2.0**, while the hosted gateway and portal remain transparent **AGPL-3.0-only**. Published client packages version independently on npm/PyPI, whereas internal monorepo workspaces (`apps/*` and `packages/db`) keep `"private": true` (`0.1.0` package manifests) and ship together under the `v8.0.x` product release:

| Workspace / Package | Distribution / Release | License | Role |
| :--- | :---: | :---: | :--- |
| [`@wireseal/shared`](packages/shared) | npm `4.1.0` | [Apache-2.0](packages/shared/LICENSE) | Model catalogs, modifiers, Ed25519 receipts, RFC 6962 Merkle, AES-256-GCM |
| [`@wireseal/sdk`](packages/sdk) | npm `2.5.1` | [Apache-2.0](packages/sdk/LICENSE) | Zero-dependency TypeScript/JS SDK with local Ed25519 verification |
| [`@wireseal/ai-sdk-provider`](packages/ai-sdk-provider) | npm `2.1.1` | [Apache-2.0](packages/ai-sdk-provider/LICENSE) | Native Vercel AI SDK v6 (`ProviderV3` / `LanguageModelV3` / `EmbeddingModelV3` / `ImageModelV3`) |
| [`wireseal`](packages/python-sdk) *(PyPI)* | PyPI `2.5.1` | [Apache-2.0](packages/python-sdk/LICENSE) | Sync + `AsyncWireseal` Python 3.10+ SDK (`py.typed`, all 17 endpoints) |
| [`@wireseal/cli`](packages/cli) | npm `4.8.0` | [Apache-2.0](packages/cli/LICENSE) | Official developer CLI (`init`, `login`, `run`, `audit`, `migrate`, `keys`, `doctor`, `completion`, `models`, `usage`, `chat`, `mcp`) |
| [`wireseal-verify`](packages/verify-cli) | npm `4.8.0` | [Apache-2.0](packages/verify-cli/LICENSE) | Standalone zero-dep Ed25519 & C2SP Merkle verifier, gateway auditor + local stdio MCP bridge |
| [`@wireseal/db`](packages/db) | Private (`0.1.0` manifest · `v8.0.x` release) | [AGPL-3.0-only](packages/db/LICENSE) | Drizzle schemas for Neon Postgres, D1 receipt store & R2 NDJSON shards |
| [`@wireseal/gateway`](apps/gateway) | Private (`0.1.0` manifest · `v8.0.x` release) | [AGPL-3.0-only](apps/gateway/LICENSE) | Cloudflare Worker OpenAI/Anthropic/MCP/Decision/Multimodal gateway |
| [`@wireseal/verifier`](apps/verifier) | Private (`0.1.0` manifest · `v8.0.x` release) | [AGPL-3.0-only](apps/verifier/LICENSE) | C2SP Merkle compactor & opt-in BYOK TrustScore probe verifier |
| [`@wireseal/web`](apps/web) | Private (`0.1.0` manifest · `v8.0.x` release) | [AGPL-3.0-only](apps/web/LICENSE) | Next.js 16 portal, `/observatory`, `/keys`, `/verify`, `/kyoto`, WebMCP (12 languages incl. FA/AR RTL) |

- **No-Core-Gutting Pledge:** Core gateway routing, Ed25519 signing, C2SP Merkle logging, `0%`-markup BYOK vault, all 8 modifiers, Anti-StealC firewall, and portal features remain open source forever ([CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge)).
- **Commercial AGPL-3.0 Dual License:** Need to embed Wireseal Gateway (`apps/*` or `packages/db`) inside closed-source software without `AGPL-3.0-only` copyleft obligations, or want custom commercial terms / SLA? See [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md) or email [`support@wireseal.dev`](mailto:support@wireseal.dev).
- **Support Hosting (`0%` BYOK Markup):** Wireseal is free with `0%` BYOK markup. Optional crypto support for Cloudflare/Neon hosting (ETH / USDC on Ethereum, Base, or Arbitrum): **`0xarshia.eth`** (`0xcd0b67a61e5e8f4616c19e421e929813b6d947df`).
- **Sponsor Wireseal:** Founding Sponsors (`$150/month`) support open-source hosting and maintenance via direct USDC on Base, Optimism, Arbitrum, or Ethereum (`0xarshia.eth`) or a Request Finance invoice via [`support@wireseal.dev`](mailto:support@wireseal.dev) ([`funding.json`](https://wireseal.dev/funding.json)). Sponsorship never changes model rankings, routing priority, or fail-closed `:zdr` enforcement.
- **Open-Source Supporters:** Visual regression testing in CI is sponsored by [Argos](https://argos-ci.com?utm_source=wireseal&utm_campaign=oss). External uptime monitoring and our [live status page](https://status.wireseal.dev) are provided by [12happy](https://12hpy.com).

  <a href="https://argos-ci.com?utm_source=wireseal&utm_campaign=oss"><img src="https://argos-ci.com/badge.svg" alt="Covered by Argos Visual Testing"></a> [![Wireseal Status](https://www.12hpy.com/badge/wireseal.svg)](https://status.wireseal.dev)
- **Trademarks & Security:** Forks must rename per [TRADEMARK.md](TRADEMARK.md). Contributors retain copyright under Harmony-1.0 ([CLA.md](CLA.md)). Report vulnerabilities privately via [SECURITY.md](SECURITY.md) (48h SLA).
