// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { Accordion } from '../animated-panels';
import * as React from 'react';
import { Bell, Check, ChevronDown, Loader2, Plus, Radio, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ObsConfigItem {
  readonly id: string;
  readonly name: string;
  readonly targetType: string;
  readonly enabled: boolean;
  readonly endpointHint: string;
  readonly hasSecret: boolean;
  readonly events: readonly string[];
}

const TARGET_OPTIONS = [
  { id: 'otlp', label: 'OTLP / HTTP', placeholder: 'https://otlp.example.com/v1/traces' },
  {
    id: 'langfuse',
    label: 'Langfuse',
    placeholder: 'https://cloud.langfuse.com/api/public/ingestion',
  },
  { id: 'posthog', label: 'PostHog', placeholder: 'https://us.i.posthog.com/capture/' },
  { id: 'helicone', label: 'Helicone', placeholder: 'https://api.helicone.ai/v1/log' },
  { id: 'sentry', label: 'Sentry', placeholder: 'https://ingest.sentry.io/api/...' },
  { id: 'discord', label: 'Discord Alerts', placeholder: 'https://discord.com/api/webhooks/...' },
  { id: 'webhook', label: 'Signed Webhook', placeholder: 'https://hooks.example.com/wireseal' },
] as const;

const EVENT_OPTIONS = [
  { id: 'trace', label: 'Traces' },
  { id: 'silent_swap', label: 'Silent Swap' },
  { id: 'tool_blocked', label: 'Tool Blocked' },
  { id: 'quota_exhausted', label: '402/429 Exhausted' },
  { id: 'credential_expiring', label: 'Expiring OAuth' },
] as const;

export function ObservabilityPanel({
  signedIn,
  authHeaders,
}: {
  readonly signedIn: boolean;
  readonly authHeaders?: () => HeadersInit;
}) {
  const [open, setOpen] = React.useState(false);
  const [configs, setConfigs] = React.useState<ObsConfigItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [openAdd, setOpenAdd] = React.useState(false);
  const [targetType, setTargetType] = React.useState<string>('langfuse');
  const [name, setName] = React.useState('');
  const [endpointUrl, setEndpointUrl] = React.useState('');
  const [secret, setSecret] = React.useState('');
  const [events, setEvents] = React.useState<string[]>([
    'trace',
    'silent_swap',
    'tool_blocked',
    'quota_exhausted',
  ]);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);

  const userToggledRef = React.useRef(false);
  const authHeadersRef = React.useRef(authHeaders);
  React.useEffect(() => {
    authHeadersRef.current = authHeaders;
  }, [authHeaders]);

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!signedIn) return;
      setLoading(true);
      try {
        const res = await fetch('/api/observability', {
          cache: 'no-store',
          headers: authHeadersRef.current ? authHeadersRef.current() : undefined,
          signal,
        });
        if (res.ok) {
          const json = (await res.json()) as { configs?: ObsConfigItem[] };
          const nextConfigs = json.configs ?? [];
          setConfigs(nextConfigs);
          if (nextConfigs.length > 0 && !userToggledRef.current) {
            setOpen(true);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [signedIn],
  );

  React.useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/observability', {
          cache: 'no-store',
          headers: authHeadersRef.current ? authHeadersRef.current() : undefined,
          signal,
        });
        if (res.ok) {
          const json = (await res.json()) as { configs?: ObsConfigItem[] };
          const nextConfigs = json.configs ?? [];
          if (!signal.aborted) {
            setConfigs(nextConfigs);
            if (nextConfigs.length > 0 && !userToggledRef.current) {
              setOpen(true);
            }
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        if (!signal.aborted) {
          setLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [signedIn]);

  if (!signedIn) return null;

  const selectedTarget = TARGET_OPTIONS.find((t) => t.id === targetType) ?? TARGET_OPTIONS[0];

  const toggleEvent = (ev: string) => {
    setEvents((prev) =>
      prev.includes(ev) ? (prev.length > 1 ? prev.filter((x) => x !== ev) : prev) : [...prev, ev],
    );
  };

  const handleTest = async () => {
    if (!endpointUrl.trim()) return;
    setTesting(true);
    setMsg(null);
    try {
      const res = await fetch('/api/observability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeadersRef.current ? authHeadersRef.current() : {}),
        },
        body: JSON.stringify({
          action: 'test',
          targetType,
          endpointUrl: endpointUrl.trim(),
          secret: secret.trim() || undefined,
          events,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; status?: number; error?: string };
      setMsg(
        data.ok
          ? `Ping OK (HTTP ${data.status ?? 200})`
          : (data.error ?? `HTTP ${data.status ?? 'ERR'}`),
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!endpointUrl.trim()) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch('/api/observability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeadersRef.current ? authHeadersRef.current() : {}),
        },
        body: JSON.stringify({
          action: 'create',
          name: name.trim() || selectedTarget.label,
          targetType,
          endpointUrl: endpointUrl.trim(),
          secret: secret.trim() || undefined,
          events,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setMsg(data.error ?? 'Failed to save destination.');
        return;
      }
      setEndpointUrl('');
      setSecret('');
      setName('');
      setOpenAdd(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (item: ObsConfigItem) => {
    await fetch('/api/observability', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(authHeadersRef.current ? authHeadersRef.current() : {}),
      },
      body: JSON.stringify({ id: item.id, enabled: !item.enabled }),
    });
    await load();
  };

  const handleDelete = async (id: string) => {
    await fetch('/api/observability', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...(authHeadersRef.current ? authHeadersRef.current() : {}),
      },
      body: JSON.stringify({ id }),
    });
    await load();
  };

  return (
    <section className="border-t border-border pt-4">
      <button
        type="button"
        aria-controls="trace-open"
        aria-expanded={open}
        onClick={() => {
          userToggledRef.current = true;
          setOpen((prev) => {
            const next = !prev;
            if (next && configs.length === 0) {
              setOpenAdd(true);
            }
            return next;
          });
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-start text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Radio className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
          <span className="font-semibold text-foreground">Trace &amp; Alert Export</span>
          {configs.length > 0 && (
            <span className="rounded-full border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified tabular-nums">
              ({configs.length})
            </span>
          )}
          <span className="hidden font-mono text-[10px] font-normal text-muted-foreground sm:inline">
            OTLP · Langfuse · PostHog · Discord · Webhook
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>

      <Accordion id="trace-open" open={open}>
        <div className="mt-3 rounded-xl border border-border bg-surface/50 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10.5px] text-muted-foreground">
              OTLP · Langfuse · PostHog · Helicone · Sentry · Discord · Webhook
            </span>
            <button
              type="button"
              aria-controls="trace-openAdd"
              aria-expanded={openAdd}
              onClick={() => setOpenAdd((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover"
            >
              <Plus className="size-3" aria-hidden="true" />
              <span>Add</span>
            </button>
          </div>

          <Accordion id="trace-openAdd" open={openAdd}>
            <div className="mt-3 space-y-2.5 border-t border-border pt-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value)}
                  aria-label="Export destination type"
                  className="h-8 rounded-md border border-border bg-surface-solid px-2 text-xs text-foreground"
                >
                  {TARGET_OPTIONS.map((t) => (
                    <option key={t.id} value={t.id} className="bg-background text-foreground">
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Label (optional)"
                  className="h-8 rounded-md border border-border bg-surface-solid px-2.5 text-xs text-foreground"
                />
              </div>

              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder={selectedTarget.placeholder}
                className="h-8 w-full rounded-md border border-border bg-surface-solid px-2.5 font-mono text-xs text-foreground"
              />

              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="Auth token / API key / HMAC secret (encrypted, optional)"
                className="h-8 w-full rounded-md border border-border bg-surface-solid px-2.5 font-mono text-xs text-foreground"
              />

              <div className="flex flex-wrap items-center gap-1.5">
                {EVENT_OPTIONS.map((ev) => {
                  const active = events.includes(ev.id);
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => toggleEvent(ev.id)}
                      className={cn(
                        'cursor-pointer rounded border px-2 py-0.5 text-[11px]',
                        active
                          ? 'border-verified/60 bg-verified/10 text-verified'
                          : 'border-border text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {ev.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">{msg ?? 'Metadata only'}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={testing || !endpointUrl.trim()}
                    onClick={() => void handleTest()}
                    className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-surface-hover disabled:opacity-40"
                  >
                    {testing ? 'Pinging...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    disabled={saving || !endpointUrl.trim()}
                    onClick={() => void handleSave()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-40"
                  >
                    {saving ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Check className="size-3" />
                    )}
                    <span>Save</span>
                  </button>
                </div>
              </div>
            </div>
          </Accordion>

          {loading ? (
            <div className="mt-2.5 text-xs text-muted-foreground">Loading...</div>
          ) : configs.length > 0 ? (
            <div className="mt-3 divide-y divide-border/70 border-t border-border/70">
              {configs.map((cfg) => (
                <div key={cfg.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Bell className="size-3 text-muted-foreground" />
                      <span className="font-medium text-foreground">{cfg.name}</span>
                      <span className="rounded border border-border px-1 font-mono text-[10px] uppercase text-muted-foreground">
                        {cfg.targetType}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {cfg.endpointHint} · {cfg.events.join(', ')}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggle(cfg)}
                      className={cn(
                        'cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px]',
                        cfg.enabled
                          ? 'border-verified/50 text-verified'
                          : 'border-border text-muted-foreground',
                      )}
                    >
                      {cfg.enabled ? 'ON' : 'PAUSED'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(cfg.id)}
                      aria-label="Delete"
                      className="cursor-pointer rounded p-1 text-muted-foreground hover:text-failed"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : !openAdd ? (
            <div className="mt-2.5 text-xs text-muted-foreground">
              No export destinations configured yet.
            </div>
          ) : null}
        </div>
      </Accordion>
    </section>
  );
}
