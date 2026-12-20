import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { getGatewayJwks, SigningKeyUnavailableError } from '../lib/signing.js';

export const jwksRoute = new Hono<AppEnv>().get('/.well-known/wireseal-jwks.json', async (c) => {
  try {
    const jwks = await getGatewayJwks(c.env);
    return new Response(JSON.stringify(jwks), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=3600',
      },
    });
  } catch (err) {
    if (err instanceof SigningKeyUnavailableError) {
      return c.json(
        {
          error: {
            message: err.message,
            type: 'server_error',
            code: 'signing_key_unavailable',
          },
        },
        503,
      );
    }
    throw err;
  }
});
