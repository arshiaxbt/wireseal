// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { PROVIDER_METADATA, type ProviderMetadata, type UpstreamProviderId } from '@wireseal/shared/models';
import {
  MEDIA_MODELS,
  type MediaModality,
  type WiresealMediaModel,
} from '@wireseal/shared/media-models';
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
import { CopyButton } from '@/components/copy-button';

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
      'Compare recurring $0.00 free Text-to-Speech (TTS) APIs via OpenAI-compatible POST /v1/audio/speech: ElevenLabs, Cartesia, Gemini TTS, Aura-2, Kokoro & Orpheus.',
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
          'Wireseal aggregates recurring zero-card TTS tiers behind POST /v1/audio/speech, including ElevenLabs Free (10K credits/mo), Cartesia Sonic Free (20K credits/mo), Inworld AI (70 min/mo), Fish Audio (8K credits/mo), Google AI Studio Gemini TTS, Cloudflare Workers AI Deepgram Aura-2 (ZDR), Vaaya Kokoro 82M (ZDR), and Groq Orpheus (ZDR).',
      },
      {
        question: 'Which free TTS models support Zero Data Retention (ZDR)?',
        answer:
          'Deepgram Aura-2 (Cloudflare Workers AI), Kokoro 82M (Vaaya AI), and Orpheus v1 (Groq) support fail-closed :zdr routing. Append :zdr (e.g. wireseal/tts:zdr) to reject any non-ZDR TTS route with HTTP 422.',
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
      'Free Speech-to-Text (STT) & Whisper Large v3 Turbo API via POST /v1/audio/transcriptions: Groq ZDR, Cloudflare Nova-3, Vaaya, Gemini Transcribe & Scribe v3.',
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
          'Wireseal routes openai/whisper-large-v3-turbo across 3 independent ZDR zero-card pools — Groq Free (2h/day), Cloudflare Workers AI (10K Neurons/day), and Vaaya AI (30 min/day) — behind OpenAI-compatible POST /v1/audio/transcriptions.',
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
      'Free structured document & layout OCR API via POST /v1/ocr: Moondream 3.1 HIPAA ZDR, Typhoon OCR v1.5 (200 RPM) & NVIDIA Nemotron OCR v2 with :redact & :cache.',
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
          'Moondream 3.1 (9B-A2B) routes over two strict ZDR pools — Cloudflare Workers AI (10,000 Neurons/day) and Moondream M87 Labs HIPAA ZDR ($5/mo recurring free credits, zero card). Append :zdr to enforce fail-closed HTTP 422.',
      },
      {
        question: 'Can I cache repeated OCR calls or redact PII from OCR prompts?',
        answer:
          'Yes. POST /v1/ocr supports :redact for RAM-only secret scrubbing and :cache for deterministic Cloudflare Edge caching on non-ZDR workloads, plus MCP tool wireseal_ocr.',
      },
      {
        question: 'What are the highest-throughput free OCR tiers on Wireseal?',
        answer:
          'OpenTyphoon (SCB 10X) provides 200 RPM / 5 RPS on Typhoon OCR v1.5, NVIDIA NIM offers ~40 RPM on Nemotron OCR v2, and Moondream 3.1 stacks Cloudflare Workers AI + Moondream ZDR.',
      },
    ],
  },
  'free-image-api': {
    slug: 'free-image-api',
    modalities: ['image'],
    shortTitle: 'Free Image Generation API',
    title: 'Free FLUX Image Generation API — Zero-Card OpenAI Endpoint',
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

const { data, meta } = await client.images.generate({
  model: "black-forest-labs/flux-2-dev:zdr", // or "wireseal/image"
  prompt: "Minimal obsidian glass prism on matte slate surface, studio lighting",
  size: "1024x1024",
});
console.log(data.data[0]?.url ?? data.data[0]?.b64_json?.slice(0, 40), meta.receiptId);`,
    pythonTitle: 'wireseal (Python SDK · 0 deps)',
    pythonCode: `from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")
res = client.images_generate(
    "Minimal obsidian glass prism on matte slate surface, studio lighting",
    model="black-forest-labs/flux-2-dev",
    size="1024x1024",
    zdr=True,
)
item = res.data["data"][0]
print(item.get("url") or item.get("b64_json", "")[:40], res.meta.receipt_id)`,
    curlCode: `curl ${SEO_API_URL}/v1/images/generations \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/image","prompt":"Minimal obsidian prism","size":"1024x1024"}'`,
    faqs: [
      {
        question: 'Which FLUX image models run free without a credit card?',
        answer:
          'Wireseal serves FLUX.3 Image Klein (NVIDIA NIM), FLUX.2 [dev] (2-pool ZDR across Cloudflare Workers AI + CLōD), FLUX.2 Klein 9B (Cloudflare ZDR), and Apache-2.0 FLUX.2 Klein 4B (Cloudflare ZDR) via POST /v1/images/generations.',
      },
      {
        question: 'How does ZDR work on free image generation?',
        answer:
          'Cloudflare Workers AI (10,000 Neurons/day) and CLōD (5 free images/day, self-hosted ZDR) both enforce Zero Data Retention. Appending :zdr guarantees requests never route to non-ZDR eval tiers.',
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
      'Build RAG free via POST /v1/embeddings & /v1/rerank: Gemini Embedding 2, Cohere Embed/Rerank v5, Nemotron 3.5, Qwen3 Embedding 8B, EmbeddingGemma 2 & BGE ZDR.',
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
    input="RFC 6962 C2SP Merkle inclusion proof",
    zdr=True,
)
ranked = client.rerank(
    "cryptographic model verification",
    ["Unverified proxy", "Ed25519 signed receipt in C2SP Merkle log"],
    model="wireseal/rerank",
    zdr=True,
)
print(len(emb.data["data"][0]["embedding"]), ranked.data["results"][0])`,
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
          'ZDR embedding models include Nemotron 3.5 Embed 8B & 1B (OpenRouter ZDR), Qwen3 Embedding 8B (Vaaya ZDR — 1M TPD), and Google EmbeddingGemma 2 (Cloudflare Workers AI ZDR). For ZDR reranking, BAAI BGE Reranker Base v2 runs on Cloudflare Workers AI ZDR.',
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
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb & Updated Stamp */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5 text-xs">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <Link href="/free-ai-api" className="transition-colors hover:text-foreground">
            Free AI APIs
          </Link>
          <ChevronRight className="size-3.5 opacity-50" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            {config.shortTitle}
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Header + 4-Cell Hairline Spec Strip */}
      <header className="space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
              {config.headline}
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {config.metaDescription}
            </p>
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
              href="/observatory"
              className="instrument-press inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface"
            >
              <span>Observatory</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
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
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Live Free Models</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
              {models.length} Models
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Zero-Card Providers</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              {providers.length} {providers.length === 1 ? 'Pool' : 'Pools'}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">ZDR-Capable (:zdr)</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-verified tabular-nums">
              {zdrModelCount} of {models.length}
            </dd>
          </div>
          <div className="bg-background px-3.5 py-3.5">
            <dt className="text-[11px] text-muted-foreground">Endpoint &amp; Alias</dt>
            <dd dir="ltr" className="mt-1 truncate font-mono text-xs font-semibold text-foreground">
              {config.semanticAliases.join(' · ')}
            </dd>
            <dd dir="ltr" className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
              {config.endpointLabel}
            </dd>
          </div>
        </dl>
      </header>

      {/* Live Models Ledger Table */}
      <section aria-labelledby="modality-models-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="modality-models-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Zap className="size-4 text-verified" aria-hidden="true" />
            <span>Verified Zero-Card Models ({models.length})</span>
          </h2>
          <Link
            href="/models"
            className="inline-flex items-center gap-1 text-xs font-medium text-verified hover:underline"
          >
            <span>Open interactive catalog</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label={`Verified ${config.shortTitle} models table`}
        >
          <table className="w-full min-w-[780px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Model</th>
                <th className="px-3 py-2.5 text-start font-medium">Spec / Role</th>
                <th className="px-3 py-2.5 text-start font-medium">Speed</th>
                <th className="px-3 py-2.5 text-start font-medium">Zero-Card Providers</th>
                <th className="px-3 py-2.5 text-start font-medium">ZDR</th>
                <th className="py-2.5 ps-3 text-end font-medium">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {models.map((model) => {
                const uniqueProviders = Array.from(new Set(model.routes.map((r) => r.provider)));
                const hasZdr = model.routes.some((r) => r.privacyPolicy === 'zdr');
                const brandKey = getModelBrandKey(model.id);

                return (
                  <tr key={model.id} className="transition-colors hover:bg-surface">
                    <td className="py-3 pe-3">
                      <Link
                        href={getModelPageHref(model.id)}
                        prefetch={false}
                        className="group inline-flex items-start gap-2"
                      >
                        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-border bg-surface text-muted-foreground group-hover:text-foreground">
                          <BrandIcon brandKey={brandKey} size={12} />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground group-hover:text-verified">
                            {model.name}
                          </span>
                          <code
                            dir="ltr"
                            className="block font-mono text-[10px] text-muted-foreground"
                          >
                            {model.id}
                          </code>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <span className="block font-mono text-[11px] text-foreground">
                        {model.specLabel}
                      </span>
                      <span className="block text-[10.5px] text-muted-foreground">
                        {model.bestFor}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-secondary-foreground tabular-nums">
                      {model.speedLabel}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {uniqueProviders.map((provId) => (
                          <Link
                            key={provId}
                            href={`/providers/${provId}`}
                            prefetch={false}
                            className="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground hover:border-border-strong hover:text-foreground"
                          >
                            {formatProviderShort(provId)}
                          </Link>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {hasZdr ? (
                        <span className="inline-flex items-center gap-1 rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          <span>ZDR</span>
                        </span>
                      ) : model.privacyPolicy === 'upstream-logs-no-train' ? (
                        <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                          Logs · No Train
                        </span>
                      ) : (
                        <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                          Non-ZDR
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 ps-3 text-end font-mono text-[11px] font-semibold text-foreground tabular-nums">
                      {model.powerScore}/100
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recurring Free-Tier Limits per Provider */}
      <section aria-labelledby="modality-providers-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="modality-providers-heading" className="text-base font-semibold text-foreground">
            Recurring Zero-Card Free Limits
          </h2>
          <Link
            href="/providers"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <span>All Providers</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label={`Recurring free limits for ${config.shortTitle}`}
        >
          <table className="w-full min-w-[760px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Provider</th>
                <th className="px-3 py-2.5 text-start font-medium">Access</th>
                <th className="px-3 py-2.5 text-start font-medium">Free Recurring Quota</th>
                <th className="px-3 py-2.5 text-start font-medium">Reset</th>
                <th className="py-2.5 ps-3 text-start font-medium">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              {providers.map(({ provider }) => (
                <tr key={provider.id} className="transition-colors hover:bg-surface">
                  <td className="whitespace-nowrap py-3 pe-3">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/providers/${provider.id}`}
                        prefetch={false}
                        className="font-semibold text-foreground hover:text-verified"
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
                  <td className="whitespace-nowrap px-3 py-3">
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                      {getProviderAccessLabel(provider)}
                    </span>
                  </td>
                  <td className="max-w-[380px] px-3 py-3 text-[11px] leading-snug text-secondary-foreground">
                    {provider.freeLimits}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">
                    {provider.resetSchedule}
                  </td>
                  <td className="whitespace-nowrap py-3 ps-3">
                    {provider.privacyPolicy === 'zdr' ? (
                      <span className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-verified">
                        ZDR
                      </span>
                    ) : provider.privacyPolicy === 'upstream-logs-no-train' ? (
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                        Logs · No Train
                      </span>
                    ) : (
                      <span className="rounded border border-degraded-border bg-degraded-bg px-1.5 py-0.5 font-mono text-[10px] text-degraded">
                        Non-ZDR
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Copyable SDK & cURL Snippets */}
      <section aria-labelledby="modality-snippets-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2
            id="modality-snippets-heading"
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Terminal className="size-4 text-verified" aria-hidden="true" />
            <span>Quickstart — @wireseal/sdk, Python &amp; cURL</span>
          </h2>
          <Link
            href="/connect"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <span>Interactive Connect Guide</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {[
            { title: config.sdkTsTitle, code: config.sdkTsCode },
            { title: config.pythonTitle, code: config.pythonCode },
            { title: `cURL (${config.endpointLabel})`, code: config.curlCode },
          ].map((block) => (
            <div
              key={block.title}
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-inset"
            >
              <div className="flex items-center justify-between border-b border-border bg-surface px-3.5 py-2">
                <span className="truncate font-mono text-[11px] font-medium text-foreground">
                  {block.title}
                </span>
                <CopyButton value={block.code} label="Copy" copiedLabel="Copied" />
              </div>
              <pre
                tabIndex={0}
                aria-label={`${block.title} code snippet`}
                className="flex-1 overflow-x-auto p-3.5 text-[11px] leading-relaxed text-secondary-foreground"
              >
                <code dir="ltr">{block.code}</code>
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Collapsible FAQ matching FAQPage JSON-LD 1-to-1 */}
      <section aria-labelledby="modality-faq-heading" className="space-y-3">
        <h2 id="modality-faq-heading" className="text-sm font-semibold text-foreground">
          FAQ
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {config.faqs.map((faq) => (
            <details key={faq.question} className="group py-3.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground">
                <span>{faq.question}</span>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-2 max-w-[74ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Cross-links to Sibling Multimodal Hubs & Core Surfaces */}
      <section aria-labelledby="sibling-modalities-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="sibling-modalities-heading" className="text-sm font-semibold text-foreground">
            More Free Multimodal API Hubs
          </h2>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <Link href="/keys" className="font-medium text-verified hover:underline">
              Mint Free Key (/keys)
            </Link>
            <Link href="/observatory" className="text-muted-foreground hover:text-foreground">
              Live Observatory
            </Link>
            <Link href="/models" className="text-muted-foreground hover:text-foreground">
              Model Catalog
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-px border-y border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {siblingHubs.map((sib) => (
            <Link
              key={sib.slug}
              href={`/${sib.slug}`}
              className="group flex flex-col justify-between gap-2 bg-background p-4 transition-colors hover:bg-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground group-hover:text-verified">
                  {sib.shortTitle}
                </span>
                <ArrowUpRight
                  className="size-3.5 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                />
              </div>
              <code dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                {sib.endpointLabel}
              </code>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
