// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpticalSilkCanvas } from '@/components/optical-silk-canvas';
import { componentProbe } from './component-probe';

vi.mock('@/components/app-providers', () => ({
  useWireseal: () => ({ theme: 'dark' }),
  useWiresealTheme: () => ({ theme: 'dark' }),
}));

let probe: ReturnType<typeof componentProbe> | undefined;
afterEach(async () => {
  await probe?.unmount();
  probe = undefined;
  vi.unstubAllGlobals();
});

async function mount(mode: 'normal' | 'lost buffer' | 'missing observer' | 'blocked' | 'static') {
  const request = vi.fn(() => 17);
  const cancel = vi.fn();
  const disconnect = vi.fn();
  const gl = {
    createShader: () => ({}), getShaderParameter: () => true,
    createProgram: () => ({}), getProgramParameter: () => true,
    createBuffer: () => mode === 'lost buffer' ? null : {},
    deleteBuffer: vi.fn(), deleteProgram: vi.fn(), deleteShader: vi.fn(),
    getAttribLocation: () => 0, drawArrays: vi.fn(),
  };
  const canvas = Object.assign(new EventTarget(), {
    getContext: () => {
      if (mode === 'blocked') throw new DOMException('Unavailable', 'SecurityError');
      return new Proxy(gl, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
    },
  });
  vi.stubGlobal('React', React);
  vi.stubGlobal('ResizeObserver', mode === 'missing observer' ? undefined : class {
    observe() {}
    disconnect = disconnect;
  });
  probe = componentProbe(() => {
    const view = OpticalSilkCanvas({});
    if (view.type === 'canvas') view.props.ref.current = canvas;
    return view;
  });
  Object.assign(window, {
    matchMedia: () => Object.assign(new EventTarget(), { matches: mode === 'static' }),
    requestAnimationFrame: request, cancelAnimationFrame: cancel,
  });
  await probe.render();
  return { canvas, cancel, request, disconnect, gl };
}

it.each(['blocked', 'missing observer', 'lost buffer'] as const)(
  'uses the CSS background without starting a frame loop when %s', async (mode) => {
    const { request, gl } = await mount(mode);
    expect(probe?.all()[0]?.type).toBe('div');
    expect(request).not.toHaveBeenCalled();
    if (mode === 'lost buffer') {
      expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
      expect(gl.deleteShader).toHaveBeenCalledTimes(2);
    }
  },
);

it('stops work and switches to CSS on WebGL context loss', async () => {
  const { canvas, request, cancel, disconnect, gl } = await mount('normal');
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { canvas.dispatchEvent(new Event('webglcontextlost')); });
  expect(probe?.all()[0]?.type).toBe('div');
  expect(cancel).toHaveBeenCalledWith(17);
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(1);
});

it('draws once and avoids a frame loop in reduced motion', async () => {
  const { request, gl } = await mount('static');
  expect(gl.drawArrays).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});
