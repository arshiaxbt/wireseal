// SPDX-License-Identifier: Apache-2.0
export interface Styler {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly emerald: (text: string) => string;
  readonly red: (text: string) => string;
  readonly amber: (text: string) => string;
  readonly passBadge: (label?: string) => string;
  readonly failBadge: (label?: string) => string;
  readonly warnBadge: (label?: string) => string;
}

export function isColorDisabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '';
}

export function createStyler(noColor = isColorDisabled()): Styler {
  if (noColor) {
    const id = (text: string) => text;
    return {
      bold: id,
      dim: id,
      emerald: id,
      red: id,
      amber: id,
      passBadge: (label = 'PASS') => `[${label}]`,
      failBadge: (label = 'FAIL') => `[${label}]`,
      warnBadge: (label = 'WARN') => `[${label}]`,
    };
  }

  const wrap = (code: string) => (text: string) => `\x1b[${code}m${text}\x1b[0m`;
  const bold = wrap('1');
  const dim = wrap('2');
  // Crisp emerald (#10b981 / ANSI 256-color 36 or bright green 92; 38;5;42 is clean emerald on dark & light terminals)
  const emerald = wrap('38;5;42');
  const red = wrap('38;5;203');
  const amber = wrap('38;5;214');

  return {
    bold,
    dim,
    emerald,
    red,
    amber,
    passBadge: (label = 'PASS') => bold(emerald(`● ${label}`)),
    failBadge: (label = 'FAIL') => bold(red(`✖ ${label}`)),
    warnBadge: (label = 'WARN') => bold(amber(`▲ ${label}`)),
  };
}

export function formatKvLine(styler: Styler, key: string, value: string, width = 22): string {
  return `  ${styler.dim(key.padEnd(width))} ${value}`;
}

export function formatDivider(styler: Styler, length = 64): string {
  return styler.dim('─'.repeat(length));
}
