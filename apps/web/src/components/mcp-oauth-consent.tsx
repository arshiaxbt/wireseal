'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Github,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { signIn, useSession } from '@/lib/auth-client';
import { LOCALE_META, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import type { McpOAuthScope } from '@/lib/mcp-oauth';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { BrandIcon } from './brand-icon';
import { ClientIcon, type ClientIconKey } from './client-icons';
import { OpticalSilkCanvas } from './optical-silk-canvas';
import { GoogleAuthIcon, XAuthIcon } from './social-auth-icons';
import { WiresealLogo } from './wireseal-logo';

export interface McpConsentValidatedPayload {
  readonly clientId: string;
  readonly clientName: string;
  readonly source: 'cimd' | 'dcr' | 'dcr-sealed';
  readonly redirectUri: string;
  readonly redirectDisplayHost: string;
  readonly isDesktopScheme: boolean;
  readonly isLoopback: boolean;
  readonly verifiedDomain: string | null;
  readonly scopes: readonly McpOAuthScope[];
  readonly scopeString: string;
  readonly resource: string | null;
  readonly canonicalResource: string;
  readonly rawParams: {
    readonly response_type: string;
    readonly client_id: string;
    readonly redirect_uri: string;
    readonly code_challenge: string;
    readonly code_challenge_method: string;
    readonly scope: string | null;
    readonly state: string | null;
    readonly resource: string | null;
  };
}

export interface McpOAuthConsentProps {
  readonly validationError: {
    readonly code: string;
    readonly description: string;
  } | null;
  readonly requestData: McpConsentValidatedPayload | null;
  readonly currentAuthorizePath: string;
  readonly initialSignedIn: boolean;
  readonly initialUserEmail: string | null;
  readonly initialIsDemo: boolean;
  readonly connectedProviderCount: number;
  readonly isGithubOAuthConfigured: boolean;
  readonly isGoogleOAuthConfigured?: boolean;
  readonly isTwitterOAuthConfigured?: boolean;
  readonly localDemoAllowed: boolean;
}

interface ConsentCopy {
  readonly badgeOAuth: string;
  readonly invalidTitle: string;
  readonly invalidSubtitle: string;
  readonly backToWireseal: string;
  readonly signInTitle: string;
  readonly signInSubtitle: (client: string) => string;
  readonly continueWithGithub: string;
  readonly continueWithGoogle: string;
  readonly continueWithTwitter: string;
  readonly continueWithOpenRouter: string;
  readonly orManageKeys: string;
  readonly localPreviewBtn: string;
  readonly githubUnavailable: string;
  readonly githubFailed: string;
  readonly googleUnavailable: string;
  readonly googleFailed: string;
  readonly twitterUnavailable: string;
  readonly twitterFailed: string;
  readonly authorizeHeading: (client: string) => string;
  readonly authorizeSubline: string;
  readonly verifiedViaCimd: string;
  readonly registeredViaDcr: string;
  readonly localLoopback: string;
  readonly desktopApp: string;
  readonly redirectLabel: string;
  readonly resourceLabel: string;
  readonly accountLabel: string;
  readonly sourcesConnected: (count: number) => string;
  readonly addFreeSources: string;
  readonly permissionsTitle: string;
  readonly scopeTitles: Readonly<Record<McpOAuthScope, string>>;
  readonly scopeDescs: Readonly<Record<McpOAuthScope, string>>;
  readonly zdrTitle: string;
  readonly zdrDesc: string;
  readonly revocableNote: string;
  readonly authorizeBtn: string;
  readonly authorizingBtn: string;
  readonly cancelBtn: string;
  readonly cancellingBtn: string;
  readonly redirectingTitle: (client: string) => string;
  readonly redirectingDesktopHint: string;
  readonly continueManuallyBtn: string;
  readonly genericSubmitError: string;
  readonly sessionExpiredError: string;
}

const CONSENT_COPY: Readonly<Record<Locale, ConsentCopy>> = {
  en: {
    badgeOAuth: 'MCP OAuth 2.1 · PKCE S256',
    invalidTitle: 'Invalid Authorization Request',
    invalidSubtitle:
      'Wireseal blocked this authorization request to protect your account. You were not redirected.',
    backToWireseal: 'Back to Wireseal',
    signInTitle: 'Sign in to Wireseal',
    signInSubtitle: (client) =>
      `Sign in to review and authorize ${client} to connect to your Wireseal MCP server.`,
    continueWithGithub: 'Continue with GitHub',
    continueWithGoogle: 'Continue with Google',
    continueWithTwitter: 'Continue with X',
    continueWithOpenRouter: 'Continue with OpenRouter',
    orManageKeys: 'Open API Keys & Vault (/keys)',
    localPreviewBtn: 'Continue in Local Preview',
    githubUnavailable:
      'GitHub OAuth is not configured on this instance. Use OpenRouter or /keys.',
    githubFailed: 'GitHub sign-in could not be started. Please retry.',
    googleUnavailable:
      'Google OAuth is not configured on this instance. Use OpenRouter or /keys.',
    googleFailed: 'Google sign-in could not be started. Please retry.',
    twitterUnavailable:
      'X OAuth is not configured on this instance. Use OpenRouter or /keys.',
    twitterFailed: 'X sign-in could not be started. Please retry.',
    authorizeHeading: (client) => `Authorize ${client}`,
    authorizeSubline: 'wants to connect to your Wireseal Verified Free AI MCP server.',
    verifiedViaCimd: 'Verified CIMD',
    registeredViaDcr: 'Registered Client',
    localLoopback: 'Local Loopback',
    desktopApp: 'Desktop IDE',
    redirectLabel: 'Redirect',
    resourceLabel: 'MCP Server',
    accountLabel: 'Signed in as',
    sourcesConnected: (count) =>
      count === 1 ? '1 free source connected' : `${count} free sources connected`,
    addFreeSources: 'Add free sources in /keys',
    permissionsTitle: 'Requested Permissions',
    scopeTitles: {
      'mcp:read': 'Read Live Models & Verify Receipts',
      'mcp:inference': 'Run Verified Free AI Inference',
    },
    scopeDescs: {
      'mcp:read': 'List live $0.00 recurring models, inspect pool health, and verify Ed25519 receipts.',
      'mcp:inference': 'Route completions through your encrypted BYOK / OAuth vault ($0 markup).',
    },
    zdrTitle: 'Enforce ZDR-Only',
    zdrDesc: 'Restrict this MCP token to Zero-Data-Retention routes only (fail-closed).',
    revocableNote:
      'Mints a scoped, revocable wsl_live_ key that you can inspect or revoke anytime in /keys.',
    authorizeBtn: 'Authorize',
    authorizingBtn: 'Authorizing...',
    cancelBtn: 'Cancel',
    cancellingBtn: 'Cancelling...',
    redirectingTitle: (client) => `Returning to ${client}...`,
    redirectingDesktopHint:
      'If your desktop app did not open automatically, click below to finish connecting.',
    continueManuallyBtn: 'Open Client',
    genericSubmitError: 'Could not complete authorization. Please try again.',
    sessionExpiredError: 'Your session expired. Refresh this page to sign in again.',
  },
  fa: {
    badgeOAuth: 'MCP OAuth 2.1 · PKCE S256',
    invalidTitle: 'درخواست مجوز نامعتبر است',
    invalidSubtitle:
      'وایرسیل برای محافظت از حساب شما این درخواست را مسدود کرد و هیچ تغییر مسیری انجام نشد.',
    backToWireseal: 'بازگشت به وایرسیل',
    signInTitle: 'ورود به وایرسیل',
    signInSubtitle: (client) =>
      `برای بررسی و صدور مجوز اتصال ${client} به سرور MCP وایرسیل وارد حساب خود شوید.`,
    continueWithGithub: 'ادامه با GitHub',
    continueWithGoogle: 'ادامه با Google',
    continueWithTwitter: 'ادامه با X',
    continueWithOpenRouter: 'ادامه با OpenRouter',
    orManageKeys: 'مدیریت کلیدها و خزانه (/keys)',
    localPreviewBtn: 'ادامه در پیش‌نمایش محلی',
    githubUnavailable:
      'ورود با GitHub روی این سرور پیکربندی نشده است. از OpenRouter یا /keys استفاده کنید.',
    githubFailed: 'شروع ورود با GitHub ناموفق بود. لطفاً دوباره تلاش کنید.',
    googleUnavailable:
      'ورود با Google روی این سرور پیکربندی نشده است. از OpenRouter یا /keys استفاده کنید.',
    googleFailed: 'شروع ورود با Google ناموفق بود. لطفاً دوباره تلاش کنید.',
    twitterUnavailable:
      'ورود با X روی این سرور پیکربندی نشده است. از OpenRouter یا /keys استفاده کنید.',
    twitterFailed: 'شروع ورود با X ناموفق بود. لطفاً دوباره تلاش کنید.',
    authorizeHeading: (client) => `صدور مجوز برای ${client}`,
    authorizeSubline: 'درخواست اتصال به سرور MCP مدل‌های رایگان تاییدشده وایرسیل را دارد.',
    verifiedViaCimd: 'تاییدشده با CIMD',
    registeredViaDcr: 'کلاینت ثبت‌شده',
    localLoopback: 'آدرس محلی',
    desktopApp: 'اپلیکیشن دسکتاپ',
    redirectLabel: 'مسیر بازگشت',
    resourceLabel: 'سرور MCP',
    accountLabel: 'واردشده با',
    sourcesConnected: (count) => `${count} منبع رایگان متصل`,
    addFreeSources: 'افزودن منابع رایگان در /keys',
    permissionsTitle: 'دسترسی‌های درخواستی',
    scopeTitles: {
      'mcp:read': 'خواندن مدل‌های زنده و راستی‌آزمایی رسیدها',
      'mcp:inference': 'اجرای مدل‌های رایگان تاییدشده',
    },
    scopeDescs: {
      'mcp:read': 'مشاهده مدل‌های زنده و رایگان دوره‌ای، وضعیت سهمیه‌ها و تایید امضای Ed25519.',
      'mcp:inference': 'اجرای درخواست‌ها از طریق خزانه رمزنگاری‌شده شما (بدون کارمزد).',
    },
    zdrTitle: 'الزام حالت ZDR-Only',
    zdrDesc: 'محدود کردن این توکن فقط به مسیرهای بدون ذخیره داده (Zero-Data-Retention).',
    revocableNote:
      'یک کلید قابل لغو wsl_live_ صادر می‌شود که هر زمان در بخش /keys قابل مشاهده و لغو است.',
    authorizeBtn: 'تایید و صدور مجوز',
    authorizingBtn: 'در حال صدور...',
    cancelBtn: 'انصراف',
    cancellingBtn: 'در حال لغو...',
    redirectingTitle: (client) => `در حال بازگشت به ${client}...`,
    redirectingDesktopHint:
      'اگر اپلیکیشن دسکتاپ شما به صورت خودکار باز نشد، روی دکمه زیر کلیک کنید.',
    continueManuallyBtn: 'باز کردن کلاینت',
    genericSubmitError: 'تکمیل فرآیند مجوز ناموفق بود. لطفاً دوباره تلاش کنید.',
    sessionExpiredError: 'نشست شما منقضی شده است. صفحه را بارگذاری مجدد کرده و دوباره وارد شوید.',
  },
  zh: {
    badgeOAuth: 'MCP OAuth 2.1 · PKCE S256',
    invalidTitle: '无效的授权请求',
    invalidSubtitle: '为保护你的账号安全，Wireseal 已拦截此授权请求且未执行任何重定向。',
    backToWireseal: '返回 Wireseal',
    signInTitle: '登录 Wireseal',
    signInSubtitle: (client) => `请先登录以审核并授权 ${client} 连接到你的 Wireseal MCP 服务器。`,
    continueWithGithub: '使用 GitHub 继续',
    continueWithGoogle: '使用 Google 继续',
    continueWithTwitter: '使用 X 继续',
    continueWithOpenRouter: '使用 OpenRouter 继续',
    orManageKeys: '打开密钥与保险库 (/keys)',
    localPreviewBtn: '使用本地预览会话继续',
    githubUnavailable: '此实例未配置 GitHub OAuth，请使用 OpenRouter 或 /keys。',
    githubFailed: '无法启动 GitHub 登录，请重试。',
    googleUnavailable: '此实例未配置 Google OAuth，请使用 OpenRouter 或 /keys。',
    googleFailed: '无法启动 Google 登录，请重试。',
    twitterUnavailable: '此实例未配置 X OAuth，请使用 OpenRouter 或 /keys。',
    twitterFailed: '无法启动 X 登录，请重试。',
    authorizeHeading: (client) => `授权 ${client}`,
    authorizeSubline: '请求连接到你的 Wireseal 免费验证 AI MCP 服务器。',
    verifiedViaCimd: 'CIMD 已验证',
    registeredViaDcr: '已注册客户端',
    localLoopback: '本地回环',
    desktopApp: '桌面端应用',
    redirectLabel: '回调地址',
    resourceLabel: 'MCP 服务器',
    accountLabel: '当前账号',
    sourcesConnected: (count) => `已连接 ${count} 个免费源`,
    addFreeSources: '前往 /keys 添加免费源',
    permissionsTitle: '请求的权限',
    scopeTitles: {
      'mcp:read': '读取实时模型与验证回执',
      'mcp:inference': '调用已验证免费 AI 推理',
    },
    scopeDescs: {
      'mcp:read': '列出实时真正 $0.00 循环免费模型、查看池健康度并核验 Ed25519 回执。',
      'mcp:inference': '通过你的加密 BYOK / OAuth 保险库路由免费推理（零加价）。',
    },
    zdrTitle: '强制仅限 ZDR',
    zdrDesc: '将此 MCP 令牌锁定为仅允许零数据保留（Zero-Data-Retention）路由。',
    revocableNote: '将签发一个可随时在 /keys 中查看和吊销的 wsl_live_ 密钥。',
    authorizeBtn: '授权',
    authorizingBtn: '正在授权...',
    cancelBtn: '取消',
    cancellingBtn: '正在取消...',
    redirectingTitle: (client) => `正在返回 ${client}...`,
    redirectingDesktopHint: '如果桌面端应用未自动打开，请点击下方按钮继续。',
    continueManuallyBtn: '打开客户端',
    genericSubmitError: '无法完成授权，请重试。',
    sessionExpiredError: '登录会话已过期，请刷新页面后重新登录。',
  },
  es: {
    badgeOAuth: 'MCP OAuth 2.1 · PKCE S256',
    invalidTitle: 'Solicitud de autorización no válida',
    invalidSubtitle:
      'Wireseal bloqueó esta solicitud para proteger tu cuenta. No se realizó ninguna redirección.',
    backToWireseal: 'Volver a Wireseal',
    signInTitle: 'Inicia sesión en Wireseal',
    signInSubtitle: (client) =>
      `Inicia sesión para revisar y autorizar a ${client} a conectarse con tu servidor MCP de Wireseal.`,
    continueWithGithub: 'Continuar con GitHub',
    continueWithGoogle: 'Continuar con Google',
    continueWithTwitter: 'Continuar con X',
    continueWithOpenRouter: 'Continuar con OpenRouter',
    orManageKeys: 'Abrir Claves y Bóveda (/keys)',
    localPreviewBtn: 'Continuar en vista previa local',
    githubUnavailable:
      'GitHub OAuth no está configurado en esta instancia. Usa OpenRouter o /keys.',
    githubFailed: 'No se pudo iniciar sesión con GitHub. Inténtalo de nuevo.',
    googleUnavailable:
      'Google OAuth no está configurado en esta instancia. Usa OpenRouter o /keys.',
    googleFailed: 'No se pudo iniciar sesión con Google. Inténtalo de nuevo.',
    twitterUnavailable:
      'X OAuth no está configurado en esta instancia. Usa OpenRouter o /keys.',
    twitterFailed: 'No se pudo iniciar sesión con X. Inténtalo de nuevo.',
    authorizeHeading: (client) => `Autorizar a ${client}`,
    authorizeSubline: 'solicita conectarse a tu servidor MCP verificado de Wireseal.',
    verifiedViaCimd: 'CIMD verificado',
    registeredViaDcr: 'Cliente registrado',
    localLoopback: 'Bucle local',
    desktopApp: 'IDE de escritorio',
    redirectLabel: 'Redirección',
    resourceLabel: 'Servidor MCP',
    accountLabel: 'Sesión iniciada como',
    sourcesConnected: (count) =>
      count === 1 ? '1 fuente gratuita conectada' : `${count} fuentes gratuitas conectadas`,
    addFreeSources: 'Añadir fuentes gratis en /keys',
    permissionsTitle: 'Permisos solicitados',
    scopeTitles: {
      'mcp:read': 'Leer modelos en vivo y verificar recibos',
      'mcp:inference': 'Ejecutar inferencia IA gratuita verificada',
    },
    scopeDescs: {
      'mcp:read': 'Listar modelos en vivo $0.00 recurrentes, estado de pools y verificar firmas Ed25519.',
      'mcp:inference': 'Enrutar inferencia mediante tu bóveda cifrada BYOK / OAuth (0% margen).',
    },
    zdrTitle: 'Exigir solo ZDR',
    zdrDesc: 'Restringe este token MCP únicamente a rutas Zero-Data-Retention.',
    revocableNote:
      'Emite una clave wsl_live_ revocable que puedes ver o revocar en cualquier momento en /keys.',
    authorizeBtn: 'Autorizar',
    authorizingBtn: 'Autorizando...',
    cancelBtn: 'Cancelar',
    cancellingBtn: 'Cancelando...',
    redirectingTitle: (client) => `Volviendo a ${client}...`,
    redirectingDesktopHint:
      'Si tu aplicación de escritorio no se abrió automáticamente, haz clic abajo para continuar.',
    continueManuallyBtn: 'Abrir cliente',
    genericSubmitError: 'No se pudo completar la autorización. Inténtalo de nuevo.',
    sessionExpiredError: 'Tu sesión expiró. Recarga esta página para iniciar sesión de nuevo.',
  },
};

function detectClientIcon(data: McpConsentValidatedPayload | null): ClientIconKey {
  if (!data) return 'mcp';
  const haystack = `${data.clientName} ${data.redirectDisplayHost} ${data.clientId}`.toLowerCase();
  if (haystack.includes('claude')) return 'claude';
  if (haystack.includes('chatgpt') || haystack.includes('openai')) return 'chatgpt';
  if (haystack.includes('cursor')) return 'cursor';
  if (haystack.includes('vscode') || haystack.includes('vs code')) return 'vscode';
  if (haystack.includes('windsurf') || haystack.includes('codeium')) return 'windsurf';
  return 'mcp';
}

export function McpOAuthConsent({
  validationError,
  requestData,
  currentAuthorizePath,
  initialSignedIn,
  initialUserEmail,
  initialIsDemo,
  connectedProviderCount,
  isGithubOAuthConfigured,
  isGoogleOAuthConfigured = false,
  isTwitterOAuthConfigured = false,
  localDemoAllowed,
}: McpOAuthConsentProps) {
  const { locale, setLocale } = useI18n();
  const copy = CONSENT_COPY[locale] ?? CONSENT_COPY.en;
  const { data: sessionData } = useSession();
  const reduceMotion = useReducedMotion();

  const [demoSignedIn, setDemoSignedIn] = React.useState(initialIsDemo);
  const [zdrOnly, setZdrOnly] = React.useState(false);
  const [authBusyProvider, setAuthBusyProvider] = React.useState<
    'github' | 'google' | 'twitter' | null
  >(null);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [submittingDecision, setSubmittingDecision] = React.useState<'approve' | 'deny' | null>(
    null,
  );
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [redirectingTo, setRedirectingTo] = React.useState<string | null>(null);

  const isAuthenticated = Boolean(sessionData?.user?.id || initialSignedIn || demoSignedIn);
  const displayEmail =
    sessionData?.user?.email ??
    initialUserEmail ??
    (demoSignedIn ? 'local-preview@wireseal.dev' : null);

  const clientIcon = React.useMemo(() => detectClientIcon(requestData), [requestData]);
  const encodedReturnTo = React.useMemo(
    () => encodeURIComponent(currentAuthorizePath),
    [currentAuthorizePath],
  );

  const anySocialOAuthConfigured =
    isGithubOAuthConfigured || isGoogleOAuthConfigured || isTwitterOAuthConfigured;
  const showPrimaryOnOpenRouter = !anySocialOAuthConfigured;
  const authBusy = authBusyProvider !== null;

  async function handleSocialSignIn(provider: 'github' | 'google' | 'twitter') {
    setAuthError(null);
    const isConfigured =
      provider === 'github'
        ? isGithubOAuthConfigured
        : provider === 'google'
          ? isGoogleOAuthConfigured
          : isTwitterOAuthConfigured;
    const unavailableMsg =
      provider === 'github'
        ? copy.githubUnavailable
        : provider === 'google'
          ? copy.googleUnavailable
          : copy.twitterUnavailable;
    const failedMsg =
      provider === 'github'
        ? copy.githubFailed
        : provider === 'google'
          ? copy.googleFailed
          : copy.twitterFailed;

    if (!isConfigured) {
      setAuthError(unavailableMsg);
      return;
    }
    setAuthBusyProvider(provider);
    try {
      await signIn.social({
        provider,
        callbackURL: currentAuthorizePath,
      });
    } catch {
      setAuthError(failedMsg);
      setAuthBusyProvider(null);
    }
  }

  async function handleDecision(decision: 'approve' | 'deny') {
    if (!requestData || submittingDecision) return;
    setSubmittingDecision(decision);
    setSubmitError(null);

    try {
      const headersInit: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (demoSignedIn && localDemoAllowed) {
        headersInit['x-wireseal-demo-session'] = '1';
      }

      const res = await fetch('/api/oauth/mcp/authorize', {
        method: 'POST',
        headers: headersInit,
        body: JSON.stringify({
          decision,
          ...requestData.rawParams,
          zdrOnly,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        redirectTo?: string;
        error?: string;
        error_description?: string;
      };

      if (res.status === 401) {
        setSubmitError(copy.sessionExpiredError);
        setSubmittingDecision(null);
        return;
      }

      if (!res.ok || !payload.redirectTo) {
        setSubmitError(payload.error_description ?? copy.genericSubmitError);
        setSubmittingDecision(null);
        return;
      }

      setRedirectingTo(payload.redirectTo);
      window.location.assign(payload.redirectTo);
    } catch {
      setSubmitError(copy.genericSubmitError);
      setSubmittingDecision(null);
    }
  }

  const verificationLabel = requestData
    ? requestData.source === 'cimd'
      ? copy.verifiedViaCimd
      : requestData.isDesktopScheme
        ? copy.desktopApp
        : requestData.isLoopback
          ? copy.localLoopback
          : copy.registeredViaDcr
    : '';

  const consentViewKey =
    validationError || !requestData
      ? 'invalid'
      : redirectingTo
        ? 'redirecting'
        : !isAuthenticated
          ? 'signin'
          : 'consent';

  return (
    <main
      id="main-content"
      dir="ltr"
      className="relative flex min-h-dvh w-full flex-col items-center justify-center bg-background px-4 py-8 text-foreground sm:px-6"
    >
      <div className="w-full max-w-[460px] space-y-4">
        {/* Main Razor-Clean Obsidian Consent Card */}
        <motion.section
          aria-label="Wireseal MCP OAuth 2.1 Authorization"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(8px)' }}
          animate={{
            opacity: 1,
            transform: 'translateY(0px)',
            transition: { duration: reduceMotion ? 0.01 : 0.22, ease: EASE_OUT },
          }}
          className="overflow-hidden rounded-2xl border border-border-strong bg-surface-solid shadow-[0_24px_80px_-24px_rgba(0,0,0,0.75)]"
        >
          {/* Subtle OpticalSilkCanvas Header Accent + Wireseal L5 ↔ Client Visual Bridge */}
          <div className="relative flex h-[92px] items-center justify-center overflow-hidden border-b border-border px-6">
            <OpticalSilkCanvas
              seed={validationError ? 4.2 : 2.9}
              className="absolute inset-0 block h-full w-full"
            />
            <div className="relative z-10 flex flex-col items-center gap-2">
              <div
                dir="ltr"
                className="inline-flex h-10 items-center gap-2.5 rounded-full border border-border-strong bg-background/75 px-3.5 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
              >
                <WiresealLogo size={22} className="text-foreground" />
                <span className="h-px w-4 bg-gradient-to-r from-verified/35 via-verified to-verified/35" />
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    validationError
                      ? 'bg-failed shadow-[0_0_8px_rgba(239,68,68,0.75)]'
                      : 'bg-verified shadow-[0_0_8px_rgba(16,185,129,0.85)]',
                  )}
                />
                <span className="h-px w-4 bg-gradient-to-r from-verified/35 via-verified to-verified/35" />
                <ClientIcon client={clientIcon} size={18} className="text-foreground" />
              </div>

              <span
                dir="ltr"
                className="font-mono text-[10px] tracking-[0.06em] text-muted-foreground"
              >
                {copy.badgeOAuth}
              </span>
            </div>
          </div>

          <div className="p-6 sm:p-7">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={consentViewKey}
                initial={
                  reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(6px)' }
                }
                animate={{
                  opacity: 1,
                  transform: 'translateY(0px)',
                  transition: { duration: reduceMotion ? 0.01 : 0.18, ease: EASE_OUT },
                }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : {
                        opacity: 0,
                        transform: 'translateY(4px)',
                        transition: { duration: 0.11, ease: EASE_OUT },
                      }
                }
              >
            {/* Case 1: Invalid OAuth Request — NEVER redirect to untrusted redirect_uri */}
            {validationError || !requestData ? (
              <div className="space-y-5 text-center">
                <div className="mx-auto inline-flex size-11 items-center justify-center rounded-full border border-failed-border bg-failed-bg text-failed">
                  <ShieldAlert className="size-5" aria-hidden="true" />
                </div>

                <div className="space-y-1.5">
                  <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {copy.invalidTitle}
                  </h1>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {copy.invalidSubtitle}
                  </p>
                </div>

                <div className="rounded-xl border border-failed-border/80 bg-failed-bg/60 p-3.5 text-start">
                  <div
                    dir="ltr"
                    className="font-mono text-[11px] font-semibold text-failed"
                  >
                    {validationError?.code ?? 'invalid_request'}
                  </div>
                  <p
                    dir="ltr"
                    className="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-secondary-foreground"
                  >
                    {validationError?.description ?? 'Malformed authorization request parameters.'}
                  </p>
                </div>

                <Link
                  href="/connect"
                  className="inline-flex h-10 w-full items-center justify-center rounded-full border border-border-strong bg-transparent px-4 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover instrument-press"
                >
                  {copy.backToWireseal}
                </Link>
              </div>
            ) : redirectingTo ? (
              /* Case 2: Post-Decision Redirect Handoff (with Desktop Scheme fallback link) */
              <div className="space-y-5 text-center">
                <div className="mx-auto inline-flex size-11 items-center justify-center rounded-full border border-verified-border bg-verified-bg text-verified">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                </div>

                <div className="space-y-1.5">
                  <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {copy.redirectingTitle(requestData.clientName)}
                  </h1>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {copy.redirectingDesktopHint}
                  </p>
                </div>

                <a
                  href={redirectingTo}
                  className="cta-glint inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 instrument-press"
                >
                  <span>{copy.continueManuallyBtn}</span>
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              </div>
            ) : !isAuthenticated ? (
              /* Case 3: Valid Request, Visitor Not Signed In Yet (Preserves full /oauth/authorize?... callbackURL) */
              <div className="space-y-5">
                <div className="space-y-2 text-center">
                  <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {copy.signInTitle}
                  </h1>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {copy.signInSubtitle(requestData.clientName)}
                  </p>
                </div>

                {/* Verified Client Context Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-inset px-3.5 py-2.5 text-xs">
                  <span dir="ltr" className="truncate font-semibold text-foreground">
                    {requestData.clientName}
                  </span>
                  <span
                    dir="ltr"
                    className="inline-flex max-w-full items-center gap-1.5 truncate font-mono text-[11px] text-verified"
                  >
                    <span className="size-1.5 shrink-0 rounded-full bg-verified" aria-hidden="true" />
                    <span className="truncate">
                      {requestData.verifiedDomain ?? requestData.redirectDisplayHost}
                    </span>
                  </span>
                </div>

                {/* 1-Click Sign-In Stack */}
                <div className="space-y-2.5">
                  {isGithubOAuthConfigured && (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleSocialSignIn('github')}
                      className="cta-glint inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-92 disabled:opacity-50 instrument-press"
                    >
                      {authBusyProvider === 'github' ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Github className="size-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>{copy.continueWithGithub}</span>
                    </button>
                  )}

                  {(isGoogleOAuthConfigured || isTwitterOAuthConfigured) && (
                    <div
                      className={cn(
                        'grid gap-2.5',
                        isGoogleOAuthConfigured && isTwitterOAuthConfigured
                          ? 'grid-cols-2'
                          : 'grid-cols-1',
                      )}
                    >
                      {isGoogleOAuthConfigured && (
                        <button
                          type="button"
                          disabled={authBusy}
                          aria-label={copy.continueWithGoogle}
                          onClick={() => void handleSocialSignIn('google')}
                          className={cn(
                            'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-xs transition-colors disabled:opacity-50 instrument-press',
                            !isGithubOAuthConfigured && !isTwitterOAuthConfigured
                              ? 'cta-glint bg-primary font-semibold text-primary-foreground hover:opacity-92'
                              : 'border border-border-strong bg-transparent font-medium text-foreground hover:border-foreground/30 hover:bg-surface-hover',
                          )}
                        >
                          {authBusyProvider === 'google' ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <GoogleAuthIcon className="size-4 shrink-0" />
                          )}
                          <span>
                            {isTwitterOAuthConfigured ? 'Google' : copy.continueWithGoogle}
                          </span>
                        </button>
                      )}

                      {isTwitterOAuthConfigured && (
                        <button
                          type="button"
                          disabled={authBusy}
                          aria-label={copy.continueWithTwitter}
                          onClick={() => void handleSocialSignIn('twitter')}
                          className={cn(
                            'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-xs transition-colors disabled:opacity-50 instrument-press',
                            !isGithubOAuthConfigured && !isGoogleOAuthConfigured
                              ? 'cta-glint bg-primary font-semibold text-primary-foreground hover:opacity-92'
                              : 'border border-border-strong bg-transparent font-medium text-foreground hover:border-foreground/30 hover:bg-surface-hover',
                          )}
                        >
                          {authBusyProvider === 'twitter' ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <XAuthIcon className="size-3.5 shrink-0" />
                          )}
                          <span>
                            {isGoogleOAuthConfigured ? 'X' : copy.continueWithTwitter}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  <a
                    href={`/api/oauth/openrouter/start?return_to=${encodedReturnTo}`}
                    className={cn(
                      'group flex h-10 w-full items-center justify-between gap-3 rounded-full px-4 text-xs font-medium transition-colors instrument-press',
                      showPrimaryOnOpenRouter
                        ? 'cta-glint bg-primary font-semibold text-primary-foreground hover:opacity-92'
                        : 'border border-border-strong bg-transparent text-foreground hover:border-foreground/30 hover:bg-surface-hover',
                    )}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <BrandIcon
                        brandKey="openrouter"
                        size={15}
                        className={showPrimaryOnOpenRouter ? undefined : 'text-verified'}
                      />
                      <span>{copy.continueWithOpenRouter}</span>
                    </span>
                    <ArrowRight
                      className="size-3.5 opacity-70 transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </a>
                </div>

                <AnimatePresence initial={false}>
                  {authError && (
                    <motion.div
                      key={`oauth-auth-err-${authError}`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.01 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.18, ease: EASE_OUT },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.13, ease: EASE_OUT },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <p className="border-s-2 border-degraded ps-3 text-xs text-degraded">
                        {authError}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-[11.5px] text-muted-foreground">
                  <Link
                    href="/keys"
                    className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    <span>{copy.orManageKeys}</span>
                  </Link>

                  {localDemoAllowed && (
                    <button
                      type="button"
                      onClick={() => setDemoSignedIn(true)}
                      className="inline-flex cursor-pointer items-center gap-1 font-medium text-verified hover:underline underline-offset-4 instrument-press"
                    >
                      <FlaskConical className="size-3" aria-hidden="true" />
                      <span>{copy.localPreviewBtn}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              /* Case 4: Valid Request + Authenticated User Consent Screen */
              <div className="space-y-5">
                {/* Client Identity Header */}
                <div className="space-y-1.5 text-center">
                  <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {copy.authorizeHeading(requestData.clientName)}
                  </h1>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {copy.authorizeSubline}
                  </p>
                </div>

                {/* Verified Metadata Ledger */}
                <div className="divide-y divide-border rounded-xl border border-border bg-inset text-xs">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="shrink-0 text-muted-foreground">{copy.redirectLabel}</span>
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'shrink-0 rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified',
                          locale === 'en' && 'font-mono',
                        )}
                      >
                        {verificationLabel}
                      </span>
                      <code
                        dir="ltr"
                        title={requestData.redirectUri}
                        className="truncate font-mono text-[11px] text-foreground"
                      >
                        {requestData.verifiedDomain ?? requestData.redirectDisplayHost}
                      </code>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="shrink-0 text-muted-foreground">{copy.resourceLabel}</span>
                    <code dir="ltr" className="truncate font-mono text-[11px] text-secondary-foreground">
                      {requestData.resource ?? requestData.canonicalResource}
                    </code>
                  </div>

                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="shrink-0 text-muted-foreground">{copy.accountLabel}</span>
                    <div className="flex min-w-0 items-center gap-2">
                      {displayEmail && (
                        <span
                          dir="ltr"
                          className="max-w-[160px] truncate font-mono text-[11px] text-foreground"
                        >
                          {displayEmail}
                        </span>
                      )}
                      {connectedProviderCount > 0 ? (
                        <span className="shrink-0 text-[11px] text-verified">
                          · {copy.sourcesConnected(connectedProviderCount)}
                        </span>
                      ) : (
                        <Link
                          href="/keys"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 text-[11px] text-verified hover:underline underline-offset-4"
                        >
                          · {copy.addFreeSources}
                        </Link>
                      )}
                    </div>
                  </div>
                </div>

                {/* Requested Permissions */}
                <div className="space-y-2.5">
                  <div
                    className={cn(
                      'text-muted-foreground',
                      locale === 'en'
                        ? 'font-mono text-[10.5px] uppercase tracking-[0.06em]'
                        : 'text-[11.5px] font-medium',
                    )}
                  >
                    {copy.permissionsTitle}
                  </div>

                  <ul className="space-y-2">
                    {requestData.scopes.map((scopeItem) => (
                      <li
                        key={scopeItem}
                        className="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5"
                      >
                        <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-verified-border bg-verified-bg text-verified">
                          <Check className="size-2.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-xs font-medium text-foreground">
                              {copy.scopeTitles[scopeItem]}
                            </span>
                            <code
                              dir="ltr"
                              className="font-mono text-[10px] text-muted-foreground"
                            >
                              {scopeItem}
                            </code>
                          </div>
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {copy.scopeDescs[scopeItem]}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Optional Enforce ZDR-Only Toggle */}
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-inset px-3.5 py-3 transition-colors hover:border-border-strong">
                  <input
                    type="checkbox"
                    checked={zdrOnly}
                    onChange={(e) => setZdrOnly(e.target.checked)}
                    disabled={submittingDecision !== null}
                    className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-border-strong accent-emerald-500"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <ShieldCheck className="size-3.5 text-verified" aria-hidden="true" />
                      <span>{copy.zdrTitle}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {copy.zdrDesc}
                    </p>
                  </div>
                </label>

                <AnimatePresence initial={false}>
                  {submitError && (
                    <motion.div
                      key={`oauth-submit-err-${submitError}`}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={
                        reduceMotion
                          ? { opacity: 1, transition: { duration: 0.01 } }
                          : {
                              height: 'auto',
                              opacity: 1,
                              transition: { duration: 0.18, ease: EASE_OUT },
                            }
                      }
                      exit={
                        reduceMotion
                          ? { opacity: 0, transition: { duration: 0.01 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.13, ease: EASE_OUT },
                            }
                      }
                      className="overflow-hidden"
                    >
                      <div
                        role="alert"
                        className="rounded-lg border border-failed-border bg-failed-bg px-3 py-2 text-xs text-failed"
                      >
                        {submitError}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Primary White Pill Authorize + Hairline Cancel */}
                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submittingDecision !== null}
                    onClick={() => void handleDecision('deny')}
                    className="inline-flex h-10 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-transparent px-5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-50 instrument-press"
                  >
                    {submittingDecision === 'deny' ? copy.cancellingBtn : copy.cancelBtn}
                  </button>

                  <button
                    type="button"
                    disabled={submittingDecision !== null}
                    onClick={() => void handleDecision('approve')}
                    className="cta-glint inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-92 disabled:opacity-50 instrument-press"
                  >
                    {submittingDecision === 'approve' && (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {submittingDecision === 'approve' ? copy.authorizingBtn : copy.authorizeBtn}
                    </span>
                  </button>
                </div>

                {/* Transparent Revocability Footer Note */}
                <div className="flex items-start gap-2 pt-1 text-[11px] leading-relaxed text-muted-foreground">
                  <Lock className="mt-0.5 size-3 shrink-0 text-verified" aria-hidden="true" />
                  <span>{copy.revocableNote}</span>
                </div>
              </div>
            )}
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.section>

        {/* Quiet Footer: Brand Link + 4-Locale Switcher */}
        <footer className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
          <Link href="/" className="font-mono text-[10.5px] transition-colors hover:text-foreground">
            wireseal.dev
          </Link>

          <LayoutGroup id="oauth-locale-switcher">
            <div role="group" aria-label="Language" className="inline-flex items-center gap-1">
              {SUPPORTED_LOCALES.map((code) => {
                const active = code === locale;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLocale(code)}
                    className={cn(
                      'relative cursor-pointer rounded-md px-1.5 py-0.5 text-[10.5px] transition-colors',
                      code === 'en' && 'font-mono',
                      active
                        ? 'font-semibold text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="oauth-locale-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-0 z-0 rounded-md bg-surface-solid ring-1 ring-border-strong"
                      />
                    )}
                    <span className="relative z-10">{LOCALE_META[code].shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </footer>
      </div>
    </main>
  );
}
