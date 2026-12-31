// SPDX-License-Identifier: AGPL-3.0-only

const widths = {
  wide: 'max-w-[1360px] lg:px-10',
  directory: 'max-w-5xl',
  prose: 'max-w-4xl',
  permalink: 'max-w-3xl',
  conversation: 'max-w-[760px]',
};

export function pageWidth(path: string) {
  if (path === '/chat') return widths.conversation;
  if (/^\/(?:r|receipt|receipts|verify)\//.test(path)) return widths.permalink;
  if (/^\/(?:account|about|contact|security|privacy|terms)$|^\/guides\//.test(path))
    return widths.prose;
  if (/^\/(?:developers|pricing|guides|sandbox)$|^\/(?:compare|providers)(?:\/|$)|^\/free[-/]/.test(path))
    return widths.directory;
  return widths.wide;
}

export const workspaceLayout = `mx-auto w-full min-w-0 ${widths.wide} space-y-6 px-4 pt-6 pb-16 sm:px-8`;
export const directoryLayout = `mx-auto w-full min-w-0 ${widths.directory} space-y-6 px-4 pt-6 pb-16 sm:px-8`;
export const proseLayout = `mx-auto w-full min-w-0 ${widths.prose} space-y-6 px-4 pt-6 pb-16 sm:px-8`;
export const permalinkLayout = `mx-auto w-full min-w-0 ${widths.permalink} space-y-6 px-4 pt-6 pb-16 sm:px-8`;

export const pageHeader =
  'flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5';
export const pageTitle =
  'min-w-0 wrap-anywhere text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[28px]';
export const pageSubtitle = 'max-w-[68ch] text-xs leading-relaxed text-muted-foreground sm:text-sm';
// Share the badge row across the server fallback and the live incident feed.
export const incidentBadge =
  'inline-grid min-h-7 items-center rounded-full border border-border-strong/75 bg-background/72 px-3 font-mono text-[11.5px] font-medium text-secondary-foreground backdrop-blur-md tabular-nums';
export const workspaceAction =
  'cta-glint instrument-press inline-flex h-9 max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-2.5 @sm/strip:px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50';
