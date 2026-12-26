<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# apps/web — Agent Guidelines

Next.js 16 portal deployed to Cloudflare Workers via `@opennextjs/cloudflare`.

## Key Modules
- `src/lib/email-guard.ts`: Disposable-email blocker (200+ temp-mail domains), per-domain 24h signup cap (3/day for non-major domains), and per-IP/email burst guards before Better Auth Magic Link / Resend.
- `src/lib/credentials-store.ts` & `src/lib/oauth-session.ts`: AES-256-GCM BYOK/OAuth vault writes, `purgeUserCredentialCache`, and `clearGatewayCredentialCooldown`.
- `src/lib/markdown-pages.ts`, `src/app/pricing.md/route.ts`, `src/app/llms.txt/route.ts`, `src/app/llms-full.txt/route.ts`: Machine-readable mirrors for AI agents and `Accept: text/markdown` negotiation.
- `src/components/app-shell-frame.tsx`, `src/components/landing-lusion-flow.tsx`, `src/components/beam-split-models.tsx`, `src/components/chat-workspace.tsx`: Core UI surfaces.

## Critical Invariants
1. **Minimalist UI & Zero AI-Slop:** Preserve Wireseal's clean, low-clutter visual language. Never add redundant badges (e.g. `needs Google AI` / `free cloud` pills next to every model row), duplicate sections, marketing filler, or hardcoded years (`2026`).
2. **Navigation Layout Rules:**
   - Keep **Docs** in the footer alongside Privacy/Terms (not top nav).
   - Keep **Observatory** hidden from primary navigation until steady real traffic warrants exposing it.
   - Keep the `@Wireseal` X link in the footer (`data-footer-x="true"`) and the minimalist `.lusion-star-pill` GitHub star pill on the landing top bar.
3. **Cloudflare Workers Promise Safety:** Never cache unresolved Promises across requests (`wireseal-data.ts`, `skill-markdown.ts`), and keep `no_handle_cross_request_promise_resolution` in `wrangler*.jsonc`.
4. **Anti-Abuse Auth Guard:** Never weaken `email-guard.ts` or allow unvalidated disposable domains to hit Resend Magic Link quotas.
5. **Mirror Parity:** Any update to `/pricing`, features, licensing, or endpoints MUST stay synced across `/pricing.md`, `src/lib/markdown-pages.ts`, `/llms.txt`, and `/llms-full.txt`.

## Verification
```bash
pnpm --filter @wireseal/web typecheck && pnpm --filter @wireseal/web test
```
