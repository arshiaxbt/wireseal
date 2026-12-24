// SPDX-License-Identifier: Apache-2.0
import type { Readable } from 'node:stream';
import { getBooleanFlag, getStringFlag, hasFlag, parseArgs } from './lib/args.js';
import { resolveSavedApiKey } from './lib/config.js';
import { DEFAULT_API_BASE_URL, type FetchLike } from './lib/http.js';
import { isColorDisabled } from './lib/format.js';
import {
  formatInitResult,
  isSupportedInitClient,
  runInit,
  SUPPORTED_INIT_CLIENTS,
  type InitClientTarget,
} from './commands/init.js';
import { formatLoginResult, runLogin } from './commands/login.js';
import { formatModelsResult, runModels } from './commands/models.js';
import {
  formatUsageResult,
  isSupportedUsageWindow,
  runUsage,
  SUPPORTED_USAGE_WINDOWS,
  type UsageWindow,
} from './commands/usage.js';
import { formatChatResult, runChat } from './commands/chat.js';
import { formatCombosResult, runCombos } from './commands/combos.js';
import { formatCooldownsClearResult, runCooldownsClear } from './commands/cooldowns.js';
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

export const CLI_VERSION = '4.0.0';

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly stdin?: Readable;
  readonly fetchFn?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly stdinIsTTY?: boolean;
  readonly promptForKey?: () => Promise<string>;
  readonly openBrowserFn?: (url: string) => Promise<boolean>;
}

const HELP_TEXT = `wireseal / wireseal-verify v${CLI_VERSION} — Setup, Inference, Pool Control, MCP Bridge & Cryptographic Verifier

Usage:
  wireseal login [--key wsl_live_...] [--api URL] [--no-open] [--json]
  wireseal init [--key wsl_live_...] [--base-url URL] [--web-url URL] [--client <${SUPPORTED_INIT_CLIENTS.join('|')}>] [--model MODEL] [--never-stop|--no-never-stop] [--zdr|--no-zdr] [--non-interactive] [--dry-run] [--json]
  wireseal models [--zdr] [--modality <m>] [--api URL] [--api-key KEY] [--json]
  wireseal usage [--window <${SUPPORTED_USAGE_WINDOWS.join('|')}>] [--api URL] [--api-key KEY] [--json]
  wireseal chat <prompt> [--model wireseal/never-stop] [--zdr] [--redact] [--online] [--compact] [--cache] [--system TEXT] [--api URL] [--api-key KEY] [--json]
  wireseal combos [--api URL] [--api-key KEY] [--json]
  wireseal cooldowns clear [--provider <p>] [--key-label LABEL] [--api URL] [--api-key KEY] [--json]
  wireseal doctor [--api URL] [--api-key KEY] [--json]
  wireseal mcp [--gateway URL] [--api-key KEY]
  wireseal receipt <receipt-id> [--api URL] [--json]
  wireseal log-verify [--api URL] [--state-file PATH] [--json]
  wireseal probe <model> [--api URL] [--api-key KEY] [--json]
  wireseal diff <model> --byok <official-key> --provider <${SUPPORTED_DIFF_PROVIDERS.join('|')}> [--api URL] [--api-key KEY] [--prompts N] [--json]

Options:
  --gateway, --api, --base-url URL  Wireseal API base URL (default: ${DEFAULT_API_BASE_URL} or $WIRESEAL_API_URL)
  --web-url URL          Wireseal web dashboard base URL for receipt verify links (derived automatically by default)
  --api-key, --key KEY   Wireseal API key (default: $WIRESEAL_API_KEY, .env, or ~/.wireseal/config.json)
  --client TARGET        Target tool for init (${SUPPORTED_INIT_CLIENTS.join(' | ')})
  --model MODEL          Model or alias for init/chat (default: wireseal/never-stop)
  --never-stop / --no-never-stop
                         Enable/disable Never-Stop Mode cross-provider failover
  --zdr / --no-zdr       Force Zero Data Retention mode on/off
  --redact               Scrub secrets & PII in RAM before upstream egress (chat)
  --online               Enable live web search grounding (chat)
  --modality NAME        Filter models by modality (chat, image, audio-tts, audio-stt, embedding, rerank, ocr, 3d, video, decision)
  --window RANGE         Usage window for usage (${SUPPORTED_USAGE_WINDOWS.join(' | ')}, default: 24h)
  --provider NAME        Upstream provider ID (cooldowns clear / diff)
  --no-open              Do not launch browser during login
  --non-interactive      Run init without interactive prompts
  --dry-run              Preview init config changes without writing files or running live smoke test
  --state-file PATH      Local checkpoint state file for log-verify (default: ${DEFAULT_STATE_FILE})
  --byok KEY             Official upstream API key for blind diff (stays strictly local — NEVER sent to Wireseal)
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
  const explicitKey =
    getStringFlag(parsed.flags, 'key') ??
    getStringFlag(parsed.flags, 'api-key') ??
    env['WIRESEAL_API_KEY'];

  const resolveKey = async (): Promise<string | undefined> => {
    const resolved = await resolveSavedApiKey({
      apiKey: explicitKey,
      env,
      cwd: io.cwd ?? process.cwd(),
      homeDir: io.homeDir,
    });
    return resolved.apiKey;
  };

  try {
    switch (parsed.command) {
      case 'login': {
        const result = await runLogin({
          apiKey: getStringFlag(parsed.flags, 'key') ?? getStringFlag(parsed.flags, 'api-key'),
          apiBaseUrl,
          noOpen: getBooleanFlag(parsed.flags, 'no-open'),
          homeDir: io.homeDir,
          fetchFn: io.fetchFn,
          stdinIsTTY: io.stdinIsTTY,
          promptForKey: io.promptForKey,
          openBrowserFn: io.openBrowserFn,
          stderr: io.stderr,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatLoginResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'models': {
        const apiKey = await resolveKey();
        const result = await runModels({
          apiBaseUrl,
          apiKey,
          zdrOnly: getBooleanFlag(parsed.flags, 'zdr'),
          modality: getStringFlag(parsed.flags, 'modality'),
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatModelsResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'usage': {
        const rawWindow = getStringFlag(parsed.flags, 'window') ?? '24h';
        if (!isSupportedUsageWindow(rawWindow)) {
          io.stderr(
            `Error: invalid --window "${rawWindow}". Supported: ${SUPPORTED_USAGE_WINDOWS.join(', ')}`,
          );
          return 1;
        }
        const apiKey = await resolveKey();
        const result = await runUsage({
          apiBaseUrl,
          apiKey,
          window: rawWindow as UsageWindow,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatUsageResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'chat': {
        const prompt = parsed.positionals.join(' ').trim();
        if (!prompt) {
          io.stderr('Error: missing <prompt>. Usage: wireseal chat "<prompt>" [--model wireseal/never-stop]');
          return 1;
        }
        const apiKey = await resolveKey();
        const result = await runChat({
          prompt,
          model: getStringFlag(parsed.flags, 'model') ?? 'wireseal/never-stop',
          systemPrompt: getStringFlag(parsed.flags, 'system'),
          zdr: getBooleanFlag(parsed.flags, 'zdr'),
          redact: getBooleanFlag(parsed.flags, 'redact'),
          online: getBooleanFlag(parsed.flags, 'online'),
          compact: getBooleanFlag(parsed.flags, 'compact'),
          cache: getBooleanFlag(parsed.flags, 'cache'),
          apiBaseUrl,
          apiKey,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatChatResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'combos': {
        const apiKey = await resolveKey();
        const result = await runCombos({
          apiBaseUrl,
          apiKey,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatCombosResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'cooldowns': {
        const subcommand = parsed.positionals[0];
        if (subcommand !== 'clear') {
          io.stderr('Error: usage: wireseal cooldowns clear [--provider <provider>] [--json]');
          return 1;
        }
        const apiKey = await resolveKey();
        const result = await runCooldownsClear({
          provider: getStringFlag(parsed.flags, 'provider'),
          keyLabel: getStringFlag(parsed.flags, 'key-label'),
          apiBaseUrl,
          apiKey,
          fetchFn: io.fetchFn,
        });
        io.stdout(
          jsonMode ? JSON.stringify(result, null, 2) : formatCooldownsClearResult(result, noColor),
        );
        return result.ok ? 0 : 1;
      }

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
          apiKey: explicitKey,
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
        const apiKey = await resolveKey();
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
        const apiKey = await resolveKey();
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
          apiKey: explicitKey,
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
          io.stderr(
            'Error: missing <model>. Usage: wireseal-verify diff <model> --byok <key> --provider <provider>',
          );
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

        const apiKey = await resolveKey();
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
        io.stderr(`Error: unknown command "${parsed.command}". Run "wireseal --help" for usage.`);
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
