// SPDX-License-Identifier: AGPL-3.0-only
import { act, Children, createElement, isValidElement, useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';

interface ProbeProps {
  children?: ReactNode;
  onClick?: () => unknown;
  onSubmit?: (event: { preventDefault(): void }) => unknown;
  onChange?: (event: { target: { value: string } }) => unknown;
  [key: string]: unknown;
}

function elements(node: ReactNode): ReactElement<ProbeProps>[] {
  const result: ReactElement<ProbeProps>[] = [];
  Children.forEach(node, (child) => {
    if (isValidElement<ProbeProps>(child)) result.push(child, ...elements(child.props.children));
  });
  return result;
}

// Exercise real state, effects and callbacks without a DOM dependency or mounting child widgets.
export function componentProbe(render: () => ReactNode, onCommit?: () => void) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const doc = Object.assign(new EventTarget(), { getElementById: () => null, querySelector: () => null, activeElement: null });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    document: doc, HTMLIFrameElement: class {}, setTimeout, clearTimeout, setInterval, clearInterval,
    location: new URL('https://wireseal.test/'),
  }));
  const host = Object.assign(new EventTarget(), { nodeType: 11, ownerDocument: doc });
  const root = createRoot(host as unknown as DocumentFragment);
  let tree: ReactNode;
  function Probe() {
    tree = render();
    // Observe the committed UI before passive effects can replace a stale frame.
    useLayoutEffect(() => { onCommit?.(); });
    return null;
  }
  return {
    render: () => act(async () => root.render(createElement(Probe))),
    unmount: () => act(async () => root.unmount()),
    all: () => elements(tree),
    find: (prop: string, value: unknown) => elements(tree).find((el) => el.props[prop] === value),
    button: (label: string) => elements(tree).find((el) => el.type === 'button' && (
      el.props.children === label || elements(el).some((item) => item.props.children === label)
    )),
  };
}
