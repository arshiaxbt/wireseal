// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import type { SlimWiresealDirectoryPayload } from '@/lib/wireseal-data';
import { DirectoryProvider } from './directory-provider';

/**
 * Non-blocking Server Component wrapper for interactive routes (`/models`, `/keys`, `/chat`,
 * `/verify`, `/status`, `/connect`). Accepts an optional SSR-hydrated `slimDirectory` snapshot
 * (used on `/models` to eliminate post-hydration CLS when offline routes are filtered out), or
 * renders the static `@wireseal/shared` directory shell synchronously while `DirectoryProvider`
 * hydrates live `/api/models?include_offline=true` telemetry cleanly on the client.
 */
export function ServerDirectoryProvider({
  slimDirectory,
  children,
}: {
  readonly slimDirectory?: SlimWiresealDirectoryPayload;
  readonly children?: React.ReactNode;
}) {
  return <DirectoryProvider slimDirectory={slimDirectory}>{children}</DirectoryProvider>;
}
