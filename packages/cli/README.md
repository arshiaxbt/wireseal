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

Run `wireseal --help` to see which `init --client` targets your installed version supports. Preview changes with `--dry-run`. The current source adds `goose`, `crush`, `cherry-studio`, `librechat`, `openclaw`, `pi`, `qwen-code`, `raycast`, `factory-droid` and `nanobot` after the 4.3.0 release.

`receipt` and `log-verify` fetch the required receipt, JWKS, checkpoint or hash tiles over the network. Cryptographic checks run locally. Keep the saved checkpoint for subsequent consistency checks.

## Diagnose your setup

Run `wireseal doctor [--api <url>] [--json]` to check the gateway and your local setup without changing any files.

```sh
wireseal doctor
wireseal doctor --api http://localhost:8080 --json
```

By default, doctor uses `https://api.wireseal.dev`. Pass `--api` to override `WIRESEAL_API_URL` or `WIRESEAL_API_BASE`. A trailing `/v1` is optional.

Doctor checks `/health`, loads Ed25519 signing keys from `/.well-known/wireseal-jwks.json` and verifies the signed Merkle checkpoint at `/v1/transparency/checkpoint`. The requests run in parallel with a five-second timeout each. They carry no API key and do not follow redirects.

The local check reports whether `WIRESEAL_API_KEY` is set and masks the entire value. Doctor looks for OpenCode, Claude Code and Cline settings in your project and home directory, including `opencode.json`, `~/.claude/settings.json` and `.clinerules`. It skips absent files and never prints config values.

Each check reports `PASS`, `WARN` or `FAIL`. Missing environment keys, unreadable client settings and a gateway awaiting its first checkpoint are warnings. A failed request, invalid JWKS or invalid checkpoint signature produces a failure. The exit code is `1` if any check fails and `0` otherwise.

Use `--json` for one JSON object on stdout. Read `ok` for the overall result and `checks` for each check's `name`, lowercase `status` and `detail`.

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
