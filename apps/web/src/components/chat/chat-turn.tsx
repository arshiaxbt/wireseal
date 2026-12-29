'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { Accordion } from '../animated-panels';
import { motion, useReducedMotion } from 'motion/react';
import { fadeMotion } from '@/lib/motion';
import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Download,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  WiresealExhaustedProviderInfo,
  WiresealExhaustedProviderKind,
} from '@wireseal/shared/header-constants';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { getAttachment, type ChatMessage, type ChatMessageAttachmentRef } from '@/lib/chat-db';
import { CHAT_STREAM_INTERRUPTED, sanitizeCitationUrl } from '@/lib/chat-stream';
import { formatProviderShort } from '@/lib/catalog-utils';
import { formatMessage } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { cn } from '@/lib/utils';
import { CopyButton } from '@/components/copy-button';
import { ChatMarkdown, renderChatText } from './chat-markdown';

function useAttachmentObjectUrl(attachmentId: string | undefined): {
  readonly url: string | null;
  readonly mimeType: string | null;
} {
  const [state, setState] = React.useState<{
    readonly url: string | null;
    readonly mimeType: string | null;
  }>({ url: null, mimeType: null });

  React.useEffect(() => {
    if (!attachmentId) {
      setState({ url: null, mimeType: null });
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;

    void getAttachment(attachmentId).then((att) => {
      if (cancelled || !att?.blob) return;
      createdUrl = URL.createObjectURL(att.blob);
      setState({ url: createdUrl, mimeType: att.mimeType });
    });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [attachmentId]);

  return state;
}

function AttachmentImagePreview({
  attachment,
  downloadLabel,
}: {
  readonly attachment: ChatMessageAttachmentRef;
  readonly downloadLabel: string;
}) {
  const { url, mimeType } = useAttachmentObjectUrl(attachment.id);
  if (!url) return null;

  if (attachment.kind === 'generated-image') {
    const ext = mimeType?.includes('jpeg') ? 'jpg' : 'png';
    return (
      <figure className="mt-2 max-w-md overflow-hidden rounded-xl border border-border bg-inset">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={attachment.name || 'Generated image'}
          className="block max-h-[420px] w-full object-contain"
        />
        <figcaption className="flex items-center justify-between gap-2 border-t border-border/80 px-3 py-2 text-[11px] text-muted-foreground">
          <span dir="auto" className="truncate">
            {attachment.name || 'FLUX Image'}
          </span>
          <a
            href={url}
            download={`wireseal-image-${attachment.id}.${ext}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[10.5px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover instrument-press"
          >
            <Download className="size-3" aria-hidden="true" />
            <span>{downloadLabel}</span>
          </a>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="relative inline-flex items-center gap-2 overflow-hidden rounded-lg border border-border bg-inset p-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={attachment.name || 'Attached image'}
        className="size-16 rounded-md object-cover"
      />
      <div className="pe-2 text-[11px]">
        <div dir="auto" className="max-w-[160px] truncate font-medium text-foreground">
          {attachment.name || 'image'}
        </div>
        <div dir="ltr" className="font-mono text-[10px] text-muted-foreground">
          {attachment.kind === 'user-ocr' ? 'OCR (/v1/ocr)' : 'Vision'}
        </div>
      </div>
    </div>
  );
}

export interface ChatTurnProps {
  readonly message: ChatMessage;
  readonly isStreaming?: boolean;
  readonly isThinkingActive?: boolean;
  readonly githubRepoUrl?: string;
  readonly onInspectReceipt: (modelId: string, receiptId: string) => Promise<void>;
  readonly onRegenerate?: () => void;
  readonly onRetryWithNeverStop?: () => void;
}

export function classifyExhaustedProviderKind(item: {
  readonly kind?: WiresealExhaustedProviderKind;
  readonly status?: number;
  readonly reason: string;
  readonly retryAfterSeconds: number;
}): WiresealExhaustedProviderKind {
  if (item.kind) return item.kind;
  const reason = item.reason ?? '';
  if (item.status === 402 || /\b402\b|balance_exhausted|quota_exhausted/i.test(reason)) {
    return 'quota_exhausted';
  }
  if (
    item.status === 408 ||
    item.status === 504 ||
    /\b(timeout|timed\s*out|ttfb)\b/i.test(reason)
  ) {
    return 'timeout';
  }
  if ((typeof item.status === 'number' && item.status >= 500) || item.retryAfterSeconds <= 0) {
    return 'upstream_error';
  }
  return 'rate_limited';
}

export function isCooldownExhaustedEntry(item: {
  readonly kind?: WiresealExhaustedProviderKind;
  readonly status?: number;
  readonly reason: string;
  readonly retryAfterSeconds: number;
}): boolean {
  const kind = classifyExhaustedProviderKind(item);
  return (kind === 'rate_limited' || kind === 'quota_exhausted') && item.retryAfterSeconds > 0;
}

export function formatExhaustedProviderBadge(item: WiresealExhaustedProviderInfo): {
  readonly kind: WiresealExhaustedProviderKind;
  readonly label: string;
} {
  const prov = formatProviderShort(item.provider);
  const kind = classifyExhaustedProviderKind(item);
  const retrySec = Math.max(0, Math.ceil(item.retryAfterSeconds));

  if (kind === 'timeout') {
    return { kind, label: `${prov} timeout` };
  }
  if (kind === 'upstream_error') {
    const suffix = typeof item.status === 'number' && item.status >= 400 ? ` (${item.status})` : '';
    return { kind, label: `${prov} unavailable${suffix}` };
  }
  if (kind === 'quota_exhausted') {
    return {
      kind,
      label:
        retrySec > 0 ? `${prov} 402 cooldown · resets in ${retrySec}s` : `${prov} 402 exhausted`,
    };
  }
  return {
    kind,
    label:
      retrySec > 0 ? `${prov} 429 cooldown · resets in ${retrySec}s` : `${prov} 429 rate limit`,
  };
}

function formatLimitTypeLabel(
  limitType: string | undefined,
  code: string | undefined,
): string | null {
  if (limitType === 'rpd' || code === 'user_rpd_exceeded' || code === 'global_rpd_exceeded') {
    return 'Daily RPD exhausted';
  }
  if (limitType === 'tpd' || code === 'user_tpd_exceeded' || code === 'global_tpd_exceeded') {
    return 'Daily TPD exhausted';
  }
  if (limitType === 'rpm' || code === 'user_rpm_exceeded') {
    return 'RPM window limit';
  }
  if (limitType === 'balance_exhausted' || code === 'upstream_balance_exhausted') {
    return '$0 balance exhausted';
  }
  if (
    limitType === 'cooldown' ||
    code === 'provider_cooldown_exhausted' ||
    code === 'upstream_rate_limited'
  ) {
    return '429 cooldown';
  }
  return null;
}

export const ChatTurn = React.memo(function ChatTurn({
  message,
  isStreaming = false,
  isThinkingActive = false,
  onInspectReceipt,
  onRegenerate,
  onRetryWithNeverStop,
}: ChatTurnProps) {
  const { t, locale } = useI18n();
  const thinkingId = React.useId();
  const reduceMotion = useReducedMotion();
  const [thinkingOpen, setThinkingOpen] = React.useState(false);
  const [fetchingProof, setFetchingProof] = React.useState(false);

  const safeCitations = React.useMemo(() => {
    if (!message.citations || message.citations.length === 0) return [];
    const out: Array<{ readonly title: string; readonly url: string; readonly snippet?: string }> =
      [];
    for (const c of message.citations) {
      const safeUrl = sanitizeCitationUrl(c.url);
      if (!safeUrl) continue;
      out.push({
        title: c.title,
        url: safeUrl,
        ...(c.snippet ? { snippet: c.snippet } : {}),
      });
    }
    return out;
  }, [message.citations]);

  if (message.role === 'user') {
    return (
      <article aria-label="User message" className="flex flex-col items-end gap-2">
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {message.attachments.map((att) => (
              <AttachmentImagePreview
                key={att.id}
                attachment={att}
                downloadLabel={t.chat.downloadImage}
              />
            ))}
          </div>
        )}
        {message.content.trim().length > 0 && (
          <div
            dir="auto"
            className="max-w-[86%] whitespace-pre-wrap wrap-anywhere rounded-2xl border border-border bg-surface px-4 py-2.5 text-[14.5px] leading-relaxed text-foreground sm:max-w-[78%]"
          >
            {renderChatText(message.content)}
          </div>
        )}
      </article>
    );
  }

  const meta = message.receiptMeta;
  const displayModel = meta?.modelServed || message.modelId || 'wireseal';
  const displayProvider = meta?.upstreamProvider
    ? formatProviderShort(meta.upstreamProvider)
    : null;
  const reasoning = message.reasoning ?? '';
  const hasReasoning = reasoning.trim().length > 0;
  const thinkingSec =
    typeof message.thinkingDurationMs === 'number'
      ? Math.max(0.1, message.thinkingDurationMs / 1000).toFixed(1)
      : null;

  async function handleInspectClick() {
    if (!meta?.receiptId || fetchingProof) return;
    setFetchingProof(true);
    try {
      await onInspectReceipt(displayModel, meta.receiptId);
    } finally {
      setFetchingProof(false);
    }
  }

  return (
    <motion.article
      {...fadeMotion(reduceMotion, 0.16)}
      aria-label="Assistant reply"
      className="group/turn min-w-0 space-y-2.5 wrap-anywhere"
    >
      {/* Subtle 1-line model header */}
      <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            isStreaming
              ? 'seal-breathe bg-verified'
              : message.error
                ? 'bg-failed'
                : 'bg-verified/80',
          )}
        />
        <bdi dir="ltr" className="truncate font-mono text-[11.5px] font-medium text-foreground">
          {displayModel}
        </bdi>
        {displayProvider && (
          <>
            <span aria-hidden="true" className="opacity-40">
              ·
            </span>
            <span dir="ltr" className="truncate font-mono text-[10.5px] text-muted-foreground">
              {displayProvider}
            </span>
          </>
        )}
      </div>

      {/* Collapsible Thinking Block */}
      {(hasReasoning || isThinkingActive) && (
        <div className="border-s-2 border-border-strong ps-3">
          <button
            type="button"
            aria-expanded={thinkingOpen}
            aria-controls={thinkingId}
            onClick={() => setThinkingOpen((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground instrument-press"
          >
            {isThinkingActive && (
              <span
                aria-hidden="true"
                className="size-1.5 animate-pulse rounded-full bg-verified"
              />
            )}
            <span>
              {isThinkingActive
                ? t.chat.thinking
                : thinkingSec
                  ? formatMessage(t.chat.thoughtFor, { s: thinkingSec })
                  : t.chat.thinking.replace(/\.\.\.$/, '')}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'size-3.5 transition-transform duration-150',
                thinkingOpen && 'rotate-180',
              )}
            />
          </button>

          <Accordion id={thinkingId} open={thinkingOpen && hasReasoning}>
            <div
              dir="auto"
              className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground"
            >
              {renderChatText(reasoning)}
            </div>
          </Accordion>
        </div>
      )}

      {/* Markdown Content */}
      {message.content.trim().length > 0 ? (
        <ChatMarkdown
          content={message.content}
          copyLabel={t.common.copy}
          copiedLabel={t.common.copied}
        />
      ) : null}

      {/* Generated Image Attachments (/imagine) */}
      {message.attachments && message.attachments.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {message.attachments.map((att) => (
            <AttachmentImagePreview
              key={att.id}
              attachment={att}
              downloadLabel={t.chat.downloadImage}
            />
          ))}
        </div>
      )}

      {/* Web Citations Hairline Chips (:online) */}
      {safeCitations.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Globe className="size-3 text-verified" aria-hidden="true" />
            <span>{t.chat.sources}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {safeCitations.map((citation, cIdx) => {
              let hostname = citation.url;
              try {
                hostname = new URL(citation.url).hostname.replace(/^www\./, '');
              } catch {
                // Fallback
              }
              const normalizedTitle = citation.title.trim();
              const showDistinctTitle =
                normalizedTitle.length > 0 &&
                normalizedTitle.toLowerCase().replace(/^www\./, '') !== hostname.toLowerCase();
              return (
                <a
                  key={`${citation.url}-${cIdx}`}
                  href={citation.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={citation.snippet || normalizedTitle || hostname}
                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground"
                >
                  <span dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                    {hostname}
                  </span>
                  {showDistinctTitle && (
                    <>
                      <span aria-hidden="true" className="opacity-35">
                        ·
                      </span>
                      <span dir="auto" className="truncate">
                        {normalizedTitle}
                      </span>
                    </>
                  )}
                  <ArrowUpRight className="size-3 shrink-0 opacity-65" aria-hidden="true" />
                </a>
              );
            })}
          </div>
        </div>
      )}

      {/* Structured Limit-Exhaustion / Provider-Accurate Error Banner */}
      {message.error &&
        (() => {
          const errCtx = message.errorContext;
          const exhausted = errCtx?.exhaustedProviders ?? [];
          const required = errCtx?.requiredProviders ?? [];
          const connected = errCtx?.connectedProviders ?? [];
          const limitLabel = formatLimitTypeLabel(errCtx?.limitType, errCtx?.code);
          const primaryTargetProvider = required[0] ?? exhausted[0]?.provider;
          const keysHref = primaryTargetProvider
            ? `/keys?provider=${encodeURIComponent(primaryTargetProvider)}`
            : '/keys';
          const retryHandler = onRetryWithNeverStop;
          const showNeverStopRetry = Boolean(
            retryHandler &&
            (errCtx?.suggestedModifiers?.includes(':never-stop') ||
              exhausted.length > 0 ||
              required.length > 0 ||
              errCtx?.code === 'user_credential_required' ||
              errCtx?.code === 'provider_cooldown_exhausted' ||
              errCtx?.code === 'upstream_rate_limited' ||
              errCtx?.code === 'upstream_balance_exhausted' ||
              errCtx?.code === 'user_rpd_exceeded' ||
              errCtx?.code === 'global_rpd_exceeded' ||
              errCtx?.code === 'user_tpd_exceeded' ||
              errCtx?.code === 'global_tpd_exceeded' ||
              errCtx?.code === 'user_rpm_exceeded' ||
              /\b(401|402|429|503)\b|rate[- ]?limit|quota|cooldown|exhausted|credential|unauthorized|unavailable/i.test(
                message.error!,
              )),
          );
          const showAddKeyLink =
            errCtx?.code === 'user_credential_required' ||
            required.length > 0 ||
            exhausted.length > 0 ||
            message.error!.toLowerCase().includes('credential') ||
            message.error!.toLowerCase().includes('provider') ||
            message.error!.toLowerCase().includes('unauthorized');
          const openRouterUnsupported =
            errCtx?.code === 'user_credential_required' &&
            required.length > 0 &&
            !required.includes('openrouter') &&
            connected.includes('openrouter');
          const unconnectedRequired = required.filter((p) => !connected.includes(p));
          const displayRequired = unconnectedRequired.length > 0 ? unconnectedRequired : required;

          return (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-e-lg border-s-2 border-failed bg-failed/5 px-3 py-2.5 text-xs text-failed"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1.5">
                {(exhausted.length > 0 || limitLabel || displayRequired.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                    {exhausted.map((item) => {
                      const badge = formatExhaustedProviderBadge(item);
                      const isTimeoutOrUpstream =
                        badge.kind === 'timeout' || badge.kind === 'upstream_error';
                      return (
                        <span
                          key={item.provider}
                          dir="ltr"
                          className={cn(
                            'rounded border px-1.5 py-0.5 font-semibold',
                            isTimeoutOrUpstream
                              ? 'border-degraded/45 bg-degraded/10 text-degraded'
                              : 'border-failed/35 bg-failed/10 text-failed',
                          )}
                        >
                          {badge.label}
                        </span>
                      );
                    })}
                    {exhausted.length === 0 && limitLabel && (
                      <span className="rounded border border-failed/35 bg-failed/10 px-1.5 py-0.5 font-semibold text-failed">
                        {limitLabel}
                      </span>
                    )}
                    {displayRequired.length > 0 && (
                      <span className="rounded border border-degraded/45 bg-degraded/10 px-1.5 py-0.5 font-semibold text-degraded">
                        Requires{' '}
                        {displayRequired
                          .slice(0, 3)
                          .map((p) => formatProviderShort(p))
                          .join(' / ')}
                        {openRouterUnsupported ? ' — OpenRouter not supported' : ''}
                      </span>
                    )}
                  </div>
                )}

                <p dir="auto" className="text-foreground/90">
                  {message.error === CHAT_STREAM_INTERRUPTED
                    ? t.extras.chat.interruptedMessage
                    : renderChatText(message.error)}
                </p>

                {(showNeverStopRetry || showAddKeyLink) && (
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    {showNeverStopRetry && retryHandler && (
                      <button
                        type="button"
                        data-retry-never-stop="true"
                        onClick={retryHandler}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2.5 py-0.5 text-[11px] font-medium text-verified hover:opacity-90 instrument-press"
                      >
                        <RefreshCw className="size-3 shrink-0" aria-hidden="true" />
                        <span dir="auto">{t.chat.retryWithNeverStop}</span>
                      </button>
                    )}
                    {showAddKeyLink && (
                      <Link
                        href={localizePath(keysHref, locale)}
                        className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:text-verified"
                      >
                        <span>
                          {primaryTargetProvider
                            ? formatMessage(t.extras.connect.connectInKeysTemplate, {
                                provider: formatProviderShort(primaryTargetProvider),
                              })
                            : t.chat.connectProvidersHint}
                        </span>
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

      {/* Quiet Minimal Turn Footer */}
      {!isStreaming &&
        (meta?.receiptId || meta?.compatFallback || message.content.trim().length > 0) && (
          <motion.footer
            {...fadeMotion(reduceMotion)}
            className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-muted-foreground"
          >
            {message.content.trim().length > 0 && (
              <CopyButton
                value={message.content}
                label={t.common.copy}
                copiedLabel={t.common.copied}
                iconOnly
                className="size-7 rounded-md border-transparent hover:border-border"
              />
            )}

            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label={t.chat.regenerate}
                title={t.chat.regenerate}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-surface hover:text-foreground instrument-press"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
              </button>
            )}

            {meta?.receiptId && (
              <button
                type="button"
                onClick={() => void handleInspectClick()}
                disabled={fetchingProof}
                aria-label={t.chat.inspectProof}
                title={t.chat.inspectProof}
                className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-1.5 font-mono text-[10.5px] text-muted-foreground transition-colors hover:bg-surface hover:text-verified disabled:opacity-60 instrument-press"
              >
                {fetchingProof ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-3 text-verified/80" aria-hidden="true" />
                )}
                {(() => {
                  const ms = typeof meta.latencyMs === 'number' ? meta.latencyMs : meta.ttftMs;
                  const parts: string[] = [];
                  if (typeof ms === 'number') parts.push(`${ms} ms`);
                  if (meta.failoverCount && meta.failoverCount > 0) {
                    parts.push(`${meta.failoverCount} ${t.extras.poolHud.failovers}`);
                  }
                  if (meta.zdrEnforced) parts.push('ZDR enforced');
                  if (parts.length === 0) return null;
                  return (
                    <bdi dir="ltr" className="tabular-nums">
                      {parts.join(' · ')}
                    </bdi>
                  );
                })()}
              </button>
            )}

            {!meta?.receiptId && meta?.failoverCount && meta.failoverCount > 0 ? (
              <bdi dir="ltr" className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {meta.failoverCount} {t.extras.poolHud.failovers}
              </bdi>
            ) : null}

            {meta?.compatFallback && (
              <span title="X-Wireseal-Compat-Fallback" className="font-mono text-[10px]">
                {t.workspace.compatibility} · <bdi dir="ltr">{meta.compatFallback}</bdi>
              </span>
            )}

            {meta?.redactedCount && meta.redactedCount > 0 ? (
              <span className="font-mono text-[10px] text-verified">
                {t.workspace.redacted} {meta.redactedCount}
              </span>
            ) : null}

            {meta?.cacheStatus === 'HIT' && (
              <span className="font-mono text-[10px] text-verified">{t.extras.misc.cacheHit}</span>
            )}
          </motion.footer>
        )}
    </motion.article>
  );
});

/**
 * Helper to fetch a persisted receipt from `/api/receipts/:id` with 1 automatic retry after 400ms
 * (handles brief D1 write propagation after SSE stream completion).
 */
export async function fetchReceiptWithRetry(receiptId: string): Promise<WiresealReceipt | null> {
  const url = `/api/receipts/${encodeURIComponent(receiptId)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        return (await res.json()) as WiresealReceipt;
      }
    } catch {
      // Retry once below
    }
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  return null;
}
