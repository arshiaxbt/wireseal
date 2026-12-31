// SPDX-License-Identifier: Apache-2.0
import {
  SUPPORTED_DIFF_PROVIDERS,
  SUPPORTED_DOCTOR_CLIENTS,
  SUPPORTED_INIT_CLIENTS,
  SUPPORTED_MIGRATE_SOURCES,
  SUPPORTED_RUN_CLIENTS,
  SUPPORTED_USAGE_WINDOWS,
} from 'wireseal-verify';

const shells = ['bash', 'zsh', 'fish'];
export const completionUsage = `wireseal completion <${shells.join('|')}>`;
const argumentsByCommand: Record<string, string[]> = {
  completion: shells,
  cooldowns: ['clear'],
  run: [...SUPPORTED_RUN_CLIENTS],
};

const globalFlags = ['-h', '--help', '-v', '--version'];
const endpoint = ['--api', '--gateway', '--base-url', '--api-base'];
const authenticated = [...endpoint, '--api-key', '--key'];
const common = [...authenticated, '--json'];
const flags: Record<string, string[]> = {
  login: [...common, '--no-open'],
  keys: [...endpoint, '--no-open', '--json'],
  init: [
    ...common, '--web-url', '--client', '--model', '--never-stop', '--no-never-stop',
    '--redact', '--online', '--compact', '--cache', '--fast', '--fallback',
    '--zdr', '--no-zdr', '--non-interactive', '--dry-run',
  ],
  models: [...common, '--zdr', '--modality'],
  usage: [...common, '--window'],
  chat: [
    ...common, '--model', '--never-stop', '--no-never-stop', '--zdr', '--redact', '--online',
    '--compact', '--cache', '--system', '--no-stream', '--no-think', '--stdin',
  ],
  run: [...authenticated, '--model', '--never-stop', '--no-never-stop', '--zdr', '--no-zdr', '--redact'],
  combos: common,
  cooldowns: [...common, '--provider', '--key-label'],
  doctor: [...common, '--client', '--url', '--live', '--report'],
  audit: ['--url', '--model', '--api-key', '--key', '--timeout-ms', '--allow-local', '--json'],
  migrate: ['--from', '--path', '--dry-run', '--apply', '--zdr', '--redact', '--json'],
  mcp: authenticated,
  receipt: [...endpoint, '--json'],
  'log-verify': [...endpoint, '--json', '--state-file'],
  probe: common,
  diff: [...common, '--byok', '--provider', '--prompts'],
  completion: [],
};

// Empty lists consume a value without suggesting arbitrary text or credentials.
const values: Record<string, readonly string[]> = {
  '--api': [], '--api-base': [], '--gateway': [], '--base-url': [], '--api-key': [], '--key': [],
  '--web-url': [], '--model': [], '--system': [], '--key-label': [], '--byok': [],
  '--state-file': [], '--url': [], '--timeout-ms': [], '--path': [],
  '--from': SUPPORTED_MIGRATE_SOURCES,
  '--client': SUPPORTED_INIT_CLIENTS,
  '--window': SUPPORTED_USAGE_WINDOWS,
  '--modality': ['chat', 'image', 'audio-tts', 'audio-stt', 'embeddings', 'rerank', 'ocr', '3d', 'video', 'decision'],
  '--provider': [],
  '--prompts': Array.from({ length: 10 }, (_, i) => String(i + 1)),
};

function flagValues(command: string, flag: string): readonly string[] | undefined {
  // cooldowns accepts arbitrary provider IDs. Only diff restricts the set.
  if (command === 'diff' && flag === '--provider') return SUPPORTED_DIFF_PROVIDERS;
  if (command === 'doctor' && flag === '--client') return SUPPORTED_DOCTOR_CLIENTS;
  return values[flag];
}

const commands = Object.keys(flags).join(' ');
const license = '# SPDX-License-Identifier: Apache-2.0';

function generateBashOrZsh(zsh: boolean): string {
  const commandCases = Object.entries(flags)
    .map(([command, options]) => {
      const args = argumentsByCommand[command];
      const positional = args ? `; if [[ -z $arg ]]; then choices+=(${args.join(' ')}); fi` : '';
      return `      ${command}) choices=(${options.join(' ')})${positional} ;;`;
    })
    .join('\n');
  const valueCases = Object.entries(flags)
    .flatMap(([command, options]) => options.map((flag) => {
      const choices = flagValues(command, flag);
      if (choices?.length) return `      ${command}:${flag}) choices=(${choices.join(' ')}) ;;`;
    }))
    .filter(Boolean)
    .join('\n');

  const setup = zsh
    ? 'local cur="$PREFIX"\n  local -a previous=("${words[@]:1:$((CURRENT - 2))}")'
    : 'COMPREPLY=()\n  local cur="${COMP_WORDS[COMP_CWORD]}"\n  local -a previous=("${COMP_WORDS[@]:1:COMP_CWORD-1}")';
  const finish = zsh
    ? `compadd -- "\${choices[@]}"
}

if [[ $funcstack[1] == _wireseal ]]; then
  _wireseal "$@"
else
  compdef _wireseal wireseal
fi`
    : `for word in "\${choices[@]}"; do
    if [[ $word == "$cur"* ]]; then
      COMPREPLY+=("$prefix$word")
    fi
  done
}
complete -F _wireseal wireseal`;

  return `${zsh ? '#compdef wireseal\n' : ''}${license}
_wireseal() {
  ${setup}
  local word cmd='' arg='' option='' prefix=''
  local -a choices
  for word in "\${previous[@]}"; do
    [[ $word == -- ]] && return 0
    if [[ -n $option ]]; then
      [[ $word == = ]] && continue
      option=''
      continue
    fi
    case "$word" in
      ${Object.keys(values).join('|')}) option=$word ;;
      -*) ;;
      *) if [[ -z $cmd ]]; then cmd=$word; else arg=$word; fi ;;
    esac
  done

  if [[ $cur == --*=* ]]; then
    option=\${cur%%=*}
    ${zsh ? "compset -P '*='" : 'prefix="$option="; cur=${cur#*=}'}
  elif [[ $cur == = ]]; then
    cur=''
  fi

  if [[ -n $option ]]; then
    case "$cmd:$option" in
${valueCases}
      log-verify:--state-file) ${zsh ? '_files' : 'compopt -o default'}; return ;;
      migrate:--path) ${zsh ? '_files -/' : 'compopt -o dirnames'}; return ;;
      *) return 0 ;;
    esac
  else
    case "$cmd" in
      '') choices=(${commands}) ;;
${commandCases}
    esac
    choices+=(${globalFlags.join(' ')})
  fi
  ${finish}`;
}

function generateFish(): string {
  const complete = 'complete -c wireseal';
  const lines = [
    license,
    `${complete} -f`,
    `${complete} -n '__fish_use_subcommand' -a '${commands}'`,
    `${complete} -s h -l help`,
    `${complete} -s v -l version`,
  ];
  for (const [command, options] of Object.entries(flags)) {
    const condition = `contains -- ${command} (commandline -opc)[2]`;
    const args = argumentsByCommand[command];
    if (args) {
      lines.push(`${complete} -n '${condition}; and test (count (commandline -opc)) -eq 2' -a '${args.join(' ')}'`);
    }
    for (const flag of options) {
      let line = `${complete} -n '${condition}' -l ${flag.slice(2)}`;
      const choices = flagValues(command, flag);
      if (choices) {
        line += flag === '--state-file' || flag === '--path' ? ' -r -F' : ' -x';
        if (choices.length) line += ` -a '${choices.join(' ')}'`;
      }
      lines.push(line);
    }
  }
  return lines.join('\n');
}

export function generateCompletion(shell: string): string | undefined {
  switch (shell) {
    case 'bash': return generateBashOrZsh(false);
    case 'zsh': return generateBashOrZsh(true);
    case 'fish': return generateFish();
    default: return undefined;
  }
}
