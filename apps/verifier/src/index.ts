import { WorkerEntrypoint } from 'cloudflare:workers';
import { createVerifierApp, type VerifierAppDependencies } from './app.js';
import { executeLiveProof } from './live-proof.js';
import { runScheduledTask } from './scheduler.js';
import type { LiveProofRequest, LiveProofResponse, VerifierEnv } from './types.js';

const defaultApp = createVerifierApp();

/**
 * Cloudflare WorkerEntrypoint for `@wireseal/verifier`.
 *
 * - Exposes zero-latency Service Binding RPC method `runLiveProof(...)` for `apps/web`
 * - Serves `POST /internal/live-proof` (timing-safe secret auth) for Vercel Hobby fallback
 * - Handles staggered `scheduled()` Cron Triggers (`every 15 min` probes + daily `0 3 * * *` pruning)
 */
export class VerifierEntrypoint extends WorkerEntrypoint<VerifierEnv> {
  private deps: VerifierAppDependencies = {};

  /**
   * Optional test-only dependency hook for injecting mocked upstreams / SQLite D1 stores.
   */
  configureDependenciesForTest(deps: VerifierAppDependencies): void {
    this.deps = deps;
  }

  override async fetch(request: Request): Promise<Response> {
    const app =
      Object.keys(this.deps).length > 0 ? createVerifierApp(this.deps) : defaultApp;
    return app.fetch(request, this.env, this.ctx);
  }

  override async scheduled(controller: ScheduledController): Promise<void> {
    const work = runScheduledTask({
      cron: controller.cron,
      env: this.env,
      invoker: this.deps.invoker,
      store: this.deps.store,
      dbWriter: this.deps.dbWriter,
      fetchFn: this.deps.fetchFn,
    });
    if (this.ctx && typeof this.ctx.waitUntil === 'function') {
      this.ctx.waitUntil(work);
    }
    await work;
  }

  /**
   * Cloudflare Service Binding RPC: executes a fresh, non-cached live challenge bound
   * to the caller's cryptographic `nonce`, signs the Ed25519 receipt, appends it to
   * the C2SP Merkle transparency log, and returns receipt + Merkle inclusion proof + telemetry.
   */
  async runLiveProof(input: LiveProofRequest): Promise<LiveProofResponse> {
    return executeLiveProof({
      env: this.env,
      request: input,
      invoker: this.deps.invoker,
      store: this.deps.store,
      fetchFn: this.deps.fetchFn,
    });
  }
}

export default VerifierEntrypoint;

export * from './types.js';
export * from './app.js';
export * from './live-proof.js';
export * from './merkle-publisher.js';
export * from './scheduler.js';
export * from './lib/crypto-keys.js';
export * from './lib/upstream-client.js';
export * from './probes/baselines.js';
export * from './probes/logprob-tracker.js';
export * from './probes/behavioral-probe.js';
export * from './probes/tool-verifier.js';
export * from './probes/runner.js';
