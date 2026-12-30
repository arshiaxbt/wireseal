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
  payload: Record<string, unknown>,
): boolean {
  if (stack && DB_OR_SERVER_STACK_RE.test(stack)) return false;

  const trimmed = message.trim();
  const isFlightConnectionClosed =
    (name === 'Error' || name === 'ClientError') && RSC_CONNECTION_CLOSED_RE.test(trimmed);
  if (isFlightConnectionClosed) {
    return true;
  }

  const hiddenOrUnloading =
    payload.documentHidden === true || payload.pageUnloading === true;
  if (
    hiddenOrUnloading &&
    (name === 'AbortError' ||
      /^(?:The operation was aborted\.?|signal is aborted without reason|Load failed|Failed to fetch)$/i.test(
        trimmed,
      ))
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
    /^Failed to load chunk (?:https?:\/\/[^/\s]+)?\/_next\/static\/chunks\/[^\s]+(?:\s|$)/i.test(message) ||
    /Loading (?:CSS )?chunk [^\s]+ failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message)
  );
}

/** Apply before browser dispatch and again when accepting reports from older clients. */
export function boundaryReport(input: Record<string, unknown>) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const message = typeof input.message === 'string' ? input.message.slice(0, 1_024).trim() : '';
  const stack = typeof input.stack === 'string' ? input.stack.slice(0, 16_384) : undefined;
  if ((!name && !message) || isExternalDomTranslationNoise(name, message) ||
      isClientAbortedRscFlightNoise(name || 'Error', message, stack, input) ||
      isStaleDeployChunkError(name, message, stack)) return null;

  const source = input.source === 'route-error-boundary' || input.source === 'global-error-boundary'
    ? input.source : 'error-boundary';
  return {
    source,
    name: diagnosticErrorName(name),
    route: pageSection(input.route),
    digest: typeof input.digest === 'string' && /^\d{1,10}$/.test(input.digest) ? input.digest : undefined,
    stack: diagnosticBundleStack(stack),
  };
}
