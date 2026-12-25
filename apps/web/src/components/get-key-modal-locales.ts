// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from '@/lib/i18n';

export interface GetKeyModalCopy {
  readonly closeModalAria: string;
  readonly freeLabel: string;
  readonly readyViaPrefix: string;
  readonly zeroSignupNonZdrSuffix: string;
  readonly readyBadge: string;
  readonly connectFreeRoutePrompt: string;
  readonly addKeyLink: string;
  readonly linkFailoverCta: (provider: string) => string;
  readonly connectOAuthCta: (provider: string) => string;
  readonly continueOAuthCta: (provider: string) => string;
  readonly apiKeyLabel: string;
  readonly createKeyBtn: string;
  readonly mintAnotherBtn: string;
  readonly enforceZdrPrefix: string;
  readonly zdrStrongLabel: string;
  readonly enforceZdrSuffix: string;
  readonly zdrUnavailableTitle: string;
  readonly zdrUnavailableBody: string;
  readonly zdrRelaxBtn: string;
  readonly zdrBrowseModelsLink: string;
  readonly zdrOnlineExclusionNote: string;
  readonly shownOnceBeforeLink: string;
  readonly shownOnceAfterLink: string;
  readonly mintedKeyStarPrefix: string;
  readonly loadingKeysVault: string;
  readonly clickCreateKeyHint: string;
  readonly manageVault: string;
  readonly oneClickExplanation: string;
  readonly alreadyHaveAccount: string;
  readonly signInWithEmail: string;
  readonly usesFreeByokBeforeProvider: string;
  readonly usesFreeByokAfterProvider: string;
  readonly addFreeProviderKeyCta: (provider: string) => string;
  readonly baseUrlLabel: string;
  readonly modelIdLabel: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly downloadEnvBtn: string;
  readonly openConnectLink: string;
  readonly oneClickShort: string;
  readonly setupArrow: string;
  readonly zdrActiveBadge: string;
  readonly zdrCapableNeutralBadge: string;
  readonly logsNoTrainBadge: string;
  readonly nonZdrTrainsBadge: string;
  readonly resetPrefix: string;
  readonly footerSealed: string;
  readonly footerConnectLink: string;
  readonly errCreateKey: string;
  readonly errNetworkMint: string;
}

export const GET_KEY_MODAL_COPY: Readonly<Record<Locale, GetKeyModalCopy>> = {
  en: {
    closeModalAria: 'Close modal',
    freeLabel: 'Free',
    readyViaPrefix: 'Ready via',
    zeroSignupNonZdrSuffix: ' (Zero-Signup)',
    readyBadge: 'Ready',
    connectFreeRoutePrompt: 'Connect a free route to call this model',
    addKeyLink: 'Add Key →',
    linkFailoverCta: (provider) => `Link ${provider} failover (1-Click) →`,
    connectOAuthCta: (provider) => `Connect ${provider} (1-Click) →`,
    continueOAuthCta: (provider) => `Continue Free via ${provider} (1-Click)`,
    apiKeyLabel: 'API Key',
    createKeyBtn: 'Create Key',
    mintAnotherBtn: 'New Key',
    enforceZdrPrefix: 'Enforce',
    zdrStrongLabel: 'ZDR-Only',
    enforceZdrSuffix: '(zero-retention routes)',
    zdrUnavailableTitle: 'No live ZDR route available',
    zdrUnavailableBody: 'This model has no live zero-retention route right now.',
    zdrRelaxBtn: 'Turn off ZDR',
    zdrBrowseModelsLink: 'Pick a ZDR model →',
    zdrOnlineExclusionNote: '',
    shownOnceBeforeLink: 'Save this key now — auto-filled in',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: '',
    loadingKeysVault: 'Loading keys...',
    clickCreateKeyHint: 'Click Create Key to mint instantly.',
    manageVault: 'Manage Vault',
    oneClickExplanation:
      '1 click signs you in, connects your free provider, and mints your wsl_live_ key.',
    alreadyHaveAccount: 'Already have an account?',
    signInWithEmail: 'Sign in with Email',
    usesFreeByokBeforeProvider: 'Connect your free',
    usesFreeByokAfterProvider: 'key to unlock this model.',
    addFreeProviderKeyCta: (provider) => `Add Free ${provider} Key →`,
    baseUrlLabel: 'Base URL',
    modelIdLabel: 'Model ID',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    downloadEnvBtn: '.env',
    openConnectLink: 'Open /connect →',
    oneClickShort: '1-Click',
    setupArrow: 'Setup →',
    zdrActiveBadge: 'ZDR-Only',
    zdrCapableNeutralBadge: 'ZDR available',
    logsNoTrainBadge: '',
    nonZdrTrainsBadge: '',
    resetPrefix: 'Reset:',
    footerSealed: '',
    footerConnectLink: 'Open /connect →',
    errCreateKey: 'Could not create API key right now.',
    errNetworkMint: 'Network error while minting API key.',
  },
  es: {
    closeModalAria: 'Cerrar ventana',
    freeLabel: 'Gratis',
    readyViaPrefix: 'Listo vía',
    zeroSignupNonZdrSuffix: ' (Sin registro)',
    readyBadge: 'Listo',
    connectFreeRoutePrompt: 'Conecta una ruta gratuita para usar este modelo',
    addKeyLink: 'Añadir clave →',
    linkFailoverCta: (provider) => `Vincular respaldo ${provider} (1-Clic) →`,
    connectOAuthCta: (provider) => `Conectar ${provider} (1-Clic) →`,
    continueOAuthCta: (provider) => `Continuar gratis con ${provider} (1-Clic)`,
    apiKeyLabel: 'Clave API',
    createKeyBtn: 'Crear clave',
    mintAnotherBtn: 'Nueva clave',
    enforceZdrPrefix: 'Forzar',
    zdrStrongLabel: 'Solo ZDR',
    enforceZdrSuffix: '(cero retención)',
    zdrUnavailableTitle: 'Sin ruta ZDR activa',
    zdrUnavailableBody: 'Este modelo no tiene rutas activas de cero retención ahora mismo.',
    zdrRelaxBtn: 'Desactivar ZDR',
    zdrBrowseModelsLink: 'Elegir modelo ZDR →',
    zdrOnlineExclusionNote: '',
    shownOnceBeforeLink: 'Guarda esta clave ahora — autocompletada en',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: '',
    loadingKeysVault: 'Cargando claves...',
    clickCreateKeyHint: 'Pulsa Crear clave para generarla al instante.',
    manageVault: 'Gestionar bóveda',
    oneClickExplanation:
      '1 clic inicia sesión, conecta tu proveedor gratis y genera tu clave wsl_live_.',
    alreadyHaveAccount: '¿Ya tienes cuenta?',
    signInWithEmail: 'Entrar con correo',
    usesFreeByokBeforeProvider: 'Conecta tu clave gratis de',
    usesFreeByokAfterProvider: 'para usar este modelo.',
    addFreeProviderKeyCta: (provider) => `Añadir clave gratis de ${provider} →`,
    baseUrlLabel: 'URL Base',
    modelIdLabel: 'ID del modelo',
    copyLabel: 'Copiar',
    copiedLabel: 'Copiado',
    downloadEnvBtn: '.env',
    openConnectLink: 'Abrir /connect →',
    oneClickShort: '1-Clic',
    setupArrow: 'Configurar →',
    zdrActiveBadge: 'Solo ZDR',
    zdrCapableNeutralBadge: 'ZDR disponible',
    logsNoTrainBadge: '',
    nonZdrTrainsBadge: '',
    resetPrefix: 'Reinicio:',
    footerSealed: '',
    footerConnectLink: 'Abrir /connect →',
    errCreateKey: 'No se pudo crear la clave API ahora mismo.',
    errNetworkMint: 'Error de red al generar la clave API.',
  },
  zh: {
    closeModalAria: '关闭弹窗',
    freeLabel: '免费',
    readyViaPrefix: '已就绪：',
    zeroSignupNonZdrSuffix: '（免注册）',
    readyBadge: '就绪',
    connectFreeRoutePrompt: '请先连接一个免费路由以调用此模型',
    addKeyLink: '添加密钥 →',
    linkFailoverCta: (provider) => `绑定 ${provider} 容灾（一键）→`,
    connectOAuthCta: (provider) => `连接 ${provider}（一键）→`,
    continueOAuthCta: (provider) => `通过 ${provider} 免费继续（一键）`,
    apiKeyLabel: 'API 密钥',
    createKeyBtn: '创建密钥',
    mintAnotherBtn: '新建密钥',
    enforceZdrPrefix: '开启',
    zdrStrongLabel: '仅限 ZDR',
    enforceZdrSuffix: '（零数据留存）',
    zdrUnavailableTitle: '暂无可用 ZDR 路由',
    zdrUnavailableBody: '此模型当前没有在线零数据留存路由。',
    zdrRelaxBtn: '关闭 ZDR',
    zdrBrowseModelsLink: '选择 ZDR 模型 →',
    zdrOnlineExclusionNote: '',
    shownOnceBeforeLink: '请立即保存此密钥 — 已自动填入',
    shownOnceAfterLink: '。',
    mintedKeyStarPrefix: '',
    loadingKeysVault: '正在加载密钥...',
    clickCreateKeyHint: '点击“创建密钥”即可立即生成。',
    manageVault: '管理保险库',
    oneClickExplanation: '1 次点击即可登录、连接免费供应商并生成 wsl_live_ 密钥。',
    alreadyHaveAccount: '已有账号？',
    signInWithEmail: '使用邮箱登录',
    usesFreeByokBeforeProvider: '连接你的免费',
    usesFreeByokAfterProvider: '密钥即可调用此模型。',
    addFreeProviderKeyCta: (provider) => `添加免费 ${provider} 密钥 →`,
    baseUrlLabel: 'Base URL',
    modelIdLabel: '模型 ID',
    copyLabel: '复制',
    copiedLabel: '已复制',
    downloadEnvBtn: '.env',
    openConnectLink: '打开 /connect →',
    oneClickShort: '一键连接',
    setupArrow: '去配置 →',
    zdrActiveBadge: '仅限 ZDR',
    zdrCapableNeutralBadge: '支持 ZDR',
    logsNoTrainBadge: '',
    nonZdrTrainsBadge: '',
    resetPrefix: '重置：',
    footerSealed: '',
    footerConnectLink: '打开 /connect →',
    errCreateKey: '暂时无法创建 API 密钥。',
    errNetworkMint: '生成 API 密钥时发生网络错误。',
  },
  fa: {
    closeModalAria: 'بستن پنجره',
    freeLabel: 'رایگان',
    readyViaPrefix: 'آماده از طریق',
    zeroSignupNonZdrSuffix: ' (بدون ثبت‌نام)',
    readyBadge: 'آماده',
    connectFreeRoutePrompt: 'برای فراخوانی این مدل یک مسیر رایگان متصل کنید',
    addKeyLink: 'افزودن کلید ←',
    linkFailoverCta: (provider) => `اتصال پشتیبان ${provider} (یک‌کلیکی) ←`,
    connectOAuthCta: (provider) => `اتصال ${provider} (یک‌کلیکی) ←`,
    continueOAuthCta: (provider) => `ادامه رایگان با ${provider} (یک‌کلیکی)`,
    apiKeyLabel: 'کلید API',
    createKeyBtn: 'ساخت کلید',
    mintAnotherBtn: 'کلید جدید',
    enforceZdrPrefix: 'اعمال',
    zdrStrongLabel: 'فقط ZDR',
    enforceZdrSuffix: '(مسیرهای بدون ذخیره داده)',
    zdrUnavailableTitle: 'مسیر ZDR فعالی وجود ندارد',
    zdrUnavailableBody: 'این مدل در حال حاضر مسیر فعال بدون ذخیره داده ندارد.',
    zdrRelaxBtn: 'خاموش کردن ZDR',
    zdrBrowseModelsLink: 'انتخاب مدل ZDR ←',
    zdrOnlineExclusionNote: '',
    shownOnceBeforeLink: 'این کلید را اکنون ذخیره کنید — جای‌گذاری خودکار در',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: '',
    loadingKeysVault: 'در حال بارگذاری کلیدها...',
    clickCreateKeyHint: 'برای ساخت فوری، روی ساخت کلید بزنید.',
    manageVault: 'مدیریت خزانه',
    oneClickExplanation:
      'با ۱ کلیک وارد شوید، سرویس‌دهنده رایگان متصل شود و کلید wsl_live_ بسازید.',
    alreadyHaveAccount: 'حساب کاربری دارید؟',
    signInWithEmail: 'ورود با ایمیل',
    usesFreeByokBeforeProvider: 'کلید رایگان',
    usesFreeByokAfterProvider: 'خود را برای استفاده از این مدل متصل کنید.',
    addFreeProviderKeyCta: (provider) => `افزودن کلید رایگان ${provider} ←`,
    baseUrlLabel: 'نشانی پایه (Base URL)',
    modelIdLabel: 'شناسه مدل',
    copyLabel: 'کپی',
    copiedLabel: 'کپی شد',
    downloadEnvBtn: '.env',
    openConnectLink: 'باز کردن /connect ←',
    oneClickShort: '۱ کلیکی',
    setupArrow: 'راه‌اندازی ←',
    zdrActiveBadge: 'فقط ZDR',
    zdrCapableNeutralBadge: 'پشتیبانی از ZDR',
    logsNoTrainBadge: '',
    nonZdrTrainsBadge: '',
    resetPrefix: 'ریست:',
    footerSealed: '',
    footerConnectLink: 'باز کردن /connect ←',
    errCreateKey: 'در حال حاضر امکان ساخت کلید API وجود ندارد.',
    errNetworkMint: 'خطای شبکه هنگام ساخت کلید API.',
  },
};
