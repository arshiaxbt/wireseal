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
  const widgetIdRef = React.useRef<string | null>(null);
  const onTokenRef = React.useRef(onToken);
  const [verified, setVerified] = React.useState(false);

  React.useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  React.useEffect(() => {
    if (!siteKey) {
      onTokenRef.current('');
      return;
    }

    let cancelled = false;

    function mountWidget() {
      if (cancelled || !containerRef.current || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey!,
        theme: theme === 'light' ? 'light' : 'dark',
        size: 'flexible',
        callback: (token) => {
          setVerified(true);
          onTokenRef.current(token);
        },
        'expired-callback': () => {
          setVerified(false);
          onTokenRef.current('');
        },
        'error-callback': () => {
          setVerified(false);
          onTokenRef.current('');
        },
      });
    }

    let existingScriptEl: HTMLScriptElement | null = null;

    if (window.turnstile) {
      mountWidget();
    } else {
      existingScriptEl = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile"]',
      );
      if (!existingScriptEl) {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.onload = mountWidget;
        document.head.appendChild(script);
      } else {
        existingScriptEl.addEventListener('load', mountWidget);
      }
    }

    return () => {
      cancelled = true;
      if (existingScriptEl) {
        existingScriptEl.removeEventListener('load', mountWidget);
      }
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore unmount cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme]);

  React.useEffect(() => {
    if (!siteKey || resetNonce <= 0) return;
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset errors
      }
    }
    setVerified(false);
    onTokenRef.current('');
  }, [siteKey, resetNonce]);

  // Zero decorative fallback text when Turnstile site key is not configured
  if (!siteKey) {
    return null;
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <div ref={containerRef} />
      {verified && (
        <span className="inline-flex items-center gap-1 text-[11px] text-verified">
          <ShieldCheck className="size-3.5" />
          <span>{t.common.verified}</span>
        </span>
      )}
    </div>
  );
}
