// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { DirectoryProvider } from './directory-provider';

/**
 * Non-blocking Server Component wrapper for interactive routes (`/models`, `/keys`, `/chat`,
 * `/verify`, `/status`, `/connect`). Renders the static `@wireseal/shared` directory shell
 * synchronously with zero cold D1/Neon/Gateway SSR latency, while `DirectoryProvider` hydrates
 * live `/api/models?include_offline=true` telemetry cleanly on the client with `liveFetchedAt`,
 * `liveError`, and `retryLiveFeed` fallback controls.
 */
export function ServerDirectoryProvider({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  return <DirectoryProvider>{children}</DirectoryProvider>;
}
