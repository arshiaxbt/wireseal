'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Code2,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Lock,
  PanelLeft,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  COMBO_MODEL_PREFIX,
  detectProviderFromKeyPrefix,
  type UpstreamProviderId,
  type UserRoutingPreset,
  type UserRoutingPresetStep,
  type WiresealModel,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { useSession } from '@/lib/auth-client';
import {
  clearAllChatData,
  createChatId,
  deleteMessage,
  deleteThread,
  getAttachment,
  getThread,
  listMessages,
  listThreads,
  putAttachment,
  putMessage,
  putThread,
  type ChatMessage,
  type ChatMessageAttachmentRef,
  type ChatThread,
  type ChatTurnReceiptMeta,
  type WebCitation,
} from '@/lib/chat-db';
import {
  DEFAULT_CHAT_MODIFIERS,
  generateWiresealImage,
  isVirtualRouterModel,
  runWiresealOcr,
  streamWiresealChat,
  type ChatModifierFlags,
  type ChatRequestMessage,
  type WiresealErrorContext,
} from '@/lib/chat-stream';
import { formatProviderShort } from '@/lib/catalog-utils';
import {
  invalidateAccountQuotas,
  syncAccountQuotaSessionUser,
  useAccountQuotas,
  type LocalCooldownOverlay,
} from '@/hooks/use-account-quotas';
import {
  computeModelQuotaStatus,
  computeVirtualRouterQuotaStatus,
  formatCompactCount,
  formatModelQuotaBadge,
  formatVirtualRouterQuotaBadge,
  isQuotaStatusUsable,
  type AccountQuotaSnapshot,
  type ModelQuotaStatus,
  type ProviderQuotaStatus,
  type QuotaCopyLabels,
  type QuotaState,
  type VirtualRouterQuotaStatus,
} from '@/lib/model-quota';
import { formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn, formatContextLength, truncateMiddle } from '@/lib/utils';
import { useWireseal } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import {
  blobToDataUrl,
  ChatComposer,
  type PendingImageAttachment,
} from './chat/chat-composer';
import { ChatThreadRail } from './chat/chat-thread-rail';
import { ChatTurn, fetchReceiptWithRetry } from './chat/chat-turn';

const SESSION_KEY_STORAGE = 'wireseal_chat_session_key';
const DEFAULT_CHAT_MODEL = 'wireseal/never-stop';
const MODEL_LISTBOX_ID = 'chat-model-listbox';
export const SHOW_LOCKED_SENTINEL = '__wireseal_show_locked__';

export interface VirtualRouterOption {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
}

export interface ChatPickerQuotaMaps {
  readonly modelMap: ReadonlyMap<string, ModelQuotaStatus>;
  readonly routerMap: ReadonlyMap<string, VirtualRouterQuotaStatus>;
  readonly comboMap: ReadonlyMap<string, VirtualRouterQuotaStatus>;
  readonly usableConcreteCount: number;
}

export function resolveComboCandidateModels(
  steps: readonly UserRoutingPresetStep[],
  liveModels: readonly WiresealModel[],
): WiresealModel[] {
  if (steps.length === 0 || liveModels.length === 0) return [];
  const byId = new Map<string, WiresealModel>();
  for (const model of liveModels) {
    byId.set(model.id, model);
  }
  const resolved: WiresealModel[] = [];
  for (const step of steps) {
    const model = byId.get(step.modelId);
    if (!model) continue;
    if (step.provider) {
      resolved.push({
        ...model,
        routes: model.routes.filter((r) => r.provider === step.provider),
      });
    } else {
      resolved.push(model);
    }
  }
  return resolved;
}

export function computeChatPickerQuotaMaps(params: {
  readonly liveModels: readonly { readonly model: WiresealModel }[];
  readonly virtualRouters: readonly VirtualRouterOption[];
  readonly userCombos: readonly UserRoutingPreset[];
  readonly quotaSnapshot: AccountQuotaSnapshot;
  readonly zdrOnly: boolean;
  readonly nowMs: number;
}): ChatPickerQuotaMaps {
  const { liveModels, virtualRouters, userCombos, quotaSnapshot, zdrOnly, nowMs } = params;
  const liveWiresealModels = liveModels.map((e) => e.model);

  const modelMap = new Map<string, ModelQuotaStatus>();
  let usableModelsCount = 0;
  for (const entry of liveModels) {
    const st = computeModelQuotaStatus(entry.model, quotaSnapshot, {
      zdrOnly,
      nowMs,
    });
    modelMap.set(entry.model.id, st);
    if (isQuotaStatusUsable(st)) {
      usableModelsCount += 1;
    }
  }

  const routerMap = new Map<string, VirtualRouterQuotaStatus>();
  if (liveWiresealModels.length > 0) {
    for (const router of virtualRouters) {
      const st = computeVirtualRouterQuotaStatus(
        router.id,
        liveWiresealModels,
        quotaSnapshot,
        { zdrOnly, nowMs },
      );
      routerMap.set(router.id, st);
    }
  }

  const comboMap = new Map<string, VirtualRouterQuotaStatus>();
  if (liveWiresealModels.length > 0) {
    for (const combo of userCombos) {
      const comboId = `${COMBO_MODEL_PREFIX}${combo.slug}`;
      const candidateModels = resolveComboCandidateModels(combo.steps, liveWiresealModels);
      const st = computeVirtualRouterQuotaStatus(
        comboId,
        candidateModels,
        quotaSnapshot,
        { zdrOnly: zdrOnly || Boolean(combo.zdrOnly), nowMs },
      );
      comboMap.set(comboId, st);
    }
  }

  return {
    modelMap,
    routerMap,
    comboMap,
    usableConcreteCount: usableModelsCount,
  };
}

export function filterChatPickerByScope<
  TModelEntry extends { readonly model: WiresealModel },
>(params: {
  readonly pickerScope: 'usable' | 'all';
  readonly modelSearch: string;
  readonly virtualRouters: readonly VirtualRouterOption[];
  readonly userCombos: readonly UserRoutingPreset[];
  readonly liveModels: readonly TModelEntry[];
  readonly pickerQuotaMaps: ChatPickerQuotaMaps;
}): {
  readonly filteredPicker: {
    readonly routers: readonly VirtualRouterOption[];
    readonly combos: readonly UserRoutingPreset[];
    readonly models: readonly TModelEntry[];
  };
  readonly lockedSearchMatchCount: number;
  readonly showLockedFooterVisible: boolean;
  readonly pickerFlatIds: readonly string[];
  readonly pickerNavIds: readonly string[];
} {
  const {
    pickerScope,
    modelSearch,
    virtualRouters,
    userCombos,
    liveModels,
    pickerQuotaMaps,
  } = params;
  const q = modelSearch.trim().toLowerCase();
  const allRouters = q
    ? virtualRouters.filter(
        (r) => r.id.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q),
      )
    : virtualRouters;
  const allCombos = q
    ? userCombos.filter(
        (c) => c.slug.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
      )
    : userCombos;
  const allModelsMatching = q
    ? liveModels.filter(
        (e) =>
          e.model.id.toLowerCase().includes(q) ||
          e.model.name.toLowerCase().includes(q) ||
          e.model.bestFor.toLowerCase().includes(q) ||
          e.model.routes.some(
            (r) =>
              r.provider.toLowerCase().includes(q) ||
              formatProviderShort(r.provider).toLowerCase().includes(q),
          ),
      )
    : liveModels;

  const isCatalogUnhydrated = liveModels.length === 0;
  const usableRouters = allRouters.filter((r) => {
    if (isCatalogUnhydrated) return true;
    const st = pickerQuotaMaps.routerMap.get(r.id);
    return st ? isQuotaStatusUsable(st) : false;
  });
  const usableCombos = allCombos.filter((c) => {
    if (isCatalogUnhydrated) return false;
    const comboId = `${COMBO_MODEL_PREFIX}${c.slug}`;
    const st = pickerQuotaMaps.comboMap.get(comboId);
    return st ? isQuotaStatusUsable(st) : false;
  });
  const usableModels = allModelsMatching.filter((e) => {
    const st = pickerQuotaMaps.modelMap.get(e.model.id);
    return st ? isQuotaStatusUsable(st) : false;
  });

  const lockedMatches = Math.max(
    0,
    allModelsMatching.length -
      usableModels.length +
      (allRouters.length - usableRouters.length) +
      (allCombos.length - usableCombos.length),
  );

  const filteredPicker =
    pickerScope === 'usable'
      ? { routers: usableRouters, combos: usableCombos, models: usableModels }
      : { routers: allRouters, combos: allCombos, models: allModelsMatching };

  const pickerFlatIds: string[] = [];
  for (const r of filteredPicker.routers) pickerFlatIds.push(r.id);
  for (const c of filteredPicker.combos) pickerFlatIds.push(`${COMBO_MODEL_PREFIX}${c.slug}`);
  for (const m of filteredPicker.models) pickerFlatIds.push(m.model.id);

  const showLockedFooterVisible =
    pickerScope === 'usable' && q.length > 0 && lockedMatches > 0;
  const pickerNavIds = showLockedFooterVisible
    ? [...pickerFlatIds, SHOW_LOCKED_SENTINEL]
    : pickerFlatIds;

  return {
    filteredPicker,
    lockedSearchMatchCount: lockedMatches,
    showLockedFooterVisible,
    pickerFlatIds,
    pickerNavIds,
  };
}

export async function reconstructPendingImageFromMessage(
  userMessage: ChatMessage,
): Promise<
  | { readonly ok: true; readonly pendingImage: PendingImageAttachment | null }
  | { readonly ok: false }
> {
  const userAttRef = userMessage.attachments?.find(
    (att) => att.kind === 'user-vision' || att.kind === 'user-ocr',
  );
  if (!userAttRef) {
    return { ok: true, pendingImage: null };
  }
  const stored = await getAttachment(userAttRef.id);
  if (!stored?.blob) {
    return { ok: false };
  }
  try {
    const mimeType = stored.mimeType || userAttRef.mimeType || 'image/png';
    const dataUrl = await blobToDataUrl(stored.blob, mimeType);
    if (!dataUrl) {
      return { ok: false };
    }
    return {
      ok: true,
      pendingImage: {
        blob: stored.blob,
        dataUrl,
        previewUrl: '',
        mimeType,
        name: stored.name || userAttRef.name || 'image.png',
        width: stored.width ?? userAttRef.width ?? 1024,
        height: stored.height ?? userAttRef.height ?? 1024,
        mode: userAttRef.kind === 'user-ocr' ? 'ocr' : 'vision',
      },
    };
  } catch {
    return { ok: false };
  }
}

function deriveThreadTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 52 ? `${clean.slice(0, 52)}…` : clean;
}

function isLikelyUpstreamProviderKey(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('wsl_live_')) return false;
  return Boolean(detectProviderFromKeyPrefix(trimmed));
}

export function resetNeverStopOnModelSwitch(modifiers: ChatModifierFlags): ChatModifierFlags {
  return modifiers.neverStop ? { ...modifiers, neverStop: false } : modifiers;
}

const CHAT_ONBOARDING_COPY: Readonly<
  Record<
    Locale,
    {
      readonly readyExplainBanner: string;
      readonly readyExplainPopover: string;
      readonly keyPopoverHelper: string;
    }
  >
> = {
  en: {
    readyExplainBanner:
      '"{badge}" counts live models reachable on free-cloud & connected pools with zero upstream signup — you just need a free $0 wsl_live_ gateway key (1-click sign-in, no card) to send browser requests.',
    readyExplainPopover:
      '"{badge}" shows live models reachable across free-cloud & connected pools. A free wsl_live_ gateway key is still required to authenticate requests.',
    keyPopoverHelper:
      'Free Wireseal gateway key (starts with wsl_live_). No card required; held in RAM unless kept in this tab.',
  },
  es: {
    readyExplainBanner:
      '"{badge}" cuenta modelos en vivo disponibles en pools gratuitos y conectados sin registro previo — solo necesitas una clave gratuita wsl_live_ ($0, sin tarjeta) para enviar peticiones desde el navegador.',
    readyExplainPopover:
      '"{badge}" muestra modelos en vivo alcanzables en pools gratuitos y conectados. Aún se requiere una clave gratuita wsl_live_ para autenticar peticiones.',
    keyPopoverHelper:
      'Clave gratuita del gateway Wireseal (empieza por wsl_live_). Sin tarjeta; solo en RAM salvo que la guardes en esta pestaña.',
  },
  zh: {
    readyExplainBanner:
      '“{badge}” 表示免注册远程云池与已连接来源当前可用的在线模型数 — 只需 1 个免费 $0 的 wsl_live_ 网关密钥（一键登录，免绑卡）即可在浏览器发起对话请求。',
    readyExplainPopover:
      '“{badge}” 统计免费云池与已连接来源当前可达的在线模型；发送请求仍需填写免费的 wsl_live_ 网关密钥。',
    keyPopoverHelper:
      '免费 Wireseal 网关密钥（以 wsl_live_ 开头），免绑卡；默认仅驻留内存，除非勾选在本标签页保留。',
  },
  fa: {
    readyExplainBanner:
      '«{badge}» تعداد مدل‌های زنده قابل دسترس در منابع ابری رایگان و متصل (بدون نیاز به ثبت‌نام بالادستی) است — برای ارسال درخواست از مرورگر فقط به یک کلید رایگان wsl_live_ (رایگان و بدون کارت) نیاز دارید.',
    readyExplainPopover:
      '«{badge}» مدل‌های زنده در دسترس روی منابع ابری رایگان و متصل را نشان می‌دهد؛ برای ارسال درخواست همچنان کلید رایگان درگاه wsl_live_ لازم است.',
    keyPopoverHelper:
      'کلید رایگان درگاه Wireseal (شروع با wsl_live_). بدون نیاز به کارت؛ به‌صورت پیش‌فرض فقط در حافظه موقت می‌ماند.',
  },
};

export function ChatWorkspace() {
  const searchParams = useSearchParams();
  const {
    directory,
    apiBaseUrl,
    githubRepoUrl,
    modelCount,
    lastMintedKey,
    setLastMintedKey,
    openKeyModal,
    openProofForModel,
  } = useWireseal();
  const { t, locale } = useI18n();
  const onboardingCopy = CHAT_ONBOARDING_COPY[locale];
  const { data: session, isPending: sessionPending } = useSession();

  React.useEffect(() => {
    syncAccountQuotaSessionUser(session?.user?.id ?? null, {
      isPending: sessionPending,
    });
  }, [session?.user?.id, sessionPending]);

  const initialModelParam = searchParams.get('model')?.trim();

  // Thread & message state (100% local IndexedDB)
  const [threads, setThreads] = React.useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [railDesktopOpen, setRailDesktopOpen] = React.useState(true);
  const [railMobileOpen, setRailMobileOpen] = React.useState(false);

  // Model picker state
  const [selectedModelId, setSelectedModelId] = React.useState<string>(
    initialModelParam || DEFAULT_CHAT_MODEL,
  );
  const [modelPickerOpen, setModelPickerOpen] = React.useState(false);
  const [pickerScope, setPickerScope] = React.useState<'usable' | 'all'>('usable');
  const [modelSearch, setModelSearch] = React.useState('');
  const [highlightedPickerIdx, setHighlightedPickerIdx] = React.useState(0);
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);
  const modelPickerRef = React.useRef<HTMLDivElement | null>(null);
  const modelTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const modelPickerDialogRef = React.useRef<HTMLDivElement | null>(null);
  const modelSearchRef = React.useRef<HTMLInputElement | null>(null);
  const modelListRef = React.useRef<HTMLDivElement | null>(null);

  // API key pill state (RAM-only by default, optional tab-only sessionStorage)
  const [localApiKey, setLocalApiKey] = React.useState<string>('');
  const [rememberInTab, setRememberInTab] = React.useState(false);
  const [keyPopoverOpen, setKeyPopoverOpen] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string | null>(null);
  const keyPopoverRef = React.useRef<HTMLDivElement | null>(null);
  const keyPopoverDialogRef = React.useRef<HTMLDivElement | null>(null);
  const keyInputRef = React.useRef<HTMLInputElement | null>(null);
  const prevLastMintedKeyRef = React.useRef<string | null>(lastMintedKey);

  // Live Quota Pill popover state
  const [quotaPopoverOpen, setQuotaPopoverOpen] = React.useState(false);
  const quotaPopoverRef = React.useRef<HTMLDivElement | null>(null);
  const quotaPopoverDialogRef = React.useRef<HTMLDivElement | null>(null);

  // Composer & stream state
  const [input, setInput] = React.useState('');
  const [modifiers, setModifiers] = React.useState<ChatModifierFlags>(DEFAULT_CHAT_MODIFIERS);
  const [zdrOnlineNotice, setZdrOnlineNotice] = React.useState(false);
  const [attachment, setAttachment] = React.useState<PendingImageAttachment | null>(null);
  const [streamingMessageId, setStreamingMessageId] = React.useState<string | null>(null);
  const [thinkingActiveId, setThinkingActiveId] = React.useState<string | null>(null);
  const [firstVerifiedMessageId, setFirstVerifiedMessageId] = React.useState<string | null>(null);
  const [providerCooldowns, setProviderCooldowns] = React.useState<readonly LocalCooldownOverlay[]>(
    [],
  );

  const abortRef = React.useRef<AbortController | null>(null);
  const retryingRef = React.useRef<boolean>(false);
  const messagesScrollRef = React.useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = React.useRef<boolean>(true);
  const forceScrollToBottomRef = React.useRef<boolean>(false);
  const activeThreadIdRef = React.useRef<string | null>(null);
  const skipNextThreadLoadIdRef = React.useRef<string | null>(null);
  const attachmentRef = React.useRef<PendingImageAttachment | null>(null);
  attachmentRef.current = attachment;

  useDialogFocusTrap(keyPopoverDialogRef, keyPopoverOpen, { initialFocusRef: keyInputRef });
  useDialogFocusTrap(modelPickerDialogRef, modelPickerOpen, { initialFocusRef: modelSearchRef });
  useDialogFocusTrap(quotaPopoverDialogRef, quotaPopoverOpen);

  const { snapshot: effectiveQuotaSnapshot, nowMs: quotaNowMs } = useAccountQuotas({
    offlineProviders: directory.offlineProviders,
    extraActiveCooldowns: providerCooldowns,
  });

  const quotaLabels = React.useMemo<QuotaCopyLabels>(
    () => ({
      freeCloud: t.chat.freeCloud,
      quotaReady: t.chat.quotaReady,
      quotaExhausted: t.chat.quotaExhausted,
      quotaNeedsSetup: t.chat.quotaNeedsSetup,
      quotaNoZdr: t.chat.quotaNoZdr,
      quotaChecking: t.chat.quotaChecking,
      quotaOffline: t.chat.quotaOffline,
    }),
    [
      t.chat.freeCloud,
      t.chat.quotaChecking,
      t.chat.quotaExhausted,
      t.chat.quotaNeedsSetup,
      t.chat.quotaNoZdr,
      t.chat.quotaOffline,
      t.chat.quotaReady,
    ],
  );

  const effectiveApiKey = (localApiKey || lastMintedKey || '').trim();
  const isProviderKeyMistake = isLikelyUpstreamProviderKey(effectiveApiKey);
  const isSignedIn = Boolean(session?.user?.id);
  const isStreaming = streamingMessageId !== null;

  const virtualRouters = React.useMemo<readonly VirtualRouterOption[]>(
    () => [
      {
        id: 'wireseal/never-stop',
        name: 'wireseal/never-stop',
        desc: t.chat.routerNeverStopDesc,
      },
      {
        id: 'wireseal/auto-code',
        name: 'wireseal/auto-code',
        desc: t.chat.routerAutoCodeDesc,
      },
      {
        id: 'wireseal/reasoning',
        name: 'wireseal/reasoning',
        desc: t.chat.routerReasoningDesc,
      },
      {
        id: 'wireseal/vision',
        name: 'wireseal/vision',
        desc: t.chat.routerVisionDesc,
      },
    ],
    [
      t.chat.routerAutoCodeDesc,
      t.chat.routerNeverStopDesc,
      t.chat.routerReasoningDesc,
      t.chat.routerVisionDesc,
    ],
  );

  // Hydrate threads from IndexedDB & optional tab-only sessionStorage key on mount
  React.useEffect(() => {
    let cancelled = false;
    void listThreads().then((loaded) => {
      if (cancelled) return;
      setThreads(loaded);
    });

    try {
      const savedTabKey = window.sessionStorage.getItem(SESSION_KEY_STORAGE);
      if (savedTabKey && savedTabKey.trim()) {
        setLocalApiKey(savedTabKey.trim());
        setRememberInTab(true);
      } else if (lastMintedKey) {
        setLocalApiKey(lastMintedKey);
      }
    } catch {
      if (lastMintedKey) {
        setLocalApiKey(lastMintedKey);
      }
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-adopt freshly minted key from GetKeyModal or /keys even when keyPopoverOpen is closed
  React.useEffect(() => {
    if (!lastMintedKey) {
      prevLastMintedKeyRef.current = null;
      return;
    }
    if (prevLastMintedKeyRef.current !== lastMintedKey) {
      prevLastMintedKeyRef.current = lastMintedKey;
      setLocalApiKey(lastMintedKey);
      setKeyError(null);
      setKeyPopoverOpen(false);
    } else if (!localApiKey) {
      setLocalApiKey(lastMintedKey);
      setKeyError(null);
    }
  }, [lastMintedKey, localApiKey]);

  // Persist tab-only key when opt-in toggle is enabled
  React.useEffect(() => {
    try {
      if (rememberInTab && effectiveApiKey) {
        window.sessionStorage.setItem(SESSION_KEY_STORAGE, effectiveApiKey);
      } else {
        window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
      }
    } catch {
      // Ignore storage errors
    }
  }, [rememberInTab, effectiveApiKey]);

  // Poll Gateway account telemetry (cooldowns/exhaustion) with active wsl_live_ key
  const refreshChatTelemetry = React.useCallback(async () => {
    if (!effectiveApiKey || !effectiveApiKey.startsWith('wsl_live_')) return;
    try {
      const base = apiBaseUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/v1/account/telemetry`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${effectiveApiKey}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        activeCooldowns?: ReadonlyArray<{
          readonly provider?: string;
          readonly keyLabel?: string;
          readonly reason?: string;
          readonly cooldownUntilMs?: number;
        }>;
      };
      if (!Array.isArray(json.activeCooldowns)) return;
      const nowMs = Date.now();
      const bySlot = new Map<string, LocalCooldownOverlay>();
      for (const cd of json.activeCooldowns) {
        if (
          cd &&
          typeof cd.provider === 'string' &&
          typeof cd.cooldownUntilMs === 'number' &&
          cd.cooldownUntilMs > nowMs
        ) {
          const label =
            typeof cd.keyLabel === 'string' && cd.keyLabel.trim().length > 0
              ? cd.keyLabel.trim()
              : 'primary';
          const slotKey = `${cd.provider}::${label.toLowerCase()}`;
          const existing = bySlot.get(slotKey);
          if (!existing || cd.cooldownUntilMs > existing.cooldownUntilMs) {
            bySlot.set(slotKey, {
              provider: cd.provider,
              keyLabel: label,
              reason: typeof cd.reason === 'string' ? cd.reason : 'cooldown',
              cooldownUntilMs: cd.cooldownUntilMs,
            });
          }
        }
      }
      setProviderCooldowns(Array.from(bySlot.values()));
    } catch {
      // Non-fatal optional telemetry
    }
  }, [apiBaseUrl, effectiveApiKey]);

  React.useEffect(() => {
    void refreshChatTelemetry();
  }, [refreshChatTelemetry, selectedModelId]);

  const recordExhaustedErrorCooldowns = React.useCallback(
    (errCtx?: WiresealErrorContext) => {
      const exhausted = errCtx?.exhaustedProviders;
      if (!exhausted || exhausted.length === 0) return;
      const nowMs = Date.now();
      setProviderCooldowns((prev) => {
        const next = prev.filter((entry) => entry.cooldownUntilMs > nowMs);
        for (const item of exhausted) {
          const until =
            item.cooldownUntilMs > nowMs
              ? item.cooldownUntilMs
              : nowMs + Math.max(1, item.retryAfterSeconds) * 1000;
          const existingIdx = next.findIndex((entry) => entry.provider === item.provider);
          if (existingIdx >= 0) {
            if (until > next[existingIdx]!.cooldownUntilMs) {
              next[existingIdx] = {
                ...next[existingIdx]!,
                reason: item.reason || next[existingIdx]!.reason,
                cooldownUntilMs: until,
              };
            }
          } else {
            next.push({
              provider: item.provider,
              keyLabel: null,
              reason: item.reason,
              cooldownUntilMs: until,
            });
          }
        }
        return next;
      });
    },
    [],
  );

  // Quietly load user's custom combos when signed in
  React.useEffect(() => {
    if (!isSignedIn) {
      setUserCombos([]);
      return;
    }
    let cancelled = false;
    void fetch('/api/combos', { credentials: 'same-origin' })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = (await res.json()) as { combos?: UserRoutingPreset[] };
        if (!cancelled && Array.isArray(data.combos)) {
          setUserCombos(data.combos);
        }
      })
      .catch(() => {
        // Non-fatal optional enrichment
      });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  // Load messages when active thread changes (skipping redundant reload on brand-new optimistic thread creation)
  React.useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
    if (!activeThreadId) {
      setMessages([]);
      return;
    }
    if (skipNextThreadLoadIdRef.current === activeThreadId) {
      skipNextThreadLoadIdRef.current = null;
      return;
    }
    let cancelled = false;
    void listMessages(activeThreadId).then((loaded) => {
      if (cancelled || activeThreadIdRef.current !== activeThreadId) return;
      setMessages(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  // Close popovers on outside click or Escape
  React.useEffect(() => {
    if (!modelPickerOpen && !keyPopoverOpen && !quotaPopoverOpen) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (modelPickerOpen && modelPickerRef.current && !modelPickerRef.current.contains(target)) {
        setModelPickerOpen(false);
      }
      if (keyPopoverOpen && keyPopoverRef.current && !keyPopoverRef.current.contains(target)) {
        setKeyPopoverOpen(false);
      }
      if (quotaPopoverOpen && quotaPopoverRef.current && !quotaPopoverRef.current.contains(target)) {
        setQuotaPopoverOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setModelPickerOpen(false);
        setKeyPopoverOpen(false);
        setQuotaPopoverOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modelPickerOpen, keyPopoverOpen, quotaPopoverOpen]);

  React.useEffect(() => {
    if (modelPickerOpen) {
      window.requestAnimationFrame(() => modelSearchRef.current?.focus());
    } else {
      setModelSearch('');
    }
  }, [modelPickerOpen]);

  const liveModels = React.useMemo(
    () => directory.models.filter((e) => e.liveAvailable !== false),
    [directory.models],
  );

  const offlineProviderSet = React.useMemo(
    () => new Set<UpstreamProviderId>(directory.offlineProviders ?? []),
    [directory.offlineProviders],
  );

  const liveModelCount = React.useMemo(() => {
    if (directory.models.length === 0) return modelCount;
    const liveMediaCount =
      offlineProviderSet.size === 0
        ? MEDIA_MODELS.length
        : MEDIA_MODELS.filter(
            (media) =>
              media.routes.length === 0 ||
              media.routes.some((r) => !offlineProviderSet.has(r.provider)),
          ).length;
    return liveModels.length + liveMediaCount;
  }, [directory.models.length, liveModels.length, modelCount, offlineProviderSet]);

  // Self-heal selectedModelId if a previously chosen concrete model goes offline
  React.useEffect(() => {
    if (
      !selectedModelId ||
      isVirtualRouterModel(selectedModelId) ||
      selectedModelId.startsWith(COMBO_MODEL_PREFIX)
    ) {
      return;
    }
    const isOfflineModel = directory.models.some(
      (m) => m.model.id === selectedModelId && m.liveAvailable === false,
    );
    if (isOfflineModel) {
      setModifiers(resetNeverStopOnModelSwitch);
      setSelectedModelId(DEFAULT_CHAT_MODEL);
    }
  }, [directory.models, selectedModelId]);

  const handleMessagesScroll = React.useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= 180;
  }, []);

  // Guard #main-content scrollTop at 0 on mount so prior scrollable routes never clip /chat header
  React.useEffect(() => {
    const mainEl = document.getElementById('main-content');
    if (mainEl && mainEl.scrollTop !== 0) {
      mainEl.scrollTop = 0;
    }
    if (messagesScrollRef.current && messagesScrollRef.current.scrollTop !== 0 && messages.length === 0) {
      messagesScrollRef.current.scrollTop = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll ONLY messagesScrollRef (never ancestor <main>) when near bottom or on fresh turn
  React.useEffect(() => {
    const mainEl = document.getElementById('main-content');
    if (mainEl && mainEl.scrollTop !== 0) {
      mainEl.scrollTop = 0;
    }
    const el = messagesScrollRef.current;
    if (!el) return;
    if (messages.length === 0) {
      el.scrollTop = 0;
      isNearBottomRef.current = true;
      forceScrollToBottomRef.current = false;
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = isNearBottomRef.current || distanceFromBottom <= 180;
    if (forceScrollToBottomRef.current || nearBottom) {
      forceScrollToBottomRef.current = false;
      isNearBottomRef.current = true;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: isStreaming ? 'auto' : 'smooth',
      });
    }
  }, [messages, isStreaming]);

  // Abort active stream and revoke any pending composer preview ObjectURL on unmount
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (attachmentRef.current?.previewUrl) {
        URL.revokeObjectURL(attachmentRef.current.previewUrl);
      }
    };
  }, []);

  const liveWiresealModels = React.useMemo(
    () => liveModels.map((e) => e.model),
    [liveModels],
  );

  const pickerQuotaMaps = React.useMemo(
    () =>
      computeChatPickerQuotaMaps({
        liveModels,
        virtualRouters,
        userCombos,
        quotaSnapshot: effectiveQuotaSnapshot,
        zdrOnly: modifiers.zdr,
        nowMs: quotaNowMs,
      }),
    [
      effectiveQuotaSnapshot,
      liveModels,
      modifiers.zdr,
      quotaNowMs,
      userCombos,
      virtualRouters,
    ],
  );

  const {
    filteredPicker,
    lockedSearchMatchCount,
    showLockedFooterVisible,
    pickerFlatIds,
    pickerNavIds,
  } = React.useMemo(
    () =>
      filterChatPickerByScope({
        pickerScope,
        modelSearch,
        virtualRouters,
        userCombos,
        liveModels,
        pickerQuotaMaps,
      }),
    [
      liveModels,
      modelSearch,
      pickerQuotaMaps,
      pickerScope,
      userCombos,
      virtualRouters,
    ],
  );

  React.useEffect(() => {
    if (!modelPickerOpen) return;
    const currentIdx = pickerFlatIds.indexOf(selectedModelId);
    setHighlightedPickerIdx(currentIdx >= 0 ? currentIdx : 0);
  }, [modelPickerOpen, pickerFlatIds, pickerNavIds, selectedModelId]);

  React.useEffect(() => {
    if (!modelPickerOpen) return;
    const listEl = modelListRef.current;
    if (!listEl) return;
    const el = listEl.querySelector<HTMLElement>(
      `[data-model-index="${highlightedPickerIdx}"]`,
    );
    if (!el) return;
    const itemTop = el.offsetTop;
    const itemBottom = itemTop + el.offsetHeight;
    if (itemTop < listEl.scrollTop) {
      listEl.scrollTop = itemTop;
    } else if (itemBottom > listEl.scrollTop + listEl.clientHeight) {
      listEl.scrollTop = itemBottom - listEl.clientHeight;
    }
  }, [highlightedPickerIdx, modelPickerOpen]);

  const activeModelDisplayName = React.useMemo(() => {
    const router = virtualRouters.find((r) => r.id === selectedModelId);
    if (router) return router.name;
    if (selectedModelId.startsWith(COMBO_MODEL_PREFIX)) {
      const slug = selectedModelId.slice(COMBO_MODEL_PREFIX.length);
      const combo = userCombos.find((c) => c.slug === slug);
      return combo ? `${combo.name} (${selectedModelId})` : selectedModelId;
    }
    const found = directory.models.find((m) => m.model.id === selectedModelId);
    return found ? found.model.name : selectedModelId;
  }, [directory.models, selectedModelId, userCombos, virtualRouters]);

  const isVirtualRouter = isVirtualRouterModel(selectedModelId);

  const activeQuotaHeader = React.useMemo<{
    readonly state: QuotaState;
    readonly badge: string;
    readonly routes: readonly ProviderQuotaStatus[];
    readonly actionProvider: UpstreamProviderId | null;
    readonly zdrBlocked: boolean;
    readonly allOffline: boolean;
  }>(() => {
    if (selectedModelId.startsWith(COMBO_MODEL_PREFIX)) {
      const slug = selectedModelId.slice(COMBO_MODEL_PREFIX.length);
      const combo = userCombos.find((c) => c.slug === slug);
      const candidateModels = combo
        ? resolveComboCandidateModels(combo.steps, liveWiresealModels)
        : liveWiresealModels;
      const zdrStrict = modifiers.zdr || Boolean(combo?.zdrOnly);
      const vrStatus = computeVirtualRouterQuotaStatus(
        selectedModelId,
        candidateModels,
        effectiveQuotaSnapshot,
        { zdrOnly: zdrStrict, nowMs: quotaNowMs },
      );
      return {
        state: vrStatus.state,
        badge: formatVirtualRouterQuotaBadge(vrStatus, quotaLabels),
        routes: vrStatus.routes,
        actionProvider: vrStatus.missingProviders[0] ?? null,
        zdrBlocked: zdrStrict && vrStatus.zdrBlocked,
        allOffline: Boolean(vrStatus.allOffline),
      };
    }

    if (isVirtualRouterModel(selectedModelId)) {
      const vrStatus = computeVirtualRouterQuotaStatus(
        selectedModelId,
        liveWiresealModels,
        effectiveQuotaSnapshot,
        { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
      );
      return {
        state: vrStatus.state,
        badge: formatVirtualRouterQuotaBadge(vrStatus, quotaLabels),
        routes: vrStatus.routes,
        actionProvider: vrStatus.missingProviders[0] ?? null,
        zdrBlocked: modifiers.zdr && vrStatus.zdrBlocked,
        allOffline: Boolean(vrStatus.allOffline),
      };
    }

    const found = directory.models.find((m) => m.model.id === selectedModelId);
    if (!found) {
      return {
        state: 'ready',
        badge: directory.models.length === 0 ? t.chat.quotaChecking : t.chat.freeCloud,
        routes: [],
        actionProvider: null,
        zdrBlocked: false,
        allOffline: false,
      };
    }

    const mStatus = computeModelQuotaStatus(found.model, effectiveQuotaSnapshot, {
      zdrOnly: modifiers.zdr,
      nowMs: quotaNowMs,
    });
    const disconnectedOrExhausted =
      mStatus.missingProviders[0] ??
      mStatus.routes.find(
        (r) => r.accessMethod === 'unconnected' || r.state === 'exhausted',
      )?.provider ??
      null;

    return {
      state: mStatus.state,
      badge: formatModelQuotaBadge(mStatus, quotaLabels, { compact: false }),
      routes: mStatus.routes,
      actionProvider: disconnectedOrExhausted,
      zdrBlocked: modifiers.zdr && mStatus.zdrBlocked,
      allOffline: Boolean(mStatus.allOffline),
    };
  }, [
    directory.models,
    effectiveQuotaSnapshot,
    liveWiresealModels,
    modifiers.zdr,
    quotaLabels,
    quotaNowMs,
    selectedModelId,
    t.chat.freeCloud,
    t.chat.quotaChecking,
    userCombos,
  ]);

  const activeModelCooldownLabel = React.useMemo(() => {
    if (isVirtualRouterModel(selectedModelId) || selectedModelId.startsWith(COMBO_MODEL_PREFIX)) {
      return null;
    }
    const found = directory.models.find((m) => m.model.id === selectedModelId);
    if (!found) return null;
    const mStatus = computeModelQuotaStatus(found.model, effectiveQuotaSnapshot, {
      zdrOnly: modifiers.zdr,
      nowMs: quotaNowMs,
    });
    if (mStatus.state !== 'cooldown' || !mStatus.shortestCooldownSeconds) return null;
    const coolingRoute = mStatus.routes.find((r) => r.state === 'cooldown');
    const provName = coolingRoute ? formatProviderShort(coolingRoute.provider) : '';
    return provName
      ? `${provName} 429 · ${mStatus.shortestCooldownSeconds}s`
      : `429 · ${mStatus.shortestCooldownSeconds}s`;
  }, [directory.models, effectiveQuotaSnapshot, modifiers.zdr, quotaNowMs, selectedModelId]);

  const handleToggleModifier = React.useCallback((key: keyof ChatModifierFlags) => {
    setModifiers((prev) => {
      const nextValue = !prev[key];
      if (key === 'zdr' && nextValue && prev.online) {
        setZdrOnlineNotice(true);
        return { ...prev, zdr: true, online: false };
      }
      if (key === 'online' && nextValue && prev.zdr) {
        setZdrOnlineNotice(true);
        return { ...prev, online: true, zdr: false };
      }
      setZdrOnlineNotice(false);
      return { ...prev, [key]: nextValue };
    });
  }, []);

  function handleOpenMintKeyModal() {
    setKeyError(null);
    setKeyPopoverOpen(false);
    openKeyModal(isVirtualRouterModel(selectedModelId) ? undefined : selectedModelId);
  }

  const switchPickerScope = React.useCallback((nextScope: 'usable' | 'all') => {
    setPickerScope(nextScope);
    modelSearchRef.current?.focus();
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        modelSearchRef.current?.focus();
      });
    }
  }, []);

  function selectModelFromPicker(modelId: string) {
    setModifiers(resetNeverStopOnModelSwitch);
    setSelectedModelId(modelId);
    setModelPickerOpen(false);
  }

  function handleModelSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (pickerNavIds.length > 0) {
        setHighlightedPickerIdx((prev) => (prev + 1) % pickerNavIds.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (pickerNavIds.length > 0) {
        setHighlightedPickerIdx(
          (prev) => (prev - 1 + pickerNavIds.length) % pickerNavIds.length,
        );
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const targetId = pickerNavIds[highlightedPickerIdx] ?? pickerNavIds[0];
      if (targetId === SHOW_LOCKED_SENTINEL) {
        switchPickerScope('all');
      } else if (targetId) {
        selectModelFromPicker(targetId);
      } else if (pickerScope === 'usable' && lockedSearchMatchCount > 0) {
        switchPickerScope('all');
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setModelPickerOpen(false);
    }
  }

  function handleNewChat() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    activeThreadIdRef.current = null;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = false;
    setActiveThreadId(null);
    setMessages([]);
    setInput('');
  }

  async function handleSelectThread(threadId: string) {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    activeThreadIdRef.current = threadId;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = true;
    setModifiers(resetNeverStopOnModelSwitch);
    setActiveThreadId(threadId);
    const matched = threads.find((th) => th.id === threadId);
    if (matched?.modelId) {
      setSelectedModelId(matched.modelId);
    }
  }

  async function handleDeleteThread(threadId: string) {
    if (activeThreadIdRef.current === threadId) {
      abortRef.current?.abort();
      abortRef.current = null;
      setStreamingMessageId(null);
      setThinkingActiveId(null);
    }
    await deleteThread(threadId);
    setThreads((prev) => prev.filter((th) => th.id !== threadId));
    if (activeThreadIdRef.current === threadId) {
      activeThreadIdRef.current = null;
      setActiveThreadId(null);
      setMessages([]);
    }
  }

  async function handleClearAllThreads() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    if (attachment?.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
      setAttachment(null);
    }
    await clearAllChatData();
    setThreads([]);
    activeThreadIdRef.current = null;
    setActiveThreadId(null);
    setMessages([]);
  }

  const handleInspectReceipt = React.useCallback(
    async (modelId: string, receiptId: string) => {
      const receipt = await fetchReceiptWithRetry(receiptId);
      openProofForModel(modelId, receipt ?? undefined);
    },
    [openProofForModel],
  );

  function handleStopStream() {
    abortRef.current?.abort();
  }

  async function runTurn(options: {
    readonly promptText: string;
    readonly pendingImage: PendingImageAttachment | null;
    readonly existingThreadId: string | null;
    readonly priorMessages: readonly ChatMessage[];
    readonly skipSavingUserMessage?: boolean;
    readonly modifiersOverride?: ChatModifierFlags;
    readonly modelOverride?: string;
  }) {
    const trimmedPrompt = options.promptText.trim();
    if (!trimmedPrompt && !options.pendingImage) return;

    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }
    const effectiveModifiers = options.modifiersOverride ?? modifiers;
    const effectiveModelId = options.modelOverride ?? selectedModelId;

    const now = Date.now();
    const isNewThread = !options.existingThreadId;
    const threadId = options.existingThreadId ?? createChatId('thr');
    let createdThreadRecord: ChatThread | null = null;

    if (isNewThread) {
      createdThreadRecord = {
        id: threadId,
        title: deriveThreadTitle(trimmedPrompt || options.pendingImage?.name || 'Image'),
        modelId: effectiveModelId,
        createdAt: now,
        updatedAt: now,
      };
      await putThread(createdThreadRecord);
    } else {
      const existing = threads.find((th) => th.id === threadId);
      if (existing) {
        const updated: ChatThread = { ...existing, modelId: effectiveModelId, updatedAt: now };
        await putThread(updated);
        setThreads((prev) => [updated, ...prev.filter((th) => th.id !== threadId)]);
      }
    }

    // Persist user attachment blob in local IndexedDB
    let userAttachmentRefs: ChatMessageAttachmentRef[] | undefined;
    if (options.pendingImage && !options.skipSavingUserMessage) {
      const attId = createChatId('att');
      await putAttachment({
        id: attId,
        threadId,
        mimeType: options.pendingImage.mimeType,
        name: options.pendingImage.name,
        width: options.pendingImage.width,
        height: options.pendingImage.height,
        blob: options.pendingImage.blob,
        createdAt: now,
      });
      userAttachmentRefs = [
        {
          id: attId,
          kind: options.pendingImage.mode === 'ocr' ? 'user-ocr' : 'user-vision',
          mimeType: options.pendingImage.mimeType,
          name: options.pendingImage.name,
          width: options.pendingImage.width,
          height: options.pendingImage.height,
        },
      ];
    }

    let conversationHistory = [...options.priorMessages];
    if (!options.skipSavingUserMessage) {
      const userMsg: ChatMessage = {
        id: createChatId('msg'),
        threadId,
        role: 'user',
        content: trimmedPrompt,
        ...(userAttachmentRefs ? { attachments: userAttachmentRefs } : {}),
        createdAt: now,
      };
      await putMessage(userMsg);
      conversationHistory = [...conversationHistory, userMsg];
    }

    // Create and persist placeholder assistant turn BEFORE calling setActiveThreadId(threadId)
    // so the activeThreadId useEffect can never race and overwrite optimistic state with []
    const assistantMsgId = createChatId('msg');
    const isImagineCmd = /^\/imagine\s+(.+)/i.exec(trimmedPrompt);
    const isOcrTurn = options.pendingImage?.mode === 'ocr';
    const targetModelLabel = isImagineCmd
      ? 'wireseal/image'
      : isOcrTurn
        ? 'wireseal/ocr'
        : effectiveModelId;

    const initialAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      threadId,
      role: 'assistant',
      content: '',
      modelId: targetModelLabel,
      createdAt: now + 1,
    };
    await putMessage(initialAssistantMsg);

    if (createdThreadRecord) {
      const newThread = createdThreadRecord;
      skipNextThreadLoadIdRef.current = threadId;
      activeThreadIdRef.current = threadId;
      setThreads((prev) => [newThread, ...prev.filter((th) => th.id !== threadId)]);
      setActiveThreadId(threadId);
    }

    const controller = new AbortController();
    abortRef.current = controller;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = true;

    if (activeThreadIdRef.current === threadId) {
      setMessages([...conversationHistory, initialAssistantMsg]);
      setStreamingMessageId(assistantMsgId);
    }

    const updateAssistantMessage = (updater: (prev: ChatMessage) => ChatMessage) => {
      if (activeThreadIdRef.current !== threadId) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantMsgId ? updater(m) : m)),
      );
    };

    // Track accumulated stream state in closure variables so aborting/switching threads
    // persists partial responses reliably without reading cleared React `messages` state.
    let accumulatedContent = '';
    let accumulatedReasoning = '';
    let accumulatedCitations: readonly WebCitation[] | undefined;
    let accumulatedReceiptMeta: ChatTurnReceiptMeta | undefined;
    let thinkingStartedAtMs: number | null = null;
    let thinkingEndedAtMs: number | null = null;

    try {
      // Branch 1: `/imagine <prompt>` -> POST /v1/images/generations
      if (isImagineCmd) {
        const imaginePrompt = isImagineCmd[1]!.trim();
        const imgRes = await generateWiresealImage({
          apiBaseUrl,
          apiKey: effectiveApiKey,
          threadId,
          prompt: imaginePrompt,
          modifiers: effectiveModifiers,
          signal: controller.signal,
        });

        let generatedAttachments: ChatMessageAttachmentRef[] | undefined;
        if (imgRes.blob) {
          const attId = createChatId('att');
          await putAttachment({
            id: attId,
            threadId,
            mimeType: imgRes.mimeType,
            name: imaginePrompt.slice(0, 80),
            blob: imgRes.blob,
            createdAt: Date.now(),
          });
          generatedAttachments = [
            {
              id: attId,
              kind: 'generated-image',
              mimeType: imgRes.mimeType,
              name: imaginePrompt.slice(0, 80),
            },
          ];
        }

        if (imgRes.errorContext) {
          recordExhaustedErrorCooldowns(imgRes.errorContext);
        }
        const finalMsg: ChatMessage = {
          ...initialAssistantMsg,
          content: imgRes.revisedPrompt ? imgRes.revisedPrompt : '',
          ...(generatedAttachments ? { attachments: generatedAttachments } : {}),
          receiptMeta: imgRes.meta,
          ...(imgRes.error ? { error: imgRes.error } : {}),
          ...(imgRes.errorContext ? { errorContext: imgRes.errorContext } : {}),
        };
        if (await getThread(threadId)) {
          await putMessage(finalMsg);
        }
        updateAssistantMessage(() => finalMsg);
        if (imgRes.meta.receiptId && !firstVerifiedMessageId) {
          setFirstVerifiedMessageId(assistantMsgId);
        }
        return;
      }

      // Branch 2: Attached image in OCR mode -> POST /v1/ocr
      if (isOcrTurn && options.pendingImage) {
        const ocrRes = await runWiresealOcr({
          apiBaseUrl,
          apiKey: effectiveApiKey,
          threadId,
          imageDataUrl: options.pendingImage.dataUrl,
          prompt: trimmedPrompt || undefined,
          modifiers: effectiveModifiers,
          signal: controller.signal,
        });

        if (ocrRes.errorContext) {
          recordExhaustedErrorCooldowns(ocrRes.errorContext);
        }
        const finalMsg: ChatMessage = {
          ...initialAssistantMsg,
          content: ocrRes.text,
          receiptMeta: ocrRes.meta,
          ...(ocrRes.error ? { error: ocrRes.error } : {}),
          ...(ocrRes.errorContext ? { errorContext: ocrRes.errorContext } : {}),
        };
        if (await getThread(threadId)) {
          await putMessage(finalMsg);
        }
        updateAssistantMessage(() => finalMsg);
        if (ocrRes.meta.receiptId && !firstVerifiedMessageId) {
          setFirstVerifiedMessageId(assistantMsgId);
        }
        return;
      }

      // Branch 3: Direct browser streaming chat -> POST /v1/chat/completions
      const wireMessages: ChatRequestMessage[] = [];
      const historySlice = conversationHistory.slice(-20);
      for (let i = 0; i < historySlice.length; i++) {
        const msg = historySlice[i]!;
        const isCurrentLastUser = i === historySlice.length - 1 && msg.role === 'user';
        if (isCurrentLastUser && options.pendingImage && options.pendingImage.mode === 'vision') {
          wireMessages.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text: msg.content || 'Describe and analyze this image.',
              },
              {
                type: 'image_url',
                image_url: { url: options.pendingImage.dataUrl },
              },
            ],
          });
        } else if (msg.content.trim().length > 0) {
          wireMessages.push({
            role: msg.role,
            content: msg.content,
          });
        }
      }

      const result = await streamWiresealChat({
        apiBaseUrl,
        apiKey: effectiveApiKey,
        threadId,
        model: effectiveModelId,
        messages: wireMessages,
        modifiers: effectiveModifiers,
        signal: controller.signal,
        onHeaders: ({ meta, citations }) => {
          accumulatedReceiptMeta = meta;
          if (citations.length > 0) {
            accumulatedCitations = citations;
          }
          updateAssistantMessage((prev) => ({
            ...prev,
            receiptMeta: meta,
            ...(citations.length > 0 ? { citations } : {}),
          }));
        },
        onReasoningDelta: (delta) => {
          if (thinkingStartedAtMs === null) {
            thinkingStartedAtMs = performance.now();
          }
          accumulatedReasoning += delta;
          if (abortRef.current === controller) {
            setThinkingActiveId(assistantMsgId);
          }
          updateAssistantMessage((prev) => ({
            ...prev,
            reasoning: (prev.reasoning ?? '') + delta,
          }));
        },
        onContentDelta: (delta) => {
          if (thinkingStartedAtMs !== null && thinkingEndedAtMs === null) {
            thinkingEndedAtMs = performance.now();
          }
          accumulatedContent += delta;
          if (abortRef.current === controller) {
            setThinkingActiveId((prev) => (prev === assistantMsgId ? null : prev));
          }
          updateAssistantMessage((prev) => ({
            ...prev,
            content: prev.content + delta,
          }));
        },
        onReceiptTrailer: (trailer) => {
          if (accumulatedReceiptMeta) {
            accumulatedReceiptMeta = {
              ...accumulatedReceiptMeta,
              receiptId: trailer.id ?? accumulatedReceiptMeta.receiptId,
              keyId: trailer.kid ?? accumulatedReceiptMeta.keyId,
              signature: trailer.sig ?? accumulatedReceiptMeta.signature,
              toolCallSafety: trailer.toolCallSafety ?? accumulatedReceiptMeta.toolCallSafety,
              silentSwapDetected: trailer.silentSwap ?? accumulatedReceiptMeta.silentSwapDetected,
              persisted: trailer.persisted ?? accumulatedReceiptMeta.persisted,
            };
          }
          updateAssistantMessage((prev) => ({
            ...prev,
            receiptMeta: prev.receiptMeta
              ? {
                  ...prev.receiptMeta,
                  receiptId: trailer.id ?? prev.receiptMeta.receiptId,
                  keyId: trailer.kid ?? prev.receiptMeta.keyId,
                  signature: trailer.sig ?? prev.receiptMeta.signature,
                  toolCallSafety: trailer.toolCallSafety ?? prev.receiptMeta.toolCallSafety,
                  silentSwapDetected: trailer.silentSwap ?? prev.receiptMeta.silentSwapDetected,
                  persisted: trailer.persisted ?? prev.receiptMeta.persisted,
                }
              : prev.receiptMeta,
          }));
        },
      });

      if (result.errorContext) {
        recordExhaustedErrorCooldowns(result.errorContext);
      }

      const finalMsg: ChatMessage = {
        ...initialAssistantMsg,
        content: result.content,
        ...(result.reasoning ? { reasoning: result.reasoning } : {}),
        ...(typeof result.thinkingDurationMs === 'number'
          ? { thinkingDurationMs: result.thinkingDurationMs }
          : {}),
        ...(result.citations.length > 0 ? { citations: result.citations } : {}),
        receiptMeta: result.meta,
        ...(result.error ? { error: result.error } : {}),
        ...(result.errorContext ? { errorContext: result.errorContext } : {}),
      };
      if (await getThread(threadId)) {
        await putMessage(finalMsg);
      }
      updateAssistantMessage(() => finalMsg);
      if (result.meta.receiptId && !firstVerifiedMessageId) {
        setFirstVerifiedMessageId(assistantMsgId);
      }
    } catch (err) {
      const isAbort =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');

      const partialThinkingMs =
        thinkingStartedAtMs !== null
          ? Math.max(
              100,
              Math.round((thinkingEndedAtMs ?? performance.now()) - thinkingStartedAtMs),
            )
          : undefined;

      const finalized: ChatMessage = {
        ...initialAssistantMsg,
        content: accumulatedContent,
        ...(accumulatedReasoning ? { reasoning: accumulatedReasoning } : {}),
        ...(typeof partialThinkingMs === 'number' ? { thinkingDurationMs: partialThinkingMs } : {}),
        ...(accumulatedCitations && accumulatedCitations.length > 0
          ? { citations: accumulatedCitations }
          : {}),
        ...(accumulatedReceiptMeta ? { receiptMeta: accumulatedReceiptMeta } : {}),
        ...(!isAbort
          ? { error: err instanceof Error ? err.message : 'Connection interrupted.' }
          : {}),
      };

      const threadStillExists = Boolean(await getThread(threadId));
      if (isAbort && !finalized.content.trim() && !finalized.reasoning?.trim()) {
        if (threadStillExists) {
          await deleteMessage(assistantMsgId);
        }
        if (activeThreadIdRef.current === threadId) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        }
      } else {
        if (threadStillExists) {
          await putMessage(finalized);
        }
        updateAssistantMessage(() => finalized);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreamingMessageId(null);
        setThinkingActiveId(null);
      }
      invalidateAccountQuotas();
      void refreshChatTelemetry();
    }
  }

  function handleSubmit() {
    const promptToSend = input;
    const imageToSend = attachment;
    if (!promptToSend.trim() && !imageToSend) return;
    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }
    if (imageToSend?.previewUrl) {
      URL.revokeObjectURL(imageToSend.previewUrl);
    }
    setInput('');
    setAttachment(null);
    void runTurn({
      promptText: promptToSend,
      pendingImage: imageToSend,
      existingThreadId: activeThreadId,
      priorMessages: messages,
    });
  }

  async function handleRegenerate(assistantMsgIndex: number, forceNeverStop = false) {
    if (retryingRef.current || isStreaming || !activeThreadId) return;
    const targetAssistant = messages[assistantMsgIndex];
    const precedingUser = messages[assistantMsgIndex - 1];
    if (!targetAssistant || targetAssistant.role !== 'assistant' || !precedingUser) return;

    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }

    retryingRef.current = true;
    try {
      const reconstructed = await reconstructPendingImageFromMessage(precedingUser);
      if (!reconstructed.ok) {
        setKeyError(t.chat.regenerateAttachmentMissing);
        return;
      }
      if (!precedingUser.content.trim() && !reconstructed.pendingImage) {
        return;
      }

      const nextModifiers = forceNeverStop ? { ...modifiers, neverStop: true } : modifiers;
      if (forceNeverStop && !modifiers.neverStop) {
        setModifiers(nextModifiers);
      }

      setKeyError(null);
      await deleteMessage(targetAssistant.id);
      const trimmedHistory = messages.slice(0, assistantMsgIndex);
      setMessages(trimmedHistory);

      await runTurn({
        promptText: precedingUser.content,
        pendingImage: reconstructed.pendingImage,
        existingThreadId: activeThreadId,
        priorMessages: trimmedHistory,
        skipSavingUserMessage: true,
        modifiersOverride: nextModifiers,
      });
    } finally {
      retryingRef.current = false;
    }
  }

  async function handleRetryWithNeverStop(assistantMsgIndex: number) {
    if (retryingRef.current || isStreaming || !activeThreadId) return;
    const targetAssistant = messages[assistantMsgIndex];
    const precedingUser = messages[assistantMsgIndex - 1];
    if (!targetAssistant || targetAssistant.role !== 'assistant' || !precedingUser) return;

    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }

    retryingRef.current = true;
    try {
      const reconstructed = await reconstructPendingImageFromMessage(precedingUser);
      if (!reconstructed.ok) {
        setKeyError(t.chat.regenerateAttachmentMissing);
        return;
      }
      if (!precedingUser.content.trim() && !reconstructed.pendingImage) {
        return;
      }

      const nextModifiers = resetNeverStopOnModelSwitch(modifiers);
      setKeyError(null);
      setModifiers(nextModifiers);
      setSelectedModelId(DEFAULT_CHAT_MODEL);
      await deleteMessage(targetAssistant.id);
      const trimmedHistory = messages.slice(0, assistantMsgIndex);
      setMessages(trimmedHistory);

      await runTurn({
        promptText: precedingUser.content,
        pendingImage: reconstructed.pendingImage,
        existingThreadId: activeThreadId,
        priorMessages: trimmedHistory,
        skipSavingUserMessage: true,
        modifiersOverride: nextModifiers,
        modelOverride: DEFAULT_CHAT_MODEL,
      });
    } finally {
      retryingRef.current = false;
    }
  }

  function handleStarterPrompt(prompt: string, enableOnline = false) {
    if (enableOnline) {
      setModifiers((prev) => ({ ...prev, online: true, zdr: false }));
      setZdrOnlineNotice(false);
    }
    if (!effectiveApiKey) {
      setInput(prompt);
      setKeyPopoverOpen(true);
      return;
    }
    setInput('');
    void runTurn({
      promptText: prompt,
      pendingImage: null,
      existingThreadId: activeThreadId,
      priorMessages: messages,
    });
  }

  const starters = [
    { icon: Code2, text: t.chat.starterCode, online: false },
    { icon: Sparkles, text: t.chat.starterReason, online: false },
    { icon: Globe, text: t.chat.starterOnline, online: true },
    { icon: ImageIcon, text: t.chat.starterImagine, online: false },
  ] as const;

  return (
    <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background text-foreground">
      {/* Left Local Thread Rail */}
      <ChatThreadRail
        threads={threads}
        activeThreadId={activeThreadId}
        openDesktop={railDesktopOpen}
        openMobile={railMobileOpen}
        onCloseMobile={() => setRailMobileOpen(false)}
        onNewChat={handleNewChat}
        onSelectThread={(id) => void handleSelectThread(id)}
        onDeleteThread={(id) => void handleDeleteThread(id)}
        onClearAll={() => void handleClearAllThreads()}
      />

      {/* Main Chat Canvas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Crisp Single-Row Top Bar: Rail Toggle + Searchable Model Picker | Compact API Key Pill */}
        <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-background/90 px-2.5 backdrop-blur-md sm:gap-2 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            {/* Desktop rail toggle */}
            <button
              type="button"
              onClick={() => setRailDesktopOpen((prev) => !prev)}
              aria-label={t.chat.threads}
              className="hidden size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground lg:inline-flex instrument-press"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>

            {/* Mobile rail drawer trigger */}
            <button
              type="button"
              onClick={() => setRailMobileOpen(true)}
              aria-label={t.chat.threads}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground lg:hidden instrument-press"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>

            {/* Searchable Model Picker */}
            <div ref={modelPickerRef} className="relative min-w-0 flex-1 max-w-[260px]">
              <button
                ref={modelTriggerRef}
                type="button"
                aria-expanded={modelPickerOpen}
                aria-haspopup="dialog"
                aria-label={`${activeModelDisplayName} — ${t.chat.modelPicker}`}
                onClick={() => {
                  setQuotaPopoverOpen(false);
                  setKeyPopoverOpen(false);
                  setModelPickerOpen((prev) => !prev);
                }}
                onKeyDown={(e) => {
                  if (!modelPickerOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                    e.preventDefault();
                    setQuotaPopoverOpen(false);
                    setModelPickerOpen(true);
                  }
                }}
                className="inline-flex h-8 w-full min-w-0 max-w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg border border-border bg-surface px-2 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover sm:px-2.5 instrument-press"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      activeQuotaHeader.state === 'ready'
                        ? 'bg-verified'
                        : activeQuotaHeader.state === 'low' ||
                            activeQuotaHeader.state === 'cooldown'
                          ? 'bg-degraded'
                          : activeQuotaHeader.state === 'exhausted'
                            ? 'bg-failed'
                            : 'bg-border-strong',
                    )}
                  />
                  <span dir="ltr" className="truncate font-mono text-[11.5px]">
                    {activeModelDisplayName}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                    modelPickerOpen && 'rotate-180',
                  )}
                />
              </button>

              {modelPickerOpen && (
                <div
                  ref={modelPickerDialogRef}
                  role="dialog"
                  aria-label={t.chat.modelPicker}
                  className="panel-enter fixed inset-x-3 top-14 z-50 mx-auto max-w-[380px] overflow-hidden rounded-xl border border-border-strong bg-surface-solid shadow-2xl sm:absolute sm:inset-x-auto sm:start-0 sm:top-[calc(100%+6px)] sm:mx-0 sm:w-[380px]"
                >
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                    <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <input
                      ref={modelSearchRef}
                      type="text"
                      role="combobox"
                      aria-expanded="true"
                      aria-autocomplete="list"
                      aria-controls={MODEL_LISTBOX_ID}
                      aria-activedescendant={
                        highlightedPickerIdx >= 0 &&
                        highlightedPickerIdx < pickerFlatIds.length &&
                        pickerFlatIds[highlightedPickerIdx]
                          ? `chat-model-opt-${highlightedPickerIdx}`
                          : undefined
                      }
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      onKeyDown={handleModelSearchKeyDown}
                      placeholder={t.chat.searchModels}
                      aria-label={t.chat.searchModels}
                      className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>

                  <div className="border-b border-border/70 bg-surface/50 px-2.5 py-1.5">
                    <div
                      role="group"
                      aria-label={t.chat.modelPicker}
                      data-picker-scope-toggle="true"
                      className="grid w-full grid-cols-2 gap-1 rounded-lg border border-border bg-inset p-0.5 text-[11px]"
                    >
                      <button
                        type="button"
                        data-picker-scope="usable"
                        aria-pressed={pickerScope === 'usable'}
                        onClick={() => switchPickerScope('usable')}
                        className={cn(
                          'inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md px-2 font-medium transition-colors',
                          pickerScope === 'usable'
                            ? 'bg-surface-solid text-foreground shadow-2xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            pickerScope === 'usable' ? 'bg-verified' : 'bg-border-strong',
                          )}
                        />
                        <span className="truncate">{t.chat.pickerUsable}</span>
                        <span
                          dir="ltr"
                          className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums"
                        >
                          ({pickerQuotaMaps.usableConcreteCount})
                        </span>
                      </button>
                      <button
                        type="button"
                        data-picker-scope="all"
                        aria-pressed={pickerScope === 'all'}
                        onClick={() => switchPickerScope('all')}
                        className={cn(
                          'inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md px-2 font-medium transition-colors',
                          pickerScope === 'all'
                            ? 'bg-surface-solid text-foreground shadow-2xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span className="truncate">{t.chat.pickerAll}</span>
                        <span
                          dir="ltr"
                          className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums"
                        >
                          ({liveModels.length})
                        </span>
                      </button>
                    </div>
                  </div>

                  <div
                    ref={modelListRef}
                    className="relative max-h-80 overflow-y-auto py-1.5 text-xs"
                  >
                    <div
                      id={MODEL_LISTBOX_ID}
                      role="listbox"
                      aria-label={t.chat.modelPicker}
                    >
                    {filteredPicker.routers.length > 0 && (
                      <div role="group" aria-label={t.chat.virtualRouters} className="pb-1">
                        <div
                          aria-hidden="true"
                          className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
                        >
                          {t.chat.virtualRouters}
                        </div>
                        {filteredPicker.routers.map((router, rIdx) => {
                          const flatIdx = rIdx;
                          const active = selectedModelId === router.id;
                          const highlighted = highlightedPickerIdx === flatIdx;
                          const routerQuota =
                            pickerQuotaMaps.routerMap.get(router.id) ??
                            computeVirtualRouterQuotaStatus(
                              router.id,
                              liveWiresealModels,
                              effectiveQuotaSnapshot,
                              { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
                            );
                          const routerBadge = formatVirtualRouterQuotaBadge(
                            routerQuota,
                            quotaLabels,
                          );
                          return (
                            <button
                              key={router.id}
                              id={`chat-model-opt-${flatIdx}`}
                              data-model-index={flatIdx}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={active}
                              onMouseEnter={() => setHighlightedPickerIdx(flatIdx)}
                              onClick={() => selectModelFromPicker(router.id)}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                highlighted
                                  ? 'bg-surface-hover text-foreground'
                                  : active
                                    ? 'bg-surface text-foreground'
                                    : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="min-w-0">
                                <div dir="ltr" className="truncate font-mono text-[11.5px] font-medium text-foreground">
                                  {router.name}
                                </div>
                                <div dir="auto" className="truncate text-[10.5px] text-muted-foreground">
                                  {router.desc}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span
                                  dir="auto"
                                  className={cn(
                                    'inline-flex items-center gap-1 font-mono text-[10px] tabular-nums',
                                    routerQuota.state === 'ready'
                                      ? 'text-verified'
                                      : routerQuota.state === 'low' ||
                                          routerQuota.state === 'cooldown'
                                        ? 'text-degraded'
                                        : routerQuota.state === 'exhausted'
                                          ? 'text-failed'
                                          : 'text-muted-foreground',
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-1.5 shrink-0 rounded-full',
                                      routerQuota.state === 'ready'
                                        ? 'bg-verified'
                                        : routerQuota.state === 'low' ||
                                            routerQuota.state === 'cooldown'
                                          ? 'bg-degraded'
                                          : routerQuota.state === 'exhausted'
                                            ? 'bg-failed'
                                            : 'bg-border-strong',
                                    )}
                                  />
                                  <span>{routerBadge}</span>
                                </span>
                                {active && <Check className="size-3.5 shrink-0 text-verified" />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {filteredPicker.combos.length > 0 && (
                      <div
                        role="group"
                        aria-label={t.chat.yourCombos}
                        className="border-t border-border/70 py-1"
                      >
                        <div
                          aria-hidden="true"
                          className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
                        >
                          {t.chat.yourCombos}
                        </div>
                        {filteredPicker.combos.map((combo, cIdx) => {
                          const flatIdx = filteredPicker.routers.length + cIdx;
                          const comboId = `${COMBO_MODEL_PREFIX}${combo.slug}`;
                          const active = selectedModelId === comboId;
                          const highlighted = highlightedPickerIdx === flatIdx;
                          return (
                            <button
                              key={combo.id}
                              id={`chat-model-opt-${flatIdx}`}
                              data-model-index={flatIdx}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={active}
                              onMouseEnter={() => setHighlightedPickerIdx(flatIdx)}
                              onClick={() => selectModelFromPicker(comboId)}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                highlighted
                                  ? 'bg-surface-hover text-foreground'
                                  : active
                                    ? 'bg-surface text-foreground'
                                    : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="min-w-0">
                                <div dir="auto" className="truncate text-xs font-medium text-foreground">
                                  {combo.name}
                                </div>
                                <div dir="ltr" className="truncate font-mono text-[10.5px] text-muted-foreground">
                                  {comboId}
                                </div>
                              </div>
                              {active && <Check className="size-3.5 shrink-0 text-verified" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {filteredPicker.models.length > 0 && (
                      <div
                        role="group"
                        aria-label={t.chat.verifiedModels}
                        className="border-t border-border/70 py-1"
                      >
                        <div
                          aria-hidden="true"
                          className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
                        >
                          {t.chat.verifiedModels} ({filteredPicker.models.length})
                        </div>
                        {filteredPicker.models.map((entry, mIdx) => {
                          const flatIdx =
                            filteredPicker.routers.length + filteredPicker.combos.length + mIdx;
                          const active = selectedModelId === entry.model.id;
                          const highlighted = highlightedPickerIdx === flatIdx;
                          const hasZdr = entry.model.routes.some((r) => r.privacyPolicy === 'zdr');
                          const rowQuota =
                            pickerQuotaMaps.modelMap.get(entry.model.id) ??
                            computeModelQuotaStatus(
                              entry.model,
                              effectiveQuotaSnapshot,
                              { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
                            );
                          const rowBadge = formatModelQuotaBadge(rowQuota, quotaLabels, {
                            compact: true,
                          });
                          return (
                            <button
                              key={entry.model.id}
                              id={`chat-model-opt-${flatIdx}`}
                              data-model-index={flatIdx}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={active}
                              onMouseEnter={() => setHighlightedPickerIdx(flatIdx)}
                              onClick={() => selectModelFromPicker(entry.model.id)}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                highlighted
                                  ? 'bg-surface-hover text-foreground'
                                  : active
                                    ? 'bg-surface text-foreground'
                                    : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span dir="ltr" className="truncate text-xs font-medium text-foreground">
                                    {entry.model.name}
                                  </span>
                                  {hasZdr && (
                                    <span
                                      dir="ltr"
                                      className="shrink-0 font-mono text-[9.5px] font-medium text-verified"
                                    >
                                      ZDR
                                    </span>
                                  )}
                                </div>
                                <div dir="ltr" className="truncate font-mono text-[10.5px] text-muted-foreground">
                                  {entry.model.id} · {formatContextLength(entry.model.contextLength)}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span
                                  dir="auto"
                                  data-picker-quota={rowQuota.state}
                                  className={cn(
                                    'inline-flex items-center gap-1 font-mono text-[10px] tabular-nums',
                                    rowQuota.state === 'ready'
                                      ? 'text-verified'
                                      : rowQuota.state === 'low' || rowQuota.state === 'cooldown'
                                        ? 'text-degraded'
                                        : rowQuota.state === 'exhausted'
                                          ? 'text-failed'
                                          : 'text-muted-foreground',
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-1.5 shrink-0 rounded-full',
                                      rowQuota.state === 'ready'
                                        ? 'bg-verified'
                                        : rowQuota.state === 'low' || rowQuota.state === 'cooldown'
                                          ? 'bg-degraded'
                                          : rowQuota.state === 'exhausted'
                                            ? 'bg-failed'
                                            : 'bg-border-strong',
                                    )}
                                  />
                                  <span>{rowBadge}</span>
                                </span>
                                {active && <Check className="size-3.5 shrink-0 text-verified" />}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    </div>

                    {pickerScope === 'usable' &&
                      modelSearch.trim().length === 0 &&
                      pickerQuotaMaps.usableConcreteCount === 0 &&
                      liveModels.length > 0 && (
                        <div
                          data-picker-empty-usable="true"
                          className={cn(
                            'space-y-2 px-3 py-2.5 text-[11px] text-muted-foreground',
                            pickerFlatIds.length > 0 && 'border-t border-border/70',
                          )}
                        >
                          <p dir="auto" className="leading-relaxed">
                            {modifiers.zdr ? t.chat.pickerNoUsableZdr : t.chat.notConnected}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => switchPickerScope('all')}
                              className="inline-flex h-6 cursor-pointer items-center rounded-md border border-border-strong bg-surface px-2 font-medium text-foreground hover:bg-surface-hover"
                            >
                              {t.chat.pickerAll} ({liveModels.length})
                            </button>
                            <Link
                              href="/keys?tab=sources"
                              onClick={() => setModelPickerOpen(false)}
                              className="inline-flex h-6 items-center gap-1 font-medium text-verified hover:underline underline-offset-4"
                            >
                              <span>{t.chat.connectProvidersHint}</span>
                              <ArrowUpRight className="size-3" aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      )}

                    {showLockedFooterVisible && (
                      <div
                        className={cn(
                          'px-2.5 py-1.5',
                          pickerFlatIds.length > 0 && 'border-t border-border/70',
                        )}
                      >
                        <button
                          type="button"
                          data-picker-show-locked="true"
                          data-model-index={pickerFlatIds.length}
                          data-highlighted={
                            highlightedPickerIdx === pickerFlatIds.length ? 'true' : 'false'
                          }
                          onMouseEnter={() => setHighlightedPickerIdx(pickerFlatIds.length)}
                          onClick={() => switchPickerScope('all')}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                            highlightedPickerIdx === pickerFlatIds.length
                              ? 'border-verified/60 bg-surface-hover text-foreground ring-1 ring-verified/35'
                              : 'border-border bg-surface text-secondary-foreground hover:border-border-strong hover:bg-surface-hover hover:text-foreground',
                          )}
                        >
                          <span dir="auto" className="truncate">
                            {formatMessage(t.chat.pickerShowLockedMatches, {
                              count: lockedSearchMatchCount,
                            })}
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              'shrink-0 font-mono',
                              highlightedPickerIdx === pickerFlatIds.length
                                ? 'text-verified'
                                : 'text-muted-foreground',
                            )}
                          >
                            →
                          </span>
                        </button>
                      </div>
                    )}

                    {pickerFlatIds.length === 0 &&
                      modelSearch.trim().length > 0 &&
                      !showLockedFooterVisible && (
                        <div
                          role="status"
                          className="px-3 py-4 text-center text-[11px] text-muted-foreground"
                        >
                          {t.home.noModels}
                        </div>
                      )}
                  </div>
                </div>
              )}
            </div>

            {/* Compact Live Quota Pill + Route Breakdown Popover */}
            <div ref={quotaPopoverRef} className="relative shrink-0">
              <button
                type="button"
                data-chat-quota-pill={activeQuotaHeader.state}
                aria-expanded={quotaPopoverOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  setModelPickerOpen(false);
                  setKeyPopoverOpen(false);
                  setQuotaPopoverOpen((prev) => !prev);
                }}
                className={cn(
                  'inline-flex h-8 max-w-[116px] shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-1 font-mono text-[11px] font-medium transition-colors sm:max-w-[180px] sm:gap-1.5 sm:px-2.5 instrument-press',
                  activeQuotaHeader.state === 'ready'
                    ? 'border-verified-border/70 bg-verified-bg/45 text-verified hover:bg-verified-bg'
                    : activeQuotaHeader.state === 'low' || activeQuotaHeader.state === 'cooldown'
                      ? 'border-degraded/45 bg-degraded/10 text-degraded hover:bg-degraded/15'
                      : activeQuotaHeader.state === 'exhausted'
                        ? 'border-failed/40 bg-failed/10 text-failed hover:bg-failed/15'
                        : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                )}
              >
                {activeQuotaHeader.state === 'needs-setup' ? (
                  <Lock className="size-3 shrink-0" aria-hidden="true" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      activeQuotaHeader.state === 'ready'
                        ? 'bg-verified'
                        : activeQuotaHeader.state === 'low' ||
                            activeQuotaHeader.state === 'cooldown'
                          ? 'bg-degraded'
                          : 'bg-failed',
                    )}
                  />
                )}
                <span dir="auto" className="min-w-0 truncate tabular-nums">
                  {activeQuotaHeader.badge}
                </span>
              </button>

              {quotaPopoverOpen && (
                <div
                  ref={quotaPopoverDialogRef}
                  role="dialog"
                  aria-label={t.chat.quotaTitle}
                  className="panel-enter fixed inset-x-3 top-14 z-50 mx-auto max-h-[calc(100dvh-5rem)] max-w-[360px] space-y-2.5 overflow-y-auto rounded-xl border border-border-strong bg-surface-solid p-3.5 shadow-2xl md:absolute md:inset-x-auto md:start-0 md:top-[calc(100%+6px)] md:mx-0 md:w-[340px] md:max-w-[calc(100vw-2rem)]"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {t.chat.quotaTitle}
                      </span>
                      {modifiers.zdr && (
                        <span
                          dir="ltr"
                          className="rounded border border-verified-border bg-verified-bg px-1.5 py-px font-mono text-[9.5px] font-medium text-verified"
                        >
                          :zdr
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuotaPopoverOpen(false)}
                      aria-label={t.common.close}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {!effectiveApiKey && (
                    <div
                      data-chat-ready-vs-key="true"
                      className="rounded-lg border border-verified-border/60 bg-verified-bg/35 px-2.5 py-2 text-[11px] leading-relaxed text-secondary-foreground"
                    >
                      {formatMessage(onboardingCopy.readyExplainPopover, {
                        badge: activeQuotaHeader.badge,
                      })}
                    </div>
                  )}

                  {activeQuotaHeader.routes.length === 0 ? (
                    <p className="text-[11.5px] text-muted-foreground">
                      {activeQuotaHeader.zdrBlocked
                        ? t.chat.quotaNoZdr
                        : activeQuotaHeader.allOffline
                          ? t.chat.quotaOffline
                          : t.chat.quotaChecking}
                    </p>
                  ) : (
                    <div className="max-h-60 divide-y divide-border/60 overflow-y-auto">
                      {activeQuotaHeader.routes.map((route) => {
                        const connBadge =
                          route.accessMethod === 'zero-signup-cloud'
                            ? t.chat.freeCloud
                            : route.accessMethod === 'oauth'
                              ? 'OAuth'
                              : route.accessMethod === 'byok'
                                ? 'BYOK'
                                : t.chat.notConnected;
                        const primaryNumber =
                          route.state === 'cooldown'
                            ? `429 · ${route.cooldownSeconds ?? 1}s`
                            : route.accessMethod === 'unconnected'
                              ? null
                              : route.source === 'free-cloud'
                                ? t.chat.freeCloud
                                : route.remaining === null
                                  ? route.balanceLabel ?? t.chat.quotaReady
                                  : route.unit === 'req' && route.limit !== null
                                    ? `${route.remaining}/${route.limit} req`
                                    : route.limit !== null
                                      ? `${formatCompactCount(route.remaining)}/${formatCompactCount(route.limit)} ${route.unit}`
                                      : `${formatCompactCount(route.remaining)} ${route.unit}`;
                        const sourceNote =
                          route.accessMethod === 'unconnected' || route.state === 'cooldown'
                            ? null
                            : route.source === 'free-cloud'
                              ? formatMessage(t.chat.resetsLabel, {
                                  schedule: route.resetSchedule,
                                })
                              : [
                                  route.isEstimate
                                    ? t.chat.quotaSourceEst
                                    : t.chat.quotaSourceLive,
                                  route.usedToday > 0
                                    ? formatMessage(t.chat.quotaUsedToday, {
                                        count: route.usedToday,
                                      })
                                    : null,
                                  route.resetSchedule,
                                ]
                                  .filter(Boolean)
                                  .join(' · ');

                        return (
                          <div
                            key={route.provider}
                            className="flex items-start justify-between gap-2 py-2 text-[11.5px]"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'size-1.5 shrink-0 rounded-full',
                                    route.state === 'ready'
                                      ? 'bg-verified'
                                      : route.state === 'low' || route.state === 'cooldown'
                                        ? 'bg-degraded'
                                        : route.state === 'exhausted'
                                          ? 'bg-failed'
                                          : 'bg-border-strong',
                                  )}
                                />
                                <span
                                  dir="ltr"
                                  className="truncate font-medium text-foreground"
                                >
                                  {formatProviderShort(route.provider)}
                                </span>
                                <span className="shrink-0 rounded border border-border px-1.5 py-px font-mono text-[9.5px] text-muted-foreground">
                                  {connBadge}
                                </span>
                              </div>
                              {sourceNote && (
                                <div className="ps-3 text-[10px] text-muted-foreground">
                                  {sourceNote}
                                </div>
                              )}
                            </div>

                            <div className="shrink-0 text-end">
                              {route.accessMethod === 'unconnected' ? (
                                <Link
                                  href={`/keys?provider=${encodeURIComponent(route.provider)}`}
                                  onClick={() => setQuotaPopoverOpen(false)}
                                  className="inline-flex items-center gap-0.5 font-mono text-[10.5px] font-medium text-verified hover:underline underline-offset-4"
                                >
                                  <span>{t.common.getKey}</span>
                                  <ArrowUpRight className="size-3" aria-hidden="true" />
                                </Link>
                              ) : (
                                <span
                                  dir="auto"
                                  className={cn(
                                    'font-mono text-[11px] font-medium tabular-nums',
                                    route.state === 'exhausted'
                                      ? 'text-failed'
                                      : route.state === 'cooldown' || route.state === 'low'
                                        ? 'text-degraded'
                                        : 'text-verified',
                                  )}
                                >
                                  {primaryNumber}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[11px]">
                    <Link
                      href={
                        activeQuotaHeader.actionProvider
                          ? `/keys?provider=${encodeURIComponent(activeQuotaHeader.actionProvider)}`
                          : '/keys?tab=sources'
                      }
                      onClick={() => setQuotaPopoverOpen(false)}
                      className="inline-flex items-center gap-1 font-medium text-foreground hover:text-verified hover:underline underline-offset-4"
                    >
                      <span>{t.chat.connectProvidersHint}</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </Link>

                    {!effectiveApiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuotaPopoverOpen(false);
                          handleOpenMintKeyModal();
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 font-semibold text-verified hover:underline underline-offset-4"
                      >
                        <KeyRound className="size-3" aria-hidden="true" />
                        <span>{isSignedIn ? t.chat.mintChatKey : t.chat.getFreeKey}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Compact API Key Pill */}
          <div ref={keyPopoverRef} className="relative flex shrink-0 items-center gap-1 sm:gap-1.5">
            {!effectiveApiKey && isSignedIn && (
              <button
                type="button"
                onClick={handleOpenMintKeyModal}
                aria-label={t.chat.mintChatKey}
                title={t.chat.mintChatKey}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-2.5 text-[11.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 sm:px-3 instrument-press"
              >
                <KeyRound className="size-3 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{t.chat.mintChatKey}</span>
              </button>
            )}

            <button
              type="button"
              aria-expanded={keyPopoverOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setModelPickerOpen(false);
                setQuotaPopoverOpen(false);
                setKeyPopoverOpen((prev) => !prev);
              }}
              className={cn(
                'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11.5px] font-medium transition-colors sm:gap-1.5 sm:px-2.5 instrument-press',
                effectiveApiKey
                  ? 'border-verified-border bg-verified-bg/60 text-verified hover:bg-verified-bg'
                  : 'border-border-strong bg-surface text-foreground hover:bg-surface-hover',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  effectiveApiKey ? 'bg-verified' : 'bg-degraded',
                )}
              />
              {effectiveApiKey ? (
                <span dir="ltr" className="max-w-[84px] truncate font-mono text-[11px] sm:max-w-none">
                  {truncateMiddle(effectiveApiKey, 9, 4)}
                </span>
              ) : (
                <span className="max-w-[76px] truncate sm:max-w-none">{t.chat.keyNeeded}</span>
              )}
            </button>

            {keyPopoverOpen && (
              <div
                ref={keyPopoverDialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={t.chat.keyNeeded}
                className="panel-enter fixed inset-x-3 top-14 z-50 mx-auto max-w-[340px] space-y-3 rounded-xl border border-border-strong bg-surface-solid p-3.5 shadow-2xl sm:absolute sm:inset-x-auto sm:end-0 sm:top-[calc(100%+6px)] sm:mx-0 sm:w-[340px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{t.chat.keyNeeded}</span>
                  <button
                    type="button"
                    onClick={() => setKeyPopoverOpen(false)}
                    aria-label={t.common.close}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>

                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {onboardingCopy.keyPopoverHelper}
                </p>

                <input
                  ref={keyInputRef}
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  value={localApiKey}
                  onChange={(e) => {
                    setLocalApiKey(e.target.value);
                    if (keyError) setKeyError(null);
                  }}
                  placeholder={t.chat.keyPlaceholder}
                  aria-label={t.chat.keyNeeded}
                  className="h-9 w-full rounded-lg border border-border-strong bg-inset px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                />

                {isProviderKeyMistake && (
                  <p role="alert" className="flex items-start gap-1.5 text-[11px] text-degraded">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.chat.providerKeyWarning}</span>
                  </p>
                )}

                {keyError && (
                  <p role="alert" className="text-[11px] text-failed">
                    {keyError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={rememberInTab}
                      onChange={(e) => setRememberInTab(e.target.checked)}
                      className="size-3.5 accent-emerald-500"
                    />
                    <span>{t.chat.rememberTab}</span>
                  </label>

                  {effectiveApiKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalApiKey('');
                        setLastMintedKey(null);
                        setKeyError(null);
                      }}
                      className="cursor-pointer font-medium text-muted-foreground hover:text-failed"
                    >
                      {t.chat.clearKey}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                  <button
                    type="button"
                    onClick={handleOpenMintKeyModal}
                    className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    <span>{isSignedIn ? t.chat.mintChatKey : t.chat.getFreeKey}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Visible Key / Action Alert Strip when popover is closed */}
        {!keyPopoverOpen && (keyError || isProviderKeyMistake) && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5 text-[11.5px] sm:px-5"
          >
            <div
              className={cn(
                'flex min-w-0 items-center gap-1.5',
                keyError ? 'text-failed' : 'text-degraded',
              )}
            >
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              <span dir="auto" className="truncate">
                {keyError ?? t.chat.providerKeyWarning}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {isProviderKeyMistake && (
                <button
                  type="button"
                  onClick={() => setKeyPopoverOpen(true)}
                  className="cursor-pointer rounded-md border border-border-strong px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-surface-hover"
                >
                  {t.chat.keyNeeded}
                </button>
              )}
              {keyError && (
                <button
                  type="button"
                  onClick={() => setKeyError(null)}
                  aria-label={t.common.close}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Scrollable Conversation Area */}
        <div
          ref={messagesScrollRef}
          onScroll={handleMessagesScroll}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col justify-center gap-7 px-4 py-10 sm:px-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-foreground">
                  <WiresealLogo size={22} />
                  <h1 className="text-xl font-semibold tracking-[-0.025em] sm:text-2xl">
                    {t.chat.title}
                  </h1>
                </div>
                <p
                  dir="auto"
                  className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]"
                >
                  {formatMessage(t.chat.subtitle, { models: liveModelCount })}
                </p>
              </div>

              {/* Quiet Key Prompt Banner when no API key is active */}
              {!effectiveApiKey && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-s-2 border-verified ps-3.5 text-xs">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium text-foreground">{t.chat.emptyKeyPrompt}</p>
                    {(activeQuotaHeader.state === 'ready' ||
                      activeQuotaHeader.state === 'low') && (
                      <p
                        data-chat-ready-vs-key="true"
                        className="text-[11.5px] leading-relaxed text-muted-foreground"
                      >
                        {formatMessage(onboardingCopy.readyExplainBanner, {
                          badge: activeQuotaHeader.badge,
                        })}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenMintKeyModal}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                    >
                      <KeyRound className="size-3" aria-hidden="true" />
                      <span>{isSignedIn ? t.chat.mintChatKey : t.chat.getFreeKey}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeyPopoverOpen(true)}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border-strong px-3 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                    >
                      {t.chat.pasteKey}
                    </button>
                  </div>
                </div>
              )}

              {/* 4 Crisp Hairline Starter Prompts */}
              <div className="grid gap-2 sm:grid-cols-2">
                {starters.map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleStarterPrompt(item.text, item.online)}
                      className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-transparent px-3.5 py-3 text-start text-xs text-secondary-foreground transition-colors hover:border-border-strong hover:bg-surface-hover hover:text-foreground instrument-press"
                    >
                      <Icon
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-verified"
                        aria-hidden="true"
                      />
                      <span dir="auto" className="line-clamp-2 leading-relaxed">
                        {item.text}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[760px] space-y-6 px-4 py-6 sm:px-6">
              <h1 className="sr-only">{t.chat.title}</h1>
              {messages.map((msg, idx) => (
                <ChatTurn
                  key={msg.id}
                  message={msg}
                  isStreaming={streamingMessageId === msg.id}
                  isThinkingActive={thinkingActiveId === msg.id}
                  showStarLink={firstVerifiedMessageId === msg.id}
                  githubRepoUrl={githubRepoUrl}
                  onInspectReceipt={handleInspectReceipt}
                  onRegenerate={
                    msg.role === 'assistant' && !isStreaming && idx === messages.length - 1
                      ? () => void handleRegenerate(idx)
                      : undefined
                  }
                  onRetryWithNeverStop={
                    msg.role === 'assistant' &&
                    Boolean(msg.error) &&
                    !isStreaming &&
                    idx === messages.length - 1 &&
                    !isVirtualRouterModel(msg.modelId ?? selectedModelId)
                      ? () => void handleRetryWithNeverStop(idx)
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </div>

        {/* Sticky Bottom Composer */}
        <ChatComposer
          value={input}
          onChange={setInput}
          modifiers={modifiers}
          onToggleModifier={handleToggleModifier}
          isVirtualRouter={isVirtualRouter}
          zdrOnlineNotice={zdrOnlineNotice}
          activeModelCooldownLabel={activeModelCooldownLabel}
          attachment={attachment}
          onAttachmentChange={setAttachment}
          isStreaming={isStreaming}
          onSubmit={handleSubmit}
          onStop={handleStopStream}
        />
      </div>
    </div>
  );
}
