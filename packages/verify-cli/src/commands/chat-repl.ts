// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable, type Readable } from 'node:stream';
import { createStyler, formatDivider } from '../lib/format.js';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';
import {
  chatRouting,
  formatChatCitations,
  formatChatTurnFooter,
  streamChatTurn,
  type ChatMessage,
} from './chat.js';
import { formatReceiptResult, runReceiptVerificationWithRetry } from './receipt.js';

export interface ChatReplOptions {
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly zdr?: boolean;
  readonly redact?: boolean;
  readonly online?: boolean;
  readonly compact?: boolean;
  readonly cache?: boolean;
  readonly neverStop?: boolean;
  readonly showThinking?: boolean;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly sessionId?: string;
  readonly noColor?: boolean;
  readonly stdin?: Readable;
  readonly stdout?: (text: string) => void;
  readonly writeRaw?: (text: string) => void;
  readonly stderr?: (text: string) => void;
  readonly fetchFn?: FetchLike;
  readonly verifyRetryDelaysMs?: readonly number[];
}

export interface ChatReplResult {
  readonly ok: boolean;
  readonly sessionId: string;
  readonly turns: number;
  readonly lastReceiptId: string | null;
  readonly model: string;
  readonly error: string | null;
}

interface ReplState {
  model: string;
  zdr: boolean;
  online: boolean;
  redact: boolean;
  neverStop: boolean;
  cache: boolean;
  compact: boolean;
  showThinking: boolean;
  sessionId: string;
  lastReceiptId: string | null;
  turns: number;
}

interface ReplWriter {
  readonly write: (chunk: string) => void;
  readonly writeLine: (line: string) => void;
  readonly writeError: (line: string) => void;
  readonly flushRaw: () => void;
}

function createReplWriter(options: ChatReplOptions): ReplWriter {
  const stdoutLine = options.stdout;
  const rawFn = options.writeRaw;
  const stderrLine = options.stderr ?? stdoutLine ?? ((t: string) => process.stderr.write(`${t}\n`));
  let pendingRaw = '';

  return {
    write(chunk: string): void {
      if (!chunk) return;
      if (rawFn) {
        rawFn(chunk);
        return;
      }
      if (stdoutLine) {
        pendingRaw += chunk;
        let nl = pendingRaw.indexOf('\n');
        while (nl !== -1) {
          stdoutLine(pendingRaw.slice(0, nl));
          pendingRaw = pendingRaw.slice(nl + 1);
          nl = pendingRaw.indexOf('\n');
        }
        return;
      }
      process.stdout.write(chunk);
    },
    writeLine(line: string): void {
      if (pendingRaw.length > 0 && stdoutLine) {
        stdoutLine(pendingRaw);
        pendingRaw = '';
      }
      if (stdoutLine) {
        stdoutLine(line);
      } else if (rawFn) {
        rawFn(`${line}\n`);
      } else {
        process.stdout.write(`${line}\n`);
      }
    },
    writeError(line: string): void {
      stderrLine(line);
    },
    flushRaw(): void {
      if (pendingRaw.length > 0 && stdoutLine) {
        stdoutLine(pendingRaw);
        pendingRaw = '';
      }
    },
  };
}

function formatActiveFlags(state: ReplState): string {
  const routing = chatRouting(state.model);
  const flags: string[] = [];
  if (state.zdr || routing.zdr) flags.push(':zdr');
  if (state.online) flags.push(':online');
  if (state.redact) flags.push(':redact');
  if (state.neverStop || routing.neverStop) flags.push(':never-stop');
  if (state.compact) flags.push(':compact');
  if (state.cache) flags.push(':cache');
  return flags.length > 0 ? flags.join('') : 'none';
}

function parseToggleArg(arg: string | undefined, current: boolean): boolean {
  if (!arg) return !current;
  const low = arg.trim().toLowerCase();
  if (low === 'on' || low === 'true' || low === '1' || low === 'enable') return true;
  if (low === 'off' || low === 'false' || low === '0' || low === 'disable') return false;
  return current;
}

function formatReplHelp(state: ReplState, noColor?: boolean): string {
  const s = createStyler(noColor);
  const routing = chatRouting(state.model);
  const lines = [
    s.bold('Wireseal Interactive Chat Commands:'),
    `  ${s.emerald('/model [id]')}        Show or switch active model (current: ${state.model})`,
    `  ${s.emerald('/zdr [on|off]')}      Toggle Zero Data Retention (:zdr) [${state.zdr || routing.zdr ? 'ON' : 'off'}]`,
    `  ${s.emerald('/online [on|off]')}   Toggle live web search grounding (:online) [${state.online ? 'ON' : 'off'}]`,
    `  ${s.emerald('/redact [on|off]')}   Toggle RAM PII/secret redaction (:redact) [${state.redact ? 'ON' : 'off'}]`,
    `  ${s.emerald('/never-stop')}        Toggle cross-provider Never-Stop failover [${state.neverStop || routing.neverStop ? 'ON' : 'off'}]`,
    `  ${s.emerald('/cache [on|off]')}    Toggle edge exact-match cache (:cache) [${state.cache ? 'ON' : 'off'}]`,
    `  ${s.emerald('/compact [on|off]')}  Toggle prompt compaction (:compact) [${state.compact ? 'ON' : 'off'}]`,
    `  ${s.emerald('/think [on|off]')}    Toggle dim reasoning/thinking output [${state.showThinking ? 'ON' : 'off'}]`,
    `  ${s.emerald('/verify [rcpt_id]')}  Verify last (or given) receipt offline via Ed25519 + C2SP Merkle`,
    `  ${s.emerald('/clear')}             Clear conversation history and rotate session ID`,
    `  ${s.emerald('/help')}              Show this help`,
    `  ${s.emerald('/exit')} (${s.emerald('/quit')})      Leave interactive chat`,
  ];
  return lines.join('\n');
}

/**
 * Runs an interactive streaming Terminal Chat REPL with live ANSI thinking output,
 * clickable web citations, crisp 1-line Ed25519 receipt footers, slash commands,
 * offline Ed25519 + C2SP Merkle verification, and clean Ctrl+C abort/exit handling.
 */
export async function runChatRepl(options: ChatReplOptions = {}): Promise<ChatReplResult> {
  const s = createStyler(options.noColor);
  const writer = createReplWriter(options);
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const apiKey = options.apiKey?.trim();
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  const initialZdr = Boolean(options.zdr);
  const initialRouting = chatRouting(options.model, options.neverStop);
  const initialOnline = initialZdr || initialRouting.zdr ? false : Boolean(options.online);

  const state: ReplState = {
    model: initialRouting.model,
    zdr: initialZdr,
    online: initialOnline,
    redact: Boolean(options.redact),
    neverStop: Boolean(options.neverStop),
    cache: Boolean(options.cache),
    compact: Boolean(options.compact),
    showThinking: options.showThinking !== false,
    sessionId: options.sessionId?.trim() || `chat_${randomUUID()}`,
    lastReceiptId: null,
    turns: 0,
  };

  if (!apiKey) {
    const err =
      'Missing Wireseal API key. Run `wireseal login`, set WIRESEAL_API_KEY, or pass --key wsl_live_...';
    writer.writeError(`${s.failBadge('ERROR')} ${err}`);
    return {
      ok: false,
      sessionId: state.sessionId,
      turns: 0,
      lastReceiptId: null,
      model: state.model,
      error: err,
    };
  }

  const history: ChatMessage[] = [];
  const resetHistory = (): void => {
    history.length = 0;
    if (options.systemPrompt?.trim()) {
      history.push({ role: 'system', content: options.systemPrompt.trim() });
    }
  };
  resetHistory();

  writer.writeLine(
    `${s.bold('wireseal chat')}  ${s.emerald(state.model)}  ${s.dim(`flags=${formatActiveFlags(state)} · session=${state.sessionId.slice(0, 13)}`)}`,
  );
  if (initialZdr && options.online) {
    writer.writeLine(
      `${s.warnBadge('PRIVACY')} Disabled :online because :zdr is active (run /zdr to disable ZDR first).`,
    );
  }
  writer.writeLine(
    s.dim('Type a message to stream, /help for slash commands, Ctrl+C to abort a turn or exit.'),
  );
  writer.writeLine(formatDivider(s));

  const input: Readable = options.stdin ?? process.stdin;
  const isTTY = Boolean((input as NodeJS.ReadStream).isTTY);

  const rlOutput = isTTY
    ? new Writable({
        write(chunk, _encoding, callback) {
          writer.write(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
          callback();
        },
      })
    : undefined;

  const rl = createInterface({
    input,
    output: rlOutput,
    terminal: isTTY,
  });

  const buildPrompt = (): string => {
    const badges: string[] = [];
    if (state.zdr) badges.push('zdr');
    if (state.online) badges.push('online');
    if (state.redact) badges.push('redact');
    const suffix = badges.length > 0 ? s.dim(`[${badges.join(',')}]`) + ' ' : '';
    return `${suffix}${s.emerald('wireseal>')} `;
  };

  let activeAbortController: AbortController | null = null;
  let closed = false;

  const handleSigint = (): void => {
    if (activeAbortController) {
      activeAbortController.abort();
      return;
    }
    closed = true;
    writer.writeLine('');
    writer.writeLine(s.dim('Exiting wireseal chat.'));
    rl.close();
  };

  rl.on('SIGINT', handleSigint);
  const attachProcessSigint = input === process.stdin;
  if (attachProcessSigint) {
    process.on('SIGINT', handleSigint);
  }

  const promptIfTty = (): void => {
    if (!closed && isTTY) {
      rl.setPrompt(buildPrompt());
      rl.prompt();
    }
  };

  try {
    promptIfTty();

    for await (const rawLine of rl) {
      if (closed) break;
      const line = rawLine.trim();
      if (!line) {
        promptIfTty();
        continue;
      }

      if (line.startsWith('/')) {
        const spaceIdx = line.indexOf(' ');
        const cmd = (spaceIdx === -1 ? line : line.slice(0, spaceIdx)).toLowerCase();
        const arg = spaceIdx === -1 ? undefined : line.slice(spaceIdx + 1).trim() || undefined;

        switch (cmd) {
          case '/exit':
          case '/quit': {
            closed = true;
            writer.writeLine(s.dim('Goodbye.'));
            rl.close();
            break;
          }

          case '/help': {
            writer.writeLine(formatReplHelp(state, options.noColor));
            break;
          }

          case '/model': {
            if (!arg) {
              writer.writeLine(
                `Active model: ${s.emerald(state.model)} ${s.dim(`(flags: ${formatActiveFlags(state)})`)}`,
              );
            } else {
              state.model = arg;
              if (chatRouting(arg).zdr) state.online = false;
              writer.writeLine(`Switched model to ${s.emerald(state.model)}`);
            }
            break;
          }

          case '/zdr': {
            const pinned = chatRouting(state.model).zdr;
            const next = parseToggleArg(arg, state.zdr || pinned);
            if (pinned && !next) {
              writer.writeLine(s.amber('The selected model requires ZDR. Change /model first.'));
              break;
            }
            state.zdr = next;
            if (next && state.online) {
              state.online = false;
              writer.writeLine(
                `${s.warnBadge('PRIVACY')} ZDR enabled (:zdr) — disabled :online due to :zdr/:online privacy conflict.`,
              );
            } else {
              writer.writeLine(`ZDR (:zdr): ${next ? s.emerald('ON') : s.dim('off')}`);
            }
            break;
          }

          case '/online': {
            const next = parseToggleArg(arg, state.online);
            if (next && (state.zdr || chatRouting(state.model).zdr)) {
              writer.writeLine(
                `${s.warnBadge('CONFLICT')} Cannot enable :online while :zdr is active (live web search conflicts with Zero Data Retention). Run /zdr to disable ZDR first.`,
              );
            } else {
              state.online = next;
              writer.writeLine(`Online grounding (:online): ${next ? s.emerald('ON') : s.dim('off')}`);
            }
            break;
          }

          case '/redact': {
            state.redact = parseToggleArg(arg, state.redact);
            writer.writeLine(`RAM redaction (:redact): ${state.redact ? s.emerald('ON') : s.dim('off')}`);
            break;
          }

          case '/never-stop': {
            const pinned = chatRouting(state.model).neverStop;
            const next = parseToggleArg(arg, state.neverStop || pinned);
            if (pinned && !next) {
              if (state.model !== 'wireseal/never-stop') {
                writer.writeLine(s.amber('The selected model requires Never-Stop. Change /model first.'));
                break;
              }
              state.model = 'wireseal/auto-code';
              writer.writeLine(`Switched model to ${s.emerald(state.model)}`);
            }
            state.neverStop = next;
            writer.writeLine(
              `Never-Stop Mode: ${state.neverStop ? s.emerald('ON') : s.dim('off')}`,
            );
            break;
          }

          case '/cache': {
            state.cache = parseToggleArg(arg, state.cache);
            writer.writeLine(`Edge cache (:cache): ${state.cache ? s.emerald('ON') : s.dim('off')}`);
            break;
          }

          case '/compact': {
            state.compact = parseToggleArg(arg, state.compact);
            writer.writeLine(
              `Prompt compaction (:compact): ${state.compact ? s.emerald('ON') : s.dim('off')}`,
            );
            break;
          }

          case '/think': {
            state.showThinking = parseToggleArg(arg, state.showThinking);
            writer.writeLine(
              `Thinking display: ${state.showThinking ? s.emerald('ON') : s.dim('off')}`,
            );
            break;
          }

          case '/clear': {
            resetHistory();
            state.lastReceiptId = null;
            state.sessionId = `chat_${randomUUID()}`;
            writer.writeLine(
              s.dim(`Conversation history cleared (session=${state.sessionId.slice(0, 13)}).`),
            );
            break;
          }

          case '/verify': {
            const targetReceiptId = arg ?? state.lastReceiptId;
            if (!targetReceiptId) {
              writer.writeLine(
                s.amber('No receipt ID to verify yet. Send a message or run /verify <rcpt_id>.'),
              );
            } else {
              const verifyAbort = new AbortController();
              activeAbortController = verifyAbort;
              try {
                const verification = await runReceiptVerificationWithRetry({
                  receiptId: targetReceiptId,
                  apiBaseUrl,
                  noColor: options.noColor,
                  signal: verifyAbort.signal,
                  fetchFn,
                  retryDelaysMs: options.verifyRetryDelaysMs,
                });
                if (verifyAbort.signal.aborted) {
                  writer.writeLine(s.amber('[aborted]'));
                } else {
                  writer.writeLine(formatReceiptResult(verification, options.noColor));
                }
              } catch (err) {
                if (
                  verifyAbort.signal.aborted ||
                  (err &&
                    typeof err === 'object' &&
                    'name' in err &&
                    (err as { name?: unknown }).name === 'AbortError')
                ) {
                  writer.writeLine(s.amber('[aborted]'));
                } else {
                  writer.writeError(
                    `${s.failBadge('ERROR')} Receipt verification failed: ${err instanceof Error ? err.message : String(err)}`,
                  );
                }
              } finally {
                if (activeAbortController === verifyAbort) {
                  activeAbortController = null;
                }
              }
            }
            break;
          }

          default: {
            writer.writeLine(
              s.amber(`Unknown command "${cmd}". Type /help for available commands.`),
            );
            break;
          }
        }

        if (closed) break;
        promptIfTty();
        continue;
      }

      // Standard user chat turn
      history.push({ role: 'user', content: line });
      const abortController = new AbortController();
      activeAbortController = abortController;

      let printedReasoning = false;
      let printedContent = false;
      let lastContentChar = '';

      const turnResult = await streamChatTurn({
        messages: history,
        model: state.model,
        zdr: state.zdr,
        online: state.online,
        redact: state.redact,
        neverStop: state.neverStop,
        cache: state.cache,
        compact: state.compact,
        persistReceipt: true,
        sessionId: state.sessionId,
        apiBaseUrl,
        apiKey,
        signal: abortController.signal,
        fetchFn,
        onReasoningDelta: (delta) => {
          if (!state.showThinking) return;
          if (!printedReasoning) {
            printedReasoning = true;
            writer.write(s.dim('[thinking] '));
          }
          writer.write(s.dim(delta));
        },
        onContentDelta: (delta) => {
          if (printedReasoning && !printedContent) {
            writer.write('\n');
          }
          printedContent = true;
          lastContentChar = delta[delta.length - 1] ?? lastContentChar;
          writer.write(delta);
        },
      });

      activeAbortController = null;

      if (turnResult.aborted) {
        history.pop();
        if (options.writeRaw || !options.stdout) {
          if (printedReasoning || printedContent) {
            writer.write('\n');
          }
        } else {
          writer.flushRaw();
        }
        writer.writeLine(s.amber('[aborted]'));
        promptIfTty();
        continue;
      }

      if (!turnResult.ok) {
        history.pop();
        if (options.writeRaw || !options.stdout) {
          if (printedReasoning || printedContent) {
            writer.write('\n');
          }
        } else {
          writer.flushRaw();
        }
        writer.writeError(`${s.failBadge('ERROR')} ${turnResult.error ?? 'Stream failed.'}`);
        promptIfTty();
        continue;
      }

      if (options.writeRaw || !options.stdout) {
        if ((printedContent && lastContentChar !== '\n') || (printedReasoning && !printedContent)) {
          writer.write('\n');
        }
      } else {
        writer.flushRaw();
      }

      history.push({ role: 'assistant', content: turnResult.content });
      state.turns += 1;
      if (turnResult.receiptId) {
        state.lastReceiptId = turnResult.receiptId;
      }

      if (turnResult.webCitations.length > 0) {
        writer.writeLine(formatChatCitations(turnResult.webCitations, options.noColor));
      }
      writer.writeLine(formatChatTurnFooter(turnResult, options.noColor));

      promptIfTty();
    }
  } finally {
    activeAbortController?.abort();
    rl.off('SIGINT', handleSigint);
    if (attachProcessSigint) {
      process.off('SIGINT', handleSigint);
    }
    rl.close();
  }

  return {
    ok: true,
    sessionId: state.sessionId,
    turns: state.turns,
    lastReceiptId: state.lastReceiptId,
    model: state.model,
    error: null,
  };
}
