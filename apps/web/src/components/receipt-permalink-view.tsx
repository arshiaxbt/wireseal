// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, Clock } from 'lucide-react';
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
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import { formatProviderShort } from '@/lib/catalog-utils';
import { localizePath } from '@/lib/i18n/routing';
import type { Locale } from '@/lib/i18n/types';
import { WiresealLogo } from './wireseal-logo';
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

function StatusRow({
  label,
  value,
  detail,
  tone,
}: {
  readonly label: string;
  readonly value: React.ReactNode;
  readonly detail?: React.ReactNode;
  readonly tone?: 'verified' | 'failed' | 'degraded' | 'neutral';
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
    <div className="grid grid-cols-[120px_1fr] items-baseline gap-4 py-3 sm:grid-cols-[180px_1fr]">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className={`font-medium ${toneClass}`}>{value}</span>
        {detail && <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{detail}</span>}
      </dd>
    </div>
  );
}

function TechnicalRow({
  label,
  value,
  mono = false,
}: {
  readonly label: string;
  readonly value: React.ReactNode;
  readonly mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[180px_1fr] sm:items-baseline sm:gap-4">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd
        dir={mono ? 'ltr' : undefined}
        className={
          mono
            ? 'break-all font-mono text-[11px] text-secondary-foreground tabular-nums'
            : 'text-[11px] text-secondary-foreground'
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
  const copy = getReceiptPermalinkCopy(locale);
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
          <span>{copy.backToVerifier}</span>
        </Link>

        <header className="space-y-2 border-b border-border pb-5">
          <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {copy.invalidIdTitle}
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {copy.invalidIdDescBefore}{' '}
            <bdi dir="ltr" className="font-mono text-foreground">
              rcpt_[A-Za-z0-9_-]&#123;8,64&#125;
            </bdi>
            {copy.invalidIdDescAfter}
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
          <span>{copy.backToVerifier}</span>
        </Link>

        <header className="space-y-2 border-b border-border pb-5">
          <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-3.5" aria-hidden="true" />
            <span>{copy.validFormatNotFound}</span>
          </div>
          <h1 dir="ltr" className="break-all font-mono text-lg font-semibold text-foreground sm:text-xl">
            {receiptId}
          </h1>
          <p className="max-w-[64ch] text-xs leading-relaxed text-muted-foreground">
            {copy.notFoundDescBefore}{' '}
            <bdi dir="ltr" className="font-mono text-foreground">
              X-Wireseal-Persist-Receipt: true
            </bdi>
            {copy.notFoundDescAfter}
          </p>
        </header>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <Link
            href={verifyHref}
            className="font-medium text-foreground underline underline-offset-4 hover:text-verified"
          >
            {copy.openVerifyLedger}
          </Link>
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
  const modelFailed = receipt.silentSwapDetected || !modelMatch.ok;

  const zdrStatus: { label: string; tone: 'verified' | 'neutral' | 'degraded' } =
    receipt.zdrEnforced
      ? { label: copy.zdrEnforced, tone: 'verified' }
      : receipt.privacyPolicy === 'zdr'
        ? { label: copy.zdrModelPolicy, tone: 'neutral' }
        : receipt.privacyPolicy === 'upstream-logs-no-train'
          ? { label: copy.logsNoTrain, tone: 'neutral' }
          : { label: copy.nonZdrStandard, tone: 'degraded' };

  const providerText = receipt.upstreamOrigin
    ? `${formatProviderShort(receipt.upstreamProvider)} (${receipt.upstreamOrigin})`
    : formatProviderShort(receipt.upstreamProvider);

  return (
    <article className="mx-auto w-full max-w-3xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <Link
        href={verifyHref}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
        <span>{copy.backToVerifier}</span>
      </Link>

      {/* Swiss Typographic Receipt Header */}
      <header className="space-y-4 border-b border-border pb-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 shrink-0">
              <WiresealLogo size={24} />
            </div>
            <div className="min-w-0 space-y-1">
              <h1 dir="ltr" className="break-all font-mono text-base font-semibold tracking-tight text-foreground sm:text-xl">
                {receipt.modelServed}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                <bdi dir="ltr" className="font-mono text-foreground/90">
                  {formatProviderShort(receipt.upstreamProvider)}
                </bdi>
                <span aria-hidden="true" className="opacity-40">
                  ·
                </span>
                <bdi dir="ltr" className="font-mono tabular-nums">
                  {receipt.latencyMs} {copy.latencyUnit}
                </bdi>
                {typeof receipt.ttftMs === 'number' && (
                  <>
                    <span aria-hidden="true" className="opacity-40">
                      ·
                    </span>
                    <bdi dir="ltr" className="font-mono tabular-nums">
                      {receipt.ttftMs} {copy.latencyUnit} {copy.ttftSuffix}
                    </bdi>
                  </>
                )}
              </div>
              <div dir="ltr" className="break-all font-mono text-[11px] text-muted-foreground">
                {receipt.receiptId}
              </div>
            </div>
          </div>
        </div>

        <ReceiptPermalinkActions
          receipt={receipt}
          permalinkUrl={permalinkUrl}
          badgeMarkdown={badgeMarkdown}
          cliCommand={cliCommand}
          jwks={jwks}
          apiBaseUrl={apiBaseUrl}
          locale={locale}
        />
      </header>

      {/* 4 Separate Honest Verification Rows */}
      <dl className="divide-y divide-border border-b border-border">
        <StatusRow
          label={copy.signatureLabel}
          value={
            sigCheck.status === 'valid' ? (
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{copy.signatureValid}</span>
              </span>
            ) : sigCheck.status === 'missing-key' ? (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{copy.signatureMissingKey}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{copy.signatureInvalid}</span>
              </span>
            )
          }
          detail={<bdi dir="ltr">{sigCheck.kid ?? receipt.keyId}</bdi>}
          tone={
            sigCheck.status === 'valid'
              ? 'verified'
              : sigCheck.status === 'missing-key'
                ? 'neutral'
                : 'failed'
          }
        />

        <StatusRow
          label={copy.modelLabel}
          value={
            receipt.silentSwapDetected
              ? copy.silentSwapDetected
              : modelMatch.ok
                ? copy.modelMatched
                : copy.modelMismatch
          }
          detail={
            <bdi dir="ltr">
              {receipt.modelRequested} → {receipt.modelServed}
            </bdi>
          }
          tone={modelFailed ? 'failed' : 'verified'}
        />

        <StatusRow
          label={copy.merkleLabel}
          value={isCompacted ? copy.merkleCompacted : copy.merklePending}
          detail={
            isCompacted ? (
              <bdi dir="ltr">leaf #{receipt.merkleIndex}</bdi>
            ) : undefined
          }
          tone={isCompacted ? 'verified' : 'neutral'}
        />

        <StatusRow
          label={copy.zdrLabel}
          value={zdrStatus.label}
          tone={zdrStatus.tone}
        />
      </dl>

      {/* Collapsible Technical Proof Details */}
      <details className="group/proof rounded-xl border border-border bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-xs font-medium text-foreground select-none [&::-webkit-details-marker]:hidden">
          <span>{copy.technicalProofToggle} +</span>
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 text-muted-foreground transition-transform duration-150 group-open/proof:rotate-180"
          />
        </summary>

        <div className="border-t border-border/80 px-4 pb-4 pt-1">
          <dl className="divide-y divide-border/70">
            <TechnicalRow label={copy.issuedAt} value={receipt.issuedAt} mono />
            <TechnicalRow label={copy.modelRequested} value={receipt.modelRequested} mono />
            <TechnicalRow label={copy.modelServed} value={receipt.modelServed} mono />
            <TechnicalRow label={copy.upstreamProvider} value={providerText} mono />
            <TechnicalRow
              label={copy.latency}
              value={
                typeof receipt.ttftMs === 'number'
                  ? `${receipt.latencyMs}${copy.latencyUnit} ${copy.totalSuffix} · ${receipt.ttftMs}${copy.latencyUnit} ${copy.ttftSuffix}`
                  : `${receipt.latencyMs}${copy.latencyUnit} ${copy.totalSuffix}`
              }
              mono
            />
            <TechnicalRow
              label={copy.tokens}
              value={`${receipt.promptTokens} ${copy.promptSuffix} · ${receipt.completionTokens} ${copy.completionSuffix}`}
              mono
            />
            <TechnicalRow label={copy.proofTier} value={receipt.proofTier} mono />
            <TechnicalRow label={copy.quotaSource} value={receipt.quotaSource} mono />
            <TechnicalRow
              label={copy.failover}
              value={
                receipt.attemptedProviders && receipt.attemptedProviders.length > 0
                  ? `${receipt.failoverCount}× (${receipt.attemptedProviders.map(formatProviderShort).join(' → ')})`
                  : `${receipt.failoverCount}×`
              }
              mono
            />
            {isCompacted && receipt.merkleRoot && (
              <TechnicalRow label={copy.merkleLabel} value={receipt.merkleRoot} mono />
            )}
            <TechnicalRow label={copy.signingKeyId} value={sigCheck.kid ?? receipt.keyId} mono />
            <TechnicalRow label={copy.requestSha256} value={receipt.requestSha256} mono />
            <TechnicalRow label={copy.responseSha256} value={receipt.responseSha256} mono />
            <TechnicalRow label={copy.ed25519Signature} value={receipt.signature} mono />
          </dl>

          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            {copy.verifyOfflinePrefix}{' '}
            <bdi dir="ltr" className="font-mono text-foreground">
              {cliCommand}
            </bdi>{' '}
            {copy.verifyOfflineMiddle}{' '}
            <a
              href="https://api.wireseal.dev/.well-known/wireseal-jwks.json"
              dir="ltr"
              className="font-mono text-foreground underline underline-offset-4 hover:text-verified"
            >
              /.well-known/wireseal-jwks.json
            </a>
            .
          </p>
        </div>
      </details>
    </article>
  );
}
