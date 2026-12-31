// SPDX-License-Identifier: AGPL-3.0-only
import { diagnosticBundleStack, diagnosticErrorName } from '@wireseal/shared/telemetry/sentry';
import { SUPPORTED_LOCALES } from './i18n/types';

const SECTIONS = new Set([
  'about', 'admin', 'ask', 'chat', 'compare', 'connect', 'contact', 'developers', 'free', 'guides',
  'keys', 'kyoto', 'models', 'oauth', 'observatory', 'playground', 'pricing', 'privacy', 'providers',
  'sandbox', 'security', 'status', 'terms', 'verify',
]);

function pageSection(path: unknown): string | undefined {
  if (typeof path !== 'string' || !path.startsWith('/')) return;
  const [, first, second] = path.split(/[/?#]/, 3);
  const section = SUPPORTED_LOCALES.some((locale) => locale === first) ? second : first;
  if (!section) return '/';
  return SECTIONS.has(section) ? '/' + section : undefined;
}

const RSC_CONNECTION_CLOSED_RE = /^Connection closed\.?$/i;
const DB_OR_SERVER_STACK_RE = /(?:neon|postgres|drizzle|pg-core|database|sql|@wireseal\/db)/i;
const TRANSIENT_CLIENT_NETWORK_RE =
  /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The operation was aborted\.?|signal is aborted without reason|cancelled|canceled)\.?$/i;
const RESIZE_OBSERVER_NOISE_RE = /^ResizeObserver loop\b/i;

function isExternalDomTranslationNoise(name: string, message: string): boolean {
  if (name !== 'NotFoundError') return false;
  return (
    (message.includes('removeChild') && message.includes('not a child of this node')) ||
    (message.includes('insertBefore') && message.includes('not a child of this node')) ||
    message.includes('The object can not be found here')
  );
}

function isClientAbortedRscFlightNoise(
  name: string,
  message: string,
  stack: string | undefined,
): boolean {
  if (stack && DB_OR_SERVER_STACK_RE.test(stack)) return false;

  const trimmed = message.trim();
  if ((name === 'Error' || name === 'ClientError') && RSC_CONNECTION_CLOSED_RE.test(trimmed)) {
    return true;
  }

  if (
    name === 'AbortError' ||
    TRANSIENT_CLIENT_NETWORK_RE.test(trimmed) ||
    RESIZE_OBSERVER_NOISE_RE.test(trimmed)
  ) {
    return true;
  }

  return false;
}

export function isStaleDeployChunkError(
  name: string,
  message: string,
  stack: string | undefined,
): boolean {
  if (stack && DB_OR_SERVER_STACK_RE.test(stack)) return false;
  if (name === 'ChunkLoadError') return true;
  return (
    /Failed to load chunk\b/i.test(message) ||
    /Loading (?:CSS )?chunk\b/i.test(message) ||
    /dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /module factory is not available/i.test(message) ||
    /\bCannot find module\b/i.test(message)
  );
}

function isTurbopackOnlyGenericError(
  diagName: string,
  bundleStack: string,
  validDigest: string | undefined,
): boolean {
  if (diagName !== 'Error' || validDigest || !bundleStack) return false;
  const frames = bundleStack
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    frames.length > 0 &&
    frames.every((frame) => /^at \/_next\/static\/chunks\/turbopack-/i.test(frame))
  );
}

/** Apply before browser dispatch and again when accepting reports from older clients. */
export function boundaryReport(input: Record<string, unknown>) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const message = typeof input.message === 'string' ? input.message.slice(0, 1_024).trim() : '';
  const stack = typeof input.stack === 'string' ? input.stack.slice(0, 16_384) : undefined;
  if (
    (!name && !message) ||
    isExternalDomTranslationNoise(name, message) ||
    isClientAbortedRscFlightNoise(name || 'Error', message, stack) ||
    isStaleDeployChunkError(name, message, stack)
  ) {
    return null;
  }

  const hasServerOrDbStack = Boolean(stack && DB_OR_SERVER_STACK_RE.test(stack));
  const bundleStack = diagnosticBundleStack(stack);
  const validDigest =
    typeof input.digest === 'string' && /^\d{1,10}$/.test(input.digest) ? input.digest : undefined;

  // Drop stackless, digest-less client noise (extensions, crawlers, third-party scripts, aborted fetches).
  if (!bundleStack && !validDigest && !hasServerOrDbStack) {
    return null;
  }

  const diagName = diagnosticErrorName(name);
  if (isTurbopackOnlyGenericError(diagName, bundleStack, validDigest)) {
    return null;
  }

  const source =
    input.source === 'route-error-boundary' || input.source === 'global-error-boundary'
      ? input.source
      : 'error-boundary';
  return {
    source,
    name: diagName,
    route: pageSection(input.route),
    digest: validDigest,
    stack: bundleStack,
  };
}
