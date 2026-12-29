'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import type { BrowserMerkleVerifyResult } from '@/lib/verify-client';
import { CopyButton } from './copy-button';
import { MinimalDisclosure } from './minimal-disclosure';

type Inclusion = Extract<BrowserMerkleVerifyResult, { status: 'verified' }>;

function HashRow({ label, hash }: { readonly label: string; readonly hash: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{label}</p>
        <code className="block break-all text-[11px] text-foreground">{hash}</code>
      </div>
      <CopyButton iconOnly ariaLabel={`Copy ${label}`} value={hash} />
    </div>
  );
}

export function MerklePathExplorer({ inclusion }: { readonly inclusion: Inclusion }) {
  const { path, leafHashB64, rootHashB64, checkpointOrigin } = inclusion;
  const matches = path.computedRoot === rootHashB64;
  return (
    <MinimalDisclosure
      compact
      className="border-t border-border"
      summaryClassName="flex items-center gap-2 py-3 text-xs font-medium"
      title={
        <>
          Merkle inclusion path{' '}
          <span className="font-mono text-[11px] text-muted-foreground">
            {path.steps.length} sibling{path.steps.length === 1 ? '' : 's'}
          </span>
        </>
      }
    >
      <div dir="ltr" className="mx-auto max-w-4xl space-y-3 pb-4 text-xs text-secondary-foreground">
        <p className="break-all">SHA-256 · Base64 · {checkpointOrigin}</p>
        <HashRow label="Leaf SHA-256" hash={leafHashB64} />
        <ol className="divide-y divide-border border-s border-verified-border ps-4">
          {path.steps.map(({ level, side, sibling, parent }) => (
            <li key={level} className="grid min-w-0 grid-cols-1 gap-2 py-2 lg:grid-cols-2 lg:gap-6">
              <HashRow label={`Level ${level} · ${side} sibling`} hash={sibling} />
              <HashRow
                label={
                  side === 'L' ? 'SHA-256(0x01 ‖ sibling ‖ node)' : 'SHA-256(0x01 ‖ node ‖ sibling)'
                }
                hash={parent}
              />
            </li>
          ))}
        </ol>
        <p className={matches ? 'text-verified' : 'text-failed'}>
          Computed root {matches ? '==' : '≠'} signed checkpoint root
        </p>
        <div className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2 lg:gap-6">
          <HashRow label="Computed root" hash={path.computedRoot} />
          <HashRow label="Signed checkpoint root" hash={rootHashB64} />
        </div>
      </div>
    </MinimalDisclosure>
  );
}
