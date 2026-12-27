<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Wireseal AI Gateway

Wireseal's official image runs the OpenAI- and Anthropic-compatible gateway as a
non-root user on Linux (amd64 and arm64). It signs inference receipts with Ed25519.

## Run locally

```bash
export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"
docker run --rm -d --name wireseal -p 127.0.0.1:8080:8787 \
  -e WIRESEAL_SELFHOST_API_KEY docker.io/arshiaxbt/wireseal:latest
curl -fsS --retry 5 --retry-all-errors http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

The same image is available from GHCR as `ghcr.io/arshiaxbt/wireseal:latest`.
Port 8080 on the host maps to port 8787 in the container. `/health` checks
liveness. `/ready` checks the receipt signer and returns 503 during shutdown or
if signing is unavailable. Neither probe calls an AI provider.

## Keys and privacy

Send `WIRESEAL_SELFHOST_API_KEY` as a Bearer token on `/v1/*`. For stateless
BYOK, pass your own upstream key separately in `X-Provider-Key`. Wireseal
supports recurring free tiers that require no credit card, adds 0% BYOK markup
and never pools operator-funded keys. Use HTTPS for remote access.

By default, receipts live in memory and the signing key changes on restart.
See the [self-hosting guide](https://github.com/arshiaxbt/wireseal/blob/main/docs/SELF_HOSTING.md)
for persistent signing keys.

[Source](https://github.com/arshiaxbt/wireseal) · [AGPL-3.0-only](https://github.com/arshiaxbt/wireseal/blob/main/LICENSE)
