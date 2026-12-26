// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkMagicLinkEmailGuard,
  isDisposableEmailDomain,
  MAX_MAGIC_LINK_PER_EMAIL_HOUR,
  MAX_MAGIC_LINK_PER_IP_HOUR,
  resetMagicLinkGuardForTests,
} from '@/lib/email-guard';
import { POST as authPost } from '@/app/api/auth/[...all]/route';

describe('V84: Disposable email blocking & Magic Link abuse guard', () => {
  beforeEach(() => {
    resetMagicLinkGuardForTests();
  });

  it('blocks observed disposable/burner domains and subdomains while allowing real providers', () => {
    const blocked = [
      'bot1@shitty.email',
      'user@sub.shitty.email',
      'spam@digital.tempmail.cloud',
      'test@addyourdoaminhere.store',
      'test@addyourcustomdoaminhere.store',
      'test@pemoteusonourweb.online',
      'test@advertisehereon.tech',
      'test@displayme.store',
      'test@buyaitools.site',
      'x@mailinator.com',
      'y@10minutemail.com',
      'z@guerrillamail.com',
      'w@random.tempmail.xyz',
    ];
    for (const email of blocked) {
      expect(isDisposableEmailDomain(email), `expected blocked: ${email}`).toBe(true);
    }

    const allowed = [
      'realuser@gmail.com',
      'dev@proton.me',
      'privacy@mozmail.com',
      'relay@privaterelay.appleid.com',
      'founder@wireseal.dev',
      'engineer@acme-company.io',
      'test@example.com',
    ];
    for (const email of allowed) {
      expect(isDisposableEmailDomain(email), `expected allowed: ${email}`).toBe(false);
    }
  });

  it('enforces per-email and per-IP sliding window limits cleanly without KV writes', async () => {
    const t0 = 1_750_000_000_000;
    for (let i = 0; i < MAX_MAGIC_LINK_PER_EMAIL_HOUR; i++) {
      const res = await checkMagicLinkEmailGuard({
        email: 'repeat@gmail.com',
        clientIp: `198.51.100.${i + 1}`,
        nowMs: t0 + i * 1000,
      });
      expect(res.ok).toBe(true);
    }
    const overEmail = await checkMagicLinkEmailGuard({
      email: 'repeat@gmail.com',
      clientIp: '198.51.100.99',
      nowMs: t0 + 10_000,
    });
    expect(overEmail.ok).toBe(false);
    expect(overEmail.status).toBe(429);
    expect(overEmail.code).toBe('magic_link_email_rate_limited');

    for (let i = 0; i < MAX_MAGIC_LINK_PER_IP_HOUR; i++) {
      const res = await checkMagicLinkEmailGuard({
        email: `distinct-${i}@gmail.com`,
        clientIp: '203.0.113.42',
        nowMs: t0 + i * 1000,
      });
      expect(res.ok).toBe(true);
    }
    const overIp = await checkMagicLinkEmailGuard({
      email: 'distinct-over@gmail.com',
      clientIp: '203.0.113.42',
      nowMs: t0 + 20_000,
    });
    expect(overIp.ok).toBe(false);
    expect(overIp.status).toBe(429);
    expect(overIp.code).toBe('magic_link_ip_rate_limited');
  });

  it('fast-rejects disposable emails on POST /api/auth/sign-in/magic-link with HTTP 403', async () => {
    const req = new Request('https://wireseal.dev/api/auth/sign-in/magic-link', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.77',
      },
      body: JSON.stringify({
        email: 'farmer42@shitty.email',
        callbackURL: '/keys',
      }),
    });
    const res = await authPost(req);
    expect(res.status).toBe(403);
    const json = (await res.json()) as { code?: string; message?: string };
    expect(json.code).toBe('disposable_email_blocked');
    expect(json.message).toContain('GitHub');
  });
});
