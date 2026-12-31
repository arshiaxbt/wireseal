# Wireseal Commercial AGPL-3.0 Dual License

Wireseal uses a hybrid open-core license split: `Apache-2.0` for client SDKs,
providers, shared primitives, and CLI packages, and `AGPL-3.0-only` for server
and web portal workspaces (`apps/gateway`, `apps/verifier`, `apps/web`, and
`packages/db`).

This document explains when you can use Wireseal free of charge under its
open-source licenses and when you need a separate commercial license from the
Wireseal copyright holder.

---

## 1. Already Free (No Commercial License Required)

You do not need a commercial license for any of the following uses:

- **Apache-2.0 Client Packages:** Embedding or distributing `@wireseal/shared`,
  `@wireseal/sdk`, `@wireseal/ai-sdk-provider`, `@wireseal/cli`,
  `wireseal-verify`, or the Python `wireseal` package inside open-source or
  closed-source commercial software, subject to `Apache-2.0` notice and
  attribution requirements.
- **Calling Hosted Wireseal:** Sending traffic from commercial applications to
  `https://api.wireseal.dev` or using `https://wireseal.dev` (`0%` BYOK markup).
- **AGPL-3.0-Only Self-Hosting:** Running or modifying `apps/gateway`,
  `apps/verifier`, `apps/web`, or `packages/db` while complying with
  `AGPL-3.0-only`, including providing the complete corresponding source code of
  your modified deployment to network users under `AGPL-3.0-only`.

---

## 2. When a Commercial License Is Needed

A written commercial dual-license agreement is required if you want to:

- Modify or embed `apps/gateway`, `apps/verifier`, `apps/web`, or `packages/db`
  inside a closed-source commercial product, hosted SaaS, or proprietary
  platform without releasing your modifications under `AGPL-3.0-only`.
- Obtain written commercial license documentation for procurement or compliance
  review, or a scoped commercial support SLA.

---

## 3. Terms & Guarantees

- **No-Core-Gutting Pledge:** Commercial dual-licensing never paywalls or
  removes open-source functionality. Core gateway routing, Ed25519 receipts,
  C2SP Merkle logging, `0%`-markup BYOK vault, all 8 composable modifiers,
  Anti-StealC tool firewall, and portal features remain open source under the
  [No-Core-Gutting Pledge](CONTRIBUTING.md#no-core-gutting-pledge).
- **Zero Token or BYOK Markup:** Commercial licensees pay `0%` BYOK markup and
  `0%` per-token surcharge. You route directly through your own upstream
  provider accounts and keys.
- **Contributor Copyright Clarity:** External pull requests are accepted under
  the Harmony-1.0 Contributor License Agreement ([CLA.md](CLA.md)), which
  expressly grants outbound rights for commercial dual-licensing alongside
  `AGPL-3.0-only` and `Apache-2.0`.
- **Trademarks:** A commercial copyright license does not grant rights to use
  the Wireseal name, Stepped Harness Seal logo, or `wireseal.dev` domains.
  Branding and white-label terms follow [TRADEMARK.md](TRADEMARK.md) unless
  explicitly covered in your written agreement.

---

## 4. Scoping & Settlement

Commercial licenses are scoped directly with the independent Wireseal
maintainer on an annual or multi-year term based on your deployment scope
(single product, internal platform, or OEM distribution). Wireseal does not
offer paid SaaS seat subscriptions.

Settlement is handled directly in **USDC** (on Base, Ethereum, Arbitrum, or
Optimism) to `0xarshia.eth` (`0xcd0b67a61e5e8f4616c19e421e929813b6d947df`), or
via a **Request Finance** USDC invoice for standard business accounting.

---

## 5. Request a Commercial License

Email [`support@wireseal.dev`](mailto:support@wireseal.dev) with:

1. Your organization name and primary technical or legal contact
2. Which workspaces you plan to embed (`apps/gateway`, `apps/verifier`,
   `apps/web`, `packages/db`)
3. Whether the deployment is internal or customer-facing
4. Your preferred license term (annual or multi-year) and whether you need a
   Request Finance USDC invoice

No commercial rights outside `AGPL-3.0-only` or `Apache-2.0` are granted until
a written license agreement is signed by the Wireseal copyright holder and
settled.
