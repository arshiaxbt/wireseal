<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Wireseal AI Gateway

Wireseal's official image runs the OpenAI- and Anthropic-compatible gateway as a
non-root user on Linux (amd64 and arm64). It signs inference receipts with Ed25519.

**The default standalone mode is ephemeral.** Restarting the process discards
in-memory receipts and replaces the temporary signing key.

## Run locally

```bash
docker pull ghcr.io/arshiaxbt/wireseal:latest
export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"
docker run --rm -d --name wireseal -p 127.0.0.1:8080:8787 \
  -e WIRESEAL_SELFHOST_API_KEY ghcr.io/arshiaxbt/wireseal:latest
curl -fsS --retry 5 --retry-all-errors http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

GHCR is the canonical registry. Publishing to the optional Docker Hub mirror
is enabled once both Docker Hub credentials are configured in CI.
Port 8080 on the host maps to port 8787 in the container. `/health` checks
liveness. `/ready` checks the receipt signer and returns 503 during shutdown or
if signing is unavailable. Neither probe calls an AI provider.

## Keys and privacy

Send `WIRESEAL_SELFHOST_API_KEY` as a Bearer token on `/v1/*`. For stateless
BYOK, pass your own upstream key separately in `X-Provider-Key`. Wireseal
supports recurring free tiers that require no credit card, adds 0% BYOK markup
and never pools operator-funded keys. Use HTTPS for remote access.

## Storage and signing keys

- **Demo mode** uses `RECEIPT_STORE_DRIVER=memory`. Even receipts explicitly
  requested with `X-Wireseal-Persist-Receipt: true` last only for this process.
  The Render blueprint also uses memory.
- **Stable identity** requires a persistent `WIRESEAL_ED25519_PRIVATE_KEY`
  (base64 PKCS#8) and a unique `WIRESEAL_ED25519_KEY_ID`. Store the key as a
  deployment secret. Set `ALLOW_EPHEMERAL_SIGNING_KEY=false` to fail readiness
  when the key is missing. Keep older public keys available during rotation.
- **Durable receipt history** requires a receipt store binding. Deploy the
  gateway and verifier Workers with D1 (`RECEIPTS_D1`) or R2 (`RECEIPTS_R2`)
  and the corresponding `RECEIPT_STORE_DRIVER` (`d1` or `r2`). The standalone
  image does not supply these bindings. A mounted volume, a signing key or a
  Postgres vault alone leaves the memory store ephemeral.

See the [self-hosting guide](https://github.com/arshiaxbt/wireseal/blob/main/docs/SELF_HOSTING.md)
for key generation and Worker setup.

[Source](https://github.com/arshiaxbt/wireseal) · [AGPL-3.0-only](https://github.com/arshiaxbt/wireseal/blob/main/LICENSE)
