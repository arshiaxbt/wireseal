# Security Policy

Security and cryptographic verifiability are core to Wireseal. We appreciate
responsible disclosure from researchers and operators and commit to fast,
transparent remediation.

---

## Reporting a Vulnerability

**Please do NOT open a public GitHub issue for security vulnerabilities.**

Instead, report vulnerabilities through either of these private channels:

1. **GitHub Security Advisories (Preferred):** Submit a private report via the
   repository's [**Security -> Advisories -> Report a vulnerability**](https://github.com/arshiaxbt/wireseal/security/advisories/new) page.
2. **Email:** Send an encrypted or plain-text report to
   **`security@wireseal.dev`** with:
   - Affected component (`apps/gateway`, `apps/verifier`, `apps/web`,
     `packages/db`, `packages/shared`, `packages/sdk`,
     `packages/ai-sdk-provider`, `packages/cli`, `packages/verify-cli`, or
     `packages/python-sdk`)
   - Clear reproduction steps or a minimal proof-of-concept request/payload
   - Potential security impact and any suggested mitigation

### Response & Triage SLA

- **Acknowledgement & initial triage:** Within **48 hours** of receipt.
- **Severity assessment & remediation plan:** Within **5 business days** for
  Critical/High issues.
- **Coordinated disclosure:** We coordinate public advisories and credit
  reporters (unless anonymity is requested) once a fix is deployed and released.

---

## In-Scope Security Boundaries

We specifically prioritize reports affecting these security boundaries:

1. **Ed25519 Receipt Signing & JWKS Verification:**
   - Forgery, canonical payload ambiguity, signature malleability, key-ID
     confusion, or replay flaws in `packages/shared`, `packages/sdk`,
     `packages/ai-sdk-provider`, `packages/cli`, `packages/verify-cli`,
     `packages/python-sdk`, `apps/gateway`, or `apps/verifier`.
2. **C2SP `tlog-tiles` / RFC 6962 Merkle Transparency Log:**
   - Inclusion proof bypass, consistency proof bypass, split-view / equivocation
     handling bugs, or checkpoint signature validation flaws.
3. **AES-256-GCM BYOK Credential Vault:**
   - Key derivation, IV/nonce reuse, AAD binding bypass, plaintext leakage in
     logs/errors/telemetry, or cross-tenant BYOK credential access.
4. **SSRF & Upstream Egress Guards:**
   - Bypass of private-IP / loopback / link-local / cloud-metadata egress
     blocks, redirect-chain SSRF, or header smuggling to upstream providers.
5. **Anti-StealC Tool-Call Firewall & Prompt/Response Isolation:**
   - Bypass of dangerous tool-call inspection, covert exfiltration via tool
     arguments, or silent model-swap masking.
6. **Authentication, Rate Limiting & Anti-Bot Controls:**
   - Cloudflare Turnstile verification bypass, Better Auth session/API key
     flaws, Durable Object quota bypass, or internal verifier RPC
     authentication bypass (`WIRESEAL_INTERNAL_SECRET` /
     `INTERNAL_VERIFIER_SECRET`).

## Out of Scope

- Rate limits, model deprecations, or temporary outages caused solely by
  third-party upstream free-tier AI providers.
- Automated scanner noise without a demonstrated security impact.
- Social engineering or physical attacks against contributors.

---

## No Official Token or Cryptocurrency

Wireseal is an open-source AI gateway and has no official cryptocurrency,
memecoin, presale, or ICO on Solana or any other blockchain. Any token using
the Wireseal name, logo, or `wireseal.dev` URL is unauthorized and unaffiliated
with Wireseal; we receive no fees or allocation from it and accept no liability
for losses. The maintainer's only legitimate on-chain address is `0xarshia.eth`,
used solely for voluntary open-source grants and donations
(`https://wireseal.dev/funding.json`). Canonical notice:
`https://wireseal.dev/security#no-token`.

---

## Supported Versions

| Version | Supported |
| --- | --- |
| `8.0.x` / `main` | Yes |
| `< 8.0.0` | No (please upgrade) |
