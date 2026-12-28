// SPDX-License-Identifier: AGPL-3.0-only

export interface CopyResult {
  readonly ok: boolean;
  readonly method: 'clipboard-api' | 'exec-command' | 'failed';
}

/**
 * Reliable, honest clipboard writer:
 * 1. Awaits `navigator.clipboard.writeText(value)` when available.
 * 2. Falls back to a hidden `<textarea>` + `document.execCommand('copy')` and
 *    verifies its boolean return value (never lies on failure).
 * 3. Never throws or embeds copied secrets in error output.
 */
export async function copyTextReliable(value: string): Promise<CopyResult> {
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return { ok: true, method: 'clipboard-api' };
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return { ok: false, method: 'failed' };
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  const previous = document.activeElement;
  const container =
    previous?.closest('dialog[open]') ?? document.querySelector('dialog[open]') ?? document.body;
  container.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    const succeeded =
      typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    return succeeded
      ? { ok: true, method: 'exec-command' }
      : { ok: false, method: 'failed' };
  } catch {
    return { ok: false, method: 'failed' };
  } finally {
    textarea.remove();
    if (previous instanceof HTMLElement && previous.isConnected)
      previous.focus({ preventScroll: true });
  }
}
