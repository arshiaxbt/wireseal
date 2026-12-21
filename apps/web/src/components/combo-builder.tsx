'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  Check,
  GitBranch,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  COMBO_SLUG_REGEX,
  MAX_COMBO_STEPS,
  MAX_USER_ROUTING_PRESETS,
  STARTER_COMBO_TEMPLATES,
  type StarterComboTemplate,
  type UpstreamProviderId,
  type UserRoutingPreset,
  type UserRoutingPresetStep,
} from '@wireseal/shared/models';
import { useI18n } from '@/lib/i18n/context';
import { Badge } from './ui/badge';
import { CopyButton } from './copy-button';
import { cn, formatProviderShort } from '@/lib/utils';

export interface ComboBuilderProps {
  readonly authHeaders: () => HeadersInit;
}

function encodeComboTemplate(combo: Pick<UserRoutingPreset, 'slug' | 'name' | 'steps' | 'zdrOnly'>): string {
  const payload = JSON.stringify({
    slug: combo.slug,
    name: combo.name,
    zdrOnly: combo.zdrOnly,
    steps: combo.steps,
  });
  const bytes = new TextEncoder().encode(payload);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function slugifyComboName(val: string): string {
  return val
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

interface DecodedComboTemplate {
  readonly slug: string;
  readonly name: string;
  readonly zdrOnly: boolean;
  readonly steps: readonly UserRoutingPresetStep[];
}

const KNOWN_MODEL_IDS = new Set(ALL_MODELS.map((m) => m.id));
const MODEL_NAME_BY_ID = new Map(ALL_MODELS.map((m) => [m.id, m.name]));

function formatStarterChainPreview(steps: readonly UserRoutingPresetStep[]): {
  readonly compact: string;
  readonly full: string;
} {
  const names = steps.map((s) => MODEL_NAME_BY_ID.get(s.modelId) ?? s.modelId);
  const full = names.join(' → ');
  if (names.length <= 3) {
    return { compact: full, full };
  }
  return {
    compact: `${names.slice(0, 3).join(' → ')} → +${names.length - 3}`,
    full,
  };
}

function decodeComboQueryParam(raw: string | null): DecodedComboTemplate | null {
  if (!raw) return null;
  try {
    let jsonStr = raw;
    if (!raw.trim().startsWith('{')) {
      const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
      const padLen = (4 - (padded.length % 4)) % 4;
      const binary = atob(padded + '='.repeat(padLen));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonStr = new TextDecoder().decode(bytes);
    }
    const parsed = JSON.parse(jsonStr) as {
      slug?: unknown;
      name?: unknown;
      zdrOnly?: unknown;
      steps?: unknown;
    };
    if (
      typeof parsed.slug !== 'string' ||
      !COMBO_SLUG_REGEX.test(parsed.slug) ||
      typeof parsed.name !== 'string' ||
      !Array.isArray(parsed.steps) ||
      parsed.steps.length === 0
    ) {
      return null;
    }
    const validSteps: UserRoutingPresetStep[] = [];
    for (const rawStep of parsed.steps.slice(0, MAX_COMBO_STEPS)) {
      if (!rawStep || typeof rawStep !== 'object') continue;
      const s = rawStep as { modelId?: unknown; provider?: unknown };
      if (typeof s.modelId !== 'string' || !KNOWN_MODEL_IDS.has(s.modelId)) continue;
      validSteps.push({
        modelId: s.modelId,
        ...(typeof s.provider === 'string' && s.provider.trim().length > 0
          ? { provider: s.provider as UpstreamProviderId }
          : {}),
      });
    }
    if (validSteps.length === 0) return null;
    return {
      slug: parsed.slug,
      name: parsed.name.slice(0, 64),
      zdrOnly: Boolean(parsed.zdrOnly),
      steps: validSteps,
    };
  } catch {
    return null;
  }
}

const DEFAULT_MODEL_ID = ALL_MODELS[0]?.id ?? 'openai/gpt-6.2-astra';

export function ComboBuilder({ authHeaders }: ComboBuilderProps) {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const comboQueryParam = searchParams.get('combo')?.trim() ?? null;

  const [combos, setCombos] = React.useState<UserRoutingPreset[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [slug, setSlug] = React.useState('');
  const [name, setName] = React.useState('');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [steps, setSteps] = React.useState<UserRoutingPresetStep[]>([
    { modelId: DEFAULT_MODEL_ID },
  ]);
  const [saving, setSaving] = React.useState(false);
  const [addingStarterSlug, setAddingStarterSlug] = React.useState<string | null>(null);
  const [starterError, setStarterError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copiedTemplateId, setCopiedTemplateId] = React.useState<string | null>(null);
  const slugManuallyEditedRef = React.useRef(false);
  const hydratedComboParamRef = React.useRef<string | null>(null);

  const loadCombos = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/combos', { headers: authHeaders() });
      if (res.ok) {
        const data = (await res.json()) as { combos?: UserRoutingPreset[] };
        if (Array.isArray(data.combos)) {
          setCombos(data.combos);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  React.useEffect(() => {
    void loadCombos();
  }, [loadCombos]);

  // Hydrate `?combo=<base64url>` shared template when arriving from /connect
  React.useEffect(() => {
    if (!comboQueryParam || hydratedComboParamRef.current === comboQueryParam) return;
    const decoded = decodeComboQueryParam(comboQueryParam);
    if (!decoded) return;
    hydratedComboParamRef.current = comboQueryParam;
    slugManuallyEditedRef.current = true;
    setEditingId(null);
    setName(decoded.name);
    setSlug(decoded.slug);
    setZdrOnly(decoded.zdrOnly);
    setSteps([...decoded.steps]);
    setError(null);
    setEditorOpen(true);
  }, [comboQueryParam]);

  function openNewEditor() {
    slugManuallyEditedRef.current = false;
    setEditingId(null);
    setSlug('');
    setName('');
    setZdrOnly(false);
    setSteps([
      { modelId: 'z-ai/glm-5.3:free' },
      { modelId: 'prime-intellect/intellect-4:free' },
    ]);
    setError(null);
    setEditorOpen(true);
  }

  function openEditEditor(combo: UserRoutingPreset) {
    slugManuallyEditedRef.current = true;
    setEditingId(combo.id);
    setSlug(combo.slug);
    setName(combo.name);
    setZdrOnly(combo.zdrOnly);
    setSteps(combo.steps.length > 0 ? [...combo.steps] : [{ modelId: DEFAULT_MODEL_ID }]);
    setError(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    slugManuallyEditedRef.current = false;
    setEditorOpen(false);
    setError(null);
  }

  function moveStep(index: number, delta: -1 | 1) {
    setSteps((prev) => {
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const item = copy[index]!;
      copy[index] = copy[nextIdx]!;
      copy[nextIdx] = item;
      return copy;
    });
  }

  function updateStepModel(index: number, nextModelId: string) {
    setSteps((prev) =>
      prev.map((step, i) => (i === index ? { modelId: nextModelId } : step)),
    );
  }

  function updateStepProvider(index: number, nextProvider: string) {
    setSteps((prev) =>
      prev.map((step, i) =>
        i === index
          ? {
              modelId: step.modelId,
              ...(nextProvider ? { provider: nextProvider as UpstreamProviderId } : {}),
            }
          : step,
      ),
    );
  }

  function removeStep(index: number) {
    setSteps((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  }

  function addStep() {
    if (steps.length >= MAX_COMBO_STEPS) return;
    const used = new Set(steps.map((s) => s.modelId));
    const nextModel = ALL_MODELS.find((m) => !used.has(m.id)) ?? ALL_MODELS[0]!;
    setSteps((prev) => [...prev, { modelId: nextModel.id }]);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const cleanSlug = slug.trim().toLowerCase();
    const cleanName = name.trim();
    if (!COMBO_SLUG_REGEX.test(cleanSlug)) {
      setError('Slug must be 2–32 lowercase letters, digits, or hyphens (e.g. coding-zdr).');
      return;
    }
    if (!cleanName) {
      setError('Combo name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/combos', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          slug: cleanSlug,
          name: cleanName,
          steps,
          zdrOnly,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        combo?: UserRoutingPreset;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? `Failed to save combo (HTTP ${res.status}).`);
        return;
      }
      setEditorOpen(false);
      await loadCombos();
    } catch {
      setError('Network error while saving combo.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddStarterCombo(template: StarterComboTemplate) {
    setAddingStarterSlug(template.slug);
    setStarterError(null);
    try {
      const res = await fetch('/api/combos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          slug: template.slug,
          name: template.name,
          steps: template.steps,
          zdrOnly: template.zdrOnly,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        combo?: UserRoutingPreset;
        error?: string;
      };
      if (!res.ok) {
        setStarterError(data.error ?? `Failed to add starter combo (HTTP ${res.status}).`);
        return;
      }
      await loadCombos();
    } catch {
      setStarterError('Network error while adding starter combo.');
    } finally {
      setAddingStarterSlug(null);
    }
  }

  async function handleDelete(combo: UserRoutingPreset) {
    setDeletingId(combo.id);
    try {
      const res = await fetch('/api/combos', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ id: combo.id }),
      });
      if (res.ok) {
        setCombos((prev) => prev.filter((c) => c.id !== combo.id));
      }
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCopyTemplateUrl(combo: UserRoutingPreset) {
    if (typeof window === 'undefined') return;
    const encoded = encodeComboTemplate(combo);
    const shareUrl = `${window.location.origin}/connect?combo=${encodeURIComponent(encoded)}`;
    try {
      await navigator.clipboard?.writeText(shareUrl);
      setCopiedTemplateId(combo.id);
      setTimeout(() => setCopiedTemplateId(null), 1800);
    } catch {
      // Ignore clipboard errors
    }
  }

  const combosBySlug = React.useMemo(
    () => new Map(combos.map((c) => [c.slug, c])),
    [combos],
  );

  return (
    <div className="space-y-5">
      {/* 1-Click Starter Combos (Single Border + Hairline Dividers) */}
      <section className="overflow-hidden rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <div className="border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-foreground">
                {t.keys.starterCombosTitle}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t.keys.starterCombosSub}
              </p>
            </div>
            <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
              {STARTER_COMBO_TEMPLATES.length} presets
            </span>
          </div>
          {starterError && (
            <div className="mt-2 rounded-lg border border-failed-border bg-failed-bg px-3 py-1.5 text-[11px] text-failed">
              {starterError}
            </div>
          )}
        </div>

        <div className="grid divide-y divide-border md:grid-cols-3 md:divide-x md:divide-y-0">
          {STARTER_COMBO_TEMPLATES.map((template) => {
            const existing = combosBySlug.get(template.slug);
            const fullSlug = `${COMBO_MODEL_PREFIX}${template.slug}`;
            const chain = formatStarterChainPreview(template.steps);
            const adding = addingStarterSlug === template.slug;
            const atLimit = !existing && combos.length >= MAX_USER_ROUTING_PRESETS;

            return (
              <div key={template.slug} className="flex flex-col justify-between gap-3 p-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-foreground">{template.name}</span>
                    {template.zdrOnly && (
                      <Badge variant="verified" className="font-mono text-[9.5px]">
                        {t.common.zdrOnly}
                      </Badge>
                    )}
                  </div>
                  <div>
                    <code
                      dir="ltr"
                      className="inline-block rounded bg-inset px-1.5 py-0.5 font-mono text-[10.5px] text-verified"
                    >
                      {fullSlug}
                    </code>
                  </div>
                  <p
                    dir="ltr"
                    title={chain.full}
                    className="font-mono text-[10px] leading-relaxed text-muted-foreground"
                  >
                    {chain.compact}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                  {existing ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-verified">
                        <Check className="size-3 shrink-0" />
                        <span>{t.keys.savedCheck.replace(/\s*✓$/, '')}</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <CopyButton
                          value={fullSlug}
                          label={t.common.copy}
                          copiedLabel={t.common.copied}
                        />
                        <button
                          type="button"
                          onClick={() => openEditEditor(existing)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border bg-inset px-2 text-[10.5px] font-medium text-foreground hover:border-border-strong instrument-press"
                        >
                          <Pencil className="size-3" />
                          <span>{t.keys.edit}</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={adding || atLimit}
                      onClick={() => void handleAddStarterCombo(template)}
                      className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                    >
                      {adding ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <Plus className="size-3.5" />
                      )}
                      <span>{t.keys.addCombo}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Custom Combos Section */}
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="size-3.5 text-verified" />
            <h2 className="text-xs font-semibold text-foreground">
              {t.keys.customCombos} ({combos.length}/{MAX_USER_ROUTING_PRESETS})
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{t.keys.customCombosSub}</p>
        </div>

        <button
          type="button"
          onClick={openNewEditor}
          disabled={combos.length >= MAX_USER_ROUTING_PRESETS && !editorOpen}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
        >
          <Plus className="size-3.5" />
          <span>{t.keys.newCombo}</span>
        </button>
      </div>

      {/* Inline Editor Drawer */}
      {editorOpen && (
        <form
          onSubmit={handleSave}
          className="space-y-3 rounded-xl border border-border-strong bg-inset p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {editingId ? (
                <span dir="ltr" className="font-mono">
                  {COMBO_MODEL_PREFIX}
                  {slug}
                </span>
              ) : (
                t.keys.comboCreateTitle
              )}
            </span>
            <button
              type="button"
              onClick={closeEditor}
              aria-label={t.common.close}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] text-muted-foreground">{t.keys.comboDisplayName}</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  if (!editingId && !slugManuallyEditedRef.current) {
                    setSlug(slugifyComboName(val));
                  }
                }}
                placeholder="Coding ZDR Chain"
                className="h-9 rounded-lg border border-border bg-surface-solid px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] text-muted-foreground">
                {t.keys.comboSlug} (<code dir="ltr">{COMBO_MODEL_PREFIX}&lt;slug&gt;</code>)
              </span>
              <input
                type="text"
                required
                dir="ltr"
                value={slug}
                onChange={(e) => {
                  const cleaned = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
                  slugManuallyEditedRef.current = cleaned.length > 0;
                  setSlug(cleaned);
                }}
                placeholder="coding-zdr"
                className="h-9 rounded-lg border border-border bg-surface-solid px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50"
              />
              {name.trim().length > 0 && !slug.trim() && (
                <span className="text-[10.5px] text-degraded">{t.keys.comboNonAsciiHint}</span>
              )}
            </label>
          </div>

          {/* Ordered Fallback Steps */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>
                {t.keys.comboOrderedSteps} ({steps.length}/{MAX_COMBO_STEPS})
              </span>
              <button
                type="button"
                onClick={addStep}
                disabled={steps.length >= MAX_COMBO_STEPS}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-foreground hover:underline disabled:opacity-40"
              >
                <Plus className="size-3" />
                {t.keys.comboAddStep}
              </button>
            </div>

            <div className="space-y-1.5">
              {steps.map((step, idx) => {
                const modelObj = ALL_MODELS.find((m) => m.id === step.modelId);
                return (
                  <div
                    key={`${idx}-${step.modelId}`}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface p-2"
                  >
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-inset font-mono text-[10px] font-semibold text-muted-foreground">
                      {idx + 1}
                    </span>
                    <select
                      dir="ltr"
                      aria-label={`Step ${idx + 1} model`}
                      value={step.modelId}
                      onChange={(e) => updateStepModel(idx, e.target.value)}
                      className="h-8 min-w-44 flex-1 rounded-md border border-border bg-surface-solid px-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
                    >
                      {ALL_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.id})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Step ${idx + 1} optional provider override`}
                      value={step.provider ?? ''}
                      onChange={(e) => updateStepProvider(idx, e.target.value)}
                      className="h-8 w-36 rounded-md border border-border bg-surface-solid px-2 font-mono text-[11px] text-foreground focus:border-border-strong focus:outline-none"
                    >
                      <option value="">{t.keys.comboAutoProvider}</option>
                      {(modelObj?.routes ?? []).map((r) => (
                        <option key={r.provider} value={r.provider}>
                          {formatProviderShort(r.provider)}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        aria-label={`Move step ${idx + 1} up`}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ArrowUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === steps.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        aria-label={`Move step ${idx + 1} down`}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ArrowDown className="size-3" />
                      </button>
                      <button
                        type="button"
                        disabled={steps.length <= 1}
                        onClick={() => removeStep(idx)}
                        aria-label={`Remove step ${idx + 1}`}
                        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-border text-muted-foreground hover:text-failed disabled:opacity-35"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-foreground">
              <Shield className="size-3.5 text-verified" />
              <span>{t.keys.comboEnforceZdr}</span>
            </span>
            <input
              type="checkbox"
              checked={zdrOnly}
              onChange={(e) => setZdrOnly(e.target.checked)}
              className="size-3.5 accent-emerald-500"
            />
          </label>

          {error && (
            <div className="rounded-lg border border-failed-border bg-failed-bg px-3 py-2 text-[11px] text-failed">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeEditor}
              className="h-8 cursor-pointer rounded-lg border border-border px-3 text-xs text-muted-foreground hover:text-foreground"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving && <Loader2 className="size-3 animate-spin" />}
              <span>{t.common.save}</span>
            </button>
          </div>
        </form>
      )}

      {/* Existing Combos List */}
      {loading && combos.length === 0 ? (
        <div className="rounded-xl border border-border bg-inset px-4 py-5 text-center text-xs text-muted-foreground">
          {t.common.loading}
        </div>
      ) : combos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-inset px-4 py-5 text-center text-xs text-muted-foreground">
          {t.keys.comboNoCombos}
        </div>
      ) : (
        <div className="space-y-2.5">
          {combos.map((combo) => {
            const comboModelSlug = `${COMBO_MODEL_PREFIX}${combo.slug}`;
            const copied = copiedTemplateId === combo.id;
            return (
              <div
                key={combo.id}
                className="flex flex-col gap-2.5 rounded-xl border border-border bg-inset p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground">{combo.name}</span>
                    <code
                      dir="ltr"
                      className="rounded border border-border bg-surface-solid px-1.5 py-0.5 font-mono text-[10.5px] text-verified"
                    >
                      {comboModelSlug}
                    </code>
                    {combo.zdrOnly && (
                      <Badge variant="verified" className="font-mono text-[9.5px]">
                        {t.common.zdrOnly}
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyButton
                      value={comboModelSlug}
                      label={t.keys.comboCopySlug}
                      copiedLabel={t.common.copied}
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyTemplateUrl(combo)}
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[10.5px] font-medium instrument-press',
                        copied
                          ? 'border-verified-border bg-verified-bg text-verified'
                          : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {copied ? <Check className="size-3" /> : <Link2 className="size-3" />}
                      <span>{copied ? t.common.copied : t.keys.comboShareUrl}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditEditor(combo)}
                      aria-label={`Edit ${combo.name}`}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground"
                    >
                      <Pencil className="size-3" />
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === combo.id}
                      onClick={() => void handleDelete(combo)}
                      aria-label={`Delete ${combo.name}`}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-failed-border bg-failed-bg text-failed hover:opacity-90 disabled:opacity-45"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>

                <div dir="ltr" className="flex flex-wrap items-center gap-1 font-mono text-[10px]">
                  {combo.steps.map((step, i) => (
                    <React.Fragment key={`${combo.id}-${i}-${step.modelId}`}>
                      {i > 0 && <span className="text-muted-foreground">→</span>}
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                        {i + 1}. {step.modelId}
                        {step.provider ? ` (${formatProviderShort(step.provider)})` : ''}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </section>
    </div>
  );
}
