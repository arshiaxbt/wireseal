'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { copyTextReliable } from '@/lib/clipboard';

export const COPY_FEEDBACK_MS = { copied: 1600, failed: 2600 };
type Status = keyof typeof COPY_FEEDBACK_MS;
export const CLIPBOARD_EVENT = 'wireseal:clipboard-feedback';

// Only the feedback key is kept in state. Never publish clipboard contents.
export function useClipboardFeedback(scope?: string) {
  const [feedback, setFeedback] = React.useState<{ key: string; status: Status } | null>(null);
  const [prevScope, setPrevScope] = React.useState(scope);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequence = React.useRef(0);

  if (prevScope !== scope) {
    setPrevScope(scope);
    setFeedback(null);
  }

  React.useEffect(() => {
    const seq = sequence;
    return () => {
      seq.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [scope]);

  const copy = React.useCallback(async (value: string, key = 'default', announce = false) => {
    const current = ++sequence.current;
    const { ok } = await copyTextReliable(value);
    const status = ok ? 'copied' : 'failed';
    if (announce || !ok) window.dispatchEvent(new CustomEvent(CLIPBOARD_EVENT, { detail: status }));
    if (sequence.current !== current) return false;
    if (timer.current) clearTimeout(timer.current);
    setFeedback({ key, status });
    timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS[status]);
    return ok;
  }, []);

  return {
    copy,
    status: feedback?.status ?? 'idle',
    copiedKey: feedback?.status === 'copied' ? feedback.key : null,
  };
}
