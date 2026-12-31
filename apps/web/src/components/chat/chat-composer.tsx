'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { SPRING_CONTROL, fadeMotion, accordionMotion } from '@/lib/motion';
import { FloatingPanel } from '../animated-panels';
import * as React from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  FileText,
  Globe,
  ImagePlus,
  Loader2,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import { PromptPreview } from './prompt-preview';
import type { ChatModifierFlags } from '@/lib/chat-stream';
import { useI18n } from '@/lib/i18n/context';
import { cn } from '@/lib/utils';

export interface PendingImageAttachment {
  readonly blob: Blob;
  readonly dataUrl: string;
  readonly previewUrl: string;
  readonly mimeType: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly mode: 'vision' | 'ocr';
}

const MAX_IMAGE_DIM = 2048;

export async function blobToDataUrl(blob: Blob, fallbackMimeType = 'image/png'): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
      reader.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type || fallbackMimeType;
  if (typeof Buffer !== 'undefined') {
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `data:${mime};base64,${globalThis.btoa(binary)}`;
}

/**
 * Auto-downscales attached images larger than 2048px on either edge using an offscreen canvas
 * so Vision & `/v1/ocr` calls remain fast and well within payload limits.
 */
async function processImageFile(file: File): Promise<PendingImageAttachment> {
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unsupported image format'));
      el.src = previewUrl;
    });

    const origW = img.naturalWidth || 1024;
    const origH = img.naturalHeight || 1024;
    const needsResize = origW > MAX_IMAGE_DIM || origH > MAX_IMAGE_DIM;

    async function original(): Promise<PendingImageAttachment> {
      const dataUrl = await blobToDataUrl(file);
      return {
        blob: file,
        dataUrl,
        previewUrl,
        mimeType: file.type || 'image/png',
        name: file.name || 'image.png',
        width: origW,
        height: origH,
        mode: 'vision',
      };
    }

    if (!needsResize) return await original();
    const scale = Math.min(MAX_IMAGE_DIM / origW, MAX_IMAGE_DIM / origH);
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return await original();

    ctx.drawImage(img, 0, 0, targetW, targetH);
    const targetMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const resizedBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, targetMime, targetMime === 'image/jpeg' ? 0.9 : undefined);
    });
    if (!resizedBlob) return await original();
    const dataUrl = await blobToDataUrl(resizedBlob);
    const resizedPreviewUrl = URL.createObjectURL(resizedBlob);
    URL.revokeObjectURL(previewUrl);

    return {
      blob: resizedBlob,
      dataUrl,
      previewUrl: resizedPreviewUrl,
      mimeType: resizedBlob.type || targetMime,
      name: file.name || 'image.jpg',
      width: targetW,
      height: targetH,
      mode: 'vision',
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

export interface ChatComposerProps {
  readonly value: string;
  readonly history?: readonly { readonly content: string }[];
  readonly onChange: (next: string) => void;
  readonly modifiers: ChatModifierFlags;
  readonly lockedModifiers?: Partial<Record<keyof ChatModifierFlags, boolean>>;
  readonly onToggleModifier: (key: keyof ChatModifierFlags) => void;
  readonly isVirtualRouter?: boolean;
  readonly zdrOnlineNotice: boolean;
  readonly activeModelCooldownLabel?: string | null;
  readonly attachment: PendingImageAttachment | null;
  readonly onAttachmentChange: (next: PendingImageAttachment | null) => void;
  readonly isStreaming: boolean;
  readonly disabled?: boolean;
  readonly centered?: boolean;
  readonly onSubmit: () => void;
  readonly onStop: () => void;
}

const MODIFIER_ITEMS: readonly {
  readonly key: keyof ChatModifierFlags;
  readonly label: string;
}[] = [
  { key: 'neverStop', label: ':never-stop' },
  { key: 'zdr', label: ':zdr' },
  { key: 'redact', label: ':redact' },
  { key: 'compact', label: ':compact' },
  { key: 'cache', label: ':cache' },
];

export function ChatComposer({
  value,
  history = [],
  onChange,
  modifiers,
  lockedModifiers,
  onToggleModifier,
  isVirtualRouter = false,
  zdrOnlineNotice,
  activeModelCooldownLabel,
  attachment,
  onAttachmentChange,
  isStreaming,
  disabled = false,
  centered = false,
  onSubmit,
  onStop,
}: ChatComposerProps) {
  const { t } = useI18n();
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const reduceMotion = useReducedMotion();
  const optionsPanel = React.useRef<HTMLDivElement>(null);
  const optionsRef = React.useRef<HTMLDivElement | null>(null);
  const optionsTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const mountedRef = React.useRef(true);
  const imageSelection = React.useRef(0);
  const [decoding, setDecoding] = React.useState(false);
  const [altHeld, setAltHeld] = React.useState(false);
  React.useEffect(() => {
    if (!altHeld) return;
    const release = () => setAltHeld(false);
    window.addEventListener('blur', release);
    return () => window.removeEventListener('blur', release);
  }, [altHeld]);
  const [dragActive, setDragActive] = React.useState(false);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const [attachError, setAttachError] = React.useState<string | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    const selectionRef = imageSelection;
    return () => {
      mountedRef.current = false;
      selectionRef.current++;
    };
  }, []);

  React.useEffect(() => {
    if (!attachError) return;
    const timer = window.setTimeout(() => setAttachError(null), 6000);
    return () => window.clearTimeout(timer);
  }, [attachError]);

  React.useEffect(() => {
    if (!optionsOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (
        optionsRef.current &&
        !optionsRef.current.contains(e.target as Node) &&
        !optionsPanel.current?.contains(e.target as Node)
      ) {
        setOptionsOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOptionsOpen(false);
        optionsTriggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [optionsOpen]);

  // Only typed content should grow the composer. Long placeholders wrap on narrow screens.
  React.useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (value) el.style.height = `${Math.min(200, Math.max(36, el.scrollHeight))}px`;
  }, [value]);

  const imageErrorMessage = t.extras.chat.imageAttachError;

  const handleAttachFile = React.useCallback(
    async (file: File | undefined) => {
      if (!file || disabled || isStreaming) return;
      const current = ++imageSelection.current;
      if (!file.type.startsWith('image/')) {
        setDecoding(false);
        setAttachError(imageErrorMessage);
        return;
      }
      setDecoding(true);
      setAttachError(null);
      try {
        const processed = await processImageFile(file);
        if (!mountedRef.current || imageSelection.current !== current) {
          URL.revokeObjectURL(processed.previewUrl);
          return;
        }
        if (attachment?.previewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        setAttachError(null);
        onAttachmentChange(processed);
      } catch {
        if (mountedRef.current && imageSelection.current === current) {
          setAttachError(imageErrorMessage);
        }
      } finally {
        if (mountedRef.current && imageSelection.current === current) setDecoding(false);
      }
    },
    [attachment, disabled, imageErrorMessage, isStreaming, onAttachmentChange],
  );

  function handleClearAttachment() {
    imageSelection.current++;
    setDecoding(false);
    if (attachment?.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
    setAttachError(null);
    onAttachmentChange(null);
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        event.preventDefault();
        if (!file) {
          setAttachError(imageErrorMessage);
          return;
        }
        void handleAttachFile(file);
        return;
      }
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleAttachFile(file);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Alt' && !event.ctrlKey && !event.metaKey && value.trim()) setAltHeld(true);
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isStreaming && canSend) {
        onSubmit();
      }
    }
  }

  const canSend = !disabled && !decoding && (value.trim().length > 0 || attachment !== null);
  const visibleModifiers = isVirtualRouter
    ? MODIFIER_ITEMS.filter((item) => item.key !== 'neverStop')
    : MODIFIER_ITEMS;
  const activeModifierItems = visibleModifiers.filter((item) => modifiers[item.key]);
  const activePillNames: Record<keyof ChatModifierFlags, string> = {
    neverStop: t.chat.fallbackToggle,
    zdr: 'ZDR',
    redact: t.extras.chat.modRedact,
    compact: 'Compact context',
    cache: t.extras.chat.modCache,
    online: t.extras.chat.webSearchLabel,
  };

  return (
    <div
      className={cn(
        centered
          ? 'w-full shrink-0'
          : 'shrink-0 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-md sm:px-6',
      )}
    >
      <div className={cn('mx-auto w-full space-y-2', centered ? 'max-w-full' : 'max-w-[760px]')}>
        <AnimatePresence initial={false}>
          {(activeModifierItems.length > 0 ||
            activeModelCooldownLabel ||
            zdrOnlineNotice ||
            attachError) && (
            <motion.div
              key="notices"
              {...accordionMotion(reduceMotion)}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AnimatePresence initial={false}>
                    {activeModifierItems.length > 0 && (
                      <motion.div
                        {...fadeMotion(reduceMotion, 0.16, 0.11)}
                        role="group"
                        aria-label={t.extras.chat.optionsButtonLabel}
                        className="inline-flex flex-wrap items-center gap-1 rounded-full border border-verified/35 bg-verified-bg/40 px-2 py-0.5 font-mono text-[10px] font-medium text-verified"
                      >
                        <AnimatePresence initial={false}>
                          {activeModifierItems.map((item, idx) => (
                            <motion.span
                              layout="position"
                              key={item.key}
                              className="inline-flex items-center gap-1"
                              {...fadeMotion(reduceMotion, 0.16, 0.11)}
                            >
                              {idx > 0 && (
                                <span aria-hidden="true" className="opacity-45">
                                  ·
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={lockedModifiers?.[item.key]}
                                onClick={() => onToggleModifier(item.key)}
                                aria-label={lockedModifiers?.[item.key] ? activePillNames[item.key] :
                                  `${t.common.remove} ${activePillNames[item.key]}`}
                                className="instrument-press cursor-pointer hover:underline underline-offset-2"
                              >
                                <bdi>{activePillNames[item.key]}</bdi>
                              </button>
                            </motion.span>
                          ))}
                        </AnimatePresence>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  {zdrOnlineNotice && (
                    <p className="text-degraded" role="status">
                      {t.chat.zdrOnlineConflict}
                    </p>
                  )}
                  {attachError && (
                    <div role="alert" className="inline-flex items-center gap-1.5 text-failed">
                      <span>{attachError}</span>
                      <button
                        type="button"
                        onClick={() => setAttachError(null)}
                        aria-label={t.common.close}
                        className="inline-flex size-4 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground instrument-press"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {activeModelCooldownLabel && (
                  <span
                    role="status"
                    dir="ltr"
                    className="inline-flex items-center gap-1 rounded-full border border-degraded/45 bg-degraded/10 px-2 py-0.5 font-mono text-[10px] font-medium text-degraded"
                  >
                    <span className="size-1.5 rounded-full bg-degraded" aria-hidden="true" />
                    {activeModelCooldownLabel}
                  </span>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Attached Image Preview + Vision vs OCR Toggle */}
        <AnimatePresence initial={false}>
          {attachment && (
            <motion.div
              key="attachment"
              {...accordionMotion(reduceMotion)}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.name}
                    className="size-11 shrink-0 rounded-lg border border-border object-cover"
                  />
                  <div className="min-w-0 text-xs">
                    <div dir="auto" className="max-w-[180px] truncate font-medium text-foreground">
                      {attachment.name}
                    </div>
                    <div dir="ltr" className="font-mono text-[10px] text-muted-foreground">
                      {attachment.width}×{attachment.height}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label={t.workspace.processing}
                    className="inline-flex rounded-full border border-border bg-inset p-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      aria-pressed={attachment.mode === 'vision'}
                      onClick={() => onAttachmentChange({ ...attachment, mode: 'vision' })}
                      className={cn(
                        'relative isolate instrument-press inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                        attachment.mode === 'vision'
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {attachment.mode === 'vision' && (
                        <motion.span
                          layoutId="chat-image-mode"
                          transition={SPRING_CONTROL}
                          className="absolute inset-0 -z-10 rounded-full bg-primary"
                        />
                      )}{' '}
                      <Eye className="size-3" aria-hidden="true" />
                      <span>{t.chat.modeVision}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={attachment.mode === 'ocr'}
                      onClick={() => onAttachmentChange({ ...attachment, mode: 'ocr' })}
                      className={cn(
                        'relative isolate instrument-press inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                        attachment.mode === 'ocr'
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {attachment.mode === 'ocr' && (
                        <motion.span
                          layoutId="chat-image-mode"
                          transition={SPRING_CONTROL}
                          className="absolute inset-0 -z-10 rounded-full bg-primary"
                        />
                      )}{' '}
                      <FileText className="size-3" aria-hidden="true" />
                      <span>{t.chat.modeOcr}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleClearAttachment}
                    aria-label={t.common.remove}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground instrument-press"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {value.trim() && (
          <PromptPreview
            draft={value}
            altHeld={altHeld}
            redact={modifiers.redact}
            compact={Boolean(modifiers.compact)}
            history={history}
          />
        )}

        {/* Unified Hairline Input Frame */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={cn(
            'flex rounded-2xl border transition-colors',
            centered
              ? 'chat-composer-silk flex-col items-stretch gap-2 px-4 pt-3 pb-2.5'
              : 'items-end gap-2 bg-inset px-2.5 py-2',
            dragActive
              ? 'border-verified bg-verified-bg/20'
              : 'border-border-strong focus-within:border-foreground/50',
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              void handleAttachFile(file);
              e.target.value = '';
            }}
          />

          {centered && (
            <textarea
              ref={textareaRef}
              rows={1}
              dir="auto"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
              onKeyUp={(event) => {
                if (event.key === 'Alt') setAltHeld(false);
              }}
              onBlur={() => setAltHeld(false)}
              aria-label={t.chat.composerPlaceholder}
              placeholder={t.chat.composerPlaceholder}
              className="max-h-[200px] min-h-[42px] w-full min-w-0 resize-none bg-transparent py-[7px] text-sm leading-[22px] text-foreground placeholder:text-muted-foreground placeholder-shown:truncate focus:outline-none"
            />
          )}

          <div
            className={cn(
              centered
                ? 'flex items-center justify-between gap-2 border-t border-border/70 pt-2'
                : 'contents',
            )}
          >
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label={t.chat.attachImage}
                title={t.chat.attachImage}
                disabled={isStreaming || disabled}
                aria-busy={decoding}
                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40 instrument-press"
              >
                {decoding
                  ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  : <ImagePlus className="size-4" aria-hidden="true" />}
              </button>

              <button
                type="button"
                data-chat-modifier="online"
                onClick={() => onToggleModifier('online')}
                aria-pressed={modifiers.online}
                aria-label={t.extras.chat.webSearchLabel}
                title={t.extras.chat.webSearchLabel}
                className={cn(
                  'inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors instrument-press',
                  modifiers.online
                    ? 'bg-verified-bg text-verified'
                    : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                )}
              >
                <Globe className="size-4" aria-hidden="true" />
              </button>

              <div ref={optionsRef} className="relative">
                <button
                  ref={optionsTriggerRef}
                  type="button"
                  aria-expanded={optionsOpen}
                  aria-haspopup="dialog"
                  aria-label={t.extras.chat.optionsButtonLabel}
                  title={t.extras.chat.optionsButtonLabel}
                  onClick={() => setOptionsOpen((prev) => !prev)}
                  className={cn(
                    'relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors instrument-press',
                    optionsOpen || activeModifierItems.length > 0
                      ? 'bg-verified-bg/60 text-verified'
                      : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                  )}
                >
                  <SlidersHorizontal className="size-4" aria-hidden="true" />
                </button>

                <FloatingPanel
                  open={optionsOpen}
                  anchor={optionsTriggerRef}
                  panel={optionsPanel}
                  above
                  role="dialog"
                  aria-label={t.extras.chat.optionsButtonLabel}
                  className="w-60 p-1.5"
                >
                  <div className="space-y-0.5">
                    {visibleModifiers.map((item) => {
                      const active = modifiers[item.key];
                      const isFallback = item.key === 'neverStop';
                      const humanLabel =
                        item.key === 'zdr' ? t.extras.chat.modZdr : activePillNames[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          data-chat-modifier={item.key}
                          disabled={lockedModifiers?.[item.key]}
                          aria-pressed={active}
                          title={isFallback ? t.chat.fallbackTooltip : undefined}
                          onClick={() => onToggleModifier(item.key)}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition-colors',
                            active
                              ? 'bg-verified-bg/70 text-verified'
                              : 'text-secondary-foreground hover:bg-surface-hover hover:text-foreground',
                          )}
                        >
                          <span className="min-w-0 truncate font-medium">{humanLabel}</span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                              {item.label}
                            </span>
                            <span className="size-3.5">
                              <AnimatePresence initial={false}>
                                {active && (
                                  <motion.span {...fadeMotion(reduceMotion)}>
                                    <Check
                                      className="size-3.5 shrink-0 text-verified"
                                      aria-hidden="true"
                                    />
                                  </motion.span>
                                )}
                              </AnimatePresence>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </FloatingPanel>
              </div>
            </div>

            {!centered && (
              <textarea
                ref={textareaRef}
                rows={1}
                dir="auto"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={handleKeyDown}
                onKeyUp={(event) => {
                  if (event.key === 'Alt') setAltHeld(false);
                }}
                onBlur={() => setAltHeld(false)}
                aria-label={t.chat.composerPlaceholder}
                placeholder={t.chat.composerPlaceholder}
                className="max-h-[200px] min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-[7px] text-sm leading-[22px] text-foreground placeholder:text-muted-foreground placeholder-shown:truncate focus:outline-none"
              />
            )}

            <button
              type="button"
              onClick={isStreaming ? onStop : onSubmit}
              disabled={!isStreaming && !canSend}
              aria-label={isStreaming ? t.chat.stop : t.chat.send}
              className={cn(
                'instrument-press inline-grid shrink-0 cursor-pointer place-items-center transition-colors disabled:cursor-not-allowed disabled:opacity-35',
                centered ? 'size-8 rounded-lg' : 'size-9 rounded-xl',
                isStreaming
                  ? 'border border-border-strong bg-surface text-foreground hover:border-failed/60 hover:text-failed'
                  : 'bg-primary text-primary-foreground hover:opacity-90',
              )}
            >
              <AnimatePresence initial={false}>
                <motion.span
                  key={isStreaming ? 'stop' : 'send'}
                  className="col-start-1 row-start-1"
                  {...fadeMotion(reduceMotion)}
                >
                  {isStreaming ? (
                    <Square className="size-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <ArrowUp className="size-4" aria-hidden="true" />
                  )}
                </motion.span>
              </AnimatePresence>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
