// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  type WiresealModel,
} from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import type { SeoFaqItem } from '@/lib/seo-guides-data';

export type ModelFamilySlug =
  | 'gpt-6-api'
  | 'deepseek-api'
  | 'qwen-api'
  | 'gemini-api'
  | 'glm-api';

export interface ModelFamilyHub {
  readonly family: ModelFamilySlug;
  readonly shortTitle: string;
  readonly familyLabel: string;
  readonly title: string;
  readonly headline: string;
  readonly metaDescription: string;
  readonly keywords: readonly string[];
  readonly matchLlm: (model: WiresealModel) => boolean;
  readonly matchMedia?: (model: WiresealMediaModel) => boolean;
  readonly faqs: readonly SeoFaqItem[];
}

export const MODEL_FAMILY_HUBS: readonly ModelFamilyHub[] = [
  {
    family: 'gpt-6-api',
    shortTitle: 'Free GPT-6 API',
    familyLabel: 'OpenAI GPT-6',
    title: 'Free GPT-6 API — Sol, Terra & Luna Zero-Card Access',
    metaDescription:
      'Access GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.1 Terra & GPT-6 Luna free with zero credit card via Wireseal: 1M context, :never-stop failover & Ed25519 receipts.',
    headline: 'Free GPT-6 API — Verified Zero-Card Routes & Failover',
    keywords: [
      'free GPT-6 API',
      'GPT-6.2 Sol free API',
      'GPT-6.1 Terra free API no credit card',
      'OpenAI compatible free GPT-6 endpoint',
    ],
    matchLlm: (m) => m.id.startsWith('openai/gpt-6') || m.family === 'gpt-6',
    faqs: [
      {
        question: 'How can I call GPT-6 models free without a credit card?',
        answer:
          'Wireseal routes GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.1 Terra, and GPT-6 Luna through CoArena Free (Google sign-in, zero credit card, 30 RPM / 2 concurrent, explicit dataset-licensing opt-in) behind your $0.00 wsl_live_ key with 0% BYOK markup.',
      },
      {
        question: 'Are free GPT-6 routes Zero Data Retention (ZDR)?',
        answer:
          'No — CoArena Free requires explicit dataset-licensing opt-in and is labeled Non-ZDR / Trains in Wireseal. Never send proprietary secrets without :redact, and use :zdr routes (DeepSeek V4.1 Flash, GLM-5.3, Qwen3.8, Gemma 4) for private repos.',
      },
      {
        question: 'What happens if GPT-6 hits a concurrency or rate limit?',
        answer:
          'Appending :never-stop (e.g. openai/gpt-6.2-sol:never-stop) cascades automatically across peer frontier models on separate providers without breaking OpenAI or Anthropic SDK clients.',
      },
    ],
  },
  {
    family: 'deepseek-api',
    shortTitle: 'Free DeepSeek API',
    familyLabel: 'DeepSeek V4',
    title: 'Free DeepSeek API — V4.1 Flash & V4 Pro (No Card)',
    metaDescription:
      'Call DeepSeek V4.1 Flash (1M ctx) & V4 Pro free without a credit card. OpenAI & Anthropic compatible, ZDR routing, 429 failover & 0% BYOK markup.',
    headline: 'Free DeepSeek API — Multi-Pool ZDR & 1M-Context Routes',
    keywords: [
      'free DeepSeek API',
      'DeepSeek V4.1 Flash free API',
      'DeepSeek ZDR free API no credit card',
      'DeepSeek OpenAI compatible free gateway',
    ],
    matchLlm: (m) => m.id.startsWith('deepseek/') || m.family.startsWith('deepseek'),
    faqs: [
      {
        question: 'Which zero-card providers serve DeepSeek V4.1 Flash with Zero Data Retention?',
        answer:
          'DeepSeek V4.1 Flash 1214 and 1017 run on multiple strict ZDR zero-card pools including Munito EU ZDR (1M TPD), TokenRouter (PaleBlueDot), and Vaaya AI (200K TPD), plus non-ZDR failover on AMD Token Factory (2-day rolling retention, no training). Append :zdr to enforce fail-closed HTTP 422.',
      },
      {
        question: 'How do I stack DeepSeek free quotas across multiple providers?',
        answer:
          'Connect Munito, TokenRouter, Vaaya, Kado (1,000 RPD), DL.new (10M tok/wk), and OrcaRouter in /keys, then call deepseek/deepseek-v4.1-flash-1214:never-stop — Wireseal rotates automatically on HTTP 429.',
      },
      {
        question: 'Does DeepSeek V4.1 Flash work with Claude Code and Cursor?',
        answer:
          'Yes. Wireseal translates DeepSeek tool calls seamlessly across both OpenAI /v1/chat/completions (Cursor, Cline, Aider) and native Anthropic /v1/messages (Claude Code) with Anti-StealC validation.',
      },
    ],
  },
  {
    family: 'qwen-api',
    shortTitle: 'Free Qwen API',
    familyLabel: 'Alibaba Qwen',
    title: 'Free Qwen API — Qwen4 & Qwen3.8 Zero-Card',
    metaDescription:
      'Run Qwen4 35B-A3B (1M ctx), Qwen3.8 27B (450 tok/s ZDR on Groq & Cloudflare), Qwen3.5 397B & Qwen3 Embeddings free with zero card and Ed25519 receipts.',
    headline: 'Free Qwen API — Fast ZDR & 1M-Context Zero-Card Pools',
    keywords: [
      'free Qwen API',
      'Qwen4 free API no credit card',
      'Qwen3.8 27B Groq Cloudflare free API',
      'free Qwen3 embeddings API',
    ],
    matchLlm: (m) => m.id.startsWith('qwen/') || m.family.startsWith('qwen'),
    matchMedia: (m) => m.id.startsWith('qwen/'),
    faqs: [
      {
        question: 'Which free Qwen models offer the fastest Zero Data Retention speed?',
        answer:
          'Qwen3.8 27B runs ZDR across Groq Free (~450 tok/s), Cloudflare Workers AI (10,000 Neurons/day), and Synap402 US ZDR (with non-ZDR failover on AMD Token Factory — 2-day rolling retention, no training) — ideal for autocomplete, subagents, and low-latency chat.',
      },
      {
        question: 'Is Qwen4 35B-A3B (1M context) available without a credit card?',
        answer:
          'Yes. Wireseal routes qwen/qwen4-35b-a3b across NVIDIA NIM, Harvard FreeInference, Kitani, AI Horde, AMD Token Factory (2-day retention, no training, non-ZDR), and ModelScope with automatic failover.',
      },
      {
        question: 'Does Wireseal also serve free Qwen embeddings?',
        answer:
          'Yes. qwen/qwen3-embedding-8b:free is available on POST /v1/embeddings across Vaaya AI (1M TPD ZDR) and Gonka Broker (~6M embed tok/mo).',
      },
    ],
  },
  {
    family: 'gemini-api',
    shortTitle: 'Free Gemini API',
    familyLabel: 'Google Gemini',
    title: 'Free Gemini API — 1M Context, TTS, STT & Decisions',
    metaDescription:
      'Route Gemini Helium, 4 Hydrogen, 3.8 Flash, TTS/STT, Embeddings & Decision models via Wireseal with :never-stop failover & Ed25519 receipts.',
    headline: 'Free Gemini API — OpenAI & Anthropic Compatible Zero-Card Access',
    keywords: [
      'free Gemini API',
      'Gemini 4 Hydrogen free API',
      'Gemini Helium free OpenAI compatible API',
      'Google AI Studio free API gateway',
    ],
    matchLlm: (m) => m.id.startsWith('google/gemini') || m.family.startsWith('gemini'),
    matchMedia: (m) => m.id.startsWith('google/gemini'),
    faqs: [
      {
        question: 'Why route Google AI Studio Gemini keys through Wireseal?',
        answer:
          'Wireseal exposes Gemini LLMs, TTS, STT, Embeddings, and 10K-RPD Decision models over standard OpenAI (/v1), Anthropic (/v1/messages), and MCP (/mcp) APIs, adds :never-stop failover when Google AI Studio throttles, scrubs secrets via :redact, and signs Ed25519 receipts.',
      },
      {
        question: 'Does Google AI Studio’s free tier train on prompts?',
        answer:
          'Yes. Wireseal labels Google AI Studio transparently as upstream-trains. Use :redact to mask secrets in RAM before egress, or append :zdr to route to Zero Data Retention alternatives like Gemma 4 on OpenRouter/Cloudflare ZDR.',
      },
      {
        question: 'What multimodal Gemini models are included on the same key?',
        answer:
          'Your single Google AI Studio key unlocks Gemini 3.8 Flash TTS, Gemini Transcribe 1 (8h audio STT), Gemini Embedding 2 (5-modal), and Gemini Decision 1 & 2 (10,000 RPD calibrated decisions).',
      },
    ],
  },
  {
    family: 'glm-api',
    shortTitle: 'Free GLM API',
    familyLabel: 'Z.ai GLM-5',
    title: 'Free GLM-5 API — GLM-5.3 (753B MoE) & Flash Zero-Card',
    metaDescription:
      'Use Z.ai GLM-5.3 (753B MoE, 1M ctx) & GLM-5.3 Flash free across OpenRouter ZDR, NVIDIA NIM, OrcaRouter, Runcrate & AMD ROCm with :never-stop & 0% markup.',
    headline: 'Free GLM-5 API — 753B MoE & Flash Zero-Card Routes',
    keywords: [
      'free GLM API',
      'GLM-5.3 free API no credit card',
      'GLM-5.3 Flash free API',
      'Z.ai GLM OpenAI Anthropic compatible gateway',
    ],
    matchLlm: (m) => m.id.startsWith('z-ai/glm') || m.family.startsWith('glm'),
    faqs: [
      {
        question: 'Can I call GLM-5.3 (753B MoE) with 1-Click OAuth and Zero Data Retention?',
        answer:
          'Yes. z-ai/glm-5.3:free connects via 1-Click OpenRouter Free OAuth (ZDR) and stacks Runcrate, Waterfall, and LLMTR behind the same wsl_live_ key with 0% BYOK markup.',
      },
      {
        question: 'Where does GLM-5.3 Flash run with 1M context for free?',
        answer:
          'z-ai/glm-5.3-flash routes across 7 zero-card pools — NVIDIA NIM, OrcaRouter (1-Click OAuth), Harvard FreeInference, AMD Token Factory (2-day retention, no training, non-ZDR), Runcrate, Gonka Broker, and Malibu Community Pool.',
      },
      {
        question: 'Is GLM-5.3 good for Claude Code, Cursor, and autonomous SWE?',
        answer:
          'Yes. GLM-5.3 offers a 1M-token context window, strong tool calling protected by Wireseal’s Anti-StealC firewall, and pairs cleanly with :never-stop:compact:redact.',
      },
    ],
  },
];

export function getModelFamilyHub(family: string): ModelFamilyHub | undefined {
  return MODEL_FAMILY_HUBS.find((hub) => hub.family === family);
}

export function getFamilyModels(hub: ModelFamilyHub): readonly WiresealModel[] {
  return ALL_MODELS.filter(hub.matchLlm).sort((a, b) => a.popularityRank - b.popularityRank);
}

export function getFamilyMediaModels(hub: ModelFamilyHub): readonly WiresealMediaModel[] {
  if (!hub.matchMedia) return [];
  return MEDIA_MODELS.filter(hub.matchMedia).sort((a, b) => a.popularityRank - b.popularityRank);
}
