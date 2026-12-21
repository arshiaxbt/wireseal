// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Minimal Node.js Vitest shim for `cloudflare:workers` `DurableObject` base class.
 * At Cloudflare Workers runtime, Wrangler uses the real built-in `cloudflare:workers` module.
 */
export class DurableObject<Env = unknown> {
  protected readonly ctx: DurableObjectState;
  protected readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  fetch(_request: Request): Response | Promise<Response> {
    return new Response('Not Implemented', { status: 501 });
  }
}
