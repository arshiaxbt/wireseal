'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { motion } from 'motion/react';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { EASE_OUT } from '@/lib/motion';
import { SEAL_LEFT, SEAL_RIGHT } from '@/lib/seal-geometry';
import type { Locale } from '@/lib/i18n/types';
import { getReceiptPermalinkCopy, type ReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import type { BrowserProof } from '@/lib/verify-client';
import { MerklePathExplorer } from './merkle-path-explorer';

export function sealState(proof: BrowserProof | null) {
  const signature = proof?.signature;
  const merkle = proof?.merkle;
  const left = signature?.signatureValid === true;
  const right = merkle?.status === 'verified' && merkle.path.computedRoot === merkle.rootHashB64;
  return {
    left,
    right,
    closed: left && right && signature.ok && signature.modelMatched,
  };
}

function merkleLabel(merkle: BrowserProof['merkle'] | undefined, copy: ReceiptPermalinkCopy) {
  switch (merkle?.status) {
    case 'verified':
      return merkle.path.computedRoot === merkle.rootHashB64
        ? copy.merkleVerified
        : copy.rootMismatch;
    case 'uncompacted':
      return copy.merklePendingCompaction;
    case 'pending':
      return copy.merklePendingLag;
    case 'failed':
      return {
        checkpointUnavailable: copy.checkpointUnavailable,
        missingJwk: copy.signatureMissingKey,
        checkpointFailed: copy.invalidCheckpoint,
        merkleFailed: copy.inclusionFailed,
      }[merkle.code];
    default:
      return copy.unchecked;
  }
}

export function ReceiptSeal({
  proof,
  locale,
}: {
  readonly proof: BrowserProof | null;
  readonly locale: Locale;
}) {
  const copy = getReceiptPermalinkCopy(locale);
  const reduce = useReducedMotion();
  const { left, right, closed } = sealState(proof);
  const signature = proof?.signature;
  const merkle = proof?.merkle;
  const mismatch = left && !signature?.modelMatched;
  const missingKey = signature && !signature.ok && signature.code === 'missingJwk';
  const invalidPayload = signature && !signature.ok && signature.code === 'invalidReceipt';
  const failed = merkle?.status === 'failed' || (merkle?.status === 'verified' && !right);
  const pendingMerkle = merkle?.status === 'uncompacted' || merkle?.status === 'pending';

  return (
    <section
      data-seal-closed={closed}
      className="min-w-0 rounded-xl border border-border bg-inset px-4 text-xs"
    >
      <h3 className="pt-4 text-center text-sm font-semibold tracking-tight text-foreground">
        {copy.sealTitle}
      </h3>
      <div className="grid items-center gap-2 py-3 text-center sm:grid-cols-[1fr_auto_1fr] sm:gap-4">
        <div className="min-w-0 space-y-1">
          <div className="font-mono text-[11px] text-muted-foreground">{copy.stageSignature}</div>
          <div
            className={
              left
                ? 'text-verified'
                : !signature || missingKey
                  ? 'text-muted-foreground'
                  : 'text-failed'
            }
          >
            {!signature
              ? copy.unchecked
              : left
                ? copy.browserSigValid
                : missingKey
                  ? copy.signatureMissingKey
                  : invalidPayload
                    ? copy.invalidReceipt
                    : copy.signatureInvalid}
          </div>
          {signature?.kid && (
            <p dir="ltr" className="break-all font-mono text-[11px] text-secondary-foreground">
              {signature.engine}{' '}
              {signature.ed25519Ms !== undefined && `${signature.ed25519Ms.toFixed(3)} ms · `}kid{' '}
              {signature.kid}
            </p>
          )}
        </div>
        <svg viewBox="0 0 64 64" aria-hidden="true" className="mx-auto size-16 sm:size-20">
          {[SEAL_LEFT, SEAL_RIGHT].map((d, index) => {
            const passed = index === 0 ? left : right;
            const offset = index === 0 ? -7 : 7;
            return (
              <motion.path
                key={d}
                d={d}
                fill="currentColor"
                className={passed ? 'text-foreground' : 'text-border-strong'}
                initial={reduce ? false : { transform: `translateX(${offset}px)` }}
                animate={{ transform: `translateX(${passed ? 0 : offset}px)` }}
                transition={{
                  duration: reduce ? 0 : 0.22,
                  delay: reduce ? 0 : index * 0.12,
                  ease: EASE_OUT,
                }}
              />
            );
          })}
          <motion.rect
            x="28"
            y="28"
            width="8"
            height="8"
            transform="rotate(45 32 32)"
            fill={closed ? 'var(--status-verified)' : 'var(--border-strong)'}
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reduce ? 0 : 0.16, delay: reduce || !closed ? 0 : 0.32 }}
          />
        </svg>
        <div className="min-w-0 space-y-1">
          <div className="font-mono text-[11px] text-muted-foreground">{copy.stageMerkle}</div>
          <p
            className={
              failed
                ? 'text-failed'
                : right
                  ? 'text-verified'
                  : pendingMerkle
                    ? 'text-degraded'
                    : 'text-muted-foreground'
            }
          >
            {merkleLabel(merkle, copy)}
          </p>
          {merkle && 'treeSize' in merkle && (
            <div className="space-y-1 font-mono text-[11px] text-secondary-foreground">
              <p>
                <bdi dir="ltr">
                  #{merkle.merkleIndex} / {merkle.treeSize}
                </bdi>{' '}
                · {copy.checkpointSigned}
              </p>
              <p dir="ltr" className="break-all">
                {copy.rootLabel} {merkle.rootHashB64}
              </p>
            </div>
          )}
        </div>
      </div>
      {!proof && (
        <p className="pb-4 text-center text-muted-foreground">{copy.noSavedReceiptNote}</p>
      )}
      {signature && !signature.ok && (
        <p className="wrap-anywhere pb-3 text-failed">
          {mismatch && <strong>{copy.browserSigValidModelMismatch} · </strong>}
          {signature.reason}
        </p>
      )}
      {merkle?.status === 'failed' && (
        <p className="wrap-anywhere pb-3 text-failed">{merkle.reason}</p>
      )}
      {merkle?.status === 'verified' && <MerklePathExplorer inclusion={merkle} />}
    </section>
  );
}
