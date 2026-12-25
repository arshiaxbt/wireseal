'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Code2,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  PanelLeft,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  COMBO_MODEL_PREFIX,
  detectProviderFromKeyPrefix,
  type UserRoutingPreset,
} from '@wireseal/shared/models';
import { useSession } from '@/lib/auth-client';
import {
  clearAllChatData,
  createChatId,
  deleteMessage,
  deleteThread,
  listMessages,
  listThreads,
  putAttachment,
  putMessage,
  putThread,
  type ChatMessage,
  type ChatMessageAttachmentRef,
  type ChatThread,
} from '@/lib/chat-db';
import {
  DEFAULT_CHAT_MODIFIERS,
  generateWiresealImage,
  runWiresealOcr,
  streamWiresealChat,
  type ChatModifierFlags,
  type ChatRequestMessage,
} from '@/lib/chat-stream';
import { formatProviderShort } from '@/lib/catalog-utils';
import { useI18n } from '@/lib/i18n/context';
import { cn, formatContextLength, truncateMiddle } from '@/lib/utils';
import { useWireseal } from './app-providers';
import { WiresealLogo } from './wireseal-logo';
import { ChatComposer, type PendingImageAttachment } from './chat/chat-composer';
import { ChatThreadRail } from './chat/chat-thread-rail';
import { ChatTurn, fetchReceiptWithRetry } from './chat/chat-turn';

const SESSION_KEY_STORAGE = 'wireseal_chat_session_key';
const DEFAULT_CHAT_MODEL = 'wireseal/never-stop';

interface VirtualRouterOption {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
}

const VIRTUAL_ROUTERS: readonly VirtualRouterOption[] = [
  {
    id: 'wireseal/never-stop',
    name: 'wireseal/never-stop',
    desc: 'Auto-failover across flagship zero-card pools',
  },
  {
    id: 'wireseal/auto-code',
    name: 'wireseal/auto-code',
    desc: 'Best verified coding & debugging models',
  },
  {
    id: 'wireseal/reasoning',
    name: 'wireseal/reasoning',
    desc: 'Deep step-by-step reasoning models',
  },
  {
    id: 'wireseal/vision',
    name: 'wireseal/vision',
    desc: 'Multimodal image & screenshot analysis',
  },
];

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
  const { t } = useI18n();
  const { data: session } = useSession();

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
  const [modelSearch, setModelSearch] = React.useState('');
  const [userCombos, setUserCombos] = React.useState<UserRoutingPreset[]>([]);
  const modelPickerRef = React.useRef<HTMLDivElement | null>(null);
  const modelSearchRef = React.useRef<HTMLInputElement | null>(null);

  // API key pill state (RAM-only by default, optional tab-only sessionStorage)
  const [localApiKey, setLocalApiKey] = React.useState<string>('');
  const [rememberInTab, setRememberInTab] = React.useState(false);
  const [keyPopoverOpen, setKeyPopoverOpen] = React.useState(false);
  const [mintingKey, setMintingKey] = React.useState(false);
  const [mintKeyError, setMintKeyError] = React.useState<string | null>(null);
  const keyPopoverRef = React.useRef<HTMLDivElement | null>(null);

  // Composer & stream state
  const [input, setInput] = React.useState('');
  const [modifiers, setModifiers] = React.useState<ChatModifierFlags>(DEFAULT_CHAT_MODIFIERS);
  const [zdrOnlineNotice, setZdrOnlineNotice] = React.useState(false);
  const [attachment, setAttachment] = React.useState<PendingImageAttachment | null>(null);
  const [streamingMessageId, setStreamingMessageId] = React.useState<string | null>(null);
  const [thinkingActiveId, setThinkingActiveId] = React.useState<string | null>(null);
  const [firstVerifiedMessageId, setFirstVerifiedMessageId] = React.useState<string | null>(null);

  const abortRef = React.useRef<AbortController | null>(null);
  const scrollEndRef = React.useRef<HTMLDivElement | null>(null);

  const effectiveApiKey = (localApiKey || lastMintedKey || '').trim();
  const isProviderKeyMistake = isLikelyUpstreamProviderKey(effectiveApiKey);
  const isSignedIn = Boolean(session?.user?.id);
  const isStreaming = streamingMessageId !== null;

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
      }
    } catch {
      // Ignore storage access errors
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-adopt freshly minted key from GetKeyModal or /keys
  React.useEffect(() => {
    if (lastMintedKey && !localApiKey) {
      setLocalApiKey(lastMintedKey);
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

  // Load messages when active thread changes
  React.useEffect(() => {
    if (!activeThreadId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    void listMessages(activeThreadId).then((loaded) => {
      if (cancelled) return;
      setMessages(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  // Close popovers on outside click or Escape
  React.useEffect(() => {
    if (!modelPickerOpen && !keyPopoverOpen) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (modelPickerOpen && modelPickerRef.current && !modelPickerRef.current.contains(target)) {
        setModelPickerOpen(false);
      }
      if (keyPopoverOpen && keyPopoverRef.current && !keyPopoverRef.current.contains(target)) {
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

  React.useEffect(() => {
    if (modelPickerOpen) {
      window.requestAnimationFrame(() => modelSearchRef.current?.focus());
    } else {
      setModelSearch('');
    }
  }, [modelPickerOpen]);

  // Auto-scroll to latest message smoothly
  React.useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
  }, [messages.length, isStreaming]);

  // Abort active stream on unmount
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const filteredPicker = React.useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const routers = q
      ? VIRTUAL_ROUTERS.filter(
          (r) => r.id.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q),
        )
      : VIRTUAL_ROUTERS;
    const combos = q
      ? userCombos.filter(
          (c) => c.slug.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
        )
      : userCombos;
    const models = q
      ? directory.models.filter(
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
      : directory.models;
    return { routers, combos, models };
  }, [directory.models, modelSearch, userCombos]);

  const activeModelDisplayName = React.useMemo(() => {
    const router = VIRTUAL_ROUTERS.find((r) => r.id === selectedModelId);
    if (router) return router.name;
    if (selectedModelId.startsWith(COMBO_MODEL_PREFIX)) {
      const slug = selectedModelId.slice(COMBO_MODEL_PREFIX.length);
      const combo = userCombos.find((c) => c.slug === slug);
      return combo ? `${combo.name} (${selectedModelId})` : selectedModelId;
    }
    const found = directory.models.find((m) => m.model.id === selectedModelId);
    return found ? found.model.name : selectedModelId;
  }, [directory.models, selectedModelId, userCombos]);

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

  async function handleMintChatKey() {
    if (mintingKey) return;
    setMintingKey(true);
    setMintKeyError(null);
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name: 'Web Chat',
          rateLimitMax: 120,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        plaintextKey?: string;
        error?: string;
      };
      if (!res.ok || !data.plaintextKey) {
        setMintKeyError(data.error ?? 'Could not mint key. Try /keys.');
        return;
      }
      setLocalApiKey(data.plaintextKey);
      setLastMintedKey(data.plaintextKey);
      setKeyPopoverOpen(false);
    } catch {
      setMintKeyError('Network error while minting chat key.');
    } finally {
      setMintingKey(false);
    }
  }

  function handleNewChat() {
    abortRef.current?.abort();
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    setActiveThreadId(null);
    setMessages([]);
    setInput('');
  }

  async function handleSelectThread(threadId: string) {
    abortRef.current?.abort();
    setStreamingMessageId(null);
    setThinkingActiveId(null);
    setActiveThreadId(threadId);
    const matched = threads.find((th) => th.id === threadId);
    if (matched?.modelId) {
      setSelectedModelId(matched.modelId);
    }
  }

  async function handleDeleteThread(threadId: string) {
    await deleteThread(threadId);
    setThreads((prev) => prev.filter((th) => th.id !== threadId));
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
      setMessages([]);
    }
  }

  async function handleClearAllThreads() {
    abortRef.current?.abort();
    await clearAllChatData();
    setThreads([]);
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
  }) {
    const trimmedPrompt = options.promptText.trim();
    if (!trimmedPrompt && !options.pendingImage) return;

    if (!effectiveApiKey) {
      setKeyPopoverOpen(true);
      return;
    }

    const now = Date.now();
    let threadId = options.existingThreadId;
    if (!threadId) {
      threadId = createChatId('thr');
      const newThread: ChatThread = {
        id: threadId,
        title: deriveThreadTitle(trimmedPrompt || options.pendingImage?.name || 'Image'),
        modelId: selectedModelId,
        createdAt: now,
        updatedAt: now,
      };
      await putThread(newThread);
      setThreads((prev) => [newThread, ...prev]);
      setActiveThreadId(threadId);
    } else {
      const existing = threads.find((th) => th.id === threadId);
      if (existing) {
        const updated: ChatThread = { ...existing, modelId: selectedModelId, updatedAt: now };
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
      setMessages(conversationHistory);
    }

    // Create placeholder assistant turn
    const assistantMsgId = createChatId('msg');
    const isImagineCmd = /^\/imagine\s+(.+)/i.exec(trimmedPrompt);
    const isOcrTurn = options.pendingImage?.mode === 'ocr';
    const targetModelLabel = isImagineCmd
      ? 'wireseal/image'
      : isOcrTurn
        ? 'wireseal/ocr'
        : selectedModelId;

    const initialAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      threadId,
      role: 'assistant',
      content: '',
      modelId: targetModelLabel,
      createdAt: now + 1,
    };
    setMessages([...conversationHistory, initialAssistantMsg]);
    setStreamingMessageId(assistantMsgId);

    const controller = new AbortController();
    abortRef.current = controller;

    const updateAssistantMessage = (updater: (prev: ChatMessage) => ChatMessage) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantMsgId ? updater(m) : m)),
      );
    };

    try {
      // Branch 1: `/imagine <prompt>` -> POST /v1/images/generations
      if (isImagineCmd) {
        const imaginePrompt = isImagineCmd[1]!.trim();
        const imgRes = await generateWiresealImage({
          apiBaseUrl,
          apiKey: effectiveApiKey,
          threadId,
          prompt: imaginePrompt,
          modifiers,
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

        const finalMsg: ChatMessage = {
          ...initialAssistantMsg,
          content: imgRes.revisedPrompt ? imgRes.revisedPrompt : '',
          ...(generatedAttachments ? { attachments: generatedAttachments } : {}),
          receiptMeta: imgRes.meta,
          ...(imgRes.error ? { error: imgRes.error } : {}),
        };
        await putMessage(finalMsg);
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
          modifiers,
          signal: controller.signal,
        });

        const finalMsg: ChatMessage = {
          ...initialAssistantMsg,
          content: ocrRes.text,
          receiptMeta: ocrRes.meta,
          ...(ocrRes.error ? { error: ocrRes.error } : {}),
        };
        await putMessage(finalMsg);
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
        model: selectedModelId,
        messages: wireMessages,
        modifiers,
        signal: controller.signal,
        onHeaders: ({ meta, citations }) => {
          updateAssistantMessage((prev) => ({
            ...prev,
            receiptMeta: meta,
            ...(citations.length > 0 ? { citations } : {}),
          }));
        },
        onReasoningDelta: (delta) => {
          setThinkingActiveId(assistantMsgId);
          updateAssistantMessage((prev) => ({
            ...prev,
            reasoning: (prev.reasoning ?? '') + delta,
          }));
        },
        onContentDelta: (delta) => {
          setThinkingActiveId((prev) => (prev === assistantMsgId ? null : prev));
          updateAssistantMessage((prev) => ({
            ...prev,
            content: prev.content + delta,
          }));
        },
        onReceiptTrailer: (trailer) => {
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
      };
      await putMessage(finalMsg);
      updateAssistantMessage(() => finalMsg);
      if (result.meta.receiptId && !firstVerifiedMessageId) {
        setFirstVerifiedMessageId(assistantMsgId);
      }
    } catch (err) {
      const isAbort =
        err instanceof DOMException
          ? err.name === 'AbortError'
          : err instanceof Error && err.name === 'AbortError';

      setMessages((prev) => {
        const current = prev.find((m) => m.id === assistantMsgId);
        if (!current) return prev;
        const finalized: ChatMessage = isAbort
          ? current
          : {
              ...current,
              error: err instanceof Error ? err.message : 'Connection interrupted.',
            };
        void putMessage(finalized);
        return prev.map((m) => (m.id === assistantMsgId ? finalized : m));
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setStreamingMessageId(null);
      setThinkingActiveId(null);
    }
  }

  function handleSubmit() {
    const promptToSend = input;
    const imageToSend = attachment;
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
    if (isStreaming || !activeThreadId) return;
    const targetAssistant = messages[assistantMsgIndex];
    const precedingUser = messages[assistantMsgIndex - 1];
    if (!targetAssistant || targetAssistant.role !== 'assistant' || !precedingUser) return;

    await deleteMessage(targetAssistant.id);
    const trimmedHistory = messages.slice(0, assistantMsgIndex);
    setMessages(trimmedHistory);

    void runTurn({
      promptText: precedingUser.content,
      pendingImage: null,
      existingThreadId: activeThreadId,
      priorMessages: trimmedHistory,
      skipSavingUserMessage: true,
    });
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
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground">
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
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/90 px-3 backdrop-blur-md sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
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
            <div ref={modelPickerRef} className="relative min-w-0">
              <button
                type="button"
                aria-expanded={modelPickerOpen}
                aria-haspopup="listbox"
                aria-label={t.chat.modelPicker}
                onClick={() => setModelPickerOpen((prev) => !prev)}
                className="inline-flex h-8 max-w-[210px] cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover sm:max-w-[320px] instrument-press"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-verified"
                />
                <span dir="ltr" className="truncate font-mono text-[11.5px]">
                  {activeModelDisplayName}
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
                  role="dialog"
                  aria-label={t.chat.modelPicker}
                  className="panel-enter absolute start-0 top-[calc(100%+6px)] z-50 w-[min(92vw,380px)] overflow-hidden rounded-xl border border-border-strong bg-surface-solid shadow-2xl"
                >
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                    <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <input
                      ref={modelSearchRef}
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder={t.chat.searchModels}
                      aria-label={t.chat.searchModels}
                      className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>

                  <div role="listbox" className="max-h-80 overflow-y-auto py-1.5 text-xs">
                    {filteredPicker.routers.length > 0 && (
                      <div className="pb-1">
                        <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          {t.chat.virtualRouters}
                        </div>
                        {filteredPicker.routers.map((router) => {
                          const active = selectedModelId === router.id;
                          return (
                            <button
                              key={router.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => {
                                setSelectedModelId(router.id);
                                setModelPickerOpen(false);
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                active ? 'bg-surface text-foreground' : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="min-w-0">
                                <div dir="ltr" className="truncate font-mono text-[11.5px] font-medium text-foreground">
                                  {router.name}
                                </div>
                                <div className="truncate text-[10.5px] text-muted-foreground">
                                  {router.desc}
                                </div>
                              </div>
                              {active && <Check className="size-3.5 shrink-0 text-verified" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {filteredPicker.combos.length > 0 && (
                      <div className="border-t border-border/70 py-1">
                        <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          {t.chat.yourCombos}
                        </div>
                        {filteredPicker.combos.map((combo) => {
                          const comboId = `${COMBO_MODEL_PREFIX}${combo.slug}`;
                          const active = selectedModelId === comboId;
                          return (
                            <button
                              key={combo.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => {
                                setSelectedModelId(comboId);
                                setModelPickerOpen(false);
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                active ? 'bg-surface text-foreground' : 'hover:bg-surface-hover',
                              )}
                            >
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-foreground">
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
                      <div className="border-t border-border/70 py-1">
                        <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          {t.chat.verifiedModels} ({filteredPicker.models.length})
                        </div>
                        {filteredPicker.models.map((entry) => {
                          const active = selectedModelId === entry.model.id;
                          const hasZdr = entry.model.routes.some((r) => r.privacyPolicy === 'zdr');
                          return (
                            <button
                              key={entry.model.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => {
                                setSelectedModelId(entry.model.id);
                                setModelPickerOpen(false);
                              }}
                              className={cn(
                                'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start transition-colors',
                                active ? 'bg-surface text-foreground' : 'hover:bg-surface-hover',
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
                              {active && <Check className="size-3.5 shrink-0 text-verified" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Compact API Key Pill */}
          <div ref={keyPopoverRef} className="relative flex shrink-0 items-center gap-1.5">
            {!effectiveApiKey && isSignedIn && (
              <button
                type="button"
                disabled={mintingKey}
                onClick={() => void handleMintChatKey()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-[11.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 instrument-press"
              >
                {mintingKey ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="size-3" aria-hidden="true" />
                )}
                <span>{mintingKey ? t.chat.mintingKey : t.chat.mintChatKey}</span>
              </button>
            )}

            <button
              type="button"
              aria-expanded={keyPopoverOpen}
              onClick={() => setKeyPopoverOpen((prev) => !prev)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors instrument-press',
                effectiveApiKey
                  ? 'border-verified-border bg-verified-bg/60 text-verified hover:bg-verified-bg'
                  : 'border-border-strong bg-surface text-foreground hover:bg-surface-hover',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 rounded-full',
                  effectiveApiKey ? 'bg-verified' : 'bg-degraded',
                )}
              />
              {effectiveApiKey ? (
                <span dir="ltr" className="font-mono text-[11px]">
                  {truncateMiddle(effectiveApiKey, 9, 4)}
                </span>
              ) : (
                <span>{t.chat.keyNeeded}</span>
              )}
            </button>

            {keyPopoverOpen && (
              <div
                role="dialog"
                aria-label={t.chat.keyNeeded}
                className="panel-enter absolute end-0 top-[calc(100%+6px)] z-50 w-[min(92vw,340px)] space-y-3 rounded-xl border border-border-strong bg-surface-solid p-3.5 shadow-2xl"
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

                <input
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  value={localApiKey}
                  onChange={(e) => setLocalApiKey(e.target.value)}
                  placeholder={t.chat.keyPlaceholder}
                  aria-label={t.chat.keyNeeded}
                  className="h-9 w-full rounded-lg border border-border-strong bg-inset px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                />

                {isProviderKeyMistake && (
                  <p className="flex items-start gap-1.5 text-[11px] text-degraded">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.chat.providerKeyWarning}</span>
                  </p>
                )}

                {mintKeyError && <p className="text-[11px] text-failed">{mintKeyError}</p>}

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
                      }}
                      className="cursor-pointer font-medium text-muted-foreground hover:text-failed"
                    >
                      {t.chat.clearKey}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                  {isSignedIn ? (
                    <button
                      type="button"
                      disabled={mintingKey}
                      onClick={() => void handleMintChatKey()}
                      className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                    >
                      {mintingKey ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <KeyRound className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{mintingKey ? t.chat.mintingKey : t.chat.mintChatKey}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setKeyPopoverOpen(false);
                        openKeyModal(
                          selectedModelId.startsWith('wireseal/') ? undefined : selectedModelId,
                        );
                      }}
                      className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
                    >
                      <KeyRound className="size-3.5" aria-hidden="true" />
                      <span>{t.chat.getFreeKey}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Scrollable Conversation Area */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col justify-center gap-7 px-4 py-10 sm:px-6">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-foreground">
                  <WiresealLogo size={22} />
                  <h1 className="text-xl font-semibold tracking-[-0.025em] sm:text-2xl">
                    {t.chat.title}
                  </h1>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                  {t.chat.subtitle} ({modelCount})
                </p>
              </div>

              {/* Quiet Key Prompt Banner when no API key is active */}
              {!effectiveApiKey && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-s-2 border-verified ps-3.5 text-xs">
                  <span className="text-secondary-foreground">{t.chat.emptyKeyPrompt}</span>
                  <div className="flex items-center gap-2">
                    {isSignedIn ? (
                      <button
                        type="button"
                        disabled={mintingKey}
                        onClick={() => void handleMintChatKey()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                      >
                        <KeyRound className="size-3" aria-hidden="true" />
                        <span>{mintingKey ? t.chat.mintingKey : t.chat.mintChatKey}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openKeyModal()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground hover:opacity-90 instrument-press"
                      >
                        <KeyRound className="size-3" aria-hidden="true" />
                        <span>{t.chat.getFreeKey}</span>
                      </button>
                    )}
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
                />
              ))}
              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* Sticky Bottom Composer */}
        <ChatComposer
          value={input}
          onChange={setInput}
          modifiers={modifiers}
          onToggleModifier={handleToggleModifier}
          zdrOnlineNotice={zdrOnlineNotice}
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
