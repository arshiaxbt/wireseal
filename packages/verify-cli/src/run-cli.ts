// SPDX-License-Identifier: Apache-2.0
import { fstatSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { getBooleanFlag, getStringFlag, parseArgs, routingFlag, validateFlags } from './lib/args.js';
import { readWiresealConfig, resolveSavedApiKey } from './lib/config.js';
import { DEFAULT_API_BASE_URL, type FetchLike } from './lib/http.js';
import { createStyler, isColorDisabled } from './lib/format.js';
import {
  deriveWebBaseUrl,
  formatInitResult,
  isSupportedInitClient,
  runInit,
  SUPPORTED_INIT_CLIENTS,
  type InitClientTarget,
} from './commands/init.js';
import {
  isSupportedRunClient,
  runManagedClient,
  SUPPORTED_RUN_CLIENTS,
} from './commands/run.js';
import {
  DEFAULT_KEYS_DASHBOARD_URL,
  formatLoginResult,
  runLogin,
  tryOpenBrowser,
} from './commands/login.js';
import { formatModelsResult, runModels } from './commands/models.js';
import {
  formatUsageResult,
  isSupportedUsageWindow,
  runUsage,
  SUPPORTED_USAGE_WINDOWS,
  type UsageWindow,
} from './commands/usage.js';
import {
  chatRouting,
  formatChatCitations,
  formatChatResult,
  formatChatTurnFooter,
  runChat,
  streamChatTurn,
  type ChatMessage,
} from './commands/chat.js';
import { runChatRepl } from './commands/chat-repl.js';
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
import {
  clientDoctorReport,
  type DoctorClientTarget,
  type DoctorConfiguration,
  formatClientDoctorResult,
  isSupportedDoctorClient,
  runClientDoctor,
  SUPPORTED_DOCTOR_CLIENTS,
} from './commands/doctor-client.js';
import { formatAuditResult, runAudit } from './commands/audit.js';
import {
  formatMigrateResult,
  isSupportedMigrateSource,
  runMigrate,
  SUPPORTED_MIGRATE_SOURCES,
} from './commands/migrate.js';
import { formatProbeResult, runProbe } from './commands/probe.js';
import {
  formatDiffResult,
  isSupportedDiffProvider,
  runDiffAudit,
  SUPPORTED_DIFF_PROVIDERS,
} from './commands/diff.js';

export const CLI_VERSION = '4.7.0';

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly doctorConfiguration?: (client: DoctorClientTarget, apiBaseUrl: string) => Promise<DoctorConfiguration | null>;
  readonly writeRaw?: (text: string) => void;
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
  wireseal keys [--api URL] [--no-open] [--json]
  wireseal init [--key wsl_live_...] [--base-url URL] [--web-url URL] [--client <${SUPPORTED_INIT_CLIENTS.join('|')}>] [--model MODEL] [--never-stop|--no-never-stop] [--zdr|--no-zdr] [--redact] [--compact] [--cache] [--online] [--non-interactive] [--dry-run] [--json]
  wireseal run [--model MODEL] [--never-stop|--no-never-stop] [--zdr|--no-zdr] [--redact] [--api URL] [--api-key KEY] -- <${SUPPORTED_RUN_CLIENTS.join('|')}> [args...]
  wireseal models [--zdr] [--modality <m>] [--api URL] [--api-key KEY] [--json]
  wireseal usage [--window <${SUPPORTED_USAGE_WINDOWS.join('|')}>] [--api URL] [--api-key KEY] [--json]
  wireseal chat [prompt] [--stdin] [--model wireseal/never-stop] [--never-stop|--no-never-stop] [--zdr] [--redact] [--online] [--compact] [--cache] [--system TEXT] [--no-stream] [--no-think] [--api URL] [--api-key KEY] [--json]
  wireseal combos [--api URL] [--api-key KEY] [--json]
  wireseal cooldowns clear [--provider <p>] [--key-label LABEL] [--api URL] [--api-key KEY] [--json]
  wireseal doctor [--api URL] [--api-key KEY] [--json]
  wireseal doctor [--client <${SUPPORTED_DOCTOR_CLIENTS.join('|')}>] [--url URL] [--live] [--json] [--report]
  wireseal audit --url <base-url> [--model ID] [--api-key KEY] [--timeout-ms N] [--allow-local] [--json]
  wireseal migrate --from <${SUPPORTED_MIGRATE_SOURCES.join('|')}> [--path DIR] [--dry-run] [--apply] [--zdr] [--redact] [--json]
  wireseal mcp [--gateway URL] [--api-key KEY]
  wireseal receipt <receipt-id> [--api URL] [--json]
  wireseal log-verify [--api URL] [--state-file PATH] [--json]
  wireseal probe <model> [--api URL] [--api-key KEY] [--json]
  wireseal diff <model> --byok <official-key> --provider <${SUPPORTED_DIFF_PROVIDERS.join('|')}> [--api URL] [--api-key KEY] [--prompts N] [--json]

Interactive Chat & Piping:
  wireseal chat                  Launch interactive streaming Terminal Chat REPL on a TTY
  git diff | wireseal chat       Pipe stdin directly as the prompt (or combine: cat err.log | wireseal chat "explain")

Options:
  --gateway, --api, --base-url, --api-base URL  Wireseal API base URL (default: ${DEFAULT_API_BASE_URL} or $WIRESEAL_API_URL)
  --web-url URL          Wireseal web dashboard base URL for receipt verify links (derived automatically by default)
  --api-key, --key KEY   Wireseal API key (default: $WIRESEAL_API_KEY, .env, or ~/.wireseal/config.json)
  --client TARGET        Target tool for init (${SUPPORTED_INIT_CLIENTS.join(' | ')})
  --model MODEL          Model or alias for init/chat (default: wireseal/never-stop)
  --never-stop / --no-never-stop
                         Enable/disable Never-Stop Mode cross-provider failover
  --zdr / --no-zdr       Force Zero Data Retention mode on/off
  --redact               Scrub secrets & PII in RAM before upstream egress (init/chat)
  --online               Enable live web search grounding (init/chat)
  --compact              Enable prompt compaction before upstream egress (init/chat)
  --cache                Enable edge exact-match response caching (init/chat)
  --stdin                Read all piped text alongside the chat prompt
  --fast, --fallback     Add fast or fallback routing modifiers during init
  --no-stream            Disable SSE streaming and wait for full chat completion
  --no-think             Hide dim reasoning/thinking tokens during streaming chat
  --modality NAME        Filter models by modality (chat, image, audio-tts, audio-stt, embeddings, rerank, ocr, 3d, video, decision)
  --window RANGE         Usage window for usage (${SUPPORTED_USAGE_WINDOWS.join(' | ')}, default: 24h)
  --provider NAME        Upstream provider ID (cooldowns clear / diff)
  --no-open              Do not launch browser during login
  --non-interactive      Run init without interactive prompts
  --dry-run              Preview init/migrate config changes without writing files
  --apply                Apply migrate changes in place (creates 0600 backups in ~/.wireseal/backups/)
  --from SOURCE          Migration source for migrate (${SUPPORTED_MIGRATE_SOURCES.join(' | ')})
  --path DIR             Directory to scan for migrate (default: current working directory)
  --url URL              Target OpenAI-compatible base URL for audit/doctor
  --report               Shareable doctor JSON. Offline unless --live is supplied.
  --live                 Run authorized live probes during doctor (uses your configured API key only)
  --timeout-ms N         Request timeout in milliseconds for audit (default: 10000, range: 100-120000)
  --allow-local          Allow audit to target localhost / private / loopback addresses
  --state-file PATH      Local checkpoint state file for log-verify (default: ${DEFAULT_STATE_FILE})
  --byok KEY             Official upstream API key for blind diff (sent only to the selected upstream)
  --prompts N            Number of randomized prompts for diff (default: 3, range: 1-10)
  --json                 Output machine-readable JSON
  -v, --version          Print CLI version
  -h, --help             Show this help message
`;

async function readStreamToString(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isProcessStdinRegularFile(stream: Readable): boolean {
  if (stream !== process.stdin) return false;
  try {
    return fstatSync(0).isFile();
  } catch {
    return false;
  }
}

/**
 * Reads piped stdin when a positional prompt was already supplied (`cat err.log | wireseal chat "explain"`)
 * without hanging indefinitely when `stdin` is an idle open pipe in non-TTY subprocesses (`execFile` / `spawn` / CI).
 */
async function readOptionalPipedStdin(
  stream: Readable,
  firstChunkTimeoutMs = 25,
): Promise<string> {
  if (stream.destroyed || (stream as { closed?: boolean }).closed) {
    return '';
  }
  if (stream.readableEnded && stream.readableLength === 0) {
    return '';
  }
  if (stream.readableEnded) {
    return readStreamToString(stream);
  }

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let gotChunk = false;
    let settled = false;

    const cleanup = (pauseStream: boolean): void => {
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('close', onEnd);
      stream.removeListener('error', onError);
      if (pauseStream) {
        try {
          stream.pause();
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      if (settled || gotChunk) return;
      settled = true;
      cleanup(true);
      resolve('');
    }, firstChunkTimeoutMs);

    const onData = (chunk: Buffer | string): void => {
      if (!gotChunk) {
        gotChunk = true;
        clearTimeout(timer);
      }
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk));
    };

    const onEnd = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup(false);
      resolve(Buffer.concat(chunks).toString('utf8'));
    };

    const onError = (err: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup(true);
      reject(err);
    };

    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('close', onEnd);
    stream.once('error', onError);
    stream.resume();
  });
}

export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (text) => process.stdout.write(`${text}\n`),
    writeRaw: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(`${text}\n`),
    stdin: process.stdin,
    stdinIsTTY: Boolean(process.stdin.isTTY),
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
  const doctorReport = parsed.command === 'doctor' && parsed.flags.report !== undefined;
  const apiBaseUrl =
    getStringFlag(parsed.flags, 'gateway') ??
    getStringFlag(parsed.flags, 'base-url') ??
    getStringFlag(parsed.flags, 'api-base') ??
    getStringFlag(parsed.flags, 'api') ??
    env['WIRESEAL_API_URL'] ??
    env['WIRESEAL_API_BASE'];
  const explicitKey = getStringFlag(parsed.flags, 'key') ?? getStringFlag(parsed.flags, 'api-key');
  const credentials = {
    apiBaseUrl,
    apiKey: explicitKey,
    env,
    cwd: io.cwd ?? process.cwd(),
    homeDir: io.homeDir ?? env.HOME ?? env.USERPROFILE,
  };

  try {
    validateFlags(parsed.flags);
    const zdr = routingFlag(parsed.flags, 'zdr');
    const neverStop = routingFlag(parsed.flags, 'never-stop');
    switch (parsed.command) {
      case 'login': {
        const result = await runLogin({
          apiKey: explicitKey ?? env.WIRESEAL_API_KEY,
          apiBaseUrl,
          noOpen: getBooleanFlag(parsed.flags, 'no-open'),
          homeDir: credentials.homeDir,
          fetchFn: io.fetchFn,
          stdinIsTTY: io.stdinIsTTY,
          promptForKey: io.promptForKey,
          openBrowserFn: io.openBrowserFn,
          stderr: io.stderr,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatLoginResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'keys': {
        const base = apiBaseUrl ?? (await readWiresealConfig(credentials.homeDir))?.apiBaseUrl;
        const keysUrl = base
          ? `${deriveWebBaseUrl(base)}/keys`
          : DEFAULT_KEYS_DASHBOARD_URL;
        const noOpen = getBooleanFlag(parsed.flags, 'no-open');
        const shouldOpen = !noOpen && (Boolean(io.openBrowserFn) || Boolean(io.stdinIsTTY));
        const browserOpened = shouldOpen
          ? await (io.openBrowserFn ? io.openBrowserFn(keysUrl) : tryOpenBrowser(keysUrl))
          : false;
        const payload = { ok: true, keysUrl, browserOpened };
        io.stdout(
          jsonMode
            ? JSON.stringify(payload, null, 2)
            : `Wireseal API Keys & BYOK Vault: ${keysUrl}${browserOpened ? ' (opened in browser)' : ''}`,
        );
        return 0;
      }

      case 'models': {
        const result = await runModels({
          ...credentials,
          zdrOnly: zdr,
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
        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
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
        const promptArg = parsed.positionals.join(' ').trim();
        const routing = chatRouting(getStringFlag(parsed.flags, 'model'), neverStop);
        if (routing.zdr && zdr === false) throw new Error('Cannot combine :zdr with --no-zdr.');
        if (routing.neverStop && neverStop === false) {
          throw new Error('Cannot combine Never-Stop routing with --no-never-stop.');
        }
        const model = routing.model;
        const systemPrompt = getStringFlag(parsed.flags, 'system');
        const redact = getBooleanFlag(parsed.flags, 'redact');
        const online = getBooleanFlag(parsed.flags, 'online');
        const compact = getBooleanFlag(parsed.flags, 'compact');
        const cache = getBooleanFlag(parsed.flags, 'cache');
        const noStream = getBooleanFlag(parsed.flags, 'no-stream');
        const showThinking = !getBooleanFlag(parsed.flags, 'no-think');

        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
        const stdinIsTTY =
          io.stdinIsTTY ?? (io.stdin ? Boolean((io.stdin as NodeJS.ReadStream).isTTY) : false);

        // Launch interactive Terminal Chat REPL when run with no prompt on a TTY
        if (!promptArg && stdinIsTTY && !jsonMode) {
          const replResult = await runChatRepl({
            model,
            systemPrompt,
            zdr,
            redact,
            online,
            compact,
            cache,
            neverStop,
            showThinking,
            apiBaseUrl,
            apiKey,
            noColor,
            stdin: io.stdin,
            stdout: io.stdout,
            writeRaw: io.writeRaw,
            stderr: io.stderr,
            fetchFn: io.fetchFn,
          });
          return replResult.ok ? 0 : 1;
        }

        // Read piped stdin when provided on a non-TTY stream (`git diff | wireseal chat`).
        // When `promptArg` is already given on argv, do not block forever on an idle open pipe
        // (such as `spawn`/`execFile`/CI runners with default `stdio: 'pipe'`).
        let pipedText = '';
        if (io.stdin && !stdinIsTTY) {
          const forceFullStdin =
            !promptArg ||
            getBooleanFlag(parsed.flags, 'stdin') ||
            isProcessStdinRegularFile(io.stdin);
          const rawStdin = forceFullStdin
            ? await readStreamToString(io.stdin)
            : await readOptionalPipedStdin(io.stdin);
          pipedText = rawStdin.trim();
        }

        const prompt =
          promptArg && pipedText
            ? `${promptArg}\n\n${pipedText}`
            : promptArg || pipedText;

        if (!prompt) {
          io.stderr(
            'Error: missing <prompt>. Usage: wireseal chat [prompt] [--stdin] [--model wireseal/never-stop] (or run on a TTY for interactive mode, or pipe stdin)',
          );
          return 1;
        }

        // Keep --json and --no-stream non-streaming and 100% backward-compatible
        if (jsonMode || noStream) {
          const result = await runChat({
            prompt,
            model,
            systemPrompt,
            zdr,
            redact,
            online,
            compact,
            cache,
            neverStop,
            apiBaseUrl,
            apiKey,
            fetchFn: io.fetchFn,
          });
          io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatChatResult(result, noColor));
          return result.ok ? 0 : 1;
        }

        // Single-shot streaming chat turn
        const s = createStyler(noColor);
        const messages: ChatMessage[] = [];
        if (systemPrompt?.trim()) {
          messages.push({ role: 'system', content: systemPrompt.trim() });
        }
        messages.push({ role: 'user', content: prompt });

        let printedReasoning = false;
        let printedContent = false;
        let lastContentChar = '';
        let bufferedLine = '';

        const writeChunk = (chunk: string): void => {
          if (!chunk) return;
          if (io.writeRaw) {
            io.writeRaw(chunk);
            return;
          }
          bufferedLine += chunk;
          let nl = bufferedLine.indexOf('\n');
          while (nl !== -1) {
            io.stdout(bufferedLine.slice(0, nl));
            bufferedLine = bufferedLine.slice(nl + 1);
            nl = bufferedLine.indexOf('\n');
          }
        };

        const flushBuffered = (): void => {
          if (!io.writeRaw && bufferedLine.length > 0) {
            io.stdout(bufferedLine);
            bufferedLine = '';
          }
        };

        const streamResult = await streamChatTurn({
          messages,
          model,
          zdr,
          redact,
          online,
          compact,
          cache,
          neverStop,
          persistReceipt: true,
          apiBaseUrl,
          apiKey,
          fetchFn: io.fetchFn,
          onReasoningDelta: (delta) => {
            if (!showThinking) return;
            if (!printedReasoning) {
              printedReasoning = true;
              writeChunk(s.dim('[thinking] '));
            }
            writeChunk(s.dim(delta));
          },
          onContentDelta: (delta) => {
            if (printedReasoning && !printedContent) {
              writeChunk('\n');
            }
            printedContent = true;
            lastContentChar = delta[delta.length - 1] ?? lastContentChar;
            writeChunk(delta);
          },
        });

        if (!streamResult.ok) {
          flushBuffered();
          if (io.writeRaw && (printedReasoning || printedContent)) {
            io.writeRaw('\n');
          }
          io.stderr(`${s.failBadge('ERROR')} ${streamResult.error ?? 'Chat completion failed.'}`);
          return 1;
        }

        if (io.writeRaw) {
          if ((printedContent && lastContentChar !== '\n') || (printedReasoning && !printedContent)) {
            io.writeRaw('\n');
          }
        } else {
          flushBuffered();
        }

        if (streamResult.webCitations.length > 0) {
          io.stdout(formatChatCitations(streamResult.webCitations, noColor));
        }
        io.stdout(formatChatTurnFooter(streamResult, noColor));
        return 0;
      }

      case 'combos': {
        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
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
        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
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

        const result = await runInit({
          apiKey: explicitKey,
          apiBaseUrl,
          webBaseUrl: getStringFlag(parsed.flags, 'web-url'),
          client,
          zdr,
          redact: getBooleanFlag(parsed.flags, 'redact'),
          online: getBooleanFlag(parsed.flags, 'online'),
          compact: getBooleanFlag(parsed.flags, 'compact'),
          cache: getBooleanFlag(parsed.flags, 'cache'),
          fast: getBooleanFlag(parsed.flags, 'fast'),
          fallback: getBooleanFlag(parsed.flags, 'fallback'),
          model: getStringFlag(parsed.flags, 'model'),
          neverStop,
          nonInteractive: getBooleanFlag(parsed.flags, 'non-interactive'),
          dryRun: getBooleanFlag(parsed.flags, 'dry-run'),
          json: jsonMode,
          noColor,
          cwd: io.cwd,
          homeDir: credentials.homeDir,
          fetchFn: io.fetchFn,
          env,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatInitResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'run': {
        const clientRaw = parsed.positionals[0];
        if (!clientRaw || !isSupportedRunClient(clientRaw)) {
          io.stderr(
            `Error: usage: wireseal run [options] -- <${SUPPORTED_RUN_CLIENTS.join('|')}> [args...]`,
          );
          return 1;
        }
        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
        const result = await runManagedClient({
          client: clientRaw,
          clientArgs: parsed.positionals.slice(1),
          apiKey,
          apiBaseUrl,
          model: getStringFlag(parsed.flags, 'model'),
          zdr,
          neverStop,
          redact: getBooleanFlag(parsed.flags, 'redact'),
          cwd: io.cwd,
          env,
          fetchFn: io.fetchFn,
          reportStream: (text) => io.stderr(text),
          noColor,
        });
        if (result.error) {
          io.stderr(`Error: ${result.error}`);
        }
        return result.exitCode;
      }

      case 'mcp': {
        const result = await runMcpBridge({
          ...credentials,
          gatewayUrl: apiBaseUrl,
          input: io.stdin,
          stdout: io.stdout,
          stderr: io.stderr,
          fetchFn: io.fetchFn,
        });
        return result.ok ? 0 : 1;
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
        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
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
        if (parsed.positionals.length) throw new Error('Unexpected doctor argument. Use --live=false to stay offline.');
        const clientRaw = getStringFlag(parsed.flags, 'client');
        const liveFlag = getBooleanFlag(parsed.flags, 'live');
        const doctorUrl = getStringFlag(parsed.flags, 'url');
        if (parsed.flags.url !== undefined && !doctorUrl?.trim()) throw new Error('Missing value for --url.');
        if (doctorReport && !getBooleanFlag(parsed.flags, 'report')) throw new Error('Invalid --report.');
        if (doctorReport || clientRaw !== undefined || parsed.flags.live !== undefined || doctorUrl !== undefined) {
          if (clientRaw !== undefined && !isSupportedDoctorClient(clientRaw)) {
            if (doctorReport) throw new Error('Invalid --client.');
            io.stderr(
              `Error: invalid --client "${clientRaw}". Supported: ${SUPPORTED_DOCTOR_CLIENTS.join(', ')}`,
            );
            return 1;
          }
          let targetUrl = doctorUrl ?? apiBaseUrl;
          let doctorKey = explicitKey;
          if (liveFlag && !doctorKey) {
            try {
              const saved = await resolveSavedApiKey({ ...credentials, apiBaseUrl: targetUrl });
              targetUrl = saved.apiBaseUrl;
              doctorKey = saved.apiKey;
            } catch {
              doctorKey = undefined;
            }
          }
          const result = await runClientDoctor({
            client: clientRaw,
            url: targetUrl,
            apiBaseUrl,
            apiKey: doctorKey,
            live: liveFlag,
            fetchFn: io.fetchFn,
          });
          if (doctorReport) {
            const config = await io.doctorConfiguration?.(result.client, targetUrl ?? DEFAULT_API_BASE_URL);
            io.stdout(JSON.stringify(clientDoctorReport(result, config ?? null)));
          } else {
            io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatClientDoctorResult(result, noColor));
          }
          return result.ok ? 0 : 1;
        }
        const result = await runDoctor({
          ...credentials,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatDoctorResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'audit': {
        const targetUrl =
          getStringFlag(parsed.flags, 'url') ??
          getStringFlag(parsed.flags, 'base-url') ??
          getStringFlag(parsed.flags, 'api-base') ??
          getStringFlag(parsed.flags, 'gateway') ??
          getStringFlag(parsed.flags, 'api') ??
          parsed.positionals[0];
        if (!targetUrl) {
          io.stderr(
            'Error: missing --url <base-url>. Usage: wireseal-verify audit --url <base-url> [--model ID] [--api-key KEY] [--timeout-ms N] [--allow-local] [--json]',
          );
          return 1;
        }
        const timeoutRaw = getStringFlag(parsed.flags, 'timeout-ms');
        let timeoutMs: number | undefined;
        if (timeoutRaw !== undefined) {
          const trimmedTimeout = timeoutRaw.trim();
          const parsedTimeout = /^\d+$/.test(trimmedTimeout)
            ? Number.parseInt(trimmedTimeout, 10)
            : Number.NaN;
          if (!Number.isInteger(parsedTimeout) || parsedTimeout < 100 || parsedTimeout > 120_000) {
            io.stderr('Error: --timeout-ms must be an integer between 100 and 120000.');
            return 1;
          }
          timeoutMs = parsedTimeout;
        }
        const safeOrigin = (raw: string | undefined): string | null => {
          if (!raw) return null;
          try {
            return new URL(raw).origin;
          } catch {
            return null;
          }
        };
        const targetOrigin = safeOrigin(targetUrl);
        let auditApiKey: string | undefined = explicitKey;
        if (!auditApiKey && targetOrigin) {
          const wiresealOrigin = safeOrigin(
            env['WIRESEAL_API_URL'] ?? env['WIRESEAL_API_BASE'] ?? DEFAULT_API_BASE_URL,
          );
          const openAiOrigin = safeOrigin(env['OPENAI_BASE_URL']) ?? 'https://api.openai.com';
          if (targetOrigin === wiresealOrigin && env['WIRESEAL_API_KEY']) {
            auditApiKey = env['WIRESEAL_API_KEY'];
          } else if (targetOrigin === openAiOrigin && env['OPENAI_API_KEY']) {
            auditApiKey = env['OPENAI_API_KEY'];
          } else if (targetOrigin === 'https://openrouter.ai' && env['OPENROUTER_API_KEY']) {
            auditApiKey = env['OPENROUTER_API_KEY'];
          }
        }
        const result = await runAudit({
          url: targetUrl,
          model: getStringFlag(parsed.flags, 'model'),
          apiKey: auditApiKey,
          timeoutMs,
          allowLocal: getBooleanFlag(parsed.flags, 'allow-local'),
          json: jsonMode,
          noColor,
          fetchFn: io.fetchFn,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatAuditResult(result, noColor));
        return result.ok ? 0 : 1;
      }

      case 'migrate': {
        const fromRaw = getStringFlag(parsed.flags, 'from');
        if (!fromRaw || !isSupportedMigrateSource(fromRaw)) {
          io.stderr(
            `Error: invalid or missing --from. Supported: ${SUPPORTED_MIGRATE_SOURCES.join(', ')}`,
          );
          return 1;
        }
        const dryRunFlag = getBooleanFlag(parsed.flags, 'dry-run');
        const applyFlag = getBooleanFlag(parsed.flags, 'apply');
        if (dryRunFlag && applyFlag) {
          io.stderr('Error: cannot combine --dry-run with --apply.');
          return 1;
        }
        const result = await runMigrate({
          from: fromRaw,
          path: getStringFlag(parsed.flags, 'path'),
          cwd: io.cwd,
          homeDir: credentials.homeDir,
          dryRun: dryRunFlag,
          apply: applyFlag,
          zdr,
          redact: getBooleanFlag(parsed.flags, 'redact'),
          json: jsonMode,
          noColor,
          env,
        });
        io.stdout(jsonMode ? JSON.stringify(result, null, 2) : formatMigrateResult(result, noColor));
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

        const { apiKey, apiBaseUrl } = await resolveSavedApiKey(credentials);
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
    if (doctorReport) {
      io.stdout(JSON.stringify({ schema: 'wireseal.doctor/v1', ok: false, error: 'invalid_arguments' }));
      return 1;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (jsonMode) {
      io.stdout(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      io.stderr(`Error: ${message}`);
    }
    return 1;
  }
}
