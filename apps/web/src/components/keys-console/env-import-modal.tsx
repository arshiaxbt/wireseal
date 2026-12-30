// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { SecretDialog } from '../animated-panels';
import * as React from 'react';
import { useIsPresent } from 'motion/react';
import { saveVaultCredential } from './vault-client';
import { AlertTriangle, Check, FileUp, Loader2, Upload, X } from 'lucide-react';
import {
  detectProviderFromKeyPrefix,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { formatMessage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { KeysUiStrings } from '../keys-console-locales/types';
import { PrivacyPolicyPill } from './provider-badges';

interface DetectedEnvEntry {
  readonly envVar: string;
  readonly provider: UpstreamProviderId;
  readonly providerName: string;
  readonly apiKey: string;
  readonly masked: string;
  readonly keyLabel: string;
  selected: boolean;
}

type RowImportOutcome = 'idle' | 'saved' | 'failed';

const ENV_VAR_PROVIDER_HINTS: ReadonlyArray<readonly [RegExp, UpstreamProviderId]> = [
  [/OPENROUTER/i, 'openrouter'],
  [/GOOGLE|GEMINI/i, 'google-ai-studio'],
  [/(?:^|_)(?:NVIDIA|NIM)(?:_|$)/i, 'nvidia-nim'],
  [/GROQ/i, 'groq'],
  [/CLOUDFLARE|CF_AI|WORKERS_AI/i, 'cloudflare-workers-ai'],
  [/KILO/i, 'kilo-gateway'],
  [/REQUESTY/i, 'requesty'],
  [/COHERE/i, 'cohere'],
  [/VAAYA/i, 'vaaya'],
  [/CLOD/i, 'clod'],
  [/FREEINFERENCE|FREE_INFERENCE/i, 'freeinference'],
  [/ORCAROUTER|ORCA_ROUTER/i, 'orcarouter'],
  [/BAZAARLINK|BAZAAR_LINK/i, 'bazaarlink'],
  [/NOUS/i, 'nous-portal'],
  [/AMD_TOKEN|AMD_ROCM|TOKEN_FACTORY/i, 'amd-token-factory'],
  [/MODELSCOPE/i, 'modelscope'],
  [/LLM_?KIWI/i, 'llm-kiwi'],
  [/(?:^|_)Z_?AI(?:_|$)|ZHIPU/i, 'z-ai'],
  [/COARENA/i, 'coarena'],
  [/KADO/i, 'kado'],
  [/AIHORDE|AI_HORDE|STABLEHORDE|STABLE_HORDE/i, 'aihorde'],
  [/BLOCKRUN|BLOCK_RUN/i, 'blockrun'],
  [/MUNITO/i, 'munito'],
  [/TOKENROUTER|TOKEN_ROUTER/i, 'tokenrouter'],
  [/DL_NEW|DLNEW/i, 'dl-new'],
  [/KITANI/i, 'kitani'],
  [/TOKENHARBOR|TOKEN_HARBOR/i, 'tokenharbor'],
  [/\bZRO\b|ZRO_API|MOONMATH/i, 'zro'],
  [/WATERFALL/i, 'waterfall'],
  [/LLMTR/i, 'llmtr'],
  [/GONKA/i, 'gonka'],
  [/RUNCRATE|RUN_CRATE/i, 'runcrate'],
  [/ROUTEWAY/i, 'routeway'],
  [/MERKIUM/i, 'merkium'],
  [/OPENTYPHOON|TYPHOON/i, 'opentyphoon'],
  [/PLUGSKY|PLUG_SKY/i, 'plugsky'],
  [/MALIBU/i, 'malibu'],
  [/SYNAP402|SYNAP/i, 'synap402'],
  [/MOONDREAM/i, 'moondream'],
  [/ELEVENLABS|ELEVEN_LABS/i, 'elevenlabs'],
  [/CARTESIA/i, 'cartesia'],
  [/INWORLD/i, 'inworld'],
  [/FISH_AUDIO|FISHAUDIO/i, 'fish-audio'],
  [/OCR_?SPACE/i, 'ocr-space'],
  [/OPENALEX|OPEN_ALEX/i, 'openalex'],
  [/TAVILY/i, 'tavily'],
  [/INPHERIO/i, 'inpherio'],
  [/SILICONFLOW|SILICON_FLOW/i, 'siliconflow'],
];

function maskKey(raw: string): string {
  if (raw.length <= 10) return `${raw.slice(0, 3)}••••`;
  return `${raw.slice(0, 6)}••••${raw.slice(-4)}`;
}

type ExistingSlot = { readonly provider: string; readonly keyLabel: string };

export function parseEnvKeysText(rawText: string, slots: readonly ExistingSlot[] = []): DetectedEnvEntry[] {
  const occupied = new Set(slots.map(({ provider, keyLabel }) => `${provider}:${keyLabel}`));
  const results: DetectedEnvEntry[] = [];
  const labelCounter = new Map<UpstreamProviderId, number>();
  const seenKeys = new Set<string>();

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const assignment = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/i.exec(line);
    const envVar = assignment?.[1] ?? 'KEY';
    const rawVal = assignment?.[2] ?? line;
    const quoted = /^(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(rawVal);
    if (!quoted && /^["']/.test(rawVal)) continue;
    const cleanVal = (quoted?.[1] ?? quoted?.[2] ?? rawVal.replace(/\s+#.*$/, '')).trim();
    if (cleanVal.length < 10 || cleanVal.length > 2048 || seenKeys.has(cleanVal) ||
        /^(?:\$|https?:\/\/)/i.test(cleanVal)) continue;

    // A provider name also occurs on models, base URLs, login settings and
    // file paths. Only use the name as a hint for an actual key variable.
    if (assignment && (/(?:^|_)(?:CLIENT|OAUTH|REFRESH|SESSION|PRIVATE|PUBLIC|SIGNING|ID)_/i.test(envVar) ||
        !/(?:^|_)(?:API_?)?(?:KEY|TOKEN)(?:_?\d+)?$/i.test(envVar))) continue;
    let provider: UpstreamProviderId | null = detectProviderFromKeyPrefix(cleanVal);
    if (!provider && assignment) {
      for (const [pattern, pid] of ENV_VAR_PROVIDER_HINTS) {
        if (pattern.test(envVar)) {
          provider = pid;
          break;
        }
      }
    }
    if (!provider || !PROVIDER_METADATA[provider]) continue;

    seenKeys.add(cleanVal);
    let count = labelCounter.get(provider) ?? 0;
    let keyLabel: string;
    do {
      count++;
      keyLabel = count === 1 ? 'primary' : `backup-${count}`;
    } while (occupied.has(`${provider}:${keyLabel}`));
    labelCounter.set(provider, count);

    results.push({
      envVar,
      provider,
      providerName: PROVIDER_METADATA[provider].name,
      apiKey: cleanVal,
      masked: maskKey(cleanVal),
      keyLabel,
      selected: true,
    });
  }

  return results;
}

export function EnvImportModal({
  open = true,
  ...props
}: React.ComponentProps<typeof ImportForm> & { open?: boolean }) {
  return open ? <ImportForm {...props} /> : null;
}

function ImportForm({
  onClose,
  onImported,
  existingSlots,
  authHeaders,
  ui,
}: {
  readonly onClose: () => void;
  readonly existingSlots?: readonly ExistingSlot[];
  readonly onImported: () => Promise<void> | void;
  readonly authHeaders?: () => HeadersInit;
  readonly ui: KeysUiStrings;
}) {
  const [rawText, setRawText] = React.useState('');
  const [entries, setEntries] = React.useState<DetectedEnvEntry[]>([]);
  const [rowOutcomes, setRowOutcomes] = React.useState<Record<string, RowImportOutcome>>({});
  const [complianceAcknowledged, setComplianceAcknowledged] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [statusFailed, setStatusFailed] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);

  // The dialog shell can outlive dismissal while its exit animation plays.
  // Discard the pasted text, file reads and parsed credentials immediately.
  const readId = React.useRef(0);
  const pending = React.useRef<AbortController | null>(null);
  const present = useIsPresent();
  const cancel = React.useCallback(() => {
    readId.current++;
    pending.current?.abort();
    pending.current = null;
  }, []);
  React.useEffect(() => {
    if (!present) cancel();
    return cancel;
  }, [cancel, present]);

  function replaceText(text: string, error?: string) {
    if (pending.current) return;
    readId.current++;
    const tooLarge = text.length > 256_000 || new TextEncoder().encode(text).length > 256_000;
    const value = tooLarge ? '' : text;
    setRawText(value);
    // Keep assigned labels stable if the parent refreshes between retries.
    setEntries(parseEnvKeysText(value, existingSlots));
    setRowOutcomes({});
    setComplianceAcknowledged(false);
    setStatusMsg(tooLarge ? ui.envImportFileTooLarge : error ?? null);
    setStatusFailed(tooLarge || Boolean(error));
  }

  function dismiss() {
    cancel();
    replaceText('');
    setSaving(false);
    setDragging(false);
    onClose();
  }

  const gatedSelectedProviders = React.useMemo(() => {
    const names: string[] = [];
    const seen = new Set<UpstreamProviderId>();
    for (const item of entries) {
      if (!item.selected) continue;
      if (PROVIDER_METADATA[item.provider]?.complianceGate && !seen.has(item.provider)) {
        seen.add(item.provider);
        names.push(item.providerName);
      }
    }
    return names;
  }, [entries]);

  const gatedSignature = gatedSelectedProviders.join('|');
  const [prevGatedSignature, setPrevGatedSignature] = React.useState(gatedSignature);
  if (prevGatedSignature !== gatedSignature) {
    setPrevGatedSignature(gatedSignature);
    setComplianceAcknowledged(false);
  }

  const selectedCount = entries.filter((e) => e.selected).length;
  const requiresComplianceAck = gatedSelectedProviders.length > 0;
  const importBlockedByCompliance = requiresComplianceAck && !complianceAcknowledged;

  const handleFile = async (file: File) => {
    if (pending.current) return;
    replaceText('');
    if (file.size > 256_000) {
      setStatusMsg(ui.envImportFileTooLarge);
      setStatusFailed(true);
      return;
    }
    const request = readId.current;
    try {
      const text = await file.text();
      if (request === readId.current) replaceText(text);
    } catch {
      if (request === readId.current) replaceText('', ui.envImportReadFailed);
    }
  };

  const handleImport = async () => {
    const chosen = entries.filter((e) => e.selected);
    if (!present || pending.current || chosen.length === 0 || importBlockedByCompliance) return;
    const batch = new AbortController();
    pending.current = batch;
    setSaving(true);
    setStatusMsg(null);
    setStatusFailed(false);
    const outcomes = { ...rowOutcomes };
    let saved = 0;
    try {
      for (const item of chosen) {
        if (batch.signal.aborted) break;
        const rowKey = `${item.provider}:${item.keyLabel}`;
        try {
          const result = await saveVaultCredential({
            provider: item.provider,
            apiKey: item.apiKey,
            keyLabel: item.keyLabel,
            createOnly: true,
            complianceAccepted: Boolean(PROVIDER_METADATA[item.provider].complianceGate && complianceAcknowledged),
          }, authHeaders?.(), batch.signal);
          outcomes[rowKey] = result.saved ? 'saved' : 'failed';
          if (result.saved) saved++;
        } catch {
          outcomes[rowKey] = 'failed';
        }
      }

      const failed = chosen.length - saved;
      if (!batch.signal.aborted) {
        setRowOutcomes(outcomes);
        setEntries((prev) => prev.map((row) =>
          outcomes[`${row.provider}:${row.keyLabel}`] === 'saved' ? { ...row, selected: false } : row,
        ));
        setStatusFailed(failed > 0);
        setStatusMsg(
          failed === 0
            ? formatMessage(ui.envImportSuccessMsg, { count: saved })
            : formatMessage(ui.envImportPartialMsg, { saved, failed }),
        );
      }
      if (saved > 0) {
        try {
          await onImported();
        } catch {
          // A refresh failure does not invalidate confirmed writes.
          return;
        }
        if (!batch.signal.aborted && failed === 0) dismiss();
      }
    } finally {
      if (pending.current === batch) {
        pending.current = null;
        setSaving(false);
      }
    }
  };

  return (
    <SecretDialog label={ui.envImportAria} busy={saving} onClose={dismiss} wide>
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
          <FileUp className="size-4 shrink-0 text-verified" />
          <span className="truncate">{ui.envImportTitle}</span>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={dismiss}
          aria-label={ui.editModalCloseAria}
          className="shrink-0 cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground instrument-press"
        >
          <X className="size-4" />
        </button>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handleFile(f);
        }}
        className={cn(
          'mt-3 rounded-lg border border-dashed p-3 transition-colors',
          dragging ? 'border-verified bg-verified/5' : 'border-border',
        )}
      >
        <textarea
          dir="ltr"
          aria-label={ui.envImportAria}
          value={rawText}
          disabled={saving}
          onChange={(e) => replaceText(e.target.value)}
          rows={5}
          spellCheck={false}
          placeholder={`GROQ_API_KEY=gsk_...\nGEMINI_API_KEY=AIza...\nNVIDIA_API_KEY=nvapi-...`}
          className="w-full resize-none bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 leading-snug">
            {formatMessage(ui.envImportDetectHint, { count: UPSTREAM_PROVIDER_IDS.length })}
          </span>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-foreground hover:underline">
            <Upload className="size-3 shrink-0" />
            <span>{ui.envImportChooseFile}</span>
            <input
              type="file"
              disabled={saving}
              accept=".env,.txt,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleFile(f);
              }}
            />
          </label>
        </div>
      </div>

      {entries.length > 0 && (
        <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto border-t border-border pt-3">
          {entries.map((item, idx) => {
            const rowKey = `${item.provider}:${item.keyLabel}`;
            const outcome = rowOutcomes[rowKey] ?? 'idle';
            const meta = PROVIDER_METADATA[item.provider];
            return (
              <label
                key={`${item.provider}-${item.keyLabel}-${idx}`}
                className={cn(
                  'flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs hover:bg-surface-hover sm:flex-nowrap',
                  outcome === 'failed' ? 'border-failed/60 bg-failed/5' : 'border-border/70',
                )}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
                  <input
                    type="checkbox"
                    checked={item.selected}
                    disabled={saving || outcome === 'saved'}
                    onChange={() =>
                      setEntries((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, selected: !row.selected } : row,
                        ),
                      )
                    }
                    className="shrink-0 accent-verified"
                  />
                  <span
                    dir="ltr"
                    className={cn(
                      'truncate font-medium',
                      outcome === 'failed' ? 'text-failed' : 'text-foreground',
                    )}
                  >
                    {item.providerName}
                  </span>
                  <PrivacyPolicyPill policy={meta.privacyPolicy} />
                  <span
                    dir="ltr"
                    className="shrink-0 rounded border border-border px-1 font-mono text-[10px] text-muted-foreground"
                  >
                    {item.keyLabel}
                  </span>
                </div>
                <span
                  dir={outcome === 'idle' ? 'ltr' : undefined}
                  className={cn(
                    'shrink-0 font-mono text-[11px]',
                    outcome === 'failed'
                      ? 'text-failed'
                      : outcome === 'saved'
                        ? 'text-verified'
                        : 'text-muted-foreground',
                  )}
                >
                  {outcome === 'failed'
                    ? ui.envImportFailedBadge
                    : outcome === 'saved'
                      ? ui.envImportSavedBadge
                      : item.masked}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {requiresComplianceAck && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-degraded/45 bg-degraded/10 p-2.5 text-[11px] text-foreground">
          <input
            type="checkbox"
            checked={complianceAcknowledged}
            disabled={saving}
            onChange={(e) => setComplianceAcknowledged(e.target.checked)}
            className="mt-0.5 shrink-0 accent-verified"
          />
          <span className="leading-relaxed">
            <span className="inline-flex items-center gap-1 font-semibold text-degraded">
              <AlertTriangle className="size-3 shrink-0" />
              {ui.envImportComplianceTitle}
            </span>{' '}
            {ui.envImportCompliancePrefix}{' '}
            <span dir="ltr" className="font-medium">
              {gatedSelectedProviders.join(', ')}
            </span>{' '}
            {ui.envImportComplianceSuffix}
          </span>
        </label>
      )}

      {statusMsg && (
        <p role={statusFailed ? 'alert' : 'status'} className={cn('mt-2.5 text-xs', statusFailed ? 'text-failed' : 'text-verified')}>
          {statusMsg}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={dismiss}
          className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground instrument-press"
        >
          {ui.envImportCancelBtn}
        </button>
        <button
          type="button"
          disabled={saving || selectedCount === 0 || importBlockedByCompliance}
          onClick={() => void handleImport()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40 instrument-press"
        >
          {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          <span>
            {ui.envImportSubmitBtn}{' '}
            {selectedCount > 0 ? (
              <span dir="ltr" className="font-mono tabular-nums">
                ({selectedCount})
              </span>
            ) : null}
          </span>
        </button>
      </div>
    </SecretDialog>
  );
}
