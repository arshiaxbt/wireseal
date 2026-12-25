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
    zeroSignupNonZdrSuffix: ' (Zero-Signup · Non-ZDR)',
    readyBadge: 'Ready',
    connectFreeRoutePrompt: 'Connect a free route to call this model',
    addKeyLink: 'Add Key →',
    linkFailoverCta: (provider) => `Link ${provider} failover (1-Click) →`,
    connectOAuthCta: (provider) => `Connect ${provider} (1-Click) →`,
    continueOAuthCta: (provider) => `Continue Free via ${provider} (1-Click)`,
    apiKeyLabel: 'API Key',
    createKeyBtn: 'Create Key',
    mintAnotherBtn: 'Mint Another',
    enforceZdrPrefix: 'Enforce',
    zdrStrongLabel: 'ZDR-Only',
    enforceZdrSuffix: '(no-training routes only)',
    zdrUnavailableTitle: 'HTTP 422 · No live ZDR routes available',
    zdrUnavailableBody:
      'ZDR-Only fails closed (HTTP 422 zdr_route_unavailable) because this model has 0 live zero-retention routes right now.',
    zdrRelaxBtn: 'Turn off ZDR for this model',
    zdrBrowseModelsLink: 'Pick a ZDR model →',
    zdrOnlineExclusionNote:
      'Note: :zdr and :online cannot be combined (fails closed with HTTP 422 zdr_online_conflict).',
    shownOnceBeforeLink: 'Shown once. Stored as SHA-256 only · auto-filled in',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: 'Free & open source —',
    loadingKeysVault: 'Loading keys & vault...',
    clickCreateKeyHint: 'Click Create Key to mint instantly.',
    manageVault: 'Manage Vault',
    oneClickExplanation:
      '1 click signs you in, connects your free provider, and mints your wsl_live_ key. Zero card.',
    alreadyHaveAccount: 'Already have an account?',
    signInWithEmail: 'Sign in with Email',
    usesFreeByokBeforeProvider: 'Uses your free',
    usesFreeByokAfterProvider: 'key (encrypted vault or X-Provider-Key).',
    addFreeProviderKeyCta: (provider) => `Add Free ${provider} Key →`,
    baseUrlLabel: 'Base URL',
    modelIdLabel: 'Model ID',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    downloadEnvBtn: 'Download .env',
    oneClickShort: '1-Click',
    setupArrow: 'Setup →',
    zdrActiveBadge: 'ZDR-Only Active (:zdr)',
    zdrCapableNeutralBadge: 'ZDR-Capable Route (ZDR off)',
    logsNoTrainBadge: 'Logs · No Train Route',
    nonZdrTrainsBadge: 'Non-ZDR / Trains',
    resetPrefix: 'Reset:',
    footerSealed: 'Ed25519 Sealed · Zero-Silent-Swap',
    footerConnectLink: 'Any App · Python · JS · cURL',
    errCreateKey: 'Could not create API key right now.',
    errNetworkMint: 'Network error while minting API key.',
  },
  es: {
    closeModalAria: 'Cerrar ventana',
    freeLabel: 'Gratis',
    readyViaPrefix: 'Listo vía',
    zeroSignupNonZdrSuffix: ' (Sin registro · No-ZDR)',
    readyBadge: 'Listo',
    connectFreeRoutePrompt: 'Conecta una ruta gratuita para usar este modelo',
    addKeyLink: 'Añadir clave →',
    linkFailoverCta: (provider) => `Vincular respaldo ${provider} (1-Clic) →`,
    connectOAuthCta: (provider) => `Conectar ${provider} (1-Clic) →`,
    continueOAuthCta: (provider) => `Continuar gratis con ${provider} (1-Clic)`,
    apiKeyLabel: 'Clave API',
    createKeyBtn: 'Crear clave',
    mintAnotherBtn: 'Crear otra',
    enforceZdrPrefix: 'Forzar',
    zdrStrongLabel: 'Solo ZDR',
    enforceZdrSuffix: '(solo rutas sin entrenamiento)',
    zdrUnavailableTitle: 'HTTP 422 · Sin rutas ZDR activas',
    zdrUnavailableBody:
      'Solo ZDR falla cerrado (HTTP 422 zdr_route_unavailable) porque este modelo tiene 0 rutas activas de cero retención ahora mismo.',
    zdrRelaxBtn: 'Desactivar ZDR',
    zdrBrowseModelsLink: 'Elegir modelo ZDR →',
    zdrOnlineExclusionNote:
      'Nota: :zdr y :online son excluyentes (fallan cerrado con HTTP 422 zdr_online_conflict).',
    shownOnceBeforeLink: 'Se muestra una vez. Guardada solo como SHA-256 · autocompletada en',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: 'Gratis y de código abierto —',
    loadingKeysVault: 'Cargando claves y bóveda...',
    clickCreateKeyHint: 'Pulsa Crear clave para generarla al instante.',
    manageVault: 'Gestionar bóveda',
    oneClickExplanation:
      '1 clic inicia sesión, conecta tu proveedor gratis y genera tu clave wsl_live_. Sin tarjeta.',
    alreadyHaveAccount: '¿Ya tienes cuenta?',
    signInWithEmail: 'Entrar con correo',
    usesFreeByokBeforeProvider: 'Usa tu clave gratis de',
    usesFreeByokAfterProvider: '(bóveda cifrada o X-Provider-Key).',
    addFreeProviderKeyCta: (provider) => `Añadir clave gratis de ${provider} →`,
    baseUrlLabel: 'URL Base',
    modelIdLabel: 'ID del modelo',
    copyLabel: 'Copiar',
    copiedLabel: 'Copiado',
    downloadEnvBtn: 'Descargar .env',
    oneClickShort: '1-Clic',
    setupArrow: 'Configurar →',
    zdrActiveBadge: 'Solo ZDR activo (:zdr)',
    zdrCapableNeutralBadge: 'Ruta apta para ZDR (ZDR desactivado)',
    logsNoTrainBadge: 'Registros · Sin entrenamiento',
    nonZdrTrainsBadge: 'No-ZDR / Entrena',
    resetPrefix: 'Reinicio:',
    footerSealed: 'Sellado Ed25519 · Cero cambios silenciosos',
    footerConnectLink: 'Cualquier App · Python · JS · cURL',
    errCreateKey: 'No se pudo crear la clave API ahora mismo.',
    errNetworkMint: 'Error de red al generar la clave API.',
  },
  zh: {
    closeModalAria: '关闭弹窗',
    freeLabel: '免费',
    readyViaPrefix: '已就绪：',
    zeroSignupNonZdrSuffix: '（免注册 · 非 ZDR）',
    readyBadge: '就绪',
    connectFreeRoutePrompt: '请先连接一个免费路由以调用此模型',
    addKeyLink: '添加密钥 →',
    linkFailoverCta: (provider) => `绑定 ${provider} 容灾（一键）→`,
    connectOAuthCta: (provider) => `连接 ${provider}（一键）→`,
    continueOAuthCta: (provider) => `通过 ${provider} 免费继续（一键）`,
    apiKeyLabel: 'API 密钥',
    createKeyBtn: '创建密钥',
    mintAnotherBtn: '再创建一个',
    enforceZdrPrefix: '强制',
    zdrStrongLabel: '仅限 ZDR',
    enforceZdrSuffix: '（仅限零训练留存路由）',
    zdrUnavailableTitle: 'HTTP 422 · 暂无可用 ZDR 路由',
    zdrUnavailableBody:
      '开启仅限 ZDR 时将严格拦截（HTTP 422 zdr_route_unavailable），因为此模型当前有 0 条在线零保留路由。',
    zdrRelaxBtn: '关闭 ZDR 限制',
    zdrBrowseModelsLink: '选择支持 ZDR 的模型 →',
    zdrOnlineExclusionNote:
      '提示：:zdr 与 :online 互斥（同时使用会以 HTTP 422 zdr_online_conflict 严格失败）。',
    shownOnceBeforeLink: '仅显示一次，服务端仅存 SHA-256 哈希 · 已自动填入',
    shownOnceAfterLink: '。',
    mintedKeyStarPrefix: '免费开源 —',
    loadingKeysVault: '正在加载密钥与保险库...',
    clickCreateKeyHint: '点击“创建密钥”即可立即生成。',
    manageVault: '管理保险库',
    oneClickExplanation: '1 次点击即可登录、连接免费供应商并生成 wsl_live_ 密钥，无需信用卡。',
    alreadyHaveAccount: '已有账号？',
    signInWithEmail: '使用邮箱登录',
    usesFreeByokBeforeProvider: '使用你的免费',
    usesFreeByokAfterProvider: '密钥（加密保险库或 X-Provider-Key）。',
    addFreeProviderKeyCta: (provider) => `添加免费 ${provider} 密钥 →`,
    baseUrlLabel: '基础地址 (Base URL)',
    modelIdLabel: '模型 ID',
    copyLabel: '复制',
    copiedLabel: '已复制',
    downloadEnvBtn: '下载 .env',
    oneClickShort: '一键连接',
    setupArrow: '去配置 →',
    zdrActiveBadge: '已启用 ZDR (:zdr)',
    zdrCapableNeutralBadge: '支持 ZDR 路由（ZDR 未开启）',
    logsNoTrainBadge: '仅记录 · 不训练',
    nonZdrTrainsBadge: '非 ZDR / 可能训练',
    resetPrefix: '重置：',
    footerSealed: 'Ed25519 签名 · 零静默替换',
    footerConnectLink: '任意应用 · Python · JS · cURL',
    errCreateKey: '暂时无法创建 API 密钥。',
    errNetworkMint: '生成 API 密钥时发生网络错误。',
  },
  fa: {
    closeModalAria: 'بستن پنجره',
    freeLabel: 'رایگان',
    readyViaPrefix: 'آماده از طریق',
    zeroSignupNonZdrSuffix: ' (بدون ثبت‌نام · غیر-ZDR)',
    readyBadge: 'آماده',
    connectFreeRoutePrompt: 'برای فراخوانی این مدل یک مسیر رایگان متصل کنید',
    addKeyLink: 'افزودن کلید ←',
    linkFailoverCta: (provider) => `اتصال پشتیبان ${provider} (یک‌کلیکی) ←`,
    connectOAuthCta: (provider) => `اتصال ${provider} (یک‌کلیکی) ←`,
    continueOAuthCta: (provider) => `ادامه رایگان با ${provider} (یک‌کلیکی)`,
    apiKeyLabel: 'کلید API',
    createKeyBtn: 'ساخت کلید',
    mintAnotherBtn: 'ساخت کلید دیگر',
    enforceZdrPrefix: 'اعمال',
    zdrStrongLabel: 'فقط ZDR',
    enforceZdrSuffix: '(فقط مسیرهای بدون آموزش)',
    zdrUnavailableTitle: 'HTTP 422 · مسیر ZDR فعالی وجود ندارد',
    zdrUnavailableBody:
      'حالت فقط ZDR به‌صورت امن متوقف می‌شود (HTTP 422 zdr_route_unavailable) زیرا این مدل در حال حاضر ۰ مسیر زنده بدون ذخیره داده دارد.',
    zdrRelaxBtn: 'خاموش کردن ZDR',
    zdrBrowseModelsLink: 'انتخاب مدل ZDR ←',
    zdrOnlineExclusionNote:
      'توجه: گزینه‌های :zdr و :online هم‌زمان مجاز نیستند (توقف امن با HTTP 422 zdr_online_conflict).',
    shownOnceBeforeLink: 'فقط یک‌بار نمایش داده می‌شود. ذخیره به‌صورت SHA-256 · جای‌گذاری خودکار در',
    shownOnceAfterLink: '.',
    mintedKeyStarPrefix: 'رایگان و متن‌باز —',
    loadingKeysVault: 'در حال بارگذاری کلیدها و خزانه...',
    clickCreateKeyHint: 'برای ساخت فوری، روی ساخت کلید بزنید.',
    manageVault: 'مدیریت خزانه',
    oneClickExplanation:
      'با ۱ کلیک وارد شوید، سرویس‌دهنده رایگان متصل شود و کلید wsl_live_ بسازید. بدون کارت بانکی.',
    alreadyHaveAccount: 'حساب کاربری دارید؟',
    signInWithEmail: 'ورود با ایمیل',
    usesFreeByokBeforeProvider: 'از کلید رایگان',
    usesFreeByokAfterProvider: 'شما استفاده می‌کند (خزانه رمزنگاری‌شده یا هدر X-Provider-Key).',
    addFreeProviderKeyCta: (provider) => `افزودن کلید رایگان ${provider} ←`,
    baseUrlLabel: 'نشانی پایه (Base URL)',
    modelIdLabel: 'شناسه مدل',
    copyLabel: 'کپی',
    copiedLabel: 'کپی شد',
    downloadEnvBtn: 'دانلود .env',
    oneClickShort: '۱ کلیکی',
    setupArrow: 'راه‌اندازی ←',
    zdrActiveBadge: 'فقط ZDR فعال (:zdr)',
    zdrCapableNeutralBadge: 'دارای مسیر ZDR (حالت ZDR خاموش)',
    logsNoTrainBadge: 'ثبت گزارش · بدون آموزش',
    nonZdrTrainsBadge: 'غیر-ZDR / آموزش',
    resetPrefix: 'ریست:',
    footerSealed: 'مهر Ed25519 · بدون جایگزینی پنهان',
    footerConnectLink: 'هر اپ · Python · JS · cURL',
    errCreateKey: 'در حال حاضر امکان ساخت کلید API وجود ندارد.',
    errNetworkMint: 'خطای شبکه هنگام ساخت کلید API.',
  },
};
