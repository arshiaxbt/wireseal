'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Code2,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  ShieldCheck,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { useWireseal } from './app-providers';
import { useI18n } from '@/lib/i18n/context';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { CopyButton } from './copy-button';
import { Badge } from './ui/badge';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { cn, formatProviderShort, truncateMiddle } from '@/lib/utils';

type WizardClient = 'claude' | 'cursor' | 'cline' | 'openwebui' | 'sdk' | 'curl';

const CLIENT_OPTIONS: readonly {
  readonly id: WizardClient;
  readonly label: string;
  readonly desc: string;
}[] = [
  { id: 'claude', label: 'Claude Code', desc: 'Anthropic /v1/messages + MCP' },
  { id: 'cursor', label: 'Cursor', desc: 'OpenAI Base URL + MCP' },
  { id: 'cline', label: 'Cline / Roo', desc: 'VS Code OpenAI Compatible' },
  { id: 'openwebui', label: 'OpenWebUI', desc: 'Self-hosted chat UI' },
  { id: 'sdk', label: 'Python / JS', desc: 'Official OpenAI SDK' },
  { id: 'curl', label: 'cURL / Any App', desc: 'Direct HTTP / OpenAI-compatible' },
];

interface ConnectedCredSummary {
  readonly provider: string;
  readonly keyLabel: string;
  readonly expiresAt?: string | null;
}

interface HandshakeResult {
  readonly ok: boolean;
  readonly latencyMs?: number;
  readonly modelServed?: string | null;
  readonly upstreamProvider?: string | null;
  readonly receiptId?: string | null;
  readonly receipt?: WiresealReceipt;
  readonly error?: string;
}

function buildWizardSnippet(options: {
  readonly client: WizardClient;
  readonly apiBase: string;
  readonly apiKey: string;
  readonly zdrOnly: boolean;
  readonly showMcp: boolean;
}): string {
  const { client, apiBase, apiKey, zdrOnly, showMcp } = options;
  if (showMcp) {
    return JSON.stringify(
      {
        mcpServers: {
          wireseal: {
            url: `${apiBase}/mcp`,
            headers: {
              Authorization: `Bearer ${apiKey}`,
            },
          },
        },
      },
      null,
      2,
    );
  }

  const model = zdrOnly ? 'wireseal/auto-code:zdr' : 'wireseal/auto-code';
  switch (client) {
    case 'claude':
      return `export ANTHROPIC_BASE_URL="${apiBase}"
export ANTHROPIC_AUTH_TOKEN="${apiKey}"${zdrOnly ? '\nexport WIRESEAL_ZDR_ONLY="true"' : ''}
claude --model "${model}"`;
    case 'cursor':
      return `# Cursor → Settings → Models → OpenAI API Key
Base URL:   ${apiBase}/v1
API Key:    ${apiKey}
Model:      ${model}`;
    case 'cline':
      return `# Cline → API Provider: OpenAI Compatible
Base URL:   ${apiBase}/v1
API Key:    ${apiKey}
Model ID:   ${model}`;
    case 'openwebui':
      return `OPENAI_API_BASE_URL=${apiBase}/v1
OPENAI_API_KEY=${apiKey}
# Model: ${model}`;
    case 'sdk':
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${apiBase}/v1",
  apiKey: "${apiKey}",${zdrOnly ? '\n  defaultHeaders: { "X-Wireseal-Zdr-Only": "true" },' : ''}
});
const res = await client.chat.completions.create({
  model: "${model}",
  messages: [{ role: "user", content: "Hello Wireseal" }],
});`;
    case 'curl':
      return `curl ${apiBase}/v1/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\${zdrOnly ? '\n  -H "X-Wireseal-Zdr-Only: true" \\' : ''}
  -d '{"model":"${model}","messages":[{"role":"user","content":"Hello Wireseal"}]}'`;
  }
}

export function OnboardingWizard() {
  const {
    apiBaseUrl,
    wizardOpen,
    closeWizard,
    zdrOnly: globalZdr,
    setZdrOnly: setGlobalZdr,
    lastMintedKey,
    openProofForModel,
  } = useWireseal();
  const { t, isRtl } = useI18n();
  const reduceMotion = useReducedMotion();
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  useDialogFocusTrap(dialogRef, wizardOpen);

  const [[step, direction], setStepState] = React.useState<readonly [1 | 2 | 3, number]>([1, 1]);
  const goToStep = React.useCallback((next: 1 | 2 | 3) => {
    setStepState(([prev]) => [next, next >= prev ? 1 : -1]);
  }, []);
  const [client, setClient] = React.useState<WizardClient>('claude');
  const [zdrOnly, setZdrOnly] = React.useState<boolean>(globalZdr);
  const [showMcp, setShowMcp] = React.useState(false);

  const [checkingVault, setCheckingVault] = React.useState(false);
  const [isSignedIn, setIsSignedIn] = React.useState(false);
  const [connectedProviders, setConnectedProviders] = React.useState<string[]>([]);

  const [runningHandshake, setRunningHandshake] = React.useState(false);
  const [handshake, setHandshake] = React.useState<HandshakeResult | null>(null);

  React.useEffect(() => {
    if (!wizardOpen) return;
    setZdrOnly(globalZdr);
    setHandshake(null);

    let cancelled = false;
    setCheckingVault(true);
    void fetch('/api/auth/get-session', { credentials: 'same-origin' })
      .then(async (sessionRes) => {
        if (cancelled) return;
        if (!sessionRes.ok) {
          setIsSignedIn(false);
          setConnectedProviders([]);
          return;
        }
        const sessionData = (await sessionRes.json().catch(() => null)) as {
          user?: { id?: string } | null;
        } | null;
        if (cancelled || !sessionData?.user?.id) {
          setIsSignedIn(false);
          setConnectedProviders([]);
          return;
        }
        const res = await fetch('/api/credentials', { credentials: 'same-origin' });
        if (cancelled) return;
        if (res.status === 401) {
          setIsSignedIn(false);
          setConnectedProviders([]);
          return;
        }
        if (res.ok) {
          setIsSignedIn(true);
          const data = (await res.json()) as { credentials?: ConnectedCredSummary[] };
          const now = Date.now();
          const active = Array.from(
            new Set(
              (data.credentials ?? [])
                .filter((c) => !c.expiresAt || Date.parse(c.expiresAt) > now)
                .map((c) => c.provider),
            ),
          );
          setConnectedProviders(active);
        }
      })
      .catch(() => {
        // Ignore silent vault lookup error
      })
      .finally(() => {
        if (!cancelled) setCheckingVault(false);
      });

    return () => {
      cancelled = true;
    };
  }, [wizardOpen, globalZdr]);

  if (!wizardOpen) return null;

  const apiBase = apiBaseUrl;
  const apiKey = lastMintedKey || 'wsl_live_YOUR_API_KEY';
  const initCmd = zdrOnly
    ? `npx --package=wireseal-verify wireseal init --zdr${lastMintedKey ? ` --key ${lastMintedKey}` : ''}`
    : `npx --package=wireseal-verify wireseal init${lastMintedKey ? ` --key ${lastMintedKey}` : ''}`;
  const snippet = buildWizardSnippet({ client, apiBase, apiKey, zdrOnly, showMcp });
  const zdrQuery = zdrOnly ? '?zdr=1' : '';

  async function handleRunHandshake() {
    if (runningHandshake) return;
    setRunningHandshake(true);
    setHandshake(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ping',
          zdrOnly,
          ...(lastMintedKey ? { apiKey: lastMintedKey } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        connected?: boolean;
        latencyMs?: number;
        modelServed?: string | null;
        upstreamProvider?: string | null;
        receiptId?: string | null;
        receipt?: WiresealReceipt;
        error?: string;
      };
      if (!res.ok || !data.connected) {
        setHandshake({
          ok: false,
          error:
            res.status === 401
              ? 'Sign in or connect a free provider in Step 2 first to run a real BYOK handshake.'
              : data.error ?? `Handshake failed (HTTP ${res.status}).`,
        });
        return;
      }
      setHandshake({
        ok: true,
        latencyMs: data.latencyMs,
        modelServed: data.modelServed,
        upstreamProvider: data.upstreamProvider,
        receiptId: data.receiptId,
        receipt: data.receipt,
      });
    } catch {
      setHandshake({
        ok: false,
        error: 'Network error while running verified handshake.',
      });
    } finally {
      setRunningHandshake(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-wizard-title"
    >
      <div onClick={closeWizard} className="fixed inset-0 bg-black/55 backdrop-blur-xs" />

      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="modal-enter relative z-10 max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border-strong bg-background p-6 text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="onboarding-wizard-title" className="text-base font-semibold tracking-tight">
              {t.wizard.title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t.wizard.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={closeWizard}
            aria-label={t.common.close}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Hairline 3-Step Indicator (Spring Sliding Underline) */}
        <LayoutGroup id="wizard-steps">
          <div className="mt-4 grid grid-cols-3 border-b border-border">
            {(
              [
                { n: 1 as const, label: t.wizard.step1Label },
                { n: 2 as const, label: t.wizard.step2Label },
                { n: 3 as const, label: t.wizard.step3Label },
              ] as const
            ).map((item) => {
              const active = step === item.n;
              const done = step > item.n;
              return (
                <button
                  key={item.n}
                  type="button"
                  onClick={() => goToStep(item.n)}
                  className={cn(
                    'relative cursor-pointer pb-2.5 text-start text-xs font-medium transition-colors',
                    active
                      ? 'text-foreground'
                      : done
                        ? 'text-verified hover:text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span className="truncate">{item.label}</span>
                  {active && (
                    <motion.span
                      layoutId="wizard-step-bar"
                      aria-hidden="true"
                      transition={reduceMotion ? { duration: 0 } : SPRING_CONTROL}
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_8px_rgba(16,185,129,0.5)]"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </LayoutGroup>

        {/* Directional Step Body */}
        <div className="relative mt-5 overflow-hidden">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            {step === 1 && (
              <motion.div
                key="wizard-step-1"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: (isRtl ? -1 : 1) * direction * 18, filter: 'blur(2px)' }
                }
                animate={{
                  opacity: 1,
                  x: 0,
                  filter: 'blur(0px)',
                  transition: { duration: reduceMotion ? 0.08 : 0.2, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.06 } }
                    : {
                        opacity: 0,
                        x: (isRtl ? -1 : 1) * direction * -14,
                        filter: 'blur(2px)',
                        transition: { duration: 0.14, ease: EASE_OUT },
                      }
                }
                className="space-y-3"
              >
                <h3 className="text-xs font-semibold text-foreground">{t.wizard.pickClientTitle}</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CLIENT_OPTIONS.map((opt) => {
                    const selected = client === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setClient(opt.id)}
                        className={cn(
                          'flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-start transition-colors instrument-press',
                          selected
                            ? 'border-verified-border bg-verified-bg text-foreground'
                            : 'border-border bg-inset text-muted-foreground hover:border-border-strong hover:text-foreground',
                        )}
                      >
                        <span className="flex items-center justify-between text-xs font-semibold text-foreground">
                          <span>{opt.label}</span>
                          {selected && <CheckCircle2 className="size-3.5 text-verified" />}
                        </span>
                        <span className="text-[11px] text-muted-foreground">{opt.desc}</span>
                      </button>
                    );
                  })}
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-inset px-3.5 py-2.5 text-xs">
                  <span className="flex items-center gap-2 text-foreground">
                    <Shield className="size-3.5 shrink-0 text-verified" />
                    <span>{t.wizard.enforceZdrLabel}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={zdrOnly}
                    onChange={(e) => {
                      setZdrOnly(e.target.checked);
                      setGlobalZdr(e.target.checked);
                    }}
                    className="size-4 accent-emerald-500"
                  />
                </label>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="wizard-step-2"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: (isRtl ? -1 : 1) * direction * 18, filter: 'blur(2px)' }
                }
                animate={{
                  opacity: 1,
                  x: 0,
                  filter: 'blur(0px)',
                  transition: { duration: reduceMotion ? 0.08 : 0.2, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.06 } }
                    : {
                        opacity: 0,
                        x: (isRtl ? -1 : 1) * direction * -14,
                        filter: 'blur(2px)',
                        transition: { duration: 0.14, ease: EASE_OUT },
                      }
                }
                className="space-y-3"
              >
                <h3 className="text-xs font-semibold text-foreground">
                  {t.wizard.connectProviderTitle}
                </h3>

                {checkingVault ? (
                  <div className="flex items-center gap-2 rounded-xl border border-border bg-inset px-3.5 py-3 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>{t.common.loading}</span>
                  </div>
                ) : connectedProviders.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-verified-border bg-verified-bg px-3.5 py-3 text-xs text-verified">
                    <span className="flex items-center gap-2 font-medium">
                      <CheckCircle2 className="size-4 shrink-0" />
                      <span>
                        {t.wizard.alreadyConnected}:{' '}
                        {connectedProviders.map(formatProviderShort).join(' · ')}
                      </span>
                    </span>
                    <Badge variant="verified">Ready</Badge>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <a
                    href={`/api/oauth/openrouter/start${zdrQuery}`}
                    className="cta-glint flex w-full items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-start text-primary-foreground hover:opacity-90 instrument-press"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <Zap className="size-3.5 shrink-0" />
                        <span>{t.wizard.oneClickOpenRouter}</span>
                      </div>
                      <p dir="ltr" className="mt-0.5 truncate text-[11px] opacity-80">
                        GLM-5.3, Nemotron 550B, INTELLECT-4, Gemma 4 · $0 Budget · Resets 00:00 UTC
                      </p>
                    </div>
                    <ArrowRight className="size-4 shrink-0" />
                  </a>

                  <div className="grid gap-1.5 sm:grid-cols-3">
                    {(
                      [
                        {
                          id: 'kilo-gateway',
                          name: 'Kilo Gateway',
                          meta: 'OAuth 2.1 · 18+ Free',
                          href: `/api/oauth/kilo/start${zdrQuery}`,
                        },
                        {
                          id: 'bazaarlink',
                          name: 'BazaarLink',
                          meta: 'PKCE · 60 Units/d',
                          href: `/api/oauth/bazaarlink/start${zdrQuery}`,
                        },
                        {
                          id: 'orcarouter',
                          name: 'OrcaRouter',
                          meta: 'PKCE · 50 RPD',
                          href: `/api/oauth/orcarouter/start${zdrQuery}`,
                        },
                      ] as const
                    ).map((opt) => (
                      <a
                        key={opt.id}
                        href={opt.href}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface px-3 py-2 text-start transition-colors hover:border-verified/60 hover:bg-surface-hover instrument-press"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[11.5px] font-semibold text-foreground">
                            <Zap className="size-3 shrink-0 text-verified" />
                            <span className="truncate">{opt.name}</span>
                          </div>
                          <div dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
                            {opt.meta}
                          </div>
                        </div>
                        <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                      </a>
                    ))}
                  </div>

                  <Link
                    href="/keys"
                    onClick={closeWizard}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border-strong bg-inset px-4 py-3 text-start text-xs text-foreground hover:bg-surface-hover instrument-press"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <KeyRound className="size-3.5 shrink-0 text-verified" />
                      <span>{t.wizard.addByokInKeys}</span>
                    </span>
                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </Link>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="wizard-step-3"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: (isRtl ? -1 : 1) * direction * 18, filter: 'blur(2px)' }
                }
                animate={{
                  opacity: 1,
                  x: 0,
                  filter: 'blur(0px)',
                  transition: { duration: reduceMotion ? 0.08 : 0.2, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.06 } }
                    : {
                        opacity: 0,
                        x: (isRtl ? -1 : 1) * direction * -14,
                        filter: 'blur(2px)',
                        transition: { duration: 0.14, ease: EASE_OUT },
                      }
                }
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">{t.wizard.snippetTitle}</h3>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-inset p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setShowMcp(false)}
                      className={cn(
                        'cursor-pointer rounded-md px-2 py-0.5 font-medium',
                        !showMcp ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      <Code2 className="me-1 inline size-3" />
                      Client
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMcp(true)}
                      className={cn(
                        'cursor-pointer rounded-md px-2 py-0.5 font-medium',
                        showMcp ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                      )}
                    >
                      MCP JSON
                    </button>
                  </div>
                </div>

                {/* 10-Second CLI Command */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-verified-border bg-verified-bg/60 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Terminal className="size-3.5 shrink-0 text-verified" />
                    <code dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                      {initCmd}
                    </code>
                  </div>
                  <CopyButton value={initCmd} label={t.common.copy} copiedLabel={t.common.copied} />
                </div>

                {/* Auto-Tailored Client / MCP Snippet */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-end">
                    <CopyButton
                      value={snippet}
                      label={t.connect.copyCode}
                      copiedLabel={t.common.copied}
                    />
                  </div>
                  <pre
                    dir="ltr"
                    className="overflow-x-auto rounded-xl border border-border bg-inset p-3 font-mono text-[11px] leading-relaxed text-foreground"
                  >
                    {snippet}
                  </pre>
                </div>

                {/* Real BYOK Verified Handshake */}
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex size-7 items-center justify-center rounded-lg border transition-colors',
                          handshake?.ok
                            ? 'border-verified-border bg-verified-bg text-verified'
                            : 'border-border bg-inset text-muted-foreground',
                        )}
                      >
                        {handshake?.ok ? (
                          <ShieldCheck className="size-4" />
                        ) : (
                          <Lock className="size-3.5" />
                        )}
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-foreground">
                          {handshake?.ok ? t.wizard.handshakeSuccess : t.wizard.liveHandshakeTitle}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {isSignedIn && connectedProviders.length > 0
                            ? t.wizard.liveHandshakeDesc
                            : isSignedIn
                              ? t.wizard.connectProviderFirstPrompt
                              : t.wizard.signInToPingDesc}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleRunHandshake()}
                      disabled={
                        runningHandshake ||
                        checkingVault ||
                        !isSignedIn ||
                        connectedProviders.length === 0
                      }
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 instrument-press"
                    >
                      {runningHandshake ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="size-3.5" />
                      )}
                      <span>
                        {runningHandshake ? t.wizard.runningHandshake : t.wizard.runHandshake}
                      </span>
                    </button>
                  </div>

                  {!checkingVault && (!isSignedIn || connectedProviders.length === 0) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-degraded ps-3 py-1 text-[11px] text-degraded">
                      <span>{t.wizard.connectProviderFirstPrompt}</span>
                      <button
                        type="button"
                        onClick={() => goToStep(2)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-foreground underline underline-offset-4 hover:opacity-85"
                      >
                        <span>{t.wizard.goToStep2}</span>
                        <ArrowRight className="size-3" />
                      </button>
                    </div>
                  )}

                  {handshake?.ok && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-verified ps-3 py-1 text-[11px] text-verified">
                      <span dir="ltr" className="font-mono">
                        {handshake.modelServed ?? 'wireseal/auto'} ·{' '}
                        {handshake.upstreamProvider
                          ? formatProviderShort(handshake.upstreamProvider)
                          : 'edge'}{' '}
                        · {handshake.latencyMs}ms
                      </span>
                      {handshake.receiptId && (
                        <div className="flex items-center gap-2">
                          {handshake.receipt ? (
                            <button
                              type="button"
                              onClick={() => {
                                closeWizard();
                                openProofForModel(
                                  handshake.receipt!.modelServed,
                                  handshake.receipt,
                                );
                              }}
                              className="cursor-pointer font-mono font-semibold underline underline-offset-4"
                            >
                              {truncateMiddle(handshake.receiptId, 10, 4)}
                            </button>
                          ) : (
                            <Link
                              href={`/verify?receipt=${encodeURIComponent(handshake.receiptId)}`}
                              onClick={closeWizard}
                              className="font-mono font-semibold underline underline-offset-4"
                            >
                              {truncateMiddle(handshake.receiptId, 10, 4)}
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {handshake && !handshake.ok && (
                    <div className="border-s-2 border-failed ps-3 py-1 text-[11px] text-failed">
                      {handshake.error}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer Controls */}
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-border pt-3.5">
          <div className="flex items-center gap-3">
            {step > 1 && (
              <button
                type="button"
                onClick={() => goToStep(step === 3 ? 2 : 1)}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border px-3 text-xs font-medium text-muted-foreground hover:border-border-strong hover:text-foreground instrument-press"
              >
                <ArrowLeft className="size-3.5" />
                <span>{t.wizard.back}</span>
              </button>
            )}
            <span dir="ltr" className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
              Step {step} / 3
            </span>
          </div>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => goToStep(step === 1 ? 2 : 3)}
              className="cta-glint inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <span>{t.wizard.next}</span>
              <ArrowRight className="size-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={closeWizard}
              className="cta-glint inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
            >
              <CheckCircle2 className="size-3.5" />
              <span>{t.wizard.finish}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
