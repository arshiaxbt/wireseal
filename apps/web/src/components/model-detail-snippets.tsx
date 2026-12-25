'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { ShieldCheck, Zap } from 'lucide-react';
import { useWireseal } from './app-providers';
import { CopyButton } from './copy-button';
import { HighlightedCode } from './code-highlight';
import { cn } from '@/lib/utils';

type SnippetTab = 'sdk-ts' | 'ai-sdk' | 'sdk-py' | 'curl';

export interface ModelDetailSnippetsProps {
  readonly kind: 'llm' | 'media';
  readonly modelId: string;
  readonly endpoint: string;
  readonly defaultVoice?: string;
  readonly hasZdrRoute: boolean;
  readonly neverStopPeers?: readonly string[];
  readonly initialApiBaseUrl: string;
}

const INSTALL_COMMANDS: Readonly<Partial<Record<SnippetTab, string>>> = {
  'sdk-ts': 'npm i @wireseal/sdk',
  'ai-sdk': 'npm i @wireseal/ai-sdk-provider ai',
  'sdk-py': 'pip install wireseal',
};

function buildLlmSnippet(
  tab: SnippetTab,
  modelId: string,
  baseModelId: string,
  baseUrl: string,
  apiKey: string,
  neverStopEnabled: boolean,
  zdrEnabled: boolean,
  peers: readonly string[],
): string {
  const peerLine = peers.length > 0 ? peers.join(' -> ') : '';

  if (tab === 'sdk-ts') {
    const comment = peerLine ? `// Never-Stop failover peers: ${peerLine}\n` : '';
    const modEntries: string[] = [];
    if (neverStopEnabled) modEntries.push('neverStop: true');
    if (zdrEnabled) modEntries.push('zdr: true');
    const modLine =
      modEntries.length > 0 ? `\n  defaultModifiers: { ${modEntries.join(', ')} },` : '';

    return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${modLine}
});

${comment}const { data, meta } = await client.chat.completions.create({
  model: "${baseModelId}",
  messages: [
    { role: "user", content: "Explain Ed25519 receipts in two sentences." },
  ],
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.servedProvider);`;
  }

  if (tab === 'ai-sdk') {
    const comment = peerLine ? `// Never-Stop failover peers: ${peerLine}\n` : '';
    const modEntries: string[] = [];
    if (neverStopEnabled) modEntries.push('neverStop: true');
    if (zdrEnabled) modEntries.push('zdr: true');
    const modLine =
      modEntries.length > 0 ? `\n  defaultModifiers: { ${modEntries.join(', ')} },` : '';

    return `import { generateText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: "${apiKey}",
  baseURL: "${baseUrl}",${modLine}
});

${comment}const { text, providerMetadata } = await generateText({
  model: wireseal("${baseModelId}"),
  prompt: "Explain Ed25519 receipts in two sentences.",
});

console.log(text);
console.log(providerMetadata?.wireseal);`;
  }

  if (tab === 'sdk-py') {
    const comment = peerLine ? `# Never-Stop failover peers: ${peerLine}\n` : '';
    const kwFlags = [
      neverStopEnabled ? '    never_stop=True,' : '',
      zdrEnabled ? '    zdr=True,' : '',
    ]
      .filter(Boolean)
      .join('\n');

    return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")

${comment}res = client.chat_completions(
    model="${baseModelId}",
    messages=[
        {"role": "user", "content": "Explain Ed25519 receipts in two sentences."},
    ],${kwFlags ? `\n${kwFlags}` : ''}
)

print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider)`;
  }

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

function buildMediaSnippet(
  tab: SnippetTab,
  modelId: string,
  baseModelId: string,
  endpoint: string,
  apiOrigin: string,
  apiKey: string,
  zdrEnabled: boolean,
  defaultVoice?: string,
): string {
  const baseUrl = `${apiOrigin}/v1`;
  const fullEndpoint = `${apiOrigin}${endpoint}`;
  const tsModLine = zdrEnabled ? '\n  defaultModifiers: { zdr: true },' : '';
  const pyZdrArg = zdrEnabled ? '\n    zdr=True,' : '';

  if (endpoint === '/v1/decisions') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.decisions.create({
  model: "${baseModelId}",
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
});

console.log(data, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.decisions(
    model="${baseModelId}",
    input="Customer requests a refund for an order delivered 4 days ago.",
    questions={
        "refund_eligible": {
            "type": "noul",
            "criteria": {
                "true": "Within 30-day return policy",
                "false": "Outside return window",
            },
        }
    },${pyZdrArg}
)
print(res.data, res.meta.receipt_id)`;
    }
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

  if (endpoint === '/v1/images/generations') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.images.generate({
  model: "${baseModelId}",
  prompt: "Minimal emerald crystal prism on matte obsidian glass",
  size: "1024x1024",
});

console.log(data.data[0]?.url ?? data.data[0]?.b64_json?.slice(0, 48), meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.images_generate(
    "Minimal emerald crystal prism on matte obsidian glass",
    model="${baseModelId}",
    size="1024x1024",${pyZdrArg}
)
item = res.data["data"][0]
print(item.get("url") or item.get("b64_json", "")[:48], res.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${modelId}",
    "prompt": "Minimal emerald crystal prism on matte obsidian glass",
    "size": "1024x1024"
  }'`;
  }

  if (endpoint === '/v1/audio/speech') {
    const voice = defaultVoice ?? 'alloy';
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";
import { writeFile } from "node:fs/promises";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const audio = await client.audio.speech({
  model: "${baseModelId}",
  voice: "${voice}",
  input: "Hello from Wireseal verified free TTS.",
});

await writeFile("speech.mp3", audio.data);
console.log("Bytes:", audio.data.byteLength, audio.meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
audio = client.audio_speech(
    "Hello from Wireseal verified free TTS.",
    model="${baseModelId}",
    voice="${voice}",${pyZdrArg}
)
Path("speech.mp3").write_bytes(audio.content)
print("Bytes:", len(audio.content), audio.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","voice":"${voice}","input":"Hello from Wireseal verified free TTS."}' \\
  --output speech.mp3`;
  }

  if (endpoint === '/v1/audio/transcriptions') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";
import { readFile } from "node:fs/promises";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const bytes = await readFile("speech-sample.wav");
const { data, meta } = await client.audio.transcriptions({
  model: "${baseModelId}",
  file: bytes,
  filename: "speech-sample.wav",
  contentType: "audio/wav",
});

console.log(data.text, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from pathlib import Path
from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
# Sample asset: https://wireseal.dev/samples/speech-sample.wav
res = client.audio_transcriptions(
    Path("speech-sample.wav"),
    model="${baseModelId}",${pyZdrArg}
)
print(res.data["text"], res.meta.receipt_id)`;
    }
    return `curl -sLO https://wireseal.dev/samples/speech-sample.wav && \\
curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -F "model=${modelId}" \\
  -F "file=@speech-sample.wav"`;
  }

  if (endpoint === '/v1/embeddings') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.embeddings.create({
  model: "${baseModelId}",
  input: "Ed25519 verified AI receipts",
});

console.log("Dimensions:", data.data[0]?.embedding.length, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.embeddings(
    model="${baseModelId}",
    input="Ed25519 verified AI receipts",${pyZdrArg}
)
print("Dimensions:", len(res.data["data"][0]["embedding"]), res.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","input":"Ed25519 verified AI receipts"}'`;
  }

  if (endpoint === '/v1/rerank') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.rerank.create({
  model: "${baseModelId}",
  query: "Ed25519 cryptographic receipts",
  documents: [
    "Unverified API proxy response",
    "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
  ],
});

console.log(data.results, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.rerank(
    "Ed25519 cryptographic receipts",
    [
        "Unverified API proxy response",
        "Per-response Ed25519 signed receipt compacted into C2SP Merkle tiles",
    ],
    model="${baseModelId}",${pyZdrArg}
)
print(res.data["results"], res.meta.receipt_id)`;
    }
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

  if (endpoint === '/v1/ocr') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.ocr.create({
  model: "${baseModelId}",
  image_url: "https://wireseal.dev/samples/invoice-sample.png",
});

console.log(data.markdown ?? data.text, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.ocr(
    "https://wireseal.dev/samples/invoice-sample.png",
    model="${baseModelId}",${pyZdrArg}
)
print(res.data.get("markdown") or res.data.get("text"), res.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","image_url":"https://wireseal.dev/samples/invoice-sample.png"}'`;
  }

  if (endpoint === '/v1/3d/generations') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.threeD.generate({
  model: "${baseModelId}",
  prompt: "Emerald geometric prism artifact with studio lighting",
});

console.log(data, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.generate_3d(
    "Emerald geometric prism artifact with studio lighting",
    model="${baseModelId}",${pyZdrArg}
)
print(res.data, res.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald geometric prism artifact with studio lighting"}'`;
  }

  if (endpoint === '/v1/videos/generations') {
    if (tab === 'sdk-ts') {
      return `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: "${apiKey}",
  baseUrl: "${baseUrl}",${tsModLine}
});

const { data, meta } = await client.videos.generate({
  model: "${baseModelId}",
  prompt: "Emerald geometric prism artifact rotating in soft studio light",
});

console.log(data, meta.receiptId);`;
    }
    if (tab === 'sdk-py') {
      return `from wireseal import Wireseal

client = Wireseal(api_key="${apiKey}", base_url="${baseUrl}")
res = client.generate_video(
    "Emerald geometric prism artifact rotating in soft studio light",
    model="${baseModelId}",${pyZdrArg}
)
print(res.data, res.meta.receipt_id)`;
    }
    return `curl ${fullEndpoint} \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${modelId}","prompt":"Emerald geometric prism artifact rotating in soft studio light"}'`;
  }

  return buildLlmSnippet(tab, modelId, baseModelId, baseUrl, apiKey, false, zdrEnabled, []);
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
  const { apiBaseUrl, lastMintedKey, zdrOnly, setZdrOnly } = useWireseal();

  const [activeTab, setActiveTab] = React.useState<SnippetTab>('sdk-ts');
  const [neverStopEnabled, setNeverStopEnabled] = React.useState(false);
  const zdrEnabled = hasZdrRoute && zdrOnly;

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

  const tabs: readonly { readonly id: SnippetTab; readonly label: string }[] =
    kind === 'llm'
      ? [
          { id: 'sdk-ts', label: '@wireseal/sdk' },
          { id: 'ai-sdk', label: '@wireseal/ai-sdk-provider' },
          { id: 'sdk-py', label: 'Python (wireseal)' },
          { id: 'curl', label: 'cURL' },
        ]
      : [
          { id: 'sdk-ts', label: '@wireseal/sdk' },
          { id: 'sdk-py', label: 'Python (wireseal)' },
          { id: 'curl', label: 'cURL' },
        ];

  const resolvedTab: SnippetTab =
    kind === 'media' && activeTab === 'ai-sdk' ? 'sdk-ts' : activeTab;

  const installCmd = INSTALL_COMMANDS[resolvedTab];

  const snippet = React.useMemo(() => {
    if (kind === 'llm') {
      return buildLlmSnippet(
        resolvedTab,
        effectiveModelId,
        modelId,
        baseUrl,
        apiKey,
        neverStopEnabled,
        zdrEnabled && hasZdrRoute,
        neverStopEnabled ? neverStopPeers : [],
      );
    }
    return buildMediaSnippet(
      resolvedTab,
      effectiveModelId,
      modelId,
      endpoint,
      effectiveOrigin,
      apiKey,
      zdrEnabled && hasZdrRoute,
      defaultVoice,
    );
  }, [
    apiKey,
    baseUrl,
    defaultVoice,
    effectiveModelId,
    effectiveOrigin,
    endpoint,
    hasZdrRoute,
    kind,
    modelId,
    neverStopEnabled,
    neverStopPeers,
    resolvedTab,
    zdrEnabled,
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
              onClick={() => setZdrOnly((prev) => !prev)}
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
          <div
            role="tablist"
            aria-label="API code snippet language"
            className="no-scrollbar flex items-center gap-5 overflow-x-auto"
          >
            {tabs.map((tab) => {
              const active = resolvedTab === tab.id;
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
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-verified shadow-[0_0_10px_rgba(16,185,129,0.55)]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <CopyButton value={snippet} label="Copy" copiedLabel="Copied" />
        </div>

        {installCmd && (
          <div
            dir="ltr"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface/60 px-4 py-1.5 font-mono text-[11px]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-muted-foreground">Install:</span>
              <code className="truncate text-foreground">{installCmd}</code>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden rounded-full border border-verified-border bg-verified-bg px-2 py-0.5 text-[10px] font-medium text-verified sm:inline-flex">
                0 deps · Apache-2.0
              </span>
              <CopyButton value={installCmd} label="Copy" copiedLabel="Copied" />
            </div>
          </div>
        )}

        <div tabIndex={0} aria-label={`${effectiveModelId} code snippet`} className="overflow-x-auto p-4">
          <pre
            key={`${resolvedTab}:${effectiveModelId}`}
            dir="ltr"
            className="panel-enter font-mono text-[12px] leading-relaxed text-secondary-foreground"
          >
            <code>
              <HighlightedCode code={snippet} />
            </code>
          </pre>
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
