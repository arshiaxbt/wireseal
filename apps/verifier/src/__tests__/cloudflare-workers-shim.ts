// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Node/Vitest test shim for `cloudflare:workers` `WorkerEntrypoint`.
 * Only mapped via vitest.config.ts alias during unit tests; Cloudflare Workers
 * resolves the native runtime module in dev/staging/production.
 */
export class WorkerEntrypoint<TEnv = unknown> {
  protected readonly ctx: ExecutionContext;
  protected readonly env: TEnv;

  constructor(ctx: ExecutionContext, env: TEnv) {
    this.ctx = ctx;
    this.env = env;
  }
}
