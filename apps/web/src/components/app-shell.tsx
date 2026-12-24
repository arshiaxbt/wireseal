'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

const AppShellFrame = dynamic(
  () => import('./app-shell-frame').then((mod) => ({ default: mod.AppShellFrame })),
  { ssr: true },
);

export function AppShell({ children }: { readonly children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/' || pathname === '/oauth/authorize') {
    return <>{children}</>;
  }
  return <AppShellFrame pathname={pathname}>{children}</AppShellFrame>;
}
