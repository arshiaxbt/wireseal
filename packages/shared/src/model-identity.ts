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

const YYYY_MM_DD_SUFFIX_REGEX = /(?:[-_])(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const YYYYMMDD_SUFFIX_REGEX = /(?:[-_])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
const YYMMDD_SUFFIX_REGEX = /(?:[-_])(2\d|3\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;
const MMDD_SUFFIX_REGEX = /(?:[-_])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/;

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
  let current = stripNonDateRevisionSuffix(normalizeModelVersionSeparators(slug));
  let date: ModelDateTag | null = null;

  const ymdDash = YYYY_MM_DD_SUFFIX_REGEX.exec(current);
  if (ymdDash) {
    date = { year: ymdDash[1]!, mmdd: `${ymdDash[2]!}${ymdDash[3]!}` };
    current = current.slice(0, ymdDash.index);
  } else {
    const ymd = YYYYMMDD_SUFFIX_REGEX.exec(current);
    if (ymd) {
      date = { year: ymd[1]!, mmdd: `${ymd[2]!}${ymd[3]!}` };
      current = current.slice(0, ymd.index);
    } else {
      const yymmdd = YYMMDD_SUFFIX_REGEX.exec(current);
      if (yymmdd) {
        date = { year: `20${yymmdd[1]!}`, mmdd: `${yymmdd[2]!}${yymmdd[3]!}` };
        current = current.slice(0, yymmdd.index);
      } else {
        const mmdd = MMDD_SUFFIX_REGEX.exec(current);
        if (mmdd) {
          date = { year: null, mmdd: `${mmdd[1]!}${mmdd[2]!}` };
          current = current.slice(0, mmdd.index);
        }
      }
    }
  }

  return {
    base: stripNonDateRevisionSuffix(current),
    date,
  };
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
