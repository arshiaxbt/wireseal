// SPDX-License-Identifier: AGPL-3.0-only
import { createNeonHttpDb } from '@wireseal/db';
import { sql } from 'drizzle-orm';

/**
 * Curated disposable / burner / temp-mail domains blocked from consuming
 * transactional email quota on Magic Link sign-in and email account linking.
 */
export const DISPOSABLE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  // Domains observed in live automated signup bursts against Wireseal
  'shitty.email',
  'tempmail.cloud',
  'advertisehereon.tech',
  'pemoteusonourweb.online',
  'pemoteusonourweb.sbs',
  'addyourdoaminhere.sbs',
  'addyourdoaminhere.site',
  'addyourdoaminhere.store',
  'addyourcustomdoaminhere.store',
  'displayme.store',
  'buyaitools.site',
  'aleenapoci.com',
  'nexqoria.store',
  'kallokarlabahi.online',
  'qevnaro.store',
  'guetshb.store',
  'gurmerly.online',
  'imlimikom.store',
  'hccpcar.com',
  'kochiiwa.my.id',
  'yegetables.com',
  // Mainstream disposable / temp-mail services
  'mailinator.com',
  'mailinator2.com',
  'notmailinator.com',
  'mailin8r.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'guerrillamail.net',
  'guerrillamail.biz',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  '10minutemail.com',
  '10minutemail.net',
  '10minutemail.org',
  '10minmail.com',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'cool.fr.nf',
  'jetable.org',
  'nospam.ze.tc',
  'nomail.xl.cx',
  'mega.zik.dj',
  'speed.1s.fr',
  'courriel.fr.nf',
  'moncourrier.fr.nf',
  'monemail.fr.nf',
  'monmail.fr.nf',
  'temp-mail.org',
  'temp-mail.io',
  'tempmail.com',
  'tempmail.net',
  'tempmail.org',
  'tempmail.de',
  'tempmail.plus',
  'tempmailo.com',
  'tempmail2.com',
  'tempmaildemo.com',
  'tempmailer.com',
  'tmpmail.org',
  'tmpmail.net',
  'throwawaymail.com',
  'throwaway.email',
  'trashmail.com',
  'trashmail.net',
  'trashmail.org',
  'trashmail.me',
  'trashmail.de',
  'trash-mail.at',
  'trash-mail.com',
  'trash-mail.de',
  'trashymail.com',
  'trashdevil.com',
  'mytrashmail.com',
  'maildrop.cc',
  'getnada.com',
  'nada.email',
  'nada.ltd',
  'mohmal.com',
  'dispostable.com',
  'burnermail.io',
  'emailondeck.com',
  'fakemail.net',
  'fakemailgenerator.com',
  'mailnesia.com',
  'getairmail.com',
  'mintemail.com',
  'mytemp.email',
  'harakirimail.com',
  'crazymailing.com',
  'mailcatch.com',
  'inboxbear.com',
  'dropmail.me',
  'tempinbox.com',
  'tempinbox.co.uk',
  'temporaryinbox.com',
  'temporaryemail.net',
  'temporaryforwarding.com',
  'moakt.com',
  'moakt.ws',
  'moakt.cc',
  'emailfake.com',
  'generator.email',
  'inboxkitten.com',
  'mailsac.com',
  'mailtemp.org',
  'tempail.com',
  'tempomail.fr',
  'tmail.ws',
  'tmailor.com',
  'tmailinator.com',
  'discard.email',
  'discardmail.com',
  'spamgourmet.com',
  'spambox.us',
  'spamex.com',
  'spamfree24.org',
  'spammotel.com',
  'spambog.com',
  'spambog.de',
  'spambog.ru',
  'mailnull.com',
  'incognitomail.org',
  'incognitomail.com',
  'meltmail.com',
  'mail.tm',
  'mail.gw',
  '1secmail.com',
  '1secmail.org',
  '1secmail.net',
  'esiix.com',
  'wwjmp.com',
  'vddaz.com',
  'txcct.com',
  'laafd.com',
  'dcctb.com',
  'rteet.com',
  'dpptd.com',
  'icznn.com',
  'ezztt.com',
  'oosln.com',
  'vjuum.com',
  'bheps.com',
  'qiott.com',
  'wuuvo.com',
  'anonbox.net',
  'deadaddress.com',
  'dodgeit.com',
  'dodgit.com',
  'eyepaste.com',
  'filzmail.com',
  'haltospam.com',
  'hidemail.de',
  'instant-mail.de',
  'kasmail.com',
  'klzlk.com',
  'koszmail.pl',
  'kurzepost.de',
  'mailexpire.com',
  'mailfreeonline.com',
  'mailimate.com',
  'mailmoat.com',
  'mailscrap.com',
  'mailshell.com',
  'mailsiphon.com',
  'mailzilla.com',
  'mbx.cc',
  'nepwk.com',
  'nervmich.net',
  'nervtmich.net',
  'netmails.net',
  'nobulk.com',
  'noclickemail.com',
  'nomail.pw',
  'nospam4.us',
  'nospamfor.us',
  'nowmymail.com',
  'objectmail.com',
  'oneoffemail.com',
  'onewaymail.com',
  'otherinbox.com',
  'pookmail.com',
  'proxymail.eu',
  'rcpt.at',
  'rmqkr.net',
  'rppkn.com',
  'rtrtr.com',
  'selfdestructingmail.com',
  'shiftmail.com',
  'shortmail.net',
  'sibmail.com',
  'slopsbox.com',
  'smellfear.com',
  'snakemail.com',
  'sneakemail.com',
  'sofimail.com',
  'sofort-mail.de',
  'sogetthis.com',
  'spamavert.com',
  'spamcannon.com',
  'spamcannon.net',
  'spamcon.org',
  'spamcowboy.com',
  'spamday.com',
  'spamherelots.com',
  'spamhereplease.com',
  'spamhole.com',
  'spamify.com',
  'spaminator.de',
  'spamkill.info',
  'spaml.com',
  'spaml.de',
  'spamobox.com',
  'spamoff.de',
  'spamslicer.com',
  'spamspot.com',
  'spamthis.co.uk',
  'spamtroll.net',
  'teleworm.com',
  'teleworm.us',
  'tempalias.com',
  'tempe-mail.com',
  'tempemail.biz',
  'tempemail.com',
  'tempemail.net',
  'wegwerfadresse.de',
  'wegwerfemail.de',
  'wegwerfmail.de',
  'wegwerfmail.net',
  'wegwerfmail.org',
  'wh4f.org',
  'whyspam.me',
  'willselfdestruct.com',
  'xagloo.com',
  'xemaps.com',
  'xents.com',
  'xmaily.com',
  'xoxy.net',
  'zehnminutenmail.de',
]);

/**
 * Pattern catch-all for rotating burner/ad-temp-mail domains that spawn fresh subdomains or TLDs.
 */
const DISPOSABLE_DOMAIN_PATTERN =
  /(?:^|[.-])(?:tempmail|temp-mail|tmpmail|throwaway|trashmail|guerrillamail|10minutemail|mailinator|yopmail|dispostable|burnermail|fakemail|emailfake|tempinbox|shitty\.email|addyour(?:custom)?doaminhere|pemoteusonourweb|advertisehereon)(?:[.-]|$)/i;

export const DISPOSABLE_DOMAIN_PATTERN_SOURCE = DISPOSABLE_DOMAIN_PATTERN.source;

/**
 * Major consumer & privacy-relay email providers exempt from the per-domain 24h signup cap
 * (still covered by Turnstile and per-IP/per-email caps).
 */
export const MAJOR_EMAIL_PROVIDERS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'yahoo.com',
  'ymail.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'fastmail.com',
  'fastmail.fm',
  'qq.com',
  '163.com',
  '126.com',
  'foxmail.com',
  'sina.com',
  'hey.com',
  'zoho.com',
  'zohomail.com',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'web.de',
  'yandex.com',
  'yandex.ru',
  'mail.ru',
  'naver.com',
  'daum.net',
  'duck.com',
  'mozmail.com',
  'privaterelay.appleid.com',
  'simplelogin.com',
  'simplelogin.co',
  'anonaddy.com',
  'addy.io',
  'aol.com',
  'tutanota.com',
  'tuta.io',
  'tuta.com',
  'posteo.de',
  'mailbox.org',
  'runbox.com',
  'startmail.com',
  'wireseal.dev',
]);

export const MAGIC_LINK_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const MAX_MAGIC_LINK_PER_IP_HOUR = 5;
export const MAX_MAGIC_LINK_PER_EMAIL_HOUR = 3;
export const MAX_NEW_USERS_PER_CUSTOM_DOMAIN_24H = 3;
export const MAX_NEW_USERS_PER_IP_24H = 5;

const magicLinkIpHits = new Map<string, number[]>();
const magicLinkEmailHits = new Map<string, number[]>();

/** @internal */
export function resetMagicLinkGuardForTests(): void {
  magicLinkIpHits.clear();
  magicLinkEmailHits.clear();
}

export function extractEmailDomain(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === normalized.length - 1) return null;
  const domain = normalized.slice(atIndex + 1).replace(/\.+$/, '');
  return domain.length > 0 && domain.includes('.') ? domain : null;
}

export function isDisposableEmailDomain(
  email: string,
  extraBlockedDomains?: readonly string[],
): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  if (MAJOR_EMAIL_PROVIDERS.has(domain)) return false;

  const extraSet =
    extraBlockedDomains && extraBlockedDomains.length > 0
      ? new Set(extraBlockedDomains.map((d) => d.trim().toLowerCase().replace(/\.+$/, '')).filter(Boolean))
      : null;

  // Check exact domain and any parent domain (e.g. sub.shitty.email -> shitty.email)
  const parts = domain.split('.');
  for (let i = 0; i <= parts.length - 2; i++) {
    const candidate = parts.slice(i).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(candidate) || extraSet?.has(candidate)) {
      return true;
    }
  }

  return DISPOSABLE_DOMAIN_PATTERN.test(domain);
}

function checkAndRecordSlidingHit(
  bucket: Map<string, number[]>,
  key: string,
  maxHits: number,
  nowMs: number,
): boolean {
  const cutoff = nowMs - MAGIC_LINK_WINDOW_MS;
  const recent = (bucket.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxHits) {
    bucket.set(key, recent);
    return true;
  }
  recent.push(nowMs);
  if (bucket.size > 2048) {
    const oldest = bucket.keys().next().value;
    if (oldest !== undefined) bucket.delete(oldest);
  }
  bucket.set(key, recent);
  return false;
}

export interface MagicLinkGuardResult {
  readonly ok: boolean;
  readonly status?: 400 | 403 | 429;
  readonly code?: string;
  readonly error?: string;
}

/**
 * Protects Magic Link email sending against disposable temp-mail farming,
 * single-domain signup bursts, and per-IP flooding without burning any KV writes.
 */
export async function checkMagicLinkEmailGuard(options: {
  readonly email: string;
  readonly clientIp?: string | null;
  readonly databaseUrl?: string | null;
  readonly extraBlockedDomains?: readonly string[];
  readonly nowMs?: number;
}): Promise<MagicLinkGuardResult> {
  const normalizedEmail = options.email.trim().toLowerCase();
  const domain = extractEmailDomain(normalizedEmail);
  if (!domain) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_email',
      error: 'Enter a valid email address.',
    };
  }

  if (isDisposableEmailDomain(normalizedEmail, options.extraBlockedDomains)) {
    return {
      ok: false,
      status: 403,
      code: 'disposable_email_blocked',
      error:
        'Disposable email addresses are not supported. Please use a permanent email or sign in with GitHub, Google, or X.',
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  if (
    checkAndRecordSlidingHit(
      magicLinkEmailHits,
      normalizedEmail,
      MAX_MAGIC_LINK_PER_EMAIL_HOUR,
      nowMs,
    )
  ) {
    return {
      ok: false,
      status: 429,
      code: 'magic_link_email_rate_limited',
      error:
        'Too many sign-in links requested for this email. Please wait or sign in with GitHub, Google, or X.',
    };
  }

  const normalizedIp = options.clientIp?.trim() || '';
  if (
    normalizedIp &&
    checkAndRecordSlidingHit(magicLinkIpHits, normalizedIp, MAX_MAGIC_LINK_PER_IP_HOUR, nowMs)
  ) {
    return {
      ok: false,
      status: 429,
      code: 'magic_link_ip_rate_limited',
      error:
        'Too many sign-in link requests from this network. Please wait or sign in with GitHub, Google, or X.',
    };
  }

  // DB-backed burst protection (zero KV writes): caps brand-new unknown disposable domains
  // and repeated account farming from a single IP across cold isolates.
  const dbUrl = options.databaseUrl?.trim();
  if (dbUrl) {
    try {
      const db = createNeonHttpDb(dbUrl);
      const isCustomDomain = !MAJOR_EMAIL_PROVIDERS.has(domain);

      const userStats = await db.execute(sql`
        SELECT
          count(*) FILTER (WHERE lower(email) = ${normalizedEmail})::int AS existing_user,
          count(*) FILTER (
            WHERE lower(split_part(email, '@', 2)) = ${domain}
              AND created_at > now() - interval '24 hours'
          )::int AS domain_recent
        FROM public."user"
        WHERE lower(email) = ${normalizedEmail}
           OR (
             lower(split_part(email, '@', 2)) = ${domain}
             AND created_at > now() - interval '24 hours'
           )
      `);

      const row = (
        Array.isArray(userStats)
          ? userStats[0]
          : (userStats as { rows?: Array<Record<string, unknown>> }).rows?.[0]
      ) as { existing_user?: number | string; domain_recent?: number | string } | undefined;

      const existingUser = Number(row?.existing_user ?? 0);
      const domainRecent = Number(row?.domain_recent ?? 0);

      if (existingUser === 0 && isCustomDomain && domainRecent >= MAX_NEW_USERS_PER_CUSTOM_DOMAIN_24H) {
        return {
          ok: false,
          status: 429,
          code: 'domain_signup_rate_limited',
          error:
            'Too many new accounts from this email domain today. Please sign in instantly with GitHub, Google, or X instead.',
        };
      }

      if (existingUser === 0 && normalizedIp) {
        const ipStats = await db.execute(sql`
          SELECT count(DISTINCT s.user_id)::int AS ip_users_24h
          FROM public.session AS s
          JOIN public."user" AS u ON u.id = s.user_id
          WHERE s.ip_address = ${normalizedIp}
            AND s.created_at >= now() - interval '24 hours'
            AND u.created_at >= now() - interval '24 hours'
        `);
        const ipRow = (
          Array.isArray(ipStats)
            ? ipStats[0]
            : (ipStats as { rows?: Array<Record<string, unknown>> }).rows?.[0]
        ) as { ip_users_24h?: number | string } | undefined;
        const ipUsers24h = Number(ipRow?.ip_users_24h ?? 0);
        if (ipUsers24h >= MAX_NEW_USERS_PER_IP_24H) {
          return {
            ok: false,
            status: 429,
            code: 'ip_signup_rate_limited',
            error:
              'Too many new accounts created from this network today. Please sign in with GitHub, Google, or X.',
          };
        }
      }
    } catch {
      // Never lock out real users on a transient DB query error; Turnstile + isolate caps still enforce.
    }
  }

  return { ok: true };
}
