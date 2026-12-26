// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';

export function WebMcpBridge({ apiBaseUrl }: { readonly apiBaseUrl: string }) {
  React.useEffect(() => {
    if (
      typeof document.modelContext?.registerTool !== 'function' &&
      typeof navigator.modelContext?.registerTool !== 'function'
    ) {
      return;
    }

    let disposed = false;
    let unregister: (() => void) | undefined;
    void import('./webmcp-bridge')
      .then(({ mountWebMcpTools }) => {
        if (!disposed) unregister = mountWebMcpTools(apiBaseUrl);
      })
      .catch(() => {
        // Browser agent tools are optional when their chunk is unavailable.
      });
    return () => {
      disposed = true;
      unregister?.();
    };
  }, [apiBaseUrl]);

  return null;
}
