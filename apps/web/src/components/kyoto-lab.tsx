'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useMemo, useState } from 'react';
import { Download, Pause, Play, RotateCcw, StepForward } from 'lucide-react';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import {
  buildKyotoFixture,
  CHUNK_SIZES,
  KYOTO_CLI,
  replayKyoto,
  type ChunkSize,
} from '@/lib/kyoto-fixture';
import { pageSubtitle, workspaceAction, workspaceLayout } from '@/lib/page-layout';
import { CopyButton } from './copy-button';
import { MinimalDisclosure } from './minimal-disclosure';
import { RouteReplay } from './kyoto/route-replay';
import { RedactDemo } from './kyoto/redact-demo';
import { MerkleDemo } from './kyoto/merkle-demo';
import { StripActionLabel, WorkspaceHeaderStrip } from './workspace-header-strip';
import { ViewModeTabs } from './view-mode-tabs';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';

const control =
  'instrument-press inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border-strong px-3 text-xs font-medium hover:bg-surface-hover disabled:opacity-40';
const caption = 'font-mono text-[11px] uppercase tracking-wider text-muted-foreground';
const hex = (byte: number) => '0x' + byte.toString(16).padStart(2, '0').toUpperCase();
const glyphs = ['京', 'ü', '都'].map((char) => {
  const encoded = Array.from(new TextEncoder().encode(char));
  return { char, encoded, label: encoded.map(hex).join(' ') };
});
const sizeLabel = (size: ChunkSize) =>
  size === 'frame' ? 'Whole frame' : size === 1 ? '1 byte' : `${size} bytes`;

type DemoTab = 'replay' | 'redact' | 'chunk' | 'merkle';

const DEMO_TABS: ReadonlyArray<{ readonly id: DemoTab; readonly label: string }> = [
  { id: 'replay', label: 'Route Replay' },
  { id: 'redact', label: 'A · :redact Slider' },
  { id: 'chunk', label: 'B · Chunk Breaker' },
  { id: 'merkle', label: 'C · Merkle Tree' },
];

export function KyotoLab() {
  const { locale, t } = useI18n();
  const permalinkCopy = getReceiptPermalinkCopy(locale);
  const [activeDemo, setActiveDemo] = useState<DemoTab>('replay');
  const [size, setSize] = useState<ChunkSize>(1);
  const [errorCase, setErrorCase] = useState(false);
  const fixture = useMemo(() => buildKyotoFixture(size), [size]);
  const download =
    'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(fixture));

  return (
    <div className={workspaceLayout}>
      <WorkspaceHeaderStrip title="The Kyoto Test" seed={5.4}>
        <a
          className={workspaceAction}
          download="kyoto.json"
          href={download}
          aria-label="Download Fixture (.json)"
        >
          <Download className="size-3.5" />
          <StripActionLabel short="Fixture">Download Fixture (.json)</StripActionLabel>
        </a>
      </WorkspaceHeaderStrip>
      <ViewModeTabs
        ariaLabel={`${permalinkCopy.receiptVerifierTab} / ${permalinkCopy.kyotoLabTab}`}
        items={[
          { href: localizePath('/verify', locale), label: permalinkCopy.receiptVerifierTab, active: false },
          { href: localizePath('/kyoto', locale), label: permalinkCopy.kyotoLabTab, active: true },
        ]}
      />
      <p className={`${pageSubtitle} max-w-none`}>
        Can your AI client keep 京都 and Zürich apart when every UTF-8 byte arrives separately?
      </p>

      <div
        role="tablist"
        aria-label="Interactive gateway demos"
        className="inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-full border border-border bg-inset p-0.5 text-xs"
      >
        {DEMO_TABS.map((tab) => {
          const active = activeDemo === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveDemo(tab.id)}
              className={`instrument-press inline-flex h-8 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full px-3.5 font-medium transition-colors ${
                active
                  ? 'bg-background text-foreground shadow-xs ring-1 ring-border'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeDemo === 'replay' && <RouteReplay starLabel={t.common.starOnGithub} />}
      {activeDemo === 'redact' && <RedactDemo />}
      {activeDemo === 'merkle' && <MerkleDemo />}

      {activeDemo === 'chunk' && (
        <section
          aria-label="SSE replay"
          className="overflow-hidden rounded-2xl border border-border bg-surface"
        >
          <div className="flex flex-wrap items-center justify-between gap-5 border-b border-border p-4 sm:p-6">
            <div className="flex rounded-full border border-border bg-inset p-1 text-xs">
              {['Parallel calls', 'First-frame error'].map((label, index) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={errorCase === Boolean(index)}
                  className="instrument-press cursor-pointer rounded-full px-3 py-2 text-secondary-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  onClick={() => setErrorCase(Boolean(index))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="w-full sm:max-w-md">
              <input
                type="range"
                min={0}
                max={CHUNK_SIZES.length - 1}
                value={CHUNK_SIZES.indexOf(size)}
                aria-label="SSE chunk size"
                aria-valuetext={sizeLabel(size)}
                className="block h-7 w-full cursor-pointer accent-verified"
                onChange={(event) => setSize(CHUNK_SIZES[event.target.valueAsNumber]!)}
              />
              <div className="flex justify-between font-mono text-[10px] sm:text-[11px]">
                {CHUNK_SIZES.map((value) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={value === size}
                    onClick={() => setSize(value)}
                    className={`min-h-7 min-w-6 cursor-pointer py-1 hover:underline ${value === size ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    {sizeLabel(value)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Replay
            key={`${size}-${errorCase}`}
            chunks={errorCase ? fixture.firstFrameError.chunks : fixture.chunks}
            errorCase={errorCase}
          />
        </section>
      )}
      {activeDemo === 'chunk' && (
        <MinimalDisclosure
          title="Reproduce in Node.js"
          meta="Apache-2.0 fixture · No inference or API key"
        >
          <div className="flex items-center justify-between gap-2">
            <p>
              Save <code>kyoto.json</code> in your working directory. Run this in a shell to check
              both tool calls.
            </p>
            <CopyButton value={KYOTO_CLI} label="Copy CLI" />
          </div>
          <pre
            tabIndex={0}
            className="overflow-auto rounded-xl border border-border bg-inset p-4 font-mono text-[11px]"
          >
            {KYOTO_CLI}
          </pre>
        </MinimalDisclosure>
      )}
    </div>
  );
}

function Replay({
  chunks,
  errorCase,
}: {
  readonly chunks: number[][];
  readonly errorCase: boolean;
}) {
  const reduce = useReducedMotion();
  const states = useMemo(() => replayKyoto(chunks), [chunks]);
  const [step, setStep] = useState(chunks.length);
  const [playing, setPlaying] = useState(false);
  const current = states[step]!;
  const end = step === chunks.length;
  const bytes = useMemo(() => chunks.flat(), [chunks]);
  const latest = chunks[step - 1];
  const start = current.offset - (latest?.length ?? 0);
  const windowStart = Math.max(0, current.offset - 24);

  useEffect(() => {
    if (!playing || end) return;
    const timer = window.setTimeout(
      () => setStep(step + 1),
      latest?.some((byte) => byte >= 128) || chunks.length < 20
        ? 530
        : Math.max(16, 8500 / chunks.length),
    );
    return () => window.clearTimeout(timer);
  }, [playing, end, step, chunks.length, latest]);

  function seek(next: number) {
    setPlaying(false);
    setStep(next);
  }

  return (
    <div dir="ltr" className="flex flex-col">
      <div className="grid min-w-0 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="min-w-0 space-y-4 bg-inset p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className={caption}>Incoming bytes</h2>
            <span className="font-mono text-xs tabular-nums text-secondary-foreground">
              {current.offset} / {bytes.length} B
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1 font-mono text-[11px] tabular-nums sm:text-xs">
            {Array.from({ length: 24 }, (_, i) => {
              const offset = windowStart + i;
              const byte = bytes[offset]!;
              const active = offset >= start && offset < current.offset;
              const multiByte = byte >= 128 && offset < current.offset;
              return (
                <span
                  key={offset}
                  className={`rounded-md border py-1.5 text-center ${
                    active
                      ? 'border-verified-border bg-verified-bg text-verified'
                      : multiByte
                        ? 'border-verified-border text-verified'
                        : 'border-border text-secondary-foreground'
                  }`}
                >
                  {offset < current.offset ? hex(byte) : '··'}
                </span>
              );
            })}
          </div>
          <p className="flex justify-between gap-2 font-mono text-[11px] text-muted-foreground">
            <span>Last {Math.min(current.offset, 24)} bytes</span>
            <span>
              Chunk {step}/{chunks.length} · {latest?.length ?? 0} B
            </span>
          </p>
          <pre className="h-20 overflow-y-auto font-mono text-xs leading-5 break-all whitespace-pre-wrap text-secondary-foreground">
            {current.raw.slice(-85).replaceAll('\r', '␍').replaceAll('\n', '␊') ||
              'Waiting for bytes…'}
          </pre>
        </div>
        <div className="grid min-w-0 divide-y divide-border">
          <section className="space-y-4 p-4 sm:p-6">
            <h2 className={caption}>Wireseal · streaming UTF-8</h2>
            {errorCase ? (
              <p className="text-sm">
                {current.error
                  ? `HTTP ${current.error} · Isolated before any tool call`
                  : 'Waiting for the first data frame…'}
              </p>
            ) : (
              [0, 1].map((index) => {
                const call = current.calls[index];
                const city = call?.arguments.endsWith('"}')
                  ? JSON.parse(call.arguments).city
                  : null;
                return (
                  <div
                    key={index}
                    className="flex items-baseline gap-3 font-mono text-sm sm:text-base"
                  >
                    <span className="text-xs text-muted-foreground">0{index}</span>
                    <span>
                      {city ? (
                        <>
                          {call?.name}(city=
                          <strong className="font-medium text-verified">"{city}"</strong>)
                        </>
                      ) : call ? (
                        `${call.name} ${call.arguments}…`
                      ) : (
                        'Waiting…'
                      )}
                    </span>
                  </div>
                );
              })
            )}
            <p className="text-xs text-secondary-foreground" role="status">
              {current.done
                ? '[DONE] · Stream closed. Late data ignored.'
                : current.error
                  ? 'Failover allowed. No arguments released.'
                  : 'Buffering across chunk boundaries'}
            </p>
          </section>
          <section className="space-y-3 p-4 sm:p-6">
            <h2 className={caption}>Naive · decode each chunk, merge arguments</h2>
            <code className="block min-h-10 break-all text-sm text-failed">
              {current.merged || '—'}
            </code>
            <p className="text-xs text-secondary-foreground">
              {errorCase
                ? 'This reader keeps accepting calls after an error.'
                : 'A single buffer mixes the cities. Each � marks a broken UTF-8 sequence.'}
            </p>
          </section>
        </div>
      </div>
      <div className="h-1 overflow-hidden bg-inset">
        <div
          className="h-full origin-left bg-verified"
          style={{
            transform: `scaleX(${current.offset / bytes.length})`,
            transition: reduce ? 'none' : 'transform 80ms linear',
          }}
        />
      </div>
      <div className="order-first flex flex-wrap items-center justify-between gap-3 border-b border-border p-4 sm:px-6 md:order-last md:border-b-0">
        <div className="flex gap-2">
          <button
            type="button"
            className={workspaceAction}
            onClick={() => {
              if (end) setStep(0);
              setPlaying(end || !playing);
            }}
          >
            {playing && !end ? (
              <>
                <Pause className="size-3.5" />
                Pause
              </>
            ) : (
              <>
                <Play className="size-3.5" />
                Play
              </>
            )}
          </button>
          <button type="button" className={control} onClick={() => seek(end ? 1 : step + 1)}>
            <StepForward className="size-3.5" />
            Step
          </button>
          <button type="button" className={control} onClick={() => seek(0)}>
            <RotateCcw className="size-3.5" />
            Reset
          </button>
        </div>
        {!errorCase && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-secondary-foreground">
            <span className="hidden lg:inline">Inspect UTF-8</span>
            {glyphs.map(({ char, encoded, label }) => {
              const offset = bytes.indexOf(encoded[0]!) + encoded.length;
              return (
                <button
                  type="button"
                  className={`${control} px-2.5`}
                  key={char}
                  title={label}
                  aria-label={`Inspect UTF-8 ${char} ${label}`}
                  onClick={() => seek(states.findIndex((s) => s.offset >= offset))}
                >
                  {char}
                  <span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
                    {label}
                  </span>
                </button>
              );
            })}
            <span className="sm:hidden">Inspect UTF-8</span>
          </div>
        )}
      </div>
    </div>
  );
}
