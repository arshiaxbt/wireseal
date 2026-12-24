// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import { Check, Copy, Loader2, Pause, Play, RefreshCw, X } from 'lucide-react';
import type { MaskedApiKeyRecord } from '@/lib/credentials-store';

export function KeyEditModal({
  apiKeyRecord,
  onClose,
  onUpdated,
  authHeaders,
}: {
  readonly apiKeyRecord: MaskedApiKeyRecord | null;
  readonly onClose: () => void;
  readonly onUpdated: (newPlaintextKey?: string) => Promise<void> | void;
  readonly authHeaders?: () => HeadersInit;
}) {
  const [name, setName] = React.useState('');
  const [enabled, setEnabled] = React.useState(true);
  const [rpm, setRpm] = React.useState(120);
  const [rpd, setRpd] = React.useState('');
  const [tpd, setTpd] = React.useState('');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [redactSecrets, setRedactSecrets] = React.useState(false);
  const [compactContext, setCompactContext] = React.useState(false);
  const [cacheEnabled, setCacheEnabled] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [rotatedKey, setRotatedKey] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!apiKeyRecord) return;
    setName(apiKeyRecord.name);
    setEnabled(apiKeyRecord.enabled);
    setRpm(apiKeyRecord.rateLimitMax);
    setRpd(apiKeyRecord.rateLimitRpd != null ? String(apiKeyRecord.rateLimitRpd) : '');
    setTpd(apiKeyRecord.rateLimitTpd != null ? String(apiKeyRecord.rateLimitTpd) : '');
    setZdrOnly(apiKeyRecord.zdrOnly);
    setRedactSecrets(apiKeyRecord.redactSecrets);
    setCompactContext(apiKeyRecord.compactContext);
    setCacheEnabled(apiKeyRecord.cacheEnabled);
    setRotatedKey(null);
    setError(null);
  }, [apiKeyRecord]);

  React.useEffect(() => {
    if (!apiKeyRecord) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving && !rotating) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [apiKeyRecord, saving, rotating, onClose]);

  if (!apiKeyRecord) return null;

  const handleSave = async () => {
    setError(null);

    const rpdTrimmed = rpd.trim();
    let parsedRpd: number | null = null;
    if (rpdTrimmed !== '') {
      if (!/^\d+$/.test(rpdTrimmed)) {
        setError('Daily RPD must be an integer >= 1 (or blank for unlimited).');
        return;
      }
      const n = Number(rpdTrimmed);
      if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000) {
        setError('Daily RPD must be between 1 and 1,000,000 (or blank for unlimited).');
        return;
      }
      parsedRpd = n;
    }

    const tpdTrimmed = tpd.trim();
    let parsedTpd: number | null = null;
    if (tpdTrimmed !== '') {
      if (!/^\d+$/.test(tpdTrimmed)) {
        setError('Daily TPD must be an integer >= 1,000 (or blank for unlimited).');
        return;
      }
      const n = Number(tpdTrimmed);
      if (!Number.isSafeInteger(n) || n < 1000 || n > 1_000_000_000) {
        setError('Daily TPD must be between 1,000 and 1,000,000,000 (or blank for unlimited).');
        return;
      }
      parsedTpd = n;
    }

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
          rateLimitMax: Math.max(1, Math.min(120, Math.floor(rpm || 120))),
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
        setError(json.error ?? 'Failed to update key.');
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
        setError(json.error ?? 'Failed to rotate key.');
        return;
      }
      setRotatedKey(json.plaintextKey);
      await onUpdated(json.plaintextKey);
    } finally {
      setRotating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit API Key"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving && !rotating) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-border-strong bg-surface-solid p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <span className="text-sm font-semibold text-foreground">
            Edit Key · <span className="font-mono text-xs text-muted-foreground">{apiKeyRecord.start}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-3.5 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Key name"
              className="h-8 flex-1 rounded-md border border-border bg-surface px-2.5 text-foreground"
            />
            <button
              type="button"
              onClick={() => setEnabled((v) => !v)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 font-medium text-foreground hover:bg-surface-hover"
            >
              {enabled ? <Pause className="size-3" /> : <Play className="size-3 text-verified" />}
              <span>{enabled ? 'Active' : 'Paused'}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">RPM (1-120)</span>
              <input
                type="number"
                min={1}
                max={120}
                value={rpm}
                onChange={(e) => setRpm(Number(e.target.value))}
                className="h-8 w-full rounded-md border border-border bg-surface px-2 font-mono text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">Daily RPD</span>
              <input
                type="number"
                min={1}
                max={1000000}
                value={rpd}
                onChange={(e) => setRpd(e.target.value)}
                placeholder="∞"
                className="h-8 w-full rounded-md border border-border bg-surface px-2 font-mono text-foreground"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">Daily TPD</span>
              <input
                type="number"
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
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Rotate secret in place</span>
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRotate()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover disabled:opacity-40"
              >
                <RefreshCw className={rotating ? 'size-3 animate-spin' : 'size-3'} />
                <span>Rotate Secret</span>
              </button>
            </div>
            {rotatedKey && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-verified/50 bg-verified/10 px-2.5 py-1.5 font-mono text-[11px] text-verified">
                <span className="truncate">{rotatedKey}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(rotatedKey);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="shrink-0 cursor-pointer"
                >
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </button>
              </div>
            )}
          </div>

          {error && <p className="text-failed">{error}</p>}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            Close
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}
