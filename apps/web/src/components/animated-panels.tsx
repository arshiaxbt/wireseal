'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { accordionMotion, fadeMotion, panelMotion } from '@/lib/motion';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';

export interface OverlayProps {
  onPresenceChange?: (visible: boolean) => void;
}

// Lazy overlays shouldn't need a second, guessed timeout. Only retain a
// loaded overlay if its panel actually appeared and is still exiting.
export function OverlayPresence({
  children,
  onPresenceChange,
}: React.PropsWithChildren<OverlayProps>) {
  const visible = Boolean(children);
  React.useLayoutEffect(() => {
    if (visible) onPresenceChange?.(true);
  }, [visible, onPresenceChange]);
  return (
    <AnimatePresence onExitComplete={() => onPresenceChange?.(false)}>{children}</AnimatePresence>
  );
}

export function Accordion({
  open,
  children,
  id,
}: {
  open: boolean;
  children: React.ReactNode;
  id?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div id={id} className="overflow-hidden" {...accordionMotion(reduced)}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Exiting surfaces may still be visible, but they must no longer receive
// keyboard focus, clicks or screen reader navigation.
export function PresencePanel(props: React.ComponentPropsWithRef<typeof motion.div>) {
  const present = useIsPresent();
  return <motion.div {...props} inert={!present} />;
}

export function Popover({
  open,
  children,
  ...props
}: React.ComponentPropsWithRef<typeof motion.div> & { open: boolean }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <PresencePanel {...panelMotion(reduced)} {...props}>
          {children}
        </PresencePanel>
      )}
    </AnimatePresence>
  );
}

type Anchor = React.RefObject<HTMLElement | null>;

// Keep fixed positioning separate from the animated surface. Recompute on nested
// scroll, keyboard/viewport resize and changes to either element's dimensions.
export function FloatingPanel({
  open,
  anchor,
  panel,
  align = 'start',
  above = false,
  ...props
}: {
  open: boolean;
  anchor: Anchor;
  panel: React.RefObject<HTMLDivElement | null>;
  align?: 'start' | 'end';
  above?: boolean;
} & React.ComponentPropsWithoutRef<typeof motion.div>) {
  const reduced = useReducedMotion();
  const [placementStyle, setPlacementStyle] = React.useState<React.CSSProperties | undefined>(
    undefined,
  );
  React.useLayoutEffect(() => {
    const trigger = anchor.current;
    const node = panel.current;
    if (!open || !trigger || !node) return;
    const viewport = window.visualViewport;
    function place() {
      if (!node || !trigger) return;
      const rect = trigger.getBoundingClientRect();
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - 12;
      const top = (viewport?.offsetTop ?? 0) + 12;
      const left = (viewport?.offsetLeft ?? 0) + 16;
      const right = left + (viewport?.width ?? innerWidth) - 32;
      const before = rect.top - top - 6;
      const after = bottom - rect.bottom - 6;
      const up = above
        ? before >= node.scrollHeight || before > after
        : after < node.scrollHeight && before > after;
      const start =
        (getComputedStyle(trigger).direction === 'rtl') === (align === 'start')
          ? rect.right - node.offsetWidth
          : rect.left;
      const next: React.CSSProperties = {
        maxWidth: `${Math.max(0, right - left)}px`,
        maxHeight: `${Math.max(0, up ? before : after)}px`,
        left: `${Math.max(left, Math.min(start, right - node.offsetWidth))}px`,
        top: `${Math.max(
          top,
          Math.min(
            bottom - node.offsetHeight,
            up ? rect.top - node.offsetHeight - 6 : rect.bottom + 6,
          ),
        )}px`,
        transformOrigin: up ? 'bottom' : 'top',
      };
      setPlacementStyle((prev) =>
        prev &&
        prev.maxWidth === next.maxWidth &&
        prev.maxHeight === next.maxHeight &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.transformOrigin === next.transformOrigin
          ? prev
          : next,
      );
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(trigger);
    observer.observe(node);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open, anchor, panel, above, align]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence initial={false}>
      {open && (
        <PresencePanel
          {...props}
          ref={panel}
          {...panelMotion(reduced)}
          style={placementStyle ? { ...placementStyle, ...props.style } : props.style}
          className={
            'fixed z-[80] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-border-strong bg-surface-solid text-foreground shadow-2xl ' +
            props.className
          }
        />
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function SecretDialog({
  label,
  busy,
  onClose,
  wide,
  children,
}: {
  label: string;
  busy: boolean;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  const reduced = useReducedMotion();
  useDialogFocusTrap(ref, present);
  // Only the empty shell exits. Never retain a secret input in the exiting DOM.
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !present) return;
    const observer = new ResizeObserver(() =>
      node.style.setProperty('--panel-height', node.offsetHeight + 'px'),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [present]);
  React.useEffect(() => {
    if (!present) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose, present]);
  if (typeof document === 'undefined') return <>{children}</>;
  return createPortal(
    <div
      data-clarity-mask="true"
      inert={!present}
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4"
    >
      <motion.div
        className="absolute inset-0 bg-black/55 backdrop-blur-xs"
        {...fadeMotion(reduced, 0.16, 0.11)}
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <motion.div
        ref={ref}
        style={present ? undefined : { height: 'var(--panel-height)' }}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        {...panelMotion(reduced, true)}
        className={
          'relative max-h-[calc(100dvh-2rem)] w-full overflow-y-auto overscroll-contain rounded-2xl border border-border-strong bg-surface-solid p-4 text-foreground shadow-2xl sm:p-5 ' +
          (wide ? 'max-w-lg' : 'max-w-md')
        }
      >
        {present && children}
      </motion.div>
    </div>,
    document.body,
  );
}
