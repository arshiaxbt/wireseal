// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { UpstreamProviderId } from '@wireseal/shared/models';
import type { PrivacyPolicy } from '@wireseal/shared/headers';
import { BrandIcon, type BrandKey } from '../brand-icon';

export const PROVIDER_BRAND_KEY_MAP: Readonly<Record<UpstreamProviderId, BrandKey>> = {
  openrouter: 'openrouter',
  'google-ai-studio': 'google',
  'nvidia-nim': 'nvidia',
  groq: 'groq',
  'cloudflare-workers-ai': 'cloudflare',
  'kilo-gateway': 'kilo-gateway',
  requesty: 'requesty',
  cohere: 'cohere',
  vaaya: 'vaaya',
  clod: 'clod',
  freeinference: 'freeinference',
  orcarouter: 'orcarouter',
  bazaarlink: 'bazaarlink',
  'nous-portal': 'nous-portal',
  'amd-token-factory': 'amd-token-factory',
  modelscope: 'modelscope',
  coarena: 'coarena',
  kado: 'kado',
  aihorde: 'aihorde',
  blockrun: 'blockrun',
  munito: 'munito',
  tokenrouter: 'tokenrouter',
  'dl-new': 'dl-new',
  kitani: 'kitani',
  tokenharbor: 'tokenharbor',
  zro: 'zro',
  waterfall: 'waterfall',
  llmtr: 'llmtr',
  gonka: 'gonka',
  runcrate: 'runcrate',
  routeway: 'routeway',
  merkium: 'merkium',
  opentyphoon: 'opentyphoon',
  plugsky: 'plugsky',
  malibu: 'malibu',
  synap402: 'synap402',
  moondream: 'moondream',
  elevenlabs: 'elevenlabs',
  cartesia: 'cartesia',
  inworld: 'inworld',
  'fish-audio': 'fish-audio',
  inpherio: 'inpherio',
  siliconflow: 'siliconflow',
};

export function PrivacyPolicyPill({ policy }: { readonly policy: PrivacyPolicy }) {
  if (policy === 'zdr') {
    return (
      <span
        dir="ltr"
        title="Zero Data Retention — eligible for :zdr routing"
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 font-mono text-[10px] font-medium text-verified"
      >
        ZDR
      </span>
    );
  }
  if (policy === 'upstream-logs-no-train') {
    return (
      <span
        dir="ltr"
        title="Upstream may log or relay prompts (no model training); auto-blocked (422) under :zdr"
        className="inline-flex shrink-0 items-center rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-secondary-foreground"
      >
        Logs · No Train
      </span>
    );
  }
  return (
    <span
      dir="ltr"
      title="Non-ZDR: prompts may be logged, archived, or used for training — auto-blocked (422) under :zdr"
      className="inline-flex shrink-0 items-center rounded-full border border-degraded/45 bg-degraded/10 px-2 py-0.5 font-mono text-[10px] font-medium text-degraded"
    >
      Non-ZDR / Trains
    </span>
  );
}

export function CoArenaDataLicensingNotice({
  message,
  compact = false,
}: {
  readonly message: string;
  readonly compact?: boolean;
}) {
  return (
    <div
      data-coarena-warning="true"
      role="note"
      className={
        compact
          ? 'flex items-start gap-2 rounded-lg border border-degraded/45 bg-degraded/10 px-2.5 py-1.5 text-[11px] text-degraded'
          : 'flex items-start gap-2 rounded-lg border border-degraded/50 bg-degraded/10 px-3 py-2 text-xs text-degraded'
      }
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="leading-snug">{message}</span>
    </div>
  );
}

export function ProviderMark({
  providerId,
  size = 15,
  className,
}: {
  readonly providerId: UpstreamProviderId;
  readonly size?: number;
  readonly className?: string;
}) {
  return <BrandIcon brandKey={PROVIDER_BRAND_KEY_MAP[providerId]} size={size} className={className} />;
}

