# @wireseal/cli

Official zero-dependency CLI for the [Wireseal AI Gateway](https://wireseal.dev).

## Usage

```bash
# Authenticate and save your API key to ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Configure Claude Code, Cursor, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Explore live verified models, saved combos, usage telemetry, and chat from your terminal
npx @wireseal/cli models --zdr
npx @wireseal/cli chat "Explain Ed25519 receipts in one sentence" --zdr --redact
npx @wireseal/cli usage --window 7d
npx @wireseal/cli combos
npx @wireseal/cli cooldowns clear --provider groq

# Cryptographic verification & MCP stdio bridge
npx @wireseal/cli receipt <receipt-id>
npx @wireseal/cli log-verify
npx @wireseal/cli doctor
npx @wireseal/cli mcp
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
