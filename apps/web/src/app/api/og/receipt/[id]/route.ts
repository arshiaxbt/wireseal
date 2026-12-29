// SPDX-License-Identifier: AGPL-3.0-only
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import { verifySignatureServerSide } from '@/lib/receipt-signature';
import { SEAL_LEFT, SEAL_RIGHT } from '@/lib/seal-geometry';
import { escapeSvgXml, isValidReceiptPermalinkId } from '@/lib/trust-badges';
import { fetchPublicJwks, findReceiptById } from '@/lib/wireseal-data';

const headers = {
  'Content-Type': 'image/svg+xml; charset=utf-8',
  'Cache-Control': 'public, max-age=300, s-maxage=3600',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

function label(text: string, limit: number) {
  // Bound layout before escaping, removing invalid XML characters and bidi controls.
  const clean = Array.from(text.replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]/gu, ' '));
  return escapeSvgXml(
    clean.length > limit ? clean.slice(0, limit - 1).join('') + '…' : clean.join(''),
  );
}

function card(
  id: string,
  receipt?: WiresealReceipt,
  signature?: 'valid' | 'invalid' | 'missing-key',
) {
  const valid = signature === 'valid';
  const mismatch = receipt && (receipt.silentSwapDetected || !isValidReceiptModelMatch(receipt).ok);
  const model = receipt ? receipt.modelServed : 'Receipt unavailable';
  const provider = receipt ? receipt.upstreamProvider : 'Unknown';
  const ed25519 = valid
    ? 'Signature valid'
    : signature === 'invalid'
      ? 'Invalid signature'
      : 'Unchecked';
  // Index metadata is outside the signed payload. Leave the core unlit until a browser verifies the path.
  const merkle = !receipt
    ? 'Unchecked'
    : receipt.merkleIndex == null
      ? 'Awaiting compaction'
      : `Index #${receipt.merkleIndex}`;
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

  return new Response(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img">
  <title>Wireseal receipt · ${label(id, 69)}</title>
  <rect width="1200" height="630" fill="#050608"/>
  <rect x="28" y="28" width="1144" height="574" rx="26" fill="none" stroke="#26282E"/>
  <g transform="translate(52 43) scale(1.3)" fill="#F5F5F7">
    <path d="${SEAL_LEFT}"/><path d="${SEAL_RIGHT}"/>
    <rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#464950"/>
  </g>
  <g font-family="Arial,sans-serif" fill="#F5F5F7">
    <text x="146" y="98" font-size="38" font-weight="bold">Wireseal</text>
    <rect x="906" y="62" width="218" height="48" rx="24" fill="#0B1413" stroke="#264139"/>
    <text x="1015" y="94" font-size="22" text-anchor="middle" fill="${valid && receipt?.zdrEnforced ? '#10B981' : '#C7CBD6'}">${zdr}</text>
    <path d="M76 141H1124 M76 345H1124 M76 499H1124" stroke="#27292E"/>
    <g font-family="monospace" font-size="19" letter-spacing="2" fill="#A1A4AE">
      <text x="76" y="188">RECEIPT ID</text>
      <text x="76" y="276">MODEL SERVED</text>
      <text x="821" y="276">PROVIDER</text>
      <text x="76" y="395">Ed25519</text>
      <text x="620" y="395">MERKLE · RFC 6962</text>
    </g>
    <g font-family="monospace">
      <text x="76" y="226" font-size="23">${label(id, 69)}</text>
      <text x="76" y="318" font-size="${model.length > 33 ? 22 : 32}">${label(model, 51)}</text>
      <text x="821" y="318" font-size="22">${label(provider, 21)}</text>
    </g>
    <circle cx="87" cy="439" r="8" fill="${valid ? '#10B981' : signature === 'invalid' ? '#EF4444' : '#7C8191'}"/>
    <text x="110" y="450" font-size="34">${ed25519}</text>
    <text x="620" y="450" font-size="34">${label(merkle, 28)}</text>
    <text x="76" y="558" font-size="20" fill="${mismatch ? '#EF4444' : '#A1A4AE'}">${note}</text>
    <text x="1124" y="558" font-family="monospace" font-size="23" text-anchor="end" fill="#10B981">wireseal.dev/verify</text>
  </g>
</svg>`,
    { headers },
  );
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidReceiptPermalinkId(id)) return card('Invalid receipt ID');
  try {
    // The shared lookup checks D1 first and validates the ID and schema on its
    // bounded gateway fallback. Both upstream helpers use manual redirects.
    const [receipt, jwks] = await Promise.all([findReceiptById(id), fetchPublicJwks()]);
    if (receipt?.receiptId !== id) return card(id);
    const signature = await verifySignatureServerSide(receipt, jwks);
    return card(id, receipt, signature.status);
  } catch {
    return card(id);
  }
}
