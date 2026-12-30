// SPDX-License-Identifier: Apache-2.0

export interface ModelDateTag {
  /** Four-digit calendar MMDD (e.g. `"1214"` for Dec 14). */
  readonly mmdd: string;
  /** Four-digit calendar year when explicitly encoded (`YYMMDD`, `YYYYMMDD`, `YYYY-MM-DD`). */
  readonly year: string | null;
}

export interface ParsedModelRevision {
  readonly base: string;
  readonly date: ModelDateTag | null;
}

const NON_DATE_REVISION_SUFFIX_REGEX =
  /(?:[-_](?:00[1-9]|latest|instruct|it|fp8|bf16|fp16|preview|free))$/;

const SNAPSHOT_SUFFIX = /[-_](?:20\d{2}-\d{2}-\d{2}|(?:20\d{2}|[23]\d)?\d{4})$/;
const MAX_DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Normalizes dot-separated numeric model versions to hyphen-separated form
 * (e.g. `deepseek-v4.1-flash` -> `deepseek-v4-1-flash`, `glm-5.3` -> `glm-5-3`)
 * so equivalent upstream slug encodings match without conflating distinct versions
 * (`v4-1` !== `v4-2` and `5-3` !== `53`).
 */
export function normalizeModelVersionSeparators(slug: string): string {
  let current = slug;
  for (let i = 0; i < 3; i++) {
    const next = current.replace(/(\d)\.(\d)/g, '$1-$2');
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * Strips ONLY harmless non-date checkpoint/quantization/instruct/free tags while preserving
 * model family, size, and tier tokens (`-mini`, `-nano`, `-8b`, `-flash`, `-lite`).
 */
export function stripNonDateRevisionSuffix(slug: string): string {
  let current = slug;
  for (let i = 0; i < 4; i++) {
    const next = current.replace(NON_DATE_REVISION_SUFFIX_REGEX, '');
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * Parses and strips harmless non-date revision tags plus a single trailing calendar date
 * snapshot (`YYYY-MM-DD`, `YYYYMMDD`, `YYMMDD`, or `MMDD`) while keeping the date structured
 * so `1214` and `261214` compare equal whereas `1214` and `1017` still trigger substitution alerts.
 */
export function parseModelRevision(slug: string): ParsedModelRevision {
  const base = stripNonDateRevisionSuffix(normalizeModelVersionSeparators(slug));
  const match = SNAPSHOT_SUFFIX.exec(base);
  if (!match) return { base, date: null };

  const digits = match[0].slice(1).replaceAll('-', '');
  const year = digits.length === 4 ? null : digits.length === 6 ? '20' + digits.slice(0, 2) : digits.slice(0, 4);
  const mmdd = digits.slice(-4);
  const day = Number(mmdd.slice(2));
  // Explicit years are always 2000–2099. An undated MMDD may denote leap day.
  const maxDay = MAX_DAYS[Number(mmdd.slice(0, 2))] ?? 0;
  if (!day || day > maxDay || (mmdd === '0229' && year && Number(year) % 4 !== 0)) {
    return { base, date: null };
  }
  return { base: stripNonDateRevisionSuffix(base.slice(0, match.index)), date: { year, mmdd } };
}

/**
 * Returns `true` when two parsed model snapshot dates represent compatible identifiers:
 * - Neither carries a date tag, OR only one carries a date tag (e.g. alias vs dated snapshot), OR
 * - Both carry the exact same calendar `MMDD` with no conflicting four-digit year
 *   (e.g. `1214` === `261214` === `20261214` === `2026-12-14`).
 */
export function areModelDateTagsCompatible(
  reqDate: ModelDateTag | null,
  servedDate: ModelDateTag | null,
): boolean {
  if (!reqDate || !servedDate) return true;
  if (reqDate.mmdd !== servedDate.mmdd) return false;
  if (reqDate.year && servedDate.year && reqDate.year !== servedDate.year) return false;
  return true;
}

/**
 * Splits a model slug into tokens while keeping numeric version components together
 * in exact order (e.g. `glm-5.3` -> `['glm', '5.3']`, `nemotron-3-5-lightning` ->
 * `['nemotron', '3.5', 'lightning']`, `deepseek-v4-1-flash` -> `['deepseek', 'v4.1', 'flash']`).
 * This allows a full version token to move relative to descriptive tokens during benign
 * token reordering while rejecting transposed versions like `5.3` vs `3.5`.
 */
export function tokenizeModelSlugPreservingVersions(slug: string): string[] {
  const raw = normalizeModelVersionSeparators(slug).split(/[-_]+/).filter(Boolean);
  const tokens: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    let tok = raw[i]!;
    if (/^v?\d+$/.test(tok)) {
      while (i + 1 < raw.length && /^\d+$/.test(raw[i + 1]!)) {
        tok = `${tok}.${raw[i + 1]!}`;
        i++;
      }
    }
    tokens.push(tok);
  }
  return tokens;
}

const SIZE_TAG = /^[ae]?\d+b$/;
const BUILD_TAG = /^(?:instruct|it|fp8|bf16|fp16|latest|preview|00[1-9])$/;

/** Compare parsed bases only. Dates are handled once by parseModelRevision, never as extra tags. */
export function matchesModelRevisionBase(requested: string, served: string): boolean {
  if (requested === served) return true;
  const required = tokenizeModelSlugPreservingVersions(requested);
  if (required.length < 3) return false;
  const actual = tokenizeModelSlugPreservingVersions(served);
  if (required[0] !== actual[0] || required.length > actual.length) return false;

  // Allow a whole version to move around a tier, preserving multiplicity and explicit sizes.
  const missing = new Map<string, number>();
  for (const token of required) missing.set(token, (missing.get(token) ?? 0) + 1);
  const allowSize = !required.some((token) => SIZE_TAG.test(token));
  for (const token of actual) {
    const count = missing.get(token);
    if (count === 1) missing.delete(token);
    else if (count) missing.set(token, count - 1);
    else if (!BUILD_TAG.test(token) && !(allowSize && SIZE_TAG.test(token))) return false;
  }
  return missing.size === 0;
}
