'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

type FocusableElement = HTMLElement | SVGElement;

function isFocusableElement(el: Element | null): el is FocusableElement {
  return el !== null && typeof (el as Partial<FocusableElement>).focus === 'function';
}

function getFocusableElements(container: HTMLElement): FocusableElement[] {
  const nodes = Array.from(container.querySelectorAll<Element>(FOCUSABLE_SELECTOR));
  return nodes.filter((el): el is FocusableElement => {
    if (!isFocusableElement(el)) return false;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    // Check visibility cleanly without forcing layout on non-rendered subtrees
    return el.getClientRects().length > 0;
  });
}

/**
 * Accessible dialog/drawer focus trap & focus restoration hook:
 * - Captures the opener `document.activeElement` on open
 * - Moves focus inside `containerRef` (or `initialFocusRef`) on mount/activation
 * - Traps `Tab` and `Shift+Tab` inside `containerRef`
 * - Restores focus back to the opener element cleanly on close/unmount
 */
export function useDialogFocusTrap(
  containerRef: React.RefObject<HTMLElement | null>,
  active: boolean,
  options?: {
    readonly initialFocusRef?: React.RefObject<HTMLElement | null>;
  },
): void {
  const initialFocusRef = options?.initialFocusRef;

  React.useEffect(() => {
    if (!active) return;

    const previousActive = isFocusableElement(document.activeElement)
      ? document.activeElement
      : null;

    const rafId = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;

      const explicitTarget = initialFocusRef?.current;
      if (explicitTarget && container.contains(explicitTarget)) {
        explicitTarget.focus();
        return;
      }

      if (container.contains(document.activeElement)) {
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables[0]) {
        focusables[0].focus();
      } else {
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        container.focus();
      }
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const activeEl = document.activeElement;

      if (event.shiftKey) {
        if (activeEl === first || !container.contains(activeEl)) {
          event.preventDefault();
          last.focus();
        }
      } else if (activeEl === last || !container.contains(activeEl)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);
      if (previousActive && previousActive.isConnected) {
        requestAnimationFrame(() => {
          if (previousActive.isConnected) {
            previousActive.focus();
          }
        });
      }
    };
  }, [active, containerRef, initialFocusRef]);
}
