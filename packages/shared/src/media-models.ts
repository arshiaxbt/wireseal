// SPDX-License-Identifier: Apache-2.0
import type { PrivacyPolicy } from './headers.js';
import type {
  ComplianceGate,
  ModelAccessMode,
  QuotaResetSchedule,
  UpstreamProviderId,
} from './models.js';

export type MediaModality =
  | 'image'
  | 'audio-tts'
  | 'audio-s2s'
  | 'audio-stt'
  | 'music-midi'
  | '3d'
  | 'video'
  | 'embeddings'
  | 'rerank'
  | 'ocr';

export type MediaTabGroup = 'image' | 'audio' | '3d-video' | 'rag-ocr';

export type MediaEndpointPath =
  | '/v1/images/generations'
  | '/v1/audio/speech'
  | '/v1/audio/transcriptions'
  | '/v1/chat/completions'
  | '/v1/3d/generations'
  | '/v1/videos/generations'
  | '/v1/embeddings'
  | '/v1/rerank'
  | '/v1/ocr';

export type MediaSemanticAliasId =
  | 'wireseal/image'
  | 'wireseal/tts'
  | 'wireseal/stt'
  | 'wireseal/embed'
  | 'wireseal/rerank'
  | 'wireseal/3d'
  | 'wireseal/ocr';

export interface MediaUpstreamRoute {
  readonly provider: UpstreamProviderId;
  readonly upstreamModelId: string;
  readonly zeroKyc: boolean;
  /** Structurally fixed to `true` to guarantee 100% Zero-Operator-AI-Spend. */
  readonly requiresUserCredential: true;
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  readonly priority: number;
}

export interface WiresealMediaModel {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly modality: MediaModality;
  readonly tabGroup: MediaTabGroup;
  readonly endpoint: MediaEndpointPath;
  readonly bestFor: string;
  /** Benchmark-grounded 0-100 quality rating across its modality. */
  readonly powerScore: number;
  /** Concise output/spec badge (e.g., "5-Ref Edit", "97 Voices", "32K Vec", ".glb PBR"). */
  readonly specLabel: string;
  /** Concise latency/speed label (e.g., "~2.4s", "~45ms", "200 cr/mo"). */
  readonly speedLabel: string;
  readonly accessMode: ModelAccessMode;
  readonly resetSchedule: QuotaResetSchedule;
  readonly license: string;
  /** Strictly 2026 ISO release date (`2026-MM-DD`). */
  readonly releasedAt: string;
  readonly popularityRank: number;
  readonly isFlagship?: boolean;
  readonly isSubagent?: boolean;
  readonly defaultVoice?: string;
  readonly privacyPolicy: PrivacyPolicy;
  readonly complianceGate?: ComplianceGate;
  readonly routes: readonly MediaUpstreamRoute[];
  readonly description: string;
}

export interface MediaSemanticAlias {
  readonly id: MediaSemanticAliasId;
  readonly targetModelId: string;
  readonly fallbackModelIds: readonly string[];
  readonly modality: MediaModality;
  readonly endpoint: MediaEndpointPath;
  readonly description: string;
}

/**
 * Curated 2026-ONLY live-verified free Multimodal Catalog (35 models across Image, Audio,
 * 3D/Video, and RAG/OCR) — strictly Zero-Card and 100% Zero-Operator-AI-Spend.
 */
export const MEDIA_MODELS: readonly WiresealMediaModel[] = [
  // =========================================================================
  // IMAGE GENERATION & EDITING (7 strictly-2026 models)
  // =========================================================================
  {
    id: 'microsoft/mai-image-2.7',
    name: 'Microsoft MAI-Image 2.7',
    family: 'microsoft',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: '5-Ref Gen & Edit',
    powerScore: 95,
    specLabel: 'Up to 5 refs',
    speedLabel: '~3.2s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-10-27',
    popularityRank: 1,
    isFlagship: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-image-2.7',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Flagship late-2026 image generator and multi-reference editor supporting up to 5 reference images via 1-Click Pollinations.',
  },
  {
    id: 'black-forest-labs/flux-3-image-klein',
    name: 'FLUX.3 Image Klein',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'FLUX Gen-3 5.5B',
    powerScore: 94,
    specLabel: '5.5B Multi-Ref',
    speedLabel: '~2.5s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'BFL Non-Commercial',
    releasedAt: '2026-10-15',
    popularityRank: 2,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'black-forest-labs/flux-3-image-klein',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Generation-3 FLUX 5.5B model on NVIDIA NIM free developer tier with precise layout control and multi-reference editing.',
  },
  {
    id: 'openmoss/moss-image',
    name: 'OpenMOSS Image',
    family: 'openmoss',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'Apache-2.0 Native Res',
    powerScore: 92,
    specLabel: 'Apache-2.0',
    speedLabel: '~3.5s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Apache-2.0',
    releasedAt: '2026-10-16',
    popularityRank: 3,
    isFlagship: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openmoss/moss-image',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Open-weight October 2026 image model with sharp typography, native aspect ratios, and clean photographic lighting.',
  },
  {
    id: 'microsoft/mai-image-2.7-flash',
    name: 'Microsoft MAI-Image 2.7 Flash',
    family: 'microsoft',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'Fast Image Subagent',
    powerScore: 91,
    specLabel: '5-Ref Fast',
    speedLabel: '~1.4s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-11-17',
    popularityRank: 4,
    isSubagent: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-image-2.7-flash',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Low-latency November 2026 variant of MAI-Image 2.7 tuned for automated agent pipelines and multi-image edits.',
  },
  {
    id: 'microsoft/mai-image-2.6',
    name: 'Microsoft MAI-Image 2.6',
    family: 'microsoft',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'Photoreal & Poster Text',
    powerScore: 89,
    specLabel: 'Photoreal',
    speedLabel: '~2.8s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-08-14',
    popularityRank: 5,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-image-2.6',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Balanced photorealistic generator with clean poster and product typography via 1-Click Pollinations.',
  },
  {
    id: 'black-forest-labs/flux-2-klein-9b',
    name: 'FLUX.2 Klein 9B',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'ZDR Edge 9B Image',
    powerScore: 88,
    specLabel: '9B ZDR',
    speedLabel: '~2.2s',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'FLUX Non-Commercial',
    releasedAt: '2026-01-15',
    popularityRank: 6,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/black-forest-labs/flux-2-klein-9b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      '9B FLUX.2 model running on your own Cloudflare Workers AI 10,000 Neurons/day ZDR free tier.',
  },
  {
    id: 'black-forest-labs/flux.2-klein-4b',
    name: 'FLUX.2 Klein 4B',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: '2-Pool Fast Subagent',
    powerScore: 86,
    specLabel: '4B · 2.4MP',
    speedLabel: '~1.1s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Apache-2.0',
    releasedAt: '2026-01-15',
    popularityRank: 7,
    isSubagent: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'black-forest-labs/flux.2-klein-4b',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/black-forest-labs/flux-2-klein-4b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
    description:
      'Apache-2.0 sub-second 4B image generator with automatic failover between Pollinations BYOP and Cloudflare Workers AI.',
  },

  // =========================================================================
  // AUDIO: TTS, VOICE CLONING, SPEECH-TO-SPEECH, STT & MIDI (14 strictly-2026 models)
  // =========================================================================
  {
    id: 'elevenlabs/eleven-v3',
    name: 'ElevenLabs v3',
    family: 'elevenlabs',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'Expressive Flagship TTS',
    powerScore: 96,
    specLabel: 'TTS · 10K/mo',
    speedLabel: '~320ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'ElevenLabs Non-Commercial',
    releasedAt: '2026-02-02',
    popularityRank: 8,
    isFlagship: true,
    defaultVoice: '21m00Tcm4TlvDq8ikWAM',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'elevenlabs-non-commercial',
    routes: [
      {
        provider: 'elevenlabs',
        upstreamModelId: 'eleven_v3',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'elevenlabs-non-commercial',
        priority: 1,
      },
    ],
    description:
      'ElevenLabs flagship 2026 expressive TTS supporting emotion cues, pacing, and multi-speaker dialogue on the 10K credits/mo free tier.',
  },
  {
    id: 'cartesia/sonic-3.6',
    name: 'Cartesia Sonic 3.6',
    family: 'cartesia',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '45ms Voice Agent TTS',
    powerScore: 95,
    specLabel: 'TTS · 20K/mo',
    speedLabel: '~45ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Cartesia Non-Commercial',
    releasedAt: '2026-08-27',
    popularityRank: 9,
    isFlagship: true,
    isSubagent: true,
    defaultVoice: 'db6b0ed5-d5d3-463d-ae85-518a07d3c2b4',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cartesia-non-commercial',
    routes: [
      {
        provider: 'cartesia',
        upstreamModelId: 'sonic-3.6',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cartesia-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Ultra-low-latency August 2026 TTS engineered for real-time voice agents with 20,000 forever-free monthly credits (zero card).',
  },
  {
    id: 'google/gemini-3.8-flash-tts',
    name: 'Google Gemini 3.8 Flash TTS',
    family: 'google',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '30-Voice Prompted TTS',
    powerScore: 95,
    specLabel: 'TTS · 30 Voices',
    speedLabel: '~280ms',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-09-24',
    popularityRank: 10,
    isFlagship: true,
    defaultVoice: 'Kore',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-3.8-flash-tts',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'Google AI Studio native speech model with 30 prebuilt voices and natural-language style/tone control via your free Gemini key.',
  },
  {
    id: 'microsoft/mai-voice-2.1',
    name: 'Microsoft MAI-Voice 2.1',
    family: 'microsoft',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '97 Voices · 23 Langs',
    powerScore: 94,
    specLabel: 'TTS · 97 Voices',
    speedLabel: '~240ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-10-01',
    popularityRank: 11,
    isFlagship: true,
    defaultVoice: 'en-US-Harper',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-voice-2.1',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Long-form narration TTS supporting 97 expressive voices across 23 languages via 1-Click Pollinations.',
  },
  {
    id: 'zyphra/zonos3-mini',
    name: 'Zyphra Zonos3 Mini',
    family: 'zyphra',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'Zero-Shot Voice Clone',
    powerScore: 92,
    specLabel: 'Voice Clone MoE',
    speedLabel: '~210ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Apache-2.0',
    releasedAt: '2026-11-09',
    popularityRank: 12,
    isFlagship: true,
    defaultVoice: 'alloy',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'zyphra/zonos3-mini',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'November 2026 open-weight MoE speech engine with instant zero-shot voice cloning from any public reference audio URL.',
  },
  {
    id: 'inworld/tts-2',
    name: 'Inworld TTS-2',
    family: 'inworld',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'Character & Game TTS',
    powerScore: 91,
    specLabel: 'TTS · Realtime',
    speedLabel: '~130ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Inworld Free Sandbox',
    releasedAt: '2026-05-05',
    popularityRank: 13,
    defaultVoice: 'Sarah',
    privacyPolicy: 'upstream-trains',
    routes: [
      {
        provider: 'inworld',
        upstreamModelId: 'inworld-tts-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        priority: 1,
      },
    ],
    description:
      'Conversational and character-driven 2026 TTS on Inworld free developer sandbox (Basic Auth API key, zero card).',
  },
  {
    id: 'microsoft/mai-voice-2.1-flash',
    name: 'Microsoft MAI-Voice 2.1 Flash',
    family: 'microsoft',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'Fast Voice Subagent',
    powerScore: 91,
    specLabel: 'TTS · Flash',
    speedLabel: '~120ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-10-01',
    popularityRank: 14,
    isSubagent: true,
    defaultVoice: 'en-US-Harper',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-voice-2.1-flash',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Low-latency flash variant of MAI-Voice 2.1 with 97 voices optimized for interactive voice subagents.',
  },
  {
    id: 'google/gemini-3.8-flash-lite-tts',
    name: 'Google Gemini 3.8 Lite TTS',
    family: 'google',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'High-Quota TTS Subagent',
    powerScore: 90,
    specLabel: 'TTS · High RPD',
    speedLabel: '~170ms',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-09-24',
    popularityRank: 15,
    isSubagent: true,
    defaultVoice: 'Kore',
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-3.8-flash-lite-tts',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'Higher-quota lightweight Gemini 3.8 TTS variant on Google AI Studio free tier for high-volume voice automation.',
  },
  {
    id: 'openai/gpt-audio-1.5',
    name: 'OpenAI GPT-Audio 1.5',
    family: 'openai',
    modality: 'audio-s2s',
    tabGroup: 'audio',
    endpoint: '/v1/chat/completions',
    bestFor: 'Speech-to-Speech 128K',
    powerScore: 93,
    specLabel: 'Voice-to-Voice',
    speedLabel: '~350ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-02-23',
    popularityRank: 16,
    isFlagship: true,
    defaultVoice: 'alloy',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-audio-1.5',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Direct audio-in, audio-out conversational OpenAI model (128K context) routed via 1-Click Pollinations.',
  },
  {
    id: 'openai/gpt-audio-mini',
    name: 'OpenAI GPT-Audio Mini',
    family: 'openai',
    modality: 'audio-s2s',
    tabGroup: 'audio',
    endpoint: '/v1/chat/completions',
    bestFor: 'Fast Voice-to-Voice',
    powerScore: 85,
    specLabel: 'Voice Subagent',
    speedLabel: '~190ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-01-19',
    popularityRank: 17,
    isSubagent: true,
    defaultVoice: 'alloy',
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'openai/gpt-audio-mini',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Lightweight direct speech-to-speech OpenAI model suited for low-latency voice assistants and call routing.',
  },
  {
    id: 'microsoft/mai-transcribe-2.5',
    name: 'Microsoft MAI-Transcribe 2.5',
    family: 'microsoft',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: 'Dec 2026 Flagship STT',
    powerScore: 96,
    specLabel: 'STT · Auto-Lang',
    speedLabel: '0.15x RT',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-12-03',
    popularityRank: 18,
    isFlagship: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-transcribe-2.5',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'December 2026 flagship speech-to-text model with automatic language detection and word-level timestamps via 1-Click Pollinations.',
  },
  {
    id: 'assemblyai/universal-3-pro',
    name: 'AssemblyAI Universal-3 Pro',
    family: 'assemblyai',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: '$50 Free · Diarization',
    powerScore: 95,
    specLabel: 'STT · $50 Free',
    speedLabel: '0.2x RT',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'AssemblyAI Free Credit',
    releasedAt: '2026-02-03',
    popularityRank: 19,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'assemblyai',
        upstreamModelId: 'universal-3-pro',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'High-accuracy 2026 transcription with speaker diarization powered by AssemblyAI $50 zero-card free starter credit (~185 hours).',
  },
  {
    id: 'microsoft/mai-transcribe-2',
    name: 'Microsoft MAI-Transcribe 2',
    family: 'microsoft',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: 'Fast Batch STT',
    powerScore: 91,
    specLabel: 'STT · Fast',
    speedLabel: '0.1x RT',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-10-08',
    popularityRank: 20,
    isSubagent: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'microsoft/mai-transcribe-2',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Fast October 2026 transcription model for high-throughput audio pipelines and voice-agent STT.',
  },
  {
    id: 'pollinations/midijourney-large',
    name: 'MIDIjourney Large',
    family: 'pollinations',
    modality: 'music-midi',
    tabGroup: 'audio',
    endpoint: '/v1/chat/completions',
    bestFor: 'Text-to-MIDI Music',
    powerScore: 82,
    specLabel: 'MIDI Music',
    speedLabel: '~1.2s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-03-23',
    popularityRank: 21,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'pollinations/midijourney-large',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Symbolic MIDI music composition model via 1-Click Pollinations (full stereo vocal audio models remain paid-only across APIs).',
  },

  // =========================================================================
  // 3D MESHES & WORLD VIDEO (4 strictly-2026 models)
  // =========================================================================
  {
    id: 'tripo3d/tripo-v3.5',
    name: 'Tripo3D v3.5',
    family: 'tripo3d',
    modality: '3d',
    tabGroup: '3d-video',
    endpoint: '/v1/3d/generations',
    bestFor: 'PBR .glb 3D Flagship',
    powerScore: 93,
    specLabel: '3D · 200 cr/mo',
    speedLabel: '~18s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Tripo3D Free Tier',
    releasedAt: '2026-11-08',
    popularityRank: 22,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    routes: [
      {
        provider: 'tripo3d',
        upstreamModelId: 'v3.5-20261108',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        priority: 1,
      },
    ],
    description:
      'High-detail PBR textured .glb 3D asset generator via Tripo3D v3 OpenAPI (200 forever-free monthly credits, zero card).',
  },
  {
    id: 'nvidia/cosmos-3',
    name: 'NVIDIA Cosmos 3',
    family: 'nvidia',
    modality: 'video',
    tabGroup: '3d-video',
    endpoint: '/v1/videos/generations',
    bestFor: 'World & Physics Video',
    powerScore: 88,
    specLabel: 'Video · World',
    speedLabel: '~12s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'NVIDIA Non-Commercial',
    releasedAt: '2026-05-31',
    popularityRank: 23,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/cosmos',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Only genuine zero-card 2026 video/world foundation API on NVIDIA NIM free prototyping tier (non-commercial).',
  },
  {
    id: 'sandflow/sand3d-instant-v1',
    name: 'Sandflow Sand3D Instant v1',
    family: 'sandflow',
    modality: '3d',
    tabGroup: '3d-video',
    endpoint: '/v1/3d/generations',
    bestFor: '1-Click Instant .glb',
    powerScore: 87,
    specLabel: '3D · .glb',
    speedLabel: '~6s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-11-06',
    popularityRank: 24,
    isSubagent: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'sandflow/sand3d-instant-v1',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Fast text-to-3D and image-to-3D .glb generator accessible in 1 click through Pollinations BYOP.',
  },
  {
    id: 'sandflow/dust-v1-9b',
    name: 'Sandflow Dust v1 9B',
    family: 'sandflow',
    modality: '3d',
    tabGroup: '3d-video',
    endpoint: '/v1/3d/generations',
    bestFor: '9B Procedural 3D',
    powerScore: 85,
    specLabel: '3D · 9B Mesh',
    speedLabel: '~9s',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-12-15',
    popularityRank: 25,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'sandflow/dust-v1-9b',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'December 2026 9B procedural 3D mesh generator turning text prompts or reference images into clean .glb models.',
  },

  // =========================================================================
  // EMBEDDINGS, RERANKERS & OCR (10 strictly-2026 models)
  // =========================================================================
  {
    id: 'cohere/embed-v5.0-pro',
    name: 'Cohere Embed v5.0 Pro',
    family: 'cohere',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: 'Multimodal RAG Pro',
    powerScore: 96,
    specLabel: 'Embed · T+I',
    speedLabel: '~90ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-09-30',
    popularityRank: 26,
    isFlagship: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'cohere/embed-v5.0-pro',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Flagship September 2026 multilingual text + image embedding model accessible via 1-Click Pollinations.',
  },
  {
    id: 'nvidia/nemotron-3.5-embed-8b:free',
    name: 'Nemotron 3.5 Embed 8B',
    family: 'nvidia',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '32K Doc Embeddings',
    powerScore: 95,
    specLabel: 'Embed · 32K',
    speedLabel: '~110ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'NVIDIA Open Model',
    releasedAt: '2026-10-21',
    popularityRank: 27,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-embed-8b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-embed-8b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
    description:
      '32K-context multimodal document embedding model with 2-pool automatic failover across OpenRouter :free and NVIDIA NIM.',
  },
  {
    id: 'jina-ai/jina-reranker-v3.5',
    name: 'Jina Reranker v3.5',
    family: 'jina',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: 'Flagship RAG Reranker',
    powerScore: 95,
    specLabel: 'Rerank · 10M',
    speedLabel: '~85ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Jina Free 10M Tokens',
    releasedAt: '2026-07-27',
    popularityRank: 28,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'jina',
        upstreamModelId: 'jina-reranker-v3.5',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'High-precision multilingual cross-encoder reranker on Jina AI 10M free token zero-card tier.',
  },
  {
    id: 'nvidia/nemotron-3.5-rerank-8b',
    name: 'Nemotron 3.5 Rerank 8B',
    family: 'nvidia',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: 'Text & Table Rerank',
    powerScore: 94,
    specLabel: 'Rerank · 8B',
    speedLabel: '~120ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'NVIDIA Non-Commercial',
    releasedAt: '2026-10-21',
    popularityRank: 29,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-rerank-8b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Multimodal NeMo Retriever 8B reranker scoring text, tables, and charts accurately on NVIDIA NIM.',
  },
  {
    id: 'jina-ai/jina-embeddings-v5.1-omni-small',
    name: 'Jina Embeddings v5.1 Omni',
    family: 'jina',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: 'Omni 4-Modality Vec',
    powerScore: 94,
    specLabel: 'Embed · Omni',
    speedLabel: '~95ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Jina Free 10M Tokens',
    releasedAt: '2026-08-20',
    popularityRank: 30,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'jina',
        upstreamModelId: 'jina-embeddings-v5.1-omni-small',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Unified 2026 embedding space for text, image, audio, and video retrieval on Jina AI 10M free tokens.',
  },
  {
    id: 'google/embeddinggemma-2',
    name: 'Google EmbeddingGemma 2',
    family: 'google',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '768d Edge ZDR Vec',
    powerScore: 93,
    specLabel: 'Embed · 768d',
    speedLabel: '~55ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Gemma Open Weights',
    releasedAt: '2026-10-06',
    popularityRank: 31,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/google/embeddinggemma-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Compact 768-dimension 5-modality Google embedding model running on Cloudflare Workers AI ZDR free tier.',
  },
  {
    id: 'jina-ai/jina-ocr-v1',
    name: 'Jina OCR v1',
    family: 'jina',
    modality: 'ocr',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/ocr',
    bestFor: 'Document & PDF OCR',
    powerScore: 93,
    specLabel: 'OCR · 10M Free',
    speedLabel: '~420ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Jina Free 10M Tokens',
    releasedAt: '2026-09-10',
    popularityRank: 32,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'jina',
        upstreamModelId: 'jina-ocr-v1',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'September 2026 structured document and markdown OCR engine on Jina AI 10M free tokens.',
  },
  {
    id: 'cohere/embed-v5.0-fast',
    name: 'Cohere Embed v5.0 Fast',
    family: 'cohere',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: 'Subagent Fast Embed',
    powerScore: 92,
    specLabel: 'Embed · Fast',
    speedLabel: '~45ms',
    accessMode: 'pollinations-byop',
    resetSchedule: 'Quest / Starter Pollen',
    license: 'Proprietary (Free BYOP)',
    releasedAt: '2026-09-30',
    popularityRank: 33,
    isSubagent: true,
    privacyPolicy: 'zdr',
    complianceGate: 'pollinations-quest-balance',
    routes: [
      {
        provider: 'pollinations-byop',
        upstreamModelId: 'cohere/embed-v5.0-fast',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        complianceGate: 'pollinations-quest-balance',
        priority: 1,
      },
    ],
    description:
      'Low-latency text + image embedding model built for fast agent memory indexing via 1-Click Pollinations.',
  },
  {
    id: 'nvidia/nemotron-ocr-v2',
    name: 'Nemotron OCR v2',
    family: 'nvidia',
    modality: 'ocr',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/ocr',
    bestFor: 'Tables & Invoice OCR',
    powerScore: 92,
    specLabel: 'OCR · Layout',
    speedLabel: '~380ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'NVIDIA Non-Commercial',
    releasedAt: '2026-04-17',
    popularityRank: 34,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-ocr-v2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
    description:
      'High-accuracy visual OCR for invoices, dense tables, and multi-column layouts on NVIDIA NIM.',
  },
  {
    id: 'nvidia/nemotron-3.5-embed-1b:free',
    name: 'Nemotron 3.5 Embed 1B',
    family: 'nvidia',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: 'Ultra-Light 32K Vec',
    powerScore: 88,
    specLabel: 'Embed · 1B',
    speedLabel: '~40ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'NVIDIA Open Model',
    releasedAt: '2026-10-21',
    popularityRank: 35,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-embed-1b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-embed-1b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
    description:
      'Compact 1B 32K-context embedding model for high-volume subagent RAG with 2-pool failover (OpenRouter :free + NIM).',
  },
] as const;

export const MEDIA_SEMANTIC_ALIASES: readonly MediaSemanticAlias[] = [
  {
    id: 'wireseal/image',
    targetModelId: 'microsoft/mai-image-2.7',
    fallbackModelIds: [
      'black-forest-labs/flux-3-image-klein',
      'openmoss/moss-image',
      'microsoft/mai-image-2.7-flash',
      'black-forest-labs/flux.2-klein-4b',
    ],
    modality: 'image',
    endpoint: '/v1/images/generations',
    description: 'Best available 2026 free image generation & editing model.',
  },
  {
    id: 'wireseal/tts',
    targetModelId: 'microsoft/mai-voice-2.1',
    fallbackModelIds: [
      'cartesia/sonic-3.6',
      'elevenlabs/eleven-v3',
      'google/gemini-3.8-flash-tts',
      'zyphra/zonos3-mini',
      'inworld/tts-2',
    ],
    modality: 'audio-tts',
    endpoint: '/v1/audio/speech',
    description: 'Best available 2026 free text-to-speech & voice agent model.',
  },
  {
    id: 'wireseal/stt',
    targetModelId: 'microsoft/mai-transcribe-2.5',
    fallbackModelIds: ['assemblyai/universal-3-pro', 'microsoft/mai-transcribe-2'],
    modality: 'audio-stt',
    endpoint: '/v1/audio/transcriptions',
    description: 'Best available 2026 free speech-to-text transcription model.',
  },
  {
    id: 'wireseal/embed',
    targetModelId: 'nvidia/nemotron-3.5-embed-8b:free',
    fallbackModelIds: [
      'cohere/embed-v5.0-pro',
      'jina-ai/jina-embeddings-v5.1-omni-small',
      'google/embeddinggemma-2',
      'cohere/embed-v5.0-fast',
    ],
    modality: 'embeddings',
    endpoint: '/v1/embeddings',
    description: 'Best available 2026 free multimodal embedding model.',
  },
  {
    id: 'wireseal/rerank',
    targetModelId: 'jina-ai/jina-reranker-v3.5',
    fallbackModelIds: ['nvidia/nemotron-3.5-rerank-8b'],
    modality: 'rerank',
    endpoint: '/v1/rerank',
    description: 'Best available 2026 free cross-encoder RAG reranker.',
  },
  {
    id: 'wireseal/3d',
    targetModelId: 'sandflow/sand3d-instant-v1',
    fallbackModelIds: ['tripo3d/tripo-v3.5', 'sandflow/dust-v1-9b'],
    modality: '3d',
    endpoint: '/v1/3d/generations',
    description: 'Best available 2026 free text/image-to-3D .glb model.',
  },
  {
    id: 'wireseal/ocr',
    targetModelId: 'nvidia/nemotron-ocr-v2',
    fallbackModelIds: ['jina-ai/jina-ocr-v1'],
    modality: 'ocr',
    endpoint: '/v1/ocr',
    description: 'Best available 2026 free document & table OCR model.',
  },
] as const;

const MEDIA_MODELS_BY_ID = new Map<string, WiresealMediaModel>(
  MEDIA_MODELS.map((m) => [m.id, m]),
);

const MEDIA_ALIASES_BY_ID = new Map<string, MediaSemanticAlias>(
  MEDIA_SEMANTIC_ALIASES.map((a) => [a.id, a]),
);

export function getMediaModelById(id: string): WiresealMediaModel | undefined {
  return MEDIA_MODELS_BY_ID.get(id.trim());
}

export function resolveMediaModelOrAlias(id: string): {
  readonly model: WiresealMediaModel;
  readonly alias: MediaSemanticAlias | null;
} | null {
  const trimmed = id.trim();
  const alias = MEDIA_ALIASES_BY_ID.get(trimmed);
  if (alias) {
    const target = MEDIA_MODELS_BY_ID.get(alias.targetModelId);
    if (!target) return null;
    return { model: target, alias };
  }
  const direct = MEDIA_MODELS_BY_ID.get(trimmed);
  if (!direct) return null;
  return { model: direct, alias: null };
}

export function listMediaModels(options?: {
  readonly modality?: MediaModality;
  readonly tabGroup?: MediaTabGroup;
  readonly provider?: UpstreamProviderId;
  readonly zdrOnly?: boolean;
}): readonly WiresealMediaModel[] {
  return MEDIA_MODELS.filter((m) => {
    if (options?.modality && m.modality !== options.modality) return false;
    if (options?.tabGroup && m.tabGroup !== options.tabGroup) return false;
    if (options?.provider && !m.routes.some((r) => r.provider === options.provider)) return false;
    if (options?.zdrOnly && !m.routes.some((r) => r.privacyPolicy === 'zdr')) return false;
    return true;
  });
}
