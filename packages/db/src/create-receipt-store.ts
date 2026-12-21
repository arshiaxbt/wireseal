// SPDX-License-Identifier: AGPL-3.0-only
import { InMemoryReceiptStore, type ReceiptStore } from '@wireseal/shared';
import { D1ReceiptStore, type D1DatabaseLike } from './d1-receipt-store.js';
import { R2ReceiptStore, type R2BucketLike } from './r2-receipt-store.js';

export type ReceiptStoreDriver = 'd1' | 'r2' | 'memory';

export interface CreateReceiptStoreOptions {
  /** Defaults to 'd1' (Zero-Card Cloudflare D1 Free). */
  readonly driver?: ReceiptStoreDriver | string;
  readonly d1?: D1DatabaseLike;
  readonly r2?: R2BucketLike;
}

/**
 * Selects the ReceiptStore driver via RECEIPT_STORE_DRIVER (`d1` default | `r2` V2 | `memory`).
 */
export function createReceiptStore(options: CreateReceiptStoreOptions): ReceiptStore {
  const driver = (options.driver ?? 'd1').trim().toLowerCase();

  switch (driver) {
    case 'd1': {
      if (!options.d1) {
        throw new Error('RECEIPT_STORE_DRIVER=d1 requires a Cloudflare D1 binding (`d1`)');
      }
      return new D1ReceiptStore(options.d1);
    }
    case 'r2': {
      if (!options.r2) {
        throw new Error('RECEIPT_STORE_DRIVER=r2 requires a Cloudflare R2 binding (`r2`)');
      }
      return new R2ReceiptStore(options.r2);
    }
    case 'memory': {
      return new InMemoryReceiptStore();
    }
    default: {
      throw new Error(
        `Unsupported RECEIPT_STORE_DRIVER "${driver}". Expected one of: d1, r2, memory.`,
      );
    }
  }
}
