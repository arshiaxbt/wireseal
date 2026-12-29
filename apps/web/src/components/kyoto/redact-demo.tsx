'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useReducedMotion } from '@/hooks/use-reduced-motion';

const STAGES = [
  {
    id: 'original',
    label: 'Original',
    where: 'Local memory only',
    note: 'Raw prompt contains synthetic placeholder credentials before redaction.',
    localText:
      'Debug DATABASE_URL=postgres://demo:pass@example.invalid/app with key sk-demo-EXAMPLE0000 for alex@example.invalid.',
    upstreamText: 'Not sent yet.',
  },
  {
    id: 'transformed',
    label: 'Locally transformed',
    where: 'Token map built in RAM',
    note: 'Each matched value is replaced with a reversible placeholder before leaving the gateway.',
    localText:
      'Map kept in RAM:\n{{DB_URL_1}} -> postgres://demo:pass@example.invalid/app\n{{SECRET_1}} -> sk-demo-EXAMPLE0000\n{{EMAIL_1}} -> alex@example.invalid',
    upstreamText:
      'Debug DATABASE_URL={{DB_URL_1}} with key {{SECRET_1}} for {{EMAIL_1}}.',
  },
  {
    id: 'upstream',
    label: 'Provider-visible',
    where: 'Sent to upstream model',
    note: 'The upstream provider sees only opaque placeholders, never the synthetic credentials.',
    localText: 'Raw values remain off the wire and are discarded after the request finishes.',
    upstreamText:
      'Debug DATABASE_URL={{DB_URL_1}} with key {{SECRET_1}} for {{EMAIL_1}}.',
  },
  {
    id: 'restored',
    label: 'Restored',
    where: 'Client response',
    note: 'Placeholders in the response can be mapped back locally so the reply stays actionable.',
    localText:
      'Check SSL mode on postgres://demo:pass@example.invalid/app and rotate sk-demo-EXAMPLE0000 if expired.',
    upstreamText:
      'Model replied using {{DB_URL_1}} and {{SECRET_1}} only.',
  },
] as const;

export function RedactDemo() {
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState(2);
  const current = STAGES[step]!;

  return (
    <section
      aria-label="Redact slider demo"
      data-kyoto-redact-demo="true"
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="space-y-4 border-b border-border p-4 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">:redact Transform</h2>
            <p className="text-xs text-muted-foreground">
              Scrub a synthetic prompt to see what stays local and what reaches upstream.
            </p>
          </div>
          <span className="font-mono text-[11px] text-verified">{current.where}</span>
        </div>

        <div>
          <input
            type="range"
            min={0}
            max={STAGES.length - 1}
            value={step}
            aria-label=":redact pipeline stage"
            aria-valuetext={current.label}
            onChange={(event) => setStep(event.target.valueAsNumber)}
            className="block h-7 w-full cursor-pointer accent-verified"
          />
          <div className="mt-1 grid grid-cols-2 gap-1 text-[11px] sm:grid-cols-4">
            {STAGES.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={idx === step}
                onClick={() => setStep(idx)}
                className={`min-h-7 cursor-pointer rounded-md px-2 py-1 text-start font-mono transition-colors ${
                  idx === step
                    ? 'bg-inset text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        dir="ltr"
        style={{
          transition: reduceMotion ? 'none' : 'opacity 160ms ease-out',
        }}
        className="grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0"
      >
        <div className="space-y-2 bg-inset p-4 sm:p-6">
          <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Stays local
          </h3>
          <pre className="min-h-20 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
            {current.localText}
          </pre>
        </div>
        <div className="space-y-2 p-4 sm:p-6">
          <h3 className="font-mono text-[11px] uppercase tracking-wider text-verified">
            Provider-visible
          </h3>
          <pre className="min-h-20 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-secondary-foreground">
            {current.upstreamText}
          </pre>
        </div>
      </div>

      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-6">
        {current.note}
      </p>
    </section>
  );
}
