// SPDX-License-Identifier: AGPL-3.0-only
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { formatMessage } from '@/lib/i18n';
import { localizePath } from '@/lib/i18n/routing';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import type { Locale, Messages } from '@/lib/i18n/types';
import { incidentBadge, workspaceLayout, pageSubtitle } from '@/lib/page-layout';
import { WorkspaceHeaderStrip } from './workspace-header-strip';
import { ViewModeTabs } from './view-mode-tabs';
import { WiresealLogo } from './wireseal-logo';

export function VerifySkeleton({
  copy,
  loading,
  locale = 'en',
}: {
  copy: Messages['verify'];
  loading: string;
  locale?: Locale;
}) {
  const permalinkCopy = getReceiptPermalinkCopy(locale);
  const health = (
    <span role="status" data-incident-state="loading" className={incidentBadge}>
      {loading}
    </span>
  );
  return (
    <section aria-busy="true" className={`${workspaceLayout} min-h-dvh`}>
      <WorkspaceHeaderStrip
        title={copy.title}
        seed={4.8}
        metadata={<div className="hidden lg:flex">{health}</div>}
      />
      <ViewModeTabs
        ariaLabel="Verify and Kyoto Lab views"
        items={[
          { href: localizePath('/verify', locale), label: permalinkCopy.receiptVerifierTab, active: true },
          { href: localizePath('/kyoto', locale), label: permalinkCopy.kyotoLabTab, active: false },
        ]}
      />
      <div className="space-y-2">
        <div className="flex lg:hidden">{health}</div>
        <p className={pageSubtitle}>
          {formatMessage(copy.subtitleTemplate, {
            models: ALL_MODELS.length + MEDIA_MODELS.length,
          })}
        </p>
      </div>
      <div className="space-y-4 border-b border-border pb-7">
        <h2 className="text-sm font-semibold">{copy.lookupTitle}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-10 min-w-56 flex-1 border-b border-border bg-inset motion-safe:animate-pulse" />
          <span className="inline-flex h-9 items-center rounded-full bg-surface-hover ps-10 pe-5 text-xs font-semibold">
            {copy.lookupButton}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{copy.lookupSubtitle}</p>
      </div>
      <div aria-hidden="true" className="divide-y divide-border motion-safe:animate-pulse">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="flex h-16 items-center justify-between">
            <span className="h-4 w-36 rounded bg-surface-hover" />
            <span className="h-5 w-16 rounded-full bg-surface-hover" />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ChatSkeleton({ copy, subtitle }: { copy: Messages['chat']; subtitle: string }) {
  return (
    <section aria-busy="true" className="flex h-full min-h-0 w-full flex-1 overflow-hidden">
      {/* Reserve the top bar and centered empty stage while chat hydrates cleanly. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="h-12 shrink-0 border-b border-border" />
        <div className="chat-stage-silk min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-center gap-5 px-4 pb-16 pt-6 sm:px-6">
            <div className="flex flex-col items-center text-center">
              <div className="inline-flex items-center gap-2.5 text-foreground">
                <WiresealLogo size={20} />
                <h1 className="text-xl font-semibold tracking-[-0.028em] sm:text-2xl">
                  {copy.title}
                </h1>
              </div>
              <p className="sr-only">{subtitle}</p>
            </div>
            <div className="chat-composer-silk h-[106px] w-full rounded-2xl border border-border-strong" />
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              {[copy.starterCode, copy.starterReason, copy.starterOnline, copy.starterImagine].map(
                (text) => (
                  <div
                    key={text}
                    className="inline-flex h-8 max-w-full items-center rounded-full border border-border bg-transparent px-3 text-xs text-muted-foreground"
                  >
                    <span dir="auto" className="truncate">
                      {text}
                    </span>
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
