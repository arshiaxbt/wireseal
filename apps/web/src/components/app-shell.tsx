'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n/context';
import { parseLocalizedPathname } from '@/lib/i18n/routing';

const AppShellFrame = dynamic(
  () => import('./app-shell-frame').then((mod) => ({ default: mod.AppShellFrame })),
  { ssr: true },
);

export function AppShell({
  children,
  localized = false,
}: {
  readonly children: React.ReactNode;
  readonly localized?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { syncNavigator } = useI18n();

  React.useEffect(() => {
    if (!pathname || localized) return;
    syncNavigator({
      pathname,
      push: (href) => router.push(href),
    });
  }, [localized, pathname, router, syncNavigator]);

  // Prefixed pages render the frame inside their server-provided dictionary.
  // The root shell still synchronizes navigation for overlays across routes.
  const route = parseLocalizedPathname(pathname);
  const hasLocaleLayout = route.hasPrefix && !route.hasEnglishPrefix && route.isLocalizedRoute;
  if (
    route.basePath === '/' ||
    route.basePath === '/oauth/authorize' ||
    localized !== hasLocaleLayout
  ) {
    return <>{children}</>;
  }
  return <AppShellFrame pathname={pathname}>{children}</AppShellFrame>;
}
