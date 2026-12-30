'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { MotionConfig } from 'motion/react';

/**
 * Route/overlay-scoped Framer Motion reduced-motion boundary so public/docs/discovery
 * pages avoid bundling `motion/react` (~131 KB) solely for `<MotionConfig>`.
 */
export function MotionBoundary({ children }: { readonly children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
