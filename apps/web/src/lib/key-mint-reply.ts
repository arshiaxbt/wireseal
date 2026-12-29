// SPDX-License-Identifier: AGPL-3.0-only
interface MintedRow {
  readonly id: string;
  readonly start: string;
  readonly enabled?: boolean;
  readonly zdrOnly?: boolean;
}

export function matchesMintedRow(row: MintedRow | null, plaintext: unknown, strict: boolean): plaintext is string {
  return !!row && typeof row.id === 'string' && row.id.length > 0 &&
    typeof row.start === 'string' && row.start.length > 0 && row.enabled !== false &&
    typeof plaintext === 'string' && plaintext.trim().length > row.start.length &&
    plaintext.startsWith(row.start) &&
    (!strict || row.zdrOnly === true);
}

export function isKeyCreationReply(
  reply: unknown, strict: boolean,
): reply is MintedRow & { readonly name: string; readonly plaintextKey: string } {
  if (!reply || typeof reply !== 'object') return false;
  const row = reply as MintedRow & { name?: unknown; plaintextKey?: unknown };
  return typeof row.name === 'string' && matchesMintedRow(row, row.plaintextKey, strict);
}
