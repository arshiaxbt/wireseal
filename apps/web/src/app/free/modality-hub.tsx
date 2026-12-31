// SPDX-License-Identifier: AGPL-3.0-only

import { PY_IMAGE_OUTPUT, TS_IMAGE_OUTPUT } from '@/lib/media-example-output';
import { directoryLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import * as React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { PROVIDER_METADATA, type ProviderMetadata, type UpstreamProviderId } from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type MediaModality,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
import { summarizeRoutePrivacy } from '@/lib/model-availability';
import { getModelPageHref } from '@/lib/model-slugs';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  getProviderAccessLabel,
  SEO_API_URL,
  SEO_APP_URL,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { formatProviderShort } from '@/lib/catalog-utils';
import { BrandIcon, getModelBrandKey } from '@/components/brand-icon';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';

export interface ModalityHubConfig {
  readonly slug:
    | 'free-tts-api'
    | 'free-stt-whisper-api'
    | 'free-ocr-api'
    | 'free-image-api'
    | 'free-embeddings-rerank-api';
  readonly modalities: readonly MediaModality[];
  readonly shortTitle: string;
  readonly title: string;
  readonly headline: string;
  readonly metaDescription: string;
  readonly endpointLabel: string;
  readonly semanticAliases: readonly string[];
  readonly keywords: readonly string[];
  readonly sdkTsTitle: string;
  readonly sdkTsCode: string;
  readonly pythonTitle: string;
  readonly pythonCode: string;
  readonly curlCode: string;
  readonly faqs: readonly SeoFaqItem[];
}

export const MULTIMODAL_HUB_CONFIGS: Readonly<Record<ModalityHubConfig['slug'], ModalityHubConfig>> = {
  'free-tts-api': {
    slug: 'free-tts-api',
    modalities: ['audio-tts'],
    shortTitle: 'Free TTS API',
    title: 'Free TTS API — Zero-Card Text-to-Speech Models',
    metaDescription:
      'Free recurring $0.00 Text-to-Speech APIs via POST /v1/audio/speech: ElevenLabs, Cartesia, Gemini TTS, Aura-2, Kokoro & Orpheus. No card.',
    headline: 'Free Text-to-Speech (TTS) API — Zero-Card Recurring Providers',
    endpointLabel: 'POST /v1/audio/speech',
    semanticAliases: ['wireseal/tts'],
    keywords: [
      'free TTS API',
      'free text to speech API no credit card',
      'OpenAI compatible free TTS API',
      'free ElevenLabs Cartesia Kokoro Orpheus API',
    ],
    sdkTsTitle: '@wireseal/sdk (TypeScript)',
    sdkTsCode: `import { createWiresealClient } from "@wireseal/sdk";
import { writeFile } from "node:fs/promises";

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });

const audio = await client.audio.speech({
  model: "wireseal/tts", // or "deepgram/aura-2-en:zdr"
  voice: "alloy",
  input: "Verified free speech synthesis over Wireseal.",
});
await writeFile("speech.mp3", audio.data);
console.log(audio.meta.receiptId, audio.meta.servedProvider);`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
audio = client.audio_speech(
    "Verified free speech synthesis over Wireseal.",
    model="wireseal/tts",
    voice="alloy",
)
Path("speech.mp3").write_bytes(audio.content)
print(audio.meta.receipt_id, audio.meta.served_provider)`,
    curlCode: `curl ${SEO_API_URL}/v1/audio/speech \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/tts","voice":"alloy","input":"Hello from Wireseal."}' \\
  --output speech.mp3`,
    faqs: [
      {
        question: 'Which free Text-to-Speech APIs require no credit card?',
        answer:
          'Use POST /v1/audio/speech for free speech generation from providers such as ElevenLabs, Cartesia, Cloudflare Workers AI, Vaaya or Groq. Each provider has its own voices and usage limits.',
      },
      {
        question: 'Which free TTS models support Zero Data Retention (ZDR)?',
        answer:
          'Try deepgram/aura-2-en:zdr on Cloudflare Workers AI, or use wireseal/tts:zdr to route strictly to verified ZDR TTS providers (non-ZDR pools like Vaaya are excluded on :zdr).',
      },
      {
        question: 'Is Wireseal TTS drop-in compatible with OpenAI audio.speech?',
        answer:
          'Yes. Point any OpenAI SDK client or Open WebUI TTS engine to https://api.wireseal.dev/v1 and call /v1/audio/speech with model wireseal/tts or any specific TTS model slug.',
      },
    ],
  },
  'free-stt-whisper-api': {
    slug: 'free-stt-whisper-api',
    modalities: ['audio-stt'],
    shortTitle: 'Free STT & Whisper API',
    title: 'Free Speech-to-Text & Whisper API — Zero-Card Audio',
    metaDescription:
      'Transcribe audio with the free Whisper Large v3 Turbo API. Compare Groq, Cloudflare Workers AI and Vaaya routes and choose a ZDR option.',
    headline: 'Free Speech-to-Text (STT) & Whisper API — Zero-Card Pools',
    endpointLabel: 'POST /v1/audio/transcriptions',
    semanticAliases: ['wireseal/stt'],
    keywords: [
      'free Whisper API',
      'free speech to text API no credit card',
      'OpenAI compatible free transcription API',
      'Whisper Large v3 Turbo free API',
    ],
    sdkTsTitle: '@wireseal/sdk (TypeScript)',
    sdkTsCode: `import { createWiresealClient } from "@wireseal/sdk";
import { readFile } from "node:fs/promises";

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
// Download sample: ${SEO_APP_URL}/samples/speech-sample.wav
const bytes = await readFile("speech-sample.wav");

const { data, meta } = await client.audio.transcriptions({
  model: "openai/whisper-large-v3-turbo:zdr", // or "wireseal/stt"
  file: bytes,
  filename: "speech-sample.wav",
  contentType: "audio/wav",
});
console.log(data.text, meta.servedProvider, meta.receiptId);`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
# Sample asset: ${SEO_APP_URL}/samples/speech-sample.wav
res = client.audio_transcriptions(
    Path("speech-sample.wav"),
    content_type="audio/wav",
    model="openai/whisper-large-v3-turbo",
    zdr=True,
)
print(res.data["text"], res.meta.receipt_id)`,
    curlCode: `curl -sLO ${SEO_APP_URL}/samples/speech-sample.wav && \\
curl ${SEO_API_URL}/v1/audio/transcriptions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -F "model=openai/whisper-large-v3-turbo:zdr" \\
  -F "file=@speech-sample.wav"`,
    faqs: [
      {
        question: 'How can I run Whisper Large v3 Turbo free without a credit card?',
        answer:
          'POST audio to /v1/audio/transcriptions with openai/whisper-large-v3-turbo:zdr to route strictly through Cloudflare Workers AI (stateless ZDR). Without :zdr, Wireseal can also route through Groq or Vaaya.',
      },
      {
        question: 'Which free STT models handle long recordings or multilingual audio?',
        answer:
          'Google Gemini Transcribe 1 supports up to 8-hour audio inputs on Google AI Studio, ElevenLabs Scribe v3 covers 90+ languages (10K credits/mo), Cartesia Ink-2 covers 44 languages, and Deepgram Nova-3 runs ZDR on Cloudflare Workers AI.',
      },
      {
        question: 'Does Wireseal store uploaded audio files?',
        answer:
          'No. Wireseal streams multipart audio directly to your connected upstream provider in edge memory and stores zero audio or transcript payloads.',
      },
    ],
  },
  'free-ocr-api': {
    slug: 'free-ocr-api',
    modalities: ['ocr'],
    shortTitle: 'Free OCR API',
    title: 'Free Document OCR API — Zero-Card Structured Parsing',
    metaDescription:
      'Extract text with POST /v1/ocr. Compare Moondream, Typhoon and Nemotron OCR and choose a zero-card route for document parsing.',
    headline: 'Free Document & Layout OCR API — Zero-Card Providers',
    endpointLabel: 'POST /v1/ocr',
    semanticAliases: ['wireseal/ocr'],
    keywords: [
      'free OCR API',
      'free document OCR API no credit card',
      'free PDF invoice OCR API',
      'Moondream Typhoon Nemotron OCR API',
    ],
    sdkTsTitle: '@wireseal/sdk (TypeScript)',
    sdkTsCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });

const { data, meta } = await client.ocr.create({
  model: "moondream/moondream3.1-9b-a2b:zdr", // or "wireseal/ocr"
  image_url: "${SEO_APP_URL}/samples/invoice-sample.png",
});
console.log(data.markdown ?? data.text, meta.receiptId);`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
res = client.ocr(
    "${SEO_APP_URL}/samples/invoice-sample.png",
    model="wireseal/ocr",
    zdr=True,
)
print(res.data.get("markdown") or res.data.get("text"), res.meta.receipt_id)`,
    curlCode: `curl ${SEO_API_URL}/v1/ocr \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/ocr:zdr","image_url":"${SEO_APP_URL}/samples/invoice-sample.png"}'`,
    faqs: [
      {
        question: 'Which free OCR APIs support Zero Data Retention for sensitive documents?',
        answer:
          'Wireseal routes moondream/moondream3.1-9b-a2b:zdr strictly to Cloudflare Workers AI and Moondream Cloud (both document direct Zero Data Retention with no training). Non-ZDR OCR providers such as OCR.space, OpenTyphoon, and NVIDIA NIM are automatically excluded when :zdr is active.',
      },
      {
        question: 'Can I cache repeated OCR calls or redact PII from OCR prompts?',
        answer:
          'Use :redact to mask recognized text patterns in the request. It cannot remove sensitive content from an image. Using :redact or :zdr bypasses the response cache.',
      },
      {
        question: 'What are the highest-throughput free OCR tiers on Wireseal?',
        answer:
          'OpenTyphoon (SCB 10X) provides 200 RPM / 5 RPS on Typhoon OCR v1.5, NVIDIA NIM offers ~40 RPM on Nemotron OCR v2, and Moondream 3.1 stacks Cloudflare Workers AI (ZDR) + Moondream Cloud (logs-no-train).',
      },
    ],
  },
  'free-image-api': {
    slug: 'free-image-api',
    modalities: ['image'],
    shortTitle: 'Free Image Generation API',
    title: 'Free FLUX Image API — Zero-Card Endpoint',
    metaDescription:
      'Generate images free via OpenAI-compatible POST /v1/images/generations: FLUX.3 Klein, FLUX.2 [dev] ZDR, FLUX.2 Klein 9B & 4B across Cloudflare, CLōD & NIM.',
    headline: 'Free Image Generation API — FLUX.3 & FLUX.2 Zero-Card Pools',
    endpointLabel: 'POST /v1/images/generations',
    semanticAliases: ['wireseal/image'],
    keywords: [
      'free image generation API',
      'free FLUX API no credit card',
      'OpenAI compatible free image API',
      'Cloudflare Workers AI FLUX free API',
    ],
    sdkTsTitle: '@wireseal/sdk (TypeScript)',
    sdkTsCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });

const res = await client.images.generate({
  model: "black-forest-labs/flux-2-dev:zdr", // or "wireseal/image"
  prompt: "Minimal obsidian glass prism on matte slate surface, studio lighting",
  size: "1024x1024",
});
${TS_IMAGE_OUTPUT}`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
res = client.images_generate(
    "Minimal obsidian glass prism on matte slate surface, studio lighting",
    model="black-forest-labs/flux-2-dev",
    size="1024x1024",
    zdr=True,
)
${PY_IMAGE_OUTPUT}`,
    curlCode: `curl ${SEO_API_URL}/v1/images/generations \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/image","prompt":"Minimal obsidian prism","size":"1024x1024"}'`,
    faqs: [
      {
        question: 'Which FLUX image models run free without a credit card?',
        answer:
          'POST /v1/images/generations supports FLUX.3 Image Klein via NVIDIA NIM and FLUX.2 models via Cloudflare Workers AI. FLUX.2 [dev] also has a CLōD route.',
      },
      {
        question: 'How does ZDR work on free image generation?',
        answer:
          'Append :zdr to restrict image generation to routes the catalog marks as eligible. For example, black-forest-labs/flux-2-dev:zdr supports Cloudflare Workers AI and CLōD.',
      },
      {
        question: 'Can coding agents or MCP hosts generate images through Wireseal?',
        answer:
          'Yes. Wireseal exposes POST /v1/images/generations for OpenAI SDKs and Open WebUI plus the wireseal_image MCP tool at https://api.wireseal.dev/mcp.',
      },
    ],
  },
  'free-embeddings-rerank-api': {
    slug: 'free-embeddings-rerank-api',
    modalities: ['embeddings', 'rerank'],
    shortTitle: 'Free Embeddings & Rerank API',
    title: 'Free Embeddings & Rerank API — Zero-Card RAG Stack',
    metaDescription:
      'Free RAG stack via /v1/embeddings & /v1/rerank: Gemini Embedding 2, Cohere v5, Nemotron 3.5, Qwen3 8B, EmbeddingGemma 2 & BGE ZDR.',
    headline: 'Free Embeddings & Cross-Encoder Rerank API — Zero-Card RAG',
    endpointLabel: 'POST /v1/embeddings · /v1/rerank',
    semanticAliases: ['wireseal/embed', 'wireseal/rerank'],
    keywords: [
      'free embeddings API',
      'free rerank API no credit card',
      'free RAG API OpenAI compatible',
      'free Cohere Gemini Nemotron Qwen3 embeddings API',
    ],
    sdkTsTitle: '@wireseal/sdk (TypeScript)',
    sdkTsCode: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });

const emb = await client.embeddings.create({
  model: "wireseal/embed:zdr",
  input: ["RFC 6962 C2SP Merkle inclusion proof"],
});

const ranked = await client.rerank.create({
  model: "wireseal/rerank:zdr",
  query: "cryptographic model verification",
  documents: ["Unverified proxy", "Ed25519 signed receipt in C2SP Merkle log"],
});
console.log(emb.data.data[0]?.embedding.length, ranked.data.results[0]);`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")

emb = client.embeddings(
    model="wireseal/embed",
    input_data="RFC 6962 C2SP Merkle inclusion proof",
    zdr=True,
)
ranked = client.rerank(
    "cryptographic model verification",
    ["Unverified proxy", "Ed25519 signed receipt in C2SP Merkle log"],
    model="wireseal/rerank",
    zdr=True,
)
print(len(emb.data["data"][0]["embedding"]), ranked.data["results"])`,
    curlCode: `curl ${SEO_API_URL}/v1/rerank \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/rerank:zdr",
    "query": "Ed25519 cryptographic receipts",
    "documents": ["Unverified proxy", "Per-response Ed25519 signature + C2SP Merkle"]
  }'`,
    faqs: [
      {
        question: 'Which free embedding & reranker models support Zero Data Retention (ZDR)?',
        answer:
          'For strict ZDR embeddings, use google/embeddinggemma-2:zdr on Cloudflare Workers AI. For strict ZDR reranking, use baai/bge-reranker-base-v2:zdr on Cloudflare Workers AI.',
      },
      {
        question: 'Does Wireseal support edge caching and secret redaction on RAG endpoints?',
        answer:
          'Yes. Both /v1/embeddings and /v1/rerank support :cache ($0 Cloudflare Edge exact-match cache for deterministic repeat queries) and :redact (RAM-only secret scrubbing before upstream indexing).',
      },
      {
        question: 'Are Wireseal embeddings compatible with LangChain, LlamaIndex, and Continue.dev?',
        answer:
          'Yes. POST /v1/embeddings implements the standard OpenAI embeddings schema so OpenAIEmbeddings(base_url="https://api.wireseal.dev/v1") works as a drop-in across every RAG framework.',
      },
    ],
  },
};

export const MULTIMODAL_HUB_LIST: readonly ModalityHubConfig[] = Object.values(
  MULTIMODAL_HUB_CONFIGS,
);

export function buildModalityHubMetadata(config: ModalityHubConfig): Metadata {
  const baseMeta = buildSeoMetadata({
    title: config.title,
    description: config.metaDescription,
    canonicalPath: `/${config.slug}`,
    ogImageAlt: `${config.shortTitle} — Verified Free Zero-Card Models on Wireseal`,
    keywords: config.keywords,
  });
  return {
    ...baseMeta,
    openGraph: {
      ...baseMeta.openGraph,
      images: [
        {
          url: OG_IMAGE_URL,
          width: 1200,
          height: 630,
          alt: `${config.shortTitle} — Verified Free Zero-Card Models on Wireseal`,
        },
      ],
    },
    twitter: {
      ...baseMeta.twitter,
      images: [OG_IMAGE_URL],
    },
  };
}

function getHubModels(modalities: readonly MediaModality[]): readonly WiresealMediaModel[] {
  return MEDIA_MODELS.filter((m) => modalities.includes(m.modality)).sort(
    (a, b) => a.popularityRank - b.popularityRank,
  );
}

function getHubProviders(
  models: readonly WiresealMediaModel[],
): ReadonlyArray<{ readonly provider: ProviderMetadata; readonly modelCount: number }> {
  const counts = new Map<UpstreamProviderId, number>();
  for (const model of models) {
    const seen = new Set<UpstreamProviderId>();
    for (const route of model.routes) {
      if (!seen.has(route.provider)) {
        seen.add(route.provider);
        counts.set(route.provider, (counts.get(route.provider) ?? 0) + 1);
      }
    }
  }
  const rows: Array<{ readonly provider: ProviderMetadata; readonly modelCount: number }> = [];
  for (const [id, modelCount] of counts.entries()) {
    const provider = PROVIDER_METADATA[id];
    if (provider) {
      rows.push({ provider, modelCount });
    }
  }
  return rows.sort((a, b) => b.modelCount - a.modelCount || a.provider.name.localeCompare(b.provider.name));
}

export function ModalityHubPage({ config }: { readonly config: ModalityHubConfig }) {
  const models = getHubModels(config.modalities);
  const providers = getHubProviders(models);
  const zdrModelCount = models.filter((m) => m.routes.some((r) => r.privacyPolicy === 'zdr')).length;
  const siblingHubs = MULTIMODAL_HUB_LIST.filter((hub) => hub.slug !== config.slug);

  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: `/${config.slug}`,
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Free AI APIs', path: '/free-ai-api' },
      { name: config.shortTitle, path: `/${config.slug}` },
    ],
    headline: config.headline,
    description: config.metaDescription,
    faqs: config.faqs,
  });

  return (
    <div className={directoryLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <Link href="/free-ai-api" className="hover:text-foreground">
            Free APIs
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {config.shortTitle}
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header + 4-Cell Spec Strip */}
      <header className="space-y-1.5 border-b border-border pb-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className={pageTitle}>{config.headline}</h1>
            <p className={pageSubtitle}>{config.metaDescription}</p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/keys"
              className="cta-glint instrument-press inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
            >
              <KeyRound className="size-3.5" aria-hidden="true" />
              <span>Get Free Key</span>
            </Link>
            <Link
              href="/models"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>All Models</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Free Models</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">
              {models.length}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Pools</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {providers.length}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">ZDR-Capable</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-verified tabular-nums">
              {zdrModelCount}/{models.length}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3">
            <dt className="text-[11px] text-muted-foreground">Alias &amp; Endpoint</dt>
            <dd dir="ltr" className="mt-1 truncate font-mono text-xs font-semibold text-foreground">
              {config.semanticAliases.join(' · ')}
            </dd>
            <dd dir="ltr" className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
              {config.endpointLabel}
            </dd>
          </div>
        </dl>
      </header>

      {/* Single Tabbed Quickstart */}
      <section aria-labelledby="modality-snippets-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="modality-snippets-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Quickstart
          </h2>
          <Link href="/connect" className="text-xs text-muted-foreground hover:text-foreground">
            Interactive Connect →
          </Link>
        </div>

        <CodeSnippetTabs
          ariaLabel={`${config.shortTitle} quickstart snippets`}
          tabs={[
            { id: 'curl', label: 'cURL', code: config.curlCode, caption: config.endpointLabel },
            { id: 'ts', label: 'TypeScript', code: config.sdkTsCode, caption: '@wireseal/sdk' },
            { id: 'python', label: 'Python', code: config.pythonCode, caption: 'pip install wireseal' },
          ]}
        />
      </section>

      {/* Streamlined Models Table */}
      <section aria-labelledby="modality-models-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="modality-models-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Verified Free Models ({models.length})
          </h2>
          <Link href="/models" className="text-xs text-verified hover:underline">
            Interactive catalog →
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label={`Verified ${config.shortTitle} models table`}
        >
          <table className="w-full min-w-[660px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Spec</th>
                <th className="px-3 py-2.5 text-start font-medium">Providers</th>
                <th className="py-2.5 ps-3 text-end font-medium">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {models.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const privacy = summarizeRoutePrivacy(model.routes, model.routes);
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors hover:bg-surface">
                    <td className="py-2.5 pe-3">
                      <Link
                        href={getModelPageHref(model.id)}
                        prefetch={false}
                        className="group inline-flex items-start gap-2"
                      >
                        <BrandIcon
                          brandKey={brandKey}
                          size={14}
                          className="mt-0.5 shrink-0 text-muted-foreground group-hover:text-foreground"
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground group-hover:text-verified">
                            {model.name}
                          </span>
                          <code dir="ltr" className="block font-mono text-[10px] text-muted-foreground">
                            {model.id}
                          </code>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="block font-mono text-[11px] text-foreground">{model.specLabel}</span>
                      <span className="block text-[10.5px] text-muted-foreground">{model.speedLabel}</span>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-secondary-foreground">
                      {uniqueProviders.map((provId, idx) => (
                        <React.Fragment key={provId}>
                          {idx > 0 && <span className="text-muted-foreground">, </span>}
                          <Link
                            href={`/providers/${provId}`}
                            prefetch={false}
                            className="hover:text-foreground hover:underline"
                          >
                            {formatProviderShort(provId)}
                          </Link>
                        </React.Fragment>
                      ))}
                    </td>
                    <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px]">
                      {privacy === 'zdr' || privacy === 'zdr-optional' ? (
                        <span className="inline-flex items-center gap-1 text-verified">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          <span dir="ltr">{privacy === 'zdr' ? 'ZDR' : 'Use :zdr'}</span>
                        </span>
                      ) : privacy === 'upstream-logs-no-train' ? (
                        <span className="text-secondary-foreground">No Train</span>
                      ) : (
                        <span className="text-muted-foreground">Non-ZDR</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collapsible Provider Quotas & FAQ */}
      <section aria-labelledby="modality-faq-heading" className="space-y-2.5">
        <h2 id="modality-faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Provider Quotas &amp; FAQ
        </h2>

        <div className="divide-y divide-border border-y border-border">
          <MinimalDisclosure
            compact
            className="group py-3"
            summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
            title={
              <>
                <span>Recurring zero-card provider limits ({providers.length})</span>
              </>
            }
          >
            <div
              className="mt-3 overflow-x-auto border-t border-border"
              tabIndex={0}
              role="region"
              aria-label={`Recurring free limits for ${config.shortTitle}`}
            >
              <table className="w-full min-w-[640px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pe-3 text-start font-medium">Provider</th>
                    <th className="px-3 py-2 text-start font-medium">Access</th>
                    <th className="px-3 py-2 text-start font-medium">Quota</th>
                    <th className="py-2 ps-3 text-end font-medium">Reset</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/80">
                  {providers.map(({ provider }) => (
                    <tr key={provider.id} className="hover:bg-surface">
                      <td className="whitespace-nowrap py-2.5 pe-3">
                        <div className="flex items-center gap-1.5">
                          <Link
                            href={`/providers/${provider.id}`}
                            prefetch={false}
                            className="font-medium text-foreground hover:text-verified"
                          >
                            {provider.name}
                          </Link>
                          <a
                            href={provider.signupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Official signup for ${provider.name}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[10.5px] text-secondary-foreground">
                        {getProviderAccessLabel(provider)}
                      </td>
                      <td className="max-w-[320px] px-3 py-2.5 text-[11px] text-secondary-foreground">
                        {provider.freeLimits}
                      </td>
                      <td className="whitespace-nowrap py-2.5 ps-3 text-end font-mono text-[10.5px] text-muted-foreground">
                        {provider.resetSchedule}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </MinimalDisclosure>

          {config.faqs.map((faq) => (
            <MinimalDisclosure
              compact
              key={faq.question}
              className="group py-3"
              summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
              title={
                <>
                  <span>{faq.question}</span>
                </>
              }
            >
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </MinimalDisclosure>
          ))}
        </div>
      </section>

      {/* Sibling Multimodal Hubs */}
      <section aria-labelledby="sibling-modalities-heading" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="sibling-modalities-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Other Free Multimodal APIs
          </h2>
          <Link href="/free-ai-api" className="text-xs text-muted-foreground hover:text-foreground">
            All Free APIs →
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-4">
          {siblingHubs.map((sib) => (
            <Link
              key={sib.slug}
              href={`/${sib.slug}`}
              className="group flex items-center justify-between gap-2 bg-background px-3.5 py-3 text-xs font-medium text-foreground transition-colors hover:bg-surface hover:text-verified"
            >
              <span className="truncate">{sib.shortTitle}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
