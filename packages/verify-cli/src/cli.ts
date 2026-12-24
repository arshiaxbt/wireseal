#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import type { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { getBooleanFlag, getStringFlag, hasFlag, parseArgs } from './lib/args.js';
import { DEFAULT_API_BASE_URL, type FetchLike } from './lib/http.js';
import { isColorDisabled } from './lib/format.js';
import {
  formatInitResult,
  isSupportedInitClient,
  runInit,
  SUPPORTED_INIT_CLIENTS,
  type InitClientTarget,
} from './commands/init.js';
import { runMcpBridge } from './commands/mcp.js';
import { formatReceiptResult, runReceiptVerification } from './commands/receipt.js';
import {
  DEFAULT_STATE_FILE,
  formatLogVerifyResult,
  runLogVerification,
} from './commands/log-verify.js';
import { formatDoctorResult, runDoctor } from './commands/doctor.js';
import { formatProbeResult, runProbe } from './commands/probe.js';
import {
  formatDiffResult,
  isSupportedDiffProvider,
  runDiffAudit,
  SUPPORTED_DIFF_PROVIDERS,
} from './commands/diff.js';

export const CLI_VERSION = '3.4.1';

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly stdin?: Readable;
  readonly fetchFn?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
}

const HELP_TEXT = `wireseal / wireseal-verify v${CLI_VERSION} — Setup, MCP Bridge & Independent Cryptographic Verifier for Wireseal

Usage:
  wireseal init [--key wsl_live_...] [--base-url URL] [--web-url URL] [--client <${SUPPORTED_INIT_CLIENTS.join('|')}>] [--model MODEL] [--never-stop|--no-never-stop] [--zdr|--no-zdr] [--non-interactive] [--dry-run] [--json]
  wireseal doctor [--api URL] [--api-key KEY] [--json]
  wireseal mcp [--gateway URL] [--api-key KEY]
  wireseal-verify receipt <receipt-id> [--api URL] [--json]
  wireseal-verify log-verify [--api URL] [--state-file PATH] [--json]
  wireseal-verify probe <model> [--api URL] [--api-key KEY] [--json]
  wireseal-verify diff <model> --byok <official-key> --provider <${SUPPORTED_DIFF_PROVIDERS.join('|')}> [--api URL] [--api-key KEY] [--prompts N] [--json]

Options:
  --gateway, --api, --base-url URL  Wireseal API base URL (default: ${DEFAULT_API_BASE_URL} or $WIRESEAL_API_URL)
  --web-url URL          Wireseal web dashboard base URL for receipt verify links (derived automatically by default)
  --api-key, --key KEY   Wireseal API key (default: $WIRESEAL_API_KEY or .env)
  --client TARGET        Target tool for init (${SUPPORTED_INIT_CLIENTS.join(' | ')})
  --model MODEL          Pin a specific canonical model or alias for init (disables Never-Stop unless --never-stop is also passed)
  --never-stop / --no-never-stop
                         Enable/disable Never-Stop Mode cross-provider failover (default: ON when no --model is pinned, using wireseal/never-stop or peer chain)
  --zdr / --no-zdr       Force Zero Data Retention mode on/off (default: ON inside git repos)
  --non-interactive      Run init without interactive prompts
  --dry-run              Preview init config changes without writing files or running live smoke test
  --state-file PATH      Local checkpoint state file for log-verify (default: ${DEFAULT_STATE_FILE})
  --byok KEY             Official upstream API key for blind diff (stays strictly local — NEVER sent to Wireseal)
  --provider NAME        Official upstream provider for diff (${SUPPORTED_DIFF_PROVIDERS.join(' | ')})
  --prompts N            Number of randomized prompts for diff (default: 3, range: 1-10)
  --json                 Output machine-readable JSON
  -v, --version          Print CLI version
  -h, --help             Show this help message
`;

export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (text) => process.stdout.write(`${text}\n`),
    stderr: (text) => process.stderr.write(`${text}\n`),
  },
): Promise<number> {
  const env = io.env ?? process.env;
  const noColor = isColorDisabled(env);
  const parsed = parseArgs(argv);

  if (getBooleanFlag(parsed.flags, 'version')) {
    io.stdout(CLI_VERSION);
    return 0;
  }

  if (!parsed.command || getBooleanFlag(parsed.flags, 'help')) {
    io.stdout(HELP_TEXT.trimEnd());
    return 0;
  }

  const jsonMode = getBooleanFlag(parsed.flags, 'json');
  const apiBaseUrl =
    getStringFlag(parsed.flags, 'gateway') ??
    getStringFlag(parsed.flags, 'base-url') ??
    getStringFlag(parsed.flags, 'api') ??
    env['WIRESEAL_API_URL'] ??
    env['WIRESEAL_API_BASE'] ??
    DEFAULT_API_BASE_URL;
  const apiKey =
    getStringFlag(parsed.flags, 'key') ??
    getStringFlag(parsed.flags, 'api-key') ??
    env['WIRESEAL_API_KEY'];

  try {
    switch (parsed.command) {
      case 'init': {
        const clientRaw = getStringFlag(parsed.flags, 'client');
        let client: InitClientTarget | undefined;
        if (clientRaw !== undefined) {
          if (!isSupportedInitClient(clientRaw)) {
            io.stderr(
              `Error: invalid --client "${clientRaw}". Supported: ${SUPPORTED_INIT_CLIENTS.join(', ')}`,
            );
            return 1;
          }
          client = clientRaw;
        }

        let zdr: boolean | undefined;
        if (getBooleanFlag(parsed.flags, 'no-zdr') || parsed.flags['zdr'] === 'false') {
          zdr = false;
        } else if (hasFlag(parsed.flags, 'zdr')) {
          zdr = getBooleanFlag(parsed.flags, 'zdr');
        }

        let neverStop: boolean | undefined;
        if (
          getBooleanFlag(parsed.flags, 'no-never-stop') ||
          parsed.flags['never-stop'] === 'false'
        ) {
          neverStop = false;
        } else if (hasFlag(parsed.flags, 'never-stop')) {
          neverStop = getBooleanFlag(parsed.flags, 'never-stop');
        }

        const result = await runInit({
          apiKey,
          apiBaseUrl,
          webBaseUrl: getStringFlag(parsed.flags, 'web-url'),
          client,
          zdr,
          model: getStringFlag(parsed.flags, 'model'),
          neverStop,
          nonInteractive: getBooleanFlag(parsed.flags, 'non-interactive'),
          dryRun: getBooleanFlag(parsed.flags, 'dry-run'),
          json: jsonMode,
          noColor,
          cwd: io.cwd,
          homeDir: io.homeDir,
          fetchFn: io.fetchFn,
          env,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatInitResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'mcp': {
        await runMcpBridge({
          gatewayUrl: apiBaseUrl,
          apiKey,
          cwd: io.cwd,
          env,
          input: io.stdin,
          stdout: io.stdout,
          stderr: io.stderr,
          fetchFn: io.fetchFn,
        });
        return 0;
      }

      case 'receipt': {
        const receiptId = parsed.positionals[0];
        if (!receiptId) {
          io.stderr('Error: missing <receipt-id>. Usage: wireseal-verify receipt <receipt-id>');
          return 1;
        }
        const result = await runReceiptVerification({
          receiptId,
          apiBaseUrl,
          json: jsonMode,
          noColor,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatReceiptResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'log-verify': {
        const stateFile = getStringFlag(parsed.flags, 'state-file') ?? DEFAULT_STATE_FILE;
        const result = await runLogVerification({
          apiBaseUrl,
          stateFile,
          json: jsonMode,
          noColor,
          fetchFn: io.fetchFn,
        });
        io.stdout(
          jsonMode ? JSON.stringify(result, null, 2) : formatLogVerifyResult(result, noColor),
        );
        return result.ok ? 0 : 1;
      }

      case 'probe': {
        const model = parsed.positionals[0];
        if (!model) {
          io.stderr('Error: missing <model>. Usage: wireseal-verify probe <model>');
          return 1;
        }
        const result = await runProbe({
          model,
          apiBaseUrl,
          apiKey,
          json: jsonMode,
          noColor,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatProbeResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'doctor': {
        const result = await runDoctor({
          apiBaseUrl,
          apiKey,
          cwd: io.cwd ?? process.cwd(),
          homeDir: io.homeDir ?? env['HOME'] ?? env['USERPROFILE'],
          env,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatDoctorResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'diff': {
        const model = parsed.positionals[0];
        const byokKey = getStringFlag(parsed.flags, 'byok');
        const providerRaw = getStringFlag(parsed.flags, 'provider');
        const promptsRaw = getStringFlag(parsed.flags, 'prompts');

        if (!model) {
          io.stderr('Error: missing <model>. Usage: wireseal-verify diff <model> --byok <key> --provider <provider>');
          return 1;
        }
        if (!byokKey) {
          io.stderr('Error: missing --byok <official-key>.');
          return 1;
        }
        if (!providerRaw || !isSupportedDiffProvider(providerRaw)) {
          io.stderr(
            `Error: invalid or missing --provider. Supported: ${SUPPORTED_DIFF_PROVIDERS.join(', ')}`,
          );
          return 1;
        }

        let prompts = 3;
        if (promptsRaw !== undefined) {
          const parsedPrompts = Number.parseInt(promptsRaw, 10);
          if (!Number.isInteger(parsedPrompts) || parsedPrompts < 1 || parsedPrompts > 10) {
            io.stderr('Error: --prompts must be an integer between 1 and 10.');
            return 1;
          }
          prompts = parsedPrompts;
        }

        const result = await runDiffAudit({
          model,
          byokKey,
          provider: providerRaw,
          apiBaseUrl,
          apiKey,
          prompts,
          json: jsonMode,
          noColor,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatDiffResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      default: {
        io.stderr(`Error: unknown command "${parsed.command}". Run "wireseal-verify --help" for usage.`);
        return 1;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (jsonMode) {
      io.stdout(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      io.stderr(`Error: ${message}`);
    }
    return 1;
  }
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
