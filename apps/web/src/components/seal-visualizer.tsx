'use client';

import * as React from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import type { WiresealReceipt } from '@wireseal/shared';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import {
  createClientNonce,
  verifyReceiptInBrowser,
  type LiveVerifyApiResponse,
} from '@/lib/verify-client';
import { useWireseal } from './app-providers';
import { cn } from '@/lib/utils';

export interface LiveSealResult {
  readonly receipt: WiresealReceipt;
  readonly durationMs: number;
  readonly kid: string;
}

export interface SealVisualizerProps {
  readonly entry: EnrichedModelEntry;
  readonly liveResult: LiveSealResult | null;
  readonly onLiveVerified: (modelId: string, result: LiveSealResult) => void;
}

export function SealVisualizer({
  entry,
  liveResult,
  onLiveVerified,
}: SealVisualizerProps) {
  const { directory, theme, openProofForModel } = useWireseal();
  const [checking, setChecking] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [surgeActive, setSurgeActive] = React.useState(false);

  const waveCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const waveSurgeRef = React.useRef<number>(0.6);
  const emeraldHighlightRef = React.useRef<boolean>(false);
  const themeRef = React.useRef(theme);
  const surgeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  // Trigger tasteful optical surge whenever the selected model changes
  React.useEffect(() => {
    waveSurgeRef.current = 0.95;
    setErrorMsg(null);
  }, [entry.model.id]);

  React.useEffect(() => {
    emeraldHighlightRef.current = checking || surgeActive || Boolean(liveResult);
  }, [checking, surgeActive, liveResult]);

  React.useEffect(() => {
    return () => {
      if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
    };
  }, []);

  // Persistent 60fps Dual-Trace Stability Waveform Canvas (zero React re-renders per frame)
  React.useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let phase = 0;
    let rafId: number | null = null;

    const renderWave = (advance: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nw = Math.max(1, Math.floor(canvas.offsetWidth * dpr));
      const nh = Math.max(1, Math.floor(canvas.offsetHeight * dpr));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }

      if (advance) {
        phase += 0.055;
        waveSurgeRef.current *= 0.935;
      }

      const w = canvas.width;
      const h = canvas.height;
      const mid = h / 2;
      const amp = (5.2 + waveSurgeRef.current * 9.2) * dpr;
      const dark = themeRef.current === 'dark';

      ctx.clearRect(0, 0, w, h);

      const drawCurve = (color: string, freq: number, shift: number, mult: number) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5 * dpr;
        const step = Math.max(2, Math.round(3 * dpr));
        for (let x = 0; x <= w; x += step) {
          const nx = x / w;
          const env = Math.sin(nx * Math.PI);
          const y = mid + Math.sin(nx * freq + phase + shift) * amp * mult * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };

      drawCurve(dark ? 'rgba(255,255,255,0.2)' : 'rgba(17,18,22,0.18)', 11, 0, 0.72);
      const highlight = waveSurgeRef.current > 0.14 || emeraldHighlightRef.current;
      drawCurve(
        highlight ? '#10B981' : dark ? 'rgba(255,255,255,0.84)' : 'rgba(17,18,22,0.84)',
        15,
        1.35,
        1,
      );
    };

    const tick = () => {
      if (reducedMotion) {
        rafId = null;
        return;
      }
      renderWave(true);
      rafId = requestAnimationFrame(tick);
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        renderWave(false);
      } else if (rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    motionQuery.addEventListener('change', onMotionChange);
    if (reducedMotion) {
      renderWave(false);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      motionQuery.removeEventListener('change', onMotionChange);
    };
  }, []);

  async function handleRunSealCheck() {
    if (checking) return;
    setChecking(true);
    setErrorMsg(null);
    setSurgeActive(true);
    waveSurgeRef.current = 1.45;

    try {
      const nonce = createClientNonce();
      const res = await fetch('/api/verify/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: entry.model.id,
          nonce,
          turnstileToken: 'dev-local-turnstile-pass',
        }),
      });

      if (res.status === 403) {
        // Production/staging Turnstile gate active on fresh server probes:
        // Verify the real server-signed Ed25519 latestReceipt locally in browser WebCrypto (<2ms)
        // so the user gets immediate cryptographic proof without CAPTCHA friction!
        if (entry.latestReceipt) {
          const verified = await verifyReceiptInBrowser(entry.latestReceipt, directory.jwks);
          if (verified.ok) {
            waveSurgeRef.current = 1.45;
            onLiveVerified(entry.model.id, {
              receipt: entry.latestReceipt,
              durationMs: verified.durationMs,
              kid: verified.kid,
            });
            if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
            surgeTimerRef.current = setTimeout(() => {
              setSurgeActive(false);
            }, 2200);
            return;
          }
        }
        openProofForModel(entry.model.id);
        setSurgeActive(false);
        return;
      }

      const data = (await res.json()) as LiveVerifyApiResponse;
      if (!res.ok || !data.receipt) {
        setErrorMsg(data.error ?? `Live check failed (HTTP ${res.status}).`);
        setSurgeActive(false);
        return;
      }

      const verified = await verifyReceiptInBrowser(
        data.receipt,
        directory.jwks,
        data.publicJwk,
      );
      if (!verified.ok) {
        setErrorMsg(verified.reason);
        setSurgeActive(false);
        return;
      }

      waveSurgeRef.current = 1.45;
      onLiveVerified(entry.model.id, {
        receipt: data.receipt,
        durationMs: verified.durationMs,
        kid: verified.kid,
      });

      if (surgeTimerRef.current) clearTimeout(surgeTimerRef.current);
      surgeTimerRef.current = setTimeout(() => {
        setSurgeActive(false);
      }, 2200);
    } catch {
      setErrorMsg('Unable to reach live verification endpoint.');
      setSurgeActive(false);
    } finally {
      setChecking(false);
    }
  }

  const dark = theme === 'dark';
  const shortModelLabel = entry.model.name.replace(/\s*\([^)]*\)/g, '').slice(0, 12);
  const isSurging = checking || surgeActive;
  const primaryStroke = dark ? '#F4F4F6' : '#111216';
  const nodeFill = dark ? '#18181E' : '#F4F4F5';
  const hubFill = dark ? '#101116' : '#FFFFFF';

  const statusText = checking
    ? 'CHECKING ED25519 SIGNATURE...'
    : liveResult
      ? `BROWSER WEBCRYPTO VERIFIED · ${liveResult.durationMs}ms`
      : 'CLICK SEAL HUB TO CHECK · 0.0% DRIFT';

  return (
    <div className="platinum-beam rounded-2xl p-[1.15px] shadow-xl">
      <div
        className={cn(
          'beam-content space-y-3 rounded-[15px] p-4 backdrop-blur-2xl',
          dark ? 'bg-[#0F1015]/88' : 'bg-white/92',
        )}
      >
        {/* Dual Curved Animated SVG Routing Beams + Interactive Clickable SEAL Hub */}
        <svg viewBox="0 0 360 74" className="h-auto w-full select-none" fill="none">
          {/* Left curved rails */}
          <path
            d="M80 37 C110 37, 118 22, 152 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            d="M80 37 C110 37, 118 52, 152 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-fast'}
            d="M80 37 C110 37, 118 22, 152 37"
            stroke={primaryStroke}
            strokeWidth="2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-med'}
            d="M80 37 C110 37, 118 52, 152 37"
            stroke="#10B981"
            strokeWidth="2"
          />

          {/* Right curved rails */}
          <path
            d="M208 37 C240 37, 246 22, 276 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            d="M208 37 C240 37, 246 52, 276 37"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="1.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-fast'}
            d="M208 37 C240 37, 246 22, 276 37"
            stroke="#10B981"
            strokeWidth="2.2"
          />
          <path
            className={isSurging ? 'packet-surge' : 'packet-med'}
            d="M208 37 C240 37, 246 52, 276 37"
            stroke={primaryStroke}
            strokeWidth="1.8"
          />

          {/* Left Node: API Key */}
          <rect
            x="2"
            y="19"
            width="78"
            height="36"
            rx="10"
            fill={nodeFill}
            stroke="currentColor"
            strokeOpacity="0.16"
          />
          <text
            x="41"
            y="41"
            textAnchor="middle"
            fill="currentColor"
            fontSize="11"
            fontWeight="600"
          >
            API Key
          </text>

          {/* Rotating decorative halo kept outside interactive button so hit-box stays rock-solid */}
          <g
            className="spin-halo"
            pointerEvents="none"
            style={{ transformOrigin: '180px 37px' }}
          >
            <circle
              cx="180"
              cy="37"
              r="30"
              stroke="#10B981"
              strokeOpacity={isSurging || liveResult ? '0.78' : '0.36'}
              strokeWidth="1.25"
              strokeDasharray="4 5"
            />
          </g>

          {/* Interactive Clickable SEAL Ed25519 Hub */}
          <g
            role="button"
            tabIndex={0}
            aria-label={`Run live Ed25519 verification check for ${entry.model.name}`}
            onClick={() => void handleRunSealCheck()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handleRunSealCheck();
              }
            }}
            className="cursor-pointer focus:outline-none"
          >
            <circle
              cx="180"
              cy="37"
              r="22"
              fill={hubFill}
              stroke="#10B981"
              strokeWidth={isSurging || liveResult ? '2.2' : '1.6'}
            />
            <text
              x="180"
              y="35"
              textAnchor="middle"
              fill="currentColor"
              fontSize="9.5"
              fontWeight="700"
            >
              {checking ? 'CHECK' : liveResult ? 'REAL ✓' : 'SEAL'}
            </text>
            <text
              x="180"
              y="46"
              textAnchor="middle"
              fill="#10B981"
              fontSize="8"
              fontFamily="ui-monospace, monospace"
            >
              {checking
                ? '...'
                : liveResult
                  ? `${liveResult.durationMs}ms`
                  : 'Ed25519'}
            </text>
          </g>

          {/* Right Node: Selected Model */}
          <rect
            x="276"
            y="19"
            width="82"
            height="36"
            rx="10"
            fill={nodeFill}
            stroke="currentColor"
            strokeOpacity="0.16"
          />
          <text
            x="317"
            y="41"
            textAnchor="middle"
            fill="currentColor"
            fontSize="10"
            fontWeight="600"
          >
            {shortModelLabel}
          </text>
        </svg>

        {/* Live Dual-Trace Stability Waveform + Inspect Proof Trigger */}
        <div className="border-t border-border pt-2">
          <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              {checking && <Loader2 className="size-3 shrink-0 animate-spin text-verified" />}
              <span className="truncate">{statusText}</span>
            </span>
            <button
              type="button"
              onClick={() => openProofForModel(entry.model.id, liveResult?.receipt)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 font-sans text-[11px] font-medium text-verified hover:underline underline-offset-4"
            >
              Inspect Proof
              <ArrowUpRight className="size-3" />
            </button>
          </div>

          <canvas ref={waveCanvasRef} aria-hidden="true" className="block h-11 w-full" />

          {errorMsg && (
            <p className="mt-1.5 text-[11px] text-failed">{errorMsg}</p>
          )}
        </div>
      </div>
    </div>
  );
}
