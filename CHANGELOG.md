# Changelog

All notable changes to Wireseal are documented in this file.

## [v8.0.0] - 2026-12-31

*Versioning note: `v8.0.0` unifies gateway, portal, and discovery SemVer monotonically above earlier `v7.x` milestone tags.*

### Added
- **Official Arena (`CC BY 4.0`) Benchmark Engine:** Replaced hand-typed model scores with calibrated rankings derived from HuggingFace's `lmarena-ai/leaderboard-dataset` Parquet snapshots (`scripts/sync-benchmarks.mjs`, daily `.github/workflows/sync-benchmarks.yml`, `@wireseal/shared@4.1.0` `ARENA_BENCHMARK_META` / `getModelBenchmark()`). Ranks all 34 matched LLMs by empirical OLS `compositeElo` (`Google` -> `DeepSeek` -> `Z.ai GLM` -> ... -> `Meta`), caps unbenchmarked models at `<= 70` below all ranked models, attaches Arena Image Elo to FLUX.2 models, and surfaces official Arena Elo badges and `CC BY 4.0` attribution across `/v1/models`, `/models`, `/models/[...slug]`, `/llms.txt`, and `/openapi.json`.
- **Transparency Publication Status & Offline Diagnostics:** Added `GET /v1/transparency/publication` with cross-isolate storage-RTT/clock-skew protection (`P1-1`) and client clock-skew tolerance (`P2-1`) in `/status`, plus private offline `wireseal doctor --report` diagnostics (`wireseal.doctor/v1`) across `@wireseal/cli@4.8.0` and `wireseal-verify@4.8.0`.
- **Expanded Zero-Card Catalog, ZDR & Runtime Quarantine:** Added Cloudflare Workers AI ZDR models, restored documented ZDR on `munito` and `moondream` (`STRICT_ZDR_PROVIDER_ALLOWLIST`), expanded `GPT-OSS 120B/20B` across Cloudflare ZDR + Groq + Vaaya and `perplexity/pplx-decider-v1.3:free` across Munito `/systemone` EU ZDR, added `OCR.space`, `OpenAlex`, and `Tavily` BYOK support (`wireseal_web_search` MCP tool), pruned paid-gated `inferaft` and Malibu's paid-gated DeepSeek route, and added automated `paid_flip` runtime quarantine.

### Fixed & Improved
- **Portal UI, RTL & Accessibility Polish:** Refined workspace header banners, single-row desktop chat chips, Persian `/connect` headings, RTL footer list alignment, `/models` ZDR toggle OFF state, `meta-llama/*` brand grouping under Meta, and WCAG AA contrast on `/status` idle sparklines and filter tabs (211/211 Playwright & Axe checks green).
- **Security, Telemetry & CI Hygiene:** Upgraded opt-in `/chat` tab session key storage to WebCrypto AES-256-GCM backed by a non-extractable `CryptoKey` with monotonic sequence guards, resolved all open CodeQL High alerts (`#128`–`#134`) and Dependabot advisories (`ws@8.23.4`, `glob@15.0.20`), filtered non-actionable client Sentry noise (`WIRESEAL-K`/`WIRESEAL-J`), fixed daily free-model scanner hold exits, and added `/funding.json` + `.well-known/funding-manifest-urls` for `FLOSS/fund` alongside `/robots.txt` and canonical SEO fixes.
- **Coordinated Package Releases:** Published `@wireseal/shared@4.1.0`, `@wireseal/cli@4.8.0`, `wireseal-verify@4.8.0`, `@wireseal/sdk@2.5.1`, `@wireseal/ai-sdk-provider@2.1.1`, and PyPI `wireseal==2.5.1`.

## [v5.5.0] - 2026-12-30

### Added
- **Inferaft Zero-Card Non-ZDR BYOK Provider:** Added `inferaft` routing `deepseek/deepseek-v4.1-flash-1214` with `upstream-logs-no-train` privacy classification (excluded from `:zdr` fail-closed with HTTP `422`), plus credential testing and CLI/catalog parity.
- **CLI Client Compatibility Diagnostics (`wireseal doctor`):** Added `--client`, `--url`, `--live`, and `--json` diagnostics across `@wireseal/cli@4.7.0` and `wireseal-verify@4.7.0`.
- **Web Portal Guides & Demos:** Added `/guides/helicone-to-wireseal`, Inferaft FAQ coverage, Route Replay and Kyoto Lab interactive demos, and first-verified-request UX improvements.

### Fixed & Improved
- **Gateway & Verifier Performance and Hardening:** Skipped `JSON.parse` on SSE chunks with null `finish_reason` and `usage`, switched receipt hashing to zero-copy `utf8ToBytes` and `sha256Hex` with `HEX_TABLE`, parallelized KV and Durable Object lookups, memoized frozen Never-Stop chains, bounded standalone in-memory limiter growth, and fixed RFC 9421 field preservation, Durable Object quota retries/day settlement, and Merkle/D1/R2 compaction durability.
- **Web Portal Footprint & Code Quality:** Replaced `@scalar/api-reference-react` (`-241` packages) with a native OpenAPI 3.1 explorer, removed `motion/react` from `/` and 11 public routes (`-59%` static assets, `8.46 MB` to `3.48 MB`), pruned `1,908` dead i18n strings, cleared `oxlint` warnings and Knip unused exports across the monorepo, and hardened CI workflows (`release.yml` strict tag resolution, native multi-arch `Dockerfile`, folded promptfoo and canary checks).
- **SDKs & Packaging:** Hardened streaming, error boundaries, and receipt verification across `@wireseal/sdk@2.5.0`, `@wireseal/ai-sdk-provider@2.1.0`, and PyPI `wireseal==2.5.0`.

### Breaking Changes
- **`@wireseal/shared@4.0.0`:** `MediaProviderFreeDefault.limit` is now `number | null` to represent fair-use media tiers accurately without fabricated numeric caps (for example, `fish-audio` uses `{ limit: null, unit: 'req', period: 'fair-use' }`).

## [v5.4.0] - 2026-12-29

### Added
- **Pre-First-Byte Hedging (`:fast` / `:never-stop:fast`):** Automatically hedges slow free-tier primary routes before the first SSE/response byte arrives using adaptive live `p95TtftMs` delays (`1200–4500ms`), aborts and drains losing streams cleanly, preserves fail-closed `:zdr` isolation, attributes Observatory TTFT accurately to the winning hop across HTTP and MCP, and exposes `X-Wireseal-Hedged` and `X-Wireseal-Hedge-Delay-Ms` headers.
- **Dry-Run Route Explainer (`GET`/`POST /v1/route/explain`):** Authenticated `<10ms` zero-inference route explainer returning ordered eligible candidates, parsed modifiers, Featureflip flag state, and machine-readable skip reasons (`zdr_excluded`, `killed_by_flag`, `cooldown`, `health_pruned`, `missing_byok_key`, `opt_in_required`, `available_false`) without calling upstream LLMs.
- **Featureflip Pro Edge Runtime Controls (`@featureflip/edge`):** Lazy Cloudflare Workers singleton with zero network calls when `FEATUREFLIP_SERVER_KEY` is unset, powering live provider kill-switches (`gateway-provider-kill-switches`, enforced across dispatch, `/v1/models`, and MCP `wireseal_can_run`), `:fast` hedging rollouts, and `/v1/route/explain` toggles without redeploying Workers.
- **OpenRouter & LiteLLM Audit + 30-Second Migration CLI (`wireseal-verify@4.6.0` · `@wireseal/cli@4.6.0`):**
  - `npx wireseal-verify audit --url <endpoint>` probes any OpenAI-compatible gateway for TLS, SSRF-safe routing, JWKS/C2SP checkpoints, Ed25519 receipt authenticity (bound to request SHA-256 and receipt ID), IETF `RateLimit-*` headers, streaming TTFT, and silent model swaps without leaking ambient env keys.
  - `npx @wireseal/cli migrate --from openrouter|litellm` scans `.env*`, `litellm_config.yaml`, `docker-compose.yml`, and JSON configs in `--dry-run` by default (redacting all secrets) and writes symlink-safe `0600` backups under `~/.wireseal/backups/` on `--apply`.
  - Added `wireseal keys` shortcut command and updated shell completions.
- **Standalone GitHub Action (`arshiaxbt/wireseal-action@v1`):** Zero-dependency Node 24 Apache-2.0 PR code reviewer powered by Wireseal BYOK (`:redact` on by default, fork-PR safe, sticky comment updates, and verifiable `Signed by Wireseal · Verify receipt` footer).

### Fixed & Improved
- **Microsoft Clarity UX Polish & Unified Navigation:** Resolved top dead-click and rage-click friction hotspots on `/connect` (`?model=` slug matching, click-to-copy fields, `<dialog>` guard), `/models/[...slug]` (click-to-copy inline chips), `/models?tab=my-access` empty state, `/free/*` above-the-fold CTAs, `/` clickable scroll cue, and `/keys` Mobile Chrome `CSS.escape` guards; unified `Status ↔ Observatory` and `Verify ↔ Kyoto Lab` via clean two-tab switchers while keeping the 5-item sidebar minimal and footer unchanged.
- **GitHub Security Hardening:** Resolved all 10 open CodeQL High alerts (`js/polynomial-redos` linear loops in admin controls & i18n routing, `actions/cache-poisoning` in `release.yml`, and 5 test assertions) and fixed `CLA Assistant` `pull_request_target` startup failures.

## [v5.3.1] - 2026-12-29

### Fixed & Hardened (3-Model Full-System Audit Remediation)
- **Gateway Routing, Catalog Integrity & Observatory Accuracy:** Separated explicit BlockRun `available: false` exclusion from paid-flip detection, failed closed on authoritative zero-free-model catalogs, rejected AI Horde HTTP `202` pending jobs before completion signing (preventing signed empty completions), eliminated silent-swap double observation resets, fixed Observatory D1 attribution by `(model_served, upstream_provider)` excluding incident receipts from 100% success rates, preserved `:zdr` cooldown/outage `429`/`503` semantics when connected ZDR routes exist, scrubbed media URLs under `:redact` on `/v1/ocr`, `/v1/3d/generations`, and `/v1/videos/generations`, validated multimodal `/v1/embeddings` URLs, bounded `:online` search reads, wrapped `QuotaCoordinatorDO` calls with transient retry + `keyDayCache` pruning, and guarded optional edge-cache reads on `/v1/transparency/*`.
- **Self-Hosted Auth, MCP & Verifier Hardening:** Extended `WIRESEAL_SELFHOST_API_KEY` protection to `/mcp` and `/docs/mcp`, validated `Host`/`req.url` and raised `/v1/audio/transcriptions` body cap to 25 MiB in `standalone.ts`, enforced `ev.source === window.parent` and `checkpoint_valid` in SEP-1865 MCP Apps, fixed `quantization` object `outputSchema` in MCP tools and chain/key-scope validation in `wireseal_can_run`, stripped `additionalProperties` & folded Gemma system prompts in Verifier `invokeGoogleAiStudio`, scoped `executeLiveProof` by key prefix, persisted hybrid-provider credential class during Verifier health decay, recovered concurrent Merkle `appendReceiptToMerkleLog` races, excluded sandbox receipts in SQL before `LIMIT`, and added Drizzle migration `0007_reconcile_observability_configs.sql`.
- **Web Portal Security, Turnstile/PostHog Build Wiring, PNG Receipt OG & i18n:** Wired build-time `NEXT_PUBLIC_TURNSTILE_SITE_KEY` & `NEXT_PUBLIC_POSTHOG_*` loading with a fail-closed production build guard, blocked non-JSON magic-link guard bypasses and signed-out OAuth paused-user bypasses, awaited Better Auth `$context` before caching, masked all API-key/snippet DOM surfaces (`data-clarity-mask="true"`), fixed Clarity `stop()` teardown on `/keys`/`/chat`/`/admin`, centralized DNT/GPC/host privacy enforcement in PostHog analytics, filtered client-aborted RSC `Connection closed.` Sentry noise (`WIRESEAL-D`), upgraded `/api/og/receipt/[id]` to real `1200×630` `image/png` with `no-store`/`s-maxage=30` on uncompacted states and `Allow: /api/og/` in `robots.txt`, fixed two-stage verification UI colors, fixed `/connect` TypeScript SDK examples (`defaultHeaders` + HTTP 202 image narrowing), unlocked all 11 localized `/[locale]/verify/[receiptId]` permalinks, added `/kyoto` + newer guides to edge static staging, aligned `/openapi.json` `ObservatoryResponse` schema, fixed WCAG contrast tokens and `#hash` `<MinimalDisclosure>` auto-opening, and completed all 12 locales in `receipt-permalink-i18n.ts`.
- **Packages, SDKs, CLI & Docs/CI (`@wireseal/shared@3.9.1`, `@wireseal/sdk@2.4.1`, `@wireseal/ai-sdk-provider@2.0.1`, `@wireseal/cli@4.5.1`, `wireseal-verify@4.5.1`, PyPI `wireseal==2.4.1`):** Fixed `wireseal doctor` saved key/`--key` detection, per-request batch cancellation and self-contained `.d.ts` output in `wireseal-verify`, HTTP 202 `WiresealPendingJobError` and `.nip.io`/`.sslip.io`/`.xip.io` SSRF rules in `@wireseal/ai-sdk-provider`, non-SSE bare-JSON protocol errors + `X-Wireseal-Receipt-Persistence` / `X-Wireseal-Compat-Fallback` header parsing in TS & Python SDKs, honest Open WebUI unverified receipt footer, accurate `README.md`/`SELF_HOSTING.md`/`ROADMAP.md`/`SKILL.md` docs, and hardened CI/canary/synthetic workflows.

## [v5.3.0] - 2026-12-29

### Added
- **Interactive MCP Apps (`SEP-1865`) on `/mcp` & Zero-Auth `/docs/mcp`:** Ships three self-contained interactive `text/html;profile=mcp-app` UI widgets (`ui://wireseal/model-picker`, `ui://wireseal/receipt-verifier`, `ui://wireseal/live-observatory`) with deny-by-default CSP and JSON-RPC 2.0 `window.postMessage` bridges, plus the `wireseal_can_run` preflight tool across both MCP servers and `/.well-known/mcp/server-card.json` discovery.
- **The Kyoto Test (`/kyoto`):** Deterministic offline byte-by-byte UTF-8 SSE tool-call & post-keepalive (`: ping`) HTTP `429` replay lab comparing stateful UTF-8 + per-index tool-call delta reassembly (`京都` vs. `Zürich`) against naive chunk decoding across `1` / `2` / `4` / `16`-byte and whole-frame boundaries, complete with a downloadable `Apache-2.0` JSON fixture (`kyoto.json`) and reproducible Node.js CLI check.
- **The Seal Closes Twice + Clickable Merkle Path Explorer + Dynamic Receipt Cards (`/api/og/receipt/[id]`):** Two-stage cryptographic receipt seal animation on `/verify`, interactive RFC 6962 Merkle sibling-hash tree explorer, and dynamic `1200×630` SVG receipt status cards (`/api/og/receipt/[id]`) verifying Ed25519 signatures against public JWKS while displaying served model/provider, ZDR enforcement, and Merkle compaction index state.
- **Chat Ergonomics (`Fold the Chain` & `Hold to See What Leaves`):** Collapsible routing & failover chain summary in `/chat` plus `See what leaves` (hold `Alt` in the composer or press/tap the preview button) for an estimated local client-side draft redaction and `:compact` token-savings preview before sending.
- **Synthetic Uptime MCP Apps & Checkpoint Probes + Release Parity (`v5.3.0`):** Upgraded `.github/workflows/synthetic-uptime.yml` to verify all three SEP-1865 `ui://wireseal/*` MCP App resources on `/docs/mcp` alongside signed C2SP Merkle checkpoint structure, key ID, and Ed25519 signature checks; aligned Gateway, Verifier, Web, `server.json`, `plugin.json`, and skills to `5.3.0` with `@wireseal/shared@3.9.0`, `@wireseal/cli@4.5.0`, and `wireseal-verify@4.5.0`.

### Fixed & Hardened
- **OWASP API Security Top 10 Remediation (`H-1`–`H-4`, `M-1`–`M-5`, `L-1`–`L-3`):** Unified web SSRF guards onto canonical `@wireseal/shared` validators, enforced `redirect: 'manual'` + explicit 3xx rejection on upstream/telemetry/balance/Turnstile/observatory fetches, added CSRF enforcement and `disableCookieCache: true` session revocation across sensitive web API routes, added stream-capped body limits across web & gateway routes (including unauthenticated `/mcp` batch caps and `wireseal_transcribe_audio`), excluded ephemeral `/v1/sandbox/*` receipts from the C2SP Merkle transparency log, blocked `:online` unconditionally on `zdrOnly` keys, closed all six `:redact` edge-case gaps, and validated Cloudflare `accountId` format before interpolation.
- **Social Preview Cache-Buster (`/og-image.png?v=53`):** Bumped `OG_IMAGE_URL` to `?v=53` so social link crawlers immediately refresh to the evergreen Wireseal visual card.

## [v5.2.1] - 2026-12-28

### Added
- **Version Parity & Patch Releases (`v5.2.1`):** Aligns `GATEWAY_VERSION`, `/health`, `llms.txt`, `llms-full.txt`, OpenAPI 3.1 (`V5.2`), `server.json` / `/server.json`, `plugin.json`, `.well-known/mcp/server-card.json`, Sentry release tags, and skills to `5.2.1`; publishes `@wireseal/shared@3.8.1`, `@wireseal/cli@4.4.1`, and `wireseal-verify@4.4.1`.
- **Public Receipt Permalinks (`/verify/[receiptId]`):** Shareable public verification pages for Ed25519 receipts and RFC 6962 C2SP Merkle inclusion proofs.
- **Embeddable SVG Trust Badges (`/api/badge/*.svg`):** Live SVG status and verification badges for READMEs and docs.
- **Automatic `0600` Config Backups in `wireseal init` (`4.4.1`):** Creates atomic non-destructive `0600` backups (`<file>.wireseal.bak`, falling back to timestamped copies on collision/symlink) before editing existing client config files, printing the backup path in text and JSON output.
- **MCP Registry Icons (`server.json`):** Adds SVG (`icon.svg`) and PNG (`icon-192.png`) icons to `server.json` and `/server.json` per the MCP `2025-12-11` registry schema.

### Fixed & Hardened
- **AMD Token Factory Non-ZDR Quarantine (`upstream-logs-no-train`):** Reclassified `amd-token-factory`, all 6 AMD routes, and model-level `tencent/hy4-flash` from `zdr` to `upstream-logs-no-train` (2-day rolling retention, no training, excluded from fail-closed `:zdr` with HTTP `422`, personal single-user BYOK only) with updated disclosures across all 12 portal locales.
- **`:redact` `.env` & YAML Secret Scrubbing:** Added a linear-time `env-value` rule covering `KEY=value`, `export KEY="value"`, YAML `key: value`, and schemeless `DATABASE_URL` credentials with `@` across sync and streaming SSE `:redact` paths while avoiding false positives on placeholders, empty values, query params, TS types, code refs, and prose.
- **`SECURITY.md` Supported Versions:** Updated the supported versions table to `5.2.x / main` (`< 5.2.0` unsupported).

## [v5.2.0] - 2026-12-27

### Added
- **Coordinated Package Release (`v5.2.0`):** Publishes `@wireseal/shared@3.8.0`, `@wireseal/sdk@2.4.0`, `@wireseal/ai-sdk-provider@2.0.0`, `@wireseal/cli@4.4.0`, `wireseal-verify@4.4.0`, and PyPI `wireseal==2.4.0` with npm OIDC provenance and PyPI Trusted Publishing, synced with `server.json` / `/server.json` (`4.4.0`).
- **Native Vercel AI SDK v6 Provider (`@wireseal/ai-sdk-provider@2.0.0`):** Full `ProviderV3` / `LanguageModelV3` / `EmbeddingModelV3` / `ImageModelV3` support with concurrency-safe Ed25519 receipt metadata.
- **10 New CLI Client Presets (`4.4.0`):** Added `goose`, `crush`, `cherry-studio`, `librechat`, `openclaw`, `pi`, `qwen-code`, `raycast`, `factory-droid`, and `nanobot` to `wireseal init` in both `@wireseal/cli` and `wireseal-verify`.
- **Binary 3D & HTTP 202 Async Polling SDK Support (`2.4.0`):** Added binary 3D asset & HTTP 202 async job polling support across TypeScript and Python SDKs.
- **W3C `did:web` & Signed Agent Identity:** Published `/.well-known/did.json` and signed `/.well-known/agent-card.json` discovery manifests.

### Fixed & Hardened
- **Strict Fail-Closed `:zdr` Guarantees (`P0-01..03`):** Quarantined non-qualifying routes (including OpenRouter/Groq) from strict `:zdr` enforcement so requests never downgrade silently.
- **Cross-Stack Audit Hardening:** Shipped Wave 1 `P0`, `P1`, and `P2` reliability, security, catalog-scanner schema (`GLM-4.6V-Flash`), privacy/docs, and CI/workflow hardening fixes across Gateway, Verifier, Web, SDKs, CLI, and Docs.

## [v7.12.0] - 2026-12-27

### Added
- **12-Language Subfolder Internationalization (`en`, `fa`, `zh`, `es`, `ja`, `ko`, `de`, `fr`, `pt`, `ru`, `ar`, `tr`):** Expanded localized subfolder URLs across all 14 core routes (`/`, `/models`, `/chat`, `/keys`, `/verify`, `/connect`, `/status`, `/observatory`, `/pricing`, `/free-ai-api`, `/sandbox`, `/about`, `/contact`, `/security`) with full server-only static page translations, 100% component translation parity, Persian & Arabic RTL (`dir="rtl"`), a 2-column 12-language popover switcher, 13-way bidirectional `hreflang` + self-referencing canonicals (`351` sitemap URLs, `2,028` `xhtml:link` entries), and zero-SSR `STATIC-ASSET` Cloudflare edge serving.
- **Hybrid Loops Open Source + Resend Email Delivery:** Added `apps/web/src/lib/email-delivery.ts` prioritizing Loops Transactional API (`LOOPS_API_KEY` + `LOOPS_MAGIC_LINK_TEMPLATE_ID` / `LOOPS_LINK_EMAIL_TEMPLATE_ID` with `redirect: 'manual'`) and automatically falling back to Resend (`RESEND_API_KEY`) on failure, plus `scripts/sync-loops-secrets.sh`.
- **Evergreen Visual Assets Pipeline (`pnpm refresh:assets`):** Updated `scripts/render-github-assets.mjs` to render timeless dark/light hero banners, social preview & OG cards free of volatile counts or stale versions, alongside live Playwright dark/light portal screenshots.

## [v7.11.0] - 2026-12-27

### Added
- **OIDC Package Releases (`v7.11.0`):** Published `@wireseal/shared@3.7.0`, `@wireseal/sdk@2.3.0`, `@wireseal/ai-sdk-provider@1.3.0`, `wireseal-verify@4.3.0`, `@wireseal/cli@4.3.0`, and PyPI `wireseal==2.3.0` with SLSA v1 provenance and synced `server.json` / `/server.json` to `4.3.0`.
- **Upgraded Free-Model Catalog Scanner & Verified Zero-Card Models (`105` total):** Eliminated alphabetical `.slice(0, 15)` truncation across multi-hundred-model catalogs (`waterfall`, `routeway`, `modelscope`, `runcrate`, `malibu`, `plugsky`, `synap402`, `munito`), added newest-first sorting and accurate per-provider free-tier filters, and added **`meta/muse-glimmer-30b`** (`synap402` US ZDR + `runcrate`), **`meta/muse-spark-open`**, **`mistralai/devstral-2-123b`**, and **`xiaomi/mimo-v2.6-pro`** plus 15 missing zero-card failover routes (`ALL_MODELS`: `57`, total `105`).

### Fixed & Hardened
- **Audits #5 & #6A/6B — 122 Verified Cross-Stack Reliability, Security & Interop Fixes:**
  - **Gateway Routes, MCP, Media, Sandbox & Router (`apps/gateway`):** Fixed streaming/tool-calling/stop-sequence edge cases, moved media receipt persistence outside failover retries with 429/402 cooldown & client-abort guards, enforced structured-output streaming cache guards & synchronous receipt emission on cache hits, hardened MCP batch isolation, GET SSE `405`, strict JSON-RPC 2.0 envelopes, and sandbox SSE streaming, added post-micro-queue credential cooldown re-evaluation, offline-provider `503` classification across aliases/combos/inline chains, timestamp-fenced `catalog-sync.ts` outage/recovery & generation-fenced edge/observability caches, surrogate-safe web-search truncation, `refusal`-delta preservation in `:redact`, latest-turn/indentation preservation in `:compact`, and HTTP `502`/socket cleanup in standalone Node mode.
  - **Verifier & Database (`apps/verifier`, `packages/db`):** Hardened compactor challenge-state transitions, D1 SQL aggregation, R2 shard indexing, and C2SP Merkle range recovery.
  - **Web Portal & Chat Workspace (`apps/web`):** Hardened OAuth account linking, vault concurrency, cache fencing, durable usage accounting, `findReceiptById` ID validation, explicit ZDR opt-out on `:online` starters, thread-switch history isolation & attachment cleanup, Langfuse HTTP `207` per-event checks, coherent `latestReceipt*` projections, `UPDATE ... RETURNING` `404` checks, IP signup cap scoping (`created_at >= NOW() - 24h`), and multiline `/imagine`.
  - **SDKs, CLIs & Shared Crypto (`packages/sdk`, `packages/ai-sdk-provider`, `packages/python-sdk`, `packages/verify-cli`, `packages/cli`, `packages/shared`):** Hardened receipt ID verification, CR/LF/CRLF + BOM + `U+2028` SSE parsers, ECMAScript-compatible Python receipt number canonicalization, non-extractable C2SP keys, prototype-safe fingerprinting, `ignoreBOM: true` AES-GCM, AI SDK backpressure/cancel/tool-ID/embedding-index/image-magic validation, atomic cross-process checkpoint lockfiles, TOML/YAML-aware `init` updaters, origin-bound saved credentials, redacted `init --json`, MCP bridge session/protocol/SSE/cancellation handling, and per-key JWKS isolation.

## [v7.10.0] - 2026-12-26

### Added
- **OIDC Package Releases with C2SP 4-Byte Key ID Verification Parity:** Published `wireseal-verify@4.2.0`, `@wireseal/cli@4.2.0`, `@wireseal/shared@3.6.0`, `@wireseal/sdk@2.2.0`, `@wireseal/ai-sdk-provider@1.2.0`, and PyPI `wireseal==2.2.0` (updating `server.json` & `/server.json` to `4.2.0` so npm/npx users get C2SP 4-byte Key ID verification parity).
- **Gateway API Grader Polish & Local `stop` Enforcement:** Added `GET`/`HEAD /openapi.json` → `308` redirect to `https://wireseal.dev/openapi.json`, synced `/health` & Sentry release to `GATEWAY_VERSION` (`5.1.0`), added `Cache-Control: public, max-age=300` + `Vary: Accept` on `GET /mcp` and `GET /docs/mcp`, and added `Cache-Control: no-store` on `404`/`500` responses.
- **Railway `5.1.0` Version Parity:** Synced the self-hosted Railway gateway to `5.1.0` and added automated Railway-vs-Cloudflare version drift detection to live health checks.

### Fixed & Hardened
- **`kilo-gateway` Unsupported-Parameter Stripping & Local `stop` Sequences:** Added live-verified per-model stripping for `reasoning_effort`, `stop`, and `response_format` across restricted Kilo models (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, etc.), bounded reactive HTTP `400`/`422` parameter stripping (ignoring invalid values & explanatory prose), local completion + SSE `stop` sequence enforcement, malformed `json_schema` `400` rejection, and `schemaRetrySpent` separation preserving proactive repair & `429` micro-queue.
- **Shared Model-Identity Canonicalizer (`@wireseal/shared`):** Unified dot/hyphen version separator (`v4.1` ↔ `v4-1`) and `MMDD`/`YYMMDD` snapshot date (`1214` ↔ `261214`) normalization with ordered version tokenization (`glm-5.3` ≠ `glm-3.5`), canonical date enforcement across undated aliases, and strict verifier suffix allowlisting (`step-5-preview` ≠ `step-5.1` / `step-5-pro`).
- **Astra-Max Cross-Review, SEO & Observability Fixes:** Closed all gateway/web Astra-Max cross-review findings (including HTML CSP scoping, fresh-auth key minting, OAuth ownership checks, SSR catalog hydration refresh, and masked key listings), refreshed Bing/IndexNow SEO metadata & dynamic build dates, and filtered harmless browser-translation noise in Sentry.

## [v7.9.0] - 2026-12-26

### Added
- **Google & X OAuth 2.0 + New Zero-Card Providers:** Added Google & X OAuth 2.0 sign-in alongside GitHub, and integrated `LLM.kiwi` and `Z AI` (regional opt-in) into the catalog (`101` models across `45` providers).
- **Pool Advisor & Model Integrity / Silent-Swap Tracker:** Added personalized pool-stack recommendations on `/keys` and public silent-swap / tool-safety integrity tracking on `/observatory` with CSV/JSON export.
- **Tool-Call & `json_schema` Compatibility Shim:** Added rejection-driven `json_schema` → `json_object`/prompt downgrade with `X-Wireseal-Compat-Fallback`, malformed tool-argument JSON repair across buffered & SSE responses, and SSE `stop-sequences` enforcement.
- **CLI Diagnostics & Shell Completions:** Added `wireseal doctor` and `wireseal completion` to `@wireseal/cli` and `wireseal-verify`.

### Fixed & Optimized
- **Codex Audits #1–#4 & Deterministic Fuzz Suites:** Completed 4 rounds of security, concurrency, database, and Workers cost/CPU/KV-write hardening backed by deterministic property/fuzz tests.
- **Performance & Security Headers:** Cut landing bundle weight by **51.5%**, tightened `Permissions-Policy` and edge security headers to A+, and added cross-isolate KV write deduplication.

## [v7.8.0] - 2026-12-26

### Added
- **Self-Hosted Container Auth & Railway Dual-Stack Support:** Added optional constant-time `WIRESEAL_SELFHOST_API_KEY` (`>= 16` chars, strictly inactive when unset) for stateless single-container deployments alongside IPv6 dual-stack (`HOST=::`) and dynamic `${PORT:-8787}` Docker healthchecks (`ghcr.io/arshiaxbt/wireseal:latest`).
- **Disposable Email & Magic-Link Abuse Protection:** Added curated disposable/burner email domain blocking, zero-KV per-domain 24h signup caps, per-IP sliding-window limits, `cf-connecting-ip` session IP recording in Better Auth, and clear GitHub OAuth fallback messaging when transactional email quota is reached.
- **Open-Source Support & Landing Polish:** Added a minimalist `Star on GitHub` pill to the landing top bar, restored the `@Wireseal` X link in footers, and added `.github/FUNDING.yml` plus commercial `AGPL-3.0` licensing and optional hosting support details on `/pricing#support`.

### Fixed & Optimized
- **95% Cloudflare KV Write Reduction:** Added a global 15-minute cross-isolate write gate on observatory telemetry (`<= 96 puts/day` worldwide), raised gateway KV cache TTLs to 6 hours (`21,600s`), skipped KV writes for empty credentials/combos/observability arrays, and made verifier compaction KV cache writes non-fatal on quota errors.
- **Cloudflare Workers Runtime Stability:** Fixed cross-request promise sharing in `wireseal-data.ts` and `skill-markdown.ts`, added `no_handle_cross_request_promise_resolution` for Next.js 16 on OpenNext, and added explicit per-worker `limits.cpu_ms` safety caps.
- **Landing Fast-Scroll & Interactive UI Polish:** Fixed landing scroll animation catch-up on fast scroll, refined mobile/RTL chat drawers, and hardened Bing/IndexNow sitemap syncing and free-model scanner filtering.

## [v7.7.0] - 2026-12-25

### Added
- **Usable-Only Model Discovery & Live Per-Model Quota HUD:** `GET /v1/models` and MCP `wireseal_list_models` default to returning only models live and usable right now on the caller's connected pools/keys (`?include_unconnected=true` for the full catalog), paired with upstream `x-ratelimit-*` quota & cooldown capture in `QuotaCoordinatorDO` (`GET /v1/account/quotas`) and per-model readiness indicators in `/chat` and `/models`.
- **Self-Healing Catalog Pruning & Default-On Zero-Signup Pools:** Automated E2E health pruning hysteresis in Verifier + Gateway automatically hides offline or maintenance-mode providers from default listings (transparently surfaced on `/status`), while default-on zero-signup cloud pools work immediately with zero extra signups (auto-blocked under `:zdr`).
- **Zero-Auth Docs MCP & External Grader Hardening:** Added public zero-auth Docs MCP (`/docs/mcp`), SEP-2127 server cards, RFC 9728 `WWW-Authenticate` metadata, A+ security response headers (`HSTS`, strict CSP, `Permissions-Policy`), and a 0-error OpenAPI 3.1 specification.
- **Minimal UI Declutter & Non-Intrusive OSS Links:** Restored minimal editorial landing flow, de-duplicated `/models`, `/connect`, `/verify`, `/pricing`, and `/chat`, and added quiet non-intrusive GitHub star links in the desktop landing topbar, freshly-minted API key banners, and successful `wireseal init` CLI output (`@wireseal/shared@3.5.2`, `wireseal-verify@4.1.1`, `@wireseal/cli@4.1.1`).

### Fixed
- **Cloudflare Workers `fetch()` Redirect Compatibility:** Replaced `redirect: 'error'` with `redirect: 'manual'` + explicit `3xx` rejection across all Worker upstream fetch call sites.
- **Catalog & Quota Accuracy:** Aligned Groq daily quota estimates, fixed `:never-stop` cooldown reporting on unconnected primaries, and fixed `/keys` offline modal defaults.

## [v7.6.0] - 2026-12-25

### Added
- **Local-Only AI Chat Workspace (`/chat`):** Full multi-thread streaming chat UI backed exclusively by browser IndexedDB (zero server-side message storage), with collapsible `<think>` reasoning traces, clickable `:online` web citations, Vision/OCR attachments, `/imagine` image generation (`b64_json` offline storage), inline Ed25519 receipt verification, 4-locale UI (EN/FA/ZH/ES), and `/playground -> /chat` redirect.
- **Interactive Terminal Chat REPL (`wireseal chat`):** Zero-dependency streaming terminal chat in `wireseal-verify` and `@wireseal/cli` (`v4.1.0`) supporting `/model`, `/zdr`, `/online`, `/redact`, `/verify` (with `Ctrl+C` cancellation), `/clear`, `/exit`, and piped stdin.
- **Native Vercel AI SDK Embeddings & Images (`@wireseal/ai-sdk-provider` `v1.1.0`):** Added `WiresealEmbeddingModel` (with base64 Float32 decoding) and `WiresealImageModel` (with SSRF-hardened image URL fallback), strict `@ai-sdk/provider@2.0.5` assignability, and `APICallError` retry markers.
- **Gateway Protocol Superpowers:** Frame-1 SSE failover (`peekFirstSseEvent` with TTFB timeout & client abort propagation), structured `X-Wireseal-Web-Citations` header (exposed across Gateway, Web, TS SDK `v2.1.0`, AI SDK provider, Python SDK `v2.1.0`, and CLI), streaming `:cache` synthetic SSE replay with routing-posture isolation and Zero-Silent-Swap enforcement, real `RateLimit-*` headers from `QuotaCoordinatorDO`, normalized NVIDIA NIM `/v1/ocr`, and OpenRouter `/v1/rerank`.
- **Late-2026 Zero-Card Catalog Updates:** Repaired 8 stale upstream slugs (`vaaya`, `gonka`, `runcrate`, `llmtr`), reconciled 4 OpenRouter decision routes to ZDR, added `nvidia/nemotron-3.5-rerank-8b:free`, `stealth/glyph-cluster`, `qwen/qwen3.7-flash:free`, and 5 missing waterfall failover routes (96 verified zero-card models).

### Security & Reliability
- **Supply-Chain & CI Hardening:** Resolved all 18 Dependabot alerts (`undici >= 6.29.2`, `@fastify/busboy >= 3.2.2`, `pnpm audit`: 0 vulnerabilities), SHA-pinned every GitHub Action and Docker base image (`node:22-alpine@sha256:...`), and scoped `packages: write` to job level in `docker.yml`.
- **Red-Team & Cross-Model Audit Remediation:** Hardened `:redact` with 128-bit CSPRNG nonces, JSON tool/arg scrubbing, media/STT prompt redaction, and search-query nonce stripping; hardened Anti-StealC SSE inspection (strict multi-`data:` parsing, immediate `[DONE]` halt, doubled-prefix tool-name parity); unified canonical 8-hextet IPv6 SSRF protection; enforced `BETTER_AUTH_URL` and canonical origins across all OAuth start/callback/CIMD/MCP endpoints; added Merkle compactor roll-forward recovery and `QuotaCoordinatorDO` 35-day retention + legacy counter hydration.
- **Performance, RTL & Accessibility:** Eliminated `/keys` cold-load latency (`11.6s -> <300ms` via zero-cookie fast-path on `GET /api/auth/get-session` and static directory layout), fixed Persian cursive `.font-mono` rendering and RTL icon/table alignment, and resolved mobile `/connect` Axe `scrollable-region-focusable` violations.

## [v7.5.0] - 2026-12-24

### Added
- **Live Telemetry Observatory & Dynamic Routing (`/observatory`):** Public free-AI speed, uptime, p50 TTFT, and 429 reliability leaderboard powered by live gateway telemetry (`USAGE_AE` + rolling KV observations), replacing static provider rank when live samples exist.
- **Opt-In User-BYOK TrustScore Probes (`/verify`):** 1-click challenge verification using the caller's own connected free pool (zero operator spend), publishing live TrustScores and drift metrics.
- **Per-Key Daily Budgets & In-Place Management (`/api/keys`):** Per-key `RPD` and `TPD` daily budgets enforced in `QuotaCoordinatorDO`, plus `PATCH /api/keys` to edit metadata/scopes, pause/resume keys, or rotate secrets in place.
- **1-Click Cooldown Reset:** Interactive cooldown clearing in `PoolResetHud` (`POST /api/account/cooldowns/clear`) and CLI (`wireseal cooldowns clear`).
- **Broadcast Observability & Smart Alerts:** Opt-in zero-latency `ctx.waitUntil()` non-PII trace & alert export to OTLP, Langfuse, Helicone, PostHog, Sentry, Discord, and signed webhooks.
- **Full V5.0 Modifier & Protocol Parity:** `:redact` across `/v1/decisions`, `/v1/embeddings`, `/v1/rerank`, and `/v1/ocr`; 4 new MCP tools (`wireseal_decide`, `wireseal_ocr`, `wireseal_embed`, `wireseal_image`) plus `:online`/`:cache`/`provider` routing in `wireseal_delegate_subtask`; strict `json_schema` auto-repair on `/v1/messages`.
- **`.env` Bulk Vault Importer & Expanded Live Balances:** Auto-detect 15+ providers from pasted/dropped `.env` files, clearer multi-key pooling slots, and live balance/quota checks across OpenRouter, Kilo, BazaarLink, OrcaRouter, ElevenLabs, Cartesia, AI Horde, and Cloudflare Workers AI.
- **WebMCP & `skills.sh` Agent Readiness:** Client-side `modelContext` tool registration on `wireseal.dev` and standardized `skills/wireseal-gateway/SKILL.md`.
- **SDK v2 & Native Vercel AI SDK Provider:** Expanded `@wireseal/sdk` (`v2.0.0`) and Python `wireseal` (`v2.0.0`, with `AsyncWireseal` and `py.typed`) to all 17 endpoints + offline `verifyReceipt()`, published `@wireseal/shared` and `@wireseal/ai-sdk-provider` (eliminating shared-closure race conditions), and expanded `wireseal-verify` / `@wireseal/cli` + `/connect` to Codex CLI, Windsurf, Zed, Continue, Aider, Roo Code, and Open WebUI.
- **5 New Programmatic SEO Clusters:** Extended `/compare/*`, `/guides/*`, dedicated multimodal hubs (`/free-tts-api`, `/free-stt-whisper-api`, `/free-ocr-api`, `/free-image-api`, `/free-embeddings-rerank-api`), model-family hubs (`/free/*`), and error-rescue guides.
- **CI/CD & Supply-Chain Hardening:** Python SDK tests and Playwright/axe E2E smoke suite in CI, OIDC Trusted Publishing release workflow (`--provenance`), OpenSSF Scorecard, 6-hour live synthetic canary, expanded internal free-model scanner across all zero-card providers, and server-side Sentry capture in `apps/web`.

## [v7.4.0] - 2026-12-24

- Comprehensive security, edge performance, bundle size (`551 KB` landing chunk), SEO (`97/100` WhyWontAI), and UI clarity pass across Gateway, Verifier, and Web Portal.
- Live 1-Click OAuth for Cloudflare Workers AI and Kado alongside OpenRouter, Kilo Gateway CIMD, BazaarLink, and OrcaRouter.

## [v5.0.0] - 2026-12-23

- Initial public open-source release: hybrid AGPL-3.0 + Apache-2.0 monorepo, Ed25519 receipts, RFC 6962 C2SP `tlog-tiles` Merkle log, Anti-StealC firewall, 8 composable V5.0 modifiers, Scoped Virtual Keys, 30d Usage Analytics, `@wireseal/sdk`, Python `wireseal`, and `wireseal-verify` CLI.
