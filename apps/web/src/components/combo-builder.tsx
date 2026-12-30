'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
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
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { EASE_DRAWER, EASE_OUT, SPRING_CONTROL, fadeMotion } from '@/lib/motion';
import { CopyButton } from './copy-button';
import { cn } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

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

const DEFAULT_MODEL_ID = ALL_MODELS[0]?.id ?? 'google/gemini-helium';

interface EditorStep extends UserRoutingPresetStep {
  readonly _uid: string;
}

export function ComboBuilder({ authHeaders }: ComboBuilderProps) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const searchParams = useSearchParams();
  const comboQueryParam = searchParams.get('combo')?.trim() ?? null;

  const stepUidCounterRef = React.useRef(1);
  const makeEditorStep = React.useCallback((step: UserRoutingPresetStep): EditorStep => {
    const uid = `step-${stepUidCounterRef.current++}`;
    return { ...step, _uid: uid };
  }, []);

  const [combos, setCombos] = React.useState<UserRoutingPreset[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [slug, setSlug] = React.useState('');
  const [name, setName] = React.useState('');
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [steps, setSteps] = React.useState<EditorStep[]>(() => [
    { modelId: DEFAULT_MODEL_ID, _uid: 'step-0' },
  ]);
  const [saving, setSaving] = React.useState(false);
  const [addingStarterSlug, setAddingStarterSlug] = React.useState<string | null>(null);
  const [starterError, setStarterError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { copiedKey: copiedTemplateId, copy } = useClipboardFeedback();
  const slugManuallyEditedRef = React.useRef(false);
  const [hydratedComboParam, setHydratedComboParam] = React.useState<string | null>(null);

  async function loadCombos() {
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
  }

  React.useEffect(() => {
    let cancelled = false;
    void fetch('/api/combos', { headers: authHeaders() })
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { combos?: UserRoutingPreset[] };
        if (!cancelled && Array.isArray(data.combos)) {
          setCombos(data.combos);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authHeaders]);

  // Hydrate `?combo=<base64url>` shared template when arriving from /connect
  if (comboQueryParam && hydratedComboParam !== comboQueryParam) {
    const decoded = decodeComboQueryParam(comboQueryParam);
    setHydratedComboParam(comboQueryParam);
    if (decoded) {
      setEditingId(null);
      setName(decoded.name);
      setSlug(decoded.slug);
      setZdrOnly(decoded.zdrOnly);
      setSteps(decoded.steps.map((s, idx) => ({ ...s, _uid: `combo-${idx}-${s.modelId}` })));
      setError(null);
      setEditorOpen(true);
    }
  }
  React.useEffect(() => {
    if (comboQueryParam && hydratedComboParam === comboQueryParam) {
      slugManuallyEditedRef.current = true;
    }
  }, [comboQueryParam, hydratedComboParam]);

  function openNewEditor() {
    slugManuallyEditedRef.current = false;
    setEditingId(null);
    setSlug('');
    setName('');
    setZdrOnly(false);
    setSteps([
      makeEditorStep({ modelId: 'z-ai/glm-5.3:free' }),
      makeEditorStep({ modelId: 'prime-intellect/intellect-4:free' }),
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
    setSteps(
      combo.steps.length > 0
        ? combo.steps.map((s) => makeEditorStep(s))
        : [makeEditorStep({ modelId: DEFAULT_MODEL_ID })],
    );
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
      prev.map((step, i) => (i === index ? { modelId: nextModelId, _uid: step._uid } : step)),
    );
  }

  function updateStepProvider(index: number, nextProvider: string) {
    setSteps((prev) =>
      prev.map((step, i) =>
        i === index
          ? {
              modelId: step.modelId,
              _uid: step._uid,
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
    setSteps((prev) => [...prev, makeEditorStep({ modelId: nextModel.id })]);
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
          steps: steps.map(({ modelId, provider }) => ({
            modelId,
            ...(provider ? { provider } : {}),
          })),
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
    await copy(shareUrl, combo.id);
  }

  const combosBySlug = React.useMemo(
    () => new Map(combos.map((c) => [c.slug, c])),
    [combos],
  );

  return (
    <div className="space-y-9">
      {/* 1-Click Starter Combos — Borderless Hairline Grid on Canvas */}
      <section className="space-y-4 border-b border-border pb-8">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t.keys.starterCombosTitle}</h2>
          <AnimatePresence initial={false}>
            {starterError && (
              <motion.div
                key={`starter-error-${starterError}`}
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={
                  reduceMotion
                    ? { opacity: 1, transition: { duration: 0.01 } }
                    : { height: 'auto', opacity: 1, transition: { duration: 0.18, ease: EASE_OUT } }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.13, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <div className="mt-2 border-s-2 border-failed ps-3 text-xs text-failed">
                  {starterError}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {STARTER_COMBO_TEMPLATES.map((template, idx) => {
            const existing = combosBySlug.get(template.slug);
            const fullSlug = `${COMBO_MODEL_PREFIX}${template.slug}`;
            const chain = formatStarterChainPreview(template.steps);
            const adding = addingStarterSlug === template.slug;
            const atLimit = !existing && combos.length >= MAX_USER_ROUTING_PRESETS;

            return (
              <div
                key={template.slug}
                className={cn(
                  'flex flex-col justify-between gap-4',
                  idx > 0 && 'lg:border-s lg:border-border lg:ps-6',
                )}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{template.name}</span>
                    {template.zdrOnly && (
                      <span className="font-mono text-[10px] text-verified">{t.common.zdrOnly}</span>
                    )}
                  </div>
                  <code dir="ltr" className="block font-mono text-[11px] text-verified">
                    {fullSlug}
                  </code>
                  <p
                    dir="ltr"
                    title={chain.full}
                    className="font-mono text-[11px] leading-relaxed text-muted-foreground"
                  >
                    {chain.compact}
                  </p>
                </div>

                <div className="pt-1">
                  <div className="min-h-8">
                    <AnimatePresence mode="wait" initial={false}>
                      {existing ? (
                        <motion.div
                          key="starter-saved"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'translateY(4px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'translateY(0px)',
                            transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : {
                                  opacity: 0,
                                  transform: 'translateY(3px)',
                                  transition: { duration: 0.1, ease: EASE_OUT },
                                }
                          }
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-verified">
                            <Check className="size-3.5 shrink-0" />
                            <span>{t.keys.savedCheck.replace(/\s*✓$/, '')}</span>
                          </span>
                          <div className="flex items-center gap-3 text-xs">
                            <CopyButton
                              value={fullSlug}
                              label={t.common.copy}
                              copiedLabel={t.common.copied}
                            />
                            <button
                              type="button"
                              onClick={() => openEditEditor(existing)}
                              className="cursor-pointer font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                            >
                              {t.keys.edit}
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="starter-add"
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, transform: 'translateY(4px)' }
                          }
                          animate={{
                            opacity: 1,
                            transform: 'translateY(0px)',
                            transition: { duration: reduceMotion ? 0.01 : 0.16, ease: EASE_OUT },
                          }}
                          exit={
                            reduceMotion
                              ? { opacity: 0, transition: { duration: 0.01 } }
                              : {
                                  opacity: 0,
                                  transform: 'translateY(3px)',
                                  transition: { duration: 0.1, ease: EASE_OUT },
                                }
                          }
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            disabled={adding || atLimit}
                            onClick={() => void handleAddStarterCombo(template)}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                          >
                            {adding ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <Plus className="size-3.5" />
                            )}
                            <span>{t.keys.addCombo}</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Custom Combos Section — Direct on Canvas */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitBranch className="size-4 text-verified" />
            <h2 className="text-sm font-semibold text-foreground">
              {t.keys.customCombos}{' '}
              <span className="font-mono font-normal text-muted-foreground">
                ({combos.length}/{MAX_USER_ROUTING_PRESETS})
              </span>
            </h2>
          </div>

          <button
            type="button"
            onClick={openNewEditor}
            disabled={combos.length >= MAX_USER_ROUTING_PRESETS && !editorOpen}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
          >
            <Plus className="size-3.5" />
            <span>{t.keys.newCombo}</span>
          </button>
        </div>

        {/* Expandable Inline Combo Editor Drawer */}
        <AnimatePresence initial={false}>
          {editorOpen && (
            <motion.div
              key={editingId ? `edit-${editingId}` : 'new-combo-drawer'}
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : { height: 0, opacity: 0, transform: 'translateY(-4px)' }
              }
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.01 } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transform: 'translateY(0px)',
                      transition: { duration: 0.22, ease: EASE_DRAWER },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      height: 0,
                      opacity: 0,
                      transform: 'translateY(-4px)',
                      transition: { duration: 0.16, ease: EASE_OUT },
                    }
              }
              className="overflow-hidden"
            >
              <form onSubmit={handleSave} className="space-y-4 border-y border-border py-5">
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
                    className="inline-flex size-6 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-muted-foreground">{t.keys.comboDisplayName}</span>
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
                      placeholder="Coding Backup Chain"
                      className="h-9 border-b border-border bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-muted-foreground">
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
                      placeholder="coding-chain"
                      className="h-9 border-b border-border bg-transparent px-1 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                    {name.trim().length > 0 && !slug.trim() && (
                      <span className="text-[11px] text-degraded">{t.keys.comboNonAsciiHint}</span>
                    )}
                  </label>
                </div>

                {/* Ordered Fallback Steps */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {t.keys.comboOrderedSteps} ({steps.length}/{MAX_COMBO_STEPS})
                    </span>
                    <button
                      type="button"
                      onClick={addStep}
                      disabled={steps.length >= MAX_COMBO_STEPS}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium text-foreground hover:underline disabled:opacity-40 instrument-press"
                    >
                      <Plus className="size-3" />
                      {t.keys.comboAddStep}
                    </button>
                  </div>

                  <div className="divide-y divide-border/70">
                    <AnimatePresence initial={false}>
                      {steps.map((step, idx) => {
                        const modelObj = ALL_MODELS.find((m) => m.id === step.modelId);
                        return (
                          <motion.div
                            key={step._uid}
                            layout={reduceMotion ? false : 'position'}
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0, transform: 'translateY(-4px)' }
                            }
                            animate={
                              reduceMotion
                                ? { opacity: 1, transition: { duration: 0.01 } }
                                : {
                                    height: 'auto',
                                    opacity: 1,
                                    transform: 'translateY(0px)',
                                    transition: {
                                      duration: 0.18,
                                      ease: EASE_OUT,
                                      layout: SPRING_CONTROL,
                                    },
                                  }
                            }
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.01 } }
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transform: 'translateY(-4px)',
                                    transition: { duration: 0.13, ease: EASE_OUT },
                                  }
                            }
                            className="overflow-hidden"
                          >
                            <div className="flex flex-wrap items-center gap-2.5 py-2">
                              <span className="w-5 font-mono text-xs text-muted-foreground">
                                {idx + 1}.
                              </span>
                              <select
                                dir="ltr"
                                aria-label={`Step ${idx + 1} model`}
                                value={step.modelId}
                                onChange={(e) => updateStepModel(idx, e.target.value)}
                                className="h-8 min-w-44 flex-1 border-b border-border bg-background px-1 text-xs text-foreground focus:border-foreground focus:outline-none"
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
                                className="h-8 w-36 border-b border-border bg-background px-1 font-mono text-[11px] text-foreground focus:border-foreground focus:outline-none"
                              >
                                <option value="">{t.keys.comboAutoProvider}</option>
                                {(modelObj?.routes ?? []).map((r) => (
                                  <option key={r.provider} value={r.provider}>
                                    {formatProviderShort(r.provider)}{' '}
                                    {r.privacyPolicy === 'zdr'
                                      ? '(ZDR)'
                                      : r.privacyPolicy === 'upstream-logs-no-train'
                                        ? '(Logs · No Train)'
                                        : '(Non-ZDR)'}
                                  </option>
                                ))}
                              </select>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveStep(idx, -1)}
                                  aria-label={`Move step ${idx + 1} up`}
                                  className="inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30 instrument-press"
                                >
                                  <ArrowUp className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === steps.length - 1}
                                  onClick={() => moveStep(idx, 1)}
                                  aria-label={`Move step ${idx + 1} down`}
                                  className="inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30 instrument-press"
                                >
                                  <ArrowDown className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={steps.length <= 1}
                                  onClick={() => removeStep(idx)}
                                  aria-label={`Remove step ${idx + 1}`}
                                  className="inline-flex size-7 cursor-pointer items-center justify-center text-muted-foreground hover:text-failed disabled:opacity-30 instrument-press"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={zdrOnly}
                    onChange={(e) => setZdrOnly(e.target.checked)}
                    className="size-3.5 accent-emerald-500"
                  />
                  <Shield className="size-3.5 text-verified" />
                  <span>{t.keys.comboEnforceZdr}</span>
                </label>

                <AnimatePresence initial={false}>
                  {error && (
                    <motion.div
                      key={`combo-form-error-${error}`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.01 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.18, ease: EASE_OUT },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.13, ease: EASE_OUT },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <div className="border-s-2 border-failed ps-3 text-xs text-failed">
                        {error}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeEditor}
                    className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 instrument-press"
                  >
                    {saving && <Loader2 className="size-3 animate-spin" />}
                    <span>{t.common.save}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Existing Combos List — Clean Hairline Rows */}
        <div className="divide-y divide-border border-t border-border">
          <AnimatePresence initial={false}>
            {combos.length === 0 && (
              <motion.div
                key="empty"
                {...fadeMotion(reduceMotion)}
                className="py-8 text-center text-xs text-muted-foreground"
              >
                {loading ? t.common.loading : t.keys.comboNoCombos}
              </motion.div>
            )}
            {combos.map((combo) => {
              const comboModelSlug = `${COMBO_MODEL_PREFIX}${combo.slug}`;
              const copied = copiedTemplateId === combo.id;
              return (
                <motion.div
                  key={combo.id}
                  initial={
                    reduceMotion
                      ? { opacity: 0 }
                      : { height: 0, opacity: 0, transform: 'translateY(5px)' }
                  }
                  animate={
                    reduceMotion
                      ? { opacity: 1, transition: { duration: 0.01 } }
                      : {
                          height: 'auto',
                          opacity: 1,
                          transform: 'translateY(0px)',
                          transition: { duration: 0.2, ease: EASE_OUT },
                        }
                  }
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.01 } }
                      : {
                          height: 0,
                          opacity: 0,
                          transform: 'translateY(-4px)',
                          transition: { duration: 0.14, ease: EASE_OUT },
                        }
                  }
                  className="overflow-hidden"
                >
                  <div className="flex flex-col gap-2 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold text-foreground">{combo.name}</span>
                        <code dir="ltr" className="font-mono text-xs text-verified">
                          {comboModelSlug}
                        </code>
                        {combo.zdrOnly && (
                          <span className="font-mono text-[10.5px] text-verified">
                            {t.common.zdrOnly}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <CopyButton
                          value={comboModelSlug}
                          label={t.keys.comboCopySlug}
                          copiedLabel={t.common.copied}
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyTemplateUrl(combo)}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1 font-medium instrument-press',
                            copied
                              ? 'text-verified'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {copied ? <Check className="size-3" /> : <Link2 className="size-3" />}
                          <span>{copied ? t.common.copied : t.keys.comboShareUrl}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditEditor(combo)}
                          aria-label={`Edit ${combo.name}`}
                          className="cursor-pointer text-muted-foreground hover:text-foreground"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === combo.id}
                          onClick={() => void handleDelete(combo)}
                          aria-label={`Delete ${combo.name}`}
                          className="cursor-pointer text-muted-foreground hover:text-failed disabled:opacity-45"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    <div
                      dir="ltr"
                      className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
                    >
                      {combo.steps.map((step, i) => (
                        <React.Fragment key={`${combo.id}-${i}-${step.modelId}`}>
                          {i > 0 && <span>→</span>}
                          <span className="text-secondary-foreground">
                            {step.modelId}
                            {step.provider ? ` (${formatProviderShort(step.provider)})` : ''}
                          </span>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </section>
    </div>
  );
}
