'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  ArrowUp,
  Eye,
  FileText,
  ImagePlus,
  Square,
  X,
} from 'lucide-react';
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

    if (!needsResize) {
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

    const scale = Math.min(MAX_IMAGE_DIM / origW, MAX_IMAGE_DIM / origH);
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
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

    ctx.drawImage(img, 0, 0, targetW, targetH);
    const targetMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const resizedBlob = await new Promise<Blob>((resolve) => {
      canvas.toBlob(
        (b) => resolve(b ?? file),
        targetMime,
        targetMime === 'image/jpeg' ? 0.9 : undefined,
      );
    });
    URL.revokeObjectURL(previewUrl);
    const resizedPreviewUrl = URL.createObjectURL(resizedBlob);
    const dataUrl = await blobToDataUrl(resizedBlob);

    return {
      blob: resizedBlob,
      dataUrl,
      previewUrl: resizedPreviewUrl,
      mimeType: targetMime,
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
  readonly onChange: (next: string) => void;
  readonly modifiers: ChatModifierFlags;
  readonly onToggleModifier: (key: keyof ChatModifierFlags) => void;
  readonly isVirtualRouter?: boolean;
  readonly zdrOnlineNotice: boolean;
  readonly activeModelCooldownLabel?: string | null;
  readonly attachment: PendingImageAttachment | null;
  readonly onAttachmentChange: (next: PendingImageAttachment | null) => void;
  readonly isStreaming: boolean;
  readonly disabled?: boolean;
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
  { key: 'online', label: ':online' },
  { key: 'cache', label: ':cache' },
];

export function ChatComposer({
  value,
  onChange,
  modifiers,
  onToggleModifier,
  isVirtualRouter = false,
  zdrOnlineNotice,
  activeModelCooldownLabel,
  attachment,
  onAttachmentChange,
  isStreaming,
  disabled = false,
  onSubmit,
  onStop,
}: ChatComposerProps) {
  const { t } = useI18n();
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const mountedRef = React.useRef(true);
  const [dragActive, setDragActive] = React.useState(false);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Auto-resize textarea cleanly up to 200px
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(200, Math.max(44, el.scrollHeight))}px`;
  }, [value]);

  const handleAttachFile = React.useCallback(
    async (file: File | undefined) => {
      if (!file || !file.type.startsWith('image/')) return;
      try {
        const processed = await processImageFile(file);
        if (!mountedRef.current) {
          URL.revokeObjectURL(processed.previewUrl);
          return;
        }
        if (attachment?.previewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        onAttachmentChange(processed);
      } catch {
        // Ignore unreadable image files
      }
    },
    [attachment, onAttachmentChange],
  );

  function handleClearAttachment() {
    if (attachment?.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
    onAttachmentChange(null);
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          void handleAttachFile(file);
          return;
        }
      }
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      void handleAttachFile(file);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isStreaming && canSend) {
        onSubmit();
      }
    }
  }

  const canSend = !disabled && (value.trim().length > 0 || attachment !== null);
  const visibleModifiers = isVirtualRouter
    ? MODIFIER_ITEMS.filter((item) => item.key !== 'neverStop')
    : MODIFIER_ITEMS;

  return (
    <div className="shrink-0 border-t border-border bg-background/95 px-3 py-3 backdrop-blur-md sm:px-6">
      <div className="mx-auto w-full max-w-[760px] space-y-2">
        {/* Modifier Pills Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {visibleModifiers.map((item) => {
              const active = modifiers[item.key];
              const isFallback = item.key === 'neverStop';
              return (
                <button
                  key={item.key}
                  type="button"
                  data-chat-modifier={item.key}
                  aria-pressed={active}
                  title={isFallback ? t.chat.fallbackTooltip : undefined}
                  onClick={() => onToggleModifier(item.key)}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[10.5px] font-medium transition-colors instrument-press',
                    isFallback ? 'font-sans' : 'font-mono',
                    active
                      ? 'border-verified-border bg-verified-bg text-verified'
                      : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 rounded-full',
                      active ? 'bg-verified' : 'bg-border-strong',
                    )}
                  />
                  <span dir={isFallback ? 'auto' : 'ltr'}>
                    {isFallback ? t.chat.fallbackToggle : item.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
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
            <span dir="ltr" className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
              /imagine &lt;prompt&gt;
            </span>
          </div>
        </div>

        {/* Clean 1-line conflict note when :zdr and :online toggle each other */}
        {zdrOnlineNotice && (
          <p className="text-[11px] text-degraded" role="status">
            {t.chat.zdrOnlineConflict}
          </p>
        )}

        {/* Attached Image Preview + Vision vs OCR Toggle */}
        {attachment && (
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
                aria-label="Image processing mode"
                className="inline-flex rounded-full border border-border bg-inset p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={attachment.mode === 'vision'}
                  onClick={() => onAttachmentChange({ ...attachment, mode: 'vision' })}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                    attachment.mode === 'vision'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Eye className="size-3" aria-hidden="true" />
                  <span>{t.chat.modeVision}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={attachment.mode === 'ocr'}
                  onClick={() => onAttachmentChange({ ...attachment, mode: 'ocr' })}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                    attachment.mode === 'ocr'
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <FileText className="size-3" aria-hidden="true" />
                  <span>{t.chat.modeOcr}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleClearAttachment}
                aria-label={t.common.remove}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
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
            'flex items-end gap-2 rounded-2xl border bg-inset px-2.5 py-2 transition-colors',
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

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={t.chat.attachImage}
            title={t.chat.attachImage}
            disabled={isStreaming}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40 instrument-press"
          >
            <ImagePlus className="size-4" aria-hidden="true" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            dir="auto"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            aria-label={t.chat.composerPlaceholder}
            placeholder={t.chat.composerPlaceholder}
            className="max-h-[200px] min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label={t.chat.stop}
              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border-strong bg-surface text-foreground transition-colors hover:border-failed/60 hover:text-failed instrument-press"
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSubmit}
              disabled={!canSend}
              aria-label={t.chat.send}
              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35 instrument-press"
            >
              <ArrowUp className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
