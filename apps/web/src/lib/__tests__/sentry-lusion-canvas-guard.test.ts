// SPDX-License-Identifier: AGPL-3.0-only
import HomePage from '@/app/page';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

globalThis.React = React;
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from '@/components/app-providers';
import {
  createPinpointSprite,
  getSafeCanvas2DContext,
  hasFullCanvas2D,
} from '@/components/landing-lusion-flow';

function createFullMockContext(): Record<string, unknown> {
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    drawImage: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    restore: vi.fn(),
    save: vi.fn(),
    setTransform: vi.fn(),
    stroke: vi.fn(),
  };
}

describe('WIRESEAL-F: LandingLusionFlow Canvas 2D capability guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects null, empty, and stubbed CanvasRenderingContext2D objects missing createRadialGradient', () => {
    expect(hasFullCanvas2D(null)).toBe(false);
    expect(hasFullCanvas2D(undefined)).toBe(false);
    expect(hasFullCanvas2D({})).toBe(false);

    const stubWithoutGradient = createFullMockContext();
    delete stubWithoutGradient.createRadialGradient;
    expect(hasFullCanvas2D(stubWithoutGradient)).toBe(false);

    const stubWithoutDrawImage = createFullMockContext();
    delete stubWithoutDrawImage.drawImage;
    expect(hasFullCanvas2D(stubWithoutDrawImage)).toBe(false);

    expect(hasFullCanvas2D(createFullMockContext())).toBe(true);
  });

  it('returns null from getSafeCanvas2DContext when getContext returns a stub or throws', () => {
    const stubCtx = createFullMockContext();
    delete stubCtx.createRadialGradient;
    expect(getSafeCanvas2DContext({ getContext: () => stubCtx } as unknown as HTMLCanvasElement)).toBeNull();

    expect(
      getSafeCanvas2DContext({
        getContext: () => {
          throw new DOMException('Canvas blocked', 'SecurityError');
        },
      } as unknown as HTMLCanvasElement),
    ).toBeNull();

    expect(
      getSafeCanvas2DContext({} as unknown as HTMLCanvasElement),
    ).toBeNull();

    const fullCtx = createFullMockContext();
    expect(
      getSafeCanvas2DContext(
        { getContext: () => fullCtx } as unknown as HTMLCanvasElement,
        { alpha: false },
      ),
    ).toBe(fullCtx);
  });

  it('does not throw in createPinpointSprite when getContext returns a stub, throws, or returns a broken gradient', () => {
    const stubCanvas = (getContext: () => unknown) => {
      const el = { width: 0, height: 0, getContext };
      vi.stubGlobal('document', { createElement: () => el });
      return el;
    };

    const missingGrad = createFullMockContext();
    delete missingGrad.createRadialGradient;
    const c1 = stubCanvas(() => missingGrad);
    expect(() => createPinpointSprite('255,255,255', '200,200,200', '100,100,100', 24)).not.toThrow();
    expect(c1.width).toBe(24);

    stubCanvas(() => {
      throw new Error('Anti-fingerprinting shield blocked canvas');
    });
    expect(() => createPinpointSprite('255,255,255', '200,200,200', '100,100,100', 24)).not.toThrow();

    const nullGradCtx = createFullMockContext();
    nullGradCtx.createRadialGradient = vi.fn(() => null);
    stubCanvas(() => nullGradCtx);
    expect(() => createPinpointSprite('255,255,255', '200,200,200', '100,100,100', 24)).not.toThrow();

    const throwingGradCtx = createFullMockContext();
    throwingGradCtx.createRadialGradient = vi.fn(() => {
      throw new TypeError('createRadialGradient blocked');
    });
    stubCanvas(() => throwingGradCtx);
    expect(() => createPinpointSprite('255,255,255', '200,200,200', '100,100,100', 24)).not.toThrow();
  });

  it('renders LandingLusionFlow with all 4 chapters and hero CTAs visible without canvas', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
        children: React.createElement(HomePage),
      }),
    );

    expect(html).toContain('id="chapter-1"');
    expect(html).toContain('id="chapter-2"');
    expect(html).toContain('id="chapter-3"');
    expect(html).toContain('id="chapter-4"');
    expect(html).not.toContain('opacity:0');
    expect(html).toContain('href="/models"');
  });
});
