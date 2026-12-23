'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ShieldCheck, Zap } from 'lucide-react';
import { useWireseal } from './app-providers';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { EASE_OUT, SPRING_CONTROL } from '@/lib/motion';
import { cn } from '@/lib/utils';

type SnippetTab = 'curl' | 'typescript' | 'python';

export interface ModelDetailSnippetsProps {
  readonly kind: 'llm' | 'media';
  readonly modelId: string;
  readonly endpoint: string;
  readonly defaultVoice?: string;
  readonly hasZdrRoute: boolean;
  readonly neverStopPeers?: readonly string[];
  readonly initialApiBaseUrl: string;
}

const OPENAI_SDK_ENDPOINTS = new Set<string>([
  '/v1/chat/completions',
  '/v1/images/generations',
  '/v1/audio/speech',
  '/v1/embeddings',
]);

function buildLlmSnippet(
  tab: SnippetTab,
  modelId: string,
  baseUrl: string,
  apiKey: string,
  peers: readonly string[],
): string {
  const peerLine = peers.length > 0 ? peers.join(' -> ') : '';

  if (tab === 'curl') {
    const comment = peerLine ? `# Never-Stop failover peers: ${peerLine}\n` : '';
    return `${comment}curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "messages": [
      {"role": "user", "content": "Explain Ed25519 receipts in two sentences."}
    ]
  }'`;
  }

  if (tab === 'typescript') {
    const comment = peerLine ? `// Never-Stop failover peers: ${peerLine}\n` : '';
    return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",
});

${comment}const completion = await client.chat.completions.create({
  model: "${modelId}",
  messages: [
    { role: "user", content: "Explain Ed25519 receipts in two sentences." },
  ],
});

console.log(completion.choices[0]?.message.content);`;
  }

  const comment = peerLine ? `# Never-Stop failover peers: ${peerLine}\n` : '';
  return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

${comment}completion = client.chat.completions.create(
    model="${modelId}",
    messages=[
        {"role": "user", "content": "Explain Ed25519 receipts in two sentences."},
    ],
)

print(completion.choices[0].message.content)`;
}

function buildMediaSnippet(
  tab: SnippetTab,
  modelId: string,
  endpoint: string,
  apiOrigin: string,
  apiKey: string,
  defaultVoice?: string,
): string {
  const baseUrl = `${apiOrigin}/v1`;
  const fullEndpoint = `${apiOrigin}${endpoint}`;

  if (endpoint === '/v1/decisions') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "input": "Customer requests a refund for an order delivered 4 days ago.",
    "questions": {
      "refund_eligible": {
        "type": "noul",
        "criteria": {
          "true": "Within 30-day return policy",
          "false": "Outside return window"
        }
      }
    }
  }'`;
    }
    if (tab === 'typescript') {
      return `const response = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${apiKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${modelId}",
    input: "Customer requests a refund for an order delivered 4 days ago.",
    questions: {
      refund_eligible: {
        type: "noul",
        criteria: {
          true: "Within 30-day return policy",
          false: "Outside return window",
        },
      },
    },
  }),
});

const decision = await response.json();
console.log(decision);`;
    }
    return `import requests

response = requests.post(
    "${fullEndpoint}",
    headers={"Authorization": "Bearer ${apiKey}"},
    json={
        "model": "${modelId}",
        "input": "Customer requests a refund for an order delivered 4 days ago.",
        "questions": {
            "refund_eligible": {
                "type": "noul",
                "criteria": {
                    "true": "Within 30-day return policy",
                    "false": "Outside return window",
                },
            }
        },
    },
    timeout=30,
)
print(response.json())`;
  }

  if (endpoint === '/v1/images/generations') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "prompt": "Minimal emerald crystal prism on matte obsidian glass",
    "size": "1024x1024"
  }'`;
    }
    if (tab === 'typescript') {
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",
});

const image = await client.images.generate({
  model: "${modelId}",
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",
});

console.log(image.data?.[0]?.url ?? image.data?.[0]?.b64_json?.slice(0, 48));`;
    }
    return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

image = client.images.generate(
    model="${modelId}",
    prompt="Minimal emerald crystal prism on matte obsidian glass",
    size="1024x1024",
)
print(image.data[0].url or image.data[0].b64_json[:48])`;
  }

  if (endpoint === '/v1/audio/speech') {
    const voice = defaultVoice ?? 'alloy';
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","voice":"${voice}","input":"Hello from Wireseal verified free TTS."}' \\
  --output speech.mp3`;
    }
    if (tab === 'typescript') {
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",
});

const audio = await client.audio.speech.create({
  model: "${modelId}",
  voice: "${voice}",
  input: "Hello from Wireseal verified free TTS.",
});

const buffer = Buffer.from(await audio.arrayBuffer());
console.log("Generated bytes:", buffer.byteLength);`;
    }
    return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

with client.audio.speech.with_streaming_response.create(
    model="${modelId}",
    voice="${voice}",
    input="Hello from Wireseal verified free TTS.",
) as response:
    response.stream_to_file("speech.mp3")`;
  }

  if (endpoint === '/v1/audio/transcriptions') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -F "model=${modelId}" \\
  -F "file=@audio.mp3"`;
    }
    if (tab === 'typescript') {
      return `const form = new FormData();
form.append("model", "${modelId}");
form.append("file", audioBlob, "audio.mp3");

const response = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: { Authorization: "Bearer ${apiKey}" },
  body: form,
});

const transcript = await response.json();
console.log(transcript.text);`;
    }
    return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

with open("audio.mp3", "rb") as audio_file:
    transcript = client.audio.transcriptions.create(
        model="${modelId}",
        file=audio_file,
    )
print(transcript.text)`;
  }

  if (endpoint === '/v1/embeddings') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","input":"Ed25519 verified AI receipts"}'`;
    }
    if (tab === 'typescript') {
      return `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "${apiKey}",
});

const res = await client.embeddings.create({
  model: "${modelId}",
  input: "Ed25519 verified AI receipts",
});

console.log("Dimensions:", res.data[0]?.embedding.length);`;
    }
    return `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${apiKey}",
)

res = client.embeddings.create(
    model="${modelId}",
    input="Ed25519 verified AI receipts",
)
print("Dimensions:", len(res.data[0].embedding))`;
  }

  if (endpoint === '/v1/rerank') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "query": "Ed25519 cryptographic receipts",
    "documents": [
      "Unverified API proxy response",
      "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles"
    ]
  }'`;
    }
    if (tab === 'typescript') {
      return `const response = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${apiKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${modelId}",
    query: "Ed25519 cryptographic receipts",
    documents: [
      "Unverified API proxy response",
      "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
    ],
  }),
});

const ranked = await response.json();
console.log(ranked.results);`;
    }
    return `import requests

response = requests.post(
    "${fullEndpoint}",
    headers={"Authorization": "Bearer ${apiKey}"},
    json={
        "model": "${modelId}",
        "query": "Ed25519 cryptographic receipts",
        "documents": [
            "Unverified API proxy response",
            "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
        ],
    },
    timeout=30,
)
print(response.json()["results"])`;
  }

  if (endpoint === '/v1/ocr') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","image_url":"https://example.com/invoice.png"}'`;
    }
    if (tab === 'typescript') {
      return `const response = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${apiKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${modelId}",
    image_url: "https://example.com/invoice.png",
  }),
});

const parsed = await response.json();
console.log(parsed);`;
    }
    return `import requests

response = requests.post(
    "${fullEndpoint}",
    headers={"Authorization": "Bearer ${apiKey}"},
    json={
        "model": "${modelId}",
        "image_url": "https://example.com/invoice.png",
    },
    timeout=30,
)
print(response.json())`;
  }

  if (endpoint === '/v1/3d/generations' || endpoint === '/v1/videos/generations') {
    if (tab === 'curl') {
      return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald geometric prism artifact with studio lighting"}'`;
    }
    if (tab === 'typescript') {
      return `const response = await fetch("${fullEndpoint}", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${apiKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${modelId}",
    prompt: "Emerald geometric prism artifact with studio lighting",
  }),
});

const result = await response.json();
console.log(result);`;
    }
    return `import requests

response = requests.post(
    "${fullEndpoint}",
    headers={"Authorization": "Bearer ${apiKey}"},
    json={
        "model": "${modelId}",
        "prompt": "Emerald geometric prism artifact with studio lighting",
    },
    timeout=60,
)
print(response.status_code, response.json())`;
  }

  return buildLlmSnippet(tab, modelId, baseUrl, apiKey, []);
}

export function ModelDetailSnippets({
  kind,
  modelId,
  endpoint,
  defaultVoice,
  hasZdrRoute,
  neverStopPeers = [],
  initialApiBaseUrl,
}: ModelDetailSnippetsProps) {
  const { apiBaseUrl, lastMintedKey } = useWireseal();
  const reduceMotion = useReducedMotion();

  const [activeTab, setActiveTab] = React.useState<SnippetTab>('curl');
  const [neverStopEnabled, setNeverStopEnabled] = React.useState(false);
  const [zdrEnabled, setZdrEnabled] = React.useState(false);

  const effectiveOrigin = (apiBaseUrl || initialApiBaseUrl).replace(/\/+$/, '');
  const baseUrl = `${effectiveOrigin}/v1`;
  const apiKey = lastMintedKey ?? 'wsl_live_YOUR_API_KEY';

  const modifiers: string[] = [];
  if (kind === 'llm' && neverStopEnabled) {
    modifiers.push('never-stop');
  }
  if (zdrEnabled && hasZdrRoute) {
    modifiers.push('zdr');
  }
  const effectiveModelId = modifiers.length > 0 ? `${modelId}:${modifiers.join(':')}` : modelId;

  const tsLabel = OPENAI_SDK_ENDPOINTS.has(endpoint)
    ? 'TypeScript (OpenAI SDK)'
    : 'TypeScript (Fetch)';

  const tabs: readonly { readonly id: SnippetTab; readonly label: string }[] = [
    { id: 'curl', label: 'cURL' },
    { id: 'typescript', label: tsLabel },
    { id: 'python', label: 'Python' },
  ];

  const snippet = React.useMemo(() => {
    if (kind === 'llm') {
      return buildLlmSnippet(
        activeTab,
        effectiveModelId,
        baseUrl,
        apiKey,
        neverStopEnabled ? neverStopPeers : [],
      );
    }
    return buildMediaSnippet(
      activeTab,
      effectiveModelId,
      endpoint,
      effectiveOrigin,
      apiKey,
      defaultVoice,
    );
  }, [
    activeTab,
    apiKey,
    baseUrl,
    defaultVoice,
    effectiveModelId,
    effectiveOrigin,
    endpoint,
    kind,
    neverStopEnabled,
    neverStopPeers,
  ]);

  return (
    <section aria-labelledby="quick-start-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="quick-start-heading" className="text-sm font-semibold text-foreground">
            Quick-Start API Snippets
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Drop-in authenticated request to{' '}
            <code dir="ltr" className="font-mono text-foreground">
              POST {effectiveOrigin}
              {endpoint}
            </code>{' '}
            with automatic Ed25519 receipt signing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {kind === 'llm' && (
            <button
              type="button"
              onClick={() => setNeverStopEnabled((prev) => !prev)}
              aria-pressed={neverStopEnabled}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 instrument-press',
                neverStopEnabled
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              <Zap className="size-3" aria-hidden="true" />
              <span>:never-stop</span>
            </button>
          )}
          {hasZdrRoute && (
            <button
              type="button"
              onClick={() => setZdrEnabled((prev) => !prev)}
              aria-pressed={zdrEnabled}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 instrument-press',
                zdrEnabled
                  ? 'border-verified-border bg-verified-bg text-verified'
                  : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              <ShieldCheck className="size-3" aria-hidden="true" />
              <span>:zdr</span>
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-inset">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4">
          <LayoutGroup id={`model-snippets-${modelId}`}>
            <div
              role="tablist"
              aria-label="API code snippet language"
              className="no-scrollbar flex items-center gap-5 overflow-x-auto"
            >
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'relative shrink-0 cursor-pointer whitespace-nowrap py-3 text-xs font-medium transition-colors duration-150',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                    {active && (
                      <motion.span
                        layoutId="model-detail-snippet-indicator"
                        aria-hidden="true"
                        transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <CopyButton value={snippet} label="Copy" copiedLabel="Copied" />
        </div>

        <div className="overflow-x-auto p-4">
          <AnimatePresence mode="wait" initial={false}>
            <motion.pre
              key={`${activeTab}:${effectiveModelId}`}
              dir="ltr"
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, transform: 'translateY(3px)' }
              }
              animate={{
                opacity: 1,
                transform: 'translateY(0px)',
                transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.06 } }
                  : {
                      opacity: 0,
                      transform: 'translateY(-2px)',
                      transition: { duration: 0.11, ease: EASE_OUT },
                    }
              }
              className="font-mono text-[12px] leading-relaxed text-secondary-foreground"
            >
              <code>
                <HighlightedCode code={snippet} />
              </code>
            </motion.pre>
          </AnimatePresence>
        </div>

        {kind === 'llm' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
            <span>
              Want zero-downtime flagship routing across all 8 top providers? Pass{' '}
              <code dir="ltr" className="font-mono text-foreground">
                wireseal/never-stop
              </code>{' '}
              or append{' '}
              <code dir="ltr" className="font-mono text-verified">
                :never-stop
              </code>{' '}
              for deterministic 4-model peer failover on HTTP 402/429.
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {lastMintedKey ? 'Using active session key' : '0% BYOK markup'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
