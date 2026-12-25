'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  FileText,
  Globe,
  ImagePlus,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type { ChatModifierFlags } from '@/lib/chat-stream';
import type { Locale } from '@/lib/i18n';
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
  { key: 'cache', label: ':cache' },
];

const IMAGE_ATTACH_ERROR_COPY: Readonly<Record<Locale, string>> = {
  en: 'Unsupported or unreadable image. Use PNG, JPEG, WebP, or GIF.',
  es: 'Imagen no compatible o ilegible. Usa PNG, JPEG, WebP o GIF.',
  zh: '不支持或无法读取的图片，请使用 PNG、JPEG、WebP 或 GIF。',
  fa: 'تصویر پشتیبانی نمی‌شود یا قابل خواندن نیست (PNG، JPEG، WebP یا GIF).',
};

const OPTIONS_BUTTON_LABEL: Readonly<Record<Locale, string>> = {
  en: 'Routing & privacy options',
  es: 'Opciones de ruta y privacidad',
  zh: '路由与隐私选项',
  fa: 'تنظیمات مسیریابی و حریم خصوصی',
};

const MODIFIER_HUMAN_LABELS: Readonly<
  Record<Locale, Readonly<Record<'zdr' | 'redact' | 'cache', string>>>
> = {
  en: {
    zdr: 'Private (No training)',
    redact: 'Hide secrets',
    cache: 'Fast cache',
  },
  es: {
    zdr: 'Privado (Sin entreno)',
    redact: 'Ocultar secretos',
    cache: 'Caché rápido',
  },
  zh: {
    zdr: '隐私（零训练）',
    redact: '隐藏密钥',
    cache: '边缘缓存',
  },
  fa: {
    zdr: 'خصوصی (بدون آموزش)',
    redact: 'مخفی‌سازی کلیدها',
    cache: 'کش سریع',
  },
};

const WEB_SEARCH_LABEL: Readonly<Record<Locale, string>> = {
  en: 'Web search (:online)',
  es: 'Búsqueda web (:online)',
  zh: '联网搜索 (:online)',
  fa: 'جستجوی وب (:online)',
};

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
  const { locale, t } = useI18n();
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const optionsRef = React.useRef<HTMLDivElement | null>(null);
  const optionsTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const mountedRef = React.useRef(true);
  const [dragActive, setDragActive] = React.useState(false);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const [attachError, setAttachError] = React.useState<string | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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
      if (optionsRef.current && !optionsRef.current.contains(e.target as Node)) {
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

  // Auto-resize textarea cleanly from exact 36px single-line height up to 200px
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(200, Math.max(36, el.scrollHeight))}px`;
  }, [value]);

  const imageErrorMessage = IMAGE_ATTACH_ERROR_COPY[locale];

  const handleAttachFile = React.useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        if (mountedRef.current) {
          setAttachError(imageErrorMessage);
        }
        return;
      }
      try {
        const processed = await processImageFile(file);
        if (!mountedRef.current) {
          URL.revokeObjectURL(processed.previewUrl);
          return;
        }
        if (attachment?.previewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        setAttachError(null);
        onAttachmentChange(processed);
      } catch {
        if (mountedRef.current) {
          setAttachError(imageErrorMessage);
        }
      }
    },
    [attachment, imageErrorMessage, onAttachmentChange],
  );

  function handleClearAttachment() {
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
        if (!file || !item.type.startsWith('image/')) {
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
  const activeModifierCount = visibleModifiers.reduce(
    (count, item) => count + (modifiers[item.key] ? 1 : 0),
    0,
  );

  return (
    <div className="shrink-0 border-t border-border bg-background/95 px-3 py-3 backdrop-blur-md sm:px-6">
      <div className="mx-auto w-full max-w-[760px] space-y-2">
        {(activeModelCooldownLabel || zdrOnlineNotice || attachError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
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
                    className="inline-flex size-4 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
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

          <div className="flex shrink-0 items-center gap-0.5">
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

            <button
              type="button"
              data-chat-modifier="online"
              onClick={() => onToggleModifier('online')}
              aria-pressed={modifiers.online}
              aria-label={WEB_SEARCH_LABEL[locale]}
              title={WEB_SEARCH_LABEL[locale]}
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
                aria-label={OPTIONS_BUTTON_LABEL[locale]}
                title={OPTIONS_BUTTON_LABEL[locale]}
                onClick={() => setOptionsOpen((prev) => !prev)}
                className={cn(
                  'relative inline-flex h-9 min-w-9 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl px-2 transition-colors instrument-press',
                  optionsOpen || activeModifierCount > 0
                    ? 'bg-verified-bg/60 text-verified'
                    : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                )}
              >
                <SlidersHorizontal className="size-4" aria-hidden="true" />
                {activeModifierCount > 0 && (
                  <span
                    dir="ltr"
                    className="font-mono text-[10px] font-semibold leading-none tabular-nums"
                  >
                    {activeModifierCount}
                  </span>
                )}
              </button>

              <div
                role="dialog"
                aria-label={OPTIONS_BUTTON_LABEL[locale]}
                hidden={!optionsOpen}
                className={cn(
                  'panel-enter absolute bottom-[calc(100%+8px)] start-0 z-40 w-60 rounded-xl border border-border-strong bg-surface-solid p-1.5 shadow-2xl',
                  !optionsOpen && 'hidden',
                )}
              >
                <div className="space-y-0.5">
                  {visibleModifiers.map((item) => {
                    const active = modifiers[item.key];
                    const isFallback = item.key === 'neverStop';
                    const humanLabel = isFallback
                      ? t.chat.fallbackToggle
                      : MODIFIER_HUMAN_LABELS[locale][item.key as 'zdr' | 'redact' | 'cache'];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-chat-modifier={item.key}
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
                          <span
                            dir="ltr"
                            className="font-mono text-[10.5px] text-muted-foreground"
                          >
                            {item.label}
                          </span>
                          {active && <Check className="size-3.5 shrink-0 text-verified" aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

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
            className="max-h-[200px] min-h-[36px] flex-1 resize-none bg-transparent py-[7px] text-sm leading-[22px] text-foreground placeholder:text-muted-foreground focus:outline-none"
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
