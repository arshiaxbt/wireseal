'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { createPortal } from 'react-dom';
import { MessageSquarePlus, Search, Trash2, X } from 'lucide-react';
import { hasChatStorageWarning, subscribeToChatStorage, type ChatThread } from '@/lib/chat-db';
import type { Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn } from '@/lib/utils';

export interface ChatThreadRailProps {
  readonly threads: readonly ChatThread[];
  readonly activeThreadId: string | null;
  readonly openDesktop: boolean;
  readonly openMobile: boolean;
  readonly onCloseMobile: () => void;
  readonly onNewChat: () => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly onDeleteThread: (threadId: string) => void;
  readonly onClearAll: () => void;
}

function groupThreadsByDate(
  threads: readonly ChatThread[],
  labels: { readonly today: string; readonly yesterday: string; readonly earlier: string },
): readonly { readonly label: string; readonly items: readonly ChatThread[] }[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  const today: ChatThread[] = [];
  const yesterday: ChatThread[] = [];
  const earlier: ChatThread[] = [];

  for (const thread of threads) {
    if (thread.updatedAt >= startOfToday) {
      today.push(thread);
    } else if (thread.updatedAt >= startOfYesterday) {
      yesterday.push(thread);
    } else {
      earlier.push(thread);
    }
  }

  const out: { readonly label: string; readonly items: readonly ChatThread[] }[] = [];
  if (today.length > 0) out.push({ label: labels.today, items: today });
  if (yesterday.length > 0) out.push({ label: labels.yesterday, items: yesterday });
  if (earlier.length > 0) out.push({ label: labels.earlier, items: earlier });
  return out;
}

const LOCAL_HISTORY_CAPTION: Readonly<Record<Locale, string>> = {
  en: 'Local browser history',
  es: 'Historial local',
  zh: '本地浏览器记录',
  fa: 'تاریخچه محلی مرورگر',
};

const STORAGE_WARNING: Readonly<Record<Locale, string>> = {
  en: 'History may not save',
  es: 'Podría no guardarse',
  zh: '记录可能无法保存',
  fa: 'شاید تاریخچه ذخیره نشود',
};

export function ChatThreadRail({
  threads,
  activeThreadId,
  openDesktop,
  openMobile,
  onCloseMobile,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onClearAll,
}: ChatThreadRailProps) {
  const { locale, t } = useI18n();
  const storageWarning = React.useSyncExternalStore(subscribeToChatStorage, hasChatStorageWarning, () => false);
  const [query, setQuery] = React.useState('');
  const [confirmClear, setConfirmClear] = React.useState(false);
  const mobileDrawerRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(mobileDrawerRef, openMobile);

  React.useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  React.useEffect(() => {
    if (!openMobile) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCloseMobile();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openMobile, onCloseMobile]);

  const filteredThreads = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (th) =>
        th.title.toLowerCase().includes(q) || th.modelId.toLowerCase().includes(q),
    );
  }, [query, threads]);

  const grouped = React.useMemo(
    () =>
      groupThreadsByDate(filteredThreads, {
        today: t.chat.today,
        yesterday: t.chat.yesterday,
        earlier: t.chat.earlier,
      }),
    [filteredThreads, t.chat.earlier, t.chat.today, t.chat.yesterday],
  );

  const railBody = (
    <div className="flex h-full min-h-0 flex-col bg-rail">
      {/* Header: New chat */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
        >
          <MessageSquarePlus className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t.chat.newChat}</span>
        </button>

        {openMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label={t.common.close}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:text-foreground lg:hidden"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Filter when > 5 threads */}
      {threads.length > 5 && (
        <div className="border-b border-border px-3 py-2">
          <div className="flex items-center gap-2 rounded-lg border border-border bg-inset px-2.5 py-1">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t.chat.searchThreads}
              placeholder={t.chat.searchThreads}
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Thread List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        {grouped.length === 0 ? (
          <p className="px-2 py-6 text-center text-[11.5px] text-muted-foreground">
            {t.chat.noThreads}
          </p>
        ) : (
          <div className="space-y-4">
            {grouped.map((group) => (
              <div key={group.label} className="space-y-0.5">
                <div className="px-2 pb-1 text-[10.5px] font-medium text-muted-foreground">
                  {group.label}
                </div>
                {group.items.map((thread) => {
                  const active = thread.id === activeThreadId;
                  return (
                    <div
                      key={thread.id}
                      className={cn(
                        'group relative flex items-center rounded-lg transition-colors',
                        active
                          ? 'bg-surface text-foreground'
                          : 'text-secondary-foreground hover:bg-surface-hover hover:text-foreground',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(thread.id);
                          onCloseMobile();
                        }}
                        className="min-w-0 flex-1 cursor-pointer truncate px-2.5 py-1.5 text-start text-xs font-medium"
                      >
                        <span dir="auto" className="block truncate">
                          {thread.title}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(thread.id);
                        }}
                        aria-label={`${t.chat.deleteThread}: ${thread.title}`}
                        className="me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-failed focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100 [@media(hover:none)]:opacity-100"
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quiet Local-Only Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2 text-[10.5px] text-muted-foreground">
        <span className="truncate" role="status">
          {storageWarning ? STORAGE_WARNING[locale] : LOCAL_HISTORY_CAPTION[locale]}
        </span>

        {threads.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              onClearAll();
            }}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1 text-[10.5px] font-medium transition-colors',
              confirmClear ? 'text-failed' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Trash2 className="size-3" aria-hidden="true" />
            <span>{confirmClear ? t.chat.confirmClear : t.chat.clearHistory}</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Rail */}
      {openDesktop && (
        <aside
          aria-label={t.chat.threads}
          className="hidden h-full w-[248px] shrink-0 border-e border-border lg:block"
        >
          {railBody}
        </aside>
      )}

      {/* Escape the main panel's stacking context so the mobile bars can't cover the drawer controls. */}
      {openMobile && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.chat.threads}
          className="fixed inset-0 z-40 flex lg:hidden"
        >
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />
          <div
            ref={mobileDrawerRef}
            className="relative z-10 h-full w-[272px] max-w-[85vw] border-e border-border-strong shadow-2xl"
          >
            {railBody}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
