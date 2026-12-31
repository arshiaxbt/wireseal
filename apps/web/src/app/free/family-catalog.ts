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
    title: 'Free GPT-6 API: Zero-Card Access & Failover',
    metaDescription:
      'Access GPT-6 Luna free with zero credit card via Wireseal: 1M context, :never-stop failover & Ed25519 receipts.',
    headline: 'Free GPT-6 API: Verified Zero-Card Routes & Failover',
    keywords: [
      'free GPT-6 API',
      'GPT-6 Luna free API',
      'OpenAI compatible free GPT-6 endpoint',
    ],
    matchLlm: (m) => m.id.startsWith('openai/gpt-6') || m.family === 'gpt-6',
    faqs: [
      {
        question: 'How can I call GPT-6 models free without a credit card?',
        answer:
          'Wireseal routes GPT-6 Luna (openai/gpt-6-luna) through verified zero-card recurring pools behind your $0.00 wsl_live_ key with 0% BYOK markup.',
      },
      {
        question: 'Are free GPT-6 routes Zero Data Retention (ZDR)?',
        answer:
          'No — free GPT-6 Luna community routes are labeled Non-ZDR in Wireseal. Never send proprietary secrets without :redact, and use verified Cloudflare Workers AI :zdr routes (Qwen3.8 27B, Gemma 4 26B) for private repos.',
      },
      {
        question: 'What happens if GPT-6 hits a concurrency or rate limit?',
        answer:
          'Appending :never-stop (e.g. openai/gpt-6-luna:never-stop) cascades automatically across peer models on separate providers without breaking OpenAI or Anthropic SDK clients.',
      },
    ],
  },
  {
    family: 'deepseek-api',
    shortTitle: 'Free DeepSeek API',
    familyLabel: 'DeepSeek V4',
    title: 'Free DeepSeek API: V4.1 Flash & V4 Pro (No Card)',
    metaDescription:
      'Call DeepSeek V4.1 Flash (1M ctx) & V4 Pro free without a credit card. OpenAI & Anthropic compatible, ZDR routing, 429 failover & 0% BYOK markup.',
    headline: 'Free DeepSeek API: Multi-Pool ZDR & 1M-Context Routes',
    keywords: [
      'free DeepSeek API',
      'DeepSeek V4.1 Flash free API',
      'DeepSeek ZDR free API no credit card',
      'DeepSeek OpenAI compatible free gateway',
    ],
    matchLlm: (m) => m.id.startsWith('deepseek/') || m.family.startsWith('deepseek'),
    faqs: [
      {
        question: 'Are free DeepSeek V4.1 Flash routes classified as strict Zero Data Retention?',
        answer:
          'Munito documents default synchronous EU Zero Data Retention (no prompt/output storage, no training) for DeepSeek V4.1 Flash, so deepseek/deepseek-v4.1-flash-1214:zdr and deepseek/deepseek-v4.1-flash-1017:zdr fail-closed route strictly to Munito. Non-ZDR pools such as TokenRouter and Vaaya are automatically excluded when :zdr is active (use :redact when routing to non-ZDR pools).',
      },
      {
        question: 'How do I stack DeepSeek free quotas across multiple providers?',
        answer:
          'Connect Munito, TokenRouter, Vaaya, Kado (1,000 RPD), DL.new (10M tok/wk), and OrcaRouter in /keys, then call deepseek/deepseek-v4.1-flash-1214:never-stop — Wireseal rotates automatically on HTTP 429.',
      },
      {
        question: 'Does DeepSeek V4.1 Flash work with Claude Code and Grok Build?',
        answer:
          'Yes. Wireseal translates DeepSeek tool calls seamlessly across both OpenAI /v1/chat/completions (Grok Build, Cline, Aider) and native Anthropic /v1/messages (Claude Code) with Anti-StealC validation.',
      },
    ],
  },
  {
    family: 'qwen-api',
    shortTitle: 'Free Qwen API',
    familyLabel: 'Alibaba Qwen',
    title: 'Free Qwen API: Qwen4 & Qwen3.8 Zero-Card',
    metaDescription:
      'Call Qwen4 35B-A3B, Qwen3.8 27B and Qwen3 Embeddings with a free API key. Check compatible providers and enforce ZDR with a model suffix.',
    headline: 'Free Qwen API: Fast ZDR & 1M-Context Zero-Card Pools',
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
        question: 'How do I request Zero Data Retention with Qwen?',
        answer:
          'Append :zdr to require a verified zero-retention route. For qwen/qwen3.8-27b:zdr, Cloudflare Workers AI serves Qwen3.8 statelessly without storing prompts. Groq and non-ZDR pools are automatically excluded.',
      },
      {
        question: 'Is Qwen4 35B-A3B (1M context) available without a credit card?',
        answer:
          'Yes. Use qwen/qwen4-35b-a3b and check its route table for available providers. The AMD Token Factory route has a two-day retention window.',
      },
      {
        question: 'Does Wireseal also serve free Qwen embeddings?',
        answer:
          'Yes. Use qwen/qwen3-embedding-0.6b:zdr on POST /v1/embeddings via Cloudflare Workers AI (Apache-2.0, stateless ZDR, 8,192 max input tokens, max 32 items per batch) or qwen/qwen3-embedding-8b:free via Vaaya (non-ZDR). Pin the same model for indexing and querying.',
      },
    ],
  },
  {
    family: 'gemini-api',
    shortTitle: 'Free Gemini API',
    familyLabel: 'Google Gemini',
    title: 'Free Gemini API: 1M Context, TTS, STT & Decisions',
    metaDescription:
      'Route Gemini Helium, 4 Hydrogen, 3.8 Flash, TTS/STT, Embeddings & Decision models via Wireseal with :never-stop failover & Ed25519 receipts.',
    headline: 'Free Gemini API: OpenAI & Anthropic Compatible Zero-Card Access',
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
          'Wireseal classifies the free Google AI Studio route as upstream-trains and excludes it from :zdr. For a strict alternative, choose google/gemma-4-26b-a4b-it:free:zdr with a matching provider, such as Cloudflare Workers AI.',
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
    title: 'Free GLM-5 API: GLM-5.3 (753B MoE) & Flash Zero-Card',
    metaDescription:
      'Compare free GLM-5.3 and GLM-5.3 Flash routes, enforce strict retention on Flash and configure Never-Stop failover with 0% BYOK markup.',
    headline: 'Free GLM-5 API: 753B MoE & Flash Zero-Card Routes',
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
          'Wireseal supports z-ai/glm-5.3:free through OpenRouter OAuth and z-ai/glm-4.7-flash:zdr via Cloudflare Workers AI (stateless ZDR, MIT). Requests carrying :zdr fail closed (HTTP 422) whenever no verified ZDR route is available.',
      },
      {
        question: 'Where does GLM-5.3 Flash run with 1M context for free?',
        answer:
          'See the GLM-5.3 Flash row for current providers. Use :zdr to restrict the request to eligible routes, or :never-stop to opt into model failover.',
      },
      {
        question: 'Is GLM-5.3 good for Claude Code, Grok Build, and autonomous SWE?',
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
