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

## Shell completion

With `wireseal` on your PATH, run the line for your shell to enable Tab completion in the current session.

```sh
# Bash
source <(wireseal completion bash)

# Zsh, after compinit
source <(wireseal completion zsh)

# Fish
wireseal completion fish | source
```

For future sessions, add the line to `~/.bashrc`, `~/.zshrc`, or `~/.config/fish/config.fish`.
The generator writes only the script to standard output. Completion works offline.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
