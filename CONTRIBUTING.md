# Contributing to Wireseal

Welcome to **Wireseal** — the cryptographically verified free AI API gateway
with Ed25519 receipts, C2SP `tlog-tiles` Merkle transparency logs, and zero
operator AI spend.

We welcome bug reports, provider catalog updates, security hardening, CLI
improvements, and documentation fixes.

---

## No-Core-Gutting Pledge

Wireseal uses an honest open-core dual-license model (`Apache-2.0` for client
SDK/CLI, `AGPL-3.0-only` for server/web). We publicly pledge that **all V3.4+
core features will remain 100% Free and Open-Source Software forever**,
including:

- Dual-protocol OpenAI (`/v1/chat/completions`) and Anthropic (`/v1/messages`)
  gateway proxy with automatic failover
- Ed25519 cryptographic receipt signing, JWKS rotation, and independent client
  verification (`wireseal-verify`)
- RFC 6962 / C2SP `tlog-tiles` Merkle transparency log compaction and
  append-only consistency proofs
- AES-256-GCM BYOK credential vault with `0%` BYOK markup
- Anti-StealC tool-call firewall, SSRF egress guards, and Zero-Data-Retention
  (`X-Wireseal-ZDR-Only`) enforcement
- Continuous authenticity probes, Trust Score telemetry, and the Next.js
  developer portal

Future enterprise-only extensions (if any, such as SAML/SCIM SSO, SOC2 audit
exports, or multi-region dedicated clusters) will live in a separate `ee/`
directory and will never weaken, gate, or remove core open-source features.

---

## Monorepo Structure

```text
wireseal/
├── packages/
│   ├── shared/           # Apache-2.0 — @wireseal/shared: catalog, Ed25519, C2SP Merkle, AES-256-GCM
│   ├── sdk/              # Apache-2.0 — @wireseal/sdk: zero-dep TypeScript/JS SDK + offline verifier
│   ├── ai-sdk-provider/  # Apache-2.0 — @wireseal/ai-sdk-provider: native Vercel AI SDK v6 ProviderV3
│   ├── cli/              # Apache-2.0 — @wireseal/cli: interactive setup, run, chat & MCP bridge CLI
│   ├── verify-cli/       # Apache-2.0 — wireseal-verify: standalone zero-dep verification & init CLI
│   ├── python-sdk/       # Apache-2.0 — wireseal (PyPI): zero-dep sync + AsyncWireseal Python 3.10+ SDK
│   └── db/               # AGPL-3.0-only — @wireseal/db: Drizzle ORM (Neon Postgres) & D1 schema
├── apps/
│   ├── gateway/          # AGPL-3.0-only — Cloudflare Worker (Hono): OpenAI/Anthropic/MCP gateway
│   ├── verifier/         # AGPL-3.0-only — Cloudflare Worker: authenticity probes & Merkle compactor
│   └── web/              # AGPL-3.0-only — Next.js 16 developer portal + Better Auth
├── scripts/
│   ├── add-spdx-headers.mjs       # Idempotent SPDX license header tool
│   └── check-oss-boundaries.mjs   # CI boundary, SPDX, and secret hygiene checker
└── docs/                 # Architecture decisions, modifiers, cryptography & self-hosting guides
```

---

## Local Development

### Prerequisites

- **Node.js** `>= 20` (CI runs Node 22)
- **pnpm** `12.x` (`corepack enable` or `npm i -g pnpm`)

### Common Commands

```bash
# Install dependencies
pnpm install

# Verify OSS license boundaries, SPDX headers, and secret hygiene
pnpm run check:oss

# Type-check all packages and apps
pnpm typecheck

# Run full Vitest test suite
pnpm test

# Build all packages and apps (including standalone wireseal-verify bundle)
pnpm build

# Start local dev servers
pnpm dev
```

### Targeted Package Commands

```bash
pnpm --filter @wireseal/shared test
pnpm --filter @wireseal/sdk test
pnpm --filter @wireseal/ai-sdk-provider test
pnpm --filter wireseal-verify build && pnpm --filter wireseal-verify test
pnpm --filter @wireseal/cli build && pnpm --filter @wireseal/cli test
python3 -m unittest discover -s packages/python-sdk/tests -v
pnpm --filter @wireseal/gateway test
pnpm --filter @wireseal/verifier test
pnpm --filter @wireseal/web test
```

---

## Licensing, SPDX Headers & Cross-Boundary Rules

Every TypeScript source file (`.ts` / `.tsx`) under `packages/*/src` and `apps/*/src` (and Python source files under `packages/python-sdk`) must carry an exact SPDX license header within the first 5 lines:

| Directory | Required SPDX Header |
| --- | --- |
| `packages/shared/src/**` | `// SPDX-License-Identifier: Apache-2.0` |
| `packages/sdk/src/**` | `// SPDX-License-Identifier: Apache-2.0` |
| `packages/ai-sdk-provider/src/**` | `// SPDX-License-Identifier: Apache-2.0` |
| `packages/cli/src/**` | `// SPDX-License-Identifier: Apache-2.0` |
| `packages/verify-cli/src/**` | `// SPDX-License-Identifier: Apache-2.0` |
| `packages/python-sdk/**/*.py` | `# SPDX-License-Identifier: Apache-2.0` |
| `packages/db/src/**` | `// SPDX-License-Identifier: AGPL-3.0-only` |
| `apps/gateway/src/**` | `// SPDX-License-Identifier: AGPL-3.0-only` |
| `apps/verifier/src/**` | `// SPDX-License-Identifier: AGPL-3.0-only` |
| `apps/web/src/**` | `// SPDX-License-Identifier: AGPL-3.0-only` |

> **Next.js / Shebang rule:** If line 1 is `#!/usr/bin/env node`, `'use client';`,
> or `'use server';`, place the `// SPDX-License-Identifier: ...` comment on
> line 2 so Node.js shebangs and Next.js directives remain valid.

Run `node scripts/add-spdx-headers.mjs` to add missing headers automatically,
then verify with `pnpm run check:oss`.

### Strict Anti-Contamination Rule

**Apache-2.0 packages (`packages/shared`, `packages/sdk`, `packages/ai-sdk-provider`,
`packages/cli`, `packages/verify-cli`, and `packages/python-sdk`) MUST NEVER
import from AGPL-3.0 packages (`@wireseal/db`, `packages/db/`, `apps/*`, or
`ee/`).** This keeps all client SDKs, providers, and verification CLIs cleanly permissive for
commercial and open-source consumers alike. `pnpm run check:oss` enforces this
rule on every PR.

### Zero-Operator-AI-Spend & Secret Hygiene

- Never commit real API keys, Cloudflare D1/KV/Hyperdrive UUIDs, Turnstile keys,
  or personal `*.workers.dev` subdomains into tracked files.
- Keep local staging overrides in gitignored `wrangler.staging.local.jsonc` or
  `.env.local`.
- Do not introduce operator-paid upstream AI keys into the gateway.

---

## Pull Request & 1-Comment CLA Workflow

1. Fork the repository and create a topic branch from `main`.
2. Make focused changes and add Vitest coverage for new behavior or bug fixes.
3. Run `pnpm run check:oss && pnpm typecheck && pnpm test && pnpm build`.
4. Open a Pull Request using the PR template.
5. To sign our Harmony-1.0 Contributor License Agreement ([CLA.md](CLA.md)),
   reply on your PR with a single comment:
   ```text
   I have read the CLA Document and I hereby sign the CLA
   ```
   You retain copyright to your work; signing is only needed once. (Automated
   first-PR greeting comments are disabled on `pull_request_target`.)

---

## Code of Conduct

All contributors and maintainers are expected to abide by our
[Code of Conduct](CODE_OF_CONDUCT.md).
