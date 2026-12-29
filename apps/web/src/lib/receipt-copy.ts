// SPDX-License-Identifier: AGPL-3.0-only

/** Keep visible model FAQs, their JSON-LD and Markdown mirrors in sync. */
export const MODEL_RECEIPT_GUIDE =
  'An Ed25519 receipt signs the route and content digests observed by Wireseal. ' +
  'To request storage, send X-Wireseal-Persist-Receipt: true and check X-Wireseal-Receipt-Persistence. ' +
  'Only stored receipts can enter the RFC 6962 C2SP log. Check the inclusion proof separately at /verify or with wireseal-verify.';
