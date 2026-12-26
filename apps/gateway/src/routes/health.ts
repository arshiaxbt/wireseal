// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION } from '@wireseal/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../env.js';

export const healthRoute = new Hono<AppEnv>().get('/health', (c) => {
  return c.json(
    {
      ok: true,
      service: 'wireseal-gateway',
      version: GATEWAY_VERSION,
      environment: c.env.ENVIRONMENT ?? 'dev',
      receiptStoreDriver: c.env.RECEIPT_STORE_DRIVER ?? 'd1',
      timestamp: new Date(c.get('runtime').now()).toISOString(),
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
});
