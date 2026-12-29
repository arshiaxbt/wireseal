// SPDX-License-Identifier: AGPL-3.0-only
import { WorkerEntrypoint } from 'cloudflare:workers';
import { GATEWAY_VERSION } from '@wireseal/shared/discovery';
import { captureSentryException, diagnosticErrorType } from '@wireseal/shared/telemetry/sentry';
import { createVerifierApp, type VerifierAppDependencies } from './app.js';
import { runBatchCompaction } from './cron/compactor.js';
import { sendVerifierHeartbeat } from './lib/heartbeat.js';
import { executeLiveProof, LiveProofError } from './lib/live-proof.js';
import { runScheduledTask } from './scheduler.js';
import type {
  CompactionSummary,
  LiveProofRequest,
  LiveProofResponse,
  VerifierEnv,
} from './types.js';

const defaultApp = createVerifierApp();

/**
 * Cloudflare WorkerEntrypoint for `@wireseal/verifier` (V3.0).
 *
 * - Exposes zero-latency Service Binding RPC methods `runLiveProof(...)` & `runCompaction(...)`
 * - Serves `GET /health`, `GET /.well-known/wireseal-jwks.json`, `POST /internal/live-proof`,
 *   and `POST /internal/compact` (timing-safe `INTERNAL_VERIFIER_SECRET` auth)
 * - Handles zero-token `scheduled()` 15-minute Cron Trigger (`* / 15 * * * *`) for batch C2SP
 *   Merkle compaction, 7-day D1 receipt pruning, and consolidated `models:status:latest` publishing.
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
    const handledWork = work.then(
      (summary) => {
        const heartbeatUrl = this.env?.VERIFIER_HEARTBEAT_URL?.trim();
        if (summary.action === 'compact-batch' && heartbeatUrl) {
          const ping = sendVerifierHeartbeat(heartbeatUrl, this.deps.fetchFn).catch(() => false);
          if (this.ctx && typeof this.ctx.waitUntil === 'function') {
            this.ctx.waitUntil(ping);
          } else {
            void ping;
          }
        }
        return summary;
      },
      (err) => {
        const dsn = this.env?.SENTRY_DSN?.trim();
        if (dsn) {
          const sentryFetch: typeof fetch | undefined = this.deps.fetchFn
            ? ((input: RequestInfo | URL, init?: RequestInit) =>
                this.deps.fetchFn!(
                  typeof input === 'string' || input instanceof URL ? input : input.url,
                  init,
                )) as typeof fetch
            : undefined;
          const report = captureSentryException(
            dsn,
            err,
            {
              service: 'wireseal-verifier',
              environment: this.env?.ENVIRONMENT ?? 'dev',
              release: GATEWAY_VERSION,
              omitExceptionDetails: true,
              tags: {
                trigger: 'scheduled',
                cron: controller.cron,
              },
            },
            sentryFetch,
          ).catch(() => false);
          if (this.ctx && typeof this.ctx.waitUntil === 'function') {
            this.ctx.waitUntil(report);
          } else {
            void report;
          }
        }
        throw new Error(`Verifier scheduled task failed (${diagnosticErrorType(err)})`);
      },
    );
    if (this.ctx && typeof this.ctx.waitUntil === 'function') {
      this.ctx.waitUntil(handledWork.catch(() => undefined));
    }
    await handledWork;
  }

  /**
   * Cloudflare Service Binding RPC: executes a zero-token batch C2SP Merkle compaction,
   * 7-day receipt prune, and `models:status:latest` KV publish.
   */
  async runCompaction(options?: {
    readonly batchLimit?: number;
    readonly retentionDays?: number;
  }): Promise<CompactionSummary> {
    return runBatchCompaction({
      env: this.env,
      store: this.deps.store,
      fetchFn: this.deps.fetchFn,
      batchLimit: options?.batchLimit,
      retentionDays: options?.retentionDays,
    }).catch((err) => {
      throw new Error(`Verifier compaction failed (${diagnosticErrorType(err)})`);
    });
  }

  /**
   * Cloudflare Service Binding RPC: executes a real caller-BYOK minimal-token live challenge
   * bound to `nonce`, signs a V3.0 Ed25519 receipt, appends it to the C2SP Merkle log,
   * refreshes `models:status:latest`, and returns receipt + checkpoint + Merkle proof + telemetry.
   */
  async runLiveProof(input: LiveProofRequest): Promise<LiveProofResponse> {
    return executeLiveProof({
      env: this.env,
      request: input,
      invoker: this.deps.invoker,
      store: this.deps.store,
      fetchFn: this.deps.fetchFn,
    }).catch((err) => {
      if (err instanceof LiveProofError) throw err;
      throw new LiveProofError(502, 'upstream_error', 'Live proof unavailable.');
    });
  }
}

export default VerifierEntrypoint;

export * from './types.js';
export * from './app.js';
export * from './cron/compactor.js';
export * from './lib/heartbeat.js';
export * from './lib/live-proof.js';
export * from './merkle-publisher.js';
export * from './scheduler.js';
export * from './lib/crypto-keys.js';
export * from './lib/upstream-client.js';
export * from './probes/baselines.js';
export * from './probes/logprob-tracker.js';
export * from './probes/behavioral-probe.js';
export * from './probes/tool-verifier.js';
export * from './probes/runner.js';
