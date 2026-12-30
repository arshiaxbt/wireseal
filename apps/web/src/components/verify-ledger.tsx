'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import { useDirectory } from './directory-provider';
import { WorkspaceHeaderStrip, StripActionLabel } from './workspace-header-strip';
import { incidentBadge, workspaceLayout, workspaceAction, pageSubtitle } from '@/lib/page-layout';
import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Loader2,
  RefreshCw,
  Rss,
  Search,
  Shield,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { IncidentRecord, QuantizationSummary } from '@wireseal/shared/trust-score';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import { getLiveModelRoutes, toOfflineProviderSet } from '@/lib/live-availability';
import { verifyReceiptProofInBrowser, type BrowserProof } from '@/lib/verify-client';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { useWireseal } from './app-providers';
import { trackFunnelEvent } from '@/lib/analytics';
import {
  buildReceiptBadgeMarkdown,
  buildReceiptPermalinkUrl,
  buildTrustBadgeMarkdown,
  isValidReceiptPermalinkId,
  STATIC_TRUST_BADGES,
} from '@/lib/trust-badges';
import { ReceiptSeal, sealState } from './receipt-seal';
import { CopyButton } from './copy-button';
import { RoutingSimulator } from './routing-simulator';
import { ViewModeTabs } from './view-mode-tabs';
import { WIRESEAL_GITHUB_URL } from '@/lib/social-links';
import { EASE_OUT, SPRING_CONTROL, accordionMotion, fadeMotion } from '@/lib/motion';
import { formatMessage, type Locale } from '@/lib/i18n';
import { LogPublication } from './log-publication';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import { cn, formatModelMaker, formatRelativeTime, truncateMiddle } from '@/lib/utils';
import { formatProviderShort } from '@/lib/catalog-utils';

type AccessFilter = 'all' | 'openrouter-free' | 'free-byok';

interface RowCheckState {
  readonly status: 'checking' | 'complete' | 'error';
  readonly proof?: BrowserProof;
  readonly receipt?: WiresealReceipt;
  readonly message?: string;
}

interface ReceiptLookupState {
  readonly status: 'idle' | 'loading' | 'verified' | 'invalid' | 'sample' | 'error';
  readonly receipt?: WiresealReceipt;
  readonly proof?: BrowserProof;
  readonly unavailable?: boolean;
  readonly message?: string;
}

const ILLUSTRATIVE_SAMPLE_RECEIPT: WiresealReceipt = {
  version: '1',
  receiptId: 'rcpt_01JWG8K4Q9sample01',
  issuedAt: '2026-12-25T12:00:00.000Z',
  keyId: 'wireseal-ed25519-sample',
  modelRequested: 'wireseal/never-stop',
  modelServed: 'deepseek/deepseek-v4.1-flash-1214',
  upstreamProvider: 'bazaarlink',
  upstreamRequestId: 'req_sample_429_recovery_01',
  proofTier: 'T1-Audited',
  quotaSource: 'oauth-bazaarlink',
  stream: true,
  requestSha256: '4f3c9b2e8a71d0f5c4196b8e307a21d48f6e09a2b7c3d1e5f80a2c4b6d8e01f2',
  responseSha256: '9a1e7d5c3b04f826d19a4c7e52b03f68d4a1e9c2b5f7083d6a2c4e8f0b1d35a7',
  promptTokens: 48,
  completionTokens: 126,
  ttftMs: 185,
  latencyMs: 640,
  upstreamModelRequested: 'deepseek/deepseek-v4.1-flash-1214',
  upstreamModelReturned: 'deepseek/deepseek-v4.1-flash-1214',
  silentSwapDetected: false,
  toolCallSafety: 'no-tools',
  zdrEnforced: true,
  privacyPolicy: 'zdr',
  failoverCount: 1,
  failoverReason: 'upstream_429',
  attemptedProviders: ['openrouter', 'bazaarlink'],
  neverStopActive: true,
  signature: 'sample_ed25519_sig_preview_only',
};

const CLI_COMMANDS = [
  {
    label: 'Verify Merkle log',
    cmd: 'npx wireseal-verify log-verify',
  },
  {
    label: 'Blind live probe',
    cmd: 'npx wireseal-verify probe prime-intellect/intellect-4:free',
  },
  {
    label: 'BYOK A/B diff',
    cmd: 'npx wireseal-verify diff prime-intellect/intellect-4:free --provider openrouter --byok $OFFICIAL_KEY',
  },
] as const;

function incidentBadgeLabel(type: IncidentRecord['type']): string {
  switch (type) {
    case 'silent-swap':
      return 'Silent Swap';
    case 'forged-tool-blocked':
      return 'Forged Tool Blocked';
    case 'malformed-tool-json':
      return 'Malformed Tool JSON';
    case 'drift-quarantine':
      return 'Drift Quarantine';
    case 'upstream-offline':
      return 'Upstream Offline';
  }
}

function buildQuantizationMap(
  models: readonly EnrichedModelEntry[],
): Record<string, QuantizationSummary> {
  const out: Record<string, QuantizationSummary> = {};
  for (const entry of models) {
    if (entry.quantization) {
      out[entry.model.id] = entry.quantization;
    }
  }
  return out;
}

const RECEIPT_LIFECYCLE_COPY: Readonly<
  Record<
    Locale,
    {
      readonly catalogLiveTitle: string;
      readonly catalogLiveDesc: string;
      readonly signedResponseTitle: string;
      readonly signedResponseDesc: string;
      readonly savedReceiptTitle: string;
      readonly savedReceiptDesc: string;
    }
  >
> = {
  en: {
    catalogLiveTitle: 'Catalog Live',
    catalogLiveDesc: 'Route is online in the catalog — not proof of a past call.',
    signedResponseTitle: 'Signed response (100%)',
    signedResponseDesc: 'Every response includes Ed25519 signature and SHA-256 digest headers.',
    savedReceiptTitle: 'Saved receipt (7 days)',
    savedReceiptDesc:
      'Stored 7 days for rcpt_ lookup on incidents, 1% sampling, or X-Wireseal-Persist-Receipt: true.',
  },
  es: {
    catalogLiveTitle: 'Catalog Live',
    catalogLiveDesc: 'Ruta disponible en el catálogo — no prueba una llamada previa.',
    signedResponseTitle: 'Respuesta firmada (100%)',
    signedResponseDesc: 'Cada respuesta incluye firma Ed25519 y resúmenes SHA-256 en cabeceras.',
    savedReceiptTitle: 'Recibo guardado (7 días)',
    savedReceiptDesc:
      'Guardado 7 días para consulta rcpt_ en incidentes, muestreo del 1% o X-Wireseal-Persist-Receipt: true.',
  },
  zh: {
    catalogLiveTitle: 'Catalog Live（目录在线）',
    catalogLiveDesc: '仅表示路由在线，不作为历史调用证明。',
    signedResponseTitle: '签名响应（100%）',
    signedResponseDesc: '每次响应均附带 Ed25519 签名与 SHA-256 摘要响应头。',
    savedReceiptTitle: '已保存回执（7 天）',
    savedReceiptDesc:
      '在异常事件、默认 1% 采样或传入 X-Wireseal-Persist-Receipt: true 时保留 7 天供 rcpt_ 查询。',
  },
  fa: {
    catalogLiveTitle: 'Catalog Live (در دسترس)',
    catalogLiveDesc: 'فقط نشان‌دهنده آنلاین بودن مسیر در کاتالوگ است، نه گواهی فراخوانی گذشته.',
    signedResponseTitle: 'پاسخ امضاشده (۱۰۰٪)',
    signedResponseDesc: 'همه پاسخ‌ها دارای هدر امضای Ed25519 و چکیده SHA-256 هستند.',
    savedReceiptTitle: 'رسید ذخیره‌شده (۷ روز)',
    savedReceiptDesc:
      'در رخدادها، نمونه‌برداری ۱٪ یا با X-Wireseal-Persist-Receipt: true به مدت ۷ روز برای جستجوی rcpt_ نگهداری می‌شود.',
  },
  ja: {
    catalogLiveTitle: 'Catalog Live（稼働中）',
    catalogLiveDesc: 'カタログ上のルート稼働を示し、過去の呼び出し証明ではありません。',
    signedResponseTitle: '署名付き応答（100%）',
    signedResponseDesc:
      'すべての応答に Ed25519 署名と SHA-256 ダイジェストヘッダーが付与されます。',
    savedReceiptTitle: '保存済みレシート（7日間）',
    savedReceiptDesc:
      'インシデント、1% サンプリング、または X-Wireseal-Persist-Receipt: true で rcpt_ 照会用に7日間保存されます。',
  },
  ko: {
    catalogLiveTitle: 'Catalog Live (온라인)',
    catalogLiveDesc: '카탈로그상 경로 온라인 여부만 나타내며 과거 호출 증명은 아닙니다.',
    signedResponseTitle: '서명된 응답 (100%)',
    signedResponseDesc: '모든 응답에 Ed25519 서명과 SHA-256 다이제스트 헤더가 포함됩니다.',
    savedReceiptTitle: '저장된 영수증 (7일)',
    savedReceiptDesc:
      '인시던트, 1% 샘플링 또는 X-Wireseal-Persist-Receipt: true 시 rcpt_ 조회용으로 7일간 보관됩니다.',
  },
  de: {
    catalogLiveTitle: 'Catalog Live (Online)',
    catalogLiveDesc: 'Route ist im Katalog online — kein Nachweis für frühere Aufrufe.',
    signedResponseTitle: 'Signierte Antwort (100 %)',
    signedResponseDesc: 'Jede Antwort enthält Ed25519-Signatur- und SHA-256-Digest-Header.',
    savedReceiptTitle: 'Gespeicherter Beleg (7 Tage)',
    savedReceiptDesc:
      '7 Tage für rcpt_-Abfragen bei Vorfällen, 1-%-Sampling oder X-Wireseal-Persist-Receipt: true gespeichert.',
  },
  fr: {
    catalogLiveTitle: 'Catalog Live (En ligne)',
    catalogLiveDesc: 'Route en ligne dans le catalogue — ne prouve pas un appel passé.',
    signedResponseTitle: 'Réponse signée (100 %)',
    signedResponseDesc:
      'Chaque réponse inclut les en-têtes de signature Ed25519 et d’empreinte SHA-256.',
    savedReceiptTitle: 'Reçu enregistré (7 jours)',
    savedReceiptDesc:
      'Conservé 7 jours pour recherche rcpt_ en cas d’incident, échantillonnage 1 % ou X-Wireseal-Persist-Receipt: true.',
  },
  pt: {
    catalogLiveTitle: 'Catalog Live (Online)',
    catalogLiveDesc: 'Rota online no catálogo — não comprova uma chamada anterior.',
    signedResponseTitle: 'Resposta assinada (100%)',
    signedResponseDesc: 'Toda resposta inclui cabeçalhos de assinatura Ed25519 e resumo SHA-256.',
    savedReceiptTitle: 'Recibo salvo (7 dias)',
    savedReceiptDesc:
      'Salvo por 7 dias para consulta rcpt_ em incidentes, amostragem de 1% ou X-Wireseal-Persist-Receipt: true.',
  },
  ru: {
    catalogLiveTitle: 'Catalog Live (Онлайн)',
    catalogLiveDesc: 'Маршрут доступен в каталоге — это не доказательство прошлых вызовов.',
    signedResponseTitle: 'Подписанный ответ (100%)',
    signedResponseDesc: 'Каждый ответ содержит заголовки подписи Ed25519 и дайджеста SHA-256.',
    savedReceiptTitle: 'Сохранённая квитанция (7 дней)',
    savedReceiptDesc:
      'Хранится 7 дней для поиска rcpt_ при инцидентах, выборке 1% или X-Wireseal-Persist-Receipt: true.',
  },
  ar: {
    catalogLiveTitle: 'Catalog Live (متاح)',
    catalogLiveDesc: 'يشير إلى توفر المسار في الكتالوج — وليس إثباتاً لطلب سابق.',
    signedResponseTitle: 'استجابة موقّعة (100%)',
    signedResponseDesc: 'تتضمن كل استجابة ترويسات توقيع Ed25519 وبصمة SHA-256.',
    savedReceiptTitle: 'إيصال محفوظ (7 أيام)',
    savedReceiptDesc:
      'يُحفظ 7 أيام للبحث عبر rcpt_ عند الحوادث أو العيّنة 1% أو X-Wireseal-Persist-Receipt: true.',
  },
  tr: {
    catalogLiveTitle: 'Catalog Live (Çevrimiçi)',
    catalogLiveDesc:
      'Rotanın katalogda çevrimiçi olduğunu gösterir — geçmiş çağrı kanıtı değildir.',
    signedResponseTitle: 'İmzalı yanıt (%100)',
    signedResponseDesc: 'Her yanıt Ed25519 imza ve SHA-256 özet üstbilgilerini içerir.',
    savedReceiptTitle: 'Kayıtlı makbuz (7 gün)',
    savedReceiptDesc:
      'Olaylarda, %1 örneklemede veya X-Wireseal-Persist-Receipt: true ile rcpt_ sorgusu için 7 gün saklanır.',
  },
};

export function VerifyLedger({
  initialRecentReceipts,
}: {
  readonly initialRecentReceipts?: readonly WiresealReceipt[];
} = {}) {
  const searchParams = useSearchParams();
  const { directory, apiBaseUrl, openProofForModel, zdrOnly } = useWireseal();
  const { t, locale } = useI18n();
  const lifecycleCopy = RECEIPT_LIFECYCLE_COPY[locale];
  const permalinkCopy = getReceiptPermalinkCopy(locale);
  const reduceMotion = useReducedMotion();
  const [accessFilter, setAccessFilter] = React.useState<AccessFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const deferredSearchQuery = React.useDeferredValue(searchQuery);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const [rowStates, setRowStates] = React.useState<Record<string, RowCheckState>>({});

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [cryptoTab, setCryptoTab] = React.useState<'jwks' | 'checkpoint'>('jwks');
  const [auditToolsOpen, setAuditToolsOpen] = React.useState(false);
  const [simModelId, setSimModelId] = React.useState<string>(() => {
    const multiRoute = directory.models.find((m) => m.model.routes.length >= 3);
    return multiRoute?.model.id ?? directory.models[0]?.model.id ?? '';
  });

  // Receipt Lookup by ID (`rcpt_...`)
  const [lookupId, setLookupId] = React.useState('');
  const [lookupState, setLookupState] = React.useState<ReceiptLookupState>({ status: 'idle' });
  const lastHandledReceiptRef = React.useRef<string | null>(null);
  const sampleState = React.useRef<'preview' | 'settled' | null>(null);

  // Live Cryptographic Drift, Quantization & Tool-Hijack Radar
  const { incidentsLoaded, incidentFeedFailed } = useDirectory();
  // A manual response takes precedence over an older, still in-flight directory request.
  const [radar, setRadar] = React.useState<readonly IncidentRecord[] | 'error' | null>(null);
  const incidents = radar && radar !== 'error' ? radar : directory.incidents;
  const feedState =
    radar === 'error'
      ? 'error'
      : radar !== null || incidentsLoaded
        ? 'ready'
        : incidentFeedFailed
          ? 'error'
          : 'loading';
  const [expandedAlertGroups, setExpandedAlertGroups] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [quantizationMap, setQuantizationMap] = React.useState<Record<string, QuantizationSummary>>(
    () => buildQuantizationMap(directory.models),
  );
  const [prevDirectoryModels, setPrevDirectoryModels] = React.useState(directory.models);
  if (prevDirectoryModels !== directory.models) {
    setPrevDirectoryModels(directory.models);
    setQuantizationMap(buildQuantizationMap(directory.models));
  }

  const silentSwapCount = React.useMemo(
    () => incidents.filter((i) => i.type === 'silent-swap').length,
    [incidents],
  );

  const groupedIncidents = React.useMemo(() => {
    const groups = new Map<
      string,
      {
        readonly key: string;
        readonly type: IncidentRecord['type'];
        readonly provider: IncidentRecord['provider'];
        readonly modelId: string;
        readonly latest: IncidentRecord;
        readonly items: IncidentRecord[];
      }
    >();
    for (const inc of incidents) {
      const key = `${inc.type}::${inc.provider}::${inc.modelId}`;
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(inc);
      } else {
        groups.set(key, {
          key,
          type: inc.type,
          provider: inc.provider,
          modelId: inc.modelId,
          latest: inc,
          items: [inc],
        });
      }
    }
    return Array.from(groups.values());
  }, [incidents]);

  const offlineProviderSet = React.useMemo(
    () => toOfflineProviderSet(directory.offlineProviders),
    [directory.offlineProviders],
  );
  const [refreshingRadar, setRefreshingRadar] = React.useState(false);
  const [poolProbeRunning, setPoolProbeRunning] = React.useState(false);
  const [poolProbeOutcome, setPoolProbeOutcome] = React.useState<{
    readonly error?: string;
    readonly code?: string;
    readonly status?: number;
    readonly results?: ReadonlyArray<{
      readonly modelId: string;
      readonly ok: boolean;
      readonly passed?: boolean;
      readonly provider?: string;
      readonly receiptId?: string;
      readonly trustScore?: number | null;
      readonly latencyMs?: number;
      readonly error?: string;
    }>;
  } | null>(null);

  const runPoolTrustChallenge = React.useCallback(async () => {
    setPoolProbeRunning(true);
    setPoolProbeOutcome(null);
    try {
      const res = await fetch('/api/verify/live/batch', {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxModels: 3, zdrOnly }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        results?: NonNullable<typeof poolProbeOutcome>['results'];
      };
      if (!res.ok) {
        setPoolProbeOutcome({
          error: json.error ?? `HTTP ${res.status}`,
          code: json.code,
          status: res.status,
        });
      } else {
        setPoolProbeOutcome({ results: json.results ?? [] });
      }
    } catch {
      setPoolProbeOutcome({ error: 'Network error running BYOK pool challenge.' });
    } finally {
      setPoolProbeRunning(false);
    }
  }, [zdrOnly]);

  const filteredModels = React.useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const isLive = (entry: EnrichedModelEntry) =>
      entry.liveAvailable && entry.healthState !== 'pruned';
    return directory.models
      .filter((entry) => {
        if (accessFilter !== 'all' && entry.model.accessMode !== accessFilter) return false;
        if (!q) return true;
        const maker = formatModelMaker(entry.model).toLowerCase();
        return (
          entry.model.id.toLowerCase().includes(q) ||
          entry.model.name.toLowerCase().includes(q) ||
          entry.model.bestFor.toLowerCase().includes(q) ||
          maker.includes(q) ||
          entry.model.routes.some(
            (r) =>
              r.provider.toLowerCase().includes(q) ||
              formatProviderShort(r.provider).toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => Number(isLive(b)) - Number(isLive(a)));
  }, [directory.models, accessFilter, deferredSearchQuery]);

  const lookupAbortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    return () => {
      lookupAbortRef.current?.abort();
      // A remount must restart any URL lookup whose fetch was just aborted.
      lastHandledReceiptRef.current = null;
      sampleState.current = null;
    };
  }, []);

  const latestRealReceipt =
    directory.recentReceipts[0] ??
    initialRecentReceipts?.[0] ??
    directory.models.find((m) => m.latestReceipt)?.latestReceipt ??
    null;

  const latestRealReceiptId =
    latestRealReceipt?.receiptId ??
    directory.models.find((m) => m.latestReceiptId)?.latestReceiptId ??
    null;

  const showSample = React.useCallback(() => {
    lookupAbortRef.current?.abort();
    setLookupId(ILLUSTRATIVE_SAMPLE_RECEIPT.receiptId);
    setLookupState({ status: 'sample', receipt: ILLUSTRATIVE_SAMPLE_RECEIPT });
  }, []);

  const runReceiptLookup = React.useCallback(
    async (rawId: string, options?: { fallbackToSample?: boolean; local?: WiresealReceipt }) => {
      const targetId = typeof rawId === 'string' ? rawId.trim() : '';
      if (!targetId) return;
      if (sampleState.current) sampleState.current = 'settled';
      setLookupId(targetId);
      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;
      const { signal } = controller;

      const fail = () => {
        if (options?.fallbackToSample) showSample();
        else setLookupState({ status: 'error', message: t.workspace.lookupError });
      };
      if (!isValidReceiptPermalinkId(targetId)) {
        fail();
        return;
      }
      setLookupState({ status: 'loading' });
      const timer = setTimeout(() => {
        controller.abort();
        fail();
      }, 20_000);
      const clearTimer = () => clearTimeout(timer);
      signal.addEventListener('abort', clearTimer, { once: true });
      try {
        let receipt = options?.local;
        if (!receipt) {
          const res = await fetch(`/api/receipts/${encodeURIComponent(targetId)}`, { signal, redirect: 'manual' });
          if (signal.aborted) return;
          if (!res.ok) {
            if (options?.fallbackToSample) return showSample();
            setLookupState({
              status: 'error',
              unavailable: res.status === 404,
              message: `${t.workspace.lookupError} (HTTP ${res.status})`,
            });
            return;
          }
          receipt = await res.json() as WiresealReceipt;
        }
        if (signal.aborted) return;
        // A valid signature on a different receipt cannot answer this lookup.
        if (receipt?.receiptId !== targetId || typeof receipt.modelServed !== 'string' ||
            typeof receipt.upstreamProvider !== 'string') {
          fail();
          return;
        }
        const proof = await verifyReceiptProofInBrowser(receipt, directory.jwks, apiBaseUrl, signal);
        if (signal.aborted) return;
        setLookupState({ status: proof.signature.ok ? 'verified' : 'invalid', receipt, proof });
        if (proof.signature.ok) {
          void trackFunnelEvent('wireseal_receipt_verified', {
            source: 'verify-ledger',
            signatureValid: true,
            merkleStatus: proof.merkle.status,
            merkleVerified: proof.merkle.status === 'verified',
            zdrEnforced: Boolean(receipt.zdrEnforced),
          });
        }
      } catch {
        if (!signal.aborted) fail();
      } finally {
        clearTimer();
        signal.removeEventListener('abort', clearTimer);
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
      }
    },
    [apiBaseUrl, directory.jwks, showSample, t.workspace.lookupError],
  );

  const receiptParam = searchParams.get('receipt')?.trim() ?? null;
  const sampleParam = searchParams.get('sample')?.trim() ?? null;
  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (receiptParam) {
        if (lastHandledReceiptRef.current === receiptParam) return;
        lastHandledReceiptRef.current = receiptParam;
        sampleState.current = null;
        void runReceiptLookup(receiptParam);
      } else if (sampleParam === '1') {
        lastHandledReceiptRef.current = null;
        if (sampleState.current === 'settled') return;
        // The static directory has no receipts. Replace the illustrative example
        // once when live data arrives, unless the visitor has started editing.
        if (latestRealReceiptId) {
          sampleState.current = 'settled';
          void runReceiptLookup(latestRealReceiptId, latestRealReceipt
            ? { local: latestRealReceipt } : { fallbackToSample: true });
        } else if (!sampleState.current) {
          sampleState.current = 'preview';
          showSample();
        }
      } else if (lastHandledReceiptRef.current || sampleState.current) {
        lastHandledReceiptRef.current = null;
        sampleState.current = null;
        lookupAbortRef.current?.abort();
        setLookupId('');
        setLookupState({ status: 'idle' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [receiptParam, sampleParam, latestRealReceipt, latestRealReceiptId, runReceiptLookup, showSample]);

  async function handleRefreshRadar() {
    setRefreshingRadar(true);
    try {
      const res = await fetch('/api/incidents', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as {
        incidents?: IncidentRecord[];
        incidentsLoaded?: boolean;
        source?: string;
        quantization?: Record<string, QuantizationSummary>;
      };
      if (
        !Array.isArray(data.incidents) ||
        !(data.incidentsLoaded ?? data.source !== 'static-catalog')
      )
        throw new Error();
      setRadar(data.incidents);
      if (data.quantization && typeof data.quantization === 'object')
        setQuantizationMap(data.quantization);
    } catch {
      setRadar('error');
    } finally {
      setRefreshingRadar(false);
    }
  }

  function handleLookupSubmit(event: React.FormEvent) {
    event.preventDefault();
    void runReceiptLookup(lookupId);
  }

  async function handleVerifyRowLocal(modelId: string, receipt: WiresealReceipt) {
    setRowStates((prev) => ({ ...prev, [modelId]: { status: 'checking', receipt } }));
    try {
      const proof = await verifyReceiptProofInBrowser(receipt, directory.jwks, apiBaseUrl);
      setRowStates((prev) => ({
        ...prev,
        [modelId]: { status: 'complete', proof, receipt },
      }));
    } catch {
      setRowStates((prev) => ({
        ...prev,
        [modelId]: { status: 'error', receipt, message: 'WebCrypto verification error' },
      }));
    }
  }

  const quantizationEntries = React.useMemo(
    () =>
      Object.entries(quantizationMap).map(([modelId, summary]) => ({
        modelId,
        modelName: directory.models.find((m) => m.model.id === modelId)?.model.name ?? modelId,
        summary,
      })),
    [quantizationMap, directory.models],
  );

  const health = (
    <div
      role="status"
      data-incident-state={feedState}
      className={cn(incidentBadge, feedState === 'ready' && silentSwapCount > 0 && 'border-failed/30')}
    >
      <AnimatePresence initial={false}>
        <motion.span
          key={feedState + incidents.length + ':' + silentSwapCount}
          className="col-start-1 row-start-1 inline-flex items-center gap-1.5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.12 }}
        >
          {feedState === 'loading' ? (
            t.common.loading
          ) : feedState === 'error' ? (
            <button
              type="button"
              className="instrument-press text-degraded"
              disabled={refreshingRadar}
              onClick={() => void handleRefreshRadar()}
            >
              {t.workspace.feedError} · {t.verify.refresh}
            </button>
          ) : incidents.length === 0 ? (
            <>
              <CheckCircle2 className="size-3.5 shrink-0 text-verified" />
              <span className="text-verified">{t.verify.noSwaps24h}</span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  silentSwapCount > 0 ? 'bg-failed' : 'bg-degraded',
                )}
              />
              <span>
                {silentSwapCount} {t.status.swaps} ·{' '}
                {formatMessage(t.verify.incidentsCount, { count: incidents.length })}
              </span>
            </>
          )}
        </motion.span>
      </AnimatePresence>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className={workspaceLayout}>
      <WorkspaceHeaderStrip
        title={t.verify.title}
        seed={4.8}
        metadata={<div className="hidden lg:flex">{health}</div>}
      >
        <button
          type="button"
          disabled={poolProbeRunning}
          onClick={() => void runPoolTrustChallenge()}
          aria-label={poolProbeRunning ? t.proofDrawer.probing : t.proofDrawer.runLive}
          title={t.proofDrawer.runLive}
          className={workspaceAction}
        >
          {poolProbeRunning ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
          ) : (
            <Shield className="size-3.5 shrink-0" />
          )}
          <StripActionLabel short={poolProbeRunning ? t.common.loading : t.proofDrawer.runLiveShort}>
            {poolProbeRunning ? t.proofDrawer.probing : t.proofDrawer.runLive}
          </StripActionLabel>
        </button>
      </WorkspaceHeaderStrip>
      <ViewModeTabs
        ariaLabel="Verify and Kyoto Lab views"
        items={[
          { href: localizePath('/verify', locale), label: permalinkCopy.receiptVerifierTab, active: true },
          { href: localizePath('/kyoto', locale), label: permalinkCopy.kyotoLabTab, active: false },
        ]}
      />
      <div className="space-y-2">
        <div className="flex lg:hidden">{health}</div>
        <p className={pageSubtitle}>
          {formatMessage(t.verify.subtitleTemplate, {
            models: directory.models.length + MEDIA_MODELS.length,
          })}
        </p>
      </div>

      <LogPublication />

      <AnimatePresence initial={false}>
        {poolProbeOutcome && (
          <motion.section
            {...fadeMotion(reduceMotion, 0.18, 0.13)}
            className="rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {t.extras.verify.optInChallenge}
              </span>
              <button
                type="button"
                onClick={() => setPoolProbeOutcome(null)}
                className="cursor-pointer text-muted-foreground hover:text-foreground instrument-press"
                aria-label={t.common.close}
              >
                <X className="size-3.5" />
              </button>
            </div>
            {poolProbeOutcome.error ? (
              <p className="mt-1 text-degraded">
                <span>{poolProbeOutcome.error}</span>
                {(poolProbeOutcome.status === 401 ||
                  poolProbeOutcome.code === 'auth_required' ||
                  poolProbeOutcome.code === 'no_connected_providers') && (
                  <Link
                    href={localizePath('/keys', locale)}
                    className="ms-1.5 font-medium text-foreground underline underline-offset-2 hover:text-verified"
                  >
                    {t.status.connectInKeys}
                  </Link>
                )}
              </p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                {(poolProbeOutcome.results ?? []).map((item) => (
                  <div
                    key={item.modelId}
                    className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-2.5 py-1 font-mono text-[11px]"
                  >
                    <span
                      className={
                        item.ok ? (item.passed ? 'text-verified' : 'text-degraded') : 'text-failed'
                      }
                    >
                      {item.ok
                        ? typeof item.trustScore === 'number' && Number.isFinite(item.trustScore)
                          ? `${item.trustScore}/100`
                          : item.passed
                            ? 'PASS'
                            : 'FAIL'
                        : 'ERR'}
                    </span>
                    <span className="text-foreground">{item.modelId}</span>
                    {item.receiptId ? (
                      <button
                        type="button"
                        onClick={() => void runReceiptLookup(item.receiptId!)}
                        className="cursor-pointer text-muted-foreground underline hover:text-foreground instrument-press"
                      >
                        {truncateMiddle(item.receiptId, 8, 4)}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">{item.error}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* Borderless Receipt Lookup Bar (Direct on Canvas — Zero Gray Box) */}
      <section className="space-y-4 border-b border-border pb-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t.verify.lookupTitle}</h2>
          {latestRealReceiptId && (
            <button
              type="button"
              onClick={() => void runReceiptLookup(latestRealReceiptId, { local: latestRealReceipt ?? undefined })}
              className="cursor-pointer font-mono text-xs text-secondary-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
            >
              {t.verify.tryLatest} (
              <span dir="ltr">{truncateMiddle(latestRealReceiptId, 10, 4)}</span>)
            </button>
          )}
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-wrap items-center gap-3">
          <div
            dir="ltr"
            className="flex h-10 min-w-56 flex-1 items-center gap-2.5 border-b border-border px-1 focus-within:border-foreground"
          >
            <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={lookupId}
              onChange={(e) => {
                if (sampleState.current) sampleState.current = 'settled';
                lookupAbortRef.current?.abort();
                setLookupState({ status: 'idle' });
                setLookupId(e.target.value);
              }}
              dir="ltr"
              placeholder="rcpt_..."
              aria-label={t.proofDrawer.receiptId}
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={lookupState.status === 'loading' || lookupState.status === 'sample' || !lookupId.trim()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 instrument-press"
          >
            {lookupState.status === 'loading' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="size-3.5" />
            )}
            {t.verify.lookupButton}
          </button>
        </form>

        <MinimalDisclosure
          compact
          data-receipt-lifecycle="true"
          className="group pt-0.5 text-[11px] text-muted-foreground"
          summaryClassName="inline-flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden"
          title={
            <>
              <span>
                {lifecycleCopy.catalogLiveTitle} · {lifecycleCopy.signedResponseTitle} ·{' '}
                {lifecycleCopy.savedReceiptTitle}
              </span>
            </>
          }
        >
          <div className="mt-2 grid gap-3 border-t border-border/60 pt-2.5 sm:grid-cols-3">
            <div>
              <div className="font-mono font-medium text-foreground">
                {lifecycleCopy.catalogLiveTitle}
              </div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {lifecycleCopy.catalogLiveDesc}
              </p>
            </div>
            <div>
              <div className="font-mono font-medium text-foreground">
                {lifecycleCopy.signedResponseTitle}
              </div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {lifecycleCopy.signedResponseDesc}
              </p>
            </div>
            <div>
              <div className="font-mono font-medium text-verified">
                {lifecycleCopy.savedReceiptTitle}
              </div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {lifecycleCopy.savedReceiptDesc}
              </p>
            </div>
          </div>
        </MinimalDisclosure>

        {/* A new lookup must remove the old verdict synchronously. */}
        <div role="status" aria-busy={lookupState.status === 'loading'} className="min-h-5">
          {lookupState.status === 'loading' && (
            <motion.div
              {...fadeMotion(reduceMotion)}
              className="min-h-32 text-xs text-muted-foreground"
            >
              {t.common.loading}
            </motion.div>
          )}
          {lookupState.status === 'error' && (
            <motion.div
              key={`lookup-error-${lookupState.message}`}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.1 } }
                  : { height: 'auto', opacity: 1, transition: { duration: 0.22, ease: EASE_OUT } }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.08 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }
              }
              className="overflow-hidden"
            >
              {lookupState.unavailable ? (
                <ReceiptSeal proof={null} locale={locale} />
              ) : (
                <div className="flex items-center gap-2 border-s-2 border-failed ps-3 text-xs text-failed">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  <span>{lookupState.message}</span>
                </div>
              )}
            </motion.div>
          )}

          {(lookupState.status === 'verified' ||
            lookupState.status === 'invalid' ||
            lookupState.status === 'sample') &&
            lookupState.receipt && (
              <motion.div
                key={`lookup-${lookupState.status}-${lookupState.receipt.receiptId}`}
                initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={
                  reduceMotion
                    ? { opacity: 1, transition: { duration: 0.12 } }
                    : { height: 'auto', opacity: 1, transition: { duration: 0.24, ease: EASE_OUT } }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.17, ease: EASE_OUT } }
                }
                className="overflow-hidden"
              >
                <div
                  data-receipt-sample={lookupState.status === 'sample' ? 'true' : undefined}
                  className="space-y-3 pt-1 text-xs"
                >
                  {lookupState.proof && <ReceiptSeal proof={lookupState.proof} locale={locale} />}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {lookupState.status === 'sample' && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-degraded">
                        <ShieldCheck className="size-3.5" />
                        {t.extras.verify.sampleNotice}
                      </span>
                    )}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          openProofForModel(lookupState.receipt!.modelServed, lookupState.receipt)
                        }
                        className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-foreground hover:underline underline-offset-4 instrument-press"
                      >
                        {t.verify.fullProof}
                        <ArrowUpRight className="size-3" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-secondary-foreground">
                    <span>
                      {permalinkCopy.modelLabel}:{' '}
                      <strong dir="ltr" className="text-foreground">
                        {lookupState.receipt.modelServed}
                      </strong>
                    </span>
                    <span>
                      {permalinkCopy.providerShort}:{' '}
                      <bdi dir="ltr">{formatProviderShort(lookupState.receipt.upstreamProvider)}</bdi>
                    </span>
                    {lookupState.proof?.signature.signatureValid && (
                      <>
                        {lookupState.proof.signature.modelMatched && (
                          <span>{permalinkCopy.modelMatched}</span>
                        )}
                        {lookupState.receipt.zdrEnforced ? (
                          <span>{permalinkCopy.zdrEnforced}</span>
                        ) : (
                          lookupState.receipt.privacyPolicy === 'zdr' && (
                            <span>{permalinkCopy.zdrModelPolicy}</span>
                          )
                        )}
                      </>
                    )}
                  </div>

                  {lookupState.status === 'verified' && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <CopyButton
                        value={buildReceiptPermalinkUrl(lookupState.receipt.receiptId, locale)}
                        label={permalinkCopy.copyPermalink}
                        copiedLabel={t.common.copied}
                        className="h-7 rounded-full px-2.5 text-[11px]"
                      />
                      <CopyButton
                        value={buildReceiptBadgeMarkdown(lookupState.receipt.receiptId)}
                        label={permalinkCopy.copyInspectLink}
                        copiedLabel={t.common.copied}
                        className="h-7 rounded-full px-2.5 text-[11px]"
                      />
                      <Link
                        href={
                          locale === 'en'
                            ? `/verify/${encodeURIComponent(lookupState.receipt.receiptId)}`
                            : `/${locale}/verify/${encodeURIComponent(lookupState.receipt.receiptId)}`
                        }
                        className="inline-flex items-center gap-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {permalinkCopy.openPermalink}
                        <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                      </Link>
                      <a
                        href={WIRESEAL_GITHUB_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void trackFunnelEvent('wireseal_github_outbound', {
                            source: 'verified_receipt',
                          });
                        }}
                        className="ms-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <span>{t.common.starOnGithub}</span>
                        <ArrowUpRight className="size-3 rtl:-scale-x-100" aria-hidden="true" />
                      </a>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
        </div>
      </section>

      {/* Curated Models Verification List — Matches Home 3C Hairline Style (Zero Gray Boxes) */}
      <section className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border">
          <LayoutGroup id="verify-access-tabs">
            <div className="no-scrollbar flex max-w-full items-center gap-6 overflow-x-auto overflow-y-hidden text-xs">
              {(
                [
                  { id: 'all', label: `${t.verify.filterAll} (${directory.models.length})` },
                  { id: 'openrouter-free', label: `OpenRouter (${directory.eliteModels.length})` },
                  {
                    id: 'free-byok',
                    label: `${t.workspace.freeByok} (${directory.optionalByokModels.length})`,
                  },
                ] as const
              ).map((tab) => {
                const active = accessFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAccessFilter(tab.id)}
                    className={cn(
                      'relative shrink-0 cursor-pointer whitespace-nowrap pb-3 text-xs font-medium transition-colors duration-150 instrument-press',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                    {active && (
                      <motion.span
                        layoutId="verify-access-pill"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <div className="flex items-center gap-2 pb-2.5">
            <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (searchQuery) setSearchQuery('');
                  else e.currentTarget.blur();
                }
              }}
              aria-label={t.status.searchPlaceholder}
              placeholder={formatMessage(t.verify.filterModelsPlaceholder, {
                count: directory.models.length,
              })}
              className="w-48 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={t.common.reset}
                className="cursor-pointer text-muted-foreground hover:text-foreground instrument-press"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={accessFilter}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, transform: 'translateY(4px)' }}
            animate={{
              opacity: 1,
              transform: 'translateY(0px)',
              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
            }}
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.06 } }
                : {
                    opacity: 0,
                    transform: 'translateY(-2px)',
                    transition: { duration: 0.1, ease: EASE_OUT },
                  }
            }
            className="divide-y divide-border/80"
          >
            {filteredModels.map((entry) => {
              const receipt = entry.latestReceipt;
              const row = rowStates[entry.model.id];
              const check = row?.receipt?.receiptId === receipt?.receiptId ? row : undefined;
              const fullyVerified = Boolean(check?.proof && sealState(check.proof).closed);
              const sigValidOnly = Boolean(
                check?.proof?.signature.signatureValid &&
                  !fullyVerified &&
                  (check.proof.merkle.status === 'uncompacted' ||
                    check.proof.merkle.status === 'pending'),
              );
              const rowVerificationFailed = Boolean(
                check?.proof &&
                  (!check.proof.signature.ok || check.proof.merkle.status === 'failed'),
              );
              const liveRoutes = getLiveModelRoutes(entry, offlineProviderSet);
              const isOnline = liveRoutes.length > 0;
              const hasLiveZdrRoute = liveRoutes.some((r) => r.privacyPolicy === 'zdr');
              return (
                <div
                  key={entry.model.id}
                  className="flex flex-col gap-2.5 px-2 py-3.5 transition-colors hover:bg-surface-hover sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          isOnline ? 'bg-verified' : 'bg-failed',
                        )}
                        aria-hidden="true"
                      />
                      <span className="text-[14px] font-medium tracking-[-0.01em] text-foreground">
                        {entry.model.name}
                      </span>
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {formatProviderShort(entry.activeProvider)}
                    </span>
                    {hasLiveZdrRoute && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[10.5px] text-verified">
                        <Shield className="size-2.5" aria-hidden="true" />
                        <span>ZDR</span>
                      </span>
                    )}
                    {!isOnline ? (
                      <span className="font-mono text-[11px] text-failed">{t.common.offline}</span>
                    ) : receipt ? (
                      <span
                        dir="ltr"
                        className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums"
                      >
                        ed25519:{truncateMiddle(receipt.signature, 6, 4)}
                      </span>
                    ) : null}
                    {check?.status === 'error' && check.message && (
                      <span className="text-xs text-failed">{check.message}</span>
                    )}
                  </div>

                  {/* Clean Inline Actions */}
                  <div className="flex shrink-0 items-center gap-4 text-xs">
                    {receipt ? (
                      <>
                        <button
                          type="button"
                          disabled={check?.status === 'checking'}
                          onClick={() => void handleVerifyRowLocal(entry.model.id, receipt)}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-1.5 font-medium hover:underline underline-offset-4 instrument-press',
                            fullyVerified
                              ? 'text-verified'
                              : rowVerificationFailed
                                ? 'text-failed'
                                : sigValidOnly
                                  ? 'text-degraded'
                                  : 'text-foreground',
                          )}
                        >
                          <motion.span
                            key={check?.status ?? 'idle'}
                            {...fadeMotion(reduceMotion)}
                            className="inline-flex min-h-5 items-center gap-1"
                          >
                            {check?.status === 'checking' ? (
                              <>
                                <Loader2 className="size-3 animate-spin" />
                                {t.common.loading}
                              </>
                            ) : fullyVerified ? (
                              <>
                                <CheckCircle2 className="size-3.5" />
                                {t.common.verified}
                              </>
                            ) : rowVerificationFailed ? (
                              <>
                                <AlertTriangle className="size-3.5" />
                                {permalinkCopy.inclusionFailed}
                              </>
                            ) : sigValidOnly ? (
                              permalinkCopy.merklePending
                            ) : (
                              t.verify.verifyReceipt
                            )}
                          </motion.span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openProofForModel(entry.model.id, receipt)}
                          aria-label={`${t.verify.proof} — ${entry.model.name}`}
                          className="inline-flex cursor-pointer items-center gap-0.5 text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                        >
                          {t.verify.proof}
                          <ArrowUpRight className="size-3 rtl:-scale-x-100" aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openProofForModel(entry.model.id)}
                        aria-label={`${t.verify.proof} — ${entry.model.name}`}
                        className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-muted-foreground hover:text-foreground hover:underline underline-offset-4 instrument-press"
                      >
                        <span>{t.verify.proof}</span>
                        <ArrowUpRight className="size-3 rtl:-scale-x-100" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {check?.proof && (
                    <div role="status" className="min-w-0 basis-full">
                      <ReceiptSeal proof={check.proof} locale={locale} />
                    </div>
                  )}
                </div>
              );
            })}

            {filteredModels.length === 0 && (
              <div className="py-10 text-center text-xs text-muted-foreground">
                {t.verify.noMatchingModels}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </section>

      {/* Active Incidents (Rendered below the model list so async feed loads never shift it) */}
      <AnimatePresence initial={false}>
        {incidents.length > 0 && (
          <motion.section
            {...fadeMotion(reduceMotion)}
            data-verify-recent-alerts="true"
            className="space-y-3 border-t border-border pt-6 pb-2"
          >
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-failed">{t.extras.verify.recentAlerts}</h2>
              <p className="text-xs text-muted-foreground">{t.extras.verify.alertsSub}</p>
            </div>
            <div className="divide-y divide-border">
              {groupedIncidents.map((group) => {
                const inc = group.latest;
                const hasMultiple = group.items.length > 1;
                const isExpanded = expandedAlertGroups.has(group.key);
                return (
                  <div key={group.key} className="py-3 text-xs">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span
                            className={cn(
                              'font-mono text-[11px] font-semibold',
                              inc.type === 'forged-tool-blocked' || inc.type === 'silent-swap'
                                ? 'text-failed'
                                : 'text-degraded',
                            )}
                          >
                            {incidentBadgeLabel(inc.type)}
                          </span>
                          {hasMultiple && (
                            <span
                              dir="ltr"
                              className="rounded-full border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground tabular-nums"
                            >
                              ×{group.items.length}
                            </span>
                          )}
                          <bdi dir="ltr" className="wrap-anywhere font-mono text-foreground">
                            {inc.modelId}
                          </bdi>
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                            <bdi dir="ltr">{formatProviderShort(inc.provider)}</bdi>
                            <span aria-hidden="true">·</span>
                            <span className="whitespace-nowrap" suppressHydrationWarning>
                              {formatRelativeTime(inc.createdAt, locale)}
                            </span>
                          </span>
                        </div>
                        <p className="wrap-anywhere text-xs text-muted-foreground rtl:text-right">
                          {inc.detail}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {hasMultiple && (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedAlertGroups((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.key)) next.delete(group.key);
                                else next.add(group.key);
                                return next;
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground instrument-press"
                          >
                            <span>
                              {isExpanded
                                ? t.observatory.showLess
                                : formatMessage(t.workspace.events, { count: group.items.length })}
                            </span>
                            <ChevronDown
                              aria-hidden="true"
                              className={cn(
                                'size-3 transition-transform duration-[180ms]',
                                isExpanded && 'rotate-180',
                              )}
                            />
                          </button>
                        )}
                        {inc.receiptId && (
                          <button
                            type="button"
                            onClick={() => {
                              void runReceiptLookup(inc.receiptId!);
                            }}
                            className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-xs text-verified hover:underline underline-offset-4 instrument-press"
                          >
                            <ShieldCheck className="size-3.5" />
                            <bdi dir="ltr">{truncateMiddle(inc.receiptId, 10, 4)}</bdi>
                          </button>
                        )}
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {hasMultiple && isExpanded && (
                        <motion.div
                          key={`${group.key}-timeline`}
                          {...accordionMotion(reduceMotion)}
                          className="overflow-hidden"
                        >
                          <ul className="mt-2.5 space-y-1.5 border-s border-border ps-3">
                            {group.items.map((item) => (
                              <li
                                key={item.id}
                                className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] text-muted-foreground"
                              >
                                <span className="min-w-0 truncate">{item.detail}</span>
                                <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                                  <span suppressHydrationWarning>
                                    {formatRelativeTime(item.createdAt, locale)}
                                  </span>
                                  {item.receiptId && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void runReceiptLookup(item.receiptId!);
                                      }}
                                      className="cursor-pointer text-verified hover:underline underline-offset-4 instrument-press"
                                    >
                                      <bdi dir="ltr">{truncateMiddle(item.receiptId, 8, 4)}</bdi>
                                    </button>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Collapsible Technical Proof & Audit Tools (Keeps 100% of Deep Crypto/CLI/Simulator Features Zero-Clutter) */}
      <section className="border-t border-border pt-5">
        <button
          type="button"
          aria-expanded={auditToolsOpen}
          aria-controls="verify-audit-tools-panel"
          onClick={() => setAuditToolsOpen((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 py-1 text-start"
        >
          <div>
            <span className="text-sm font-semibold text-foreground">
              {permalinkCopy.technicalProofTools}
            </span>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Merkle · JWKS · CLI · {t.verify.simulatorTitle}
            </p>
          </div>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
              auditToolsOpen && 'rotate-180',
            )}
          />
        </button>

        <AnimatePresence initial={false}>
          {auditToolsOpen && (
            <motion.div
              id="verify-audit-tools-panel"
              key="verify-audit-tools-panel"
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={
                reduceMotion
                  ? { opacity: 1, transition: { duration: 0.1, ease: EASE_OUT } }
                  : {
                      height: 'auto',
                      opacity: 1,
                      transition: { duration: 0.24, ease: EASE_OUT },
                    }
              }
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.08, ease: EASE_OUT } }
                  : {
                      height: 0,
                      opacity: 0,
                      transition: { duration: 0.17, ease: EASE_OUT },
                    }
              }
              className="overflow-hidden"
            >
              <div className="pt-6">
                <div className="space-y-8 border-t border-dashed border-border pt-6">
                  {/* Merkle Checkpoint & Feeds */}
                  <div className="space-y-4 border-b border-border pb-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="grid flex-1 grid-cols-2 gap-6 sm:grid-cols-4">
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {t.extras.verify.treeSize}
                          </div>
                          <div
                            dir="ltr"
                            className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums"
                          >
                            {directory.checkpoint
                              ? `#${directory.checkpoint.treeSize}`
                              : t.proofDrawer.pending}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {t.extras.verify.rootHash}
                          </div>
                          <div
                            dir="ltr"
                            className="mt-0.5 truncate font-mono text-xs text-foreground"
                            title={directory.checkpoint?.rootHashBase64}
                          >
                            {directory.checkpoint
                              ? truncateMiddle(directory.checkpoint.rootHashBase64, 10, 6)
                              : t.proofDrawer.pending}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            {t.extras.verify.signingKeyId}
                          </div>
                          <div
                            dir="ltr"
                            className="mt-0.5 truncate font-mono text-xs text-foreground"
                          >
                            {directory.keyId ?? '—'}
                          </div>
                        </div>
                        <div className="flex items-end gap-4 font-mono text-xs">
                          <a
                            dir="ltr"
                            href="/.well-known/wireseal-jwks.json"
                            className="text-foreground hover:underline underline-offset-4"
                          >
                            /.well-known/wireseal-jwks.json
                          </a>
                          <a
                            href="/api/incidents?format=rss"
                            target="_blank"
                            rel="nofollow noopener noreferrer"
                            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                          >
                            <Rss className="size-3 text-verified" />
                            {t.verify.rssFeed}
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleRefreshRadar()}
                            disabled={refreshingRadar}
                            className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50 instrument-press"
                          >
                            <RefreshCw
                              className={cn('size-3', refreshingRadar && 'animate-spin')}
                            />
                            {t.verify.refresh}
                          </button>
                        </div>
                      </div>
                    </div>

                    {quantizationEntries.length > 0 && (
                      <div className="space-y-2.5 pt-2">
                        <div className="text-xs font-medium text-muted-foreground">
                          OpenRouter endpoint quantization ({quantizationEntries.length} models)
                        </div>
                        <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                          {quantizationEntries
                            .slice(0, 6)
                            .map(({ modelId, modelName, summary }) => (
                              <div
                                key={modelId}
                                className="flex items-baseline justify-between gap-2 border-b border-border/60 py-1.5 text-xs"
                              >
                                <span dir="ltr" className="truncate font-medium text-foreground">
                                  {modelName}
                                </span>
                                <span
                                  dir="ltr"
                                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
                                >
                                  <span className="text-verified">
                                    FP8+ {Math.round(summary.fp8PlusPct)}%
                                  </span>
                                  {' · '}4-bit {Math.round(summary.fourBitPct)}%
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Independent CLI + Public JWKS / Checkpoint */}
                  <div className="space-y-3 border-b border-border pb-6">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        {t.workspace.trustBadges}
                      </h3>
                      <span className="text-[11px] text-muted-foreground">
                        Embed live SVG verification badges in READMEs and docs.
                      </span>
                    </div>
                    <div className="divide-y divide-border/70 border-y border-border/70">
                      {STATIC_TRUST_BADGES.map((badge) => (
                        <div
                          key={badge.slug}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/badge/${badge.slug}`}
                              alt={badge.alt}
                              height={20}
                              className="h-5 w-auto shrink-0"
                            />
                            <span className="text-muted-foreground">{badge.title}</span>
                          </div>
                          <CopyButton
                            value={buildTrustBadgeMarkdown(badge.slug)}
                            label="Copy Markdown"
                            copiedLabel={t.common.copied}
                            className="h-7 rounded-full px-2.5 text-[11px]"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-8 border-b border-border pb-7 lg:grid-cols-2">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Terminal className="size-3.5 text-foreground" />
                        <h3 className="text-xs font-semibold text-foreground">
                          {t.verify.independentCliTitle}
                        </h3>
                      </div>
                      <div className="divide-y divide-border/70">
                        {CLI_COMMANDS.map((item) => (
                          <div key={item.cmd} className="space-y-1 py-2.5">
                            <span className="block text-[11px] text-muted-foreground">
                              {item.label}
                            </span>
                            <div className="flex items-center justify-between gap-2">
                              <code
                                dir="ltr"
                                className="min-w-0 flex-1 truncate font-mono text-xs text-foreground"
                              >
                                {item.cmd}
                              </code>
                              <CopyButton
                                value={item.cmd}
                                iconOnly
                                ariaLabel={`Copy ${item.label}`}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 lg:border-s lg:border-border lg:ps-8">
                      <div className="flex items-center justify-between gap-2 border-b border-border">
                        <LayoutGroup id="verify-crypto-tabs">
                          <div className="flex items-center gap-5 text-xs">
                            {(
                              [
                                { id: 'jwks', label: 'Ed25519 JWKS' },
                                { id: 'checkpoint', label: 'C2SP Checkpoint' },
                              ] as const
                            ).map((tab) => {
                              const active = cryptoTab === tab.id;
                              return (
                                <button
                                  key={tab.id}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => setCryptoTab(tab.id)}
                                  className={cn(
                                    'relative cursor-pointer pb-2.5 font-medium transition-colors instrument-press',
                                    active
                                      ? 'text-foreground'
                                      : 'text-muted-foreground hover:text-foreground',
                                  )}
                                >
                                  <span>{tab.label}</span>
                                  {active && (
                                    <motion.span
                                      layoutId="verify-crypto-pill"
                                      aria-hidden="true"
                                      transition={
                                        reduceMotion ? { duration: 0.01 } : SPRING_CONTROL
                                      }
                                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </LayoutGroup>

                        <CopyButton
                          value={
                            cryptoTab === 'jwks'
                              ? JSON.stringify(directory.jwks, null, 2)
                              : (directory.checkpoint?.note ?? 'No C2SP checkpoint published yet.')
                          }
                          label="Copy"
                          copiedLabel="Copied"
                          className="mb-1.5"
                        />
                      </div>

                      <div className="overflow-hidden rounded-lg border border-border bg-inset">
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.pre
                            key={cryptoTab}
                            dir="ltr"
                            tabIndex={0}
                            role="region"
                            aria-label={
                              cryptoTab === 'jwks'
                                ? 'Public Ed25519 JWKS JSON'
                                : 'C2SP Signed Merkle Checkpoint'
                            }
                            initial={
                              reduceMotion
                                ? { opacity: 0 }
                                : { opacity: 0, transform: 'translateY(3px)' }
                            }
                            animate={{
                              opacity: 1,
                              transform: 'translateY(0px)',
                              transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
                            }}
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.06 } }
                                : {
                                    opacity: 0,
                                    transform: 'translateY(-2px)',
                                    transition: { duration: 0.11, ease: EASE_OUT },
                                  }
                            }
                            className="max-h-52 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-secondary-foreground"
                          >
                            {cryptoTab === 'jwks'
                              ? JSON.stringify(directory.jwks, null, 2)
                              : (directory.checkpoint?.note ??
                                '# No C2SP Merkle checkpoint published yet.\n# Compacts every 15 minutes once receipts are persisted.')}
                          </motion.pre>
                        </AnimatePresence>
                      </div>
                    </div>
                  </div>

                  {/* Routing & Failover Simulator */}
                  {(() => {
                    const simEntry =
                      directory.models.find((m) => m.model.id === simModelId) ??
                      directory.models[0];
                    if (!simEntry) return null;
                    return (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-foreground">
                            {t.verify.simulatorTitle}
                          </h3>
                          <select
                            aria-label={t.chat.modelPicker}
                            value={simEntry.model.id}
                            onChange={(e) => setSimModelId(e.target.value)}
                            className="h-8 border-b border-border bg-background px-2 text-xs text-foreground focus:border-foreground focus:outline-none"
                          >
                            {directory.models.map((m) => (
                              <option key={m.model.id} value={m.model.id}>
                                {m.model.name} ({m.model.routes.length}{' '}
                                {m.model.routes.length === 1 ? 'route' : 'routes'})
                              </option>
                            ))}
                          </select>
                        </div>
                        <RoutingSimulator entry={simEntry} compact />
                      </div>
                    );
                  })()}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </div>
    </MotionConfig>
  );
}
