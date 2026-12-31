// SPDX-License-Identifier: AGPL-3.0-only
import { act, createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, createEmptyPassiveModelMetrics, type WiresealReceipt } from '@wireseal/shared';
import { CompareDrawerContent } from '@/components/compare-drawer';
import { GetKeyModal } from '@/components/get-key-modal';
import { ProofDrawer } from '@/components/proof-drawer';
import { formatMessage, getLocaleDirection, loadLocaleMessages, SUPPORTED_LOCALES } from '../i18n';
import { getAccountCopy } from '../i18n/account-copy';
import { componentProbe } from '../../__tests__/component-probe';
import * as i18n from '../i18n/context';
import * as clipboard from '@/lib/clipboard';
import { I18nProvider } from '../i18n/context';
import { getServerMessages } from '../i18n/server';
import type { EnrichedModelEntry } from '../wireseal-data';

const { useWireseal, useSession } = vi.hoisted(() => ({
  useWireseal: vi.fn(),
  useSession: vi.fn(),
}));
vi.mock('@/components/app-providers', () => ({ useWireseal }));
vi.mock('@/lib/auth-client', () => ({ useSession }));
vi.mock('@/components/wireseal-logo', () => ({ WiresealLogo: () => null }));

const base = ALL_MODELS[0]!;
const entry: EnrichedModelEntry = {
  id: base.id,
  modelId: base.id,
  model: {
    ...base,
    name: 'Test Model',
    bestFor: 'Example use case',
    category: 'coding',
    inputModalities: ['text', 'image'],
    supportsTools: true,
    routes: [{ ...base.routes[0]!, provider: 'openrouter', privacyPolicy: 'upstream-trains' }],
  },
  activeProvider: 'openrouter',
  aliasIds: [],
  quotaBadge: 'PKCE',
  quotaSource: 'oauth-openrouter',
  liveAvailable: true,
  verificationState: 'challenge-verified',
  passive: createEmptyPassiveModelMetrics(),
  trustScore: null,
  hourly24h: [],
  quantization: null,
  latestReceipt: null,
  latestReceiptAt: null,
  latestReceiptId: null,
};
const candidate = {
  ...entry,
  model: { ...entry.model, id: 'test/other', name: 'Other Model', isFlagship: true },
};
const state = {
  apiBaseUrl: 'https://api.example.test',
  directory: { models: [entry, candidate], offlineProviders: [] },
  keyModalModel: entry,
  proofTarget: { modelEntry: entry },
};

function compare(pinnedEntries: EnrichedModelEntry[]) {
  return createElement(CompareDrawerContent, {
    open: true,
    pinnedEntries,
    onAddPin: vi.fn(),
    onClearPins: vi.fn(),
    onClose: vi.fn(),
    onRemovePin: vi.fn(),
  });
}

describe.each(SUPPORTED_LOCALES)('dialog localization (%s)', (locale) => {
  const t = getServerMessages(locale);
  const dir = getLocaleDirection(locale);

  function render(children: ReactElement) {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, { initialLocale: locale, initialMessages: t }, children),
    );
    expect(html).toMatch(new RegExp(`<div[^>]*role="dialog"[^>]*dir="${dir}"`));
    expect(html).not.toMatch(/\{[a-zA-Z]+\}/);
    return html;
  }

  beforeEach(() => {
    useWireseal.mockReturnValue(state);
    useSession.mockReturnValue({ data: null });
  });

  it('loads the same templates for client and server with all interpolation fields', async () => {
    const client = await loadLocaleMessages(locale);
    const en = getServerMessages('en');
    for (const section of ['getKeyModal', 'proofDrawer', 'compareDrawer'] as const) {
      expect(client[section]).toEqual(t[section]);
      const templates: Record<string, string> = client[section];
      for (const [key, original] of Object.entries(en[section])) {
        const value = templates[key]!;
        expect(value.trim()).not.toBe('');
        expect(value.match(/\{\w+\}/g)?.sort()).toEqual(original.match(/\{\w+\}/g)?.sort());
        if (locale !== 'en' && /[a-z]/i.test(original)) {
          expect(value, `${section}.${key}`).not.toBe(original);
        }
      }
    }
  });

  it('renders GetKeyModal for signed-out, signed-in users and blocked ZDR routes', () => {
    const copy = t.getKeyModal;
    const accountCopy = getAccountCopy(locale);
    const html = render(createElement(GetKeyModal));
    expect(html).toContain(`aria-label="${copy.closeModalAria}"`);
    expect(html).toContain(accountCopy.signInTitle);
    expect(html).not.toContain('/api/oauth/openrouter/start');
    expect(html).toContain(copy.signInWithEmail);
    expect(html).toContain(copy.modelIdLabel);
    expect(html).toContain(`aria-label="${copy.downloadEnv}"`);
    expect(html).toContain(`aria-label="${t.common.copy}"`);
    expect(html).toMatch(/dir="ltr"[^>]*>https:\/\/api.example.test\/v1</);
    expect(html).toContain('dir="ltr" data-modal-effective-model-id="true"');

    useSession.mockReturnValue({ data: { user: { id: 'test' } } });
    expect(render(createElement(GetKeyModal))).toContain(copy.createKeyBtn);

    useWireseal.mockReturnValue({ ...state, zdrOnly: true });
    const blocked = render(createElement(GetKeyModal));
    expect(blocked).toContain(copy.zdrUnavailableTitle);
    expect(blocked).toContain(copy.zdrRelaxBtn);
    expect(blocked).toContain(`${entry.model.id}:zdr`);
    expect(blocked).toContain('data-copy-model-disabled="true"');
  });

  it('blocks copying a strict slug when only its non-ZDR route is still live', () => {
    const strict = { ...entry.model.routes[0]!, provider: 'nous-portal', privacyPolicy: 'zdr' } as const;
    const mixed = {
      ...entry,
      model: { ...entry.model, routes: [strict, ...entry.model.routes] },
      healthyRoutes: 1,
      offlineRouteKeys: [strict.provider + ':' + strict.upstreamModelId],
    };
    useWireseal.mockReturnValue({ ...state, keyModalModel: mixed, zdrOnly: true });
    const html = render(createElement(GetKeyModal));
    expect(html).toContain('data-copy-model-disabled="true"');
    expect(html).toContain(t.getKeyModal.zdrUnavailableTitle);
    expect(render(compare([mixed, candidate]))).not.toContain('Nous Portal');
  });

  it('renders the provider key instructions when OAuth is unavailable', () => {
    const model = {
      ...entry.model,
      routes: [{ ...entry.model.routes[0], provider: 'groq' }],
    };
    useWireseal.mockReturnValue({ ...state, keyModalModel: { ...entry, model } });
    const html = render(createElement(GetKeyModal));
    const provider = 'Groq';
    expect(html).toContain(formatMessage(t.getKeyModal.byokHint, { provider }));
    expect(html).toContain(getAccountCopy(locale).signInTitle);
  });

  it('renders ProofDrawer without a receipt and with a saved receipt', () => {
    const copy = t.proofDrawer;
    const html = render(createElement(ProofDrawer));
    expect(html).toContain(`aria-label="${copy.close}"`);
    expect(html).toContain(copy.noSavedBody);
    expect(html).toContain(copy.runLive);
    expect(html).toContain(copy.customize);
    expect(html).toContain(t.status.challengeVerified);
    expect(html).toMatch(/dir="ltr"[^>]*>npx wireseal-verify diff /);

    const latestReceipt: WiresealReceipt = {
      version: '1',
      receiptId: 'rcpt_test',
      issuedAt: new Date(Date.now() - 120_000).toISOString(),
      keyId: 'test',
      modelRequested: entry.model.id,
      modelServed: entry.model.id,
      upstreamProvider: 'openrouter',
      upstreamRequestId: null,
      proofTier: 'T1-Audited',
      quotaSource: 'oauth-openrouter',
      stream: false,
      promptTokens: 10,
      completionTokens: 5,
      ttftMs: 120,
      latencyMs: 250,
      requestSha256: 'a'.repeat(64),
      responseSha256: 'b'.repeat(64),
      signature: 'test',
      privacyPolicy: 'upstream-logs-no-train',
      failoverCount: 1,
      toolCallSafety: 'no-tools',
    };
    useWireseal.mockReturnValue({
      ...state,
      proofTarget: { modelEntry: { ...entry, latestReceipt } },
    });
    const saved = render(createElement(ProofDrawer));
    expect(saved).not.toContain(copy.noSavedBody);
    expect(saved).toContain(copy.savedBadge);
    expect(saved).toContain(copy.verifyLocal);
    expect(saved).toContain(copy.copyJson);
    expect(saved).toContain(copy.logs);
    expect(saved).toContain(copy.oneFailover);
    expect(saved).toContain(copy.noTools);
    expect(saved).toContain(copy.pending);
    expect(saved).toMatch(/dir="ltr"[^>]*>rcpt_test</);
    const time = new Intl.RelativeTimeFormat(locale, { style: 'short' }).format(-2, 'minute');
    expect(saved).toContain(formatMessage(copy.signed, { time }));
  });

  it('copies a localized comparison URL with each pinned ID encoded separately', async () => {
    const lang = vi.spyOn(i18n, 'useI18n').mockReturnValue({
      locale, t, dir, isRtl: dir === 'rtl', setLocale() {}, syncRouteLocale() {}, syncNavigator() {},
    });
    const copied = vi.spyOn(clipboard, 'copyTextReliable').mockResolvedValue({ ok: true, method: 'clipboard-api' });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const { props } = compare([entry, candidate]);
    const probe = componentProbe(() => CompareDrawerContent(props));
    try {
      await probe.render();
      await act(async () => { probe.button(t.compareDrawer.copyCompareLink)!.props.onClick!(); });
      const ids = [entry, candidate].map(e => encodeURIComponent(e.model.id)).join(',');
      expect(copied).toHaveBeenCalledWith(
        `https://wireseal.test${locale === 'en' ? '' : '/' + locale}/models?compare=${ids}`,
      );
    } finally {
      await probe.unmount();
      vi.unstubAllGlobals();
      lang.mockRestore();
      copied.mockRestore();
    }
  });

  it('renders CompareDrawer empty, pinned and chart controls in the active locale', () => {
    const copy = t.compareDrawer;
    const empty = render(compare([]));
    expect(empty).toContain(copy.title);
    expect(empty).toContain(formatMessage(copy.empty, { max: 3 }));
    expect(empty).toContain(`aria-label="${copy.close}"`);
    expect(empty).toContain(formatMessage(copy.chartAria, { count: 2 }));
    expect(empty).toContain(copy.score);

    const pinned = render(compare([entry]));
    expect(pinned).toContain(copy.copyCompareLink);
    expect(pinned).toContain(formatMessage(copy.remove, { model: entry.model.name }));
    expect(pinned).toContain(copy.image);
    expect(pinned).toContain(copy.toolCalls);
    expect(pinned).toContain(`title="${copy.trainsHint}"`);
    expect(pinned).toContain(t.home.getApiKey);
    expect(pinned).toContain(formatMessage(copy.slots, { count: 2 }));
    expect(pinned).toMatch(/dir="ltr"[^>]*>Test Model</);
    if (locale !== 'en') {
      expect(pinned).not.toContain(entry.model.bestFor);
      expect(pinned).toContain(t.home.categoryCoding);
    }
    const { reasoning, coding } = entry.model.scores;
    const values = {
      speed: Math.max(20, Math.round(entry.model.typicalTokPerSec)),
      score: Number(((reasoning + coding) / 2).toFixed(1)),
      model: entry.model.name,
    };
    expect(empty).toContain(formatMessage(copy.pinAria, values));
    expect(pinned).toContain(formatMessage(copy.unpinAria, values));
  });
});
