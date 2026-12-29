// SPDX-License-Identifier: AGPL-3.0-only
import type { D1DatabaseLike } from '@wireseal/db';
import type { Ed25519PublicJwk, QuotaSource, StoredCheckpoint, WiresealReceipt } from '@wireseal/shared';

export interface CloudflareKvBinding {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: Record<string, unknown> },
  ): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface VerifierLiveProofRpcRequest {
  readonly modelId: string;
  readonly prompt?: string;
  readonly nonce: string;
  readonly upstreamOverride?: string;
  readonly quotaSource?: QuotaSource;
  readonly providerApiKey?: string;
  readonly maxTokens?: number;
  readonly includeToolCheck?: boolean;
  readonly skipGlobalStatusMutation?: boolean;
}

export interface VerifierLiveProofRpcResponse {
  readonly ok: true;
  readonly passed: boolean;
  readonly nonce: string;
  readonly challengeBindingSha256?: string;
  readonly checkedAt?: string;
  readonly durationMs?: number;
  readonly receipt: WiresealReceipt;
  readonly merkleCheckpoint?: StoredCheckpoint;
  readonly merkleProof?: {
    readonly index: number;
    readonly treeSize: number;
    readonly leafHashHex: string;
    readonly rootHashBase64: string;
    readonly hashesBase64: readonly string[];
    readonly checkpointNote: string;
    readonly origin: string;
  };
  readonly publicJwk?: Ed25519PublicJwk;
  readonly telemetry?: {
    readonly modelRequested?: string;
    readonly modelServed?: string;
    readonly upstreamProvider?: string;
    readonly upstreamOrigin?: string;
    readonly upstreamModelId?: string;
    readonly upstreamModelRequested?: string;
    readonly upstreamModelReturned?: string;
    readonly probeTrack?: 'track-a-logprob' | 'track-b-behavioral';
    readonly verificationTrack?: string;
    readonly calibrationSource?: string;
    readonly proofTier?: string;
    readonly latencyMs?: number;
    readonly ttftMs?: number | null;
    readonly tokensPerSec?: number | null;
    readonly silentSwapDetected?: boolean;
    readonly silentFallbackDetected?: boolean;
    readonly toolCallSafety?: string;
    readonly logprobsAvailable?: boolean;
    readonly jsDivergence?: number | null;
    readonly logprobDrift?: number | null;
    readonly topTokenLogprob?: number | null;
    readonly apiTailScore?: number | null;
    readonly behavioralScore?: number | null;
    readonly trustScore?: number | { readonly total: number };
    readonly responsePreview?: string;
  };
}

export interface VerifierServiceBinding {
  fetch?: (input: Request | string, init?: RequestInit) => Promise<Response>;
  runLiveProof?: (input: VerifierLiveProofRpcRequest) => Promise<VerifierLiveProofRpcResponse>;
}

export interface GatewayServiceBinding {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface CloudflareExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WiresealCloudflareEnv {
  readonly GATEWAY_KV?: CloudflareKvBinding;
  readonly RECEIPTS_D1?: D1DatabaseLike;
  readonly VERIFIER?: VerifierServiceBinding;
  readonly GATEWAY?: GatewayServiceBinding;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  readonly TWITTER_CLIENT_ID?: string;
  readonly TWITTER_CLIENT_SECRET?: string;
  readonly [key: string]: unknown;
}

/**
 * Safely returns Cloudflare Workers runtime bindings via `@opennextjs/cloudflare`
 * when deployed on Workers, or `null` during local Next.js dev/start/build.
 */
export async function getCloudflareEnv(): Promise<WiresealCloudflareEnv | null> {
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { env } = cf.getCloudflareContext();
    if (env && typeof env === 'object') {
      return env as WiresealCloudflareEnv;
    }
  } catch {
    // Non-Cloudflare runtime (Next.js dev/start/build)
  }
  return null;
}

/**
 * Safely returns the Cloudflare `GATEWAY` Service Binding when deployed on Workers
 * so Worker-to-Worker requests bypass public `*.workers.dev` Error 1042 restrictions.
 */
export async function getGatewayServiceBinding(): Promise<GatewayServiceBinding | null> {
  const cfEnv = await getCloudflareEnv();
  const gateway = cfEnv?.GATEWAY;
  if (gateway && typeof gateway.fetch === 'function') {
    return gateway;
  }
  return null;
}

/**
 * Safely returns Cloudflare Workers `ExecutionContext` (`ctx.waitUntil`) when available.
 */
export async function getCloudflareExecutionContext(): Promise<CloudflareExecutionContextLike | null> {
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { ctx } = cf.getCloudflareContext();
    if (ctx && typeof ctx.waitUntil === 'function') {
      return ctx as CloudflareExecutionContextLike;
    }
  } catch {
    // Non-Cloudflare runtime
  }
  return null;
}

/**
 * Reads an env var from `process.env` with fallback to Cloudflare Workers runtime `env`
 * via `@opennextjs/cloudflare` so OpenNext Worker secrets resolve reliably.
 */
export async function readRuntimeEnvVar(name: string): Promise<string | undefined> {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  const cfEnv = await getCloudflareEnv();
  const val = cfEnv?.[name];
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return undefined;
}
