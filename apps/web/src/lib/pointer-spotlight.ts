// SPDX-License-Identifier: AGPL-3.0-only
import type * as React from 'react';

const cachedRects = new WeakMap<HTMLElement, DOMRect>();
let resizeListenerBound = false;
let currentEpoch = 0;
const elementEpochs = new WeakMap<HTMLElement, number>();

function ensureInvalidateListeners(): void {
  if (resizeListenerBound || typeof window === 'undefined') return;
  resizeListenerBound = true;
  const bump = () => {
    currentEpoch += 1;
  };
  window.addEventListener('resize', bump, { passive: true });
  window.addEventListener('scroll', bump, { passive: true, capture: true });
}

export function createSpotlightHandlers(disabled?: boolean | null): {
  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
} {
  return {
    onPointerEnter: (e) => {
      if (disabled) return;
      ensureInvalidateListeners();
      const el = e.currentTarget;
      cachedRects.set(el, el.getBoundingClientRect());
      elementEpochs.set(el, currentEpoch);
    },
    onPointerMove: (e) => {
      if (disabled) return;
      ensureInvalidateListeners();
      const el = e.currentTarget;
      let rect = cachedRects.get(el);
      if (!rect || elementEpochs.get(el) !== currentEpoch) {
        rect = el.getBoundingClientRect();
        cachedRects.set(el, rect);
        elementEpochs.set(el, currentEpoch);
      }
      el.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
      el.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
    },
  };
}
