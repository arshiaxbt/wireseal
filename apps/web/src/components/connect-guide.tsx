'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import { useWireseal } from './app-providers';
import { CopyButton } from './copy-button';
import { cn, formatProviderName, getPublicApiBaseUrl } from '@/lib/utils';

type ConnectLang = 'python' | 'javascript' | 'cursor' | 'claude' | 'curl';

const LANG_TABS: readonly { readonly id: ConnectLang; readonly label: string }[] = [
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'cursor', label: 'Cursor / IDE' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'curl', label: 'cURL' },
];

function buildCodeSnippet(
  lang: ConnectLang,
  modelId: string,
  apiBase: string,
  isByok: boolean,
): string {
  const key = 'wsl_live_YOUR_API_KEY';
  switch (lang) {
    case 'python':
      return `from openai import OpenAI

client = OpenAI(
    base_url="${apiBase}/v1",
    api_key="${key}",${
      isByok
        ? `\n    default_headers={"X-Provider-Key": "YOUR_FREE_BYOK_KEY"},  # or save once in /keys`
        : ''
    }
)

response = client.chat.completions.create(
    model="${modelId}",
    messages=[{"role": "user", "content": "Verify this response."}],
)
print(response.choices[0].message.content)`;

    case 'javascript':
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${apiBase}/v1",
  apiKey: "${key}",${
    isByok
      ? `\n  defaultHeaders: { "X-Provider-Key": process.env.UPSTREAM_FREE_KEY }, // or save once in /keys`
      : ''
  }
});

const response = await client.chat.completions.create({
  model: "${modelId}",
  messages: [{ role: "user", content: "Verify this response." }],
});
console.log(response.choices[0]?.message.content);`;

    case 'cursor':
      return `# Cursor / Cline / Roo Code (OpenAI-Compatible Provider)
Override OpenAI Base URL:  ${apiBase}/v1
API Key:                   ${key}
Model ID:                  ${modelId}${
        isByok
          ? `\n\n# Note: Store your free BYOK key once in Wireseal /keys vault (AES-256-GCM)`
          : ''
      }`;

    case 'claude':
      return `# Claude Code & Anthropic Messages API (/v1/messages)
export ANTHROPIC_BASE_URL="${apiBase}"
export ANTHROPIC_AUTH_TOKEN="${key}"
claude --model "${modelId}"`;

    case 'curl':
      return `curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${key}" \\${
    isByok ? `\n  -H "X-Provider-Key: $UPSTREAM_FREE_KEY" \\` : ''
  }
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "messages": [{"role": "user", "content": "Hello from Wireseal"}]
  }'`;
  }
}

export function ConnectGuide() {
  const searchParams = useSearchParams();
  const { directory, openKeyModal } = useWireseal();

  const initialModelParam = searchParams.get('model')?.trim();
  const defaultModelId = React.useMemo(() => {
    if (initialModelParam) {
      const matched = directory.models.find((m) => m.model.id === initialModelParam);
      if (matched) return matched.model.id;
      const matchedAlias = directory.aliases.find((a) => a.id === initialModelParam);
      if (matchedAlias) return matchedAlias.id;
    }
    return directory.models[0]?.model.id ?? 'prime-intellect/intellect-4:free';
  }, [directory.aliases, directory.models, initialModelParam]);

  const [selectedModelId, setSelectedModelId] = React.useState<string>(defaultModelId);
  const [lang, setLang] = React.useState<ConnectLang>('python');

  React.useEffect(() => {
    if (initialModelParam) {
      setSelectedModelId(defaultModelId);
    }
  }, [defaultModelId, initialModelParam]);

  // Measured spring-sliding tab pill
  const tabWrapRef = React.useRef<HTMLDivElement | null>(null);
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 4,
    width: 60,
    ready: false,
  });

  const measureTab = React.useCallback(() => {
    const btn = tabRefs.current[lang];
    if (!btn) return;
    setPill({ left: btn.offsetLeft, width: btn.offsetWidth, ready: true });
  }, [lang]);

  React.useLayoutEffect(() => {
    measureTab();
  }, [measureTab]);

  React.useEffect(() => {
    const wrap = tabWrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureTab());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [measureTab]);

  const selectedEntry = directory.models.find((m) => m.model.id === selectedModelId);
  const apiBase = getPublicApiBaseUrl();
  const isByok = selectedEntry?.model.accessMode === 'free-byok';
  const snippet = buildCodeSnippet(lang, selectedModelId, apiBase, Boolean(isByok));

  return (
    <div className="panel-enter mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Connect Guide
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Drop-in OpenAI &amp; Anthropic setup for{' '}
            <span className="font-medium text-foreground">
              {selectedEntry?.model.name ?? selectedModelId}
            </span>
            .
          </p>
        </div>

        <button
          type="button"
          onClick={() => openKeyModal(selectedEntry?.model.id)}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
        >
          <KeyRound className="size-3.5" />
          Get Free Key
        </button>
      </header>

      {/* Model Selector + Base URL Copy */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl">
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Target Model or Alias
          </span>
          <select
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
            className="h-9 rounded-xl border border-border bg-inset px-3 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
          >
            <optgroup label="1-Click OpenRouter Free (8)">
              {directory.eliteModels.map((entry) => (
                <option key={entry.model.id} value={entry.model.id}>
                  {entry.model.name} — {entry.model.id}
                </option>
              ))}
            </optgroup>
            <optgroup label="Free BYOK Superchargers (4)">
              {directory.optionalByokModels.map((entry) => (
                <option key={entry.model.id} value={entry.model.id}>
                  {entry.model.name} — {entry.model.id}
                </option>
              ))}
            </optgroup>
            <optgroup label="Semantic Aliases">
              {directory.aliases.map((alias) => (
                <option key={alias.id} value={alias.id}>
                  {alias.id} → {alias.targetModelId}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-border bg-surface p-4 backdrop-blur-xl">
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Gateway Base URL
          </span>
          <div className="flex h-9 items-center justify-between gap-2 rounded-xl border border-border bg-inset px-3">
            <code dir="ltr" className="truncate font-mono text-xs text-foreground">
              {apiBase}/v1
            </code>
            <CopyButton value={`${apiBase}/v1`} label="Copy" copiedLabel="Copied" />
          </div>
        </div>
      </div>

      {/* Language / Client Switcher + Code Card */}
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            ref={tabWrapRef}
            role="tablist"
            aria-label="Client language or IDE"
            className="relative inline-flex flex-wrap items-center rounded-xl border border-border bg-inset p-1"
          >
            <div
              aria-hidden="true"
              className={cn(
                'slide-pill pointer-events-none absolute bottom-1 top-1 left-0 rounded-lg bg-primary',
                !pill.ready && 'opacity-0',
              )}
              style={{
                width: `${pill.width}px`,
                transform: `translateX(${pill.left}px)`,
              }}
            />
            {LANG_TABS.map((tab) => {
              const active = lang === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setLang(tab.id)}
                  className={cn(
                    'relative z-10 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                    active
                      ? 'font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <CopyButton
            value={snippet}
            label="Copy Code"
            copiedLabel="Copied"
            className="bg-primary text-primary-foreground border-transparent hover:opacity-90"
          />
        </div>

        <pre
          dir="ltr"
          className="overflow-x-auto rounded-xl border border-border bg-inset p-4 font-mono text-xs leading-relaxed text-foreground"
        >
          {snippet}
        </pre>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          {isByok && selectedEntry ? (
            <span>
              Free BYOK model: store your{' '}
              <span className="font-medium text-foreground">
                {formatProviderName(selectedEntry.activeProvider)}
              </span>{' '}
              key once in{' '}
              <Link href="/keys" className="text-foreground underline underline-offset-4">
                API Keys
              </Link>{' '}
              or pass <code className="text-foreground">X-Provider-Key</code>.
            </span>
          ) : (
            <span>
              Every response emits <code className="text-foreground">X-Wireseal-Receipt-Id</code>{' '}
              &amp; <code className="text-foreground">X-Wireseal-Model-Served</code>.
            </span>
          )}
          <span className="font-mono text-verified">Zero Silent Swaps</span>
        </div>
      </section>
    </div>
  );
}
