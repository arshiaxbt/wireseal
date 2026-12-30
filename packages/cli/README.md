# @wireseal/cli

Official zero-dependency CLI for the [Wireseal AI Gateway](https://wireseal.dev).

## Usage

```bash
# Authenticate and save your API key to ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Configure Claude Code, Cursor, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Launch an ephemeral Wireseal-routed coding session without modifying permanent client configs
npx @wireseal/cli run -- claude
npx @wireseal/cli run -- codex
npx @wireseal/cli run -- opencode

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

Run `wireseal --help` to see which `init --client` targets your installed version supports. Preview changes with `--dry-run`. Version `4.5.0` includes `goose`, `crush`, `cherry-studio`, `librechat`, `openclaw`, `pi`, `qwen-code`, `raycast`, `factory-droid`, and `nanobot`.

`receipt` and `log-verify` fetch the required receipt, JWKS, checkpoint or hash tiles over the network. Cryptographic checks run locally. Keep the saved checkpoint for subsequent consistency checks.

## Ephemeral coding sessions (`wireseal run`)

Run `wireseal run [options] -- <claude|codex|opencode> [args...]` to launch Claude Code, Codex CLI, or OpenCode in an isolated session routed through Wireseal (enforcing fail-closed `:zdr` inside Git repositories by default, Never-Stop cross-provider failover, and printing a post-session usage & list-price-equivalent summary) without modifying your permanent local client configuration files.

```sh
wireseal run -- claude
wireseal run --redact -- codex
wireseal run --model wireseal/coding -- opencode
```

## Diagnose your setup

Run `wireseal doctor [--api <url>] [--api-key <key> | --key <key>] [--json]` to check the gateway and your local setup without changing any files.

```sh
wireseal doctor
wireseal doctor --api http://localhost:8080 --json
```

By default, doctor uses your configured gateway URL or `https://api.wireseal.dev`. Pass `--api` to override `WIRESEAL_API_URL` or `WIRESEAL_API_BASE`. A trailing `/v1` is optional.

Doctor checks `/health`, loads Ed25519 signing keys from `/.well-known/wireseal-jwks.json` and verifies the signed Merkle checkpoint at `/v1/transparency/checkpoint`. The requests run in parallel with a five-second timeout each. They carry no API key and do not follow redirects.

The local check reports whether a Wireseal API key is configured via `--key` / `--api-key`, `WIRESEAL_API_KEY`, `./.env`, or `~/.wireseal/config.json`, masking the entire value. Doctor looks for OpenCode, Claude Code and Cline settings in your project and home directory, including `opencode.json`, `~/.claude/settings.json` and `.clinerules`. It skips absent files and never prints config values.

Each check reports `PASS`, `WARN` or `FAIL`. Missing environment keys, unreadable client settings and a gateway awaiting its first checkpoint are warnings. A failed request, invalid JWKS or invalid checkpoint signature produces a failure. The exit code is `1` if any check fails and `0` otherwise.

Use `--json` for one JSON object on stdout. Read `ok` for the overall result and `checks` for each check's `name`, lowercase `status` and `detail`.

### Share compatibility results

```sh
wireseal doctor --report --client opencode
wireseal doctor --report --client opencode --live
```

`--report` emits one `wireseal.doctor/v1` JSON object. The first command builds local requests, replays completion and streaming fixtures through the CLI parsers, and counts configuration files that explicitly target the selected gateway. Inherited endpoints count as warnings. It makes no requests. The default profile is OpenCode. Configuration counts are available for OpenCode, Claude Code and Cline. A null count means that check was skipped.

Only add `--live` when you intend to use your configured key. It checks public discovery, sends a short non-streaming request and a streaming request for the profile’s primary protocol, and requests strict ZDR. A `zdr_refused` outcome means the gateway declined the request. It gives no evidence that inference worked. Check `live` for each outcome and `verification.receipt` for a signed match to the non-streaming exchange. `ok` alone does not establish verification.

Share the `--report` output. It omits prompts, replies, secrets, URLs, paths, receipt identifiers, headers and diagnostic text. The existing `--json` output includes details for local troubleshooting.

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
