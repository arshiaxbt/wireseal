'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'timeout-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

export interface TurnstileWidgetProps {
  readonly onToken: (token: string) => void;
  readonly resetNonce?: number;
  readonly className?: string;
}

export function TurnstileWidget({ onToken, resetNonce = 0, className }: TurnstileWidgetProps) {
  const { t } = useI18n();
  const { theme, turnstileSiteKey } = useWireseal();
  const siteKey = (turnstileSiteKey || process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const onTokenRef = React.useRef(onToken);
  const [verified, setVerified] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  React.useEffect(() => {
    let cancelled = false;
    let script: HTMLScriptElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let widgetId: string | null = null;

    function clear(failure: boolean) {
      if (cancelled) return;
      setFailed(failure);
      setVerified(false);
      onTokenRef.current('');
    }

    function detachScript() {
      clearTimeout(timer);
      script?.removeEventListener('load', mount);
      script?.removeEventListener('error', scriptFailure);
    }

    function scriptFailure() {
      if (cancelled) return;
      detachScript();
      // A failed tag cannot emit another load event. A retry needs a fresh tag.
      if (!window.turnstile) script?.remove();
      clear(true);
    }

    function mount() {
      if (cancelled || widgetId !== null) return;
      detachScript();
      if (!window.turnstile || !containerRef.current) return scriptFailure();
      try {
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: theme === 'light' ? 'light' : 'dark',
          size: 'flexible',
          callback: (token) => {
            if (cancelled) return;
            if (!token) return clear(true);
            setVerified(true);
            setFailed(false);
            onTokenRef.current(token);
          },
          'expired-callback': () => clear(true),
          'timeout-callback': () => clear(true),
          'error-callback': () => {
            clear(true);
            return true;
          },
        });
      } catch {
        clear(true);
      }
    }

    clear(false);
    if (!siteKey) return;
    if (window.turnstile) {
      mount();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile"]',
      );
      script = existing ?? document.createElement('script');
      script.addEventListener('load', mount);
      script.addEventListener('error', scriptFailure);
      timer = setTimeout(scriptFailure, 12_000);
      if (!existing) {
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      detachScript();
      onTokenRef.current('');
      if (widgetId !== null) {
        try {
          window.turnstile?.remove(widgetId);
        } catch {
          // The script may already have removed the widget.
        }
      }
    };
  }, [siteKey, theme, attempt, resetNonce]);

  // Zero decorative fallback text when Turnstile site key is not configured
  if (!siteKey) {
    return null;
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <div ref={containerRef} />
      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-failed">
          <span>{t.keys.challengeRetry}</span>
          <button
            type="button"
            onClick={() => setAttempt(n => n + 1)}
            className="min-h-8 font-medium text-foreground underline underline-offset-4 instrument-press"
          >
            {t.extras.modelsUi.retryFeedBtn}
          </button>
        </div>
      )}
      {verified && (
        <span className="inline-flex items-center gap-1 text-[11px] text-verified">
          <ShieldCheck className="size-3.5" />
          <span>{t.common.verified}</span>
        </span>
      )}
    </div>
  );
}
