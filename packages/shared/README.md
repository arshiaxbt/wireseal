<!-- SPDX-License-Identifier: Apache-2.0 -->
# @wireseal/shared

Wireseal's ESM package for model and provider metadata, request headers, receipt verification and the public transparency log. Install it with `npm install @wireseal/shared`. Import the subpath you need, such as `@wireseal/shared/models` or `@wireseal/shared/crypto/receipt`.

## Display log freshness

Read the JSON from `GET /v1/transparency/publication` on your trusted gateway. A failed request or a response other than HTTP 200 should clear the indicator. Recompute the status at display time, even for cached responses.

```js
import { readPublicationStatus, nextPublicationChange } from '@wireseal/shared/publication';

export function publicationIndicator(body, now = Date.now()) {
  const snapshot = readPublicationStatus(body, now);
  return {
    status: snapshot?.status ?? 'unknown',
    recheckAt: snapshot ? nextPublicationChange(snapshot, now) : null,
  };
}
```

`recheckAt` is a Unix timestamp in milliseconds. Re-evaluate the same observation at that time and refresh it while visible. Observations expire after two minutes. A checkpoint or pending receipt aged thirty minutes reaches the `stale` or `overdue` threshold respectively. Missing checkpoint or queue evidence yields `unknown`.

The gateway checks the checkpoint signature. Storage time and queue age are observations. To establish inclusion for a particular receipt, verify its signature and Merkle path against the signed checkpoint. See [the verifier](https://wireseal.dev/verify) and [the verification CLI](https://github.com/arshiaxbt/wireseal/tree/main/packages/verify-cli).

Licensed under Apache-2.0. See `LICENSE` and `NOTICE`.
