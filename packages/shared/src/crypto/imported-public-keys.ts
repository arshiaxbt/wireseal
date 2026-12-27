// SPDX-License-Identifier: Apache-2.0
// A non-extractable WebCrypto key cannot supply the public bytes needed for
// C2SP key IDs. Retain only the public coordinate for the lifetime of the key.
export const importedPublicKeys = new WeakMap<CryptoKey, string>();
