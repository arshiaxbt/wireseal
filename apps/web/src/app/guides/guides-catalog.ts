// SPDX-License-Identifier: AGPL-3.0-only
import {
  getLiveCatalogStats,
  GUIDE_PAGES,
  SEO_API_URL,
  type GuidePageData,
  type GuideSafetyTip,
  type GuideStep,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';

const GUIDE_CATALOG_STATS = getLiveCatalogStats();

export interface GuideCliQuickstart {
  readonly command: string;
  readonly note: string;
}

export const GUIDE_CLI_QUICKSTARTS: Readonly<Record<string, GuideCliQuickstart>> = {
  'free-claude-code-api': {
    command: 'npx @wireseal/cli init --client claude-code',
    note: 'Sets up ANTHROPIC_BASE_URL, auto-failover, :redact, and :zdr automatically — or use manual setup below.',
  },
  'free-cursor-api': {
    command: 'npx @wireseal/cli init --client cursor',
    note: 'Generates Cursor OpenAI Base URL and MCP config in one command — or configure manually below.',
  },
  'free-cline-opencode-api': {
    command: 'npx @wireseal/cli init --client cline',
    note: 'Writes Cline OpenAI-compatible & MCP settings automatically (or pass --client opencode / --client aider).',
  },
  'free-cline-roo-code-api': {
    command: 'npx @wireseal/cli init --client cline',
    note: 'Configures Cline with multi-provider failover automatically — or follow the manual 429 checklist below.',
  },
  'free-opencode-api': {
    command: 'npx @wireseal/cli init --client opencode',
    note: 'Writes opencode.json with Wireseal failover & ZDR defaults automatically — or edit manually below.',
  },
  'free-aider-api': {
    command: 'npx @wireseal/cli init --client aider',
    note: 'Configures Aider OPENAI_API_BASE and .aider.conf.yml in one step — or set up manually below.',
  },
  'free-codex-cli-api': {
    command: 'npx @wireseal/cli init --client codex',
    note: 'Writes ~/.codex/config.toml using native POST /v1/responses automatically — or copy manually below.',
  },
  'free-windsurf-api': {
    command: 'npx @wireseal/cli init --client windsurf',
    note: 'Configures Windsurf custom provider and MCP settings automatically — or follow the steps below.',
  },
  'free-continue-dev-api': {
    command: 'npx @wireseal/cli init --client continue',
    note: 'Updates Continue config.yaml with Wireseal models automatically — or paste manually below.',
  },
  'free-open-webui-api': {
    command: 'npx @wireseal/cli init --client openwebui',
    note: 'Outputs ready-to-paste Open WebUI environment variables — or follow the Docker setup below.',
  },
  'free-goose-api': {
    command: 'npx @wireseal/cli init --client goose',
    note: 'Writes ~/.config/goose/custom_providers/wireseal.json referencing WIRESEAL_API_KEY without overwriting your default OpenAI settings.',
  },
  'free-crush-api': {
    command: 'npx @wireseal/cli init --client crush',
    note: 'Creates or merges crush.json with Wireseal openai-compat routing, :zdr, and Never-Stop headers.',
  },
  'free-cherry-studio-api': {
    command: 'npx @wireseal/cli init --client cherry-studio',
    note: 'Prints ready-to-paste Cherry Studio OpenAI host, model ID, and Streamable HTTP MCP settings.',
  },
  'verify-ai-model-authenticity-ed25519': {
    command: 'npx wireseal-verify receipt <RECEIPT_ID>',
    note: 'Verifies Ed25519 signatures and RFC 6962 C2SP Merkle inclusion proofs offline.',
  },
};

export interface GuideEntry extends Omit<GuidePageData, 'slug'> {
  readonly slug: string;
  readonly group: 'setup' | 'error-rescue';
  readonly matrixEndpoint: string;
  readonly matrixSlug: string;
  readonly matrixAdvantage: string;
}

const EXISTING_GUIDE_MATRIX: Readonly<
  Record<
    string,
    {
      readonly group: 'setup' | 'error-rescue';
      readonly matrixEndpoint: string;
      readonly matrixSlug: string;
      readonly matrixAdvantage: string;
    }
  >
> = {
  'free-claude-code-api': {
    group: 'setup',
    matrixEndpoint: `${SEO_API_URL}/v1/messages`,
    matrixSlug: 'wireseal/auto-code:redact:zdr',
    matrixAdvantage: 'Test Messages routing and enforce ZDR on agent calls',
  },
  'free-cursor-api': {
    group: 'setup',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: 'Scoped Virtual Key auto-modifiers + MCP',
  },
  'free-cline-opencode-api': {
    group: 'setup',
    matrixEndpoint: `${SEO_API_URL}/v1 + /mcp`,
    matrixSlug: 'wireseal/never-stop:compact:redact',
    matrixAdvantage: ':compact stretches free TPM/TPD quotas',
  },
  'zero-data-retention-free-llm-api': {
    group: 'setup',
    matrixEndpoint: `${SEO_API_URL}/v1 (:zdr)`,
    matrixSlug: 'deepseek/deepseek-v4.1-flash-1214:zdr:redact',
    matrixAdvantage: 'Zero-card ZDR pools · Fail-closed HTTP 422',
  },
};

const EXTENDED_GUIDE_PAGES: readonly GuideEntry[] = [
  {
    slug: 'free-cline-roo-code-api',
    group: 'error-rescue',
    shortTitle: 'Cline & Roo Code 429s',
    categoryBadge: 'VS Code',
    title: 'Fix Cline and Roo Code 429s with Free API Pools',
    metaDescription:
      'Reduce HTTP 429 interruptions in Cline and Roo Code with wireseal/auto-code, multi-key pooling and a curl check for upstream and gateway limits.',
    headline: 'Reduce 429 errors in Cline and Roo Code with multi-key pooling',
    targetKeywords: [
      'Cline 429 rate limit',
      'Roo Code free API',
      'Cline OpenAI Compatible base URL',
      'wireseal/auto-code multi-key pooling',
    ],
    tldr:
      'Point the OpenAI Compatible profile at Wireseal and choose wireseal/auto-code. The gateway can retry a rate-limited request on another eligible credential or model before streaming starts. A gateway quota rejection requires backing off even when upstream quota remains.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/auto-code',
    matrixAdvantage: 'Pool provider credentials and diagnose 429s by error code',
    quickSpecs: [
      {
        label: 'API provider',
        value: 'OpenAI Compatible',
        detail: 'Cline or an existing Roo Code installation',
      },
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'The extension adds /chat/completions',
        mono: true,
      },
      {
        label: 'Model ID',
        value: 'wireseal/auto-code',
        detail: 'Routes by task complexity and availability',
        mono: true,
      },
      {
        label: 'Retry timing',
        value: 'Retry-After',
        detail: 'Check the response before resuming the task',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect credentials with independent quotas',
        description:
          'In /keys, add your own free provider credentials under distinct labels. For example, connect Cloudflare Workers AI and a Groq key. Wireseal tracks cooldowns by provider and key label. Keys issued under the same upstream account may share a rate limit. Respect the provider’s usage rules when adding keys.',
      },
      {
        stepNumber: 2,
        title: 'Configure the active profile in each extension',
        description:
          'Create a scoped Wireseal key in /keys. In Cline settings, choose OpenAI Compatible and check both Plan and Act if they use separate configurations. For an existing Roo Code installation, edit the API configuration assigned to the active mode. Enter the actual Wireseal key in the API Key field. Keep upstream keys in the vault.',
        codeTitle: 'Extension settings',
        code: `API Provider: OpenAI Compatible
Base URL: ${SEO_API_URL}/v1
Model ID: wireseal/auto-code`,
      },
      {
        stepNumber: 3,
        title: 'Reproduce one turn outside the editor',
        description:
          'Load the same scoped key into WIRESEAL_API_KEY. Run this once and inspect the HTTP status, headers and JSON body. On success, compare X-Wireseal-Attempted-Providers with X-Wireseal-Upstream-Provider. A positive X-Wireseal-Failover-Count records a switch to another candidate. The provider list shows each provider once, even when multiple keys were tried.',
        codeTitle: 'Shell — inspect the gateway response',
        code: `curl -iS ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/auto-code",
    "messages": [{"role":"user","content":"Write a test for an empty array."}],
    "max_tokens": 256,
    "stream": false
  }'`,
      },
      {
        stepNumber: 4,
        title: 'Use error.code to decide when to resume',
        description:
          'For upstream_rate_limited or provider_cooldown_exhausted, inspect the provider cooldowns in /keys and honor Retry-After. For user_rpm_exceeded, pause parallel tasks and space out requests. If a daily budget is exhausted, wait for its reset. Before resuming a partial turn, inspect the working tree and terminal history to avoid repeating writes.',
      },
    ],
    recommendedModelIds: [
      'z-ai/glm-5.3:free',
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':compact',
        title: 'Reduce tokens per request',
        detail:
          'For token limits, try wireseal/auto-code:compact and send only the failing test output. Shorter prompts still consume a request, so this cannot fix a requests-per-minute limit.',
      },
      {
        modifier: ':zdr',
        title: 'Constrain every retry on private code',
        detail:
          'Use wireseal/auto-code:zdr:redact or a ZDR-Only key for private projects. Non-ZDR pools require opt-in. If there is no eligible ZDR route, expect HTTP 422 and check provider access.',
      },
    ],
    faqs: [
      {
        question: 'Does multi-key pooling guarantee that 429s stop?',
        answer:
          'No. Zero-Operator-AI-Spend means Wireseal uses your connected allowances with 0% BYOK markup. Minting extra Wireseal keys creates no upstream capacity. Independent provider quotas help when a single pool is full.',
      },
      {
        question: 'Can the model change during a task?',
        answer:
          'Yes. The alias can choose a different model on the next request or during failover. Check X-Wireseal-Model-Served. A stream that already delivered tokens cannot be spliced into a new model’s reply.',
      },
      {
        question: 'What if curl succeeds but the agent still fails?',
        answer:
          'Check the active profile, then try a short read-only task. Agent requests include tool schemas and history that the probe omits. Roo Code requires native tool calling and its extension has been retired. Use Cline for a new installation.',
      },
    ],
  },
  {
    slug: 'free-opencode-api',
    group: 'setup',
    shortTitle: 'Free OpenCode API',
    categoryBadge: 'Terminal Coding',
    title: 'Free OpenCode API Setup and Automatic Failover',
    metaDescription:
      'Configure OpenCode with Wireseal, filter /v1/models by connected coding routes and test automatic failover without putting API keys in opencode.json.',
    headline: 'Set up OpenCode with a filtered model list and automatic failover',
    targetKeywords: [
      'free OpenCode API',
      'OpenCode custom provider opencode.json',
      'OpenCode /v1/models filter',
      'OpenCode automatic failover',
    ],
    tldr:
      'Use your OpenCode key to query /v1/models?connected_only=true&category=coding&zdr=true. Register wireseal/auto-code:zdr as a custom OpenAI-compatible model. Wireseal can select another eligible route on an upstream 429 while OpenCode keeps the same model setting.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/auto-code:zdr',
    matrixAdvantage: 'Discover accessible coding routes before configuring OpenCode',
    quickSpecs: [
      {
        label: 'Project configuration',
        value: 'opencode.json',
        detail: 'Merge the provider into your existing file',
        mono: true,
      },
      {
        label: 'Credential',
        value: 'WIRESEAL_API_KEY',
        detail: 'Export in the shell that launches OpenCode',
        mono: true,
      },
      {
        label: 'Provider base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'OpenAI-compatible chat completions',
        mono: true,
      },
      {
        label: 'Catalog size',
        value: `${GUIDE_CATALOG_STATS.llmCount} language models`,
        detail: 'Your key and filters narrow the catalog',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Check the catalog with the key OpenCode will use',
        description:
          'In /keys, connect independent zero-card ZDR routes and create a scoped key. Export it as WIRESEAL_API_KEY. Run opencode --version to choose the config below. The query requires authentication and filters for accessible coding routes with ZDR support. Look for catalog_filter set to usable_only and wireseal/auto-code in the IDs.',
        codeTitle: 'Shell — filtered discovery with curl and jq',
        code: `curl -fsS '${SEO_API_URL}/v1/models?connected_only=true&category=coding&zdr=true' \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" |
  jq '{catalog_filter, ids: [.data[].id]}'`,
      },
      {
        stepNumber: 2,
        title: 'Register the alias in the project’s opencode.json',
        description:
          'Choose one configuration for your installed major version. In v2, ws/coder is a local name and modelID is the value sent to Wireseal. In v1, OpenCode removes the first provider segment (ws/) and sends the remaining ID. The :zdr suffix applies the retention policy to inference. Discovery filters alone have no effect on later requests.',
        codeBlocks: [
          {
            title: 'OpenCode v2 — opencode.json',
            code: `{
  "$schema": "https://opencode.ai/config.json",
  "model": "ws/coder",
  "providers": {
    "ws": {
      "name": "Wireseal",
      "env": ["WIRESEAL_API_KEY"],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "${SEO_API_URL}/v1" },
      "models": {
        "coder": {
          "name": "Wireseal Auto Code",
          "modelID": "wireseal/auto-code:zdr",
          "capabilities": { "tools": true }
        }
      }
    }
  }
}`,
          },
          {
            title: 'OpenCode v1 — opencode.json',
            code: `{
  "$schema": "https://opencode.ai/config.json",
  "model": "ws/wireseal/auto-code:zdr",
  "provider": {
    "ws": {
      "name": "Wireseal",
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "${SEO_API_URL}/v1",
        "apiKey": "{env:WIRESEAL_API_KEY}"
      },
      "models": {
        "wireseal/auto-code:zdr": { "name": "Wireseal Auto Code" }
      }
    }
  }
}`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Start a fresh session in the project directory',
        description:
          'Run the command from the directory containing opencode.json. If OpenCode reports an unknown model, check that the provider ID and model key match the selected config. For HTTP 401, check that the launching process inherited WIRESEAL_API_KEY.',
        codeTitle: 'Shell — test the default model',
        code: `opencode run "Explain git status --short without running any commands."`,
      },
      {
        stepNumber: 4,
        title: 'Inspect the route when a provider hits its limit',
        description:
          'The alias automatically tries eligible alternatives on an upstream 429. Use the same key and alias to inspect a separate request. X-Wireseal-Model-Served identifies the selected model. A positive X-Wireseal-Failover-Count records a switch on that request. A healthy first route needs no switch. Avoid generating traffic just to force a 429.',
        codeTitle: 'Shell — show headers for a single completion',
        code: `curl -sS -D - -o /dev/null ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/auto-code:zdr","messages":[{"role":"user","content":"Explain git diff."}]}'`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'z-ai/glm-5.3:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Check the key’s scope if discovery is empty',
        detail:
          'Remove category=coding to check for other accessible ZDR models. A missing route can reflect provider health or a restricted key. Non-ZDR pools require opt-in and cannot satisfy :zdr. With no eligible ZDR route, inference fails closed with HTTP 422.',
      },
      {
        modifier: ':redact',
        title: 'Mask credentials in terminal output',
        detail:
          'Enable redaction on the scoped key to cover agent overrides, or append :redact to the gateway model ID. In v1, update both the model key and the top-level model reference.',
      },
    ],
    faqs: [
      {
        question: 'Does OpenCode import every ID returned by /v1/models?',
        answer:
          'These custom provider configurations declare the selectable models explicitly. To pin one, copy a canonical ID from the filtered list, append :zdr and replace the gateway alias. Pinning limits failover to routes for that model unless you opt into cross-model fallback.',
      },
      {
        question: 'Why does a public catalog query show more models?',
        answer:
          'An unauthenticated request lists the public catalog. Personal keys default to usable_only. For comparison, replace connected_only=true with include_unconnected=true to see other matching models. Listing a model grants no credentials or quota.',
      },
      {
        question: 'What happens when all connected free tiers run out?',
        answer:
          'Under Zero-Operator-AI-Spend, Wireseal has no operator-funded reserve. Check Retry-After on a 429 and wait for quota to reset or connect another eligible free tier. Wireseal adds 0% BYOK markup.',
      },
    ],
  },
  {
    slug: 'verify-ai-model-authenticity-ed25519',
    group: 'setup',
    shortTitle: 'Audit AI Model Receipts',
    categoryBadge: 'Model Verification',
    title: 'Verify AI Model Routing with Ed25519 Receipts',
    metaDescription:
      'Audit free AI endpoints for silent model swaps. Check signed request and response hashes, Ed25519 receipts and RFC 6962 inclusion with wireseal-verify.',
    headline: 'Audit AI model authenticity with Ed25519 receipts and RFC 6962 proofs',
    targetKeywords: [
      'verify AI model authenticity',
      'detect silent model swaps',
      'Ed25519 AI inference receipts',
      'wireseal-verify RFC 6962 Merkle inclusion',
    ],
    tldr:
      'Pin a model, request receipt persistence and save the exact HTTP bodies. Use wireseal-verify to authenticate Wireseal’s routing claim, then compare the signed hashes and model IDs with your evidence. RFC 6962 inclusion puts the receipt in a signed log. Neither check identifies the weights an upstream GPU loaded.',
    matrixEndpoint: `${SEO_API_URL}/v1/chat/completions`,
    matrixSlug: 'deepseek/deepseek-v4.1-flash-1214',
    matrixAdvantage: 'Check the signed model, body hashes and log inclusion',
    quickSpecs: [
      {
        label: 'Persist for lookup',
        value: 'X-Wireseal-Persist-Receipt: true',
        detail: 'Request storage before inference',
        mono: true,
      },
      {
        label: 'Signed claim',
        value: 'Ed25519',
        detail: 'Verify against the published signing key',
      },
      {
        label: 'Payload comparison',
        value: 'SHA-256',
        detail: 'Hash the original bytes before reformatting',
      },
      {
        label: 'Transparency log',
        value: 'RFC 6962',
        detail: 'Merkle proofs against signed C2SP checkpoints',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Pin a model and capture a non-streaming response',
        description:
          'Use a fresh private directory and a key with access to DeepSeek V4.1 Flash through a ZDR route such as Munito. Export WIRESEAL_API_KEY. Run these steps in the same shell with Node.js 20+, curl, jq and sha256sum. The persistence header requests later lookup and log inclusion. Check that X-Wireseal-Receipt-Persisted is true before continuing.',
        codeTitle: 'Shell — save the exact request, headers and response',
        code: `umask 077
MODEL=deepseek/deepseek-v4.1-flash-1214
jq -n --arg model "$MODEL" '{
  model: $model, stream: false,
  messages: [{role:"user", content:"Explain a unit test in one sentence."}]
}' > request.json

curl -fsS -D headers.txt -o response.json ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "X-Wireseal-Zdr-Only: true" \\
  -H "X-Wireseal-Persist-Receipt: true" \\
  --data-binary @request.json &&
grep -i '^x-wireseal-' headers.txt`,
      },
      {
        stepNumber: 2,
        title: 'Verify the receipt and bind it to both saved bodies',
        description:
          'The CLI fetches /v1/receipts/{id} and /.well-known/wireseal-jwks.json, selects the public key by keyId and verifies the Ed25519 signature locally. Compare the signature with X-Wireseal-Signature and check both SHA-256 digests. Stop if the command fails or prints false. Reformatting JSON or adding a newline changes the digest.',
        codeTitle: 'Shell — verify the signed bytes',
        code: `header_value() {
  awk -v key="$1:" 'tolower($1) == key {print $2}' headers.txt | tr -d '\\r'
}
RECEIPT_ID=$(header_value x-wireseal-receipt-id)
npx wireseal-verify receipt "$RECEIPT_ID" --json > audit.json &&
jq -e --arg sig "$(header_value x-wireseal-signature)" \\
  --arg req "$(sha256sum request.json | cut -d' ' -f1)" \\
  --arg res "$(sha256sum response.json | cut -d' ' -f1)" '
  .ok and .signatureValid and
  .receipt.signature == $sig and
  .receipt.requestSha256 == $req and
  .receipt.responseSha256 == $res
' audit.json`,
      },
      {
        stepNumber: 3,
        title: 'Check the model separately from the signature',
        description:
          'A signed receipt can report a mismatch. For this pinned request, require the exact canonical ID and inspect upstreamModelRequested and upstreamModelReturned for provider-specific names. Missing upstream evidence leaves that comparison unresolved. Preserve the files and upstreamRequestId if the check fails.',
        codeTitle: 'Shell — enforce the pinned model policy',
        code: `jq '.receipt | {modelRequested, modelServed, upstreamProvider,
  upstreamModelRequested, upstreamModelReturned, upstreamRequestId,
  silentSwapDetected, failoverCount}' audit.json

jq -e --arg expected "$MODEL" '
  .silentFallbackDetected == false and
  .receipt.modelRequested == $expected and
  .receipt.modelServed == $expected and
  .receipt.silentSwapDetected == false and
  .receipt.zdrEnforced == true
' audit.json`,
      },
      {
        stepNumber: 4,
        title: 'Require Merkle inclusion after compaction',
        description:
          'A new receipt can pass signature verification while merkle.checked is false. Retry the lookup after the next 15-minute compaction cycle. The CLI reconstructs the receipt leaf and checks its path to the root in a signed C2SP checkpoint. A missing proof leaves inclusion unconfirmed. A failed proof needs investigation.',
        codeTitle: 'Shell — check this receipt against the signed root',
        code: `npx wireseal-verify receipt "$RECEIPT_ID" --json > inclusion.json &&
jq -e --slurpfile original audit.json '
  .ok and .receipt.signature == $original[0].receipt.signature and
  .merkle.checked and .merkle.checkpointValid and .merkle.inclusionValid
' inclusion.json`,
      },
      {
        stepNumber: 5,
        title: 'Keep a checkpoint to detect history changes',
        description:
          'The first log-verify run pins a checkpoint. Repeat the command with the same state file on later audits. At equal tree size the root must match. When the tree grows, an RFC 6962 consistency proof checks that the old tree is a prefix of the new one. Preserve the previous state if verification fails.',
        codeTitle: 'Shell — retain this file between runs',
        code: `npx wireseal-verify log-verify --state-file "$HOME/.wireseal/audit-checkpoint.json"`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':never-stop',
        title: 'Distinguish intentional failover from a silent swap',
        detail:
          'Aliases and explicit cross-model failover allow the served model to differ. For those requests, compare the signed route with your allowed models and providers. The strict equality test above is for a pinned request.',
      },
      {
        modifier: ':zdr',
        title: 'Limit disclosure during the audit',
        detail:
          'X-Wireseal-Zdr-Only enforces the same policy as :zdr. Non-ZDR pools require opt-in. Receipt lookup exposes signed metadata and hashes to anyone with the ID. Keep the saved bodies private and use synthetic prompts.',
      },
    ],
    faqs: [
      {
        question: 'Does a valid receipt prove which model weights ran?',
        answer:
          'No. The signature authenticates Wireseal’s report under the signing key you trust. A provider could mislabel a model consistently. The log makes the recorded claim auditable, but independent execution attestation would require additional evidence.',
      },
      {
        question: 'Why does receipt lookup return 404?',
        answer:
          'Storage is asynchronous. Retry after a short delay, then check the receipt ID and persistence header. A signed response alone does not guarantee storage. An expired or unpersisted receipt cannot be retrieved by ID.',
      },
      {
        question: 'Can I verify a response from an unrelated free API?',
        answer:
          'The CLI needs a Wireseal receipt. Route a new test through Wireseal using your own free provider allowance. Zero-Operator-AI-Spend means the request consumes your provider quota. A later probe cannot certify a past direct call.',
      },
    ],
  },
  {
    slug: 'free-aider-api',
    group: 'setup',
    shortTitle: 'Free Aider API',
    categoryBadge: 'Terminal Coding',
    title: 'Free Aider API — Zero-Card OpenAI Endpoint Setup',
    metaDescription:
      'Run Aider at $0.00 recurring cost via Wireseal: OPENAI_API_BASE config, .aider.conf.yml, multi-pool :never-stop failover, :compact & fail-closed :zdr.',
    headline: 'How to Run Aider with a Free AI API (Zero-Card Guide)',
    targetKeywords: [
      'free Aider API',
      'Aider free LLM no credit card',
      'Aider OPENAI_API_BASE Wireseal',
      'Aider zero data retention free models',
    ],
    tldr:
      'Point Aider at Wireseal using OPENAI_API_BASE=https://api.wireseal.dev/v1 and a $0.00 wsl_live_ key to stack zero-card recurring providers with :never-stop failover, :compact repo-map trimming, RAM-only :redact secret scrubbing, and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'openai/deepseek/deepseek-v4.1-flash-1214:never-stop:compact:redact',
    matrixAdvantage: 'Architect/editor split + fail-closed :zdr in git repos',
    quickSpecs: [
      {
        label: 'OpenAI Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Export as OPENAI_API_BASE',
        mono: true,
      },
      {
        label: 'Recommended Flag',
        value: '--model openai/wireseal/never-stop:compact:redact',
        detail: 'Cross-provider 429 failover',
        mono: true,
      },
      {
        label: 'Private Repo Mode',
        value: ':zdr:redact',
        detail: 'Fail-closed HTTP 422 · zero training',
        mono: true,
      },
      {
        label: 'Cost & Markup',
        value: '$0.00 · 0% BYOK',
        detail: 'Zero credit card · Ed25519 receipts',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Mint a free key and connect 2–4 zero-card coding pools',
        description:
          'Open /keys, link OpenRouter Free, Kilo Gateway, or Cloudflare Workers AI with 1-Click OAuth, and optionally add Groq, Google AI Studio, or Munito EU ZDR (1M TPD on DeepSeek V4.1 Flash).',
      },
      {
        stepNumber: 2,
        title: 'Launch Aider with OPENAI_API_BASE pointed at Wireseal',
        description:
          'Aider uses LiteLLM’s openai/ prefix for OpenAI-compatible gateways. Export OPENAI_API_BASE and OPENAI_API_KEY, then pass any Wireseal model slug with :never-stop:compact:redact.',
        codeTitle: 'Terminal — Instant Aider session',
        code: `export OPENAI_API_BASE="https://api.wireseal.dev/v1"
export OPENAI_API_KEY="wsl_live_YOUR_KEY"

aider --model openai/deepseek/deepseek-v4.1-flash-1214:never-stop:compact:redact`,
      },
      {
        stepNumber: 3,
        title: 'Persist defaults in .aider.conf.yml (with Architect + Weak model)',
        description:
          'Split heavy planning from fast commit messages and repo-map edits by combining a frontier coding model with a fast ZDR subagent model.',
        codeTitle: '~/.aider.conf.yml',
        code: `openai-api-base: https://api.wireseal.dev/v1
model: openai/deepseek/deepseek-v4.1-flash-1214:zdr:never-stop:compact:redact
weak-model: openai/qwen/qwen3.8-27b:zdr:fast
auto-commits: true`,
      },
      {
        stepNumber: 4,
        title: 'Verify Ed25519 receipts and daily usage',
        description:
          'Inspect per-model throughput, compaction ratios, and active cooldowns on /keys or /observatory, and verify any response offline via npx wireseal-verify.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'particle-ai/particle-1:free',
      'cohere/north-mini-code-1.0',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Lock private git repos to Zero Data Retention',
        detail:
          'Include :zdr in .aider.conf.yml so Aider never leaks private diffs to a training free tier (returns HTTP 422 if no ZDR route is connected).',
      },
      {
        modifier: ':compact',
        title: 'Compress repetitive pytest/tsc error output',
        detail:
          'When Aider auto-runs tests and feeds logs back, :compact trims duplicate stack frames before counting against upstream TPM caps.',
      },
      {
        modifier: ':redact',
        title: 'Scrub secrets in tracked .env or fixture files',
        detail:
          ':redact replaces API keys, JWTs, and DB URLs in RAM before egress and restores them cleanly so Aider diffs apply without corruption.',
      },
      {
        modifier: ':never-stop',
        title: 'Survive 429 bursts on multi-file edits',
        detail:
          'Rotates across distinct upstream providers on HTTP 402/429 without breaking your Aider git history.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why does Aider need the openai/ prefix before Wireseal model IDs?',
        answer:
          'Aider routes custom OpenAI-compatible endpoints via LiteLLM, which uses the leading openai/ prefix to select OPENAI_API_BASE instead of treating deepseek/ or qwen/ as direct vendor SDK routes.',
      },
      {
        question: 'Can I configure Aider automatically via the Wireseal CLI?',
        answer:
          'Yes. Run npx --package=wireseal-verify wireseal init --client aider to write clean Wireseal configuration and check connectivity.',
      },
      {
        question: 'Which free model works best as Aider’s weak-model?',
        answer:
          'qwen/qwen3.8-27b:zdr:fast (on Groq and Cloudflare Workers AI) or google/gemma-4-31b-it:free:zdr give sub-second commit messages and repo-map summaries.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-codex-cli-api',
    group: 'setup',
    shortTitle: 'Free Codex CLI API',
    categoryBadge: 'Responses API CLI',
    title: 'Free Codex CLI API — OpenAI /v1/responses Setup',
    metaDescription:
      'Connect OpenAI Codex CLI to Wireseal at $0.00: ~/.codex/config.toml setup using POST /v1/responses, wireseal/never-stop failover, :redact & ZDR.',
    headline: 'How to Run Codex CLI Free (OpenAI /v1/responses Gateway)',
    targetKeywords: [
      'free Codex CLI API',
      'Codex CLI custom base URL free',
      'OpenAI Responses API free gateway',
      'Codex CLI config.toml Wireseal',
    ],
    tldr:
      'Wireseal natively implements POST /v1/responses alongside /v1/chat/completions, letting OpenAI Codex CLI run across recurring zero-card free models with ~/.codex/config.toml, RAM-only :redact secret scrubbing, :never-stop failover, and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1/responses`,
    matrixSlug: 'wireseal/never-stop:redact:compact',
    matrixAdvantage: 'Native /v1/responses streaming + Anti-StealC firewall',
    quickSpecs: [
      {
        label: 'Responses Endpoint',
        value: `${SEO_API_URL}/v1`,
        detail: 'Serves POST /v1/responses natively',
        mono: true,
      },
      {
        label: 'Config File',
        value: '~/.codex/config.toml',
        detail: 'wire_api = "responses"',
        mono: true,
      },
      {
        label: 'Recommended Model',
        value: 'wireseal/never-stop:redact:compact',
        detail: 'Cross-provider failover + tool safety',
        mono: true,
      },
      {
        label: 'CLI Helper',
        value: 'wireseal init --client codex',
        detail: 'Auto-configures Codex CLI',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Create a $0.00 Wireseal key and link free pools',
        description:
          'Generate a wsl_live_ key at /keys and connect 1-Click OAuth providers (OpenRouter, Kilo Gateway, Cloudflare Workers AI, Kado) plus any zero-card BYOK pools (Groq, Google AI Studio, NVIDIA NIM, CoArena).',
      },
      {
        stepNumber: 2,
        title: 'Add Wireseal as a custom provider in ~/.codex/config.toml',
        description:
          'Configure wire_api = "responses" (or "chat") pointing at https://api.wireseal.dev/v1 and reference WIRESEAL_API_KEY so secrets stay out of TOML.',
        codeTitle: '~/.codex/config.toml',
        code: `model_provider = "wireseal"
model = "wireseal/never-stop:redact:compact"

[model_providers.wireseal]
name = "Wireseal"
base_url = "https://api.wireseal.dev/v1"
env_key = "WIRESEAL_API_KEY"
wire_api = "responses"`,
      },
      {
        stepNumber: 3,
        title: 'Export WIRESEAL_API_KEY and start Codex CLI',
        description:
          'Run codex inside any repository. Append :zdr on private codebases to enforce fail-closed Zero Data Retention (HTTP 422 if unavailable).',
        codeTitle: 'Terminal — Run Codex CLI on Wireseal',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_KEY"
codex --model "deepseek/deepseek-v4.1-flash-1214:zdr:never-stop:redact"`,
      },
      {
        stepNumber: 4,
        title: 'Optional: Add Wireseal MCP tools to Codex',
        description:
          'Point Codex MCP config at https://api.wireseal.dev/mcp so Codex can inspect live model availability and verify Ed25519 receipts.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'openai/gpt-6.2-sol',
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'particle-ai/particle-1:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Keep shell tokens out of upstream prompts',
        detail:
          'Codex executes shell commands that can print environment tokens. :redact scrubs keys and JWTs in edge RAM before upstream egress.',
      },
      {
        modifier: ':compact',
        title: 'Shrink long build logs between agent turns',
        detail:
          'Collapses repeated compiler diagnostics and stale tool outputs without mangling code blocks.',
      },
      {
        modifier: ':zdr',
        title: 'Enforce strict no-training routing on private code',
        detail:
          'Fail-closed HTTP 422 prevents accidental spillover into non-ZDR free tiers.',
      },
      {
        modifier: ':never-stop',
        title: 'Continuous multi-provider execution on 429s',
        detail:
          'Automatic cross-provider failover keeps long Codex refactoring loops alive.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does Wireseal natively support the OpenAI Responses API used by Codex CLI?',
        answer:
          'Yes. Wireseal implements POST https://api.wireseal.dev/v1/responses with SSE streaming, tool calling, all 8 composable modifiers, Anti-StealC tool validation, and Ed25519 receipts.',
      },
      {
        question: 'Can I use GPT-6 models free with Codex CLI?',
        answer:
          'Yes. Connect CoArena Free in /keys (explicit dataset-licensing opt-in, zero credit card) to route openai/gpt-6.2-sol, openai/gpt-6.1-terra, and openai/gpt-6-luna, or use ZDR models like DeepSeek V4.1 Flash and GLM-5.3 on private repos.',
      },
      {
        question: 'How do I switch Codex CLI between ZDR-only and all pools?',
        answer:
          'Pass :zdr in the model slug (e.g. wireseal/never-stop:zdr:redact) or mint a Scoped Virtual Key with ZDR-Only enabled in /keys.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-windsurf-api',
    group: 'setup',
    shortTitle: 'Free Windsurf API',
    categoryBadge: 'IDE & MCP',
    title: 'Free Windsurf API — Custom Provider & MCP Setup',
    metaDescription:
      'Use free zero-card AI models and Streamable HTTP MCP inside Windsurf IDE via Wireseal: OpenAI-compatible setup, mcp_config.json, :redact & ZDR.',
    headline: 'How to Connect Free AI Models & MCP to Windsurf IDE',
    targetKeywords: [
      'free Windsurf API',
      'Windsurf custom OpenAI provider free',
      'Windsurf MCP server Wireseal',
      'Windsurf BYOK free models',
    ],
    tldr:
      'Connect Windsurf to Wireseal via OpenAI-compatible BYOK (https://api.wireseal.dev/v1) and native Streamable HTTP MCP (~/.codeium/windsurf/mcp_config.json) to delegate Cascade tasks across recurring zero-card free pools at 0% markup with :redact and fail-closed :zdr.',
    matrixEndpoint: `${SEO_API_URL}/v1 + /mcp`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: 'Cascade MCP tool delegation + Scoped Virtual Keys',
    quickSpecs: [
      {
        label: 'OpenAI Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Custom OpenAI-compatible provider',
        mono: true,
      },
      {
        label: 'MCP Config Path',
        value: '~/.codeium/windsurf/mcp_config.json',
        detail: 'Streamable HTTP /mcp',
        mono: true,
      },
      {
        label: 'Recommended Slug',
        value: 'wireseal/never-stop:redact',
        detail: 'Auto-failover + secret shield',
        mono: true,
      },
      {
        label: 'Cost & Markup',
        value: '$0.00 · 0% BYOK',
        detail: 'Scoped RPM & daily budgets',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Mint a Scoped Virtual Key for Windsurf',
        description:
          'In /keys, link 2–4 zero-card pools and create a dedicated "windsurf-ide" Scoped Virtual Key with auto-:redact and (for proprietary repos) ZDR-Only toggled on.',
      },
      {
        stepNumber: 2,
        title: 'Add Wireseal as an OpenAI-Compatible BYOK provider',
        description:
          'In Windsurf Settings → Models / Custom Providers, enter https://api.wireseal.dev/v1 as the Base URL, your wsl_live_ key, and custom model ID wireseal/never-stop:redact.',
        codeTitle: 'Windsurf Custom OpenAI Provider Settings',
        code: `Base URL:  https://api.wireseal.dev/v1
API Key:   wsl_live_YOUR_SCOPED_KEY
Model ID:  wireseal/never-stop:redact`,
      },
      {
        stepNumber: 3,
        title: 'Connect Wireseal Streamable HTTP MCP to Cascade',
        description:
          'Add Wireseal to ~/.codeium/windsurf/mcp_config.json so Cascade can delegate reasoning, OCR, embeddings, or decision subtasks to free zero-card models and verify Ed25519 receipts.',
        codeTitle: '~/.codeium/windsurf/mcp_config.json',
        code: `{
  "mcpServers": {
    "wireseal": {
      "serverUrl": "https://api.wireseal.dev/mcp",
      "headers": {
        "Authorization": "Bearer wsl_live_YOUR_SCOPED_KEY"
      }
    }
  }
}`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
      'google/gemini-helium',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Protect open tabs from credential leakage',
        detail:
          'Key-level auto-:redact masks API tokens and DB strings in RAM before prompts leave Wireseal.',
      },
      {
        modifier: ':zdr',
        title: 'Enforce Zero Data Retention server-side',
        detail:
          'Toggle ZDR-Only on your Windsurf Scoped Virtual Key so every Cascade request fails closed with HTTP 422 rather than hitting a training pool.',
      },
      {
        modifier: ':compact',
        title: 'Keep long Cascade sessions inside free TPM limits',
        detail:
          'Trims stale tool payloads and repeated stack traces automatically.',
      },
      {
        modifier: ':never-stop',
        title: 'Smooth failover across zero-card pools',
        detail:
          'Dodges 429 rate limits by switching upstream pools transparently.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Can Windsurf Cascade call Wireseal MCP tools without custom BYOK models?',
        answer:
          'Yes. Adding https://api.wireseal.dev/mcp in ~/.codeium/windsurf/mcp_config.json gives Cascade direct access to wireseal_delegate_subtask, wireseal_ocr, wireseal_embed, wireseal_decide, and receipt verification on your $0.00 key.',
      },
      {
        question: 'Does Wireseal charge any fee on top of free providers?',
        answer:
          'No. As of Dec 2026, Wireseal is $0.00 with 0% BYOK markup (advance notice provided before any fee policy change).',
      },
      {
        question: 'How do I revoke Windsurf access without rotating my upstream keys?',
        answer:
          'Pause or delete your dedicated "windsurf-ide" Scoped Virtual Key in /keys — your AES-256-GCM provider vault stays untouched.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-continue-dev-api',
    group: 'setup',
    shortTitle: 'Free Continue.dev API',
    categoryBadge: 'VS Code & JetBrains',
    title: 'Free Continue.dev API — config.yaml Setup',
    metaDescription:
      'Configure Continue.dev in VS Code & JetBrains with free zero-card models via Wireseal: config.yaml for chat, edit & autocomplete, :redact & ZDR.',
    headline: 'Free AI API Setup for Continue.dev (VS Code & JetBrains)',
    targetKeywords: [
      'free Continue.dev API',
      'Continue config.yaml free models',
      'Continue VS Code JetBrains free LLM',
      'free autocomplete API Continue',
    ],
    tldr:
      'Drop Wireseal into ~/.continue/config.yaml to power Continue.dev chat, edit, apply, and tab autocomplete roles across zero-card free models at 0% markup — pairing fast ZDR models for autocomplete with :never-stop flagship models for chat.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:compact:redact',
    matrixAdvantage: 'Separate fast autocomplete + flagship chat in one config.yaml',
    quickSpecs: [
      {
        label: 'Config File',
        value: '~/.continue/config.yaml',
        detail: 'provider: openai · apiBase: /v1',
        mono: true,
      },
      {
        label: 'Chat Model',
        value: 'wireseal/never-stop:compact:redact',
        detail: 'Multi-pool coding & edit failover',
        mono: true,
      },
      {
        label: 'Autocomplete Model',
        value: 'qwen/qwen3.8-27b:zdr:fast',
        detail: 'Ultra-low latency ZDR completions',
        mono: true,
      },
      {
        label: 'IDE Support',
        value: 'VS Code & JetBrains',
        detail: 'Single wsl_live_ key across both',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect fast + flagship zero-card pools in /keys',
        description:
          'Link Groq Free and Cloudflare Workers AI for sub-second tab autocomplete, plus OpenRouter, Kado, Google AI Studio, or Munito for deep multi-file chat and refactoring.',
      },
      {
        stepNumber: 2,
        title: 'Add Wireseal models to ~/.continue/config.yaml',
        description:
          'Use provider: openai with apiBase: https://api.wireseal.dev/v1. Assigning distinct roles keeps fast autocomplete snappy while chat uses :never-stop failover.',
        codeTitle: '~/.continue/config.yaml',
        code: `name: Wireseal Free Stack
version: 1.0.0
schema: v1

models:
  - name: Wireseal Never-Stop (Chat & Edit)
    provider: openai
    model: wireseal/never-stop:compact:redact
    apiBase: https://api.wireseal.dev/v1
    apiKey: \${{ secrets.WIRESEAL_API_KEY }}
    roles:
      - chat
      - edit
      - apply

  - name: Wireseal Fast ZDR (Autocomplete)
    provider: openai
    model: qwen/qwen3.8-27b:zdr:fast
    apiBase: https://api.wireseal.dev/v1
    apiKey: \${{ secrets.WIRESEAL_API_KEY }}
    roles:
      - autocomplete

  - name: Wireseal Embeddings (Codebase Index)
    provider: openai
    model: wireseal/embed:zdr
    apiBase: https://api.wireseal.dev/v1
    apiKey: \${{ secrets.WIRESEAL_API_KEY }}
    roles:
      - embed`,
      },
      {
        stepNumber: 3,
        title: 'Verify live status and Ed25519 receipts',
        description:
          'Test a chat turn in Continue, then inspect your 30-day usage and cache hit metrics in /keys or check live model speed on /observatory.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
      'cohere/north-mini-code-1.0',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Zero Data Retention for codebase indexing & autocomplete',
        detail:
          'Autocomplete sends surrounding lines continuously. Pair :zdr on both autocomplete and wireseal/embed:zdr so repository fragments never hit training tiers.',
      },
      {
        modifier: ':redact',
        title: 'Automatic secret masking on @file mentions',
        detail:
          'Scrubs leaked keys and connection URLs in RAM whenever you attach files in Continue chat.',
      },
      {
        modifier: ':compact',
        title: 'Fit larger @codebase context windows into free TPM caps',
        detail:
          'Compresses noisy terminal and diagnostic blocks automatically.',
      },
      {
        modifier: ':cache',
        title: 'Cache deterministic codebase embeddings at $0 quota',
        detail:
          'Append :cache on non-ZDR embedding runs when indexing open-source repositories repeatedly.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Can Continue.dev use Wireseal for chat, autocomplete, and embeddings on one key?',
        answer:
          'Yes. Wireseal serves /v1/chat/completions, /v1/embeddings (wireseal/embed), and /v1/rerank (wireseal/rerank) behind the same $0.00 wsl_live_ key.',
      },
      {
        question: 'Does this setup work identically in JetBrains IDEs and VS Code?',
        answer:
          'Yes. Continue reads the same ~/.continue/config.yaml schema across VS Code, IntelliJ IDEA, PyCharm, WebStorm, and GoLand.',
      },
      {
        question: 'How do I stop autocomplete from burning my daily request budget?',
        answer:
          'Route autocomplete to high-allowance ZDR models like qwen/qwen3.8-27b:zdr:fast on Cloudflare Workers AI (10K Neurons/day) + Groq, and set a per-key RPM/RPD cap on a Scoped Virtual Key.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-open-webui-api',
    group: 'setup',
    shortTitle: 'Free Open WebUI API',
    categoryBadge: 'Self-Hosted Chat UI',
    title: 'Free Open WebUI API — OpenAI & Audio Setup',
    metaDescription:
      'Connect Open WebUI to Wireseal at $0.00: Docker OPENAI_API_BASE_URL setup, auto model discovery, free TTS/STT/Image endpoints, :online & ZDR.',
    headline: 'How to Connect Open WebUI to Free AI APIs (Chat, TTS, STT & Image)',
    targetKeywords: [
      'free Open WebUI API',
      'Open WebUI OPENAI_API_BASE_URL free',
      'Open WebUI free TTS STT image API',
      'self-hosted ChatGPT free API',
    ],
    tldr:
      'Point Open WebUI at https://api.wireseal.dev/v1 with one wsl_live_ key to auto-populate verified free LLMs plus OpenAI-compatible TTS (/v1/audio/speech), Whisper STT (/v1/audio/transcriptions), FLUX images (/v1/images/generations), and :online web grounding at $0.00.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:online',
    matrixAdvantage: 'Auto-populates LLMs + TTS/STT/Images on one key',
    quickSpecs: [
      {
        label: 'OpenAI API URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Admin Panel → Connections → OpenAI',
        mono: true,
      },
      {
        label: 'Model Discovery',
        value: 'GET /v1/models',
        detail: 'Auto-lists your connected free pools',
        mono: true,
      },
      {
        label: 'Multimodal Parity',
        value: 'TTS · STT · Image · RAG',
        detail: 'Same wsl_live_ key for voice & images',
      },
      {
        label: 'Multi-User Safety',
        value: 'Scoped Virtual Keys',
        detail: 'Per-instance RPM & daily RPD/TPD caps',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect free LLM + multimodal pools in /keys',
        description:
          'Link OpenRouter, Cloudflare Workers AI, Google AI Studio, and Groq (unlocking LLMs, Whisper STT, Orpheus TTS, and FLUX images), then mint a Scoped Virtual Key for your Open WebUI instance.',
      },
      {
        stepNumber: 2,
        title: 'Configure Open WebUI via Docker env or Admin Panel',
        description:
          'Set OPENAI_API_BASE_URL and OPENAI_API_KEY in Docker Compose, or paste them into Admin Panel → Settings → Connections → OpenAI API.',
        codeTitle: 'docker-compose.yml — Open WebUI + Wireseal',
        code: `services:
  open-webui:
    image: ghcr.io/open-webui/open-webui:main
    ports:
      - "3000:8080"
    environment:
      OPENAI_API_BASE_URL: "https://api.wireseal.dev/v1"
      OPENAI_API_KEY: "wsl_live_YOUR_SCOPED_KEY"
      AUDIO_TTS_ENGINE: "openai"
      AUDIO_TTS_OPENAI_API_BASE_URL: "https://api.wireseal.dev/v1"
      AUDIO_TTS_OPENAI_API_KEY: "wsl_live_YOUR_SCOPED_KEY"
      AUDIO_TTS_MODEL: "wireseal/tts"
      AUDIO_STT_ENGINE: "openai"
      AUDIO_STT_OPENAI_API_BASE_URL: "https://api.wireseal.dev/v1"
      AUDIO_STT_OPENAI_API_KEY: "wsl_live_YOUR_SCOPED_KEY"
      AUDIO_STT_MODEL: "wireseal/stt"`,
      },
      {
        stepNumber: 3,
        title: 'Optional: Enable free FLUX images & :online web search',
        description:
          'Point Open WebUI Image Generation (OpenAI engine) to https://api.wireseal.dev/v1 with model wireseal/image, and add custom model alias wireseal/never-stop:online for zero-key live web search grounding.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'google/gemini-helium',
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':never-stop',
        title: 'Prevent family/team chat stalls on 429 limits',
        detail:
          'Set wireseal/never-stop as Open WebUI’s default model so concurrent chats automatically cascade across connected free pools.',
      },
      {
        modifier: ':zdr',
        title: 'Private self-hosted chat with zero upstream training',
        detail:
          'Toggle ZDR-Only on your Open WebUI Scoped Virtual Key to enforce fail-closed HTTP 422 on non-ZDR routes.',
      },
      {
        modifier: ':online',
        title: 'Zero-key live web search across any free LLM',
        detail:
          'Add a workspace model ending in :online to get live web grounding without setting up SearXNG or paid Tavily keys.',
      },
      {
        modifier: ':cache',
        title: 'Cache deterministic RAG embeddings & repeat prompts',
        detail:
          'Saves upstream daily quotas across shared workspace documents.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does Open WebUI automatically fetch the Wireseal model list?',
        answer:
          'Yes. Open WebUI calls GET https://api.wireseal.dev/v1/models with your wsl_live_ key and populates every model available across your connected zero-card pools.',
      },
      {
        question: 'Can I use free TTS, Whisper STT, and FLUX image generation inside Open WebUI?',
        answer:
          'Yes. Wireseal exposes OpenAI-compatible /v1/audio/speech (wireseal/tts), /v1/audio/transcriptions (wireseal/stt), and /v1/images/generations (wireseal/image) on the same wsl_live_ key.',
      },
      {
        question: 'How do I limit Open WebUI usage so it never exhausts my personal vault?',
        answer:
          'Mint a Scoped Virtual Key in /keys with custom RPM (1..120) and daily RPD/TPD budgets dedicated to Open WebUI.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-librechat-api',
    group: 'setup',
    shortTitle: 'Free LibreChat API',
    categoryBadge: 'Self-Hosted Workspace',
    title: 'Free LibreChat API — librechat.yaml Setup',
    metaDescription:
      'Add free zero-card AI models to LibreChat via Wireseal: copy-paste librechat.yaml custom endpoint, auto model fetch, :never-stop, :online & ZDR.',
    headline: 'How to Add Free AI Models to LibreChat (librechat.yaml Guide)',
    targetKeywords: [
      'free LibreChat API',
      'librechat.yaml free OpenAI endpoint',
      'LibreChat Wireseal setup',
      'LibreChat free models no credit card',
    ],
    tldr:
      'Register Wireseal under endpoints.custom in librechat.yaml to unlock recurring zero-card free models inside LibreChat with automatic /v1/models discovery, :never-stop failover, :redact secret scrubbing, and Ed25519 receipts at 0% markup.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: 'Custom librechat.yaml endpoint with live model fetch',
    quickSpecs: [
      {
        label: 'Config File',
        value: 'librechat.yaml',
        detail: 'endpoints.custom entry',
        mono: true,
      },
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'fetch: true auto-lists models',
        mono: true,
      },
      {
        label: 'Default Model',
        value: 'wireseal/never-stop:redact',
        detail: 'Multi-provider 429 failover',
        mono: true,
      },
      {
        label: 'MCP Support',
        value: `${SEO_API_URL}/mcp`,
        detail: 'Optional Streamable HTTP MCP',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Create a Scoped Virtual Key in /keys',
        description:
          'Connect your zero-card pools in /keys, then mint a Scoped Virtual Key with your preferred RPM and daily RPD/TPD caps and export it as WIRESEAL_API_KEY in LibreChat’s .env file.',
      },
      {
        stepNumber: 2,
        title: 'Add Wireseal to librechat.yaml',
        description:
          'Define a custom OpenAI-compatible endpoint pointing at https://api.wireseal.dev/v1. Setting fetch: true dynamically lists your connected Wireseal models alongside wireseal/never-stop.',
        codeTitle: 'librechat.yaml',
        code: `version: 1.2.1
cache: true

endpoints:
  custom:
    - name: "Wireseal"
      apiKey: "\${WIRESEAL_API_KEY}"
      baseURL: "https://api.wireseal.dev/v1"
      models:
        default:
          - "wireseal/never-stop:redact"
          - "deepseek/deepseek-v4.1-flash-1214:zdr:never-stop"
          - "z-ai/glm-5.3:free:zdr"
          - "google/gemini-helium"
        fetch: true
      headers:
        X-Wireseal-Redact: "true"
      titleConvo: true
      titleModel: "qwen/qwen3.8-27b:zdr:fast"
      summarize: false`,
      },
      {
        stepNumber: 3,
        title: 'Restart LibreChat and select Wireseal',
        description:
          'Mount librechat.yaml into your LibreChat container, set WIRESEAL_API_KEY in .env, and pick Wireseal from the endpoint dropdown.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'google/gemini-helium',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Default header redaction across all LibreChat chats',
        detail:
          'Setting X-Wireseal-Redact: "true" in librechat.yaml headers scrubs leaked tokens and credentials automatically for every user.',
      },
      {
        modifier: ':zdr',
        title: 'Enforce Zero Data Retention for internal workspaces',
        detail:
          'Add X-Wireseal-Zdr-Only: "true" in headers (or toggle ZDR-Only on the Scoped Virtual Key) to guarantee fail-closed HTTP 422 privacy.',
      },
      {
        modifier: ':never-stop',
        title: 'Automatic multi-pool failover for concurrent users',
        detail:
          'Prevents 429 errors when multiple LibreChat sessions chat simultaneously.',
      },
      {
        modifier: ':online',
        title: 'Live web search model preset',
        detail:
          'Add wireseal/never-stop:online to models.default for one-click web-grounded answers.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why set titleModel to qwen/qwen3.8-27b:zdr:fast in librechat.yaml?',
        answer:
          'LibreChat generates a short title after every first message. Routing title generation to a fast ZDR model preserves flagship daily quotas for actual conversations.',
      },
      {
        question: 'Can LibreChat connect to Wireseal’s MCP server too?',
        answer:
          'Yes. LibreChat supports remote Streamable HTTP MCP servers — point an mcpServers entry at https://api.wireseal.dev/mcp with Bearer wsl_live_ auth.',
      },
      {
        question: 'Does Wireseal log LibreChat conversations?',
        answer:
          'No. Wireseal enforces zero prompt and completion logging across all endpoints.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-vercel-ai-sdk-api',
    group: 'setup',
    shortTitle: 'Free Vercel AI SDK API',
    categoryBadge: 'TypeScript SDK',
    title: 'Free Vercel AI SDK Provider — Next.js & Edge Setup',
    metaDescription:
      'Use free zero-card AI models in Vercel AI SDK with @wireseal/ai-sdk-provider: generateText, streamText, strict json_schema, Ed25519 receipts & ZDR.',
    headline: 'How to Use Free AI Models in Vercel AI SDK (@wireseal/ai-sdk-provider)',
    targetKeywords: [
      'free Vercel AI SDK provider',
      'Vercel AI SDK free models no credit card',
      '@wireseal/ai-sdk-provider',
      'Next.js free streaming AI API',
    ],
    tldr:
      'Install @wireseal/ai-sdk-provider (Apache-2.0) to call recurring zero-card free models from Vercel AI SDK’s generateText, streamText, and generateObject with isolated per-call Ed25519 receipt metadata, strict json_schema auto-repair, :never-stop failover, and fail-closed :zdr.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: 'Native @wireseal/ai-sdk-provider + per-call receipt metadata',
    quickSpecs: [
      {
        label: 'Install Package',
        value: 'npm i @wireseal/ai-sdk-provider ai',
        detail: 'Apache-2.0 · Node & Edge ready',
        mono: true,
      },
      {
        label: 'Structured Output',
        value: 'generateObject + auto-repair',
        detail: 'Native json_schema routing + validation',
      },
      {
        label: 'Receipt Metadata',
        value: 'providerMetadata.wireseal',
        detail: 'Isolated per-call Ed25519 receipt ID',
        mono: true,
      },
      {
        label: 'Cost & Markup',
        value: '$0.00 · 0% BYOK',
        detail: 'Works on Vercel, Cloudflare & Node',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Install @wireseal/ai-sdk-provider and ai',
        description:
          'Add the official Apache-2.0 Wireseal provider alongside Vercel AI SDK (works in Next.js App Router, Cloudflare Workers, Deno, Bun, and Node >= 20).',
        codeTitle: 'Terminal — Install packages',
        code: `npm install @wireseal/ai-sdk-provider ai`,
      },
      {
        stepNumber: 2,
        title: 'Stream text in a Next.js Route Handler with :never-stop and :redact',
        description:
          'Configure defaultModifiers and defaultProviderRouting once. Every call returns isolated per-request Wireseal metadata without shared-closure race conditions.',
        codeTitle: 'app/api/chat/route.ts',
        code: `import { streamText } from "ai";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, redact: true },
  defaultProviderRouting: { sort: "latency" },
});

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: wireseal("deepseek/deepseek-v4.1-flash-1214"),
    messages,
  });
  return result.toUIMessageStreamResponse();
}`,
      },
      {
        stepNumber: 3,
        title: 'Use generateObject with strict JSON Schema auto-repair',
        description:
          'Wireseal automatically prefers native json_schema upstream providers and runs a schema validator + single repair pass when routing through non-native free tiers.',
        codeTitle: 'lib/extract.ts — Typed structured extraction',
        code: `import { generateObject } from "ai";
import { z } from "zod";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { zdr: true, cache: true },
});

const { object, providerMetadata } = await generateObject({
  model: wireseal("qwen/qwen3.8-27b"),
  schema: z.object({
    summary: z.string(),
    severity: z.enum(["low", "medium", "high"]),
  }),
  prompt: "Classify this incident report.",
});
console.log(object, providerMetadata?.wireseal);`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'google/gemini-helium',
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    safetyTips: [
      {
        modifier: ':never-stop',
        title: 'Keep production demo apps online across free resets',
        detail:
          'Automatically rotates across connected pools when a single provider hits RPM/RPD caps.',
      },
      {
        modifier: ':cache',
        title: 'Serve deterministic repeat prompts from Cloudflare Edge',
        detail:
          'Ideal for public docs Q&A or classification routes with temperature: 0 (auto-bypassed on :zdr or :redact).',
      },
      {
        modifier: ':redact',
        title: 'Scrub end-user secrets before upstream LLM calls',
        detail:
          'Masks API keys, emails, and JWTs in edge RAM and restores them cleanly in SSE streams.',
      },
      {
        modifier: ':zdr',
        title: 'Fail-closed privacy on user-submitted documents',
        detail:
          'Returns HTTP 422 rather than silently routing to a training provider.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'What is the difference between @wireseal/ai-sdk-provider and @wireseal/sdk/ai-sdk?',
        answer:
          '@wireseal/ai-sdk-provider is a native Vercel AI SDK provider package that attaches Ed25519 receipt metadata directly to each call’s providerMetadata (zero shared-closure race conditions under concurrent requests). @wireseal/sdk/ai-sdk remains available as a lightweight wrapper for @ai-sdk/openai-compatible.',
      },
      {
        question: 'Does @wireseal/ai-sdk-provider work on Edge runtimes (Cloudflare Workers & Vercel Edge)?',
        answer:
          'Yes. It uses standard Web Fetch APIs with zero Node-only runtime dependencies.',
      },
      {
        question: 'How do I inspect the served provider and Ed25519 receipt ID in Vercel AI SDK?',
        answer:
          'Read providerMetadata?.wireseal on generateText/generateObject results (or await result.providerMetadata after streamText completes) to inspect receiptId, servedModel, servedProvider, and zdrEnforced.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-langchain-api',
    group: 'setup',
    shortTitle: 'Free LangChain API',
    categoryBadge: 'Python & JS Agents',
    title: 'Free LangChain API — ChatOpenAI & Tool Calling Setup',
    metaDescription:
      'Run LangChain & LangGraph agents free via Wireseal: ChatOpenAI base_url setup in Python & JS, Anti-StealC tool firewall, :never-stop & ZDR.',
    headline: 'How to Run LangChain & LangGraph Agents on Free AI APIs',
    targetKeywords: [
      'free LangChain API',
      'LangChain ChatOpenAI free base_url',
      'LangGraph free LLM no credit card',
      'free LangChain embeddings rerank API',
    ],
    tldr:
      'Point LangChain’s ChatOpenAI and OpenAIEmbeddings at https://api.wireseal.dev/v1 to run multi-step LangGraph agents, RAG pipelines, and tool-calling workflows on recurring zero-card free models with Anti-StealC tool validation, :never-stop failover, and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:compact:redact',
    matrixAdvantage: 'ChatOpenAI + Embeddings + LangChain Raven-1 decisions',
    quickSpecs: [
      {
        label: 'Python / JS Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Works with langchain-openai & @langchain/openai',
        mono: true,
      },
      {
        label: 'Tool Calling Safety',
        value: 'Anti-StealC Firewall',
        detail: 'Validates every tool call against schema',
      },
      {
        label: 'RAG & Judge Parity',
        value: '/v1/embeddings · /v1/decisions',
        detail: 'Includes LangChain Raven-1 trace judge',
        mono: true,
      },
      {
        label: 'Python SDK Helper',
        value: 'pip install wireseal',
        detail: 'Zero-dep sync + AsyncWireseal client',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect zero-card providers in /keys',
        description:
          'Link OpenRouter, Groq, Cloudflare Workers AI, and Google AI Studio in /keys so LangChain has both fast tool-calling LLMs and free embeddings/rerank models on one wsl_live_ key.',
      },
      {
        stepNumber: 2,
        title: 'Configure ChatOpenAI & OpenAIEmbeddings in Python',
        description:
          'Pass base_url="https://api.wireseal.dev/v1" and default_headers for sticky session caching and redaction. LangChain tool calling and with_structured_output work out of the box.',
        codeTitle: 'agent.py — LangChain Python + Wireseal',
        code: `import os
from langchain_openai import ChatOpenAI, OpenAIEmbeddings

llm = ChatOpenAI(
    base_url="https://api.wireseal.dev/v1",
    api_key=os.environ["WIRESEAL_API_KEY"],
    model="deepseek/deepseek-v4.1-flash-1214:never-stop:compact:redact",
    default_headers={"X-Wireseal-Session-Id": "langgraph-run-01"},
)

embeddings = OpenAIEmbeddings(
    base_url="https://api.wireseal.dev/v1",
    api_key=os.environ["WIRESEAL_API_KEY"],
    model="wireseal/embed:zdr",
)

print(llm.invoke("Summarize RFC 6962 Merkle proofs in 2 bullets.").content)`,
      },
      {
        stepNumber: 3,
        title: 'Configure @langchain/openai in TypeScript',
        description:
          'Use configuration.baseURL in @langchain/openai to get identical zero-card routing, failover, and Ed25519 verification in Node or Edge runtimes.',
        codeTitle: 'agent.ts — LangChain.js + Wireseal',
        code: `import { ChatOpenAI } from "@langchain/openai";

const llm = new ChatOpenAI({
  model: "wireseal/never-stop:compact:redact",
  apiKey: process.env.WIRESEAL_API_KEY,
  configuration: {
    baseURL: "https://api.wireseal.dev/v1",
    defaultHeaders: { "X-Wireseal-Zdr-Only": "true" },
  },
});

const res = await llm.invoke("List 3 deterministic RAG checks.");
console.log(res.content);`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'google/gemini-helium',
    ],
    safetyTips: [
      {
        modifier: ':compact',
        title: 'Keep long LangGraph state histories under free TPM caps',
        detail:
          'Compresses verbose intermediate tool outputs older than the last 4 turns while preserving recent state and system prompts.',
      },
      {
        modifier: ':never-stop',
        title: 'Prevent mid-graph 429 crashes',
        detail:
          'Automatically fails over across distinct zero-card providers so multi-node graphs complete reliably.',
      },
      {
        modifier: ':redact',
        title: 'Mask secrets injected by retrieval tools',
        detail:
          'Replaces credentials in retrieved chunks in edge RAM before forwarding to upstream LLMs.',
      },
      {
        modifier: ':zdr',
        title: 'Zero Data Retention for enterprise RAG corpora',
        detail:
          'Pair :zdr on both chat and wireseal/embed:zdr so private documents never hit training tiers.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does LangChain with_structured_output work on Wireseal?',
        answer:
          'Yes. Wireseal routes response_format: json_schema preferentially to native json_schema providers and validates/auto-repairs malformed JSON when falling back across free pools.',
      },
      {
        question: 'Can I evaluate LangGraph trajectories free on Wireseal?',
        answer:
          'Yes. Wireseal includes LangChain Raven-1 (5M context trajectory judge) and 13 other calibrated Decision models via POST /v1/decisions (or wireseal/decision).',
      },
      {
        question: 'How does Wireseal protect LangChain tool calling?',
        answer:
          'Wireseal’s Anti-StealC firewall validates every upstream tool call against the exact tools bound in ChatOpenAI.bind_tools(), rejecting undeclared or injected invocations.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'fix-openai-429-insufficient-quota-free',
    group: 'error-rescue',
    shortTitle: 'Fix OpenAI 429 insufficient_quota',
    categoryBadge: 'Error Rescue',
    title: 'Fix OpenAI 429 insufficient_quota Free — 60s Drop-In',
    metaDescription:
      'Fix OpenAI HTTP 429 insufficient_quota without adding a credit card: why prepaid billing blocks new keys & 60-second drop-in swap to Wireseal $0 pools.',
    headline: 'How to Fix OpenAI Error 429 (insufficient_quota) Without a Credit Card',
    targetKeywords: [
      'fix OpenAI 429 insufficient_quota free',
      'You exceeded your current quota OpenAI API free',
      'OpenAI API 429 no credit card fix',
      'free drop-in replacement for OpenAI API',
    ],
    tldr:
      'OpenAI returns HTTP 429 insufficient_quota whenever an account has $0 prepaid API credit (a ChatGPT Plus subscription does not fund API calls). Swap baseURL to https://api.wireseal.dev/v1 with a $0.00 wsl_live_ key and model wireseal/never-stop to resume OpenAI SDK, LangChain, Cursor, or Aider traffic immediately across recurring zero-card free pools.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: '1-line baseURL swap resolves $0 OpenAI billing wall',
    quickSpecs: [
      {
        label: 'Root Cause',
        value: 'HTTP 429 insufficient_quota',
        detail: '$0 prepaid OpenAI API credit balance',
        mono: true,
      },
      {
        label: 'Drop-In Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Zero SDK refactor required',
        mono: true,
      },
      {
        label: 'Resilient Model Slug',
        value: 'wireseal/never-stop',
        detail: 'Cascades across zero-card pools on 429',
        mono: true,
      },
      {
        label: 'Card Required',
        value: 'No ($0.00 Recurring)',
        detail: '0% BYOK markup · no trial expiry trap',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Confirm whether your 429 is billing (insufficient_quota) or rate-limit (rate_limit_exceeded)',
        description:
          'OpenAI uses HTTP 429 for two different conditions: insufficient_quota means your prepaid API credit balance is $0 (ChatGPT Plus/Pro does not include API credits, and free starter credits expire); rate_limit_exceeded means you hit RPM/TPM caps. Neither is fixed by simply regenerating the OpenAI key.',
      },
      {
        stepNumber: 2,
        title: 'Mint a $0.00 Wireseal key and connect 2–3 zero-card pools (30 seconds)',
        description:
          'Open /keys and link 1-Click OAuth pools (OpenRouter Free, Cloudflare Workers AI, Kilo Gateway, or Kado — zero credit card) or add a free Google AI Studio or Groq key. Wireseal stores keys encrypted with AES-256-GCM and issues one wsl_live_ key.',
      },
      {
        stepNumber: 3,
        title: 'Change two lines in your OpenAI SDK client (baseURL + apiKey)',
        description:
          'Keep your existing chat.completions.create, embeddings.create, or responses.create code intact. Using wireseal/never-stop (8-model flagship cascade) or :never-stop on a pinned model (4-model distinct-provider peer chain, or up to 8-step custom wireseal/combo/<slug> presets) protects you from future upstream 429 rate limits.',
        codeBlocks: [
          {
            title: 'Python (openai SDK)',
            code: `from openai import OpenAI

client = OpenAI(
    base_url="https://api.wireseal.dev/v1",
    api_key="wsl_live_YOUR_KEY",
)
res = client.chat.completions.create(
    model="wireseal/never-stop",
    messages=[{"role": "user", "content": "Hello without 429s!"}],
)
print(res.choices[0].message.content)`,
          },
          {
            title: 'TypeScript / JavaScript (openai SDK)',
            code: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.wireseal.dev/v1",
  apiKey: process.env.WIRESEAL_API_KEY,
});

const res = await client.chat.completions.create({
  model: "wireseal/never-stop",
  messages: [{ role: "user", content: "Hello without 429s!" }],
});
console.log(res.choices[0]?.message.content);`,
          },
        ],
      },
      {
        stepNumber: 4,
        title: 'Debug 429 headers with curl -i and clear temporary cooldowns if needed',
        description:
          'Run curl -i to inspect X-Wireseal-Failover-Count, X-Wireseal-Attempted-Providers, RateLimit-*, and Retry-After headers. Visit /observatory for live 429 rates or click Clear Cooldowns in /keys (or run wireseal cooldowns clear) after a pool resets at 00:00 UTC.',
        codeTitle: 'cURL -i — Inspect 429 & failover response headers',
        code: `curl -i https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop",
    "messages": [{"role": "user", "content": "Check failover headers"}]
  }'`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'openai/gpt-6.2-sol',
      'deepseek/deepseek-v4.1-flash-1214',
      'google/gemini-helium',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':never-stop',
        title: 'Eliminate single-provider 429 crashes',
        detail:
          'When one free pool hits its RPM or daily ceiling, Wireseal automatically switches to the next connected provider and reports X-Wireseal-Failover-Count.',
      },
      {
        modifier: ':cache',
        title: 'Zero upstream quota on repeated dev/test calls',
        detail:
          'Append :cache during local testing so identical deterministic prompts return instantly from Cloudflare Edge Cache without consuming RPD.',
      },
      {
        modifier: ':compact',
        title: 'Avoid TPM 429s on long prompts',
        detail:
          'Trims noisy stack traces and redundant tool payloads before counting against upstream token-per-minute limits.',
      },
      {
        modifier: ':zdr',
        title: 'Stay private when migrating off paid OpenAI',
        detail:
          'Add :zdr to guarantee Zero Data Retention across eligible free providers (fails closed with HTTP 422 if none are connected).',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why did I get 429 insufficient_quota even though I pay for ChatGPT Plus?',
        answer:
          'ChatGPT Plus and the OpenAI Developer API are billed separately. Calling api.openai.com requires a positive prepaid API credit balance; pointing your SDK to Wireseal lets you run verified zero-card recurring free models instead.',
      },
      {
        question: 'Will Wireseal free tiers expire after 30 days like starter credits?',
        answer:
          'No. Wireseal strictly excludes finite one-time starter-credit traps. Every provider in the Wireseal catalog offers a truly $0.00 recurring allowance (daily, weekly, or monthly reset) with zero credit card required.',
      },
      {
        question: 'Do I have to rewrite my OpenAI SDK tool calls or streaming parser?',
        answer:
          'No. Wireseal implements standard OpenAI /v1/chat/completions, /v1/responses, /v1/embeddings, /v1/audio/speech, /v1/audio/transcriptions, and /v1/images/generations SSE and JSON schemas.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'openrouter-50-requests-per-day-limit',
    group: 'error-rescue',
    shortTitle: 'OpenRouter 50 RPD Limit Fix',
    categoryBadge: 'Error Rescue',
    title: 'OpenRouter 50 Requests/Day Limit — Free Stacking Fix',
    metaDescription:
      'Hit OpenRouter’s 50 RPD free limit? Keep OpenRouter via 1-Click OAuth inside Wireseal and stack high-quota zero-card pools with :never-stop & :cache.',
    headline: 'How to Move Past OpenRouter’s 50 Requests/Day Limit Without Paying',
    targetKeywords: [
      'OpenRouter 50 requests per day limit',
      'OpenRouter free limit exceeded 429',
      'exceed OpenRouter 50 RPD free',
      'stack free AI API providers',
    ],
    tldr:
      'OpenRouter caps $0-balance accounts at 20 RPM and 50 RPD (raising to 1,000 RPD only after a ≥$10 lifetime top-up). Instead of paying or violating terms with alt accounts, link OpenRouter Free via 1-Click OAuth inside Wireseal /keys and stack high-allowance zero-card pools (Kado 1,000 RPD, Cloudflare Workers AI 10K Neurons/day ZDR, Google AI Studio, Groq, Munito 1M TPD ZDR) under :never-stop failover at 0% markup.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:cache:compact',
    matrixAdvantage: 'Stacks OpenRouter + Kado + Cloudflare + Groq + Munito automatically',
    quickSpecs: [
      {
        label: 'OpenRouter $0 Cap',
        value: '20 RPM / 50 RPD',
        detail: 'Resets 00:00 UTC · 1,000 RPD requires ≥$10',
        mono: true,
      },
      {
        label: 'Compliant Fix',
        value: 'Multi-Pool Stacking',
        detail: 'OpenRouter OAuth + Kado + CF AI + Groq + Munito',
      },
      {
        label: 'Quota Multipliers',
        value: ':never-stop:cache:compact',
        detail: 'Auto-failover + edge cache + log trimming',
        mono: true,
      },
      {
        label: 'BYOK Markup',
        value: '0% (Dec 2026 policy)',
        detail: 'vs 5% OpenRouter BYOK fee above 1M req/mo (Dec 2026)',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Keep OpenRouter Free as Pool #1 via 1-Click OAuth',
        description:
          'You do not have to abandon OpenRouter. Link OpenRouter Free in /keys with 1-Click OAuth PKCE so Wireseal uses your 50 daily ZDR requests cleanly until 00:00 UTC.',
      },
      {
        stepNumber: 2,
        title: 'Add 3–4 high-allowance zero-card pools in /keys (no card required)',
        description:
          'Stack legitimate recurring pools behind the same wsl_live_ key: Kado (1-Click OAuth, 1,000 RPD / 2M TPD), Cloudflare Workers AI (1-Click OAuth, 10,000 Neurons/day ZDR), Google AI Studio (~250–1,500 RPD LLMs + 10K RPD Decisions), Groq Free (100 RPD/model ZDR), Requesty Free (200 RPD), and Munito EU ZDR (1M TPD on DeepSeek V4.1 Flash).',
      },
      {
        stepNumber: 3,
        title: 'Swap baseURL to Wireseal and enable :never-stop failover',
        description:
          'Keep OpenRouter preferred first if you like, and let Wireseal automatically fail over to your other connected zero-card pools the moment request #51 returns HTTP 429.',
        codeTitle: 'TypeScript — Prefer OpenRouter, auto-failover past 50 RPD',
        code: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, compact: true, cache: true },
  defaultProviderRouting: {
    order: ["openrouter", "cloudflare-workers-ai", "groq", "kado", "google-ai-studio"],
  },
});

const { data, meta } = await client.chat.completions.create({
  model: "deepseek/deepseek-v4.1-flash-1214",
  messages: [{ role: "user", content: "Review this pull request." }],
});
console.log("Served by:", meta.servedProvider, "Failovers:", meta.failoverCount);`,
      },
      {
        stepNumber: 4,
        title: 'Inspect 429 headers with curl -i and track per-pool resets',
        description:
          'Use curl -i to verify X-Wireseal-Failover-Count, Retry-After, and RateLimit-* headers when rollover occurs, watch live daily pool reset countdowns in /keys, and check real-time 429 rates across all providers on /observatory.',
        codeTitle: 'cURL -i — Verify rollover & rate-limit headers',
        code: `curl -i https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "deepseek/deepseek-v4.1-flash-1214:never-stop",
    "messages": [{"role": "user", "content": "Test rollover past 50 RPD"}]
  }'`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'deepseek/deepseek-v4.1-flash-1017',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    safetyTips: [
      {
        modifier: ':never-stop',
        title: 'Seamless rollover on request #51',
        detail:
          'Automatically rotates off OpenRouter onto your next healthy connected pool when OpenRouter returns HTTP 429.',
      },
      {
        modifier: ':cache',
        title: 'Zero RPD spent on duplicate deterministic queries',
        detail:
          'Cloudflare Edge Cache serves repeat temperature=0 prompts without touching OpenRouter’s 50 RPD counter.',
      },
      {
        modifier: ':compact',
        title: 'Reduce multi-turn token burn across coding agents',
        detail:
          'Trims noisy compiler traces and stale tool outputs so each request stays well inside upstream TPM limits.',
      },
      {
        modifier: ':zdr',
        title: 'Keep rollover strictly Zero Data Retention',
        detail:
          'Append :zdr so rollover past OpenRouter only hits ZDR peers (Cloudflare Workers AI, Groq, Munito, TokenRouter, Vaaya, CLōD) and never spills onto training pools.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does stacking providers in Wireseal violate OpenRouter’s terms of service?',
        answer:
          'No. You use a single legitimate OpenRouter account via official OAuth 2.1 PKCE, respect OpenRouter’s 50 RPD limit, and route overflow traffic to completely separate providers (such as Cloudflare Workers AI, Groq, Kado, Google AI Studio, and Munito) under your own accounts.',
      },
      {
        question: 'Can I keep strict Zero Data Retention after OpenRouter hits 50 RPD?',
        answer:
          'Yes. Connect ZDR zero-card providers like Cloudflare Workers AI, Groq (verify data logging is disabled in Groq Data Controls at https://console.groq.com/settings/data-controls), Munito EU ZDR, TokenRouter, Vaaya, or CLōD and append :zdr:never-stop so failover stays 100% ZDR.',
      },
      {
        question: 'Why does Wireseal charge 0% BYOK markup while OpenRouter charges 5%?',
        answer:
          'Wireseal is open-source infrastructure built on Zero-Operator-AI-Spend (Cloudflare Workers + Neon Free), so we never touch your billing or skim a percentage off your BYOK keys (as of Dec 2026, $0.00 with 0% BYOK markup; advance notice provided before any fee policy change; OpenRouter charges a 5% BYOK fee above 1M req/mo as of Dec 2026).',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'openrouter-alternatives-free',
    group: 'error-rescue',
    shortTitle: 'Free OpenRouter Alternatives',
    categoryBadge: 'Gateway Comparison',
    title: 'Free OpenRouter Alternatives — Zero-Card Gateways',
    metaDescription:
      'Compare free zero-card OpenRouter alternatives: Wireseal (0% BYOK, Ed25519 receipts), direct free tiers, Kilo Gateway & self-hosted LiteLLM.',
    headline: 'Best Free OpenRouter Alternatives (Zero-Card Gateways & Direct Tiers)',
    targetKeywords: [
      'free OpenRouter alternatives',
      'OpenRouter alternative no credit card',
      '0 percent BYOK markup gateway',
      'free OpenAI compatible router',
    ],
    tldr:
      `When OpenRouter's 50 RPD free cap or 5% BYOK fee above 1M req/mo gets in the way, developers have three honest zero-card options: stack ${GUIDE_CATALOG_STATS.providerCount} recurring $0.00 pools behind Wireseal (0% BYOK markup, :never-stop failover, fail-closed :zdr, Ed25519 receipts), self-host LiteLLM or Wireseal's AGPL-3.0 Docker image, or call direct provider free tiers (Groq, Google AI Studio, Cloudflare Workers AI, NVIDIA NIM) individually.`,
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: '0% BYOK markup · Multi-pool failover · Ed25519 receipts',
    quickSpecs: [
      {
        label: 'Hosted Zero-Markup Router',
        value: 'Wireseal (0% BYOK)',
        detail: `${GUIDE_CATALOG_STATS.providerCount} zero-card pools · ${GUIDE_CATALOG_STATS.totalModels} verified models`,
      },
      {
        label: 'Direct Fast Free Tiers',
        value: 'Groq · Google AI · Cloudflare',
        detail: 'Highest direct speed · separate keys & SDKs',
      },
      {
        label: 'Self-Hosted Routers',
        value: 'Wireseal Docker · LiteLLM',
        detail: 'Own infrastructure · full key custody',
      },
      {
        label: 'Verification Standard',
        value: 'Ed25519 + C2SP Merkle',
        detail: 'Detects silent swaps & paid flips',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Choose the right OpenRouter alternative for your workload',
        description:
          'Direct single-provider free tiers (Groq Free, Google AI Studio, Cloudflare Workers AI 10K Neurons/day ZDR, NVIDIA NIM) minimize hop latency when you only need one model family. Wireseal unifies all of them behind one OpenAI (/v1), Anthropic (/v1/messages), and MCP endpoint with 0% BYOK markup, automatic HTTP 402/429 failover (:never-stop), reversible :redact secret scrubbing, and Ed25519 receipts. Self-hosted LiteLLM or Wireseal Docker fits teams that must run routing entirely inside a private VPC.',
      },
      {
        stepNumber: 2,
        title: 'Keep OpenRouter as one pool instead of ripping it out',
        description:
          'OpenRouter still offers unique :free releases. Connecting OpenRouter alongside Cloudflare Workers AI, Kilo Gateway, Groq, Google AI Studio, Munito EU ZDR, or Vaaya in /keys lets Wireseal use OpenRouter while healthy and roll over cleanly at request #51 without rewriting client code.',
      },
      {
        stepNumber: 3,
        title: 'Swap baseURL in your OpenAI or Anthropic client',
        description:
          'Point existing OpenAI SDK, Cursor, Cline, OpenCode, or Claude Code configs to Wireseal with one key. Append :zdr if you want strict Zero Data Retention failover, or run npx wireseal-verify to audit signed receipts offline.',
        codeTitle: 'Drop-in OpenAI-compatible swap',
        code: `curl ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:zdr:redact",
    "messages": [{"role": "user", "content": "Hello from a zero-markup router"}]
  }'`,
      },
      {
        stepNumber: 4,
        title: 'Compare honest trade-offs before committing',
        description:
          'Wireseal never pools operator-funded API keys: you bring your own free OAuth/BYOK credentials (or explicitly opt into zero-signup non-ZDR cloud pools like AI Horde, BlockRun, or Kilo Gateway). Paid frontier-only closed models (such as proprietary Claude Opus or GPT-5 paid endpoints) remain outside Wireseal’s $0.00 zero-card catalog; use OpenRouter or direct paid billing if you need paid closed models.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'deepseek/deepseek-v4.1-flash-1017',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed Zero Data Retention across alternatives',
        detail:
          'Restricts failover strictly to ZDR zero-card providers (Cloudflare Workers AI, Groq, Munito EU ZDR, TokenRouter, Vaaya, CLōD) and returns HTTP 422 rather than silently spilling to training pools.',
      },
      {
        modifier: ':never-stop',
        title: 'Zero manual provider switching on HTTP 429',
        detail:
          'Rotates seamlessly across your connected zero-card pools when one upstream hits a rate-limit or balance wall.',
      },
      {
        modifier: ':redact',
        title: 'In-RAM secret & PII protection before egress',
        detail:
          'Scrubs API keys, JWTs, PEM blocks, and DB URLs before sending requests to free upstream tiers and restores them transparently in the response stream.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'What is the best free OpenRouter alternative without a credit card?',
        answer:
          `For multi-provider routing with 0% BYOK markup, Wireseal unifies ${GUIDE_CATALOG_STATS.providerCount} recurring $0.00 zero-card providers behind OpenAI, Anthropic, and MCP endpoints with Ed25519 receipts. If you only need a single provider, Groq Free, Google AI Studio, Cloudflare Workers AI, and NVIDIA NIM each offer direct zero-card tiers.`,
      },
      {
        question: 'Which OpenRouter alternatives charge 0% BYOK markup?',
        answer:
          'Wireseal charges 0% BYOK markup on its hosted gateway (advance notice provided before any policy change) and is open source (AGPL-3.0 gateway, Apache-2.0 SDKs) for self-hosting. Self-hosted LiteLLM also avoids platform BYOK fees, though you operate and pay for your own hosting.',
      },
      {
        question: 'How does Wireseal differ from OpenRouter on privacy and model verification?',
        answer:
          'Wireseal enforces fail-closed :zdr routing (HTTP 422 if unavailable), offers reversible in-RAM :redact secret scrubbing, and signs every response with an Ed25519 receipt compacted every 15 minutes into an RFC 6962 C2SP Merkle transparency log to detect silent model swaps.',
      },
      {
        question: 'When should I still use OpenRouter instead of Wireseal?',
        answer:
          'Use OpenRouter directly (or paid provider APIs) when you need paid closed-source frontier models using a single prepaid wallet, since Wireseal enforces Zero-Operator-AI-Spend and only curates recurring $0.00 zero-card providers.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'cloudflare-workers-ai-gateway-9-bugs-postmortem',
    group: 'error-rescue',
    shortTitle: '9 Workers AI Gateway Bugs',
    categoryBadge: 'Post-Mortem',
    title: '9 Real Production Bugs in a Workers AI Gateway',
    metaDescription:
      'Real diffs from auditing Wireseal on Cloudflare Workers + Neon Hyperdrive: postgres.js Date binds, SSE races, JSON redaction, and Ed25519 receipts.',
    headline: '9 Real Production Bugs We Caught Auditing a Cloudflare Workers AI Gateway',
    targetKeywords: [
      'Cloudflare Workers AI gateway post-mortem',
      'Neon Hyperdrive postgres.js Date bug',
      'SSE mid-stream error handling TypeScript',
      'Ed25519 AI receipt verification',
    ],
    tldr:
      'Wireseal runs on Cloudflare Workers, Neon Postgres over Hyperdrive, Durable Objects, and KV with zero operator AI spend. Audits across five commits (b0a8bb5, 7bffc2f, 60cc003, fe1c7ce, 701d31e) caught nine production bugs involving postgres.js OID 1184 serialization, non-monotonic usage timestamps, stalled response bodies, JSON-breaking regex redaction, mid-stream SSE receipt races, duplicate failure telemetry, drifting cooldown clocks, global passive pruning of BYOK routes, and stale per-route UI health filters.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Audit-hardened edge gateway · Ed25519 + C2SP Merkle receipts',
    quickSpecs: [
      {
        label: 'Runtime',
        value: 'Cloudflare Workers + Hono',
        detail: 'Hyperdrive, Durable Objects, KV & D1',
      },
      {
        label: 'Audit commits',
        value: '5 verified SHAs',
        detail: 'b0a8bb5, 7bffc2f, 60cc003, fe1c7ce, 701d31e',
        mono: true,
      },
      {
        label: 'Verification',
        value: 'wireseal-verify',
        detail: 'Offline Ed25519 & RFC 6962 C2SP Merkle',
        mono: true,
      },
      {
        label: 'Source',
        value: 'AGPL-3.0 / Apache-2.0',
        detail: 'github.com/arshiaxbt/wireseal',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'drizzle-orm/postgres-js broke raw Date binds over Hyperdrive (b0a8bb5)',
        description:
          'drizzle-orm/postgres-js overwrites postgres.js’s OID 1184 serializer with an identity function, so passing raw JavaScript Date objects to db.$client tagged SQL calls threw ERR_INVALID_ARG_TYPE inside postgres.js Bind(). Usage flushes silently failed against Hyperdrive until we serialized timestamps to ISO strings with explicit ::timestamptz casts in apps/gateway/src/lib/auth.ts.',
        codeTitle: 'apps/gateway/src/lib/auth.ts',
        code: `const lastIso = new Date(entry.lastRequestMs).toISOString();
await sqlClient\`
  UPDATE apikey
  SET request_count = request_count + \${entry.delta},
      last_request = \${lastIso}::timestamptz,
      updated_at = \${lastIso}::timestamptz
  WHERE id = \${entry.apiKeyId} AND user_id = \${entry.userId}
\`;`,
      },
      {
        stepNumber: 2,
        title: 'Concurrent usage flushes moved last_request backward (7bffc2f)',
        description:
          'Once Hyperdrive usage flushes succeeded, two overlapping Workers isolates finishing out of order could overwrite a newer last_request or updated_at timestamp with an older flush. Wrapping both columns in GREATEST(COALESCE(..., ...), ...) made timestamp updates monotonic inside apps/gateway/src/lib/auth.ts.',
        codeTitle: 'apps/gateway/src/lib/auth.ts',
        code: `last_request = GREATEST(
  COALESCE(last_request, \${lastIso}::timestamptz),
  \${lastIso}::timestamptz
),
updated_at = GREATEST(
  COALESCE(updated_at, \${lastIso}::timestamptz),
  \${lastIso}::timestamptz
)`,
      },
      {
        stepNumber: 3,
        title: 'TTFB timeouts did not cover stalled non-streaming bodies (7bffc2f)',
        description:
          'An upstream could return HTTP 200 headers quickly and then stall while streaming the JSON body. readResponseTextWithCap in apps/gateway/src/lib/upstreams/types.ts previously bounded byte length only. We added explicit deadlines (30s for completions, 10s for error bodies) raced against AbortSignal, converting stalls to HTTP 504 upstream_body_timeout while leaving ClientAbortedError unblamed against the provider.',
        codeTitle: 'apps/gateway/src/lib/upstreams/types.ts',
        code: `export const DEFAULT_UPSTREAM_BODY_READ_TIMEOUT_MS = 30_000;
export const ERROR_BODY_READ_TIMEOUT_MS = 10_000;

if (signal?.aborted) {
  await response.body?.cancel().catch(() => {});
  throw new ClientAbortedError();
}`,
      },
      {
        stepNumber: 4,
        title: 'Regex redaction before JSON.parse() corrupted upstream errors (7bffc2f)',
        description:
          'Scrubbing secrets across raw JSON error strings before parsing could break quotes or escape sequences, hiding real provider error details behind a generic parse failure fallback. In both apps/gateway/src/lib/upstreams/openai-compat.ts and google-gemini.ts we switched to parsing JSON first, structurally redacting sensitive account fields, and falling back to regex scrubbing only for non-JSON payloads.',
        codeTitle: 'apps/gateway/src/lib/upstreams/openai-compat.ts',
        code: `try {
  const parsed = redactUpstreamAccountFieldsInJson(JSON.parse(text) as unknown);
  errorDetail = extractUpstreamErrorDetail(parsed, scrubSecrets(text.slice(0, 300)));
} catch {
  errorDetail = scrubSecrets(text.slice(0, 300));
}`,
      },
      {
        stepNumber: 5,
        title: 'Mid-stream SSE failures finalized receipts before recording 502 (7bffc2f)',
        description:
          'In createSafeEgressOpenAiSseStream (apps/gateway/src/lib/tool-safety.ts), the catch block awaited finalizeReport() before setting midStreamErrorStatus = 502, midStreamErrorCode, and midStreamErrorMessage. Downstream receipt signing saw an incomplete error report. Moving those assignments ahead of await finalizeReport() fixed the race.',
        codeTitle: 'apps/gateway/src/lib/tool-safety.ts',
        code: `if (!cancelled && options.errorContext) {
  midStreamErrorStatus = 502;
  midStreamErrorCode = 'upstream_stream_error';
  midStreamErrorMessage = errMsg;
}
await finalizeReport();`,
      },
      {
        stepNumber: 6,
        title: 'Streaming routes double-counted live failure telemetry (7bffc2f)',
        description:
          'Because safe-egress finalization already recorded failure telemetry, repeating recordLiveTelemetryFailure() inside signFinalReceipt() across chat-completions.ts, messages.ts, and openai-responses.ts inflated silent-swap and mid-stream 5xx counts 2x. Removing the duplicate route-level writes restored accurate single-counted metrics.',
        codeTitle: 'apps/gateway/src/routes/chat-completions.ts',
        code: `signFinalReceipt: async (streamTelemetry) => {
  const egress = await safeEgress.reportPromise;
  // Telemetry already emitted once by finalizeReport(); sign receipt directly.
  return createSignedWiresealReceipt({ /* ... */ });
}`,
      },
      {
        stepNumber: 7,
        title: 'Cooldown badges drifted from Durable Object expiry windows (60cc003, 7bffc2f)',
        description:
          'Reporting Retry-After headers directly let raw multi-hour headers skew UI badges, and computing cooldownUntilMs from final request completion time drifted from when QuotaCoordinatorDO actually started the cooldown. Storing per-attempt observedAtMs and applying clampCooldownSeconds() aligned API responses with the Durable Object window.',
        codeTitle: 'apps/gateway/src/lib/router.ts',
        code: `const errorObservedAtMs =
  err.observedAtMs ?? err.rateLimitHints?.observedAtMs ?? getCurrentNowMs();
const retryAfterSec = clampCooldownSeconds(entry.retryAfterSeconds);
return {
  retryAfterSeconds: retryAfterSec,
  cooldownUntilMs: entry.observedAtMs + retryAfterSec * 1000,
};`,
      },
      {
        stepNumber: 8,
        title: 'Passive pruning locked out personal BYOK/OAuth routes globally (fe1c7ce)',
        description:
          'When one user’s BYOK key hit a personal 429 or 402 balance cap, passive telemetry could degrade or prune that route globally in apps/verifier/src/probes/health-state.ts—despite zero active BYOK probing. We restricted global passive pruning strictly to account-independent structural failures (silent_swap, paid_flip, upstream_410, provider_offline, and thresholded upstream_404) with 30m/2h half-open decay.',
        codeTitle: 'apps/verifier/src/probes/health-state.ts',
        code: `export const PASSIVE_DEGRADED_DECAY_MS = 30 * 60 * 1000;
export const PASSIVE_PRUNED_DECAY_MS = 30 * 60 * 1000;
export const PASSIVE_STRUCTURAL_PRUNE_DECAY_MS = 2 * 60 * 60 * 1000;

const PASSIVE_BYOK_IMMEDIATE_PRUNE_CODES = new Set<string>([
  'silent_swap', 'paid_flip', 'upstream_410', 'provider_offline',
]);`,
      },
      {
        stepNumber: 9,
        title: '/models Usable filter ignored live per-route health (701d31e)',
        description:
          'Users with a valid API key still saw models listed as usable even when every connected route for that model was currently offline in models:health:v1. Threading offlineRouteKeys into computeModelsAccountAccess() inside apps/web/src/components/beam-split-models.tsx and applying withModelRouteHealth() brought the catalog filter back into sync with live routing.',
        codeTitle: 'apps/web/src/components/beam-split-models.tsx',
        code: `export function computeModelsAccountAccess<
  TModelEntry extends {
    readonly model: WiresealModel;
    readonly offlineRouteKeys?: readonly string[];
  } = EnrichedModelEntry,
>(params: { /* ... */ })`,
      },
      {
        stepNumber: 10,
        title: 'Verify any Wireseal response offline with Ed25519 & C2SP Merkle',
        description:
          'Every routed completion emits an Ed25519-signed receipt compacted every 15 minutes into an RFC 6962 C2SP Merkle log. Inspect receipts and transparency checkpoints offline using the Apache-2.0 CLI, explore API docs at https://wireseal.dev/developers, or audit the full source diffs at https://github.com/arshiaxbt/wireseal.',
        codeTitle: 'Offline receipt & Merkle verification',
        code: `curl -i ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"deepseek/deepseek-v4.1-flash-1214:zdr","messages":[{"role":"user","content":"ping"}]}'

npx wireseal-verify receipt --file receipt.json
npx wireseal-verify log-verify --checkpoint checkpoint.txt`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed Zero Data Retention',
        detail:
          'Rejects non-ZDR routes with HTTP 422 instead of silently falling back when ZDR pools degrade or enter cooldown.',
      },
      {
        modifier: ':never-stop',
        title: 'Per-key cooldown isolation',
        detail:
          'Account-level 429 and 402 events stay isolated inside Durable Objects per credential without globally pruning healthy users.',
      },
      {
        modifier: ':redact',
        title: 'Structural JSON secret scrubbing',
        detail:
          'Scrubs credentials in RAM before upstream egress and preserves valid JSON error diagnostics on failures.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why did postgres.js fail on Date objects only over Hyperdrive?',
        answer:
          'drizzle-orm/postgres-js replaces postgres.js’s OID 1184 timestamp serializer with an identity function, assuming Drizzle’s query builder converts Date values before calling the driver. Raw db.$client tagged SQL calls bypass that layer and require ISO-8601 strings cast with ::timestamptz.',
      },
      {
        question: 'Are all nine diffs open source and inspectable?',
        answer:
          'Yes. Every commit referenced here (b0a8bb5, 7bffc2f, 60cc003, fe1c7ce, and 701d31e) is public in https://github.com/arshiaxbt/wireseal along with regression tests covering each failure mode.',
      },
      {
        question: 'How do I verify that a response was not silently swapped during failover?',
        answer:
          'Check the response receipt with npx wireseal-verify receipt and verify inclusion against the C2SP Merkle log checkpoint with npx wireseal-verify log-verify. Full protocol documentation is at https://wireseal.dev/developers.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-goose-api',
    group: 'setup',
    shortTitle: 'Goose CLI & Desktop',
    categoryBadge: 'Terminal Agent',
    title: 'Use Block Goose with Free AI Models via Wireseal',
    metaDescription:
      'Connect Block Goose CLI and Desktop to $0.00 zero-card models with custom_providers/wireseal.json, fail-closed :zdr, and Ed25519 receipts.',
    headline: 'Run Block Goose on zero-card free models without overwriting your OpenAI config',
    targetKeywords: [
      'Block Goose free API',
      'Goose custom_providers openai compatible',
      'Goose CLI free LLM',
      'wireseal goose setup',
    ],
    tldr:
      'Add a standalone Wireseal provider file under ~/.config/goose/custom_providers/wireseal.json (or run npx @wireseal/cli init --client goose), export WIRESEAL_API_KEY, and start goose session --provider wireseal. Goose keeps your standard OpenAI key untouched while routing through your connected free pools with Never-Stop failover.',
    matrixEndpoint: `${SEO_API_URL}/v1/chat/completions`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'Custom provider JSON keeps raw keys out of config files',
    quickSpecs: [
      {
        label: 'Config path',
        value: '~/.config/goose/custom_providers/wireseal.json',
        detail: 'Standalone OpenAI-engine custom provider',
        mono: true,
      },
      {
        label: 'Endpoint URL',
        value: `${SEO_API_URL}/v1/chat/completions`,
        detail: 'Goose custom providers expect the full chat path',
        mono: true,
      },
      {
        label: 'Key env var',
        value: 'WIRESEAL_API_KEY',
        detail: 'Referenced via api_key_env — never hardcoded',
        mono: true,
      },
      {
        label: 'Recommended model',
        value: 'wireseal/never-stop:zdr',
        detail: 'Automatic 429 failover across ZDR pools',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Generate the Goose custom provider file automatically',
        description:
          'Mint a scoped Wireseal key in /keys and run the CLI initializer. Inside a git repository, Wireseal turns on :zdr automatically so source code stays on Zero Data Retention providers.',
        codeTitle: 'One-command setup',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
npx @wireseal/cli init --client goose`,
      },
      {
        stepNumber: 2,
        title: 'Or write ~/.config/goose/custom_providers/wireseal.json manually',
        description:
          'Goose loads every JSON definition inside custom_providers automatically. Setting api_key_env avoids writing plaintext tokens into dotfiles.',
        codeTitle: '~/.config/goose/custom_providers/wireseal.json',
        code: `{
  "name": "wireseal",
  "engine": "openai",
  "display_name": "Wireseal Verified Free AI Gateway",
  "base_url": "${SEO_API_URL}/v1/chat/completions",
  "api_key_env": "WIRESEAL_API_KEY",
  "models": [
    { "name": "wireseal/never-stop:zdr", "context_limit": 128000 },
    { "name": "wireseal/auto-code:zdr", "context_limit": 128000 },
    { "name": "wireseal/fast:zdr", "context_limit": 128000 }
  ],
  "supports_streaming": true
}`,
      },
      {
        stepNumber: 3,
        title: 'Launch a Goose session and optionally attach Wireseal MCP',
        description:
          'Start Goose against the wireseal custom provider. You can also register https://api.wireseal.dev/mcp as a Streamable HTTP extension to inspect pool health and verify receipts mid-session.',
        codeTitle: 'Start Goose',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
goose session --provider wireseal --model "wireseal/never-stop:zdr"`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed repository privacy',
        detail:
          'Appending :zdr guarantees Goose tool runs never fall back to upstream providers that train on prompt payloads.',
      },
      {
        modifier: ':redact',
        title: 'In-RAM secret scrubbing',
        detail:
          'Use wireseal/never-stop:zdr:redact so shell logs or .env snippets read by Goose are redacted before upstream egress.',
      },
      {
        modifier: ':compact',
        title: 'Long-session token budgeting',
        detail:
          'Add :compact during large refactoring runs to trim redundant whitespace and keep requests inside free TPM limits.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why does Goose custom_providers use /v1/chat/completions instead of /v1?',
        answer:
          'Block Goose’s standalone custom_providers JSON expects the full completions endpoint path in base_url when engine is set to openai. If you instead use environment variables (OPENAI_HOST + OPENAI_BASE_PATH), set OPENAI_HOST to https://api.wireseal.dev and OPENAI_BASE_PATH to v1/chat/completions.',
      },
      {
        question: 'Does Goose work with Wireseal’s Anti-StealC tool firewall?',
        answer:
          'Yes. Every tool call returned to Goose passes through Wireseal’s egress scanner before reaching your local machine, blocking known credential-exfiltration payloads.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-crush-api',
    group: 'setup',
    shortTitle: 'Crush (Charmbracelet)',
    categoryBadge: 'Terminal Agent',
    title: 'Connect Charmbracelet Crush to Free AI Models via Wireseal',
    metaDescription:
      'Configure Charmbracelet Crush (crush.json) with Wireseal openai-compat routing, recurring $0.00 BYOK pools, Never-Stop failover, and :zdr.',
    headline: 'Run Charmbracelet Crush with recurring $0.00 models via crush.json',
    targetKeywords: [
      'Charmbracelet Crush free API',
      'crush.json openai-compat',
      'Crush CLI custom provider',
      'wireseal crush setup',
    ],
    tldr:
      'Add a wireseal provider block with "type": "openai-compat" to crush.json (or run npx @wireseal/cli init --client crush), export WIRESEAL_API_KEY, and pick wireseal/never-stop:zdr inside Crush with Ctrl+L.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'Native crush.json $WIRESEAL_API_KEY interpolation + failover headers',
    quickSpecs: [
      {
        label: 'Config file',
        value: 'crush.json (or ~/.config/crush/crush.json)',
        detail: 'Project-level file overrides global config',
        mono: true,
      },
      {
        label: 'Provider type',
        value: 'openai-compat',
        detail: 'Required for custom OpenAI-compatible gateways',
        mono: true,
      },
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Include /v1 suffix',
        mono: true,
      },
      {
        label: 'API key reference',
        value: '$WIRESEAL_API_KEY',
        detail: 'Resolved from your shell environment',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Generate crush.json with one command',
        description:
          'Run the Wireseal initializer inside your project root to write or merge crush.json without clobbering existing providers.',
        codeTitle: 'One-command setup',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
npx @wireseal/cli init --client crush`,
      },
      {
        stepNumber: 2,
        title: 'Or add Wireseal to crush.json manually',
        description:
          'Crush requires "type": "openai-compat" (not "openai") and an explicit models array for custom gateways.',
        codeTitle: 'crush.json',
        code: `{
  "$schema": "https://charm.land/crush.json",
  "providers": {
    "wireseal": {
      "name": "Wireseal",
      "type": "openai-compat",
      "base_url": "${SEO_API_URL}/v1",
      "api_key": "$WIRESEAL_API_KEY",
      "extra_headers": {
        "X-Wireseal-Zdr-Only": "true",
        "X-Wireseal-Never-Stop": "true"
      },
      "models": [
        {
          "id": "wireseal/never-stop:zdr",
          "name": "Wireseal Never-Stop (ZDR)",
          "context_window": 128000,
          "default_max_tokens": 8192,
          "can_reason": true
        },
        {
          "id": "wireseal/auto-code:zdr",
          "name": "Wireseal Auto-Code (ZDR)",
          "context_window": 128000,
          "default_max_tokens": 8192,
          "can_reason": true
        }
      ]
    }
  }
}`,
      },
      {
        stepNumber: 3,
        title: 'Start Crush and select Wireseal',
        description:
          'Export WIRESEAL_API_KEY in your shell, run crush, and press Ctrl+L (or type /model) to switch to wireseal/never-stop:zdr.',
        codeTitle: 'Launch Crush',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
crush`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Zero Data Retention enforcement',
        detail:
          'Fail-closed HTTP 422 protects private repositories when all connected ZDR routes are cooling down.',
      },
      {
        modifier: ':redact',
        title: 'Automatic secret scrubbing',
        detail:
          'Append :redact to any model ID in crush.json to strip API keys and bearer tokens before upstream delivery.',
      },
      {
        modifier: ':never-stop',
        title: 'Cross-provider 429 recovery',
        detail:
          'Automatically rotates across your connected free BYOK and OAuth pools before failing an agent turn.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why must type be set to openai-compat instead of openai in crush.json?',
        answer:
          'Charmbracelet Crush reserves "type": "openai" for first-party OpenAI endpoints and metadata. Setting "type": "openai-compat" tells Crush to honor your custom base_url (https://api.wireseal.dev/v1) and custom model IDs.',
      },
      {
        question: 'Can I commit crush.json to git safely?',
        answer:
          'Yes, as long as api_key uses "$WIRESEAL_API_KEY" environment variable interpolation rather than a literal token. Wireseal’s CLI always writes "$WIRESEAL_API_KEY".',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-cherry-studio-api',
    group: 'setup',
    shortTitle: 'Cherry Studio',
    categoryBadge: 'Desktop App',
    title: 'Connect Cherry Studio to Free AI Models & MCP via Wireseal',
    metaDescription:
      'Connect Cherry Studio to Wireseal OpenAI API and Streamable HTTP MCP for recurring $0.00 zero-card models with Ed25519 receipts.',
    headline: 'Use Cherry Studio Desktop with recurring $0.00 models and Wireseal MCP',
    targetKeywords: [
      'Cherry Studio free API',
      'Cherry Studio custom OpenAI provider',
      'Cherry Studio MCP server',
      'wireseal cherry studio',
    ],
    tldr:
      'Add a custom OpenAI provider in Cherry Studio with API Host https://api.wireseal.dev/v1 and your Wireseal key, then optionally attach https://api.wireseal.dev/mcp under MCP Servers (Streamable HTTP) for live model health and receipt verification.',
    matrixEndpoint: `${SEO_API_URL}/v1 + /mcp`,
    matrixSlug: 'wireseal/never-stop',
    matrixAdvantage: 'One desktop provider unlocks all connected free pools + native MCP',
    quickSpecs: [
      {
        label: 'Provider type',
        value: 'OpenAI (Custom)',
        detail: 'Settings → Model Provider → Add',
      },
      {
        label: 'API Host',
        value: `${SEO_API_URL}/v1`,
        detail: 'Cherry Studio appends /chat/completions',
        mono: true,
      },
      {
        label: 'Starter model',
        value: 'wireseal/never-stop',
        detail: 'Auto-rotates across healthy connected pools',
        mono: true,
      },
      {
        label: 'MCP endpoint',
        value: `${SEO_API_URL}/mcp`,
        detail: 'Streamable HTTP (stateless MCP 2026-07-28)',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Create a Wireseal key and connect at least one free pool',
        description:
          'Sign in at /keys, connect one or more free OAuth or recurring zero-card BYOK providers, and mint a scoped Wireseal API key (wsl_live_...).',
      },
      {
        stepNumber: 2,
        title: 'Add Wireseal as a custom OpenAI provider in Cherry Studio',
        description:
          'Open Settings → Model Provider → Add, choose OpenAI, enter the host and key below, and click Check or Manage to load your ready models.',
        codeTitle: 'Cherry Studio Provider Settings',
        code: `Provider Type: OpenAI
API Host:      ${SEO_API_URL}/v1
API Key:       wsl_live_YOUR_API_KEY
Model IDs:     wireseal/never-stop, wireseal/auto-code, wireseal/fast`,
      },
      {
        stepNumber: 3,
        title: 'Attach Wireseal Streamable HTTP MCP (optional)',
        description:
          'In Settings → MCP Servers → Add Server, choose Streamable HTTP and point it at https://api.wireseal.dev/mcp with your Bearer token to query live models, run OCR/embeddings, and verify Ed25519 receipts inside Cherry Studio chats.',
        codeTitle: 'Cherry Studio MCP Server',
        code: `Name:      Wireseal
Type:      Streamable HTTP
URL:       ${SEO_API_URL}/mcp
Headers:   Authorization: Bearer wsl_live_YOUR_API_KEY`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Privacy toggle per model',
        detail:
          'Add wireseal/never-stop:zdr as a dedicated model entry in Cherry Studio for work chats that require Zero Data Retention.',
      },
      {
        modifier: ':online',
        title: 'Live web grounding',
        detail:
          'Add wireseal/never-stop:online when you want fresh web citations without switching desktop tools.',
      },
      {
        modifier: ':redact',
        title: 'Automatic PII & token masking',
        detail:
          'Append :redact to mask keys, emails, and secrets in RAM before sending prompts upstream.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does Cherry Studio automatically discover my connected Wireseal models?',
        answer:
          'Yes. Clicking Manage / Fetch Models in Cherry Studio calls GET /v1/models with your Wireseal key and lists the models currently backed by your connected pools.',
      },
      {
        question: 'Can I use Cherry Studio’s Knowledge Base embeddings through Wireseal too?',
        answer:
          'Yes. Add wireseal/embed as an embedding model under the same Wireseal provider to route POST /v1/embeddings through your connected free embedding pools.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
];

export const ALL_GUIDE_PAGES: readonly GuideEntry[] = [
  ...GUIDE_PAGES.map((guide) => {
    const extra = EXISTING_GUIDE_MATRIX[guide.slug] ?? {
      group: 'setup' as const,
      matrixEndpoint: `${SEO_API_URL}/v1`,
      matrixSlug: 'wireseal/never-stop:redact',
      matrixAdvantage: '0% BYOK markup · Ed25519 receipts',
    };
    return {
      ...guide,
      ...extra,
    };
  }),
  ...EXTENDED_GUIDE_PAGES,
];

export function getAllGuidePageBySlug(slug: string): GuideEntry | undefined {
  return ALL_GUIDE_PAGES.find((guide) => guide.slug === slug);
}
