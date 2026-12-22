// SPDX-License-Identifier: AGPL-3.0-only
export const SUPPORTED_LOCALES = ['en', 'fa', 'zh', 'es'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_COOKIE_NAME = 'wireseal-lang';
export const LOCALE_STORAGE_KEY = 'wireseal-lang';

export interface LocaleMeta {
  readonly code: Locale;
  readonly shortLabel: string;
  readonly nativeName: string;
  readonly dir: 'ltr' | 'rtl';
}

export const LOCALE_META: Readonly<Record<Locale, LocaleMeta>> = {
  en: { code: 'en', shortLabel: 'EN', nativeName: 'English', dir: 'ltr' },
  fa: { code: 'fa', shortLabel: 'فا', nativeName: 'فارسی', dir: 'ltr' },
  zh: { code: 'zh', shortLabel: '中文', nativeName: '简体中文', dir: 'ltr' },
  es: { code: 'es', shortLabel: 'ES', nativeName: 'Español', dir: 'ltr' },
} as const;

export function isValidLocale(raw: unknown): raw is Locale {
  return typeof raw === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(raw);
}

/**
 * Page geometry stays LTR across all locales (including Persian) so navigation,
 * sidebars, columns, and drawers never mirror; Persian text flows naturally RTL
 * in place via CSS `unicode-bidi: plaintext`.
 */
export function isRtlLocale(_locale: Locale): boolean {
  return false;
}

export function getLocaleDirection(_locale: Locale): 'ltr' | 'rtl' {
  return 'ltr';
}

export interface Messages {
  readonly common: {
    readonly copy: string;
    readonly copied: string;
    readonly close: string;
    readonly save: string;
    readonly delete: string;
    readonly remove: string;
    readonly cancel: string;
    readonly reset: string;
    readonly loading: string;
    readonly online: string;
    readonly offline: string;
    readonly zdr: string;
    readonly zdrOnly: string;
    readonly getFreeKey: string;
    readonly getKey: string;
    readonly skipToContent: string;
    readonly privacy: string;
    readonly terms: string;
    readonly security: string;
  };
  readonly nav: {
    readonly models: string;
    readonly keys: string;
    readonly arena: string;
    readonly verify: string;
    readonly connect: string;
    readonly status: string;
    readonly quickSetup: string;
    readonly search: string;
    readonly theme: string;
    readonly themeSystem: string;
    readonly themeDark: string;
    readonly themeLight: string;
    readonly language: string;
    readonly getFreeKey: string;
  };
  readonly home: {
    readonly title: string;
    readonly subtitleTemplate: string;
    readonly categoryAll: string;
    readonly categoryFlagship: string;
    readonly categorySubagent: string;
    readonly categoryReasoning: string;
    readonly categoryCoding: string;
    readonly categoryVision: string;
    readonly categoryFast: string;
    readonly categoryImage: string;
    readonly categoryAudio: string;
    readonly category3dVideo: string;
    readonly categoryRagOcr: string;
    readonly accessAll: string;
    readonly accessOAuth: string;
    readonly accessByok: string;
    readonly sortTop: string;
    readonly sortSpeed: string;
    readonly sortContext: string;
    readonly colModel: string;
    readonly colPools: string;
    readonly showMoreBrand: string;
    readonly showLessBrand: string;
    readonly compareSelected: string;
    readonly searchPlaceholder: string;
    readonly compare: string;
    readonly pinned: string;
    readonly quotaCalculator: string;
    readonly context: string;
    readonly speed: string;
    readonly modes: string;
    readonly reasoning: string;
    readonly coding: string;
    readonly live24h: string;
    readonly getKeyFor: string;
    readonly noModels: string;
    readonly resetFilters: string;
    readonly selected: string;
    readonly viewSealSpecs: string;
    readonly showSpecialist: string;
    readonly hideSpecialist: string;
    readonly liveStatus: string;
  };
  readonly keys: {
    readonly title: string;
    readonly subtitleTemplate: string;
    readonly signOut: string;
    readonly instantFreeKey: string;
    readonly activeKeys: string;
    readonly createKey: string;
    readonly newFreeKey: string;
    readonly liveGatewayTest: string;
    readonly sendTestPing: string;
    readonly customCombos: string;
    readonly customCombosSub: string;
    readonly newCombo: string;
    readonly poolResetHud: string;
    readonly utcReset: string;
    readonly pacificReset: string;
    readonly pollinationsExpiry: string;
    readonly activeCooldowns: string;
    readonly noCooldowns: string;
    readonly telemetryUnavailable: string;
    readonly notConnectedPkce: string;
    readonly expired: string;
    readonly renewOneClick: string;
    readonly testAllKeys: string;
    readonly testingAllKeys: string;
    readonly quotaCalcTitle: string;
    readonly continueWithPollinations: string;
    readonly continueWithOpenRouter: string;
    readonly orSignInEmailGithub: string;
    readonly emailMagicLink: string;
    readonly continueWithGithub: string;
    readonly hudFreePool: string;
    readonly hudTodayUtc: string;
    readonly hudDodged429: string;
    readonly hudEstSaved: string;
    readonly hudNextReset: string;
    readonly hudVsPaid: string;
    readonly hudOmniRouteReady: string;
    readonly enforceZdrKey: string;
    readonly setupGuide: string;
    readonly callingGateway: string;
    readonly colLabelPolicy: string;
    readonly colPrefix: string;
    readonly colRequests: string;
    readonly colLastUsed: string;
    readonly colAction: string;
    readonly revoke: string;
    readonly never: string;
    readonly noActiveKeys: string;
    readonly tabProvidersKeys: string;
    readonly tabFailoverCombos: string;
    readonly quotaCalculatorBtn: string;
    readonly oauthProvidersTitle: string;
    readonly byokProvidersTitle: string;
    readonly encryptedVault: string;
    readonly statelessHeader: string;
    readonly coreByokProviders: string;
    readonly specialistByokProviders: string;
    readonly testKey: string;
    readonly addKey: string;
    readonly comboCreateTitle: string;
    readonly comboDisplayName: string;
    readonly comboSlug: string;
    readonly comboOrderedSteps: string;
    readonly comboAddStep: string;
    readonly comboAutoProvider: string;
    readonly comboEnforceZdr: string;
    readonly comboCopySlug: string;
    readonly comboShareUrl: string;
    readonly comboNoCombos: string;
    readonly comboNonAsciiHint: string;
    readonly starterCombosTitle: string;
    readonly starterCombosSub: string;
    readonly addCombo: string;
    readonly savedCheck: string;
    readonly edit: string;
    readonly quickAddTitle: string;
    readonly quickAddPlaceholder: string;
    readonly quickAddDetected: string;
    readonly quickAddSelectProvider: string;
    readonly quickAddSave: string;
    readonly openrouterTip: string;
    readonly regionalOptInTitle: string;
    readonly refreshBalances: string;
  };
  readonly status: {
    readonly title: string;
    readonly subtitleTemplate: string;
    readonly filterAll: string;
    readonly filterOnline: string;
    readonly filterZdr: string;
    readonly filterOAuth: string;
    readonly searchPlaceholder: string;
    readonly liveModels: string;
    readonly zdrCapable: string;
    readonly oauthModels: string;
    readonly observedCalls: string;
    readonly colModel: string;
    readonly colStatus: string;
    readonly colVerification: string;
    readonly colSparkline: string;
    readonly colLatency: string;
    readonly colQuantization: string;
    readonly colPrivacy: string;
    readonly colLimits: string;
    readonly colAction: string;
    readonly noTraining: string;
    readonly zeroCard: string;
    readonly swaps: string;
    readonly challengeVerified: string;
    readonly trafficObserved: string;
    readonly catalogLive: string;
    readonly logsTrains: string;
    readonly noMatchingModels: string;
    readonly zeroCardProvidersTitle: string;
    readonly connectInKeys: string;
    readonly oneClickOAuth: string;
    readonly addKey: string;
    readonly modelsSuffix: string;
    readonly resetLabel: string;
  };
  readonly verify: {
    readonly title: string;
    readonly subtitleTemplate: string;
    readonly lookupTitle: string;
    readonly lookupButton: string;
    readonly radarTitle: string;
    readonly refresh: string;
    readonly simulatorTitle: string;
    readonly simulatorSub: string;
    readonly incidents24hZero: string;
    readonly incidentsCount: string;
    readonly merklePending: string;
    readonly pillarReceiptsTitle: string;
    readonly pillarReceiptsBody: string;
    readonly pillarTilesTitle: string;
    readonly pillarTilesBody: string;
    readonly pillarZeroSwapsTitle: string;
    readonly pillarZeroSwapsBody: string;
    readonly lookupSubtitle: string;
    readonly tryLatest: string;
    readonly fullProof: string;
    readonly radarSubtitle: string;
    readonly rssFeed: string;
    readonly allClear: string;
    readonly noSwaps24h: string;
    readonly verifyReceipt: string;
    readonly runByokProof: string;
    readonly proof: string;
    readonly independentCliTitle: string;
    readonly independentCliSub: string;
    readonly filterModelsPlaceholder: string;
    readonly filterAll: string;
    readonly noMatchingModels: string;
  };
  readonly connect: {
    readonly title: string;
    readonly subtitlePrefix: string;
    readonly downloadEnv: string;
    readonly autoSetupTitle: string;
    readonly autoSetupDesc: string;
    readonly autoDetectsBadge: string;
    readonly keyPreFilledBadge: string;
    readonly targetModelLabel: string;
    readonly gatewayBaseUrl: string;
    readonly yourCustomCombos: string;
    readonly mcpTab: string;
    readonly zdrHeader: string;
    readonly copyCode: string;
    readonly zeroSilentSwaps: string;
    readonly testOwnKey: string;
    readonly testOwnKeyBadge: string;
    readonly testOwnKeyDesc: string;
    readonly yourWiresealKey: string;
    readonly optionalProviderKey: string;
    readonly runDirectCall: string;
    readonly callingGateway: string;
    readonly inspectReceiptDrawer: string;
    readonly slugModifiersTitle: string;
    readonly slugModifiersDesc: string;
    readonly defaultModifier: string;
    readonly comboTemplateTitle: string;
    readonly comboTemplateSave: string;
  };
  readonly arena: {
    readonly title: string;
    readonly subtitle: string;
    readonly keyPlaceholder: string;
    readonly keyLabel: string;
    readonly rememberSession: string;
    readonly clearKey: string;
    readonly blindMode: string;
    readonly blindModeHint: string;
    readonly panes2: string;
    readonly panes3: string;
    readonly promptPlaceholder: string;
    readonly runArena: string;
    readonly stopArena: string;
    readonly voteWinner: string;
    readonly winnerSelected: string;
    readonly revealModels: string;
    readonly hiddenModel: string;
    readonly awaitingPrompt: string;
    readonly directStreamNote: string;
    readonly verifiedReceipt: string;
    readonly modifiersLabel: string;
    readonly identityHidden: string;
    readonly inspectReceipt: string;
    readonly queuedLabel: string;
    readonly providerKeyWarning: string;
    readonly semanticRouters: string;
    readonly yourCustomCombos: string;
    readonly curatedFreeModels: string;
  };
  readonly wizard: {
    readonly title: string;
    readonly subtitle: string;
    readonly step1Label: string;
    readonly step2Label: string;
    readonly step3Label: string;
    readonly pickClientTitle: string;
    readonly connectProviderTitle: string;
    readonly alreadyConnected: string;
    readonly snippetTitle: string;
    readonly runHandshake: string;
    readonly runningHandshake: string;
    readonly handshakeSuccess: string;
    readonly next: string;
    readonly back: string;
    readonly finish: string;
    readonly enforceZdrLabel: string;
    readonly oneClickPollinations: string;
    readonly oneClickOpenRouter: string;
    readonly addByokInKeys: string;
    readonly liveHandshakeTitle: string;
    readonly liveHandshakeDesc: string;
    readonly signInToPingDesc: string;
    readonly connectProviderFirstPrompt: string;
    readonly goToStep2: string;
    readonly stepCounter: string;
  };
  readonly calculator: {
    readonly title: string;
    readonly subtitle: string;
    readonly providersLabel: string;
    readonly backupKeysLabel: string;
    readonly workloadLabel: string;
    readonly estReqDay: string;
    readonly estTokDay: string;
    readonly zdrShare: string;
    readonly agentSessionsDay: string;
    readonly paidEstimateFootnote: string;
    readonly copyShareLink: string;
    readonly presetClaudeCode: string;
    readonly presetCursor: string;
    readonly presetRag: string;
    readonly presetResearch: string;
  };
  readonly simulator: {
    readonly title: string;
    readonly tabMotion: string;
    readonly tabFailover: string;
    readonly simulate429: string;
    readonly toggleZdr: string;
    readonly reset: string;
    readonly clientNode: string;
    readonly edgeNode: string;
    readonly statusHealthy: string;
    readonly statusRerouted: string;
    readonly statusZdrBlocked: string;
    readonly statusSingleStrict: string;
    readonly tripped429: string;
    readonly activeRoute: string;
    readonly standbyRoute: string;
    readonly blockedTraining: string;
  };
}
