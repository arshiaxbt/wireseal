// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import type { WiresealModel } from '@wireseal/shared/models';
import { cn } from '@/lib/utils';

export type BrandKey =
  | 'openai'
  | 'google'
  | 'moonshotai'
  | 'deepseek'
  | 'x-ai'
  | 'z-ai'
  | 'mistralai'
  | 'meta'
  | 'nvidia'
  | 'qwen'
  | 'minimax'
  | 'prime-intellect'
  | 'stepfun-ai'
  | 'upstage'
  | 'openrouter'
  | 'reflection'
  | 'recursive'
  | 'cohere'
  | 'microsoft'
  | 'tencent'
  | 'scaledown'
  | 'particle-ai'
  | 'liquid'
  | 'bfl'
  | 'elevenlabs'
  | 'cartesia'
  | 'inworld'
  | 'fish-audio'
  | 'ocr-space'
  | 'openalex'
  | 'tavily'
  | 'cloudflare'
  | 'perplexity'
  | 'langchain'
  | 'respan'
  | 'antdigital'
  | 'thinkingmachines'
  | 'poolside'
  | 'moondream'
  | 'deepgram'
  | 'canopylabs'
  | 'baai'
  | 'vaaya'
  | 'clod'
  | 'freeinference'
  | 'orcarouter'
  | 'bazaarlink'
  | 'nous-portal'
  | 'amd-token-factory'
  | 'groq'
  | 'requesty'
  | 'kilo-gateway'
  | 'modelscope'
  | 'xiaomi'
  | 'merkium'
  | 'opentyphoon'
  | 'coarena'
  | 'kado'
  | 'aihorde'
  | 'blockrun'
  | 'munito'
  | 'tokenrouter'
  | 'dl-new'
  | 'kitani'
  | 'tokenharbor'
  | 'zro'
  | 'waterfall'
  | 'llmtr'
  | 'gonka'
  | 'runcrate'
  | 'routeway'
  | 'plugsky'
  | 'malibu'
  | 'synap402'
  | 'inpherio'
  | 'siliconflow'
  | 'llm-kiwi';

export interface BrandMeta {
  readonly key: BrandKey;
  readonly name: string;
  readonly tagline: string;
}

interface BrandPathDef {
  readonly d: string;
  readonly fillRule?: 'evenodd' | 'nonzero';
}

export const BRAND_META: Readonly<Record<BrandKey, BrandMeta>> = {
  openai: {
    key: 'openai',
    name: 'OpenAI',
    tagline: 'GPT-6 Frontier Reasoning & Codex',
  },
  google: {
    key: 'google',
    name: 'Google',
    tagline: '1M Multimodal & Gemma 4',
  },
  moonshotai: {
    key: 'moonshotai',
    name: 'Moonshot Kimi',
    tagline: '2.8T Open Weights',
  },
  deepseek: {
    key: 'deepseek',
    name: 'DeepSeek',
    tagline: 'Fast Agentic Engineering',
  },
  'x-ai': {
    key: 'x-ai',
    name: 'xAI',
    tagline: 'Deep Research Frontier',
  },
  'z-ai': {
    key: 'z-ai',
    name: 'Z.ai GLM',
    tagline: 'Open Coding Powerhouse',
  },
  mistralai: {
    key: 'mistralai',
    name: 'Mistral AI',
    tagline: '1T European Flagship',
  },
  meta: {
    key: 'meta',
    name: 'Meta',
    tagline: 'Open Agentic Projects',
  },
  nvidia: {
    key: 'nvidia',
    name: 'NVIDIA',
    tagline: '550B Frontier & Video VL',
  },
  qwen: {
    key: 'qwen',
    name: 'Alibaba Qwen',
    tagline: 'Fast 1M Multilingual',
  },
  minimax: {
    key: 'minimax',
    name: 'MiniMax',
    tagline: '428B Multimodal & Code',
  },
  'prime-intellect': {
    key: 'prime-intellect',
    name: 'Prime Intellect',
    tagline: 'Open 284B Reasoning',
  },
  'stepfun-ai': {
    key: 'stepfun-ai',
    name: 'StepFun',
    tagline: '600B MoE Coding',
  },
  upstage: {
    key: 'upstage',
    name: 'Upstage',
    tagline: 'Solar Fast Efficiency',
  },
  openrouter: {
    key: 'openrouter',
    name: 'OpenRouter',
    tagline: 'Multi-Provider Free Router',
  },
  reflection: {
    key: 'reflection',
    name: 'Reflection AI',
    tagline: 'Agentic SWE & Code Systems',
  },
  recursive: {
    key: 'recursive',
    name: 'Recursive',
    tagline: 'Reasoning & Recursive Loops',
  },
  cohere: {
    key: 'cohere',
    name: 'Cohere',
    tagline: 'Enterprise Multilingual & RAG',
  },
  microsoft: {
    key: 'microsoft',
    name: 'Microsoft',
    tagline: 'Decision & Agent Routing',
  },
  tencent: {
    key: 'tencent',
    name: 'Tencent Hunyuan',
    tagline: 'High-Speed Subagent Flash',
  },
  scaledown: {
    key: 'scaledown',
    name: 'ScaleDown',
    tagline: 'Dedicated Tool-Calling Agents',
  },
  'particle-ai': {
    key: 'particle-ai',
    name: 'Particle AI',
    tagline: '1M-Context Agentic Coding Models',
  },
  liquid: {
    key: 'liquid',
    name: 'Liquid AI',
    tagline: 'Ultra-Fast LFM Edge Models',
  },
  bfl: {
    key: 'bfl',
    name: 'Black Forest Labs',
    tagline: 'FLUX.3 & FLUX.2 Image Generation',
  },
  elevenlabs: {
    key: 'elevenlabs',
    name: 'ElevenLabs',
    tagline: 'Expressive Flagship Voice TTS',
  },
  cartesia: {
    key: 'cartesia',
    name: 'Cartesia',
    tagline: '45ms Sonic 3.6 Voice Agent TTS',
  },
  inworld: {
    key: 'inworld',
    name: 'Inworld AI',
    tagline: 'Real-Time Character TTS & STT',
  },
  'fish-audio': {
    key: 'fish-audio',
    name: 'Fish Audio',
    tagline: 'S3 Pro Free Expressive TTS',
  },
  'ocr-space': {
    key: 'ocr-space',
    name: 'OCR.space',
    tagline: '25K/mo Commercial Plain OCR',
  },
  openalex: {
    key: 'openalex',
    name: 'OpenAlex',
    tagline: '$1/day Scholarly Search API',
  },
  tavily: {
    key: 'tavily',
    name: 'Tavily',
    tagline: '1K/mo Researcher Web Search',
  },
  cloudflare: {
    key: 'cloudflare',
    name: 'Cloudflare',
    tagline: 'Workers AI ZDR & Clef Decisions',
  },
  perplexity: {
    key: 'perplexity',
    name: 'Perplexity',
    tagline: 'Calibrated Multimodal Deciders',
  },
  langchain: {
    key: 'langchain',
    name: 'LangChain',
    tagline: '5M-Context Agent Trajectory Judges',
  },
  respan: {
    key: 'respan',
    name: 'Respan',
    tagline: 'Real-Time Agent Guardrails',
  },
  antdigital: {
    key: 'antdigital',
    name: 'Ant Digital',
    tagline: 'Fast Open-Weight SWE Judges',
  },
  thinkingmachines: {
    key: 'thinkingmachines',
    name: 'Thinking Machines',
    tagline: 'Inkling 2 Frontier MoE Reasoning',
  },
  poolside: {
    key: 'poolside',
    name: 'Poolside',
    tagline: 'Laguna 2.1 Autonomous Coding',
  },
  moondream: {
    key: 'moondream',
    name: 'Moondream',
    tagline: 'HIPAA ZDR Vision & Structured OCR',
  },
  deepgram: {
    key: 'deepgram',
    name: 'Deepgram',
    tagline: 'Aura-2 TTS & Nova-3 Edge Speech',
  },
  canopylabs: {
    key: 'canopylabs',
    name: 'Canopy Labs',
    tagline: 'Orpheus Expressive LPU TTS',
  },
  baai: {
    key: 'baai',
    name: 'BAAI',
    tagline: 'BGE Open-Weight RAG Rerankers',
  },
  vaaya: {
    key: 'vaaya',
    name: 'Vaaya AI',
    tagline: '30 RPM / 200K TPD ZDR Daily Pool',
  },
  clod: {
    key: 'clod',
    name: 'CLōD',
    tagline: 'Self-Hosted ZDR Daily Inference',
  },
  freeinference: {
    key: 'freeinference',
    name: 'Harvard FreeInference',
    tagline: 'SEAS MadSys Lab 1M-Ctx Research Pool',
  },
  orcarouter: {
    key: 'orcarouter',
    name: 'OrcaRouter',
    tagline: '1-Click PKCE Multi-Model Free Router',
  },
  bazaarlink: {
    key: 'bazaarlink',
    name: 'BazaarLink',
    tagline: '1-Click PKCE Daily Frontier Pool',
  },
  'nous-portal': {
    key: 'nous-portal',
    name: 'Nous Research Portal',
    tagline: '500K TPM ZDR Open-Weight Inference',
  },
  'amd-token-factory': {
    key: 'amd-token-factory',
    name: 'AMD Token Factory',
    tagline: 'Official ROCm ZDR Daily Points',
  },
  groq: {
    key: 'groq',
    name: 'Groq',
    tagline: 'Ultra-Low-Latency LPU ZDR Inference',
  },
  requesty: {
    key: 'requesty',
    name: 'Requesty',
    tagline: '200 RPD Multi-Model Free Router',
  },
  'kilo-gateway': {
    key: 'kilo-gateway',
    name: 'Kilo Gateway',
    tagline: 'OAuth 2.1 CIMD · 18+ Free Models',
  },
  modelscope: {
    key: 'modelscope',
    name: 'ModelScope',
    tagline: '2,000 RPD Regional Open-Weight Pool',
  },
  xiaomi: {
    key: 'xiaomi',
    name: 'Xiaomi MiMo',
    tagline: 'MiMo V2.6 Flash Fast Reasoning',
  },
  merkium: {
    key: 'merkium',
    name: 'Merkium EU Lab',
    tagline: 'Charon 1.2 (1M) & Neptune 1.1 ZDR',
  },
  opentyphoon: {
    key: 'opentyphoon',
    name: 'OpenTyphoon',
    tagline: 'SCB 10X Typhoon v2.5 & OCR Lab',
  },
  coarena: {
    key: 'coarena',
    name: 'CoArena',
    tagline: '4 Free GPT-6 + DeepSeek V4.1 Models',
  },
  kado: {
    key: 'kado',
    name: 'Kado',
    tagline: '1,000 RPD Ad-Funded Free Pool',
  },
  aihorde: {
    key: 'aihorde',
    name: 'AI Horde',
    tagline: 'Remote Volunteer Cloud GPUs',
  },
  blockrun: {
    key: 'blockrun',
    name: 'BlockRun',
    tagline: 'HF0 / NVIDIA Remote Zero-Signup Pool',
  },
  munito: {
    key: 'munito',
    name: 'Munito',
    tagline: 'Paris EU ZDR · 1M TPD Spare Capacity',
  },
  tokenrouter: {
    key: 'tokenrouter',
    name: 'TokenRouter',
    tagline: 'PaleBlueDot Strict ZDR GPU Cloud',
  },
  'dl-new': {
    key: 'dl-new',
    name: 'DL.new',
    tagline: '10M tok/wk DeepSeek V4.1 Flash',
  },
  kitani: {
    key: 'kitani',
    name: 'Kitani',
    tagline: 'Bittensor SN132 · 200 RPD Pool',
  },
  tokenharbor: {
    key: 'tokenharbor',
    name: 'TokenHarbor',
    tagline: '60 RPM · Rolling 7d Free Pool',
  },
  zro: {
    key: 'zro',
    name: 'Zro (MoonMath)',
    tagline: 'Bare-Metal 256K Daily Pool',
  },
  waterfall: {
    key: 'waterfall',
    name: 'Waterfall',
    tagline: '16 Recurring Free Community Models',
  },
  llmtr: {
    key: 'llmtr',
    name: 'LLMTR',
    tagline: 'ISO 27001 · 14 Standing Free Models',
  },
  gonka: {
    key: 'gonka',
    name: 'Gonka Broker',
    tagline: '1.2M tok/mo Decentralized Pool',
  },
  runcrate: {
    key: 'runcrate',
    name: 'Runcrate',
    tagline: 'Weekly Recurring Free Workspace',
  },
  routeway: {
    key: 'routeway',
    name: 'Routeway',
    tagline: '200 RPD Daily Free Router',
  },
  plugsky: {
    key: 'plugsky',
    name: 'Plugsky',
    tagline: '30 RPM Permanent Free Plan',
  },
  malibu: {
    key: 'malibu',
    name: 'Malibu',
    tagline: '1M TPD Community Silicon Pool',
  },
  synap402: {
    key: 'synap402',
    name: 'Synap402',
    tagline: 'US Self-Hosted ZDR Free Pool',
  },
  inpherio: {
    key: 'inpherio',
    name: 'Inpherio',
    tagline: '25 RPD / 20K TPD Free Open Grid',
  },
  'llm-kiwi': {
    key: 'llm-kiwi',
    name: 'LLM.kiwi',
    tagline: 'Free BYOK with fair-use limits',
  },
  siliconflow: {
    key: 'siliconflow',
    name: 'SiliconFlow',
    tagline: 'Opt-In Regional Open-Weight Pool',
  },
};

const BRAND_PATHS: Readonly<Record<BrandKey, BrandPathDef>> = {
  openai: {
    d: 'M20.562 10.188c.25-.688.313-1.376.25-2.063c-.062-.687-.312-1.375-.625-2c-.562-.937-1.375-1.687-2.312-2.125c-1-.437-2.063-.562-3.125-.312c-.5-.5-1.063-.938-1.688-1.25S11.687 2 11 2a5.17 5.17 0 0 0-3 .938c-.875.624-1.5 1.5-1.813 2.5c-.75.187-1.375.5-2 .875c-.562.437-1 1-1.375 1.562c-.562.938-.75 2-.625 3.063a5.44 5.44 0 0 0 1.25 2.874a4.7 4.7 0 0 0-.25 2.063c.063.688.313 1.375.625 2c.563.938 1.375 1.688 2.313 2.125c1 .438 2.062.563 3.125.313c.5.5 1.062.937 1.687 1.25S12.312 22 13 22a5.17 5.17 0 0 0 3-.937c.875-.625 1.5-1.5 1.812-2.5a4.54 4.54 0 0 0 1.938-.875c.562-.438 1.062-.938 1.375-1.563c.562-.937.75-2 .625-3.062c-.125-1.063-.5-2.063-1.188-2.876m-7.5 10.5c-1 0-1.75-.313-2.437-.875c0 0 .062-.063.125-.063l4-2.312a.5.5 0 0 0 .25-.25a.57.57 0 0 0 .062-.313V11.25l1.688 1v4.625a3.685 3.685 0 0 1-3.688 3.813M5 17.25c-.438-.75-.625-1.625-.438-2.5c0 0 .063.063.125.063l4 2.312a.56.56 0 0 0 .313.063c.125 0 .25 0 .312-.063l4.875-2.812v1.937l-4.062 2.375A3.7 3.7 0 0 1 7.312 19c-1-.25-1.812-.875-2.312-1.75M3.937 8.563a3.8 3.8 0 0 1 1.938-1.626v4.751c0 .124 0 .25.062.312a.5.5 0 0 0 .25.25l4.875 2.813l-1.687 1l-4-2.313a3.7 3.7 0 0 1-1.75-2.25c-.25-.937-.188-2.062.312-2.937M17.75 11.75l-4.875-2.812l1.687-1l4 2.312c.625.375 1.125.875 1.438 1.5s.5 1.313.437 2.063a3.7 3.7 0 0 1-.75 1.937c-.437.563-1 1-1.687 1.25v-4.75c0-.125 0-.25-.063-.312c0 0-.062-.126-.187-.188m1.687-2.5s-.062-.062-.125-.062l-4-2.313c-.125-.062-.187-.062-.312-.062s-.25 0-.313.062L9.812 9.688V7.75l4.063-2.375c.625-.375 1.312-.5 2.062-.5c.688 0 1.375.25 2 .688c.563.437 1.063 1 1.313 1.625s.312 1.375.187 2.062m-10.5 3.5l-1.687-1V7.063c0-.688.187-1.438.562-2C8.187 4.438 8.75 4 9.375 3.688a3.37 3.37 0 0 1 2.062-.313c.688.063 1.375.375 1.938.813c0 0-.063.062-.125.062l-4 2.313a.5.5 0 0 0-.25.25c-.063.125-.063.187-.063.312zm.875-2L12 9.5l2.187 1.25v2.5L12 14.5l-2.188-1.25z',
  },
  google: {
    d: 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68q.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58a12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68q-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96q2.19.93 3.81 2.55t2.55 3.81',
  },
  moonshotai: {
    d: 'M21.765.351C22.998.351 24 1.353 24 2.586S22.998 4.82 21.765 4.82h-1.974c-.15 0-.26-.12-.26-.26V2.586A2.237 2.237 0 0 1 21.765.35M9.41 13.388l8.447-8.377c.16-.16.07-.471-.14-.471h-4.55s-.1.02-.14.06l-9.099 9.029c-.14.14-.35.02-.35-.21V4.81c0-.15-.1-.27-.221-.27H.22c-.12 0-.22.12-.22.27v18.57c0 .15.1.27.22.27h3.137c.12 0 .22-.12.22-.27v-3.79c0-.08.03-.16.08-.21l2.826-2.796c.07-.07.16-.08.241-.03l7.546 5.551a8.9 8.9 0 0 0 4.018 1.493c.12.01.23-.11.23-.27V19.76c0-.14-.08-.25-.19-.26a5.8 5.8 0 0 1-2.355-.942l-6.533-4.73c-.14-.09-.15-.32-.03-.441',
  },
  deepseek: {
    d: 'M23.748 4.651c-.254-.124-.364.113-.512.233c-.051.04-.094.09-.137.137c-.372.397-.806.657-1.373.626c-.829-.046-1.537.214-2.163.848c-.133-.782-.575-1.248-1.247-1.548c-.352-.155-.708-.311-.955-.65c-.172-.24-.219-.509-.305-.774c-.055-.16-.11-.323-.293-.35c-.2-.031-.278.136-.356.276c-.313.572-.434 1.202-.422 1.84c.027 1.436.633 2.58 1.838 3.393c.137.094.172.187.129.323c-.082.28-.18.553-.266.833c-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836c.27-.098.094-.433-.778-.428c-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136a9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653c1.857 1.533 3.997 2.284 6.438 2.14c1.482-.085 3.132-.284 4.994-1.86c.47.234.962.328 1.78.398c.629.058 1.235-.031 1.705-.129c.735-.155.684-.836.418-.961c-2.155-1.004-1.682-.595-2.112-.926c1.095-1.295 2.768-3.598 3.284-6.733c.05-.346.115-.834.108-1.114c-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517c.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16c-.39.024-.32.472-.234.763c.09.288.207.487.371.74c.114.167.192.416-.113.603c-.673.416-1.842-.14-1.897-.168c-1.361-.801-2.5-1.86-3.301-3.306c-.775-1.393-1.225-2.888-1.299-4.482c-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774c.868.86 1.525 1.887 2.202 2.89c.72 1.066 1.494 2.082 2.48 2.915c.348.291.626.513.892.677c-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287a.3.3 0 0 1 .113.074a.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727c-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078a.253.253 0 0 1-.114-.358a1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016c.352.144.618.408 1.001.782c.392.451.462.576.685.915c.176.264.336.536.446.848c.066.194-.02.353-.25.45',
  },
  'x-ai': {
    fillRule: 'evenodd',
    d: 'm9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272c.98 2.369.542 5.215-1.41 7.169s-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953c2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383L24 .5l-3.301 3.305v-.01L9.267 15.292m-1.644 1.431c-2.792-2.67-2.31-6.801.071-9.184c1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.8 7.8 0 0 0-1.829-1A8.975 8.975 0 0 0 5.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764c1.022 2.487-.653 4.246-2.34 6.022c-.599.63-1.199 1.259-1.682 1.925l7.62-6.815',
  },
  'z-ai': {
    d: 'M4 5.5h16v3L9.6 15.5H20v3H4v-3l10.4-7H4z',
  },
  mistralai: {
    d: 'M17.143 3.429v3.428h-3.429v3.429h-3.428V6.857H6.857V3.43H3.43v13.714H0v3.428h10.286v-3.428H6.857v-3.429h3.429v3.429h3.429v-3.429h3.428v3.429h-3.428v3.428H24v-3.428h-3.43V3.429z',
  },
  meta: {
    d: 'M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a7 7 0 0 0 .265.86a5.3 5.3 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927c1.497 0 2.633-.671 3.965-2.444c.76-1.012 1.144-1.626 2.663-4.32l.756-1.339l.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314c1.046.987 1.992 1.22 3.06 1.22c1.075 0 1.876-.355 2.455-.843a3.7 3.7 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745c0-2.72-.681-5.357-2.084-7.45c-1.282-1.912-2.957-2.93-4.716-2.93c-1.047 0-2.088.467-3.053 1.308c-.652.57-1.257 1.29-1.82 2.05c-.69-.875-1.335-1.547-1.958-2.056c-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999c1.132 1.748 1.647 4.195 1.647 6.4c0 1.548-.368 2.9-1.839 2.9c-.58 0-1.027-.23-1.664-1.004c-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a45 45 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327c1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446c.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338c-1.191 1.649-1.81 1.817-2.486 1.817c-.524 0-1.038-.237-1.383-.794c-.263-.426-.464-1.13-.464-2.046c0-2.221.63-4.535 1.66-6.088c.454-.687.964-1.226 1.533-1.533a2.26 2.26 0 0 1 1.088-.285',
  },
  nvidia: {
    d: 'M8.948 8.798v-1.43a7 7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851a3.7 3.7 0 0 1-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6 6 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964a6.5 6.5 0 0 1-1.095-.097v1.325c.3.035.61.062.91.062c3.957 0 6.82-2.023 9.593-4.408c.459.371 2.34 1.263 2.73 1.652c-2.633 2.208-8.772 3.984-12.253 3.984c-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936',
  },
  qwen: {
    d: 'M23.919 14.545L20.817 9.17l1.47-2.544a.56.56 0 0 0 0-.566l-1.633-2.83a.57.57 0 0 0-.49-.283h-6.207L12.487.402a.57.57 0 0 0-.49-.284H8.732a.56.56 0 0 0-.49.284L5.139 5.775h-2.94a.56.56 0 0 0-.49.284L.077 8.887a.56.56 0 0 0 0 .567L3.18 14.83l-1.47 2.545a.56.56 0 0 0 0 .566l1.634 2.83a.57.57 0 0 0 .49.283h6.205l1.47 2.545a.57.57 0 0 0 .49.284h3.266a.57.57 0 0 0 .49-.284l3.104-5.375h2.94a.57.57 0 0 0 .49-.283l1.634-2.828a.55.55 0 0 0-.004-.568M8.733.686l1.634 2.828l-1.634 2.828H21.8L20.164 9.17H7.425L5.63 6.06Zm1.306 19.801l-6.205-.002l1.634-2.83h3.265L2.201 6.344h3.267q3.182 5.517 6.367 11.032zm10.124-5.66L18.53 12l-6.532 11.315l-1.634-2.83c2.129-3.673 4.25-7.351 6.373-11.028h3.592l3.102 5.374z',
  },
  minimax: {
    d: 'M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 1 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 0 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997',
  },
  'prime-intellect': {
    fillRule: 'evenodd',
    d: 'M4 3h10.5C18.09 3 21 5.69 21 9.25S18.09 15.5 14.5 15.5H9.5V21H4V3Zm5.5 4.2v4.1h4.8c1.38 0 2.4-.86 2.4-2.05s-1.02-2.05-2.4-2.05H9.5ZM15.5 17.5H20V21h-4.5v-3.5Z',
  },
  'stepfun-ai': {
    fillRule: 'evenodd',
    d: 'M22.012 0h1.032v.927H24v.968h-.956V3.78h-1.032V1.896h-1.878v-.97h1.878zM2.6 12.371V1.87h.969v10.502zm10.423.66h10.95v.918h-6.208v9.579h-4.742V13.03zM5.629 3.333v12.356H0v4.51h10.386V8h10.473l-.003-4.668z',
  },
  upstage: {
    fillRule: 'evenodd',
    d: 'm19.763 0l-.373 1.297h2.594L22.354 0zm-3.571 2.27l-.376 1.298h5.52l.37-1.298zm-3.295 2.27l-.377 1.298h8.167l.37-1.297h-8.16zM2.85 6.81l-.377 1.298h17.565l.37-1.297H2.85zm1.034 2.271l-.376 1.297H19.39l.37-1.297H3.883zM4.088 24l.376-1.297H1.866L1.5 24zm3.574-2.27l.376-1.298H2.515L2.15 21.73h5.513zm3.295-2.27l.377-1.298h-8.17l-.367 1.297h8.16zm10.048-2.27l.376-1.298H3.812l-.366 1.297h17.559zm-1.038-2.271l.376-1.297H4.461l-.366 1.297zm-1.18-2.27l.376-1.298H4.26l-.366 1.298z',
  },
  openrouter: {
    d: 'M16.778 1.844v1.919q-.569-.026-1.138-.032q-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237c-2.911 2.066-2.731 1.95-4.14 2.75c-.396.223-1.342.574-2.185.798c-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799c1.41.798 1.228.683 4.14 2.75c2.126 1.509 4.22 2.11 6.148 2.236c.88.058 1.716.041 2.555.005v1.918l7.222-4.168l-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021c-1.364-.09-2.417-.357-3.979-1.465c-2.244-1.593-2.866-2.027-3.68-2.508c.889-.518 1.449-.906 3.822-2.59c1.56-1.109 2.614-1.377 3.978-1.466c.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z',
  },
  reflection: {
    fillRule: 'evenodd',
    d: 'M11.25 3v18H9.5V8.6L4.2 15.5H2L9.4 5.5 11.25 3Zm1.5 0L22 15.5h-2.2l-5.3-6.9V21h-1.75V3ZM5.5 18.5h13V21h-13v-2.5Z',
  },
  recursive: {
    fillRule: 'evenodd',
    d: 'M4 4h11a5 5 0 0 1 0 10H9.5v2.2H15a7.2 7.2 0 1 0 0-14.4H4V4Zm0 4.5h10.5a.8.8 0 0 1 0 1.6H7v7.9h2.5v-5.4h3.2l4.1 5.4H20l-4.4-5.7a3.3 3.3 0 0 0-1.1-6.4H4v2.6Z',
  },
  cohere: {
    d: 'M9.8 3.2C5.4 3.2 2 6.3 2 10.1c0 2.7 1.7 4.7 4.4 4.7 2.1 0 4.4-.9 7.6-2.4 3.1-1.4 5.3-2.1 6.7-2.1.8 0 1.3-.6 1.3-1.5 0-3.2-3.4-5.6-12.2-5.6Zm7.6 9.5c-2.4 0-5.1 1.3-5.1 4.1 0 2.3 1.8 4 4.4 4 3 0 5.3-2 5.3-4.6 0-2.1-1.9-3.5-4.6-3.5Zm-11.5 3.7c-2.2 0-3.9 1.6-3.9 3.6 0 1.8 1.5 3.1 3.7 3.1 2.2 0 3.9-1.4 3.9-3.4 0-2-1.6-3.3-3.7-3.3Z',
  },
  microsoft: {
    d: 'M2 2h9.2v9.2H2V2zm10.8 0H22v9.2h-9.2V2zM2 12.8h9.2V22H2v-9.2zm10.8 0H22V22h-9.2v-9.2z',
  },
  tencent: {
    d: 'M3 5.5h18l-2.6 4H13.5l-4 10H5.2l4-10H3V5.5Zm11.2 6.8h5.3L16.2 19.5h-4.6l2.6-7.2Z',
  },
  scaledown: {
    d: 'M3 4.5h18l-2.4 3.5H5.4L3 4.5Zm3 5.75h12l-2.4 3.5H8.4L6 10.25Zm3 5.75h6l-3 4.5-3-4.5Z',
  },
  'particle-ai': {
    fillRule: 'evenodd',
    d: 'M12 2.5a9.5 9.5 0 1 0 9.5 9.5A9.5 9.5 0 0 0 12 2.5Zm0 3a6.5 6.5 0 1 1-6.5 6.5A6.5 6.5 0 0 1 12 5.5Zm0 3.25a3.25 3.25 0 1 0 3.25 3.25A3.25 3.25 0 0 0 12 8.75Z',
  },
  liquid: {
    fillRule: 'evenodd',
    d: 'M12 2.5C8.5 7.2 5 10.6 5 14.5a7 7 0 1 0 14 0c0-3.9-3.5-7.3-7-12Zm0 15.8a3.8 3.8 0 0 1-3.8-3.8c0-1.6 1.2-3.5 3.8-6.9 2.6 3.4 3.8 5.3 3.8 6.9a3.8 3.8 0 0 1-3.8 3.8Z',
  },
  bfl: {
    fillRule: 'evenodd',
    d: 'M12 2.5L21 19.5H3L12 2.5Zm0 5.6L7.5 16.8h9L12 8.1Z',
  },
  elevenlabs: {
    d: 'M7 4h3.5v16H7V4Zm6.5 0H17v16h-3.5V4Z',
  },
  cartesia: {
    d: 'M2 12c2.2-5 4.4-5 6.6 0s4.4 5 6.6 0 4.4-5 6.8 0v2.4c-2.2-4.8-4.5-4.8-6.8 0s-4.4 4.8-6.6 0-4.4-4.8-6.6 0V12Z',
  },
  inworld: {
    fillRule: 'evenodd',
    d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 3.2a6.8 6.8 0 1 1 0 13.6 6.8 6.8 0 0 1 0-13.6Zm0 3.3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  },
  'fish-audio': {
    fillRule: 'evenodd',
    d: 'M21.5 12c-3.1-4.1-7.1-6-11.1-5.4-1.7.3-3.1 1-4.3 2L2.5 6.3v11.4l3.6-2.3c1.2 1 2.6 1.7 4.3 2 4 .6 8-1.3 11.1-5.4Zm-6.2-1.4a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8Z',
  },
  'ocr-space': {
    fillRule: 'evenodd',
    d: 'M4 4h6v2.5H6.5V10H4V4Zm10 0h6v6h-2.5V6.5H14V4ZM4 14h2.5v3.5H10V20H4v-6Zm13.5 0H20v6h-6v-2.5h3.5V14ZM8.5 9.5h7v2h-7v-2Zm0 3.5h5v2h-5v-2Z',
  },
  openalex: {
    fillRule: 'evenodd',
    d: 'M12 3L3 7.5v9L12 21l9-4.5v-9L12 3Zm0 2.8L18.2 8.9 12 12 5.8 8.9 12 5.8Zm-6.5 5.4l5.3 2.6v4.6l-5.3-2.6v-4.6Zm13 0v4.6l-5.3 2.6v-4.6l5.3-2.6Z',
  },
  tavily: {
    fillRule: 'evenodd',
    d: 'M10.5 3.5a7 7 0 1 0 4.35 12.48l4.33 4.34 1.77-1.77-4.34-4.33A7 7 0 0 0 10.5 3.5Zm0 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z',
  },
  cloudflare: {
    d: 'M16.6 17.5H6.2a3.7 3.7 0 0 1-.4-7.38A5.2 5.2 0 0 1 15.8 8.7a4.3 4.3 0 0 1 5.7 4.05c0 2.62-2.18 4.75-4.9 4.75Zm2.2-7.15a2.1 2.1 0 0 0-2.05 1.65l-.35 1.4h4.2a1.75 1.75 0 0 0-1.8-3.05Z',
  },
  perplexity: {
    fillRule: 'evenodd',
    d: 'M11.15 2h1.7v6.1l4.4-4.2v4.85h3.5v6.5h-3.5v4.85l-4.4-4.2V22h-1.7v-6.1l-4.4 4.2v-4.85h-3.5v-6.5h3.5V3.9l4.4 4.2V2Zm0 8.45H4.95v3.1h6.2v-3.1Zm1.7 0v3.1h6.2v-3.1h-6.2Zm-4.4-2.55v.85h2.4l-2.4-2.3v1.45Zm7.1 0V6.45l-2.4 2.3h2.4v-.85Zm-7.1 8.2v-1.45l2.4 2.3h-2.4v-.85Zm7.1 0v.85h-2.4l2.4-2.3v1.45Z',
  },
  langchain: {
    fillRule: 'evenodd',
    d: 'M9.2 5a4.8 4.8 0 0 0 0 9.6h2.2v-2.4H9.2a2.4 2.4 0 1 1 0-4.8h3.4V5H9.2Zm5.6 4.4h-2.2v2.4h2.2a2.4 2.4 0 1 1 0 4.8h-3.4V19h3.4a4.8 4.8 0 0 0 0-9.6Z',
  },
  respan: {
    fillRule: 'evenodd',
    d: 'M3 6.5h18v2.6H3V6.5Zm2.5 4.2h13v2.6h-13v-2.6ZM3 14.9h18v2.6H3v-2.6Z',
  },
  antdigital: {
    fillRule: 'evenodd',
    d: 'M12 2.5L20.5 7.4v9.2L12 21.5 3.5 16.6V7.4L12 2.5Zm0 3.7L7.5 16h2.4l.9-2.2h2.4l.9 2.2h2.4L12 6.2Zm0 3.8l-.8 2h1.6l-.8-2Z',
  },
  thinkingmachines: {
    fillRule: 'evenodd',
    d: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 3.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0ZM6.2 6.2v2.6h2.6V6.2H6.2Zm9 0v2.6h2.6V6.2h-2.6Zm-9 9v2.6h2.6v-2.6H6.2Z',
  },
  poolside: {
    fillRule: 'evenodd',
    d: 'M3 6.5C5.2 4.8 7.6 4.8 9.8 6.5c2.2 1.7 4.6 1.7 6.8 0 1.4-1.1 2.9-1.4 4.4-.9v2.8c-1.5-.6-2.9-.2-4.4.9-2.2 1.7-4.6 1.7-6.8 0-2.2-1.7-4.6-1.7-6.8 0V6.5Zm0 5.5c2.2-1.7 4.6-1.7 6.8 0 2.2 1.7 4.6 1.7 6.8 0 1.4-1.1 2.9-1.4 4.4-.9v2.8c-1.5-.6-2.9-.2-4.4.9-2.2 1.7-4.6 1.7-6.8 0-2.2-1.7-4.6-1.7-6.8 0V12Zm0 5.5c2.2-1.7 4.6-1.7 6.8 0 2.2 1.7 4.6 1.7 6.8 0 1.4-1.1 2.9-1.4 4.4-.9v2.8c-1.5-.6-2.9-.2-4.4.9-2.2 1.7-4.6 1.7-6.8 0-2.2-1.7-4.6-1.7-6.8 0v-2.8Z',
  },
  moondream: {
    d: 'M14.2 3.2A8.8 8.8 0 1 0 20.8 15a6.6 6.6 0 0 1-8.9-8.9 8.7 8.7 0 0 1 2.3-2.9Zm3.3 1.3l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z',
  },
  deepgram: {
    d: 'M3 10h2.4v4H3v-4Zm4-3.5h2.4v11H7v-11Zm4-3h2.4v17H11v-17Zm4 4h2.4v9H15v-9Zm4 2.5h2.4v4H19v-4Z',
  },
  canopylabs: {
    fillRule: 'evenodd',
    d: 'M12 3C6.9 3 3 6.9 3 12c0 3.7 2.2 6.8 5.4 8.2v-2.9A6.2 6.2 0 0 1 5.8 12a6.2 6.2 0 1 1 12.4 0 6.2 6.2 0 0 1-2.6 5.3v2.9c3.2-1.4 5.4-4.5 5.4-8.2 0-5.1-3.9-9-9-9Zm0 5.2a3.8 3.8 0 0 0-3.8 3.8c0 1.5.9 2.8 2.2 3.4V21h3.2v-5.6c1.3-.6 2.2-1.9 2.2-3.4A3.8 3.8 0 0 0 12 8.2Z',
  },
  baai: {
    fillRule: 'evenodd',
    d: 'M5 3.5h8.2a4.6 4.6 0 0 1 3.1 8 4.8 4.8 0 0 1-2.4 9H5v-17Zm3.2 3v3.8h4.5a1.9 1.9 0 0 0 0-3.8H8.2Zm0 6.6v4.4h5.2a2.2 2.2 0 0 0 0-4.4H8.2Z',
  },
  vaaya: {
    d: 'M3 4.5h3.8L12 16.2 17.2 4.5H21L13.7 20h-3.4L3 4.5Zm5.6 0h2.6L12 6.8l.8-2.3h2.6L12 11.8 8.6 4.5Z',
  },
  clod: {
    fillRule: 'evenodd',
    d: 'M6.5 4h11v2.2h-11V4Zm10.1 15.5H7.4a4.4 4.4 0 0 1-.6-8.76 5.6 5.6 0 0 1 10.6-1.1 3.9 3.9 0 0 1-.8 9.86Zm-9.2-6a1.9 1.9 0 0 0 0 3.8h9.2a1.7 1.7 0 0 0 .2-3.38l-1.5-.18-.4-1.44a3.4 3.4 0 0 0-6.5.24l-.35 1.12-1.15.16c.18-.1.34-.32.5-.32Z',
  },
  freeinference: {
    fillRule: 'evenodd',
    d: 'M4 3h16v10.2c0 4.4-3.3 7.5-8 8.8-4.7-1.3-8-4.4-8-8.8V3Zm2.8 2.6v7.6c0 3 2.1 5.1 5.2 6.1 3.1-1 5.2-3.1 5.2-6.1V5.6H6.8Zm2 2.4h2v6.6h-2V8Zm4.4 0h2v6.6h-2V8Z',
  },
  orcarouter: {
    fillRule: 'evenodd',
    d: 'M12 2.5C6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5s9.5-4.3 9.5-9.5S17.2 2.5 12 2.5Zm1.4 3.6c.4 3.2 2.4 5.2 4.9 6.1-2.8.8-4.7 2.8-5.9 5.5-2.9-.7-5.5-3.2-6.2-6.3 2.4-2.8 4.8-4.4 7.2-5.3Zm-3.8 5.1a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8Z',
  },
  bazaarlink: {
    fillRule: 'evenodd',
    d: 'M8.5 3.5L14 9l-5.5 5.5L3 9l5.5-5.5Zm0 3.2L6.2 9l2.3 2.3L10.8 9 8.5 6.7Zm7 2.8L21 15l-5.5 5.5L10 15l5.5-5.5Zm0 3.2L13.2 15l2.3 2.3 2.3-2.3-2.3-2.3Z',
  },
  'nous-portal': {
    fillRule: 'evenodd',
    d: 'M12 2l2.6 6.8L21.5 11.5l-6.9 2.6L12 21l-2.6-6.9-6.9-2.6 6.9-2.7L12 2Zm0 6.7a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
  },
  'amd-token-factory': {
    d: 'M4 4h16v16l-4.6-4.6V8.6H8.6L4 4Zm4.6 6.8L4 15.4V20h4.6l4.6-4.6h-4.6v-4.6Z',
  },
  groq: {
    d: 'M12 3a9 9 0 1 0 9 9v-1.2h-8.5v2.8h5.3A5.8 5.8 0 1 1 12 6.2c1.7 0 3.2.7 4.3 1.9l2.1-2.1A8.9 8.9 0 0 0 12 3Z',
  },
  requesty: {
    fillRule: 'evenodd',
    d: 'M5 5h8.5a4.5 4.5 0 0 1 2.2 8.4L19.5 19h-3.6l-3.3-5H8.2v5H5V5Zm3.2 2.8v3.6h5a1.8 1.8 0 1 0 0-3.6h-5Z',
  },
  'kilo-gateway': {
    d: 'M5 4h3.2v6.9L15.1 4H19l-6.8 7.3L19.5 20h-4l-5.6-6.7-1.7 1.8V20H5V4Z',
  },
  modelscope: {
    fillRule: 'evenodd',
    d: 'M12 2.5 21 12l-9 9.5L3 12l9-9.5Zm0 4.3L7.2 12 12 17.2 16.8 12 12 6.8Zm0 2.7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  },
  xiaomi: {
    fillRule: 'evenodd',
    d: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm1.2 5v8h2.2v-5.8h3.4a1.1 1.1 0 0 1 1.1 1.1V16h2.2v-4.9A3.1 3.1 0 0 0 13 8H7.2Zm3.1 3.5V16h2.1v-4.5h-2.1Z',
  },
  merkium: {
    fillRule: 'evenodd',
    d: 'M3 19.5V4.5h3.2L12 12.6l5.8-8.1H21v15h-3V9.7L12 17.8 6 9.7v9.8H3Z',
  },
  opentyphoon: {
    fillRule: 'evenodd',
    d: 'M12 2.5c4.7 0 8.5 3.2 9.3 7.6-1.5-2-3.9-3.2-6.6-3.2-3.6 0-6.5 2.4-7.1 5.6a5.1 5.1 0 0 0 4.4 2.5c1.7 0 3.1-.8 4-2.1-.6 3.5-3.6 6.1-7.3 6.1-3.4 0-6.2-2.2-7.1-5.3C2.4 7.3 6.7 2.5 12 2.5Zm0 7.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Z',
  },
  coarena: {
    fillRule: 'evenodd',
    d: 'M9.5 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm0 2.6a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8Zm5-2.6a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm0 2.6a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8Z',
  },
  kado: {
    fillRule: 'evenodd',
    d: 'M12 2.5 21 12l-9 9.5L3 12l9-9.5Zm-1.2 4.3-4.6 4.8h4.6V6.8Zm2.4 0v4.8h4.6l-4.6-4.8Zm-7 6.8 4.6 4.8v-4.8H6.2Zm7 0v4.8l4.6-4.8h-4.6Z',
  },
  aihorde: {
    fillRule: 'evenodd',
    d: 'M12 2.5 16.5 5v5L12 12.5 7.5 10V5L12 2.5Zm-5.5 9L11 14v5l-4.5 2.5L2 19v-5l4.5-2.5Zm11 0L22 14v5l-4.5 2.5L13 19v-5l4.5-2.5Z',
  },
  blockrun: {
    fillRule: 'evenodd',
    d: 'M4 4h9v5.5H4V4Zm5 6.8h11v4.4H9v-4.4ZM4 16.4h12V20H4v-3.6Z',
  },
  munito: {
    fillRule: 'evenodd',
    d: 'M12 2.5 20 6v6.5c0 4.6-3.4 7.8-8 9-4.6-1.2-8-4.4-8-9V6l8-3.5Zm-4.2 5.9v7.4h2.1v-4.1l2.1 2.5 2.1-2.5v4.1h2.1V8.4h-2l-2.2 2.7-2.2-2.7h-2Z',
  },
  tokenrouter: {
    fillRule: 'evenodd',
    d: 'M12 2.5a9.5 9.5 0 1 0 9.5 9.5A9.5 9.5 0 0 0 12 2.5Zm0 2.6a6.9 6.9 0 0 1 6.4 4.3H14a2.6 2.6 0 0 0-4 0H5.6A6.9 6.9 0 0 1 12 5.1Zm0 13.8a6.9 6.9 0 0 1-6.4-4.3H10a2.6 2.6 0 0 0 4 0h4.4a6.9 6.9 0 0 1-6.4 4.3Zm0-8.4a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z',
  },
  'dl-new': {
    d: 'M4 5h6.5a6.5 6.5 0 0 1 0 13H4V5Zm3.2 2.8v7.4h3.2a3.7 3.7 0 0 0 0-7.4H7.2ZM16.8 5H20v10.2h2.2V18h-5.4V5Z',
  },
  kitani: {
    fillRule: 'evenodd',
    d: 'M12 2.5 14.5 9l6.5 3-6.5 3-2.5 6.5L9.5 15 3 12l6.5-3L12 2.5Zm0 6.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  },
  tokenharbor: {
    fillRule: 'evenodd',
    d: 'M10.8 3h2.4v3.2h3.5v2.3h-3.5v8.8a4.6 4.6 0 0 0 4.3-3.1l2.2.8a7 7 0 0 1-15.4 0l2.2-.8a4.6 4.6 0 0 0 4.3 3.1V8.5H7.3V6.2h3.5V3Z',
  },
  zro: {
    fillRule: 'evenodd',
    d: 'M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 2.8a6.2 6.2 0 0 1 3.7 1.2l-8.7 8.7a6.2 6.2 0 0 1 5-9.9Zm0 12.4a6.2 6.2 0 0 1-3.7-1.2l8.7-8.7a6.2 6.2 0 0 1-5 9.9Z',
  },
  waterfall: {
    d: 'M3 5.5c3-1.4 6-1.4 9 0s6 1.4 9 0v2.8c-3 1.4-6 1.4-9 0s-6-1.4-9 0V5.5Zm0 5.1c3-1.4 6-1.4 9 0s6 1.4 9 0v2.8c-3 1.4-6 1.4-9 0s-6-1.4-9 0v-2.8Zm0 5.1c3-1.4 6-1.4 9 0s6 1.4 9 0v2.8c-3 1.4-6 1.4-9 0s-6-1.4-9 0v-2.8Z',
  },
  llmtr: {
    d: 'M3.5 4.5h3.2v12h4.8v3h-8v-15Zm9.5 0h7.5v3H18v12h-3.2v-12H13v-3Z',
  },
  gonka: {
    d: 'M13.5 2.5 5 13h6.2l-1.5 8.5L19 11h-6.2l.7-8.5Z',
  },
  runcrate: {
    fillRule: 'evenodd',
    d: 'M12 2.5 20.5 7.2v9.6L12 21.5 3.5 16.8V7.2L12 2.5Zm0 2.8L6.5 8.4l5.5 3.1 5.5-3.1L12 5.3ZM5.9 10.6v4.8l5 2.8v-4.8l-5-2.8Zm12.2 0-5 2.8v4.8l5-2.8v-4.8Z',
  },
  routeway: {
    d: 'M4 5h4.5l4.2 5.5L16.8 5H20l-5.6 7 5.6 7h-3.2l-4.1-5.5L8.5 19H4l5.6-7L4 5Z',
  },
  plugsky: {
    fillRule: 'evenodd',
    d: 'M8 3h2.4v4.5H8V3Zm5.6 0H16v4.5h-2.4V3ZM5.5 8.5h13v3.8a6.5 6.5 0 0 1-5.3 6.4V21h-2.4v-2.3a6.5 6.5 0 0 1-5.3-6.4V8.5Zm2.5 2.3v1.5a4 4 0 0 0 8 0v-1.5H8Z',
  },
  malibu: {
    d: 'M3 16.5C5.5 10 8 7.5 10.5 12c1.5 2.7 3 2.7 4.5 0 1.8-3.2 3.8-4.2 6-1.5v3.2c-1.5-1.5-2.6-1-3.8 1.2-2.4 4.3-5.8 4.3-8.2 0-1.3-2.3-2.5-1.4-4 2.6L3 16.5Z',
  },
  synap402: {
    fillRule: 'evenodd',
    d: 'M6 4.5a3 3 0 1 1 2.7 4.3l4.6 2.6a3 3 0 0 1 4.7-1.4 3 3 0 1 1-4.5 3.5l-4.6 2.6A3 3 0 1 1 6 13.5c.6 0 1.2.2 1.7.5l4.4-2.5-4.4-2.5c-.5.3-1.1.5-1.7.5a3 3 0 0 1 0-5Z',
  },
  inpherio: {
    fillRule: 'evenodd',
    d: 'M12 2.5 20.5 7v10L12 21.5 3.5 17V7L12 2.5Zm0 2.9L6.1 8.5v7L12 18.6l5.9-3.1v-7L12 5.4Zm-1.2 3.2h2.4v6.8h-2.4V8.6Z',
  },
  'llm-kiwi': {
    d: 'M4 3h4v8l7-8h5l-8 9 8 9h-5l-7-8v8H4Z',
  },
  siliconflow: {
    fillRule: 'evenodd',
    d: 'M4 6.5C4 4.6 5.6 3 7.5 3h9C18.4 3 20 4.6 20 6.5c0 1.3-.7 2.4-1.8 3H8.4a1.4 1.4 0 0 0 0 2.8h8.1A3.5 3.5 0 0 1 20 15.8v1.7c0 1.9-1.6 3.5-3.5 3.5h-9A3.5 3.5 0 0 1 4 17.5c0-1.3.7-2.4 1.8-3h9.8a1.4 1.4 0 0 0 0-2.8H7.5A3.5 3.5 0 0 1 4 8.2V6.5Z',
  },
};

export function getModelBrandKey(model: Pick<WiresealModel, 'id'> | string): BrandKey {
  const id = typeof model === 'string' ? model : model.id;
  const prefix = id.split('/')[0]?.toLowerCase() ?? '';
  switch (prefix) {
    case 'openai':
    case 'gpt-6':
      return 'openai';
    case 'google':
      return 'google';
    case 'moonshotai':
      return 'moonshotai';
    case 'deepseek':
      return 'deepseek';
    case 'x-ai':
      return 'x-ai';
    case 'z-ai':
      return 'z-ai';
    case 'mistralai':
      return 'mistralai';
    case 'meta':
    case 'meta-llama':
      return 'meta';
    case 'nvidia':
      return 'nvidia';
    case 'qwen':
      return 'qwen';
    case 'minimax':
    case 'minimaxai':
      return 'minimax';
    case 'prime-intellect':
      return 'prime-intellect';
    case 'stepfun-ai':
      return 'stepfun-ai';
    case 'upstage':
      return 'upstage';
    case 'reflection':
      return 'reflection';
    case 'recursive':
      return 'recursive';
    case 'cohere':
    case 'command-a':
    case 'north-code':
      return 'cohere';
    case 'microsoft':
      return 'microsoft';
    case 'tencent':
    case 'hy4':
      return 'tencent';
    case 'scaledown':
      return 'scaledown';
    case 'particle-ai':
      return 'particle-ai';
    case 'liquid':
      return 'liquid';
    case 'thinkingmachines':
    case 'inkling-2':
      return 'thinkingmachines';
    case 'poolside':
    case 'laguna-2':
      return 'poolside';
    case 'moondream':
      return 'moondream';
    case 'deepgram':
      return 'deepgram';
    case 'canopylabs':
      return 'canopylabs';
    case 'baai':
      return 'baai';
    case 'vaaya':
    case 'kokoro':
      return 'vaaya';
    case 'clod':
      return 'clod';
    case 'freeinference':
      return 'freeinference';
    case 'orcarouter':
      return 'orcarouter';
    case 'bazaarlink':
      return 'bazaarlink';
    case 'nous-portal':
      return 'nous-portal';
    case 'amd-token-factory':
      return 'amd-token-factory';
    case 'groq':
      return 'groq';
    case 'requesty':
      return 'requesty';
    case 'kilo-gateway':
      return 'kilo-gateway';
    case 'modelscope':
      return 'modelscope';
    case 'xiaomi':
    case 'mimo-2':
      return 'xiaomi';
    case 'merkium':
      return 'merkium';
    case 'opentyphoon':
    case 'typhoon':
      return 'opentyphoon';
    case 'fish-audio':
      return 'fish-audio';
    case 'ocr-space':
      return 'ocr-space';
    case 'openalex':
      return 'openalex';
    case 'tavily':
      return 'tavily';
    case 'coarena':
      return 'coarena';
    case 'kado':
      return 'kado';
    case 'aihorde':
      return 'aihorde';
    case 'blockrun':
      return 'blockrun';
    case 'munito':
      return 'munito';
    case 'tokenrouter':
      return 'tokenrouter';
    case 'dl-new':
      return 'dl-new';
    case 'kitani':
      return 'kitani';
    case 'tokenharbor':
      return 'tokenharbor';
    case 'zro':
      return 'zro';
    case 'waterfall':
      return 'waterfall';
    case 'llmtr':
      return 'llmtr';
    case 'gonka':
      return 'gonka';
    case 'runcrate':
      return 'runcrate';
    case 'routeway':
      return 'routeway';
    case 'plugsky':
      return 'plugsky';
    case 'malibu':
      return 'malibu';
    case 'synap402':
      return 'synap402';
    case 'inpherio':
      return 'inpherio';
    case 'llm-kiwi':
      return 'llm-kiwi';
    case 'siliconflow':
      return 'siliconflow';
    case 'black-forest-labs':
      return 'bfl';
    case 'elevenlabs':
      return 'elevenlabs';
    case 'cartesia':
      return 'cartesia';
    case 'inworld':
      return 'inworld';
    case 'cloudflare':
    case 'cloudflare-workers-ai':
      return 'cloudflare';
    case 'perplexity':
      return 'perplexity';
    case 'langchain':
      return 'langchain';
    case 'respan':
      return 'respan';
    case 'antdigital':
      return 'antdigital';
    case 'openrouter':
    default:
      return 'openrouter';
  }
}

function BrandSvgGlyph({
  brandKey,
  fill = 'currentColor',
}: {
  readonly brandKey: BrandKey;
  readonly fill?: string;
}) {
  const def = BRAND_PATHS[brandKey] ?? BRAND_PATHS.openrouter;
  return <path fill={fill} fillRule={def.fillRule} d={def.d} />;
}

export function BrandIcon({
  brandKey,
  size = 16,
  className,
}: {
  readonly brandKey: BrandKey;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <BrandSvgGlyph brandKey={brandKey} />
    </svg>
  );
}
