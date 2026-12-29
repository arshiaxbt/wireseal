## Summary

<!-- Describe what this PR changes and why. Link any related issues (e.g. Fixes #123). -->

## Type of Change

- [ ] Bug fix
- [ ] New feature / model catalog update
- [ ] Security hardening / cryptographic verification
- [ ] Documentation / governance / CI

## Checklist

- [ ] I ran `pnpm run check:oss` (SPDX headers, no AGPL-into-Apache imports, no leaked IDs/secrets)
- [ ] I ran `pnpm typecheck`, `pnpm test`, and `pnpm build`
- [ ] New source files include the correct `SPDX-License-Identifier` header (`Apache-2.0` in `packages/shared`, `packages/sdk`, `packages/ai-sdk-provider`, `packages/cli`, `packages/verify-cli`, and `packages/python-sdk`; `AGPL-3.0-only` in `packages/db` and `apps/*`)
- [ ] Changes preserve the **Zero-Operator-AI-Spend** and **`0%` BYOK markup** guarantees
- [ ] I am ready to sign the Harmony-1.0 CLA ([CLA.md](https://github.com/arshiaxbt/wireseal/blob/main/CLA.md)) via the CLA bot comment if this is my first PR
