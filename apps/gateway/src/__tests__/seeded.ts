// SPDX-License-Identifier: AGPL-3.0-only

/** Test-only LCG. Each test owns its state so Vitest ordering cannot affect replay. */
export function seededInt(seed: number) {
  return (exclusiveMax: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * exclusiveMax);
  };
}
