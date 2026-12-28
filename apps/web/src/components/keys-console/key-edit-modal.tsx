// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { SecretDialog } from '../animated-panels';
import * as React from 'react';
import { Check, Loader2, Pause, Play, RefreshCw, X } from 'lucide-react';
import { CopyButton } from '../copy-button';
import type { MaskedApiKeyRecord } from '@/lib/credentials-store';
import { EN_KEYS_UI } from '../keys-console-locales/en';
import type { KeysUiStrings } from '../keys-console-locales/types';

export function KeyEditModal({
  apiKeyRecord,
  onClose,
  onUpdated,
  authHeaders,
  ui = EN_KEYS_UI,
}: {
  readonly apiKeyRecord: MaskedApiKeyRecord;
  readonly onClose: () => void;
  readonly onUpdated: (newPlaintextKey?: string) => Promise<void> | void;
  readonly authHeaders?: () => HeadersInit;
  readonly ui?: KeysUiStrings;
}) {
  // The key ID is the component key. Only opening a new editor initializes its draft.
  const [name, setName] = React.useState(apiKeyRecord.name);
  const [enabled, setEnabled] = React.useState(apiKeyRecord.enabled);
  const [rpm, setRpm] = React.useState(String(apiKeyRecord.rateLimitMax));
  const [rpd, setRpd] = React.useState(String(apiKeyRecord.rateLimitRpd ?? ''));
  const [tpd, setTpd] = React.useState(String(apiKeyRecord.rateLimitTpd ?? ''));
  const [zdrOnly, setZdrOnly] = React.useState(apiKeyRecord.zdrOnly);
  const [redactSecrets, setRedactSecrets] = React.useState(apiKeyRecord.redactSecrets);
  const [compactContext, setCompactContext] = React.useState(apiKeyRecord.compactContext);
  const [cacheEnabled, setCacheEnabled] = React.useState(apiKeyRecord.cacheEnabled);
  const [saving, setSaving] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [rotatedKey, setRotatedKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const handleSave = async () => {
    setError(null);

    const rpdTrimmed = rpd.trim();
    let parsedRpd: number | null = null;
    if (rpdTrimmed !== '') {
      if (!/^\d+$/.test(rpdTrimmed)) {
        setError(ui.editModalErrRpdInt);
        return;
      }
      const n = Number(rpdTrimmed);
      if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000) {
        setError(ui.editModalErrRpdRange);
        return;
      }
      parsedRpd = n;
    }

    const tpdTrimmed = tpd.trim();
    let parsedTpd: number | null = null;
    if (tpdTrimmed !== '') {
      if (!/^\d+$/.test(tpdTrimmed)) {
        setError(ui.editModalErrTpdInt);
        return;
      }
      const n = Number(tpdTrimmed);
      if (!Number.isSafeInteger(n) || n < 1000 || n > 1_000_000_000) {
        setError(ui.editModalErrTpdRange);
        return;
      }
      parsedTpd = n;
    }

    const rpmTrimmed = rpm.trim();
    const parsedRpm = rpmTrimmed === '' ? apiKeyRecord.rateLimitMax : Number(rpmTrimmed);
    const clampedRpm = Number.isFinite(parsedRpm)
      ? Math.max(1, Math.min(120, Math.floor(parsedRpm)))
      : 120;

    setSaving(true);
    try {
      const res = await fetch('/api/keys', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeaders ? authHeaders() : {}),
        },
        body: JSON.stringify({
          id: apiKeyRecord.id,
          action: 'update',
          name: name.trim() || apiKeyRecord.name,
          enabled,
          rateLimitMax: clampedRpm,
          rateLimitRpd: parsedRpd,
          rateLimitTpd: parsedTpd,
          zdrOnly,
          redactSecrets,
          compactContext,
          cacheEnabled,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? ui.editModalErrUpdate);
        return;
      }
      await onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    setError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeaders ? authHeaders() : {}),
        },
        body: JSON.stringify({ id: apiKeyRecord.id, action: 'rotate' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        plaintextKey?: string;
        error?: string;
      };
      if (!res.ok || !json.plaintextKey) {
        setError(json.error ?? ui.editModalErrRotate);
        return;
      }
      setRotatedKey(json.plaintextKey);
      await onUpdated(json.plaintextKey);
    } finally {
      setRotating(false);
    }
  };

  return (
    <SecretDialog label={ui.editModalAria} busy={saving || rotating} onClose={onClose}>
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <span className="min-w-0 truncate text-sm font-semibold text-foreground">
          {ui.editModalTitlePrefix} ·{' '}
          <span dir="ltr" className="font-mono text-xs text-muted-foreground">
            {apiKeyRecord.start}
          </span>
        </span>
        <button
          type="button"
          disabled={saving || rotating}
          onClick={onClose}
          aria-label={ui.editModalCloseAria}
          className="shrink-0 cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground instrument-press"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="mt-3.5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={ui.editModalNamePlaceholder}
            aria-label={ui.editModalNamePlaceholder}
            className="h-8 min-w-[140px] flex-1 rounded-md border border-border bg-surface px-2.5 text-foreground"
          />
          <button
            type="button"
            aria-pressed={enabled}
            onClick={() => setEnabled((v) => !v)}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 font-medium text-foreground hover:bg-surface-hover instrument-press"
          >
            {enabled ? (
              <Pause className="size-3 shrink-0" />
            ) : (
              <Play className="size-3 shrink-0 text-verified" />
            )}
            <span>{enabled ? ui.editModalActive : ui.editModalPaused}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-2">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[10.5px] font-medium text-muted-foreground">
              {ui.editModalRpmLabel}
            </span>
            <input
              type="number"
              dir="ltr"
              min={1}
              max={120}
              value={rpm}
              onChange={(e) => setRpm(e.target.value)}
              onBlur={() => {
                const trimmed = rpm.trim();
                if (trimmed === '') return;
                const parsed = Number(trimmed);
                if (Number.isFinite(parsed)) {
                  setRpm(String(Math.max(1, Math.min(120, Math.floor(parsed)))));
                }
              }}
              className="h-8 w-full rounded-md border border-border bg-surface px-2 font-mono text-foreground"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[10.5px] font-medium text-muted-foreground">
              {ui.editModalRpdLabel}
            </span>
            <input
              type="number"
              dir="ltr"
              min={1}
              max={1000000}
              value={rpd}
              onChange={(e) => setRpd(e.target.value)}
              placeholder="∞"
              className="h-8 w-full rounded-md border border-border bg-surface px-2 font-mono text-foreground"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[10.5px] font-medium text-muted-foreground">
              {ui.editModalTpdLabel}
            </span>
            <input
              type="number"
              dir="ltr"
              min={1000}
              max={1000000000}
              step={1000}
              value={tpd}
              onChange={(e) => setTpd(e.target.value)}
              placeholder="∞"
              className="h-8 w-full rounded-md border border-border bg-surface px-2 font-mono text-foreground"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          {(
            [
              [':zdr', zdrOnly, setZdrOnly],
              [':redact', redactSecrets, setRedactSecrets],
              [':compact', compactContext, setCompactContext],
              [':cache', cacheEnabled, setCacheEnabled],
            ] as const
          ).map(([label, val, setter]) => (
            <label
              key={label}
              dir="ltr"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1 font-mono text-[11px]"
            >
              <input
                type="checkbox"
                checked={val}
                onChange={(e) => setter(e.target.checked)}
                className="accent-verified"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {/* In-Place Secret Rotation */}
        <div className="border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">{ui.editModalRotateLabel}</span>
            <button
              type="button"
              disabled={rotating}
              onClick={() => void handleRotate()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:opacity-40 instrument-press"
            >
              <RefreshCw className={rotating ? 'size-3 animate-spin' : 'size-3'} />
              <span>{rotating ? ui.editModalRotatingBtn : ui.editModalRotateBtn}</span>
            </button>
          </div>
          {rotatedKey && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-verified/50 bg-verified/10 px-2.5 py-1.5 font-mono text-[11px] text-verified">
              <span dir="ltr" className="min-w-0 flex-1 truncate">
                {rotatedKey}
              </span>
              <CopyButton iconOnly value={rotatedKey} ariaLabel={ui.editModalCopyRotatedAria} />
            </div>
          )}
        </div>

        {error && <p className="text-failed">{error}</p>}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={saving || rotating}
          onClick={onClose}
          className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground instrument-press"
        >
          {ui.editModalCloseBtn}
        </button>
        <button
          type="button"
          disabled={saving || rotating}
          onClick={() => void handleSave()}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40 instrument-press"
        >
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          <span>{saving ? ui.editModalSavingBtn : ui.editModalSaveBtn}</span>
        </button>
      </div>
    </SecretDialog>
  );
}
