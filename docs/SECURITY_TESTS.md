<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Security and parser regression tests

Run the focused suites from the repository root. The gateway and CLI import the shared
package from its build output, so rebuild it after editing the verifier.

```sh
pnpm --filter @wireseal/shared build
pnpm --filter @wireseal/db build
pnpm --filter @wireseal/shared test merkle-properties fuzz-crypto-and-routing
pnpm --filter @wireseal/gateway test redact-properties zdr-properties sse-properties
pnpm --filter wireseal-verify test transparency-properties
```

The suites use local streams, synthetic credentials, mock HTTP responses and temporary
checkpoint files. Seeds live in the tests. Repeat the same command to replay a failure.
Gateway assertions use the current session's placeholders so production nonces stay random.

## Regressions covered

- **Redaction.** Invisible formatting marks and JSON escapes could hide keys. URL
  userinfo and credential query values could pass through. Overlapping matches
  inside bearer values or email addresses could leave a placeholder after restoration.
  The scrubber matches whole credentials, preserves original Unicode spans and
  treats `__proto__` as a JSON field. Repeated JWT prefixes, dotted strings and
  unmatched PEM headers exercise bounded scanning without machine-specific timing limits.
- **Zero data retention.** When every route already supported ZDR, the absence of
  a connected eligible route could produce HTTP 401. The planner and media endpoints
  now return HTTP 422 in that case. The tests derive eligible routes from the shared
  catalog and check the actual candidates and attempted providers, including fallbacks.
- **SSE.** Empty chunks after first-event inspection could leave a pending read
  unresolved. Malformed tool deltas could be forwarded without inspection, and
  upstream interruptions could be reported as rate limits. The tests compare the
  emitted stream and safety report for whole, single-byte and seeded chunk layouts.
- **Transparency.** Verification could stop at the first valid signature and accept
  malformed trailing lines, noncanonical base64 or an invalid empty-tree root.
  The parser checks the complete [signed note](https://c2sp.org/signed-note) and
  [checkpoint](https://c2sp.org/tlog-checkpoint), including agreement between structured
  fields and signed text. Tile paths reject unsafe integers. The CLI validates tree
  bounds before returning an empty proof or recursing and keeps subtree lengths
  above 32 bits intact. Corrupted tiles and rejected notes must leave the previous
  checkpoint file byte-for-byte unchanged.
