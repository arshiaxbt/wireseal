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
  | 'ocr'
  | 'decision';

export type MediaTabGroup = 'image' | 'audio' | 'decision' | '3d-video' | 'rag-ocr';

export type MediaEndpointPath =
  | '/v1/images/generations'
  | '/v1/audio/speech'
  | '/v1/audio/transcriptions'
  | '/v1/chat/completions'
  | '/v1/3d/generations'
  | '/v1/videos/generations'
  | '/v1/embeddings'
  | '/v1/rerank'
  | '/v1/ocr'
  | '/v1/decisions';

export type MediaSemanticAliasId =
  | 'wireseal/image'
  | 'wireseal/tts'
  | 'wireseal/stt'
  | 'wireseal/embed'
  | 'wireseal/rerank'
  | 'wireseal/3d'
  | 'wireseal/ocr'
  | 'wireseal/decision';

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
  /** Concise output/spec badge (e.g., "5.5B Multi-Ref", "30 Voices", "32K Vec", ".glb 3D"). */
  readonly specLabel: string;
  /** Concise latency/speed label (e.g., "~2.4s", "~45ms", "10K RPD"). */
  readonly speedLabel: string;
  readonly accessMode: ModelAccessMode;
  readonly resetSchedule: QuotaResetSchedule;
  readonly license: string;
  /** ISO date (`YYYY-MM-DD`) of model release. */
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
 * Curated 100% $0.00 Recurring Zero-Card Multimodal & Decision Catalog (48 live-verified models across
 * Image [4], Audio TTS/STT [14], 3D/Video [2], RAG/Embeddings/Rerank/OCR [14], and Decision [14]) —
 * strictly Zero-Card, Zero-Finite-Starter-Trap, and 100% Zero-Operator-AI-Spend.
 */
export const MEDIA_MODELS: readonly WiresealMediaModel[] = [
  // =========================================================================
  // IMAGE GENERATION & EDITING (4 recurring $0 models)
  // =========================================================================
  {
    id: 'black-forest-labs/flux-3-image-klein',
    name: 'FLUX.3 Image Klein',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'FLUX Gen-3 5.5B',
    powerScore: 95,
    specLabel: '5.5B Multi-Ref',
    speedLabel: '~2.5s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'BFL Non-Commercial',
    releasedAt: '2026-10-15',
    popularityRank: 1,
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
    id: 'black-forest-labs/flux-2-dev',
    name: 'FLUX.2 [dev]',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: '2-Pool ZDR Flagship',
    powerScore: 92,
    specLabel: '2-Pool · ZDR',
    speedLabel: '~3.1s',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'FLUX Non-Commercial',
    releasedAt: '2025-11-25',
    popularityRank: 2,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/black-forest-labs/flux-2-dev',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'clod',
        upstreamModelId: 'clod/flux-2-dev',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
    description:
      'High-detail FLUX.2 [dev] generator and multi-reference image editor with 2-pool ZDR failover across your Cloudflare Workers AI (10,000 Neurons/day) and CLōD (5 free images/day) accounts.',
  },
  {
    id: 'black-forest-labs/flux-2-klein-9b',
    name: 'FLUX.2 Klein 9B',
    family: 'black-forest-labs',
    modality: 'image',
    tabGroup: 'image',
    endpoint: '/v1/images/generations',
    bestFor: 'ZDR Edge 9B Image',
    powerScore: 89,
    specLabel: '9B ZDR',
    speedLabel: '~2.2s',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'FLUX Non-Commercial',
    releasedAt: '2026-01-15',
    popularityRank: 3,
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
    bestFor: 'Fast ZDR Subagent',
    powerScore: 86,
    specLabel: '4B · ZDR',
    speedLabel: '~1.1s',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-01-15',
    popularityRank: 4,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/black-forest-labs/flux-2-klein-4b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Apache-2.0 sub-second 4B image generator running at $0 ZDR on your own Cloudflare Workers AI 10,000 Neurons/day free tier.',
  },

  // =========================================================================
  // AUDIO: TTS (9) & STT (5) — 14 recurring $0 models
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
    resetSchedule: 'Monthly Reset',
    license: 'ElevenLabs Non-Commercial',
    releasedAt: '2026-02-02',
    popularityRank: 5,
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
      'ElevenLabs flagship 2026 expressive TTS supporting emotion cues, pacing, and multi-speaker dialogue on the recurring 10K credits/mo free tier.',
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
    resetSchedule: 'Monthly Reset',
    license: 'Cartesia Non-Commercial',
    releasedAt: '2026-08-27',
    popularityRank: 6,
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
      'Ultra-low-latency August 2026 TTS engineered for real-time voice agents with 20,000 forever-free monthly recurring credits (zero card).',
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
    popularityRank: 7,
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
    id: 'fish-audio/s3-pro-free',
    name: 'Fish Audio S3 Pro Free',
    family: 'fish-audio',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '8K cr/mo Expressive TTS',
    powerScore: 93,
    specLabel: 'TTS · 8K/mo',
    speedLabel: '~190ms',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Fish Audio Non-Commercial',
    releasedAt: '2026-06-18',
    popularityRank: 8,
    isFlagship: true,
    defaultVoice: 'default',
    privacyPolicy: 'upstream-logs-no-train',
    complianceGate: 'fish-non-commercial',
    routes: [
      {
        provider: 'fish-audio',
        upstreamModelId: 's3-pro-free',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-logs-no-train',
        complianceGate: 'fish-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Expressive multilingual 2026 Fish Audio S3 Pro TTS on the recurring 8,000 credits/mo free tier (~7 min/mo, non-commercial, zero card).',
  },
  {
    id: 'inworld/tts-2',
    name: 'Inworld TTS-2',
    family: 'inworld',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '70 min/mo Character TTS',
    powerScore: 92,
    specLabel: 'TTS · 70m/mo',
    speedLabel: '~100ms',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Inworld Free Tier',
    releasedAt: '2026-05-05',
    popularityRank: 9,
    isFlagship: true,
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
      'Conversational and character-driven 2026 TTS on Inworld recurring monthly On-Demand Free plan (70 min/mo TTS, Basic Auth API key, zero card).',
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
    popularityRank: 10,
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
    id: 'deepgram/aura-2-en',
    name: 'Deepgram Aura-2 English',
    family: 'deepgram',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'Edge ZDR Voice TTS',
    powerScore: 89,
    specLabel: 'TTS · ZDR Edge',
    speedLabel: '~150ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Deepgram (Workers AI)',
    releasedAt: '2025-04-16',
    popularityRank: 11,
    isSubagent: true,
    defaultVoice: 'thalia',
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/deepgram/aura-2-en',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Low-latency enterprise English TTS running at $0 ZDR on your own Cloudflare Workers AI 10,000 Neurons/day free tier.',
  },
  {
    id: 'vaaya/kokoro-82m',
    name: 'Vaaya Kokoro 82M',
    family: 'kokoro',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: '5K/day ZDR Open TTS',
    powerScore: 89,
    specLabel: 'TTS · ZDR 82M',
    speedLabel: '~95ms',
    accessMode: 'free-byok',
    resetSchedule: '18:30 UTC',
    license: 'Apache-2.0',
    releasedAt: '2025-01-10',
    popularityRank: 12,
    isSubagent: true,
    defaultVoice: 'af_heart',
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'vaaya',
        upstreamModelId: 'hexgrad/kokoro-82m:free',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Apache-2.0 ultra-lightweight Kokoro 82M natural speech synthesis included at 5,000 chars/day ZDR on existing Vaaya AI free keys (resets 18:30 UTC, zero card).',
  },
  {
    id: 'canopylabs/orpheus-v1-english',
    name: 'Canopy Orpheus v1 English',
    family: 'canopylabs',
    modality: 'audio-tts',
    tabGroup: 'audio',
    endpoint: '/v1/audio/speech',
    bestFor: 'LPU Expressive ZDR TTS',
    powerScore: 88,
    specLabel: 'TTS · Groq ZDR',
    speedLabel: '~120ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Apache-2.0',
    releasedAt: '2025-03-17',
    popularityRank: 13,
    isSubagent: true,
    defaultVoice: 'tara',
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'groq',
        upstreamModelId: 'canopylabs/orpheus-v1-english',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Apache-2.0 expressive English TTS accelerated on Groq LPU free tier (10 RPM / 100 RPD ZDR, zero card).',
  },
  {
    id: 'google/gemini-transcribe-1',
    name: 'Google Gemini Transcribe 1',
    family: 'google',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: '8h Diarized Flagship STT',
    powerScore: 97,
    specLabel: 'STT · 8h Audio',
    speedLabel: '0.12x RT',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-12-10',
    popularityRank: 14,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-transcribe-1',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'December 2026 flagship Google dedicated STT supporting up to 8-hour audio files with speaker diarization and word-level timestamps on Google AI Studio Free BYOK.',
  },
  {
    id: 'elevenlabs/scribe-v3',
    name: 'ElevenLabs Scribe v3',
    family: 'elevenlabs',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: '90+ Langs · 4.5h/mo STT',
    powerScore: 95,
    specLabel: 'STT · 90+ Langs',
    speedLabel: '0.15x RT',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'ElevenLabs Non-Commercial',
    releasedAt: '2026-11-10',
    popularityRank: 15,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'elevenlabs-non-commercial',
    routes: [
      {
        provider: 'elevenlabs',
        upstreamModelId: 'scribe_v3',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'elevenlabs-non-commercial',
        priority: 1,
      },
    ],
    description:
      'November 2026 ElevenLabs flagship batch STT supporting 90+ languages and diarization (~4.5 hours/mo recurring on the 10K credits/mo free tier).',
  },
  {
    id: 'cartesia/ink-2',
    name: 'Cartesia Ink-2 STT',
    family: 'cartesia',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: '44-Lang Agent STT',
    powerScore: 92,
    specLabel: 'STT · 44 Langs',
    speedLabel: '0.14x RT',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Cartesia Non-Commercial',
    releasedAt: '2026-10-13',
    popularityRank: 16,
    isSubagent: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cartesia-non-commercial',
    routes: [
      {
        provider: 'cartesia',
        upstreamModelId: 'ink-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cartesia-non-commercial',
        priority: 1,
      },
    ],
    description:
      'October 2026 Cartesia multilingual voice-agent STT sharing your recurring 20,000 monthly free Cartesia credits (~1h 51m/mo, zero card).',
  },
  {
    id: 'deepgram/nova-3',
    name: 'Deepgram Nova-3',
    family: 'deepgram',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: 'Edge ZDR Realtime STT',
    powerScore: 91,
    specLabel: 'STT · ZDR Edge',
    speedLabel: '0.10x RT',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Deepgram (Workers AI)',
    releasedAt: '2025-02-11',
    popularityRank: 17,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/deepgram/nova-3',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'High-accuracy multilingual speech-to-text running at $0 ZDR on your Cloudflare Workers AI 10,000 Neurons/day free tier (~21 min/day).',
  },
  {
    id: 'openai/whisper-large-v3-turbo',
    name: 'Whisper Large v3 Turbo',
    family: 'openai',
    modality: 'audio-stt',
    tabGroup: 'audio',
    endpoint: '/v1/audio/transcriptions',
    bestFor: '3-Pool ZDR Fast STT',
    powerScore: 90,
    specLabel: 'STT · 3-Pool ZDR',
    speedLabel: '0.05x RT',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'MIT',
    releasedAt: '2024-10-01',
    popularityRank: 18,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'groq',
        upstreamModelId: 'whisper-large-v3-turbo',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/openai/whisper-large-v3-turbo',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 2,
      },
      {
        provider: 'vaaya',
        upstreamModelId: 'openai/whisper-large-v3-turbo:free',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 3,
      },
    ],
    description:
      'MIT-licensed ultra-fast speech transcription with automatic 3-pool ZDR failover across Groq (2h/day free), Cloudflare Workers AI (~214 min/day free), and Vaaya (30 min/day ZDR).',
  },

  // =========================================================================
  // 3D MESHES & WORLD VIDEO (2 recurring $0 models)
  // =========================================================================
  {
    id: 'microsoft/trellis',
    name: 'Microsoft TRELLIS 3D',
    family: 'microsoft',
    modality: '3d',
    tabGroup: '3d-video',
    endpoint: '/v1/3d/generations',
    bestFor: 'Zero-Card .glb 3D Mesh',
    powerScore: 91,
    specLabel: '3D · .glb NIM',
    speedLabel: '~14s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'MIT / NIM Free Tier',
    releasedAt: '2025-09-02',
    popularityRank: 19,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'nim-non-commercial',
    routes: [
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'microsoft/trellis',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 1,
      },
    ],
    description:
      'MIT-licensed structured 3D latent generator turning text prompts or reference images into textured .glb meshes via NVIDIA NIM free prototyping tier.',
  },
  {
    id: 'nvidia/cosmos-3',
    name: 'NVIDIA Cosmos 3',
    family: 'nvidia',
    modality: 'video',
    tabGroup: '3d-video',
    endpoint: '/v1/videos/generations',
    bestFor: '2-Pool ZDR Video',
    powerScore: 88,
    specLabel: 'Video · 2-Pool',
    speedLabel: '~12s',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'NVIDIA Non-Commercial',
    releasedAt: '2026-05-31',
    popularityRank: 20,
    isFlagship: true,
    privacyPolicy: 'zdr',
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
      {
        provider: 'clod',
        upstreamModelId: 'clod/video-free',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
    description:
      'Zero-card 2026 video/world generation with 2-pool failover across NVIDIA NIM free prototyping tier and CLōD (3 free videos/day ZDR on existing CLōD keys).',
  },

  // =========================================================================
  // EMBEDDINGS (7), RERANKERS (4) & OCR (3) — 14 recurring $0 models
  // =========================================================================
  {
    id: 'google/gemini-embedding-2',
    name: 'Google Gemini Embedding 2',
    family: 'google',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '5-Modal Omni Flagship',
    powerScore: 97,
    specLabel: 'Embed · 5-Modal',
    speedLabel: '~75ms',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-04-22',
    popularityRank: 21,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-embedding-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'Google flagship 2026 natively 5-modal embedding model mapping text, image, video, audio, and PDFs into a unified 128–3072d vector space on Google AI Studio Free BYOK.',
  },
  {
    id: 'cohere/embed-v5.0-pro',
    name: 'Cohere Embed v5.0 Pro',
    family: 'cohere',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '128K Multimodal RAG',
    powerScore: 96,
    specLabel: 'Embed · T+I+PDF',
    speedLabel: '~90ms',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Cohere Non-Commercial',
    releasedAt: '2026-09-30',
    popularityRank: 22,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'embed-v5.0-pro',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Flagship September 2026 multilingual text, image, and PDF embedding model (128K context) via Cohere Trial recurring monthly free tier.',
  },
  {
    id: 'nvidia/nemotron-3.5-embed-8b:free',
    name: 'Nemotron 3.5 Embed 8B',
    family: 'nvidia',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '2-Pool 32K Doc Vec',
    powerScore: 95,
    specLabel: 'Embed · 32K ZDR',
    speedLabel: '~110ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'NVIDIA Open Model',
    releasedAt: '2026-10-21',
    popularityRank: 23,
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
      '32K-context multimodal document embedding model with 2-pool automatic failover across 1-Click OpenRouter :free (ZDR) and NVIDIA NIM.',
  },
  {
    id: 'cohere/rerank-v5.0-pro',
    name: 'Cohere Rerank v5.0 Pro',
    family: 'cohere',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: '100+ Lang RAG Rerank',
    powerScore: 96,
    specLabel: 'Rerank · Pro',
    speedLabel: '~85ms',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Cohere Non-Commercial',
    releasedAt: '2026-10-21',
    popularityRank: 24,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'rerank-v5.0-pro',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
    description:
      'October 2026 flagship Context Focus cross-encoder reranker spanning 100+ languages on Cohere Trial recurring monthly free tier.',
  },
  {
    id: 'nvidia/nemotron-3.5-rerank-8b',
    name: 'Nemotron 3.5 Rerank 8B',
    family: 'nvidia',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: '2-Pool Text & Table Rerank',
    powerScore: 94,
    specLabel: 'Rerank · 8B ZDR',
    speedLabel: '~120ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'NVIDIA Open Model',
    releasedAt: '2026-10-21',
    popularityRank: 25,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-rerank-8b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-rerank-8b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
    description:
      'Multimodal NeMo Retriever 8B reranker scoring text, tables, and charts accurately with 2-pool failover across 1-Click OpenRouter :free (ZDR) and NVIDIA NIM.',
  },
  {
    id: 'qwen/qwen3-embedding-8b:free',
    name: 'Qwen3 Embedding 8B',
    family: 'qwen',
    modality: 'embeddings',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/embeddings',
    bestFor: '2-Pool 1M TPD Embed',
    powerScore: 94,
    specLabel: 'Embed · 2-Pool ZDR',
    speedLabel: '~80ms',
    accessMode: 'free-byok',
    resetSchedule: '18:30 UTC',
    license: 'Apache-2.0',
    releasedAt: '2025-06-05',
    popularityRank: 26,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'vaaya',
        upstreamModelId: 'qwen/qwen3-embedding-8b:free',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'gonka',
        upstreamModelId: 'BAAI/bge-m3',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-logs-no-train',
        complianceGate: 'decentralized-miner-non-zdr',
        priority: 2,
      },
    ],
    description:
      'Apache-2.0 8B multilingual RAG embedding model with 2-pool failover across Vaaya AI Free BYOK (1M TPD ZDR, resets 18:30 UTC) and Gonka Broker (~6M embed tok/mo via BAAI/bge-m3).',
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
    popularityRank: 27,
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
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Cohere Non-Commercial',
    releasedAt: '2026-09-30',
    popularityRank: 28,
    isSubagent: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'embed-v5.0-fast',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Low-latency text + image + PDF embedding model built for fast agent memory indexing via Cohere Trial recurring monthly free tier.',
  },
  {
    id: 'cohere/rerank-v5.0-fast',
    name: 'Cohere Rerank v5.0 Fast',
    family: 'cohere',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: 'Fast Subagent Rerank',
    powerScore: 92,
    specLabel: 'Rerank · Fast',
    speedLabel: '~45ms',
    accessMode: 'free-byok',
    resetSchedule: 'Monthly Reset',
    license: 'Cohere Non-Commercial',
    releasedAt: '2026-10-21',
    popularityRank: 29,
    isSubagent: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'cohere-non-commercial',
    routes: [
      {
        provider: 'cohere',
        upstreamModelId: 'rerank-v5.0-fast',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'cohere-non-commercial',
        priority: 1,
      },
    ],
    description:
      'Low-latency multilingual RAG reranker tuned for real-time subagent retrieval pipelines on Cohere Trial recurring monthly free tier.',
  },
  {
    id: 'nvidia/nemotron-ocr-v2',
    name: 'Nemotron OCR v2',
    family: 'nvidia',
    modality: 'ocr',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/ocr',
    bestFor: 'Tables & Invoice OCR',
    powerScore: 93,
    specLabel: 'OCR · Layout',
    speedLabel: '~380ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'NVIDIA Non-Commercial',
    releasedAt: '2026-04-17',
    popularityRank: 30,
    isFlagship: true,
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
      'High-accuracy visual OCR for invoices, dense tables, and multi-column layouts on NVIDIA NIM free developer tier.',
  },
  {
    id: 'opentyphoon/typhoon-ocr-v1.5',
    name: 'Typhoon OCR v1.5',
    family: 'typhoon',
    modality: 'ocr',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/ocr',
    bestFor: '200 RPM Multi-Lang OCR',
    powerScore: 91,
    specLabel: 'OCR · 200 RPM',
    speedLabel: '~260ms',
    accessMode: 'free-byok',
    resetSchedule: 'Rolling 24h',
    license: 'Apache-2.0',
    releasedAt: '2026-06-12',
    popularityRank: 31,
    isSubagent: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'research-data-non-zdr',
    routes: [
      {
        provider: 'opentyphoon',
        upstreamModelId: 'typhoon-ocr-v1.5',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'research-data-non-zdr',
        priority: 1,
      },
    ],
    description:
      'High-throughput 200 RPM multilingual document & layout OCR from SCB 10X Bank Research Lab via OpenTyphoon Free BYOK (zero card; research data logging).',
  },
  {
    id: 'moondream/moondream3.1-9b-a2b',
    name: 'Moondream 3.1 (9B-A2B)',
    family: 'moondream',
    modality: 'ocr',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/ocr',
    bestFor: '2-Pool ZDR Vision-OCR',
    powerScore: 90,
    specLabel: 'OCR · 2-Pool ZDR',
    speedLabel: '~210ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-07-08',
    popularityRank: 32,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/moondream/moondream3.1-9B-A2B',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'moondream',
        upstreamModelId: 'moondream/moondream3-preview',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 2,
      },
    ],
    description:
      'July 2026 sparse 9B-A2B vision/OCR/detect/point model with 2-pool ZDR failover across Cloudflare Workers AI (10,000 Neurons/day) and M87 Labs Moondream ($5/mo HIPAA ZDR).',
  },
  {
    id: 'baai/bge-reranker-base-v2',
    name: 'BAAI BGE Reranker Base v2',
    family: 'baai',
    modality: 'rerank',
    tabGroup: 'rag-ocr',
    endpoint: '/v1/rerank',
    bestFor: 'Edge ZDR Reranker',
    powerScore: 89,
    specLabel: 'Rerank · ZDR',
    speedLabel: '~40ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'MIT',
    releasedAt: '2026-02-24',
    popularityRank: 33,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/baai/bge-reranker-base-v2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'MIT-licensed zero-data-retention cross-encoder reranker running on your own Cloudflare Workers AI 10,000 Neurons/day free tier.',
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
    popularityRank: 34,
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

  // =========================================================================
  // CALIBRATED DECISION / SYSTEM ONE MODELS (14 strictly-2026 recurring $0 models)
  // =========================================================================
  {
    id: 'google/gemini-decision-2',
    name: 'Google Gemini Decision 2',
    family: 'google',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '5-Modal · DI 79 Flagship',
    powerScore: 98,
    specLabel: '262K · 10K RPD',
    speedLabel: '~70ms',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-12-15',
    popularityRank: 35,
    isFlagship: true,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-decision-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'Flagship Dec 2026 Google Decisions API model (#1 Decision Index 79) evaluating up to 1,000 parallel noul/choice/score questions over text, image, audio, video & PDF with 0 output tokens (200 RPM / 10,000 RPD free).',
  },
  {
    id: 'perplexity/pplx-decider-v1.3:free',
    name: 'Perplexity Decider V1.3',
    family: 'perplexity',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '27B ZDR · 2-Pool Judge',
    powerScore: 95,
    specLabel: '262K · T+I · ZDR',
    speedLabel: '~90ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-11-12',
    popularityRank: 36,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'perplexity/pplx-decider-v1.3:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'perplexity-ai/pplx-decider-v1.3',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
    description:
      'Open-weight Apache-2.0 27B multimodal decision model (Decision Index 70, 262K ctx) supporting noul, choice, score & locate spans with automatic 2-pool failover across OpenRouter ZDR and NVIDIA NIM.',
  },
  {
    id: 'cloudflare/clef-2',
    name: 'Cloudflare Clef 2',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Qwen4 MoE · 32-Img ZDR',
    powerScore: 94,
    specLabel: '65K · 32-Img ZDR',
    speedLabel: '~75ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-12-11',
    popularityRank: 37,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clef-2',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Dec 2026 second-generation Cloudflare Qwen4 MoE multimodal decision model (up to 32 images + JSON/text, Apache-2.0, ZDR) running on your own 10,000 Neurons/day Workers AI free tier.',
  },
  {
    id: 'cloudflare/clairic',
    name: 'Cloudflare Clairic 27B',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Typed Extract & Confidence',
    powerScore: 93,
    specLabel: '65K · 27B · ZDR',
    speedLabel: '~80ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-11-18',
    popularityRank: 38,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clairic',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Nov 2026 open-weight 27B multimodal Cloudflare Workers AI model for strongly-typed extraction, estimation, and calibrated confidence scoring (PDF + vision, 0 output charge, ZDR).',
  },
  {
    id: 'langchain/raven-1:free',
    name: 'LangChain Raven-1',
    family: 'langchain',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '5M Agent Trajectory Judge',
    powerScore: 92,
    specLabel: '5M Ctx · Traces',
    speedLabel: '~140ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'Proprietary (Free Tier)',
    releasedAt: '2026-12-08',
    popularityRank: 39,
    isFlagship: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'langchain/raven-1:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Dec 2026 LangChain trajectory judge with a massive 5,000,000-token context scoring full multi-turn agent message, tool-call, and tool-result traces via 1-Click OpenRouter :free.',
  },
  {
    id: 'nvidia/nemotron-3.5-decision-8b',
    name: 'NVIDIA Nemotron 3.5 Decision 8B',
    family: 'nvidia',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '8B Open · 2-Pool Guard',
    powerScore: 91,
    specLabel: '131K · 8B · 2-Pool',
    speedLabel: '~45ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'OpenMDW-1.1',
    releasedAt: '2026-11-06',
    popularityRank: 40,
    isFlagship: true,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'nvidia/nemotron-3.5-decision-8b:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
      {
        provider: 'nvidia-nim',
        upstreamModelId: 'nvidia/nemotron-3.5-decision-8b',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'nim-non-commercial',
        priority: 2,
      },
    ],
    description:
      'Top sub-10B open-weight decision model (131K ctx, up to 512 parallel questions) for agent tool pre-selection and safety checks with 2-pool failover across OpenRouter :free and NVIDIA NIM.',
  },
  {
    id: 'google/gemini-decision-1',
    name: 'Google Gemini Decision 1',
    family: 'google',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '5-Modal · 10K RPD Free',
    powerScore: 90,
    specLabel: '262K · 10K RPD',
    speedLabel: '~85ms',
    accessMode: 'free-byok',
    resetSchedule: 'Midnight PT',
    license: 'Google AI Studio Free',
    releasedAt: '2026-11-11',
    popularityRank: 41,
    privacyPolicy: 'upstream-trains',
    complianceGate: 'google-geo',
    routes: [
      {
        provider: 'google-ai-studio',
        upstreamModelId: 'gemini-decision-1',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'upstream-trains',
        complianceGate: 'google-geo',
        priority: 1,
      },
    ],
    description:
      'Nov 2026 multimodal Google Decisions API model (Decision Index 66) with separate 200 RPM / 10,000 RPD free quota across text, image, audio, video, and PDF inputs.',
  },
  {
    id: 'perplexity/pplx-decider-flash-v1.3:free',
    name: 'Perplexity Decider Flash V1.3',
    family: 'perplexity',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '4B Fast Multimodal ZDR',
    powerScore: 89,
    specLabel: '262K · 4B · ZDR',
    speedLabel: '~45ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'Proprietary (Free Tier)',
    releasedAt: '2026-11-12',
    popularityRank: 42,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'perplexity/pplx-decider-flash-v1.3:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Ultra-fast 4B multimodal sibling of Perplexity Decider V1.3 (Decision Index 64, 262K ctx, ZDR) supporting text + image decisions and span extraction via 1-Click OpenRouter :free.',
  },
  {
    id: 'cloudflare/clef',
    name: 'Cloudflare Clef 27B',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: '27B Edge Vision & Video',
    powerScore: 88,
    specLabel: '65K · 27B · ZDR',
    speedLabel: '~90ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-10-01',
    popularityRank: 43,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clef',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Apache-2.0 27B Qwen3.8 multimodal decision model on Cloudflare Workers AI (10,000 Neurons/day ZDR free tier) evaluating text, JSON, images, and video.',
  },
  {
    id: 'cloudflare/clef-omni',
    name: 'Cloudflare Clef Omni',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Audio + Video + Image ZDR',
    powerScore: 87,
    specLabel: '64K · A/V · ZDR',
    speedLabel: '~85ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-10-09',
    popularityRank: 44,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clef-omni',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Apache-2.0 30B MoE (3B active) omnimodal decision model reading text, JSON, images, audio clips, and video on Cloudflare Workers AI ZDR free tier.',
  },
  {
    id: 'cloudflare/clairic-flash',
    name: 'Cloudflare Clairic Flash 9B',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Fast Typed Extract ZDR',
    powerScore: 87,
    specLabel: '65K · 9B · ZDR',
    speedLabel: '~40ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-11-18',
    popularityRank: 45,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clairic-flash',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Low-latency Nov 2026 9B Cloudflare Clairic Flash sibling for high-volume subagent typed extraction and calibrated estimation on Workers AI ZDR free tier.',
  },
  {
    id: 'cloudflare/clef-flash',
    name: 'Cloudflare Clef Flash 9B',
    family: 'cloudflare',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Ultra-Low-Latency Edge',
    powerScore: 86,
    specLabel: '24K · 9B · ZDR',
    speedLabel: '~35ms',
    accessMode: 'free-byok',
    resetSchedule: '00:00 UTC',
    license: 'Apache-2.0',
    releasedAt: '2026-10-01',
    popularityRank: 46,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: '@cf/cloudflare/clef-flash',
        zeroKyc: false,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Sub-40ms Apache-2.0 9B edge decision model tuned for high-throughput subagent routing and vision checks on Cloudflare Workers AI ZDR free tier.',
  },
  {
    id: 'antdigital/lingdt-decision-fast-1.0:free',
    name: 'Ant Digital LingDT Decision Fast',
    family: 'antdigital',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'SWE & Code Judge',
    powerScore: 85,
    specLabel: '32K · SWE Judge',
    speedLabel: '~60ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'Open Weights (Free)',
    releasedAt: '2026-11-26',
    popularityRank: 47,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'antdigital/lingdt-decision-fast-1.0:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Nov 2026 open-weight Ling-architecture decision model specialized for software engineering classification, code-review triage, and structured judgments on OpenRouter :free.',
  },
  {
    id: 'respan/span-01-lite:free',
    name: 'Respan Span-01 Lite',
    family: 'respan',
    modality: 'decision',
    tabGroup: 'decision',
    endpoint: '/v1/decisions',
    bestFor: 'Behavior Guard Judge',
    powerScore: 84,
    specLabel: 'Guard · OpenRouter',
    speedLabel: '~50ms',
    accessMode: 'openrouter-free',
    resetSchedule: '00:00 UTC',
    license: 'Proprietary (Free Tier)',
    releasedAt: '2026-09-25',
    popularityRank: 48,
    isSubagent: true,
    privacyPolicy: 'zdr',
    routes: [
      {
        provider: 'openrouter',
        upstreamModelId: 'respan/span-01-lite:free',
        zeroKyc: true,
        requiresUserCredential: true,
        privacyPolicy: 'zdr',
        priority: 1,
      },
    ],
    description:
      'Lightweight conversation-span behavior scorer and guardrail judge evaluating plain-text yes/no checks via 1-Click OpenRouter :free.',
  },
] as const;

/** All 14 live-verified strictly-2026 recurring $0 calibrated Decision / System One models (`tabGroup: 'decision'`). */
export const DECISION_MODELS: readonly WiresealMediaModel[] = MEDIA_MODELS.filter(
  (m) => m.tabGroup === 'decision',
);

export const MEDIA_SEMANTIC_ALIASES: readonly MediaSemanticAlias[] = [
  {
    id: 'wireseal/image',
    targetModelId: 'black-forest-labs/flux-3-image-klein',
    fallbackModelIds: [
      'black-forest-labs/flux-2-dev',
      'black-forest-labs/flux-2-klein-9b',
      'black-forest-labs/flux.2-klein-4b',
    ],
    modality: 'image',
    endpoint: '/v1/images/generations',
    description: 'Best available recurring $0 image generation & editing model.',
  },
  {
    id: 'wireseal/tts',
    targetModelId: 'google/gemini-3.8-flash-tts',
    fallbackModelIds: [
      'cartesia/sonic-3.6',
      'elevenlabs/eleven-v3',
      'fish-audio/s3-pro-free',
      'inworld/tts-2',
      'google/gemini-3.8-flash-lite-tts',
      'deepgram/aura-2-en',
      'vaaya/kokoro-82m',
      'canopylabs/orpheus-v1-english',
    ],
    modality: 'audio-tts',
    endpoint: '/v1/audio/speech',
    description: 'Best available recurring $0 text-to-speech & voice agent model.',
  },
  {
    id: 'wireseal/stt',
    targetModelId: 'google/gemini-transcribe-1',
    fallbackModelIds: [
      'elevenlabs/scribe-v3',
      'cartesia/ink-2',
      'deepgram/nova-3',
      'openai/whisper-large-v3-turbo',
    ],
    modality: 'audio-stt',
    endpoint: '/v1/audio/transcriptions',
    description: 'Best available recurring $0 speech-to-text transcription model.',
  },
  {
    id: 'wireseal/embed',
    targetModelId: 'nvidia/nemotron-3.5-embed-8b:free',
    fallbackModelIds: [
      'google/gemini-embedding-2',
      'cohere/embed-v5.0-pro',
      'qwen/qwen3-embedding-8b:free',
      'google/embeddinggemma-2',
      'cohere/embed-v5.0-fast',
      'nvidia/nemotron-3.5-embed-1b:free',
    ],
    modality: 'embeddings',
    endpoint: '/v1/embeddings',
    description: 'Best available recurring $0 multimodal embedding model.',
  },
  {
    id: 'wireseal/rerank',
    targetModelId: 'cohere/rerank-v5.0-pro',
    fallbackModelIds: [
      'nvidia/nemotron-3.5-rerank-8b',
      'cohere/rerank-v5.0-fast',
      'baai/bge-reranker-base-v2',
    ],
    modality: 'rerank',
    endpoint: '/v1/rerank',
    description: 'Best available recurring $0 cross-encoder RAG reranker.',
  },
  {
    id: 'wireseal/3d',
    targetModelId: 'microsoft/trellis',
    fallbackModelIds: [],
    modality: '3d',
    endpoint: '/v1/3d/generations',
    description: 'Best available zero-card recurring $0 text/image-to-3D .glb model.',
  },
  {
    id: 'wireseal/ocr',
    targetModelId: 'nvidia/nemotron-ocr-v2',
    fallbackModelIds: ['opentyphoon/typhoon-ocr-v1.5', 'moondream/moondream3.1-9b-a2b'],
    modality: 'ocr',
    endpoint: '/v1/ocr',
    description: 'Best available recurring $0 document & table OCR model.',
  },
  {
    id: 'wireseal/decision',
    targetModelId: 'perplexity/pplx-decider-v1.3:free',
    fallbackModelIds: [
      'google/gemini-decision-2',
      'cloudflare/clef-2',
      'cloudflare/clairic',
      'nvidia/nemotron-3.5-decision-8b',
      'langchain/raven-1:free',
    ],
    modality: 'decision',
    endpoint: '/v1/decisions',
    description:
      'Best available 2026 recurring $0 calibrated Decision / System One model with 4-provider failover.',
  },
] as const;

let _mediaModelsById: Map<string, WiresealMediaModel> | null = null;
let _mediaAliasesById: Map<string, MediaSemanticAlias> | null = null;

function getMediaModelsByIdMap(): Map<string, WiresealMediaModel> {
  if (!_mediaModelsById) {
    _mediaModelsById = new Map<string, WiresealMediaModel>(MEDIA_MODELS.map((m) => [m.id, m]));
  }
  return _mediaModelsById;
}

function getMediaAliasesByIdMap(): Map<string, MediaSemanticAlias> {
  if (!_mediaAliasesById) {
    _mediaAliasesById = new Map<string, MediaSemanticAlias>(
      MEDIA_SEMANTIC_ALIASES.map((a) => [a.id, a]),
    );
  }
  return _mediaAliasesById;
}

export function getMediaModelById(id: string): WiresealMediaModel | undefined {
  return getMediaModelsByIdMap().get(id.trim());
}

export function resolveMediaModelOrAlias(id: string): {
  readonly model: WiresealMediaModel;
  readonly alias: MediaSemanticAlias | null;
} | null {
  const trimmed = id.trim();
  const alias = getMediaAliasesByIdMap().get(trimmed);
  if (alias) {
    const target = getMediaModelsByIdMap().get(alias.targetModelId);
    if (!target) return null;
    return { model: target, alias };
  }
  const direct = getMediaModelsByIdMap().get(trimmed);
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
