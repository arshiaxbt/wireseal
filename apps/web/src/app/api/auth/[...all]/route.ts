import { toNextJsHandler } from 'better-auth/next-js';
import { getAuth } from '@/lib/auth';

async function handleAuthRequest(request: Request): Promise<Response> {
  const auth = await getAuth(new URL(request.url));
  return auth.handler(request);
}

export const { GET, POST } = toNextJsHandler(handleAuthRequest);
