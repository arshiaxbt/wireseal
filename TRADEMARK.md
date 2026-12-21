# Wireseal Trademark & Brand Policy

Wireseal is open-source software, and we welcome forks, self-hosted deployments,
independent verifiers, and derivative projects. However, open-source copyright
licenses do **not** grant trademark rights. Protecting the Wireseal marks
ensures users always know whether an endpoint, cryptographic receipt, or package
is operated by the official Wireseal project or by an independent third party.

## 1. Reserved Marks and Brand Assets

The following names, phrases, logos, domains, and package namespaces
(collectively, the **"Wireseal Marks"**) are reserved by the Wireseal project:

- **Wordmarks:** `Wireseal`, `Wireseal Gateway`, `Wireseal Verified`, `Wireseal Sealed`
- **Visual Marks:** The **L6 Threaded Conduit Gate** SVG logo, wordmark lockups,
  favicons, and official brand badges
- **Domains & Official Endpoints:** `wireseal.dev`, `api.wireseal.dev`, and any
  subdomains thereof
- **Package Namespaces:** `@wireseal/*` (including `@wireseal/shared`,
  `@wireseal/db`, `@wireseal/gateway`, `@wireseal/verifier`, `@wireseal/web`)
  and the official `wireseal-verify` npm package identity

## 2. License Relationship (AGPL-3.0 & Apache-2.0)

- **GNU AGPL v3.0 §7(e) (Trademark Non-Grant):** Under Section 7(e) of the GNU
  Affero General Public License v3.0, the copyright license explicitly declines
  to grant rights under trademark law for use of any Wireseal trade names,
  trademarks, or service marks.
- **GNU AGPL v3.0 §7(b) (Attribution Preservation):** Under Section 7(b) of the
  GNU AGPL v3.0, forks and modified versions must preserve reasonable legal
  notices, copyright statements, and author attributions (including `LICENSE`,
  `NOTICE`, and SPDX headers) while marking modified versions clearly as
  different from the original official distribution.
- **Apache License 2.0 §6 (Trademarks):** Section 6 of the Apache License 2.0
  does not grant permission to use Wireseal Marks except as required for
  reasonable and customary use in describing the origin of the Work and
  reproducing the content of the `NOTICE` file.

## 3. Requirements for Forks and Third-Party Hosted Instances

If you fork this repository, publish modified packages, or operate a
third-party hosted instance (commercial or non-commercial):

1. **Rename Your Project and Service:** Choose a distinct project name, domain,
   and package scope that is not confusingly similar to `Wireseal`. Do not
   register domains or npm scopes containing `wireseal` to offer competing
   hosted gateways.
2. **Remove Official Logos and Branding:** Replace the L6 Threaded Conduit Gate
   SVG logo, brand favicons, and `Wireseal Verified` / `Wireseal Sealed` trust
   badges with your own visual identity so users are never misled into
   believing your instance is attested by `wireseal.dev`.
3. **Use Distinct Transparency Log Origins & Signing Keys:** Configure your own
   `WIRESEAL_ORIGIN` / `TLOG_ORIGIN` domain and Ed25519 key pair. Never publish
   receipts claiming the `wireseal.dev/transparency/v1` origin.

## 4. Permitted Nominative Fair Use

You may truthfully refer to Wireseal in plain text without prior written
permission in the following cases:

- **Attribution for Forks and Self-Hosted Instances:** Stating
  `"Powered by Wireseal (unofficial fork)"` or
  `"Built on open-source Wireseal software"` in footers, documentation, or
  README files, provided it is visually subordinate to your own brand and does
  not imply endorsement or official operation.
- **Interoperability & Compatibility:** Describing compatibility with Wireseal
  formats, such as `"Compatible with Wireseal Ed25519 receipt verification"` or
  `"Verifies logs with wireseal-verify"`.
- **Editorial, Academic, and Security Research:** Referring to Wireseal in
  articles, benchmarks, talks, and security disclosures.

## 5. Questions & Permissions

For commercial branding permissions, partnership badges, or trademark
inquiries, contact `legal@wireseal.dev`.
