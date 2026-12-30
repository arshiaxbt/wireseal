'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useReducedMotion } from '@/hooks/use-reduced-motion';
import * as React from 'react';
import { useMotionValue, useSpring } from 'motion/react';

export interface AnimatedNumberProps {
  readonly value: number;
  readonly format?: (n: number) => string;
  readonly className?: string;
}

/**
 * 60/120fps zero-rerender spring number counter.
 * Writes directly to DOM `textContent` from Motion's spring callback so React never
 * re-renders per frame (per animation-performance guidelines).
 */
export function AnimatedNumber({ value, format, className }: AnimatedNumberProps) {
  const reduceMotion = useReducedMotion();
  const ref = React.useRef<HTMLSpanElement | null>(null);
  const formatRef = React.useRef(format);
  React.useLayoutEffect(() => {
    formatRef.current = format;
  }, [format]);

  const [initialValue] = React.useState(value);
  const motionValue = useMotionValue(value);
  const spring = useSpring(motionValue, {
    stiffness: 260,
    damping: 30,
    mass: 0.7,
  });

  const formatValue = React.useCallback((n: number) => {
    const fn = formatRef.current;
    return fn ? fn(n) : String(Math.round(n));
  }, []);

  React.useLayoutEffect(() => {
    if (reduceMotion) {
      motionValue.jump(value);
      spring.jump(value);
      if (ref.current) {
        ref.current.textContent = formatValue(value);
      }
      return;
    }
    if (ref.current) ref.current.textContent = formatValue(spring.get());
    motionValue.set(value);
  }, [value, reduceMotion, motionValue, spring, format, formatValue]);

  React.useEffect(() => {
    if (reduceMotion) return;
    const unsubscribe = spring.on('change', (latest) => {
      if (ref.current) {
        ref.current.textContent = formatValue(latest);
      }
    });
    return () => unsubscribe();
  }, [spring, reduceMotion, formatValue]);

  return (
    <span ref={ref} dir="ltr" className={className}>
      {format ? format(reduceMotion ? value : initialValue) : String(Math.round(reduceMotion ? value : initialValue))}
    </span>
  );
}
