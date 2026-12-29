'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { workspaceAction } from '@/lib/page-layout';

interface DemoLeaf {
  readonly index: number;
  readonly receiptId: string;
  readonly model: string;
  readonly leafHex: string;
}

const SYNTHETIC_LEAVES = [
  { index: 0, receiptId: 'rcpt_demo_0001_alpha', model: 'deepseek/deepseek-v4.1-flash-1214' },
  { index: 1, receiptId: 'rcpt_demo_0002_beta', model: 'qwen/qwen3.8-27b' },
  { index: 2, receiptId: 'rcpt_demo_0003_gamma', model: 'z-ai/glm-5.3:free' },
  { index: 3, receiptId: 'rcpt_demo_0004_delta', model: 'google/gemini-3.8-flash' },
] as const;

// Deterministic initial hashes for instant SSR; replaced with WebCrypto SHA-256 on mount.
const INITIAL_HASHES = {
  leaves: [
    '9a41c2e7f01b3d84',
    '4e8d2b19a6c30f75',
    'c17f53a2e940b618',
    '73b0d84e2c5f9a61',
  ],
  leftParent: '2d9e70a4b1f8c352',
  rightParent: 'b604e18d7a2c93f4',
  root: 'f518a93c0e7d4b26',
};

async function sha256ShortHex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function MerkleDemo() {
  const [selected, setSelected] = useState(2);
  const [hashes, setHashes] = useState(INITIAL_HASHES);
  const [isWebCrypto, setIsWebCrypto] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const compute = async () => {
      if (!globalThis.crypto?.subtle) return;
      const enc = new TextEncoder();
      const leaves = await Promise.all(
        SYNTHETIC_LEAVES.map((leaf) =>
          sha256ShortHex(enc.encode(`\x00${leaf.receiptId}|${leaf.model}`)),
        ),
      );
      const leftParent = await sha256ShortHex(enc.encode(`\x01${leaves[0]}${leaves[1]}`));
      const rightParent = await sha256ShortHex(enc.encode(`\x01${leaves[2]}${leaves[3]}`));
      const root = await sha256ShortHex(enc.encode(`\x01${leftParent}${rightParent}`));
      if (!cancelled) {
        setHashes({ leaves, leftParent, rightParent, root });
        setIsWebCrypto(true);
      }
    };
    void compute();
    return () => {
      cancelled = true;
    };
  }, []);

  const leaves: readonly DemoLeaf[] = useMemo(
    () =>
      SYNTHETIC_LEAVES.map((leaf, idx) => ({
        ...leaf,
        leafHex: hashes.leaves[idx]!,
      })),
    [hashes.leaves],
  );

  const siblingIndex = selected % 2 === 0 ? selected + 1 : selected - 1;
  const inLeftSubtree = selected < 2;
  const siblingParentLabel = inLeftSubtree ? 'H(L2, L3)' : 'H(L0, L1)';
  const siblingParentHash = inLeftSubtree ? hashes.rightParent : hashes.leftParent;
  const activeParentLabel = inLeftSubtree ? 'H(L0, L1)' : 'H(L2, L3)';
  const activeParentHash = inLeftSubtree ? hashes.leftParent : hashes.rightParent;

  const downloadHref = useMemo(() => {
    const payload = {
      license: 'Apache-2.0',
      synthetic: true,
      algorithm: 'RFC6962-SHA256-truncated-preview',
      leaves,
      selectedLeafIndex: selected,
      auditPath: [
        { role: 'sibling-leaf', label: `L${siblingIndex}`, hash: hashes.leaves[siblingIndex] },
        { role: 'sibling-subtree', label: siblingParentLabel, hash: siblingParentHash },
      ],
      publishedRoot: hashes.root,
    };
    return 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(payload, null, 2));
  }, [hashes, leaves, selected, siblingIndex, siblingParentHash, siblingParentLabel]);

  return (
    <section
      aria-label="Merkle inclusion visualizer"
      data-kyoto-merkle-demo="true"
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4 sm:p-6">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Merkle Inclusion Path</h2>
          <p className="text-xs text-muted-foreground">
            Synthetic 4-leaf RFC 6962 demo tree ({isWebCrypto ? 'SHA-256 live' : 'preview hashes'}).
            Select a receipt leaf to inspect its proof path.
          </p>
        </div>
        <a
          className={workspaceAction}
          download="merkle-demo.json"
          href={downloadHref}
          aria-label="Download Merkle demo JSON"
        >
          <Download className="size-3.5" aria-hidden="true" />
          <span>JSON</span>
        </a>
      </div>

      <div dir="ltr" className="space-y-4 p-4 sm:p-6">
        {/* Root */}
        <div className="mx-auto max-w-xs rounded-xl border border-verified-border bg-verified-bg/60 px-4 py-2.5 text-center font-mono text-xs">
          <div className="text-[10px] uppercase tracking-wider text-verified">Published Root</div>
          <div className="mt-0.5 text-foreground">{hashes.root}…</div>
        </div>

        {/* Intermediate Nodes */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: 'H(L0, L1)', hash: hashes.leftParent, isActive: inLeftSubtree },
            { label: 'H(L2, L3)', hash: hashes.rightParent, isActive: !inLeftSubtree },
          ].map((node) => (
            <div
              key={node.label}
              className={`rounded-xl border px-3 py-2 text-center font-mono text-[11px] ${
                node.isActive
                  ? 'border-verified-border bg-verified-bg/30 text-foreground'
                  : 'border-degraded/50 bg-degraded/10 text-foreground'
              }`}
            >
              <div className="text-[10px] text-muted-foreground">
                {node.label} · {node.isActive ? 'recomputed' : 'sibling proof'}
              </div>
              <div className="mt-0.5">{node.hash}…</div>
            </div>
          ))}
        </div>

        {/* Leaves */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {leaves.map((leaf) => {
            const isSelected = leaf.index === selected;
            const isSibling = leaf.index === siblingIndex;
            const style = isSelected
              ? 'border-verified bg-verified-bg text-foreground'
              : isSibling
                ? 'border-degraded/60 bg-degraded/10 text-foreground'
                : 'border-border bg-inset text-muted-foreground hover:text-foreground';
            return (
              <button
                key={leaf.receiptId}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelected(leaf.index)}
                className={`instrument-press cursor-pointer rounded-xl border px-3 py-2.5 text-start font-mono text-[11px] transition-colors ${style}`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="font-semibold">L{leaf.index}</span>
                  <span>{isSelected ? 'selected' : isSibling ? 'sibling' : 'leaf'}</span>
                </div>
                <div className="mt-1 truncate text-foreground">{leaf.leafHex}…</div>
                <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {leaf.receiptId}
                </div>
              </button>
            );
          })}
        </div>

        <p className="rounded-xl border border-border bg-inset px-4 py-3 font-mono text-[11px] leading-relaxed text-secondary-foreground">
          Path for <span className="text-foreground">L{selected}</span>: combine with sibling{' '}
          <span className="text-degraded">L{siblingIndex}</span> →{' '}
          <span className="text-foreground">{activeParentLabel}</span> ({activeParentHash}…) +
          sibling subtree <span className="text-degraded">{siblingParentLabel}</span> (
          {siblingParentHash}…) →{' '}
          <span className="text-verified">Root {hashes.root}…</span>
        </p>
      </div>
    </section>
  );
}
