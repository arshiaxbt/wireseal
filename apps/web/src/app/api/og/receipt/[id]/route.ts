// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { ImageResponse } from 'next/og';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import { verifySignatureServerSide } from '@/lib/receipt-signature';
import { SEAL_LEFT, SEAL_RIGHT } from '@/lib/seal-geometry';
import { isValidReceiptPermalinkId } from '@/lib/trust-badges';
import { fetchPublicJwks, findReceiptById } from '@/lib/wireseal-data';

export type ReceiptOgSignatureState = 'valid' | 'invalid' | 'missing-key';

export interface ReceiptOgCardModel {
  readonly id: string;
  readonly model: string;
  readonly provider: string;
  readonly ed25519: string;
  readonly merkle: string;
  readonly zdr: string;
  readonly note: string;
  readonly valid: boolean;
  readonly mismatch: boolean;
  readonly zdrActive: boolean;
  readonly compacted: boolean;
  readonly statusColor: string;
  readonly cacheControl: string;
}

function sanitizeCardLabel(text: string, limit: number): string {
  const clean = Array.from(text.replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]/gu, ' '));
  return clean.length > limit ? clean.slice(0, limit - 1).join('') + '…' : clean.join('');
}

export function buildReceiptOgCardModel(
  id: string,
  receipt?: WiresealReceipt,
  signature?: ReceiptOgSignatureState,
): ReceiptOgCardModel {
  const valid = signature === 'valid';
  const mismatch = Boolean(
    receipt && (receipt.silentSwapDetected || !isValidReceiptModelMatch(receipt).ok),
  );
  const compacted = Boolean(receipt && typeof receipt.merkleIndex === 'number');
  const model = receipt ? sanitizeCardLabel(receipt.modelServed, 51) : 'Receipt unavailable';
  const provider = receipt ? sanitizeCardLabel(receipt.upstreamProvider, 24) : 'Unknown';
  const ed25519 = valid
    ? 'Signature valid'
    : signature === 'invalid'
      ? 'Invalid signature'
      : 'Unchecked';
  // Index metadata is outside the signed payload. Never assert Merkle inclusion before verification.
  const merkle = !receipt
    ? 'Unchecked'
    : typeof receipt.merkleIndex === 'number'
      ? `Index #${receipt.merkleIndex}`
      : 'Awaiting compaction';
  const zdrActive = Boolean(valid && receipt?.zdrEnforced);
  const zdr = !valid
    ? 'ZDR unknown'
    : receipt?.zdrEnforced
      ? 'ZDR enforced'
      : receipt?.privacyPolicy === 'zdr'
        ? 'ZDR policy'
        : 'ZDR off';
  const note = !receipt
    ? 'No saved record found. The receipt may have expired.'
    : mismatch
      ? 'Model mismatch'
      : 'Open the receipt to verify inclusion against a signed checkpoint.';
  const statusColor = valid ? '#10B981' : signature === 'invalid' ? '#F87171' : '#94A3B8';
  const cacheControl = !receipt
    ? 'no-store'
    : compacted
      ? 'public, max-age=300, s-maxage=3600'
      : 'public, max-age=0, s-maxage=30';

  return {
    id: sanitizeCardLabel(id, 69),
    model,
    provider,
    ed25519,
    merkle: sanitizeCardLabel(merkle, 28),
    zdr,
    note,
    valid,
    mismatch,
    zdrActive,
    compacted,
    statusColor,
    cacheControl,
  };
}

function renderReceiptCardImage(modelData: ReceiptOgCardModel): ImageResponse {
  const el = React.createElement;
  const divider = {
    width: '100%',
    height: '1px',
    backgroundColor: '#27292E',
  } as const;
  const labelStyle = {
    fontSize: 18,
    letterSpacing: '0.12em',
    color: '#A1A4AE',
    fontFamily: 'monospace',
  } as const;

  const tree = el(
    'div',
    {
      style: {
        width: '1200px',
        height: '630px',
        backgroundColor: '#050608',
        color: '#F5F5F7',
        display: 'flex',
        padding: '28px',
        fontFamily: 'sans-serif',
      },
    },
    el(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          border: '1px solid #26282E',
          borderRadius: '26px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '34px 48px',
        },
      },
      // Top header row
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          },
        },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '18px' } },
          el(
            'svg',
            {
              width: 68,
              height: 68,
              viewBox: '0 0 64 64',
              fill: 'none',
            },
            el('path', { d: SEAL_LEFT, fill: '#F5F5F7' }),
            el('path', { d: SEAL_RIGHT, fill: '#F5F5F7' }),
            el('polygon', {
              points: '32,26.3 37.7,32 32,37.7 26.3,32',
              fill: '#464950',
            }),
          ),
          el(
            'span',
            {
              style: {
                fontSize: 38,
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: '#F5F5F7',
              },
            },
            'Wireseal',
          ),
        ),
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '10px 26px',
              borderRadius: '999px',
              backgroundColor: '#0B1413',
              border: '1px solid #264139',
              fontSize: 22,
              color: modelData.zdrActive ? '#10B981' : '#C7CBD6',
            },
          },
          modelData.zdr,
        ),
      ),
      el('div', { style: divider }),
      // Receipt ID & Model/Provider section
      el(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '24px',
            width: '100%',
          },
        },
        el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          el('div', { style: labelStyle }, 'RECEIPT ID'),
          el(
            'div',
            { style: { fontSize: 23, fontFamily: 'monospace', color: '#F5F5F7' } },
            modelData.id,
          ),
        ),
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '32px',
              width: '100%',
            },
          },
          el(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 } },
            el('div', { style: labelStyle }, 'MODEL SERVED'),
            el(
              'div',
              {
                style: {
                  fontSize: modelData.model.length > 33 ? 22 : 30,
                  fontFamily: 'monospace',
                  color: '#F5F5F7',
                },
              },
              modelData.model,
            ),
          ),
          el(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: '8px', width: '310px' } },
            el('div', { style: labelStyle }, 'PROVIDER'),
            el(
              'div',
              { style: { fontSize: 22, fontFamily: 'monospace', color: '#F5F5F7' } },
              modelData.provider,
            ),
          ),
        ),
      ),
      el('div', { style: divider }),
      // Stage 1 Ed25519 + Stage 2 Merkle coordinate
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            width: '100%',
          },
        },
        el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '12px', width: '520px' } },
          el('div', { style: labelStyle }, 'Ed25519'),
          el(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '14px' } },
            el('div', {
              style: {
                width: '16px',
                height: '16px',
                borderRadius: '999px',
                backgroundColor: modelData.statusColor,
              },
            }),
            el('div', { style: { fontSize: 32, color: '#F5F5F7' } }, modelData.ed25519),
          ),
        ),
        el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '12px', flex: 1 } },
          el('div', { style: labelStyle }, 'MERKLE · RFC 6962'),
          el('div', { style: { fontSize: 32, color: '#F5F5F7' } }, modelData.merkle),
        ),
      ),
      el('div', { style: divider }),
      // Footer row
      el(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          },
        },
        el(
          'div',
          {
            style: {
              fontSize: 20,
              color: modelData.mismatch ? '#F87171' : '#A1A4AE',
            },
          },
          modelData.note,
        ),
        el(
          'div',
          {
            style: {
              fontSize: 22,
              fontFamily: 'monospace',
              color: '#10B981',
            },
          },
          'wireseal.dev/verify',
        ),
      ),
    ),
  );

  return new ImageResponse(tree, {
    width: 1200,
    height: 630,
    headers: {
      'Cache-Control': modelData.cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidReceiptPermalinkId(id)) {
    return renderReceiptCardImage(buildReceiptOgCardModel('Invalid receipt ID'));
  }
  try {
    // The shared lookup checks D1 first and validates the ID and schema on its
    // bounded gateway fallback. Both upstream helpers use manual redirects.
    const [receipt, jwks] = await Promise.all([findReceiptById(id), fetchPublicJwks()]);
    if (receipt?.receiptId !== id) {
      return renderReceiptCardImage(buildReceiptOgCardModel(id));
    }
    const signature = await verifySignatureServerSide(receipt, jwks);
    return renderReceiptCardImage(buildReceiptOgCardModel(id, receipt, signature.status));
  } catch {
    return renderReceiptCardImage(buildReceiptOgCardModel(id));
  }
}
