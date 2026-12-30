# wireseal-verify

Independent CLI setup tool, stdio MCP bridge, and client-side cryptographic verifier for the [Wireseal AI Gateway](https://wireseal.dev).

- **1-command setup (`wireseal init`)** — configures Claude Code, OpenCode, Cursor, Cline, Codex CLI, Windsurf, Zed, Continue, Aider, or generic `.env` with Never-Stop failover and fail-closed `:zdr` inside git repos.
- **Ephemeral session wrapper (`wireseal run -- <claude|codex|opencode>`)** — runs Claude Code, Codex CLI, or OpenCode against Wireseal in an isolated temporary environment (without touching permanent client configs) and prints a post-session telemetry & list-price-equivalent report.
- **Stdio MCP bridge (`wireseal mcp`)** — connects stdio-only MCP clients to `https://api.wireseal.dev/mcp` (also available natively over Streamable HTTP).
- **Cryptographic verification (`wireseal-verify`)** — independently verifies Ed25519 receipts, RFC 6962 C2SP Merkle inclusion/consistency proofs, live model probes, and blind upstream BYOK diffs (`--byok` goes only to the selected upstream).
- **Zero runtime dependencies** — single bundled ESM executable for Node >= 20.
- **Apache-2.0 licensed**.

## Quickstart

```bash
# Configure your IDE / CLI tool automatically
npx wireseal-verify init --key wsl_live_...

# Run Claude Code, Codex CLI, or OpenCode ephemerally through Wireseal
npx wireseal-verify run -- claude
npx wireseal-verify run -- codex
npx wireseal-verify run -- opencode

# Start the stdio MCP bridge
WIRESEAL_API_KEY=wsl_live_... npx wireseal-verify mcp

# Independently verify an Ed25519 receipt
npx wireseal-verify receipt rcpt_...

# Verify the C2SP Merkle transparency log consistency
npx wireseal-verify log-verify

# Probe a model live through the gateway
npx wireseal-verify probe openai/gpt-6.2-sol
```

Use `wireseal-verify --help` to see the `init --client` targets shipped in your installed build. Preview changes with `--dry-run`.

The CLI fetches receipts, public keys, checkpoints and hash tiles as needed. Ed25519 and Merkle checks run locally. Keep `~/.wireseal-checkpoint.json` between `log-verify` runs to verify growth from your previous checkpoint.

## Client compatibility

Run `wireseal-verify doctor --client cursor --report` to build a local request and replay completion and streaming fixtures through the CLI parsers. The `wireseal.doctor/v1` JSON contains only the profile, protocol names and fixed outcomes. It omits URLs, headers, keys, prompts, replies and receipt IDs. Local configuration counts are available through the companion `wireseal doctor` command.

Add `--live` only to authorize gateway discovery and two short strict-ZDR probes with your configured key. Compare `live.completion` and `live.streaming` with `verification.receipt`. A `zdr_refused` outcome means strict routing declined the call. A verified receipt binds the non-streaming request and response. Checkpoint verification alone does not prove receipt inclusion.

## Global Install

```bash
npm install -g wireseal-verify
wireseal --help
```

## Links

- Portal & Live Model Catalog: https://wireseal.dev
- Developer Docs & API Reference: https://wireseal.dev/developers
- Official MCP Server ID: `dev.wireseal/gateway` (`https://api.wireseal.dev/mcp`)
- Source Code: https://github.com/arshiaxbt/wireseal

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
