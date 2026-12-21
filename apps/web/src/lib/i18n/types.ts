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
  fa: { code: 'fa', shortLabel: 'فا', nativeName: 'فارسی', dir: 'rtl' },
  zh: { code: 'zh', shortLabel: '中文', nativeName: '简体中文', dir: 'ltr' },
  es: { code: 'es', shortLabel: 'ES', nativeName: 'Español', dir: 'ltr' },
} as const;

export function isValidLocale(raw: unknown): raw is Locale {
  return typeof raw === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(raw);
}

export function isRtlLocale(locale: Locale): boolean {
  return locale === 'fa';
}

export function getLocaleDirection(locale: Locale): 'ltr' | 'rtl' {
  return isRtlLocale(locale) ? 'rtl' : 'ltr';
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
    readonly categoryReasoning: string;
    readonly categoryCoding: string;
    readonly categoryVision: string;
    readonly categoryFast: string;
    readonly accessAll: string;
    readonly accessOAuth: string;
    readonly accessByok: string;
    readonly sortTop: string;
    readonly sortSpeed: string;
    readonly sortContext: string;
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
    readonly testAllKeys: string;
    readonly testingAllKeys: string;
    readonly quotaCalcTitle: string;
  };
  readonly status: {
    readonly kicker: string;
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
  };
  readonly connect: {
    readonly title: string;
    readonly subtitlePrefix: string;
    readonly downloadEnv: string;
    readonly autoSetupTitle: string;
    readonly mcpTab: string;
    readonly zdrHeader: string;
    readonly copyCode: string;
    readonly testOwnKey: string;
    readonly slugModifiersTitle: string;
    readonly slugModifiersDesc: string;
    readonly comboTemplateTitle: string;
    readonly comboTemplateSave: string;
  };
  readonly arena: {
    readonly kicker: string;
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
  };
  readonly calculator: {
    readonly title: string;
    readonly subtitle: string;
    readonly providersLabel: string;
    readonly backupKeysLabel: string;
    readonly workloadLabel: string;
    readonly estReqDay: string;
    readonly estTokDay: string;
    readonly codingHoursDay: string;
    readonly monthlyValue: string;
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
