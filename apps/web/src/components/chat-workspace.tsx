'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { FloatingPanel } from './animated-panels';
import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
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
import { SPRING_CONTROL } from '@/lib/motion';
import {
  COMBO_MODEL_PREFIX,
  detectProviderFromKeyPrefix,
  parseModelSlugModifiers,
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
  type ChatAttachment,
  type ChatMessage,
  type ChatMessageAttachmentRef,
  type ChatThread,
} from '@/lib/chat-db';
import {
  CHAT_STREAM_INTERRUPTED,
  CHAT_CONTEXT_LIMIT,
  buildChatModelSlug,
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
  isQuotaStatusUsable,
  withModelRouteHealth,
  type AccountQuotaSnapshot,
  type ModelQuotaStatus,
  type QuotaState,
  type VirtualRouterQuotaStatus,
} from '@/lib/model-quota';
import { formatChatSubtitle, formatMessage, type Locale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import { isSyntheticAccountEmail } from '@/lib/synthetic-email';
import { useDialogFocusTrap } from '@/lib/use-dialog-focus-trap';
import { cn, formatContextLength, truncateMiddle } from '@/lib/utils';
import { useWireseal } from './app-providers';
import { LegacyEmailGate } from './legacy-email-gate';
import {
  clearChatTabSessionKey,
  readChatTabSessionKey,
  readRoutingPrefs,
  ROUTING_PREFS_CHANGE_EVENT,
  writeChatTabSessionKey,
  type WiresealRoutingPreferences,
} from '@/lib/routing-prefs';
import { WiresealLogo } from './wireseal-logo';
import { blobToDataUrl, ChatComposer, type PendingImageAttachment } from './chat/chat-composer';
import { ChatThreadRail } from './chat/chat-thread-rail';
import { ChatTurn, fetchReceiptWithRetry, isCooldownExhaustedEntry } from './chat/chat-turn';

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
  readonly liveModels: readonly {
    readonly model: WiresealModel;
    readonly offlineRouteKeys?: readonly string[];
  }[];
  readonly virtualRouters: readonly VirtualRouterOption[];
  readonly userCombos: readonly UserRoutingPreset[];
  readonly quotaSnapshot: AccountQuotaSnapshot;
  readonly zdrOnly: boolean;
  readonly nowMs: number;
}): ChatPickerQuotaMaps {
  const { liveModels, virtualRouters, userCombos, quotaSnapshot, zdrOnly, nowMs } = params;
  const liveWiresealModels = liveModels.map(withModelRouteHealth);

  const modelMap = new Map<string, ModelQuotaStatus>();
  let usableModelsCount = 0;
  for (let i = 0; i < liveModels.length; i++) {
    const entry = liveModels[i]!;
    const st = computeModelQuotaStatus(liveWiresealModels[i]!, quotaSnapshot, {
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
      const st = computeVirtualRouterQuotaStatus(router.id, liveWiresealModels, quotaSnapshot, {
        zdrOnly,
        nowMs,
      });
      routerMap.set(router.id, st);
    }
  }

  const comboMap = new Map<string, VirtualRouterQuotaStatus>();
  if (liveWiresealModels.length > 0) {
    for (const combo of userCombos) {
      const comboId = `${COMBO_MODEL_PREFIX}${combo.slug}`;
      const candidateModels = resolveComboCandidateModels(combo.steps, liveWiresealModels);
      const st = computeVirtualRouterQuotaStatus(comboId, candidateModels, quotaSnapshot, {
        zdrOnly: zdrOnly || Boolean(combo.zdrOnly),
        nowMs,
      });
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
  const { pickerScope, modelSearch, virtualRouters, userCombos, liveModels, pickerQuotaMaps } =
    params;
  const q = modelSearch.trim().toLowerCase();
  const allRouters = q
    ? virtualRouters.filter(
        (r) => r.id.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q),
      )
    : virtualRouters;
  const allCombos = q
    ? userCombos.filter((c) => c.slug.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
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

  const showLockedFooterVisible = pickerScope === 'usable' && q.length > 0 && lockedMatches > 0;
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

function removeLinkedOption(model: string, key: keyof ChatModifierFlags): string {
  const name = key === 'neverStop' ? 'never-stop' : key;
  return model.split(',').map((part) => {
    const { raw, baseModelId } = parseModelSlugModifiers(part);
    const suffixes = raw.slice(baseModelId.length).split(':').filter((s) => s && s.toLowerCase() !== name);
    return [baseModelId, ...suffixes].join(':');
  }).join(',');
}

export function resetNeverStopOnModelSwitch(modifiers: ChatModifierFlags): ChatModifierFlags {
  return modifiers.neverStop ? { ...modifiers, neverStop: false } : modifiers;
}

const CHAT_ONBOARDING_COPY: Readonly<
  Record<
    Locale,
    {
      readonly keyPopoverHelper: string;
      readonly retryHistory: string;
    }
  >
> = {
  en: {
    retryHistory: 'Couldn’t load this chat. Try again',
    keyPopoverHelper: 'Paste a wsl_live_ key — kept in memory unless saved to this tab.',
  },
  es: {
    retryHistory: 'No se pudo cargar el chat. Reintentar',
    keyPopoverHelper: 'Pega una clave wsl_live_ — en memoria salvo que la guardes en esta pestaña.',
  },
  zh: {
    retryHistory: '无法加载此对话。重试',
    keyPopoverHelper: '粘贴 wsl_live_ 密钥 — 默认仅存内存，除非保存在当前标签页。',
  },
  fa: {
    retryHistory: 'گفتگو بارگیری نشد. تلاش دوباره',
    keyPopoverHelper: 'کلید wsl_live_ را وارد کنید — فقط در حافظه می‌ماند مگر در این تب ذخیره شود.',
  },
  ja: {
    retryHistory: 'このチャットを読み込めませんでした。再試行',
    keyPopoverHelper:
      'wsl_live_ キーを貼り付け — このタブに保存しない限りメモリ内のみに保持されます。',
  },
  ko: {
    retryHistory: '이 대화를 불러오지 못했습니다. 다시 시도',
    keyPopoverHelper:
      'wsl_live_ 키를 붙여넣으세요 — 이 탭에 저장하지 않으면 메모리에만 유지됩니다.',
  },
  de: {
    retryHistory: 'Chat konnte nicht geladen werden. Erneut versuchen',
    keyPopoverHelper:
      'wsl_live_-Schlüssel einfügen — bleibt im Speicher, sofern nicht für diesen Tab gespeichert.',
  },
  fr: {
    retryHistory: 'Impossible de charger cette discussion. Réessayer',
    keyPopoverHelper:
      'Collez une clé wsl_live_ — gardée en mémoire sauf si enregistrée pour cet onglet.',
  },
  pt: {
    retryHistory: 'Não foi possível carregar esta conversa. Tentar novamente',
    keyPopoverHelper:
      'Cole uma chave wsl_live_ — mantida na memória a menos que seja salva nesta aba.',
  },
  ru: {
    retryHistory: 'Не удалось загрузить чат. Повторить',
    keyPopoverHelper:
      'Вставьте ключ wsl_live_ — хранится в памяти, если не сохранить для этой вкладки.',
  },
  ar: {
    retryHistory: 'تعذّر تحميل هذه المحادثة. حاول مرة أخرى',
    keyPopoverHelper: 'ألصق مفتاح wsl_live_ — يُحفظ في الذاكرة فقط ما لم تحفظه لهذه التبويبة.',
  },
  tr: {
    retryHistory: 'Bu sohbet yüklenemedi. Tekrar dene',
    keyPopoverHelper:
      'Bir wsl_live_ anahtarı yapıştırın — bu sekmeye kaydedilmedikçe yalnızca bellekte tutulur.',
  },
};

export function ChatWorkspace() {
  const searchParams = useSearchParams();
  const {
    directory,
    apiBaseUrl,
    modelCount,
    zdrOnly,
    lastMintedKey,
    setLastMintedKey,
    openKeyModal,
    openProofForModel,
  } = useWireseal();
  const { t, locale } = useI18n();
  const onboardingCopy = CHAT_ONBOARDING_COPY[locale];
  const { data: session, isPending: sessionPending, refetch: refetchSession } = useSession();
  const sessionUserId = session?.user?.id ?? null;
  const sessionUserEmail = session?.user?.email ?? null;
  const sessionLooksSynthetic = Boolean(
    sessionUserId && sessionUserEmail && isSyntheticAccountEmail(sessionUserEmail),
  );
  const [syntheticCheck, setSyntheticCheck] = React.useState<{
    readonly userId: string;
    readonly synthetic: boolean;
  } | null>(null);
  const syntheticRefetchUserRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!sessionUserId) {
      syntheticRefetchUserRef.current = null;
      return;
    }
    if (!sessionLooksSynthetic) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8_000);
    void fetch('/api/account/identities', {
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setSyntheticCheck({ userId: sessionUserId, synthetic: true });
          return;
        }
        const data = (await res.json()) as {
          readonly userId?: string;
          readonly isSyntheticEmail?: boolean;
        };
        if (cancelled) return;
        const confirmedReal =
          typeof data?.userId === 'string' &&
          data.userId === sessionUserId &&
          data.isSyntheticEmail === false;
        setSyntheticCheck({ userId: sessionUserId, synthetic: !confirmedReal });
        if (
          confirmedReal &&
          typeof refetchSession === 'function' &&
          syntheticRefetchUserRef.current !== sessionUserId
        ) {
          syntheticRefetchUserRef.current = sessionUserId;
          void refetchSession({ query: { disableCookieCache: true } });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSyntheticCheck({ userId: sessionUserId, synthetic: true });
        }
      })
      .finally(() => {
        clearTimeout(timeoutId);
      });
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [refetchSession, sessionLooksSynthetic, sessionUserId]);

  React.useEffect(() => {
    syncAccountQuotaSessionUser(session?.user?.id ?? null, {
      isPending: sessionPending,
    });
  }, [session?.user?.id, sessionPending]);

  const initialModelParam = searchParams.get('model')?.trim();

  // Thread & message state (100% local IndexedDB)
  const [threads, setThreads] = React.useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = React.useState<string | null>(null);
  const loadGenerationRef = React.useRef(0);
  const [{ loadedThreadId, generation, messages, loadFailed }, setHistory] = React.useState<{
    loadedThreadId: string | null;
    generation: number;
    messages: ChatMessage[];
    loadFailed?: boolean;
  }>({ loadedThreadId: null, generation: 0, messages: [] });
  const loadingHistory = activeThreadId !== null && loadedThreadId !== activeThreadId;
  const [railDesktopOpen, setRailDesktopOpen] = React.useState(false);
  const [railMobileOpen, setRailMobileOpen] = React.useState(false);

  // Model picker state
  const [selectedModelId, setSelectedModelId] = React.useState<string>(
    initialModelParam || DEFAULT_CHAT_MODEL,
  );
  const [prevInitialModelParam, setPrevInitialModelParam] = React.useState(initialModelParam);
  if (prevInitialModelParam !== initialModelParam) {
    setPrevInitialModelParam(initialModelParam);
    if (initialModelParam) setSelectedModelId(initialModelParam);
  }
  const [modelPickerOpen, setModelPickerOpen] = React.useState(false);
  const [pickerScope, setPickerScope] = React.useState<'usable' | 'all'>('usable');
  const [modelSearch, setModelSearch] = React.useState('');
  const [highlightedPickerId, setHighlightedPickerId] = React.useState<string | null>(null);
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);
  const modelPickerRef = React.useRef<HTMLDivElement | null>(null);
  const modelTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const modelPickerDialogRef = React.useRef<HTMLDivElement | null>(null);
  const modelSearchRef = React.useRef<HTMLInputElement | null>(null);
  const modelListRef = React.useRef<HTMLDivElement | null>(null);

  // API key pill state (RAM-only by default, optional tab-only sessionStorage)
  const [keyOverride, setLocalApiKey] = React.useState<string | null>(null);
  const localApiKey = keyOverride ?? (sessionPending ? '' : lastMintedKey ?? '');
  const [rememberInTab, setRememberInTab] = React.useState(false);
  const [keyPopoverOpen, setKeyPopoverOpen] = React.useState(false);
  const [keyError, setKeyError] = React.useState<string | null>(null);
  const keyPopoverRef = React.useRef<HTMLDivElement | null>(null);
  const keyPopoverDialogRef = React.useRef<HTMLDivElement | null>(null);
  const keyInputRef = React.useRef<HTMLInputElement | null>(null);
  const prevLastMintedKeyRef = React.useRef<string | null>(lastMintedKey);

  // Composer & stream state
  const [input, setInput] = React.useState('');
  const [preferences, setModifiers] = React.useState<ChatModifierFlags>(() => ({
    ...DEFAULT_CHAT_MODIFIERS,
    zdr: zdrOnly,
  }));
  const selection = React.useMemo(
    () => selectedModelId.split(',').map(parseModelSlugModifiers), [selectedModelId],
  );
  // Use the canonical ID for picker state and quotas. Keep the requested slug intact for inference.
  const pickerModelId = selection.length === 1 ? selection[0]!.baseModelId : selectedModelId;
  const lockedZdr = selection.some(({ modifiers, comboSlug }) =>
    modifiers.zdr || (comboSlug && userCombos.some((combo) => combo.slug === comboSlug && combo.zdrOnly)),
  );
  const lockedRedact = selection.some(({ modifiers }) => modifiers.redact);
  const linkedOnline = selection.some(({ modifiers }) => modifiers.online);
  const strict = lockedZdr || preferences.zdr;
  const modifiers: ChatModifierFlags = {
    zdr: strict,
    online: !strict && (linkedOnline || preferences.online),
    redact: lockedRedact || preferences.redact,
    compact: preferences.compact || selection.some(({ modifiers }) => modifiers.compact),
    cache: preferences.cache || selection.some(({ modifiers }) => modifiers.cache),
    neverStop: preferences.neverStop || selection.some(({ modifiers }) => modifiers.neverStop),
  };
  const [zdrOnlineNotice, setZdrOnlineNotice] = React.useState<'online' | 'zdr' | null>(null);
  if (strict && linkedOnline) {
    setSelectedModelId((prev) => removeLinkedOption(prev, 'online'));
    if (zdrOnlineNotice !== 'zdr') setZdrOnlineNotice('zdr');
  }
  const [attachment, setPendingAttachment] = React.useState<PendingImageAttachment | null>(null);
  const [streamingMessageId, setStreamingMessageId] = React.useState<string | null>(null);
  const [thinkingActiveId, setThinkingActiveId] = React.useState<string | null>(null);
  const [providerCooldowns, setProviderCooldowns] = React.useState<readonly LocalCooldownOverlay[]>(
    [],
  );

  const abortRef = React.useRef<AbortController | null>(null);
  const retryingRef = React.useRef<boolean>(false);
  const messagesScrollRef = React.useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = React.useRef<boolean>(true);
  const forceScrollToBottomRef = React.useRef<boolean>(false);
  const streamRafRef = React.useRef<number | null>(null);
  const activeThreadIdRef = React.useRef<string | null>(null);
  const attachmentRef = React.useRef<PendingImageAttachment | null>(null);
  const reduceMotion = useReducedMotion();
  const [isFollowing, setIsFollowing] = React.useState(true);

  useDialogFocusTrap(keyPopoverDialogRef, keyPopoverOpen, { initialFocusRef: keyInputRef });
  useDialogFocusTrap(modelPickerDialogRef, modelPickerOpen, { initialFocusRef: modelSearchRef });

  const { snapshot: effectiveQuotaSnapshot, nowMs: quotaNowMs } = useAccountQuotas({
    offlineProviders: directory.offlineProviders,
    extraActiveCooldowns: providerCooldowns,
    tickMode: 'expiry',
  });

  const isProviderKeyMistake = isLikelyUpstreamProviderKey(localApiKey);
  const effectiveApiKey = isProviderKeyMistake ? '' : localApiKey.trim();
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

  const owner = session?.user?.id ?? null;
  const keyEdited = React.useRef(false);
  const [keyOwner, setKeyOwner] = React.useState<string | null | undefined>();

  React.useEffect(() => {
    let cancelled = false;
    void listThreads().then((loaded) => {
      if (!cancelled) setThreads(loaded);
    });
    return () => { cancelled = true; };
  }, []);

  // A tab can outlive a session change on another page. Wait for Better Auth
  // before adopting the opt-in key, then migrate legacy plain values into AES-GCM.
  React.useEffect(() => {
    if (sessionPending || keyOwner !== undefined) return;
    let cancelled = false;
    void (async () => {
      const saved = await readChatTabSessionKey(owner);
      if (cancelled) return;
      setKeyOwner(owner);
      if (keyEdited.current) return;
      if (saved) {
        setLocalApiKey(saved);
        setRememberInTab(true);
      }
    })();
    return () => { cancelled = true; };
  }, [keyOwner, owner, sessionPending]);

  // Auto-adopt freshly minted key from GetKeyModal or /keys even when keyPopoverOpen is closed
  React.useEffect(() => {
    const previous = prevLastMintedKeyRef.current;
    if (previous === lastMintedKey) return;
    prevLastMintedKeyRef.current = lastMintedKey;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (lastMintedKey) {
        setLocalApiKey(null);
        setKeyError(null);
        setKeyPopoverOpen(false);
      } else {
        setLocalApiKey((key) => (key === previous ? '' : key));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lastMintedKey]);

  const sessionKeyWriteSeqRef = React.useRef(0);

  // Persist encrypted tab-only key when opt-in toggle is enabled (wait until initial hydration completes)
  React.useEffect(() => {
    if (sessionPending || keyOwner !== owner) return;
    const seq = ++sessionKeyWriteSeqRef.current;
    if (rememberInTab && effectiveApiKey) {
      void writeChatTabSessionKey(
        owner,
        effectiveApiKey,
        undefined,
        () => sessionKeyWriteSeqRef.current === seq,
      );
    } else {
      clearChatTabSessionKey();
    }
  }, [rememberInTab, effectiveApiKey, owner, keyOwner, sessionPending]);

  const [telemetryRevision, refreshTelemetry] = React.useReducer((value: number) => value + 1, 0);
  const [prevEffectiveApiKey, setPrevEffectiveApiKey] = React.useState(effectiveApiKey);
  if (prevEffectiveApiKey !== effectiveApiKey) {
    setPrevEffectiveApiKey(effectiveApiKey);
    setProviderCooldowns([]);
  }

  React.useEffect(() => {
    if (!effectiveApiKey || !effectiveApiKey.startsWith('wsl_live_')) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const deadline = setTimeout(() => controller.abort(), 4_000);
      try {
        const base = apiBaseUrl.replace(/\/+$/, '');
        const res = await fetch(`${base}/v1/account/telemetry`, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            Authorization: `Bearer ${effectiveApiKey}`,
            Accept: 'application/json',
          },
          cache: 'no-store',
          signal: controller.signal,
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
        if (!controller.signal.aborted) setProviderCooldowns(Array.from(bySlot.values()));
      } catch {
        // Optional telemetry never blocks a turn.
      } finally {
        clearTimeout(deadline);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiBaseUrl, effectiveApiKey, telemetryRevision]);

  const recordExhaustedErrorCooldowns = React.useCallback((errCtx?: WiresealErrorContext) => {
    const exhausted = errCtx?.exhaustedProviders;
    if (!exhausted || exhausted.length === 0) return;
    const realCooldowns = exhausted.filter(isCooldownExhaustedEntry);
    if (realCooldowns.length === 0) return;
    const nowMs = Date.now();
    setProviderCooldowns((prev) => {
      const next = prev.filter((entry) => entry.cooldownUntilMs > nowMs);
      for (const item of realCooldowns) {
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
  }, []);

  // Quietly load user's custom combos when signed in
  const comboUserId = session?.user?.id ?? null;
  const [prevComboUserId, setPrevComboUserId] = React.useState(comboUserId);
  if (prevComboUserId !== comboUserId) {
    setPrevComboUserId(comboUserId);
    setUserCombos([]);
  }
  React.useEffect(() => {
    if (!comboUserId) return;
    let cancelled = false;
    void fetch('/api/combos', { credentials: 'same-origin', redirect: 'manual' })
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
  }, [comboUserId]);

  // The saved preference hydrates after mount and reacts to WebMCP preference updates.
  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const prefs = readRoutingPrefs();
      setModifiers((prev) => ({
        ...prev,
        zdr: prefs.zdrOnly || zdrOnly,
        redact: prefs.redact ? true : prev.redact,
        neverStop: prefs.neverStop,
        ...(prefs.zdrOnly || zdrOnly ? { online: false } : {}),
      }));
      if (!initialModelParam && prefs.defaultModel && prefs.defaultModel !== DEFAULT_CHAT_MODEL) {
        setSelectedModelId(prefs.defaultModel);
      }
    });

    function onPrefsChange(event: Event) {
      const detail = (event as CustomEvent<WiresealRoutingPreferences>).detail;
      if (!detail) return;
      setModifiers((prev) => ({
        ...prev,
        zdr: detail.zdrOnly,
        redact: detail.redact,
        neverStop: detail.neverStop,
        ...(detail.zdrOnly ? { online: false } : {}),
      }));
      if (!initialModelParam && detail.defaultModel) {
        setSelectedModelId(detail.defaultModel);
      }
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener(ROUTING_PREFS_CHANGE_EVENT, onPrefsChange);
    }
    return () => {
      cancelled = true;
      if (typeof window.removeEventListener === 'function') {
        window.removeEventListener(ROUTING_PREFS_CHANGE_EVENT, onPrefsChange);
      }
    };
  }, [zdrOnly, initialModelParam]);

  const restoringKey = keyOwner === undefined && !effectiveApiKey;

  // Clear opt-in tab-scoped API key whenever signed-in user signs out or changes identity
  const switchingAccount = !sessionPending && keyOwner !== undefined && keyOwner !== owner;
  React.useLayoutEffect(() => {
    if (!switchingAccount) return;
    abortRef.current?.abort();
    clearChatTabSessionKey();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      resetThread(null);
      setKeyOwner(owner);
      setLastMintedKey(null);
      setLocalApiKey('');
      setRememberInTab(false);
      setKeyError(null);
      setKeyPopoverOpen(false);
      setSyntheticCheck(null);
    });
    return () => { cancelled = true; };
  }, [owner, switchingAccount, setLastMintedKey]);

  // Close popovers on outside click or Escape
  React.useEffect(() => {
    if (!modelPickerOpen && !keyPopoverOpen) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        modelPickerOpen &&
        modelPickerRef.current &&
        !modelPickerRef.current.contains(target) &&
        !modelPickerDialogRef.current?.contains(target)
      ) {
        setModelPickerOpen(false);
      }
      if (
        keyPopoverOpen &&
        keyPopoverRef.current &&
        !keyPopoverRef.current.contains(target) &&
        !keyPopoverDialogRef.current?.contains(target)
      ) {
        setKeyPopoverOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setModelPickerOpen(false);
        setKeyPopoverOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modelPickerOpen, keyPopoverOpen]);

  const [prevModelPickerOpen, setPrevModelPickerOpen] = React.useState(modelPickerOpen);
  if (prevModelPickerOpen !== modelPickerOpen) {
    setPrevModelPickerOpen(modelPickerOpen);
    if (!modelPickerOpen) {
      setModelSearch('');
      setHighlightedPickerId(null);
    }
  }
  React.useEffect(() => {
    if (modelPickerOpen) {
      window.requestAnimationFrame(() => modelSearchRef.current?.focus());
    }
  }, [modelPickerOpen]);

  const liveModels = React.useMemo(
    () =>
      directory.models
        .filter((e) => e.liveAvailable !== false)
        .filter((e) => e.healthState !== 'pruned'),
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

  // Self-heal selectedModelId if a previously chosen concrete model goes offline or pruned
  React.useEffect(() => {
    if (
      !selectedModelId ||
      isVirtualRouterModel(selectedModelId) ||
      selectedModelId.startsWith(COMBO_MODEL_PREFIX)
    ) {
      return;
    }
    const isOfflineModel = directory.models.some(
      (m) =>
        m.model.id === selectedModelId && (m.liveAvailable === false || m.healthState === 'pruned'),
    );
    if (isOfflineModel) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setModifiers(resetNeverStopOnModelSwitch);
        setSelectedModelId(DEFAULT_CHAT_MODEL);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [directory.models, selectedModelId]);

  const handleMessagesScroll = React.useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const following = distanceFromBottom <= 80;
    isNearBottomRef.current = following;
    setIsFollowing((prev) => (prev === following ? prev : following));
  }, []);

  const jumpToLatest = React.useCallback(() => {
    const el = messagesScrollRef.current;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = false;
    setIsFollowing(true);
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [reduceMotion]);

  // Guard #main-content scrollTop at 0 on mount so prior scrollable routes never clip /chat header
  React.useEffect(() => {
    const mainEl = document.getElementById('main-content');
    if (mainEl && mainEl.scrollTop !== 0) {
      mainEl.scrollTop = 0;
    }
    if (
      messagesScrollRef.current &&
      messagesScrollRef.current.scrollTop !== 0 &&
      messages.length === 0
    ) {
      messagesScrollRef.current.scrollTop = 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll ONLY messagesScrollRef (never ancestor <main>) when following or on fresh turn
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
      queueMicrotask(() => setIsFollowing(true));
      return;
    }
    if (forceScrollToBottomRef.current || isNearBottomRef.current) {
      forceScrollToBottomRef.current = false;
      isNearBottomRef.current = true;
      queueMicrotask(() => setIsFollowing(true));
      el.scrollTo({
        top: el.scrollHeight,
        behavior: isStreaming || reduceMotion ? 'auto' : 'smooth',
      });
    }
  }, [messages, isStreaming, reduceMotion]);

  // Abort active stream and revoke any pending composer preview ObjectURL on unmount
  React.useEffect(() => {
    return () => {
      if (streamRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      activeThreadIdRef.current = null;
      if (attachmentRef.current?.previewUrl) {
        URL.revokeObjectURL(attachmentRef.current.previewUrl);
      }
    };
  }, []);

  const liveWiresealModels = React.useMemo(
    () => liveModels.map(withModelRouteHealth),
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
    [effectiveQuotaSnapshot, liveModels, modifiers.zdr, quotaNowMs, userCombos, virtualRouters],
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
    [liveModels, modelSearch, pickerQuotaMaps, pickerScope, userCombos, virtualRouters],
  );

  // A cooldown tick can recreate and reorder the visible list while a user navigates it.
  const highlightedPickerIdx = Math.max(0, pickerNavIds.indexOf(highlightedPickerId ?? pickerModelId));

  React.useEffect(() => {
    if (!modelPickerOpen) return;
    const listEl = modelListRef.current;
    if (!listEl) return;
    const el = listEl.querySelector<HTMLElement>(`[data-model-index="${highlightedPickerIdx}"]`);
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
    const suffix = selectedModelId.slice(pickerModelId.length);
    const router = virtualRouters.find((r) => r.id === pickerModelId);
    if (router) return router.name + suffix;
    if (pickerModelId.startsWith(COMBO_MODEL_PREFIX)) {
      const slug = pickerModelId.slice(COMBO_MODEL_PREFIX.length);
      const combo = userCombos.find((c) => c.slug === slug);
      return combo ? `${combo.name} (${selectedModelId})` : selectedModelId;
    }
    const found = directory.models.find((m) => m.model.id === pickerModelId);
    return found ? found.model.name + suffix : selectedModelId;
  }, [directory.models, pickerModelId, selectedModelId, userCombos, virtualRouters]);

  const isVirtualRouter = isVirtualRouterModel(selectedModelId);
  const activeModelQuota = pickerQuotaMaps.modelMap.get(pickerModelId);

  const activeModelQuotaState = React.useMemo<QuotaState>(() => {
    if (activeModelQuota) return activeModelQuota.state;
    const router = pickerQuotaMaps.routerMap.get(pickerModelId) ?? pickerQuotaMaps.comboMap.get(pickerModelId);
    if (router) return router.state;
    if (isVirtualRouterModel(pickerModelId)) {
      return computeVirtualRouterQuotaStatus(
        pickerModelId, liveWiresealModels, effectiveQuotaSnapshot,
        { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
      ).state;
    }
    return 'needs-setup';
  }, [activeModelQuota, effectiveQuotaSnapshot, liveWiresealModels, modifiers.zdr, pickerModelId, pickerQuotaMaps, quotaNowMs]);

  const activeModelCooldownLabel = React.useMemo(() => {
    if (activeModelQuota?.state !== 'cooldown' || !activeModelQuota.shortestCooldownSeconds) return null;
    const coolingRoute = activeModelQuota.routes.find((r) => r.state === 'cooldown');
    const provName = coolingRoute ? formatProviderShort(coolingRoute.provider) : '';
    return `${provName ? provName + ' ' : ''}429 · ${activeModelQuota.shortestCooldownSeconds}s`;
  }, [activeModelQuota]);

  function handleToggleModifier(key: keyof ChatModifierFlags) {
    if ((key === 'zdr' && lockedZdr) || (key === 'redact' && lockedRedact)) return;
    if (key === 'online' && !modifiers.online && modifiers.zdr) {
      setZdrOnlineNotice('online');
      return;
    }
    const disablingOnline = key === 'zdr' && !modifiers.zdr && modifiers.online;
    setZdrOnlineNotice(disablingOnline ? 'zdr' : null);
    if (modifiers[key] && selection.some((part) => part.modifiers[key])) {
      setSelectedModelId((prev) => removeLinkedOption(prev, key));
    }
    setModifiers((prev) => ({
      ...prev,
      [key]: !modifiers[key],
      ...(disablingOnline ? { online: false } : {}),
    }));
  }

  function handleOpenMintKeyModal() {
    setKeyError(null);
    setKeyPopoverOpen(false);
    let requestedModelId = buildChatModelSlug(selectedModelId, modifiers);
    // Chat sends these flags as headers. The key test carries them in the slug.
    for (const key of ['zdr', 'redact', 'compact', 'online', 'cache'] as const) {
      if (modifiers[key] && !selection.some(part => part.modifiers[key])) requestedModelId += ':' + key;
    }
    openKeyModal(isVirtualRouterModel(selectedModelId) ? undefined : selectedModelId, {
      requireZdr: modifiers.zdr,
      requestedModelId,
    });
  }

  const switchPickerScope = React.useCallback((nextScope: 'usable' | 'all') => {
    setHighlightedPickerId(null);
    setPickerScope(nextScope);
    modelSearchRef.current?.focus();
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        modelSearchRef.current?.focus();
      });
    }
  }, []);

  function selectModelFromPicker(modelId: string) {
    if (modelId !== pickerModelId) {
      setModifiers((prev) => ({
        ...resetNeverStopOnModelSwitch(prev),
        zdr: modifiers.zdr,
        redact: modifiers.redact,
        online: modifiers.zdr ? false : prev.online,
      }));
      setSelectedModelId(modelId);
    }
    setModelPickerOpen(false);
  }

  function handleModelSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (pickerNavIds.length > 0) {
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setHighlightedPickerId((prev) => {
          const index = Math.max(0, pickerNavIds.indexOf(prev ?? pickerModelId));
          return pickerNavIds[(index + direction + pickerNavIds.length) % pickerNavIds.length]!;
        });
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

  function ownsHistory() {
    return (
      generation === loadGenerationRef.current &&
      activeThreadId === activeThreadIdRef.current &&
      loadedThreadId === activeThreadId
    );
  }

  function setAttachment(next: PendingImageAttachment | null) {
    // Image decoding can outlive the draft that started it, even on New Chat → New Chat.
    if (generation !== loadGenerationRef.current) {
      if (next?.previewUrl) URL.revokeObjectURL(next.previewUrl);
      return;
    }
    attachmentRef.current = next;
    setPendingAttachment(next);
  }

  function resetThread(threadId: string | null) {
    abortRef.current?.abort();
    abortRef.current = null;
    retryingRef.current = false;
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    // Retrying a failed read of this same conversation keeps its draft.
    if (threadId === null || threadId !== activeThreadIdRef.current) {
      setInput('');
      setZdrOnlineNotice(null);
      if (attachmentRef.current?.previewUrl) URL.revokeObjectURL(attachmentRef.current.previewUrl);
      attachmentRef.current = null;
      setPendingAttachment(null);
    }

    const nextGeneration = ++loadGenerationRef.current;
    activeThreadIdRef.current = threadId;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = threadId !== null;
    setActiveThreadId(threadId);
    setHistory({ loadedThreadId: null, generation: nextGeneration, messages: [] });
    return nextGeneration;
  }

  function handleNewChat() {
    resetThread(null);
  }

  async function handleSelectThread(threadId: string) {
    if (activeThreadIdRef.current === threadId && !loadFailed) return;
    const nextGeneration = resetThread(threadId);
    setModifiers(resetNeverStopOnModelSwitch);
    const matched = threads.find((th) => th.id === threadId);
    if (matched?.modelId) setSelectedModelId(matched.modelId);

    const loaded = await listMessages(threadId).catch(() => null);
    if (activeThreadIdRef.current !== threadId || loadGenerationRef.current !== nextGeneration)
      return;
    setHistory({
      loadedThreadId: loaded ? threadId : null,
      generation: nextGeneration,
      messages: loaded ?? [],
      loadFailed: loaded === null,
    });
  }

  async function handleDeleteThread(threadId: string) {
    setThreads((prev) => prev.filter((th) => th.id !== threadId));
    if (activeThreadIdRef.current === threadId) handleNewChat();
    await deleteThread(threadId);
  }

  async function handleClearAllThreads() {
    handleNewChat();
    setThreads([]);
    await clearAllChatData();
  }

  const handleInspectReceipt = React.useCallback(
    async (modelId: string, receiptId: string) => {
      const receipt = await fetchReceiptWithRetry(receiptId);
      openProofForModel(modelId, receipt ?? undefined, receiptId);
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
  }) {
    if (abortRef.current || !ownsHistory() || options.existingThreadId !== activeThreadId) return;
    const trimmedPrompt = options.promptText.trim();
    if (!trimmedPrompt && !options.pendingImage) return;

    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }
    const effectiveModifiers = options.modifiersOverride ?? modifiers;
    const effectiveModelId = effectiveModifiers.zdr && linkedOnline
      ? removeLinkedOption(selectedModelId, 'online') : selectedModelId;

    const now = Date.now();
    const isNewThread = !options.existingThreadId;
    const threadId = options.existingThreadId ?? createChatId('thr');
    const existingThread = threads.find((th) => th.id === threadId);
    const thread: ChatThread = {
      id: threadId,
      title:
        existingThread?.title ??
        deriveThreadTitle(trimmedPrompt || options.pendingImage?.name || 'Image'),
      createdAt: existingThread?.createdAt ?? now,
      modelId: effectiveModelId,
      updatedAt: now,
    };
    const image = options.skipSavingUserMessage ? null : options.pendingImage;
    let userAttachment: ChatAttachment | undefined;
    let userAttachmentRefs: ChatMessageAttachmentRef[] | undefined;
    if (image) {
      const { mimeType, name, width, height, blob, mode } = image;
      const ref = { id: createChatId('att'), mimeType, name, width, height };
      userAttachment = { ...ref, threadId, blob, createdAt: now };
      userAttachmentRefs = [{ ...ref, kind: mode === 'ocr' ? 'user-ocr' : 'user-vision' }];
    }
    const userMsg: ChatMessage | null = options.skipSavingUserMessage
      ? null
      : {
          id: createChatId('msg'),
          threadId,
          role: 'user',
          content: trimmedPrompt,
          attachments: userAttachmentRefs,
          createdAt: now,
        };
    const conversationHistory = userMsg
      ? [...options.priorMessages, userMsg]
      : options.priorMessages;

    const assistantMsgId = createChatId('msg');
    const isImagineCmd = /^\/imagine\s+([\s\S]+)$/i.exec(trimmedPrompt);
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

    // Claim the turn before the first storage await. Stop and thread changes
    // must also work while the placeholder is being committed.
    const controller = new AbortController();
    abortRef.current = controller;
    activeThreadIdRef.current = threadId;
    isNearBottomRef.current = true;
    forceScrollToBottomRef.current = true;
    setZdrOnlineNotice(null);
    setHistory({
      loadedThreadId: threadId,
      generation,
      messages: [...conversationHistory, initialAssistantMsg],
    });
    setStreamingMessageId(assistantMsgId);

    // Keep an immutable snapshot for each render and for interrupted turns,
    // independent of React batching or navigation to another thread.
    let assistant = initialAssistantMsg;
    let thinkingStartedAtMs: number | null = null;
    let thinkingEndedAtMs: number | null = null;
    const commitAssistantMessage = (next: ChatMessage) => {
      if (activeThreadIdRef.current !== threadId || loadGenerationRef.current !== generation)
        return;
      setHistory((prev) => ({
        ...prev,
        messages: prev.messages.map((m) => (m.id === assistantMsgId ? next : m)),
      }));
    };
    const updateAssistantMessage = (next: ChatMessage, immediate = false) => {
      assistant = next;
      if (
        immediate ||
        typeof window === 'undefined' ||
        typeof window.requestAnimationFrame !== 'function'
      ) {
        if (streamRafRef.current !== null && typeof window !== 'undefined') {
          window.cancelAnimationFrame(streamRafRef.current);
          streamRafRef.current = null;
        }
        commitAssistantMessage(next);
        return;
      }
      if (streamRafRef.current !== null) return;
      streamRafRef.current = window.requestAnimationFrame(() => {
        streamRafRef.current = null;
        commitAssistantMessage(assistant);
      });
    };

    try {
      // Queue all writes before yielding, so a later clear/delete runs after them.
      void putThread(thread);
      if (userAttachment) void putAttachment(userAttachment);
      if (userMsg) void putMessage(userMsg);
      setThreads((prev) => [thread, ...prev.filter((th) => th.id !== threadId)]);
      await putMessage(initialAssistantMsg);
      if (abortRef.current !== controller) return;

      if (isNewThread) {
        setActiveThreadId(threadId);
      }
      controller.signal.throwIfAborted();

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

        controller.signal.throwIfAborted();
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
        assistant = {
          ...initialAssistantMsg,
          content: imgRes.revisedPrompt ? imgRes.revisedPrompt : '',
          ...(generatedAttachments ? { attachments: generatedAttachments } : {}),
          receiptMeta: imgRes.meta,
          ...(imgRes.error ? { error: imgRes.error } : {}),
          ...(imgRes.errorContext ? { errorContext: imgRes.errorContext } : {}),
        };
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

        controller.signal.throwIfAborted();
        if (ocrRes.errorContext) {
          recordExhaustedErrorCooldowns(ocrRes.errorContext);
        }
        assistant = {
          ...initialAssistantMsg,
          content: ocrRes.text,
          receiptMeta: ocrRes.meta,
          ...(ocrRes.error ? { error: ocrRes.error } : {}),
          ...(ocrRes.errorContext ? { errorContext: ocrRes.errorContext } : {}),
        };
        return;
      }

      // Branch 3: Direct browser streaming chat -> POST /v1/chat/completions
      const wireMessages: ChatRequestMessage[] = [];
      const historySlice = conversationHistory.slice(-CHAT_CONTEXT_LIMIT);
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
          updateAssistantMessage({
            ...assistant,
            receiptMeta: meta,
            ...(citations.length > 0 ? { citations } : {}),
          });
        },
        onReasoningDelta: (delta) => {
          thinkingStartedAtMs ??= performance.now();
          if (abortRef.current === controller) setThinkingActiveId(assistantMsgId);
          updateAssistantMessage({ ...assistant, reasoning: (assistant.reasoning ?? '') + delta });
        },
        onContentDelta: (delta) => {
          if (thinkingStartedAtMs !== null) thinkingEndedAtMs ??= performance.now();
          if (abortRef.current === controller) setThinkingActiveId(null);
          updateAssistantMessage({ ...assistant, content: assistant.content + delta });
        },
        onReceiptTrailer: (_, meta) => {
          assistant = { ...assistant, receiptMeta: meta };
        },
      });

      if (result.errorContext) {
        recordExhaustedErrorCooldowns(result.errorContext);
      }

      assistant = {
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
    } catch (err) {
      if (thinkingStartedAtMs !== null) {
        assistant = {
          ...assistant,
          thinkingDurationMs: Math.max(
            100,
            Math.round((thinkingEndedAtMs ?? performance.now()) - thinkingStartedAtMs),
          ),
        };
      }
      if (!controller.signal.aborted) {
        const error =
          err instanceof Error && !(err instanceof TypeError) && err.name !== 'AbortError'
            ? err.message
            : CHAT_STREAM_INTERRUPTED;
        assistant = { ...assistant, error: error || CHAT_STREAM_INTERRUPTED };
      }
    } finally {
      const emptyStop =
        controller.signal.aborted &&
        !assistant.content.trim() &&
        !assistant.reasoning?.trim() &&
        !assistant.attachments?.length;
      if (emptyStop) {
        if (streamRafRef.current !== null && typeof window !== 'undefined') {
          window.cancelAnimationFrame(streamRafRef.current);
          streamRafRef.current = null;
        }
        if (activeThreadIdRef.current === threadId && loadGenerationRef.current === generation) {
          setHistory((prev) => ({
            ...prev,
            messages: prev.messages.filter((m) => m.id !== assistantMsgId),
          }));
        }
      } else {
        updateAssistantMessage(assistant, true);
      }

      // Release the composer independently of the final IndexedDB transaction.
      const current = abortRef.current === controller;
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreamingMessageId(null);
        setThinkingActiveId(null);
      }
      invalidateAccountQuotas();
      if (current) refreshTelemetry();
      if (current || (await getThread(threadId))) {
        if (emptyStop) await deleteMessage(assistantMsgId);
        else await putMessage(assistant);
      }
    }
  }

  function handleSubmit() {
    if (abortRef.current || retryingRef.current || !ownsHistory()) return;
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

  async function handleRegenerate(assistantMsgIndex: number) {
    if (retryingRef.current || isStreaming || !activeThreadId || !ownsHistory()) return;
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
      if (!ownsHistory()) return;
      if (!reconstructed.ok) {
        setKeyError(t.chat.regenerateAttachmentMissing);
        return;
      }
      if (!precedingUser.content.trim() && !reconstructed.pendingImage) {
        return;
      }

      setKeyError(null);
      await deleteMessage(targetAssistant.id);
      if (!ownsHistory()) return;
      const trimmedHistory = messages.slice(0, assistantMsgIndex);

      await runTurn({
        promptText: precedingUser.content,
        pendingImage: reconstructed.pendingImage,
        existingThreadId: activeThreadId,
        priorMessages: trimmedHistory,
        skipSavingUserMessage: true,
      });
    } finally {
      if (generation === loadGenerationRef.current) retryingRef.current = false;
    }
  }

  async function handleRetryWithNeverStop(assistantMsgIndex: number) {
    if (retryingRef.current || isStreaming || !activeThreadId || !ownsHistory()) return;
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
      if (!ownsHistory()) return;
      if (!reconstructed.ok) {
        setKeyError(t.chat.regenerateAttachmentMissing);
        return;
      }
      if (!precedingUser.content.trim() && !reconstructed.pendingImage) {
        return;
      }

      const nextModifiers: ChatModifierFlags = { ...modifiers, neverStop: true };
      setKeyError(null);
      setModifiers((prev) => ({ ...prev, neverStop: true }));
      await deleteMessage(targetAssistant.id);
      if (!ownsHistory()) return;
      const trimmedHistory = messages.slice(0, assistantMsgIndex);

      await runTurn({
        promptText: precedingUser.content,
        pendingImage: reconstructed.pendingImage,
        existingThreadId: activeThreadId,
        priorMessages: trimmedHistory,
        skipSavingUserMessage: true,
        modifiersOverride: nextModifiers,
      });
    } finally {
      if (generation === loadGenerationRef.current) retryingRef.current = false;
    }
  }

  const regenerateRef = React.useRef<(idx: number) => Promise<void>>(handleRegenerate);
  const retryNeverStopRef = React.useRef<(idx: number) => Promise<void>>(handleRetryWithNeverStop);
  React.useEffect(() => {
    regenerateRef.current = handleRegenerate;
    retryNeverStopRef.current = handleRetryWithNeverStop;
  });
  const lastAssistantIdx = messages.length - 1;
  const handleRegenerateLast = React.useCallback(() => {
    void regenerateRef.current(lastAssistantIdx);
  }, [lastAssistantIdx]);
  const handleRetryNeverStopLast = React.useCallback(() => {
    void retryNeverStopRef.current(lastAssistantIdx);
  }, [lastAssistantIdx]);

  function handleStarterPrompt(prompt: string, enableOnline = false) {
    if (abortRef.current || retryingRef.current || !ownsHistory()) return;
    if (enableOnline && modifiers.zdr) {
      setInput(prompt);
      setZdrOnlineNotice('online');
      return;
    }
    const nextModifiers: ChatModifierFlags | undefined = enableOnline
      ? { ...modifiers, online: true }
      : undefined;
    if (nextModifiers) {
      setModifiers((prev) => ({ ...prev, online: true }));
      setZdrOnlineNotice(null);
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
      ...(nextModifiers ? { modifiersOverride: nextModifiers } : {}),
    });
  }

  const starters = [
    { icon: Code2, text: t.chat.starterCode, online: false },
    { icon: Sparkles, text: t.chat.starterReason, online: false },
    { icon: Globe, text: t.chat.starterOnline, online: true },
    { icon: ImageIcon, text: t.chat.starterImagine, online: false },
  ] as const;

  if (switchingAccount) return <div aria-busy="true" className="flex-1" />;

  if (sessionLooksSynthetic) {
    if (syntheticCheck?.userId !== sessionUserId) {
      return <div aria-busy="true" className="flex-1" />;
    }
    if (syntheticCheck.synthetic) {
      return (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center overflow-y-auto px-4 py-10">
          <LegacyEmailGate returnTo="/account" />
        </div>
      );
    }
  }

  return (
    <MotionConfig reducedMotion="user">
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
              <PanelLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
            </button>

            {/* Mobile rail drawer trigger */}
            <button
              type="button"
              onClick={() => setRailMobileOpen(true)}
              aria-label={t.chat.threads}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground lg:hidden instrument-press"
            >
              <PanelLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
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
                  setKeyPopoverOpen(false);
                  setModelPickerOpen((prev) => !prev);
                }}
                onKeyDown={(e) => {
                  if (!modelPickerOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                    e.preventDefault();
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
                      activeModelQuotaState === 'ready'
                        ? 'bg-verified'
                        : activeModelQuotaState === 'low' || activeModelQuotaState === 'cooldown'
                          ? 'bg-degraded'
                          : activeModelQuotaState === 'exhausted'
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

              <FloatingPanel
                open={modelPickerOpen}
                anchor={modelPickerRef}
                panel={modelPickerDialogRef}
                role="dialog"
                aria-label={t.chat.modelPicker}
                className="flex flex-col w-[380px]"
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
                    onChange={(e) => {
                      setHighlightedPickerId(null);
                      setModelSearch(e.target.value);
                    }}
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
                        'relative isolate inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md px-2 font-medium transition-colors instrument-press',
                        pickerScope === 'usable'
                          ? 'border border-transparent text-foreground'
                          : 'border border-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {pickerScope === 'usable' && (
                        <motion.span
                          aria-hidden="true"
                          layoutId="chat-picker-scope"
                          transition={SPRING_CONTROL}
                          className="absolute -inset-px -z-10 rounded-md border border-border-strong bg-surface-hover shadow-2xs"
                        />
                      )}{' '}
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
                        'relative isolate inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md px-2 font-medium transition-colors instrument-press',
                        pickerScope === 'all'
                          ? 'border border-transparent text-foreground'
                          : 'border border-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {pickerScope === 'all' && (
                        <motion.span
                          aria-hidden="true"
                          layoutId="chat-picker-scope"
                          transition={SPRING_CONTROL}
                          className="absolute -inset-px -z-10 rounded-md border border-border-strong bg-surface-hover shadow-2xs"
                        />
                      )}{' '}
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
                  className="relative min-h-0 max-h-80 overflow-y-auto py-1.5 text-xs"
                >
                  <div id={MODEL_LISTBOX_ID} role="listbox" aria-label={t.chat.modelPicker}>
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
                          const active = pickerModelId === router.id;
                          const highlighted = highlightedPickerIdx === flatIdx;
                          const routerQuota =
                            pickerQuotaMaps.routerMap.get(router.id) ??
                            computeVirtualRouterQuotaStatus(
                              router.id,
                              liveWiresealModels,
                              effectiveQuotaSnapshot,
                              { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
                            );
                          const routerNumericAlert =
                            routerQuota.state === 'cooldown'
                              ? `429 · ${Math.max(1, routerQuota.shortestCooldownSeconds ?? 1)}s`
                              : routerQuota.state === 'exhausted'
                                ? `0/${routerQuota.totalCandidateModels}`
                                : routerQuota.state === 'low'
                                  ? `${routerQuota.readyModelCount}/${routerQuota.totalCandidateModels}`
                                  : null;
                          const routerLockTitle =
                            routerQuota.state === 'needs-setup'
                              ? routerQuota.zdrBlocked
                                ? t.chat.quotaNoZdr
                                : routerQuota.allOffline
                                  ? t.chat.quotaOffline
                                  : routerQuota.missingProviders[0]
                                    ? formatMessage(t.chat.quotaNeedsSetup, {
                                        provider: formatProviderShort(
                                          routerQuota.missingProviders[0],
                                        ),
                                      })
                                    : t.chat.notConnected
                              : undefined;
                          return (
                            <button
                              key={router.id}
                              id={`chat-model-opt-${flatIdx}`}
                              data-model-index={flatIdx}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={active}
                              onMouseEnter={() => setHighlightedPickerId(pickerFlatIds[flatIdx]!)}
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
                                <div
                                  dir="ltr"
                                  className="truncate font-mono text-[11.5px] font-medium text-foreground"
                                >
                                  {router.name}
                                </div>
                                <div
                                  dir="auto"
                                  className="truncate text-[10.5px] text-muted-foreground"
                                >
                                  {router.desc}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {routerNumericAlert && (
                                  <span
                                    dir="ltr"
                                    className={cn(
                                      'font-mono text-[10px] tabular-nums',
                                      routerQuota.state === 'exhausted'
                                        ? 'text-failed'
                                        : 'text-degraded',
                                    )}
                                  >
                                    {routerNumericAlert}
                                  </span>
                                )}
                                {routerLockTitle && (
                                  <span
                                    title={routerLockTitle}
                                    className="inline-flex items-center text-muted-foreground"
                                  >
                                    <Lock className="size-3" aria-hidden="true" />
                                    <span className="sr-only"> — {routerLockTitle}</span>
                                  </span>
                                )}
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
                          const active = pickerModelId === comboId;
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
                              onMouseEnter={() => setHighlightedPickerId(pickerFlatIds[flatIdx]!)}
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
                                <div
                                  dir="auto"
                                  className="truncate text-xs font-medium text-foreground"
                                >
                                  {combo.name}
                                </div>
                                <div
                                  dir="ltr"
                                  className="truncate font-mono text-[10.5px] text-muted-foreground"
                                >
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
                          const active = pickerModelId === entry.model.id;
                          const highlighted = highlightedPickerIdx === flatIdx;
                          const rowQuota =
                            pickerQuotaMaps.modelMap.get(entry.model.id) ??
                            computeModelQuotaStatus(
                              withModelRouteHealth(entry),
                              effectiveQuotaSnapshot,
                              { zdrOnly: modifiers.zdr, nowMs: quotaNowMs },
                            );
                          const numericAlert =
                            rowQuota.state === 'cooldown'
                              ? `429 · ${Math.max(1, rowQuota.shortestCooldownSeconds ?? 1)}s`
                              : rowQuota.state === 'exhausted'
                                ? rowQuota.limit !== null
                                  ? `0/${rowQuota.limit}`
                                  : '0'
                                : rowQuota.state === 'low' && rowQuota.remaining !== null
                                  ? rowQuota.limit !== null
                                    ? `${rowQuota.remaining}/${rowQuota.limit}`
                                    : String(rowQuota.remaining)
                                  : null;
                          const lockTitle =
                            rowQuota.state === 'needs-setup'
                              ? rowQuota.zdrBlocked
                                ? t.chat.quotaNoZdr
                                : rowQuota.allOffline
                                  ? t.chat.quotaOffline
                                  : rowQuota.missingProviders[0]
                                    ? formatMessage(t.chat.quotaNeedsSetup, {
                                        provider: formatProviderShort(rowQuota.missingProviders[0]),
                                      })
                                    : t.chat.notConnected
                              : undefined;
                          return (
                            <button
                              key={entry.model.id}
                              id={`chat-model-opt-${flatIdx}`}
                              data-model-index={flatIdx}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={active}
                              onMouseEnter={() => setHighlightedPickerId(pickerFlatIds[flatIdx]!)}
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
                              <span
                                dir="ltr"
                                className="min-w-0 truncate text-xs font-medium text-foreground"
                              >
                                {entry.model.name}
                              </span>
                              <div className="flex shrink-0 items-center gap-2">
                                {numericAlert && (
                                  <span
                                    dir="ltr"
                                    className={cn(
                                      'font-mono text-[10px] tabular-nums',
                                      rowQuota.state === 'exhausted'
                                        ? 'text-failed'
                                        : 'text-degraded',
                                    )}
                                  >
                                    {numericAlert}
                                  </span>
                                )}
                                <span
                                  dir="ltr"
                                  className="font-mono text-[10.5px] text-muted-foreground tabular-nums"
                                >
                                  {formatContextLength(entry.model.contextLength)}
                                </span>
                                {lockTitle && (
                                  <span
                                    title={lockTitle}
                                    className="inline-flex items-center text-muted-foreground"
                                  >
                                    <Lock className="size-3" aria-hidden="true" />
                                    <span className="sr-only"> — {lockTitle}</span>
                                  </span>
                                )}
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
                            className="inline-flex h-6 cursor-pointer items-center rounded-md border border-border-strong bg-surface px-2 font-medium text-foreground hover:bg-surface-hover instrument-press"
                          >
                            {t.chat.pickerAll} ({liveModels.length})
                          </button>
                          <Link
                            href={localizePath(`/keys?tab=sources&model=${encodeURIComponent(selectedModelId)}${modifiers.zdr ? '&zdr=1' : ''}`, locale)}
                            rel="nofollow"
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
                        onMouseEnter={() => setHighlightedPickerId(SHOW_LOCKED_SENTINEL)}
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
              </FloatingPanel>
            </div>
          </div>

          {/* Right: Single Compact API Key Button */}
          <div ref={keyPopoverRef} className="relative flex shrink-0 items-center">
            <button
              type="button"
              aria-expanded={keyPopoverOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setModelPickerOpen(false);
                setKeyPopoverOpen((prev) => !prev);
              }}
              className={cn(
                'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors instrument-press',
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
                <span
                  dir="ltr"
                  className="max-w-[84px] truncate font-mono text-[11px] sm:max-w-none"
                >
                  {truncateMiddle(effectiveApiKey, 9, 4)}
                </span>
              ) : (
                <span className="max-w-[76px] truncate sm:max-w-none">{t.chat.keyNeeded}</span>
              )}
            </button>

            <FloatingPanel
              open={keyPopoverOpen}
              anchor={keyPopoverRef}
              panel={keyPopoverDialogRef}
              align="end"
              role="dialog"
              aria-modal="true"
              aria-label={t.chat.keyNeeded}
              className="w-[340px] space-y-3 p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{t.chat.keyNeeded}</span>
                <button
                  type="button"
                  onClick={() => setKeyPopoverOpen(false)}
                  aria-label={t.common.close}
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground instrument-press"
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
                  keyEdited.current = true;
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

                {localApiKey && (
                  <button
                    type="button"
                    onClick={() => {
                      keyEdited.current = true;
                      setLocalApiKey('');
                      setLastMintedKey(null);
                      setKeyError(null);
                    }}
                    className="cursor-pointer font-medium text-muted-foreground hover:text-failed instrument-press"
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
            </FloatingPanel>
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
                  className="cursor-pointer rounded-md border border-border-strong px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-surface-hover instrument-press"
                >
                  {t.chat.keyNeeded}
                </button>
              )}
              {keyError && (
                <button
                  type="button"
                  onClick={() => setKeyError(null)}
                  aria-label={t.common.close}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground instrument-press"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Scrollable Conversation Area */}
        <div className="relative min-h-0 flex-1">
          <div
            data-conversation-viewport=""
            ref={messagesScrollRef}
            onScroll={handleMessagesScroll}
            className={cn(
              'flex h-full flex-col overflow-y-auto [&>*]:shrink-0',
              !loadingHistory && messages.length === 0 && 'chat-stage-silk',
            )}
          >
            {loadingHistory ? (
              <div role="status" className="p-6 text-center text-xs text-muted-foreground">
                {loadFailed ? (
                  <button
                    type="button"
                    className="underline instrument-press"
                    onClick={() => void handleSelectThread(activeThreadId)}
                  >
                    {onboardingCopy.retryHistory}
                  </button>
                ) : (
                  t.common.loading
                )}
              </div>
            ) : messages.length === 0 ? (
              <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-center gap-5 px-4 pb-16 pt-6 sm:px-6">
                <div className="flex flex-col items-center text-center">
                  <div className="inline-flex items-center gap-2.5 text-foreground">
                    <WiresealLogo size={20} />
                    <h1 className="text-xl font-semibold tracking-[-0.028em] sm:text-2xl">
                      {t.chat.title}
                    </h1>
                  </div>
                  <p className="sr-only">
                    {formatChatSubtitle(t.chat.subtitle, liveModelCount, locale)}
                  </p>
                </div>

                {zdrOnlineNotice === 'online' && (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-degraded"
                  >
                    <span>{t.chat.zdrOnlineConflict}</span>
                    {modifiers.zdr && !lockedZdr && (
                      <button
                        type="button"
                        className="cursor-pointer font-medium underline instrument-press"
                        onClick={() => {
                          setModifiers((prev) => ({ ...prev, zdr: false, online: true }));
                          setZdrOnlineNotice(null);
                        }}
                      >
                        {t.getKeyModal.zdrRelaxBtn}
                      </button>
                    )}
                  </div>
                )}

                <ChatComposer
                  key={generation}
                  centered
                  disabled={loadingHistory || restoringKey}
                  value={input}
                  history={messages.slice(1 - CHAT_CONTEXT_LIMIT)}
                  onChange={setInput}
                  modifiers={modifiers}
                  lockedModifiers={{ zdr: lockedZdr, redact: lockedRedact }}
                  onToggleModifier={handleToggleModifier}
                  isVirtualRouter={isVirtualRouter}
                  zdrOnlineNotice={zdrOnlineNotice === 'zdr'}
                  activeModelCooldownLabel={activeModelCooldownLabel}
                  attachment={attachment}
                  onAttachmentChange={setAttachment}
                  isStreaming={isStreaming}
                  onSubmit={handleSubmit}
                  onStop={handleStopStream}
                />

                {/* 4 Quiet Single-Row Hairline Starter Chips */}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5 lg:-mx-10">
                  {starters.map((item, idx) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={restoringKey}
                        onClick={() => handleStarterPrompt(item.text, item.online)}
                        className="group inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-3 text-xs text-muted-foreground transition-colors enabled:hover:border-border-strong enabled:hover:bg-surface-hover enabled:hover:text-foreground disabled:cursor-wait disabled:text-muted-foreground instrument-press"
                      >
                        <Icon
                          className="size-3.5 shrink-0 text-muted-foreground/75 transition-colors group-hover:text-verified"
                          aria-hidden="true"
                        />
                        <span dir="auto" className="truncate">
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
                    onInspectReceipt={handleInspectReceipt}
                    onRegenerate={
                      msg.role === 'assistant' && !isStreaming && idx === messages.length - 1
                        ? handleRegenerateLast
                        : undefined
                    }
                    onRetryWithNeverStop={
                      msg.role === 'assistant' &&
                      Boolean(msg.error) &&
                      !isStreaming &&
                      idx === messages.length - 1 &&
                      !isVirtualRouterModel(msg.modelId ?? selectedModelId)
                        ? handleRetryNeverStopLast
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
            <AnimatePresence initial={false}>
              {messages.length > 0 && !isFollowing && (
                <motion.div
                  key="jump-to-latest"
                  initial={
                    reduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, transform: 'translateY(10px) scale(0.96)' }
                  }
                  animate={{
                    opacity: 1,
                    transform: 'translateY(0px) scale(1)',
                    transition: reduceMotion ? { duration: 0.08 } : SPRING_CONTROL,
                  }}
                  exit={
                    reduceMotion
                      ? { opacity: 0, transition: { duration: 0.06 } }
                      : {
                          opacity: 0,
                          transform: 'translateY(8px) scale(0.96)',
                          transition: { duration: 0.14 },
                        }
                  }
                >
                  <button
                    type="button"
                    onClick={jumpToLatest}
                    className="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-surface-solid/95 px-3 text-xs font-medium text-foreground shadow-lg backdrop-blur-md hover:border-verified/55 hover:text-verified instrument-press"
                  >
                    <ArrowDown className="size-3.5 text-verified" aria-hidden="true" />
                    <span>{t.workspace.latest}</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Sticky Bottom Composer (active conversation or history loading) */}
        {(messages.length > 0 || loadingHistory) && (
          <>
            {zdrOnlineNotice === 'online' && (
              <div
                role="status"
                className="mx-auto flex w-full max-w-[760px] flex-wrap items-center gap-2 px-4 py-2 text-[11px] text-degraded sm:px-6"
              >
                <span>{t.chat.zdrOnlineConflict}</span>
                {modifiers.zdr && !lockedZdr && (
                  <button
                    type="button"
                    className="cursor-pointer font-medium underline instrument-press"
                    onClick={() => {
                      setModifiers((prev) => ({ ...prev, zdr: false, online: true }));
                      setZdrOnlineNotice(null);
                    }}
                  >
                    {t.getKeyModal.zdrRelaxBtn}
                  </button>
                )}
              </div>
            )}
            <ChatComposer
              key={generation}
              disabled={loadingHistory || restoringKey}
              value={input}
              history={messages.slice(1 - CHAT_CONTEXT_LIMIT)}
              onChange={setInput}
              modifiers={modifiers}
              lockedModifiers={{ zdr: lockedZdr, redact: lockedRedact }}
              onToggleModifier={handleToggleModifier}
              isVirtualRouter={isVirtualRouter}
              zdrOnlineNotice={zdrOnlineNotice === 'zdr'}
              activeModelCooldownLabel={activeModelCooldownLabel}
              attachment={attachment}
              onAttachmentChange={setAttachment}
              isStreaming={isStreaming}
              onSubmit={handleSubmit}
              onStop={handleStopStream}
            />
          </>
        )}
      </div>
    </div>
    </MotionConfig>
  );
}
