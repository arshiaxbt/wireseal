// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { DirectoryProvider } from './directory-provider';

/**
 * Server Component wrapper for interactive routes (`/models`, `/keys`, `/playground`,
 * `/verify`, `/status`, `/connect`) that fetches live KV/D1/Neon directory telemetry
 * and hydrates `DirectoryProvider` synchronously for SSR + client hydration, keeping
 * `/` and all static SEO/docs pages completely free of live DB queries and the 177 KB catalog chunk.
 */
export async function ServerDirectoryProvider({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const fullDirectory = await getWiresealDirectoryData();
  const slimDirectory = toSlimDirectoryPayload(fullDirectory);
  return <DirectoryProvider slimDirectory={slimDirectory}>{children}</DirectoryProvider>;
}
