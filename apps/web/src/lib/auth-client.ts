'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { createAuthClient } from 'better-auth/react';
import { magicLinkClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  plugins: [magicLinkClient()],
});

export const { useSession, signIn, signOut, linkSocial } = authClient;
