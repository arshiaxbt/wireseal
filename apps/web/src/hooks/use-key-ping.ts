// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { inspectActivation, type ActivationProof } from '@/lib/activation-proof';
import { mediaActivationTest } from '@/lib/activation-media';
import { activationRecovery } from '@/lib/activation-recovery';
import { useI18n } from '@/lib/i18n/context';
import { trackFunnelEvent } from '@/lib/analytics';
import { formatMessage } from '@/lib/i18n';

interface GatewayPingState {
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly upstreamProvider?: string | null;
  readonly modelServed?: string | null;
  readonly toolCallSafety?: string | null;
  readonly zdrEnforced?: boolean;
  readonly receiptId?: string | null;
  readonly receipt?: WiresealReceipt;
  readonly proof?: ActivationProof;
  readonly signature?: string | null;
  readonly requestSha256?: string;
  readonly responseSha256?: string;
  readonly modelRequested?: string;
  readonly modelRequestedHeader?: string | null;
  readonly code?: string;
  readonly error?: string;
  readonly needsProvider?: boolean;
}

export function useKeyPing(options: {
  currentKey: string | null;
  keyId?: string;
  owner: string | null;
  strictTest: boolean;
  firstModel: string | null;
  jwks: WiresealJwks;
  apiBaseUrl: string;
  errPingFailed: string;
  errPingNetwork: string;
}) {
  const { currentKey, owner, strictTest, firstModel, jwks, apiBaseUrl, errPingFailed, errPingNetwork } = options;
  const { t } = useI18n();
  const media = mediaActivationTest(firstModel, strictTest, t.extras.connect.mediaTest);
  const testModel = media?.testModel ?? firstModel;
  const keyId = currentKey ? undefined : options.keyId;
  const pingRef = React.useRef<AbortController | null>(null);
  const [pinging, setPinging] = React.useState(false);
  const [pingState, setPingState] = React.useState<GatewayPingState>({ connected: false });
  const resetPing = React.useCallback(() => {
    pingRef.current?.abort();
    pingRef.current = null;
    setPinging(false);
    setPingState({ connected: false });
  }, []);

  // Retire both the request and its evidence on an account, key or policy change.
  const context = React.useMemo(
    () => ({ owner, currentKey, keyId, strictTest, firstModel, apiBaseUrl }),
    [owner, currentKey, keyId, strictTest, firstModel, apiBaseUrl],
  );
  const [previous, setPrevious] = React.useState(context);
  if (previous !== context) {
    setPrevious(context);
    setPingState({ connected: false });
    setPinging(false);
  }
  React.useLayoutEffect(() => () => {
    pingRef.current?.abort();
    pingRef.current = null;
  }, [context]);

  async function runPing(isFirstRequest: boolean, headers?: HeadersInit) {
    if (!owner || pingRef.current) return;
    const controller = new AbortController();
    pingRef.current = controller;
    setPinging(true);
    setPingState({ connected: false });
    if (isFirstRequest) {
      void trackFunnelEvent('wireseal_first_test_started', { zdrEnforced: strictTest });
    }
    try {
      const { response: res, rawResponseBody } = await fetchBoundedText(fetch, '/api/keys', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'ping',
          ...(isFirstRequest ? { firstRequest: true, model: testModel || undefined } : {}),
          ...(currentKey ? { apiKey: currentKey } : { keyId }),
          ...(strictTest ? { zdrOnly: true } : {}),
        }),
      }, { timeoutMs: isFirstRequest ? 25_000 : 60_000, maxBytes: 512 * 1024, readErrorBody: true });
      if (controller.signal.aborted) return;
      let data: GatewayPingState | null = null;
      try {
        if (rawResponseBody) data = JSON.parse(rawResponseBody) as GatewayPingState;
      } catch {
        // A proxy can return an HTML error page with a useful status and Retry-After.
      }
      if (!res.ok || data?.connected !== true || (strictTest && data.zdrEnforced !== true) ||
          [data.upstreamProvider, data.modelServed, data.receiptId].some(v => v != null && typeof v !== 'string') ||
          (data.latencyMs !== undefined && (!Number.isFinite(data.latencyMs) || data.latencyMs < 0))) {
        const recovery = activationRecovery(t.extras, res, data?.code);
        setPingState({
          connected: false,
          needsProvider: recovery?.needsProvider,
          error: recovery?.message ?? (typeof data?.error === 'string' && data.error.trim()
            ? data.error : formatMessage(errPingFailed, { status: res.ok ? 502 : res.status })),
        });
        return;
      }
      const received = {
        connected: true,
        latencyMs: data.latencyMs,
        upstreamProvider: data.upstreamProvider,
        modelServed: data.modelServed,
        toolCallSafety: data.toolCallSafety,
        zdrEnforced: data.zdrEnforced,
        receiptId: data.receiptId,
      };
      setPingState(received);
      let proof: ActivationProof | undefined;
      if (data.receiptId && data.modelRequested && data.requestSha256 && data.responseSha256) {
        proof = await inspectActivation({
          receiptId: data.receiptId,
          signature: data.signature ?? null,
          modelRequested: (isFirstRequest && testModel) || data.modelRequested,
          modelRequestedHeader: data.modelRequestedHeader,
          modelServed: data.modelServed,
          upstreamProvider: data.upstreamProvider,
          requireZdr: strictTest || data.zdrEnforced === true,
          requestSha256: data.requestSha256,
          responseSha256: data.responseSha256,
        }, jwks, apiBaseUrl, controller.signal, data.receipt);
        if (controller.signal.aborted) return;
        setPingState({ ...received, proof, receipt: proof.state === 'verified' ? proof.receipt : undefined });
      }
      if (isFirstRequest) {
        void trackFunnelEvent('wireseal_first_gateway_completed', {
          zdrEnforced: Boolean(data.zdrEnforced),
          receiptVerified: proof?.state === 'verified',
          ...(data.latencyMs !== undefined ? { latencyMs: Math.round(data.latencyMs) } : {}),
        });
      }
      return true;
    } catch (error) {
      if (controller.signal.aborted) return;
      setPingState({
        connected: false,
        error: error instanceof Error && error.name === 'TimeoutError' ? t.extras.connect.testTimeout : errPingNetwork,
      });
    } finally {
      if (pingRef.current === controller) {
        pingRef.current = null;
        setPinging(false);
      }
    }
  }

  return { pingState, pinging, resetPing, runPing, mediaNote: media?.note };
}
