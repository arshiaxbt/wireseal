// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock } from 'lucide-react';
import { isValidReceiptModelMatch } from '@wireseal/shared/models';
import {
  canonicalReceiptPayload,
  verifyReceipt,
  type Ed25519PublicJwk,
  type WiresealJwks,
} from '@wireseal/shared/crypto/receipt';
import { verifyEd25519Pure } from '@wireseal/shared/crypto/ed25519-verify';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { fetchPublicJwks, findReceiptById } from '@/lib/wireseal-data';
import { getPublicApiBaseUrl } from '@/lib/public-env';
import {
  buildReceiptBadgeMarkdown,
  buildReceiptPermalinkUrl,
  isValidReceiptPermalinkId,
} from '@/lib/trust-badges';
import { formatProviderShort } from '@/lib/catalog-utils';
import { localizePath } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';
import { ReceiptPermalinkActions } from './receipt-permalink-actions';

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function verifySignatureServerSide(
  receipt: WiresealReceipt,
  jwks: WiresealJwks,
): Promise<{ readonly status: 'valid' | 'invalid' | 'missing-key'; readonly kid?: string }> {
  const matching = jwks.keys.filter((k) => k.kid === receipt.keyId);
  const candidates: readonly Ed25519PublicJwk[] = matching.length > 0 ? matching : jwks.keys;
  if (candidates.length === 0) {
    return { status: 'missing-key' };
  }

  const { signature, merkleIndex: _idx, merkleRoot: _root, ...core } = receipt;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = base64UrlToBytes(signature);
  } catch {
    return { status: 'invalid' };
  }
  const messageBytes = new TextEncoder().encode(canonicalReceiptPayload(core));

  for (const jwk of candidates) {
    try {
      const publicKey = await globalThis.crypto.subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'Ed25519', x: jwk.x, ext: true },
        { name: 'Ed25519' },
        true,
        ['verify'],
      );
      if (await verifyReceipt(receipt, publicKey)) {
        return { status: 'valid', kid: jwk.kid };
      }
    } catch {
      try {
        const rawKey = base64UrlToBytes(jwk.x);
        if (await verifyEd25519Pure(sigBytes, messageBytes, rawKey)) {
          return { status: 'valid', kid: jwk.kid };
        }
      } catch {
        // Try next candidate JWK
      }
    }
  }

  return { status: 'invalid' };
}

function LedgerRow({
  label,
  value,
  mono = false,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly tone?: 'verified' | 'failed' | 'degraded';
}) {
  const toneClass =
    tone === 'verified'
      ? 'text-verified'
      : tone === 'failed'
        ? 'text-failed'
        : tone === 'degraded'
          ? 'text-degraded'
          : 'text-foreground';

  return (
    <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[200px_1fr] sm:items-baseline sm:gap-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        dir={mono ? 'ltr' : undefined}
        className={
          mono
            ? `break-all font-mono text-xs tabular-nums ${toneClass}`
            : `text-xs ${toneClass}`
        }
      >
        {value}
      </dd>
    </div>
  );
}

export async function ReceiptPermalinkView({
  receiptId,
  locale = 'en',
}: {
  readonly receiptId: string;
  readonly locale?: Locale;
}) {
  const verifyHref = locale === 'en' ? '/verify' : localizePath('/verify', locale);
  const validFormat = isValidReceiptPermalinkId(receiptId);

  if (!validFormat) {
    return (
      <section className="mx-auto w-full max-w-3xl space-y-6 px-5 py-10 sm:px-8">
        <Link
          href={verifyHref}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
          <span>Back to Verifier</span>
        </Link>

        <header className="space-y-2 border-b border-border pb-5">
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Invalid receipt identifier
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Wireseal receipt IDs follow the format{' '}
            <code dir="ltr" className="font-mono text-foreground">
              rcpt_[A-Za-z0-9_-]&#123;8,64&#125;
            </code>
            . Verify the link and try again from the authenticity center.
          </p>
        </header>
      </section>
    );
  }

  const [receipt, jwks] = await Promise.all([
    findReceiptById(receiptId),
    fetchPublicJwks(),
  ]);

  if (!receipt) {
    return (
      <section className="mx-auto w-full max-w-3xl space-y-6 px-5 py-10 sm:px-8">
        <Link
          href={verifyHref}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
          <span>Back to Verifier</span>
        </Link>

        <header className="space-y-2 border-b border-border pb-5">
          <div className="inline-flex items-center gap-1.5 font-mono text-xs text-degraded">
            <Clock className="size-3.5" aria-hidden="true" />
            <span>Valid format · not found in ReceiptStore</span>
          </div>
          <h1 dir="ltr" className="break-all font-mono text-lg font-semibold text-foreground sm:text-xl">
            {receiptId}
          </h1>
          <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
            This receipt ID is properly formatted, but no matching record is currently persisted.
            Gateway requests default to 1% receipt sampling unless opted in via{' '}
            <code dir="ltr" className="font-mono text-foreground">
              X-Wireseal-Persist-Receipt: true
            </code>
            , and persisted lookup records expire after 7 days.
          </p>
        </header>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <Link
            href={verifyHref}
            className="font-medium text-foreground underline underline-offset-4 hover:text-verified"
          >
            Open /verify ledger
          </Link>
          <a
            href="https://wireseal.dev/api/badge/verified.svg"
            className="font-mono text-muted-foreground hover:text-foreground"
          >
            /api/badge/verified.svg
          </a>
        </div>
      </section>
    );
  }

  const sigCheck = await verifySignatureServerSide(receipt, jwks);
  const modelMatch = isValidReceiptModelMatch(receipt);
  const apiBaseUrl = getPublicApiBaseUrl();
  const permalinkUrl = buildReceiptPermalinkUrl(receipt.receiptId, locale);
  const badgeMarkdown = buildReceiptBadgeMarkdown(receipt.receiptId);
  const cliCommand = `npx wireseal-verify receipt ${receipt.receiptId}`;
  const isCompacted = typeof receipt.merkleIndex === 'number';
  const merkleLabel = isCompacted
    ? `Compacted · leaf #${receipt.merkleIndex}${receipt.merkleRoot ? ` · root ${receipt.merkleRoot}` : ''}`
    : 'Pending 15-minute C2SP Merkle compaction';

  return (
    <article className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <Link
        href={verifyHref}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
        <span>Back to Verifier</span>
      </Link>

      <header className="space-y-3 border-b border-border pb-6">
        <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
          {sigCheck.status === 'valid' ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-verified">
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              Ed25519 signature valid
            </span>
          ) : sigCheck.status === 'missing-key' ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-degraded">
              <Clock className="size-3.5" aria-hidden="true" />
              Public JWK unavailable
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-failed">
              <AlertTriangle className="size-3.5" aria-hidden="true" />
              Ed25519 signature invalid
            </span>
          )}
          <span className="text-border-strong">·</span>
          <span className={receipt.silentSwapDetected || !modelMatch.ok ? 'text-failed' : 'text-verified'}>
            {receipt.silentSwapDetected
              ? 'Silent swap detected'
              : modelMatch.ok
                ? 'Model matched'
                : 'Model mismatch'}
          </span>
          {(receipt.zdrEnforced || receipt.privacyPolicy === 'zdr') && (
            <>
              <span className="text-border-strong">·</span>
              <span className="text-verified">ZDR</span>
            </>
          )}
        </div>

        <h1 dir="ltr" className="break-all font-mono text-lg font-semibold tracking-tight text-foreground sm:text-2xl">
          {receipt.receiptId}
        </h1>

        <ReceiptPermalinkActions
          receipt={receipt}
          permalinkUrl={permalinkUrl}
          badgeMarkdown={badgeMarkdown}
          cliCommand={cliCommand}
          jwks={jwks}
          apiBaseUrl={apiBaseUrl}
        />
      </header>

      <dl className="divide-y divide-border border-b border-border">
        <LedgerRow label="Issued at" value={receipt.issuedAt} mono />
        <LedgerRow label="Model requested" value={receipt.modelRequested} mono />
        <LedgerRow
          label="Model served"
          value={receipt.modelServed}
          mono
          tone={receipt.silentSwapDetected || !modelMatch.ok ? 'failed' : 'verified'}
        />
        <LedgerRow
          label="Upstream provider"
          value={
            receipt.upstreamOrigin
              ? `${formatProviderShort(receipt.upstreamProvider)} (${receipt.upstreamOrigin})`
              : formatProviderShort(receipt.upstreamProvider)
          }
          mono
        />
        <LedgerRow
          label="Latency"
          value={
            typeof receipt.ttftMs === 'number'
              ? `${receipt.latencyMs}ms total · ${receipt.ttftMs}ms TTFT`
              : `${receipt.latencyMs}ms total`
          }
          mono
        />
        <LedgerRow
          label="Tokens"
          value={`${receipt.promptTokens} prompt · ${receipt.completionTokens} completion`}
          mono
        />
        <LedgerRow label="Proof tier" value={receipt.proofTier} mono />
        <LedgerRow label="Quota source" value={receipt.quotaSource} mono />
        <LedgerRow
          label="Privacy policy"
          value={
            receipt.zdrEnforced
              ? 'zdr (enforced)'
              : receipt.privacyPolicy ?? 'standard'
          }
          mono
          tone={receipt.zdrEnforced ? 'verified' : undefined}
        />
        <LedgerRow
          label="Failover"
          value={
            receipt.attemptedProviders && receipt.attemptedProviders.length > 0
              ? `${receipt.failoverCount}× (${receipt.attemptedProviders.map(formatProviderShort).join(' → ')})`
              : `${receipt.failoverCount}×`
          }
          mono
        />
        <LedgerRow label="C2SP Merkle log" value={merkleLabel} mono tone={isCompacted ? 'verified' : undefined} />
        <LedgerRow label="Signing key ID" value={sigCheck.kid ?? receipt.keyId} mono />
        <LedgerRow label="Request SHA-256" value={receipt.requestSha256} mono />
        <LedgerRow label="Response SHA-256" value={receipt.responseSha256} mono />
        <LedgerRow label="Ed25519 signature" value={receipt.signature} mono />
      </dl>

      <div className="space-y-2 text-xs text-muted-foreground">
        <p>
          Independently verify offline via{' '}
          <code dir="ltr" className="font-mono text-foreground">
            {cliCommand}
          </code>{' '}
          using public keys from{' '}
          <a
            href="https://api.wireseal.dev/.well-known/wireseal-jwks.json"
            className="font-mono text-foreground underline underline-offset-4 hover:text-verified"
          >
            /.well-known/wireseal-jwks.json
          </a>
          .
        </p>
      </div>
    </article>
  );
}
