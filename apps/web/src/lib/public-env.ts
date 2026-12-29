// SPDX-License-Identifier: AGPL-3.0-only

export function getPublicApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://api.wireseal.dev';
}

export function getPublicApiHostDisplay(): string {
  return getPublicApiBaseUrl().replace(/^https?:\/\//, '');
}

export function getPublicAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://wireseal.dev';
}

/** A checkpoint must name the log selected by this build, regardless of its transport. */
export function getPublicTransparencyOrigin(): string {
  return process.env.NEXT_PUBLIC_TLOG_ORIGIN?.trim() || 'wireseal.dev/transparency/v1';
}
