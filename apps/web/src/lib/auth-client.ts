'use client';

import { createAuthClient } from 'better-auth/react';
import { magicLinkClient } from 'better-auth/client/plugins';
import { apiKeyClient } from '@better-auth/api-key/client';

export const authClient = createAuthClient({
  plugins: [magicLinkClient(), apiKeyClient()],
});

export const { useSession, signIn, signOut } = authClient;
