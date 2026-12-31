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
    command: 'npx @wireseal/cli init --client claude-code --zdr --redact',
    note: 'Sets ANTHROPIC_BASE_URL and configures the primary model with failover, :redact and :zdr. Connect a strict route before sending a request.',
  },
  'free-cursor-api': {
    command: 'npx @wireseal/cli init --client cursor',
    note: 'Prints the base URL and model IDs to enter in Grok Build (formerly Cursor). Use your own Wireseal key in the API key field.',
  },
  'free-cline-opencode-api': {
    command: 'npx @wireseal/cli init --client cline',
    note: 'Prints the OpenAI-compatible settings to enter in Cline. Choose --client opencode or --client aider to write their config files instead.',
  },
  'free-cline-roo-code-api': {
    command: 'npx @wireseal/cli init --client cline',
    note: 'Prints the provider and failover settings to enter in Cline. Use --client roo-code for Roo Code.',
  },
  'free-opencode-api': {
    command: 'npx @wireseal/cli init --client opencode --zdr',
    note: 'Writes opencode.json with failover and ZDR enabled. Connect a strict route first.',
  },
  'free-aider-api': {
    command: 'npx @wireseal/cli init --client aider',
    note: 'Updates the model and API settings in the project’s .aider.conf.yml file.',
  },
  'free-codex-cli-api': {
    command: 'npx @wireseal/cli init --client codex',
    note: 'Writes ~/.codex/config.toml using native POST /v1/responses automatically — or copy manually below.',
  },
  'free-windsurf-api': {
    command: 'npx @wireseal/cli init --client windsurf',
    note: 'Prints the base URL, model and headers to enter in the Windsurf provider settings.',
  },
  'free-continue-dev-api': {
    command: 'npx @wireseal/cli init --client continue',
    note: 'Updates Continue config.yaml with Wireseal models automatically — or paste manually below.',
  },
  'free-open-webui-api': {
    command: 'npx @wireseal/cli init --client openwebui',
    note: 'Prints an Open WebUI configuration example. Supply your own Wireseal key before starting the container.',
  },
  'free-goose-api': {
    command: 'npx @wireseal/cli init --client goose',
    note: 'Writes ~/.config/goose/custom_providers/wireseal.json referencing WIRESEAL_API_KEY without overwriting your default OpenAI settings.',
  },
  'free-crush-api': {
    command: 'npx @wireseal/cli init --client crush --zdr',
    note: 'Sets ZDR and Never-Stop headers in .crush.json if it exists. Otherwise the CLI updates or creates crush.json.',
  },
  'free-cherry-studio-api': {
    command: 'npx @wireseal/cli init --client cherry-studio',
    note: 'Prints ready-to-paste Cherry Studio OpenAI host, model ID, and Streamable HTTP MCP settings.',
  },
  'free-librechat-api': {
    command: 'npx @wireseal/cli init --client librechat',
    note: 'Prints a LibreChat endpoints.custom example with model discovery and redaction enabled. Supply your own key.',
  },
  'free-openclaw-api': {
    command: 'npx @wireseal/cli init --client openclaw --zdr',
    note: 'Prints OpenClaw commands for wireseal/never-stop:zdr:redact. Supply your Wireseal key in the service environment.',
  },
  'free-pi-agent-api': {
    command: 'npx @wireseal/cli init --client pi',
    note: 'Writes or merges ~/.pi/agent/models.json across openai-completions, openai-responses, and anthropic-messages using WIRESEAL_API_KEY.',
  },
  'free-qwen-code-api': {
    command: 'npx @wireseal/cli init --client qwen-code',
    note: 'Merges modelProviders.openai into ~/.qwen/settings.json referencing envKey WIRESEAL_API_KEY without touching other providers.',
  },
  'free-raycast-ai-api': {
    command: 'npx @wireseal/cli init --client raycast',
    note: 'Writes or merges ~/.config/raycast/ai/providers.yaml on macOS and Windows with 0600 permissions.',
  },
  'free-factory-droid-api': {
    command: 'npx @wireseal/cli init --client factory-droid',
    note: 'Merges a Wireseal entry into ~/.factory/settings.json customModels without overwriting your existing models.',
  },
  'verify-ai-model-authenticity-ed25519': {
    command: 'npx wireseal-verify receipt "$RECEIPT_ID"',
    note: 'Set RECEIPT_ID from the response header. The CLI fetches the published record and public keys, then checks the signature and any available inclusion proof locally.',
  },
  'claude-code-gateway': {
    command: 'npx wireseal-verify doctor --client claude-code --report',
    note: 'Check the Messages request fixture locally. Add --live only to authorize gateway probes with your key.',
  },
  'litellm-to-wireseal': {
    command: 'npx @wireseal/cli migrate --from litellm --dry-run',
    note: 'Previews config rewrites to api.wireseal.dev/v1 without touching disk or printing secret values. Add --apply to write changes with automatic backups.',
  },
  'helicone-to-wireseal': {
    command: 'npx @wireseal/cli init --zdr',
    note: 'Configures your coding client for api.wireseal.dev/v1 with Authorization: Bearer $WIRESEAL_API_KEY and strict :zdr routing.',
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
    matrixSlug: 'qwen/qwen3.8-27b:zdr:redact',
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
      'Point the OpenAI Compatible profile at Wireseal and choose wireseal/auto-code. The gateway can retry a rate-limited request on another eligible credential or model before streaming starts. A gateway quota rejection requires backing off even when upstream quota remains. Archival note: Roo Code shut down in May 2026, so new setups should start with Cline while existing profiles remain supported here.',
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
          'Use a fresh private directory and a key with access to Qwen3.8 27B through a verified ZDR route on Cloudflare Workers AI. Export WIRESEAL_API_KEY. Run these steps in the same shell with Node.js 20+, curl, jq and sha256sum. The persistence header requests later lookup and log inclusion. Check that X-Wireseal-Receipt-Persisted is true before continuing.',
        codeTitle: 'Shell — save the exact request, headers and response',
        code: `umask 077
MODEL=qwen/qwen3.8-27b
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
          'Open /keys, link OpenRouter Free, Kilo Gateway, or Cloudflare Workers AI (ZDR) with 1-Click OAuth, and optionally add Groq, Google AI Studio, or Munito (1M TPD on DeepSeek V4.1 Flash, logs-no-train).',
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
model: openai/deepseek/deepseek-v4.1-flash-1214:never-stop:compact:redact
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
          'For short commit messages with strict ZDR, use qwen/qwen3.8-27b:zdr:fast on Cloudflare Workers AI. Without :zdr, google/gemma-4-31b-it:free and groq-backed fast models also keep latency low.',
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
          'Generate a wsl_live_ key at /keys and connect 1-Click OAuth providers (OpenRouter, Kilo Gateway, Cloudflare Workers AI, Kado) plus any zero-card BYOK pools (Groq, Google AI Studio, NVIDIA NIM, Munito).',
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
codex --model "qwen/qwen3.8-27b:zdr:never-stop:redact"`,
      },
      {
        stepNumber: 4,
        title: 'Optional: Add Wireseal MCP tools to Codex',
        description:
          'Point Codex MCP config at https://api.wireseal.dev/mcp so Codex can inspect live model availability and verify Ed25519 receipts.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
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
        title: 'Require zero-retention routes for private code',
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
        question: 'Which free models work best with Codex CLI on Wireseal?',
        answer:
          'Use deepseek/deepseek-v4.1-flash-1214:never-stop:redact or z-ai/glm-5.3:free:never-stop:redact for heavy coding, or pin verified Cloudflare Workers AI :zdr models (such as qwen/qwen3.8-27b:zdr) for private repositories.',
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
          'No. Wireseal is $0.00 with 0% BYOK markup (advance notice provided before any fee policy change).',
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
          'For autocomplete with strict ZDR, use qwen/qwen3.8-27b:zdr:fast on Cloudflare Workers AI. Set a per-key request limit in /keys.',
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
          - "deepseek/deepseek-v4.1-flash-1214:never-stop"
          - "qwen/qwen3.8-27b:zdr"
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
      'OpenAI returns HTTP 429 insufficient_quota whenever an account has $0 prepaid API credit (a ChatGPT Plus subscription does not fund API calls). Swap baseURL to https://api.wireseal.dev/v1 with a $0.00 wsl_live_ key and model wireseal/never-stop to resume OpenAI SDK, LangChain, Grok Build, or Aider traffic immediately across recurring zero-card free pools.',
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
      'openai/gpt-6-luna',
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
      'OpenRouter’s base :free allowance is 20 requests per minute and 50 per UTC day across keys on the same account. Check data.free_model_daily_requests on GET /api/v1/key for your actual allowance. To keep working after you reach it, connect a second eligible provider in /keys and enable :never-stop.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:cache:compact',
    matrixAdvantage: 'Stacks OpenRouter + Kado + Cloudflare + Groq + Munito automatically',
    quickSpecs: [
      {
        label: 'OpenRouter $0 Cap',
        value: '20 RPM / 50 RPD',
        detail: 'Resets at 00:00 UTC · Tier depends on lifetime credits purchased',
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
        value: '0% ($0.00)',
        detail: 'vs 5% OpenRouter BYOK fee above $25,000/mo inference',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Keep OpenRouter Free as Pool #1 via 1-Click OAuth',
        description:
          'Link OpenRouter Free in /keys for standard requests. If you require :zdr, connect a separate eligible provider before sending prompts.',
      },
      {
        stepNumber: 2,
        title: 'Add 3–4 high-allowance zero-card pools in /keys (no card required)',
        description:
          'Stack legitimate recurring pools behind the same wsl_live_ key: Kado (1-Click OAuth, 1,000 RPD / 2M TPD), Cloudflare Workers AI (1-Click OAuth, 10,000 Neurons/day ZDR), Google AI Studio (~250–1,500 RPD LLMs + 10K RPD Decisions), Groq Free, Requesty Free (200 RPD), and Munito (1M TPD on DeepSeek V4.1 Flash, logs-no-train).',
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
          'For strict requests, append :zdr from the start. Wireseal will skip OpenRouter and consider only eligible routes for the requested model.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does stacking providers in Wireseal violate OpenRouter’s terms of service?',
        answer:
          'No. You use a single legitimate OpenRouter account via official OAuth 2.1 PKCE, respect OpenRouter’s 50 RPD limit, and route overflow traffic to completely separate providers (such as Cloudflare Workers AI, Groq, Kado, Google AI Studio, and Munito) under your own accounts.',
      },
      {
        question: 'How do I keep failover within Zero Data Retention routes?',
        answer:
          'Connect eligible providers for the models you use, then append :zdr:never-stop. Wireseal applies the same restriction at every step. Groq and OpenRouter are excluded even when you have remaining quota.',
      },
      {
        question: 'Why does Wireseal charge 0% BYOK markup while OpenRouter charges 5%?',
        answer:
          'Wireseal is open-source infrastructure built on Zero-Operator-AI-Spend (Cloudflare Workers + Neon Free), so we never touch your billing or skim a percentage off your BYOK keys ($0.00 with 0% BYOK markup; advance notice provided before any fee policy change; OpenRouter charges a 5% BYOK fee above $25,000/mo in list-price inference for Standard/Business, custom Enterprise).',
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
      `When OpenRouter's 50 RPD free cap or 5% BYOK fee above $25,000/mo inference gets in the way, developers have three honest zero-card options: stack ${GUIDE_CATALOG_STATS.providerCount} recurring $0.00 pools behind Wireseal (0% BYOK markup, :never-stop failover, fail-closed :zdr, Ed25519 receipts), self-host LiteLLM or Wireseal's AGPL-3.0 Docker image, or call direct provider free tiers (Groq, Google AI Studio, Cloudflare Workers AI, NVIDIA NIM) individually.`,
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
          'OpenRouter still offers unique :free releases. Connecting OpenRouter alongside Cloudflare Workers AI, Kilo Gateway, Groq, Google AI Studio, Munito, or Vaaya in /keys lets Wireseal use OpenRouter while healthy and roll over cleanly at request #51 without rewriting client code.',
      },
      {
        stepNumber: 3,
        title: 'Swap baseURL in your OpenAI or Anthropic client',
        description:
          'Point existing OpenAI SDK, Grok Build, Cline, OpenCode, or Claude Code configs to Wireseal with one key. Append :zdr if you want strict Zero Data Retention failover, or run npx wireseal-verify to audit signed receipts offline.',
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
          'Limits every fallback to an eligible route. If no eligible route exists, the gateway returns HTTP 422.',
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
        detail: 'Ed25519 signature and C2SP inclusion checks',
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
        title: 'Check the signed receipt and its inclusion in the log',
        description:
          'Request receipt persistence. Set RECEIPT_ID to the returned X-Wireseal-Receipt-Id header and look up the record. Check merkle.checked and merkle.inclusionValid after compaction. Run log-verify again later to check consistency against the saved checkpoint.',
        codeTitle: 'Receipt lookup and checkpoint verification',
        code: `curl -i ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "X-Wireseal-Persist-Receipt: true" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"qwen/qwen3.8-27b:zdr","messages":[{"role":"user","content":"ping"}]}'

npx wireseal-verify receipt "$RECEIPT_ID" --json
npx wireseal-verify log-verify`,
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
          'Run npx wireseal-verify receipt "$RECEIPT_ID" --json on the published receipt. Compare the signed model fields and digests with your saved request and response. For inclusion, require a valid checkpoint and inclusion proof after compaction. This verifies the gateway’s record. Upstream model weights remain outside the scope of the receipt.',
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
  {
    slug: 'free-openclaw-api',
    group: 'setup',
    shortTitle: 'Free OpenClaw API',
    categoryBadge: 'Autonomous Agent',
    title: 'Free OpenClaw API — Zero-Card Gateway Setup',
    metaDescription:
      'Connect OpenClaw to recurring $0.00 AI pools via Wireseal using openclaw config set, wireseal/never-stop:zdr:redact failover, and Ed25519 receipts.',
    headline: 'Run OpenClaw on recurring $0.00 AI pools with fail-closed ZDR',
    targetKeywords: [
      'free OpenClaw API',
      'OpenClaw custom provider baseUrl',
      'openclaw config set models.providers',
      'OpenClaw zero data retention free API',
    ],
    tldr:
      'Register Wireseal under models.providers.wireseal with openclaw config set (baseUrl https://api.wireseal.dev/v1) and set agents.defaults.model.primary to wireseal/wireseal/never-stop:zdr:redact for cross-provider 429 failover, reversible RAM-only secret scrubbing, and Ed25519 receipts at $0.00.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Never-Stop failover + fail-closed :zdr + :redact for autonomous runs',
    quickSpecs: [
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'api: "openai-completions"',
        mono: true,
      },
      {
        label: 'Recommended Model',
        value: 'wireseal/never-stop:zdr:redact',
        detail: 'Cross-provider failover + ZDR + secret shield',
        mono: true,
      },
      {
        label: 'Config Path',
        value: '~/.openclaw/openclaw.json',
        detail: 'Managed via openclaw config set',
        mono: true,
      },
      {
        label: 'CLI Helper',
        value: 'wireseal init --client openclaw',
        detail: 'Outputs ready-to-run config commands',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect ZDR zero-card pools and mint a scoped Wireseal key',
        description:
          'Open /keys and connect providers that support your strict model. For DeepSeek V4.1 Flash 1214, try Munito and TokenRouter. Mint a scoped key and export it as WIRESEAL_API_KEY in the environment where OpenClaw runs.',
      },
      {
        stepNumber: 2,
        title: 'Register Wireseal with openclaw config set',
        description:
          'Point models.providers.wireseal at https://api.wireseal.dev/v1 using ${WIRESEAL_API_KEY} interpolation so raw credentials stay out of ~/.openclaw/openclaw.json.',
        codeTitle: 'Shell — configure OpenClaw provider and default model',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"

openclaw config set models.providers.wireseal --strict-json '{
  "baseUrl": "${SEO_API_URL}/v1",
  "apiKey": "\${WIRESEAL_API_KEY}",
  "api": "openai-completions",
  "models": [
    {
      "id": "wireseal/never-stop:zdr:redact",
      "name": "Wireseal Never-Stop (ZDR + Redact)",
      "contextWindow": 128000,
      "maxTokens": 8192
    },
    {
      "id": "wireseal/auto-code:zdr:redact",
      "name": "Wireseal Auto-Code (ZDR + Redact)",
      "contextWindow": 128000,
      "maxTokens": 8192
    }
  ]
}'

openclaw config set agents.defaults.model.primary "wireseal/wireseal/never-stop:zdr:redact"`,
      },
      {
        stepNumber: 3,
        title: 'Verify live routing and Ed25519 receipts',
        description:
          'Run an OpenClaw task or inspect a single non-streaming probe with curl. Confirm X-Wireseal-Zdr-Enforced: true and verify any persisted receipt offline with npx wireseal-verify receipt "$RECEIPT_ID".',
        codeTitle: 'Shell — verify OpenClaw gateway route',
        code: `curl -sS -D - -o /dev/null ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"wireseal/never-stop:zdr:redact","messages":[{"role":"user","content":"Reply OK."}],"max_tokens":8}' | grep -i '^x-wireseal-'`,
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
        modifier: ':redact',
        title: 'Scrub local tokens during long-running agent tasks',
        detail:
          'OpenClaw tools read shell output, config files, and webhook payloads. :redact masks secrets in edge RAM before upstream egress and restores them on the way back.',
      },
      {
        modifier: ':zdr',
        title: 'Enforce fail-closed Zero Data Retention',
        detail:
          'Private skills and messages stay off upstream training pools. If every connected ZDR route is cooling down, Wireseal returns HTTP 422 rather than silently downgrading.',
      },
      {
        modifier: ':compact',
        title: 'Shrink repetitive tool logs inside autonomous loops',
        detail:
          'Append :compact (wireseal/never-stop:zdr:redact:compact) to trim duplicated logs before hitting upstream tokens-per-minute caps.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Can OpenClaw use Wireseal’s Anthropic Messages endpoint instead?',
        answer:
          'Yes. Define a provider with "api": "anthropic-messages" and "baseUrl": "https://api.wireseal.dev" (without /v1) to route OpenClaw through POST /v1/messages.',
      },
      {
        question: 'Does Wireseal protect OpenClaw from malicious tool-call injection?',
        answer:
          'Yes. Every tool call returned through Wireseal passes through the Anti-StealC egress scanner before reaching your local machine.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-pi-agent-api',
    group: 'setup',
    shortTitle: 'Pi & Oh-My-Pi',
    categoryBadge: 'Terminal Coding',
    title: 'Free Pi & Oh-My-Pi API — All 3 Protocols Setup',
    metaDescription:
      'Configure Pi and Oh-My-Pi (~/.pi/agent/models.json) with Wireseal across openai-completions, openai-responses, and anthropic-messages at $0.00.',
    headline: 'Configure Pi and Oh-My-Pi across all 3 Wireseal API protocols',
    targetKeywords: [
      'free Pi coding agent API',
      'Oh-My-Pi models.json Wireseal',
      'Pi openai-responses anthropic-messages',
      'Pi agent free LLM gateway',
    ],
    tldr:
      'Merge Wireseal into ~/.pi/agent/models.json (or run npx @wireseal/cli init --client pi) to expose openai-completions (/v1/chat/completions), openai-responses (/v1/responses), and anthropic-messages (/v1/messages) behind one WIRESEAL_API_KEY env var reference at $0.00.',
    matrixEndpoint: `${SEO_API_URL}/v1 + /v1/messages`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'All 3 Wireseal protocols in one models.json with WIRESEAL_API_KEY',
    quickSpecs: [
      {
        label: 'Config File',
        value: '~/.pi/agent/models.json',
        detail: 'Shared by Pi and Oh-My-Pi',
        mono: true,
      },
      {
        label: 'API Key Field',
        value: 'WIRESEAL_API_KEY',
        detail: 'Env var reference — zero plaintext secrets',
        mono: true,
      },
      {
        label: 'OpenAI Protocols',
        value: `${SEO_API_URL}/v1`,
        detail: 'openai-completions & openai-responses',
        mono: true,
      },
      {
        label: 'Anthropic Protocol',
        value: SEO_API_URL,
        detail: 'anthropic-messages (omit /v1 suffix)',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Auto-merge ~/.pi/agent/models.json in one command',
        description:
          'The Wireseal CLI writes or merges all three provider blocks into ~/.pi/agent/models.json without touching your other providers and without storing plaintext keys in the file.',
        codeTitle: 'One-command setup',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
npx @wireseal/cli init --client pi`,
      },
      {
        stepNumber: 2,
        title: 'Or configure any of the 3 Wireseal protocols manually',
        description:
          'Notice the baseUrl rule: openai-completions and openai-responses use https://api.wireseal.dev/v1, whereas anthropic-messages uses https://api.wireseal.dev without /v1 so the Anthropic client does not double the path.',
        codeBlocks: [
          {
            title: 'All 3 Protocols (~/.pi/agent/models.json)',
            code: `{
  "providers": {
    "wireseal": {
      "baseUrl": "${SEO_API_URL}/v1",
      "api": "openai-completions",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/never-stop:zdr", "name": "Wireseal Never-Stop (ZDR)", "api": "openai-completions", "reasoning": true, "input": ["text"], "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }, "contextWindow": 128000, "maxTokens": 8192 },
        { "id": "wireseal/auto-code:zdr", "name": "Wireseal Auto-Code (ZDR)", "api": "openai-completions", "reasoning": true, "input": ["text"], "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }, "contextWindow": 128000, "maxTokens": 8192 }
      ]
    },
    "wireseal-responses": {
      "baseUrl": "${SEO_API_URL}/v1",
      "api": "openai-responses",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/never-stop:zdr", "name": "Wireseal Responses (ZDR)", "api": "openai-responses", "reasoning": true, "input": ["text"], "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }, "contextWindow": 128000, "maxTokens": 8192 }
      ]
    },
    "wireseal-anthropic": {
      "baseUrl": "${SEO_API_URL}",
      "api": "anthropic-messages",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/never-stop:zdr", "name": "Wireseal Messages (ZDR)", "api": "anthropic-messages", "reasoning": true, "input": ["text"], "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }, "contextWindow": 128000, "maxTokens": 8192 }
      ]
    }
  }
}`,
          },
          {
            title: 'openai-completions only',
            code: `{
  "providers": {
    "wireseal": {
      "baseUrl": "${SEO_API_URL}/v1",
      "api": "openai-completions",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/never-stop:zdr", "name": "Wireseal Never-Stop", "contextWindow": 128000, "maxTokens": 8192 }
      ]
    }
  }
}`,
          },
          {
            title: 'openai-responses only',
            code: `{
  "providers": {
    "wireseal-responses": {
      "baseUrl": "${SEO_API_URL}/v1",
      "api": "openai-responses",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/never-stop:zdr", "name": "Wireseal Never-Stop (ZDR)", "contextWindow": 128000, "maxTokens": 8192 }
      ]
    }
  }
}`,
          },
          {
            title: 'anthropic-messages only',
            code: `{
  "providers": {
    "wireseal-anthropic": {
      "baseUrl": "${SEO_API_URL}",
      "api": "anthropic-messages",
      "apiKey": "WIRESEAL_API_KEY",
      "models": [
        { "id": "wireseal/auto-code:zdr", "name": "Wireseal Auto-Code", "contextWindow": 128000, "maxTokens": 8192 }
      ]
    }
  }
}`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Export WIRESEAL_API_KEY and switch models inside Pi',
        description:
          'Launch Pi (or Oh-My-Pi) in any repository and run /model to reload ~/.pi/agent/models.json and pick wireseal, wireseal-responses, or wireseal-anthropic.',
        codeTitle: 'Shell — launch Pi with Wireseal',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
pi --provider wireseal --model "wireseal/never-stop:zdr"`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'openai/gpt-6-luna',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Keep private repositories on ZDR routes',
        detail:
          'Include :zdr on model IDs in models.json (or pass X-Wireseal-Zdr-Only: true in provider headers) so Wireseal fails closed with HTTP 422 if zero ZDR routes are healthy.',
      },
      {
        modifier: ':redact',
        title: 'Reversible secret shielding in terminal edits',
        detail:
          'Append :redact when working on projects with local .env files or fixture credentials so tokens are scrubbed in RAM before upstream delivery.',
      },
      {
        modifier: ':compact',
        title: 'Stretch free TPM caps across multi-turn sessions',
        detail:
          'Combine :compact on long Pi coding loops to trim redundant tool output without losing file diffs.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why does wireseal-anthropic omit /v1 from baseUrl in models.json?',
        answer:
          'Pi’s anthropic-messages transport appends /v1/messages automatically. Passing https://api.wireseal.dev/v1 would request /v1/v1/messages and return HTTP 404.',
      },
      {
        question: 'Does Pi resolve "apiKey": "WIRESEAL_API_KEY" from my shell environment?',
        answer:
          'Yes. Pi reads environment variable names set in apiKey at runtime so ~/.pi/agent/models.json never holds raw API tokens.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-qwen-code-api',
    group: 'setup',
    shortTitle: 'Qwen Code CLI',
    categoryBadge: 'Terminal Coding',
    title: 'Free Qwen Code CLI API — Zero-Card Setup Guide',
    metaDescription:
      'Run Qwen Code CLI on recurring $0.00 models by merging modelProviders.openai in ~/.qwen/settings.json with envKey WIRESEAL_API_KEY and :zdr routing.',
    headline: 'Run Qwen Code CLI on recurring $0.00 AI pools via Wireseal',
    targetKeywords: [
      'free Qwen Code API',
      'Qwen Code ~/.qwen/settings.json',
      'Qwen Code modelProviders openai',
      'Qwen Code CLI free custom endpoint',
    ],
    tldr:
      'Add Wireseal entries under modelProviders.openai in ~/.qwen/settings.json pointing at https://api.wireseal.dev/v1 with envKey: "WIRESEAL_API_KEY" (or run npx @wireseal/cli init --client qwen-code) to avoid single-provider 429 walls at $0.00.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'Safe envKey reference in ~/.qwen/settings.json + multi-pool failover',
    quickSpecs: [
      {
        label: 'Config File',
        value: '~/.qwen/settings.json',
        detail: 'modelProviders.openai array',
        mono: true,
      },
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'OpenAI-compatible endpoint',
        mono: true,
      },
      {
        label: 'Credential',
        value: 'envKey: "WIRESEAL_API_KEY"',
        detail: 'Read from shell or ~/.qwen/.env',
        mono: true,
      },
      {
        label: 'CLI Helper',
        value: 'wireseal init --client qwen-code',
        detail: 'Merges without removing existing models',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Merge Wireseal into ~/.qwen/settings.json with one command',
        description:
          'Export your Wireseal API key and run the CLI initializer. It appends Wireseal models to modelProviders.openai while preserving any existing providers in ~/.qwen/settings.json.',
        codeTitle: 'One-command setup',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
npx @wireseal/cli init --client qwen-code`,
      },
      {
        stepNumber: 2,
        title: 'Or edit ~/.qwen/settings.json manually',
        description:
          'Define Wireseal models under modelProviders.openai with envKey set to WIRESEAL_API_KEY and security.auth.selectedType set to openai.',
        codeTitle: '~/.qwen/settings.json',
        code: `{
  "modelProviders": {
    "openai": [
      {
        "id": "wireseal/never-stop:zdr",
        "name": "Wireseal Never-Stop (ZDR)",
        "envKey": "WIRESEAL_API_KEY",
        "baseUrl": "${SEO_API_URL}/v1"
      },
      {
        "id": "wireseal/auto-code:zdr",
        "name": "Wireseal Auto-Code (ZDR)",
        "envKey": "WIRESEAL_API_KEY",
        "baseUrl": "${SEO_API_URL}/v1"
      },
      {
        "id": "wireseal/fast:zdr",
        "name": "Wireseal Fast (ZDR)",
        "envKey": "WIRESEAL_API_KEY",
        "baseUrl": "${SEO_API_URL}/v1"
      }
    ]
  },
  "security": {
    "auth": {
      "selectedType": "openai"
    }
  },
  "model": {
    "name": "wireseal/never-stop:zdr"
  }
}`,
      },
      {
        stepNumber: 3,
        title: 'Provide WIRESEAL_API_KEY and launch Qwen Code',
        description:
          'Export WIRESEAL_API_KEY in your shell (or place WIRESEAL_API_KEY=... inside ~/.qwen/.env with chmod 600), then start Qwen Code and switch models anytime with /model.',
        codeTitle: 'Shell — launch Qwen Code',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
qwen`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'qwen/qwen3.8-27b',
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed privacy on private git repos',
        detail:
          'Using :zdr guarantees Qwen Code sessions never route to providers that train on prompt data, returning HTTP 422 if no ZDR pool is available.',
      },
      {
        modifier: ':redact',
        title: 'Scrub secrets in command outputs',
        detail:
          'Add a wireseal/never-stop:zdr:redact entry to modelProviders.openai so shell tokens and keys are redacted in edge RAM before egress.',
      },
      {
        modifier: ':compact',
        title: 'Keep long codebase refactors under TPM caps',
        detail:
          'Use :compact during large test-fix loops to trim duplicate tracebacks before upstream token accounting.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does Qwen Code store my Wireseal API key inside settings.json?',
        answer:
          'No. Setting "envKey": "WIRESEAL_API_KEY" tells Qwen Code to read the secret at runtime from your shell environment or ~/.qwen/.env.',
      },
      {
        question: 'Can I keep Qwen models alongside DeepSeek and GLM in Qwen Code?',
        answer:
          'Yes. Add any canonical Wireseal model ID (such as qwen/qwen3.8-27b:zdr or deepseek/deepseek-v4.1-flash-1214:never-stop) to modelProviders.openai and switch live via /model.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-raycast-ai-api',
    group: 'setup',
    shortTitle: 'Raycast AI',
    categoryBadge: 'Desktop Launcher',
    title: 'Free Raycast AI API — providers.yaml Setup',
    metaDescription:
      'Add Wireseal to Raycast AI via ~/.config/raycast/ai/providers.yaml on macOS and Windows for recurring $0.00 models, Never-Stop failover, and :zdr.',
    headline: 'Connect Raycast AI to recurring $0.00 models via providers.yaml',
    targetKeywords: [
      'free Raycast AI API',
      'Raycast providers.yaml custom provider',
      'Raycast AI OpenAI compatible free',
      'Raycast Windows macOS custom LLM',
    ],
    tldr:
      'Add Wireseal to ~/.config/raycast/ai/providers.yaml on macOS or %USERPROFILE%\\.config\\raycast\\ai\\providers.yaml on Windows (or run npx @wireseal/cli init --client raycast). Raycast hot-reloads the file automatically with zero restart.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'Hot-reloading providers.yaml works on macOS & Windows at $0.00',
    quickSpecs: [
      {
        label: 'macOS Path',
        value: '~/.config/raycast/ai/providers.yaml',
        detail: 'Watched automatically by Raycast',
        mono: true,
      },
      {
        label: 'Windows Path',
        value: '%USERPROFILE%\\.config\\raycast\\ai\\providers.yaml',
        detail: 'Same YAML schema on Windows',
        mono: true,
      },
      {
        label: 'Base URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'OpenAI-compatible chat completions',
        mono: true,
      },
      {
        label: 'CLI Helper',
        value: 'wireseal init --client raycast',
        detail: 'Merges safely with 0600 permissions',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Write or merge providers.yaml with one command',
        description:
          'Mint a Wireseal key at /keys, connect one or more free pools, and run the Wireseal CLI to merge a wireseal provider block without overwriting Ollama or other entries.',
        codeTitle: 'One-command setup (macOS & Windows)',
        code: `npx @wireseal/cli init --client raycast --key wsl_live_YOUR_API_KEY`,
      },
      {
        stepNumber: 2,
        title: 'Or edit providers.yaml manually',
        description:
          'Open Raycast Settings → AI → Models & Providers → Custom Providers → Reveal Providers Config, then add Wireseal to providers.yaml. Keep each model’s provider field matched to the wireseal alias under api_keys.',
        codeTitle: '~/.config/raycast/ai/providers.yaml',
        code: `providers:
  - id: wireseal
    name: Wireseal
    base_url: ${SEO_API_URL}/v1
    api_keys:
      wireseal: wsl_live_YOUR_API_KEY
    models:
      - id: wireseal/never-stop:zdr
        name: Wireseal Never-Stop (ZDR)
        provider: wireseal
        context: 128000
        abilities:
          tools:
            supported: true
      - id: wireseal/auto-code:zdr
        name: Wireseal Auto-Code (ZDR)
        provider: wireseal
        context: 128000
        abilities:
          tools:
            supported: true
      - id: wireseal/fast:zdr
        name: Wireseal Fast (ZDR)
        provider: wireseal
        context: 128000
        abilities:
          tools:
            supported: true`,
      },
      {
        stepNumber: 3,
        title: 'Select Wireseal in Quick AI or AI Chat',
        description:
          'Save providers.yaml — Raycast watches the file and adds your Wireseal models to the model picker immediately. Use wireseal/fast:zdr for instant Quick AI lookups and wireseal/never-stop:zdr for longer AI Chat threads.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'google/gemini-helium',
      'z-ai/glm-5.3:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Protect clipboard snippets in Quick AI',
        detail:
          'Raycast often sends selected text or clipboard contents. Appending :zdr ensures prompts never hit training free tiers.',
      },
      {
        modifier: ':redact',
        title: 'Scrub pasted secrets automatically',
        detail:
          'Add wireseal/never-stop:zdr:redact in providers.yaml so copied API tokens, emails, or stack traces are masked in RAM before upstream egress.',
      },
      {
        modifier: ':online',
        title: 'Live web grounding from your launcher',
        detail:
          'Add wireseal/never-stop:online as a separate model entry in providers.yaml for live web answers (note :online cannot be combined with :zdr).',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Do I need to restart Raycast after editing providers.yaml?',
        answer:
          'No. Raycast watches ~/.config/raycast/ai/providers.yaml and reloads custom providers and model lists automatically on save.',
      },
      {
        question: 'Why does wireseal init write providers.yaml with 0600 permissions?',
        answer:
          'GUI launchers on macOS and Windows do not always inherit shell environment variables from ~/.zshrc, so writing the scoped key directly with owner-only 0600 permissions makes Raycast work immediately while limiting local file access.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-factory-droid-api',
    group: 'setup',
    shortTitle: 'Factory Droid',
    categoryBadge: 'Terminal Coding',
    title: 'Free Factory Droid API — Custom Models BYOK',
    metaDescription:
      'Connect Factory Droid CLI to recurring $0.00 free models via ~/.factory/settings.json customModels with Never-Stop failover, :redact, and :zdr.',
    headline: 'Configure Factory Droid BYOK with recurring $0.00 Wireseal pools',
    targetKeywords: [
      'free Factory Droid API',
      'Factory Droid customModels settings.json',
      'Factory Droid BYOK OpenAI compatible',
      'Factory Droid free models Wireseal',
    ],
    tldr:
      'Add a Wireseal entry to customModels inside ~/.factory/settings.json (or run npx @wireseal/cli init --client factory-droid), then run /model inside Droid to use recurring $0.00 free pools with Never-Stop failover, :redact, and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr',
    matrixAdvantage: 'Works with both OpenAI Chat Completions and Anthropic Messages BYOK',
    quickSpecs: [
      {
        label: 'Settings File',
        value: '~/.factory/settings.json',
        detail: 'Windows: %USERPROFILE%\\.factory\\settings.json',
        mono: true,
      },
      {
        label: 'OpenAI Provider',
        value: 'generic-chat-completion-api',
        detail: `baseUrl: ${SEO_API_URL}/v1`,
        mono: true,
      },
      {
        label: 'Anthropic Provider',
        value: 'anthropic',
        detail: `baseUrl: ${SEO_API_URL} (no /v1)`,
        mono: true,
      },
      {
        label: 'CLI Helper',
        value: 'wireseal init --client factory-droid',
        detail: 'Merges customModels safely (0600)',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Merge Wireseal into ~/.factory/settings.json in one command',
        description:
          'Run the Wireseal CLI to add a custom:wireseal entry into customModels without disturbing any existing Factory Droid settings or custom models.',
        codeTitle: 'One-command setup',
        code: `npx @wireseal/cli init --client factory-droid --key wsl_live_YOUR_API_KEY`,
      },
      {
        stepNumber: 2,
        title: 'Or add customModels manually (OpenAI-compatible or Anthropic)',
        description:
          'Factory Droid expands ${WIRESEAL_API_KEY} from your shell environment when you prefer env-var references. Include /v1 for generic-chat-completion-api and omit /v1 for anthropic.',
        codeBlocks: [
          {
            title: 'OpenAI-Compatible (generic-chat-completion-api)',
            code: `{
  "customModels": [
    {
      "model": "wireseal/never-stop:zdr:redact",
      "id": "custom:wireseal",
      "displayName": "Wireseal Never-Stop (ZDR)",
      "baseUrl": "${SEO_API_URL}/v1",
      "apiKey": "\${WIRESEAL_API_KEY}",
      "provider": "generic-chat-completion-api",
      "maxOutputTokens": 8192,
      "noImageSupport": false
    }
  ]
}`,
          },
          {
            title: 'Anthropic Messages (/v1/messages)',
            code: `{
  "customModels": [
    {
      "model": "wireseal/auto-code:zdr:redact",
      "id": "custom:wireseal-anthropic",
      "displayName": "Wireseal Messages (ZDR)",
      "baseUrl": "${SEO_API_URL}",
      "apiKey": "\${WIRESEAL_API_KEY}",
      "provider": "anthropic",
      "maxOutputTokens": 8192
    }
  ]
}`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Restart Droid and switch with /model',
        description:
          'Export WIRESEAL_API_KEY if using ${WIRESEAL_API_KEY}, start droid in your project directory, and run /model to select Wireseal Never-Stop (ZDR).',
        codeTitle: 'Shell — start Factory Droid',
        code: `export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"
droid`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'openai/gpt-6-luna',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed repository privacy',
        detail:
          'With :zdr active, Factory Droid code reviews and patches only traverse ZDR-verified pools (HTTP 422 if none are live).',
      },
      {
        modifier: ':redact',
        title: 'In-RAM secret scrubbing on tool outputs',
        detail:
          'Combine :redact so environment secrets printed by test runners are masked before upstream egress.',
      },
      {
        modifier: ':compact',
        title: 'Compress long CI and build logs',
        detail:
          'Append :compact on large multi-file tasks to stay comfortably inside free upstream TPM caps.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Should I edit ~/.factory/settings.json or legacy config.json?',
        answer:
          'Edit ~/.factory/settings.json. Modern Factory Droid releases read customModels and environment variable expansion (${WIRESEAL_API_KEY}) from settings.json.',
      },
      {
        question: 'Does Wireseal charge any BYOK fee on top of Factory Droid?',
        answer:
          'No. Wireseal runs with 0% BYOK markup on your connected zero-card free pools and signs every completion with an Ed25519 receipt.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-lobechat-api',
    group: 'setup',
    shortTitle: 'LobeChat / LobeHub',
    categoryBadge: 'Chat Workspace',
    title: 'Free LobeChat API — LobeHub Custom Provider',
    metaDescription:
      'Connect LobeChat and LobeHub to recurring $0.00 AI pools via OPENAI_PROXY_URL or UI provider settings with 0% BYOK markup and Ed25519 receipts.',
    headline: 'Connect LobeChat and LobeHub to recurring $0.00 AI models',
    targetKeywords: [
      'free LobeChat API',
      'LobeHub OPENAI_PROXY_URL',
      'LobeChat custom OpenAI provider free',
      'LobeChat Wireseal setup',
    ],
    tldr:
      'Point LobeChat / LobeHub at https://api.wireseal.dev/v1 via Settings → Language Model → OpenAI (or + Add Custom Provider) or set OPENAI_PROXY_URL in Docker to unify recurring zero-card free pools with automatic failover at $0.00.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:redact',
    matrixAdvantage: 'One OPENAI_PROXY_URL unlocks all connected free pools + MCP',
    quickSpecs: [
      {
        label: 'API Proxy Address',
        value: `${SEO_API_URL}/v1`,
        detail: 'Include the /v1 suffix',
        mono: true,
      },
      {
        label: 'Docker Env Var',
        value: 'OPENAI_PROXY_URL',
        detail: 'Pairs with OPENAI_API_KEY & OPENAI_MODEL_LIST',
        mono: true,
      },
      {
        label: 'Recommended Slug',
        value: 'wireseal/never-stop:redact',
        detail: 'Cross-provider failover + secret shield',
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
        title: 'Create a scoped Wireseal key and connect free pools',
        description:
          'Sign in at /keys, link 1-Click OAuth providers (such as OpenRouter Free, Cloudflare Workers AI, or Kilo Gateway) plus zero-card BYOK pools (Groq, Google AI Studio, NVIDIA NIM), and mint a scoped wsl_live_ key.',
      },
      {
        stepNumber: 2,
        title: 'Configure LobeChat via UI or self-hosted Docker env',
        description:
          'In the LobeChat / LobeHub web UI, enable OpenAI (or click + Add Custom Provider → OpenAI format) and enter the proxy URL and key. For Docker deployments, pass OPENAI_PROXY_URL and OPENAI_MODEL_LIST.',
        codeBlocks: [
          {
            title: 'LobeChat / LobeHub UI Settings',
            code: `Settings → Language Model → OpenAI (or + Add Custom Provider)
API Proxy Address: ${SEO_API_URL}/v1
API Key:           wsl_live_YOUR_API_KEY
Custom Models:     wireseal/never-stop:redact, wireseal/never-stop:zdr, wireseal/fast:zdr`,
          },
          {
            title: 'Self-Hosted Docker (.env)',
            code: `OPENAI_PROXY_URL=${SEO_API_URL}/v1
OPENAI_API_KEY=wsl_live_YOUR_API_KEY
OPENAI_MODEL_LIST=+wireseal/never-stop:redact,+wireseal/never-stop:zdr,+wireseal/auto-code:zdr,+wireseal/fast:zdr`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Click Check Connectivity and optionally enable model fetch',
        description:
          'Use LobeChat’s Fetch Models / Check button to pull your live connected models from GET /v1/models and verify completions end to end.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'google/gemini-helium',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Dedicated Zero Data Retention preset',
        detail:
          'Add wireseal/never-stop:zdr to OPENAI_MODEL_LIST so team members can switch to fail-closed ZDR (HTTP 422 if unavailable) for sensitive chats.',
      },
      {
        modifier: ':online',
        title: 'Web-grounded chat preset',
        detail:
          'Add wireseal/never-stop:online when you want fresh citations inside LobeChat without paid search plugins.',
      },
      {
        modifier: ':redact',
        title: 'Mask PII & tokens before upstream delivery',
        detail:
          'Append :redact to default models or enable auto-redaction on your Scoped Virtual Key in /keys.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Does LobeChat require /v1 at the end of OPENAI_PROXY_URL?',
        answer:
          'Yes. Set OPENAI_PROXY_URL to https://api.wireseal.dev/v1 so LobeChat posts cleanly to /v1/chat/completions and discovers models via /v1/models.',
      },
      {
        question: 'Can LobeChat fetch only the models my Wireseal account has connected?',
        answer:
          'Yes. Authenticated GET /v1/models requests automatically filter to routes backed by your connected free pools so every listed model works on the first click.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-sillytavern-api',
    group: 'setup',
    shortTitle: 'SillyTavern',
    categoryBadge: 'Chat Frontend',
    title: 'Free SillyTavern API — Custom OpenAI Setup',
    metaDescription:
      'Run SillyTavern with recurring $0.00 models via Chat Completion Custom (OpenAI-compatible), automatic /v1/models discovery, and Never-Stop failover.',
    headline: 'Connect SillyTavern to recurring $0.00 models via Custom OpenAI',
    targetKeywords: [
      'free SillyTavern API',
      'SillyTavern Custom OpenAI-compatible',
      'SillyTavern free LLM no credit card',
      'SillyTavern Wireseal base URL',
    ],
    tldr:
      'In SillyTavern API Connections, pick Chat Completion → Custom (OpenAI-compatible), set Custom Endpoint to https://api.wireseal.dev/v1 (stopping at /v1), paste your wsl_live_ key, and click Connect to load your connected free models automatically.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop',
    matrixAdvantage: 'Auto-populates /v1/models + rotates around 429 cooldowns mid-session',
    quickSpecs: [
      {
        label: 'API Mode',
        value: 'Chat Completion',
        detail: 'Source: Custom (OpenAI-compatible)',
      },
      {
        label: 'Custom Endpoint',
        value: `${SEO_API_URL}/v1`,
        detail: 'Stop at /v1 — do not add /chat/completions',
        mono: true,
      },
      {
        label: 'Starter Model',
        value: 'wireseal/never-stop',
        detail: 'Or pin any high-context model ID',
        mono: true,
      },
      {
        label: 'Prompt Privacy',
        value: 'Opt-in ZDR',
        detail: 'Append :zdr to require a zero-retention route or receive HTTP 422',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect high-context zero-card pools at /keys',
        description:
          'Sign in at /keys and connect free pools with generous context windows (OpenRouter Free, Google AI Studio, NVIDIA NIM, Groq, Cloudflare Workers AI, or Munito), then create a wsl_live_ API key.',
      },
      {
        stepNumber: 2,
        title: 'Configure Custom (OpenAI-compatible) in API Connections',
        description:
          'Click the plug icon (API Connections) in SillyTavern’s top bar, choose Chat Completion and Custom (OpenAI-compatible), then enter the Base URL and key below.',
        codeTitle: 'SillyTavern API Connections',
        code: `API:                    Chat Completion
Chat Completion Source: Custom (OpenAI-compatible)
Custom Endpoint:        ${SEO_API_URL}/v1
Custom API Key:         wsl_live_YOUR_API_KEY
Model ID:               wireseal/never-stop`,
      },
      {
        stepNumber: 3,
        title: 'Click Connect and pick your model',
        description:
          'Clicking Connect queries GET /v1/models and fills the Available Models dropdown with every model ready on your connected pools. For a pinned model that never swaps mid-story, select a canonical ID (such as deepseek/deepseek-v4.1-flash-1214 or moonshotai/kimi-k3.1-pro) or append :never-stop for peer failover on 429s.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'moonshotai/kimi-k3.1-pro',
      'google/gemma-4-31b-it:free',
      'z-ai/glm-5.3:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Prevent upstream training on creative writing',
        detail:
          'Append :zdr (or toggle ZDR-Only on your Wireseal key) so SillyTavern chats only route to Zero Data Retention providers.',
      },
      {
        modifier: ':never-stop',
        title: 'Keep long sessions running through 429 bursts',
        detail:
          'Append :never-stop to a pinned model (e.g. deepseek/deepseek-v4.1-flash-1214:never-stop) to fail over across distinct free pools automatically.',
      },
      {
        modifier: ':compact',
        title: 'Trim oversized system context cleanly',
        detail:
          'Use :compact when lorebooks and long histories push against free-tier tokens-per-minute ceilings.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why did SillyTavern return HTTP 404 on my Custom Endpoint?',
        answer:
          'SillyTavern appends /chat/completions automatically. Make sure Custom Endpoint is set to https://api.wireseal.dev/v1 without /chat/completions at the end.',
      },
      {
        question: 'Will Wireseal silently downgrade my chosen model in SillyTavern?',
        answer:
          'Never on pinned model IDs. Wireseal enforces Zero-Silent-Fallback and signs every response with an Ed25519 receipt recording the exact modelServed and upstreamProvider.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-anythingllm-api',
    group: 'setup',
    shortTitle: 'AnythingLLM RAG',
    categoryBadge: 'Desktop & Docker RAG',
    title: 'Free AnythingLLM API — Desktop & Docker RAG',
    metaDescription:
      'Configure AnythingLLM Desktop and Docker RAG with Generic OpenAI on Wireseal for $0.00 chat models, free /v1/embeddings, and fail-closed :zdr.',
    headline: 'Run AnythingLLM Desktop and Docker RAG on $0.00 Wireseal pools',
    targetKeywords: [
      'free AnythingLLM API',
      'AnythingLLM Generic OpenAI base path',
      'AnythingLLM Docker LLM_PROVIDER generic-openai',
      'AnythingLLM free embeddings API',
    ],
    tldr:
      'Select Generic OpenAI in AnythingLLM Desktop or set LLM_PROVIDER=generic-openai and GENERIC_OPEN_AI_BASE_PATH=https://api.wireseal.dev/v1 in Docker. Route both chat completions and workspace embeddings (wireseal/embed) through Wireseal at $0.00 with fail-closed :zdr.',
    matrixEndpoint: `${SEO_API_URL}/v1 (+ /v1/embeddings)`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Chat + /v1/embeddings + fail-closed :zdr for private RAG docs',
    quickSpecs: [
      {
        label: 'LLM Provider',
        value: 'Generic OpenAI',
        detail: 'Docker: LLM_PROVIDER=generic-openai',
        mono: true,
      },
      {
        label: 'Base Path',
        value: `${SEO_API_URL}/v1`,
        detail: 'Must end with /v1',
        mono: true,
      },
      {
        label: 'Chat Model Pref',
        value: 'wireseal/never-stop:zdr:redact',
        detail: 'Context window: 128000',
        mono: true,
      },
      {
        label: 'Free Embeddings',
        value: 'wireseal/embed',
        detail: 'Via POST /v1/embeddings',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Connect ZDR chat and embedding pools at /keys',
        description:
          'Use /models to choose a model with a ZDR route, then connect a matching provider in /keys. Mint a scoped key for your AnythingLLM workspace with ZDR-Only enabled.',
      },
      {
        stepNumber: 2,
        title: 'Configure AnythingLLM Desktop or Docker',
        description:
          'Use Generic OpenAI for both the chat LLM and optional workspace embeddings. Always include /v1 in GENERIC_OPEN_AI_BASE_PATH and set GENERIC_OPEN_AI_MODEL_TOKEN_LIMIT so AnythingLLM does not clamp context to 4096 tokens.',
        codeBlocks: [
          {
            title: 'AnythingLLM Desktop UI',
            code: `Settings → LLM Preference → Generic OpenAI
Base URL:              ${SEO_API_URL}/v1
API Key:               wsl_live_YOUR_API_KEY
Chat Model Name:       wireseal/never-stop:zdr:redact
Token Context Window:  128000
Max Tokens:            4096

# Optional — Settings → Embedder Preference → Generic OpenAI:
# Base URL: ${SEO_API_URL}/v1 · Model: wireseal/embed`,
          },
          {
            title: 'Docker Compose (docker-compose.yml)',
            code: `services:
  anythingllm:
    image: mintplexlabs/anythingllm:latest
    ports:
      - "3001:3001"
    cap_add:
      - SYS_ADMIN
    environment:
      - STORAGE_DIR=/app/server/storage
      - LLM_PROVIDER=generic-openai
      - GENERIC_OPEN_AI_BASE_PATH=${SEO_API_URL}/v1
      - GENERIC_OPEN_AI_API_KEY=\${WIRESEAL_API_KEY}
      - GENERIC_OPEN_AI_MODEL_PREF=wireseal/never-stop:zdr:redact
      - GENERIC_OPEN_AI_MODEL_TOKEN_LIMIT=128000
      - GENERIC_OPEN_AI_MAX_TOKENS=4096
      - EMBEDDING_ENGINE=generic-openai
      - EMBEDDING_BASE_PATH=${SEO_API_URL}/v1
      - EMBEDDING_MODEL_PREF=wireseal/embed
      - EMBEDDING_MODEL_MAX_CHUNK_LENGTH=8192
    volumes:
      - anythingllm-storage:/app/server/storage`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Upload a test document and confirm ZDR routing',
        description:
          'Embed a sample PDF or Markdown note in a workspace and ask a question. Because :zdr:redact is set on the model slug, private document chunks fail closed with HTTP 422 if zero ZDR pools are reachable.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'z-ai/glm-5.3:free',
      'google/gemma-4-31b-it:free',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Keep internal RAG documents off training pools',
        detail:
          'Always use :zdr (or a ZDR-Only Scoped Virtual Key) when querying private PDFs, wikis, or source code in AnythingLLM.',
      },
      {
        modifier: ':redact',
        title: 'Scrub PII inside retrieved RAG chunks',
        detail:
          'RAG snippets frequently contain emails, account numbers, or API keys. :redact scrubs them in edge RAM before upstream inference and restores them in the reply.',
      },
      {
        modifier: ':compact',
        title: 'Fit more retrieved chunks into free TPM limits',
        detail:
          'Add :compact when retrieving many workspace chunks per turn to avoid upstream token-rate 429s.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why did AnythingLLM truncate my RAG context to 4096 tokens?',
        answer:
          'AnythingLLM’s Generic OpenAI provider defaults GENERIC_OPEN_AI_MODEL_TOKEN_LIMIT to 4096 unless set explicitly. Set it to 128000 (or your pinned model’s context length) in UI settings or Docker env.',
      },
      {
        question: 'Can AnythingLLM use Wireseal for both chat and vector embeddings?',
        answer:
          'Yes. Point Embedder Preference → Generic OpenAI at https://api.wireseal.dev/v1 with model wireseal/embed to route POST /v1/embeddings across your free embedding pools.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-mastra-api',
    group: 'setup',
    shortTitle: 'Mastra TypeScript',
    categoryBadge: 'Agent Framework',
    title: 'Free Mastra API — TypeScript Agent Setup',
    metaDescription:
      'Connect Mastra TypeScript agents to Wireseal using custom OpenAI-compatible url routing, @wireseal/ai-sdk-provider, :never-stop failover, and :zdr.',
    headline: 'Build Mastra TypeScript agents on recurring $0.00 Wireseal pools',
    targetKeywords: [
      'free Mastra AI API',
      'Mastra custom OpenAI compatible provider',
      'Mastra Agent baseURL Wireseal',
      'Mastra TypeScript free LLM',
    ],
    tldr:
      'Pass a custom OpenAI-compatible model config ({ providerId: "wireseal", modelId, url: "https://api.wireseal.dev/v1", apiKey }) or @wireseal/ai-sdk-provider directly into Mastra’s Agent constructor for $0.00 recurring routing, Never-Stop failover, and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Native Mastra custom url config or @wireseal/ai-sdk-provider',
    quickSpecs: [
      {
        label: 'Package',
        value: '@mastra/core',
        detail: 'Optional: @wireseal/ai-sdk-provider',
        mono: true,
      },
      {
        label: 'Gateway URL',
        value: `${SEO_API_URL}/v1`,
        detail: 'Pass explicitly in model.url',
        mono: true,
      },
      {
        label: 'Recommended Slug',
        value: 'wireseal/never-stop:zdr:redact',
        detail: 'Automatic cross-provider failover',
        mono: true,
      },
      {
        label: 'Cost & Markup',
        value: '$0.00 · 0% BYOK',
        detail: 'Ed25519 signed receipts',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Install Mastra and export WIRESEAL_API_KEY',
        description:
          'Install @mastra/core (and optionally @wireseal/ai-sdk-provider if you want typed Wireseal providerMetadata including receiptId and servedProvider).',
        codeTitle: 'Shell — install dependencies',
        code: `npm install @mastra/core
# Optional for typed Wireseal receipt metadata:
npm install @wireseal/ai-sdk-provider
export WIRESEAL_API_KEY="wsl_live_YOUR_API_KEY"`,
      },
      {
        stepNumber: 2,
        title: 'Wire a Mastra Agent to Wireseal',
        description:
          'Mastra does not auto-read environment variables for raw custom url configs, so pass apiKey explicitly from process.env.WIRESEAL_API_KEY. Or pass a @wireseal/ai-sdk-provider model instance directly.',
        codeBlocks: [
          {
            title: 'Mastra Custom URL Config',
            code: `import { Agent } from "@mastra/core/agent";

export const triageAgent = new Agent({
  id: "wireseal-triage",
  name: "Wireseal Triage Agent",
  instructions: "Classify incoming issues and output concise JSON.",
  model: {
    providerId: "wireseal",
    modelId: "wireseal/never-stop:zdr:redact",
    url: "${SEO_API_URL}/v1",
    apiKey: process.env.WIRESEAL_API_KEY,
  },
});

const res = await triageAgent.generate("Summarize why Ed25519 receipts prevent silent swaps.");
console.log(res.text);`,
          },
          {
            title: 'With @wireseal/ai-sdk-provider',
            code: `import { Agent } from "@mastra/core/agent";
import { createWiresealProvider } from "@wireseal/ai-sdk-provider";

const wireseal = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  baseURL: "${SEO_API_URL}/v1",
  defaultModifiers: { neverStop: true, zdr: true, redact: true, compact: true },
});

export const triageAgent = new Agent({
  id: "wireseal-triage",
  name: "Wireseal Triage Agent",
  instructions: "Inspect diffs and propose safe patches.",
  model: wireseal("deepseek/deepseek-v4.1-flash-1214"),
});`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Add Wireseal MCP tools to Mastra workflows (optional)',
        description:
          'Connect https://api.wireseal.dev/mcp as a Streamable HTTP MCP server to let Mastra agents check live pool health, run OCR/embeddings, or verify receipts inline.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
      'openai/gpt-6-luna',
    ],
    safetyTips: [
      {
        modifier: ':compact',
        title: 'Prevent multi-step workflow token bloat',
        detail:
          'Mastra agent loops accumulate tool results rapidly. Enabling :compact shrinks redundant tool outputs before hitting upstream TPM limits.',
      },
      {
        modifier: ':cache',
        title: 'Zero-cost edge response caching for evals',
        detail:
          'Add :cache during Mastra eval runs to serve deterministic repeated prompts from Cloudflare edge cache without burning free-tier quota.',
      },
      {
        modifier: ':zdr',
        title: 'Fail-closed privacy in production workflows',
        detail:
          'Require :zdr on agents handling user data so Wireseal returns HTTP 422 rather than falling back to non-ZDR pools.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why pass providerId and modelId separately in Mastra’s custom model object?',
        answer:
          'Wireseal model IDs already include a slash (such as deepseek/deepseek-v4.1-flash-1214 or wireseal/never-stop). Setting providerId and modelId explicitly guarantees Mastra sends the exact canonical model slug to Wireseal.',
      },
      {
        question: 'Can I attach Wireseal’s calibrated /v1/decisions or embeddings inside a Mastra tool?',
        answer:
          'Yes. Use @wireseal/sdk inside any Mastra createTool() execute handler for calibrated decisions, OCR, reranking, or embeddings with Ed25519 receipts.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'free-openai-claude-agent-sdk-api',
    group: 'setup',
    shortTitle: 'OpenAI & Claude Agent SDKs',
    categoryBadge: 'Agent SDKs',
    title: 'Free OpenAI & Claude Agent SDK API Setup',
    metaDescription:
      'Run OpenAI Agents SDK (/v1/responses), Claude Agent SDK (/v1/messages), Agno, CrewAI, and Strands on Wireseal at $0.00 with :redact and :zdr.',
    headline: 'Run OpenAI Agents SDK, Claude Agent SDK, Agno, CrewAI & Strands Free',
    targetKeywords: [
      'free OpenAI Agents SDK API',
      'free Claude Agent SDK API',
      'OpenAIResponsesModel custom base_url',
      'Agno CrewAI Strands free LLM API',
    ],
    tldr:
      'Wireseal natively serves both POST /v1/responses (for OpenAI Agents SDK) and POST /v1/messages (for Claude Agent SDK) alongside /v1/chat/completions (for Agno, CrewAI, and AWS Strands) on your recurring $0.00 zero-card pools with 0% BYOK markup and Ed25519 receipts.',
    matrixEndpoint: `${SEO_API_URL}/v1/responses + /v1/messages`,
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Native /v1/responses & /v1/messages plus multi-framework snippets',
    quickSpecs: [
      {
        label: 'OpenAI Agents SDK',
        value: `${SEO_API_URL}/v1`,
        detail: 'Native POST /v1/responses support',
        mono: true,
      },
      {
        label: 'Claude Agent SDK',
        value: SEO_API_URL,
        detail: 'Native POST /v1/messages (omit /v1)',
        mono: true,
      },
      {
        label: 'Python Frameworks',
        value: 'Agno · CrewAI · Strands',
        detail: 'Drop-in OpenAI-compatible /v1',
      },
      {
        label: 'Receipt Proofs',
        value: 'Ed25519 + Merkle',
        detail: 'Zero-Silent-Fallback · 0% BYOK markup',
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Create a scoped Wireseal key and connect zero-card pools',
        description:
          'Open /keys, link at least two independent zero-card free pools (1-Click OAuth or BYOK), mint a scoped wsl_live_ key, and export it as WIRESEAL_API_KEY.',
      },
      {
        stepNumber: 2,
        title: 'Connect OpenAI Agents SDK (/v1/responses) or Claude Agent SDK (/v1/messages)',
        description:
          'For OpenAI Agents SDK, disable OpenAI tracing and pass a custom AsyncOpenAI client into OpenAIResponsesModel. For Claude Agent SDK, set ANTHROPIC_BASE_URL to https://api.wireseal.dev (without /v1) and pass ANTHROPIC_AUTH_TOKEN while preserving process.env.',
        codeBlocks: [
          {
            title: 'OpenAI Agents SDK (Python · /v1/responses)',
            code: `import asyncio, os
from openai import AsyncOpenAI
from agents import Agent, Runner, set_tracing_disabled
from agents.models.openai_responses import OpenAIResponsesModel

set_tracing_disabled(disabled=True)

client = AsyncOpenAI(
    base_url="${SEO_API_URL}/v1",
    api_key=os.environ["WIRESEAL_API_KEY"],
)

agent = Agent(
    name="Wireseal Researcher",
    instructions="Answer clearly and concisely.",
    model=OpenAIResponsesModel(
        model="wireseal/never-stop:zdr:redact",
        openai_client=client,
    ),
)

async def main():
    result = await Runner.run(agent, "Explain RFC 6962 Merkle consistency proofs in 3 bullets.")
    print(result.final_output)

asyncio.run(main())`,
          },
          {
            title: 'Claude Agent SDK (TypeScript · /v1/messages)',
            code: `import { query } from "@anthropic-ai/claude-agent-sdk";

// Do NOT append /v1 to ANTHROPIC_BASE_URL — the SDK appends /v1/messages.
for await (const message of query({
  prompt: "Audit src/ for missing error handling and summarize findings.",
  options: {
    model: "wireseal/auto-code:zdr:redact",
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: "${SEO_API_URL}",
      ANTHROPIC_AUTH_TOKEN: process.env.WIRESEAL_API_KEY!,
    },
  },
})) {
  console.log(message);
}`,
          },
          {
            title: 'Claude Agent SDK (Python · /v1/messages)',
            code: `import asyncio, os
from claude_agent_sdk import query, ClaudeAgentOptions

async def main():
    options = ClaudeAgentOptions(
        model="wireseal/auto-code:zdr:redact",
        env={
            "ANTHROPIC_BASE_URL": "${SEO_API_URL}",
            "ANTHROPIC_AUTH_TOKEN": os.environ["WIRESEAL_API_KEY"],
        },
        max_turns=8,
    )
    async for message in query(prompt="List untested edge cases in this repo.", options=options):
        print(message)

asyncio.run(main())`,
          },
        ],
      },
      {
        stepNumber: 3,
        title: 'Quick tabs for Agno, CrewAI, and AWS Strands Agents',
        description:
          'All three Python agent frameworks connect directly to https://api.wireseal.dev/v1 with your WIRESEAL_API_KEY and full support for :never-stop, :zdr, :redact, and :compact.',
        codeBlocks: [
          {
            title: 'Agno (OpenAIChat)',
            code: `import os
from agno.agent import Agent
from agno.models.openai import OpenAIChat

agent = Agent(
    model=OpenAIChat(
        id="wireseal/never-stop:zdr:redact",
        base_url="${SEO_API_URL}/v1",
        api_key=os.environ["WIRESEAL_API_KEY"],
    ),
    markdown=True,
)
agent.print_response("Compare Ed25519 signatures and HMACs in 2 sentences.")`,
          },
          {
            title: 'CrewAI (LLM)',
            code: `import os
from crewai import Agent, LLM

wireseal_llm = LLM(
    model="openai/wireseal/never-stop:zdr:redact",
    base_url="${SEO_API_URL}/v1",
    api_key=os.environ["WIRESEAL_API_KEY"],
)

analyst = Agent(
    role="Security Auditor",
    goal="Review diffs for secret leaks and unsafe redirects.",
    backstory="Focuses on verifiable runtime invariants.",
    llm=wireseal_llm,
)`,
          },
          {
            title: 'AWS Strands Agents (OpenAIModel)',
            code: `import os
from strands import Agent
from strands.models.openai import OpenAIModel

model = OpenAIModel(
    model_id="wireseal/never-stop:zdr:redact",
    client_args={
        "base_url": "${SEO_API_URL}/v1",
        "api_key": os.environ["WIRESEAL_API_KEY"],
    },
)

agent = Agent(model=model)
print(agent("Draft a minimal TypeScript retry helper with exponential backoff."))`,
          },
        ],
      },
      {
        stepNumber: 4,
        title: 'Harden autonomous loops with :compact and receipt auditing',
        description:
          'Append :compact on multi-turn tool agents to keep long tool histories inside free upstream TPM limits, and pass X-Wireseal-Persist-Receipt: true when you need offline Ed25519 + RFC 6962 audit trails.',
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'openai/gpt-6-luna',
      'deepseek/deepseek-v4.1-flash-1214',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'z-ai/glm-5.3:free',
    ],
    safetyTips: [
      {
        modifier: ':redact',
        title: 'Protect environment tokens in agent tool calls',
        detail:
          'Autonomous agents inspect local files and logs. :redact masks secrets in RAM before upstream egress and restores them cleanly.',
      },
      {
        modifier: ':zdr',
        title: 'Fail-closed privacy across every SDK hop',
        detail:
          'Guarantees multi-agent handoffs never spill private prompts onto training free tiers (HTTP 422 if no ZDR route is live).',
      },
      {
        modifier: ':never-stop',
        title: 'Prevent mid-run crashes on upstream 429s',
        detail:
          'Rotates across distinct connected free pools automatically before failing a multi-step agent turn.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why call set_tracing_disabled(True) with the OpenAI Agents SDK?',
        answer:
          'OpenAI Agents SDK tries to export traces to OpenAI’s hosted tracing API using OPENAI_API_KEY by default. Disabling built-in tracing prevents 401 warnings when authenticating solely with WIRESEAL_API_KEY.',
      },
      {
        question: 'Why does CrewAI require the openai/ prefix before Wireseal model IDs?',
        answer:
          'CrewAI delegates custom endpoints through LiteLLM, which uses the leading openai/ prefix to route requests to base_url (https://api.wireseal.dev/v1) rather than looking up a direct vendor adapter.',
      },
      {
        question: 'Do OpenAI Agents SDK and Claude Agent SDK both emit Ed25519 receipts on Wireseal?',
        answer:
          'For non-streaming requests on these endpoints, request persistence with X-Wireseal-Persist-Receipt: true. Look up the returned X-Wireseal-Receipt-Id with npx wireseal-verify receipt "$RECEIPT_ID" to check the published record.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'deploy-on-railway',
    group: 'setup',
    shortTitle: 'Deploy on Railway & Render',
    categoryBadge: 'Self-Hosting',
    title: 'Self-Host Wireseal on Railway, Render & Docker',
    metaDescription:
      'Deploy the Wireseal gateway with 1 click on Railway or Render, or run ghcr.io/arshiaxbt/wireseal:latest in Docker with health checks and auth.',
    headline: 'Self-Host Wireseal Gateway in 1 Click (Railway, Render & Docker)',
    targetKeywords: [
      'deploy Wireseal on Railway',
      'deploy Wireseal on Render',
      'self-host AI gateway Docker',
      'ghcr.io/arshiaxbt/wireseal',
    ],
    tldr:
      'Run the standalone AGPL-3.0 Wireseal AI Gateway on your own infrastructure using the pre-built non-root container image (ghcr.io/arshiaxbt/wireseal:latest). Launch in 1 click on Railway (https://railway.com/deploy/xEMd_h) or Render (https://render.com/deploy?repo=https://github.com/arshiaxbt/wireseal via render.yaml), or run locally with Docker on port 8787.',
    matrixEndpoint: 'http://127.0.0.1:8787/v1',
    matrixSlug: 'wireseal/never-stop:zdr:redact',
    matrixAdvantage: 'Non-root GHCR image · /health + /ready probes · Bearer auth',
    quickSpecs: [
      {
        label: 'Container image',
        value: 'ghcr.io/arshiaxbt/wireseal:latest',
        detail: 'Node 22 Alpine, non-root runner',
        mono: true,
      },
      {
        label: 'Gateway auth',
        value: 'WIRESEAL_SELFHOST_API_KEY',
        detail: 'Min 16 chars (auto-generated on Render)',
        mono: true,
      },
      {
        label: 'Health probes',
        value: '/health · /ready',
        detail: 'Liveness (/health) & signing readiness (/ready)',
        mono: true,
      },
      {
        label: 'Default port',
        value: '8080 (Cloud) / 8787 (Docker)',
        detail: 'Keep HOST=:: on Railway Private Networking',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Deploy in 1 click on Railway',
        description:
          'Open the live Wireseal Railway template at https://railway.com/deploy/xEMd_h. Keep HOST=:: for Railway Private Networking, target the injected PORT (typically 8080), and set WIRESEAL_SELFHOST_API_KEY to a strong random secret (>= 16 characters). Railway automatically builds and monitors the container.',
      },
      {
        stepNumber: 2,
        title: 'Deploy in 1 click on Render (Blueprint)',
        description:
          'Open https://render.com/deploy?repo=https://github.com/arshiaxbt/wireseal. Render reads render.yaml at the repository root, deploys the pre-built ghcr.io/arshiaxbt/wireseal:latest image on the free web plan with PORT=8080, HOST=0.0.0.0, RECEIPT_STORE_DRIVER=memory, healthCheckPath: /health, and auto-generates WIRESEAL_SELFHOST_API_KEY.',
        codeTitle: 'render.yaml',
        code: `services:
  - type: web
    name: wireseal-gateway
    runtime: image
    plan: free
    image:
      url: ghcr.io/arshiaxbt/wireseal:latest
    healthCheckPath: /health
    envVars:
      - key: HOST
        value: "0.0.0.0"
      - key: PORT
        value: "8080"
      - key: RECEIPT_STORE_DRIVER
        value: memory
      - key: WIRESEAL_SELFHOST_API_KEY
        generateValue: true`,
      },
      {
        stepNumber: 3,
        title: 'Run locally with Docker (GHCR)',
        description:
          'Generate a secret once, store it in your secret manager, and bind the container strictly to loopback (127.0.0.1:8787).',
        codeTitle: 'Docker quickstart',
        code: `export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"
docker run -d --name wireseal -p 127.0.0.1:8787:8787 \\
  -e WIRESEAL_SELFHOST_API_KEY ghcr.io/arshiaxbt/wireseal:latest`,
      },
      {
        stepNumber: 4,
        title: 'Verify liveness, signing readiness & authentication',
        description:
          'Check /health for liveness, /ready for Ed25519 signing readiness, and pass WIRESEAL_SELFHOST_API_KEY as a Bearer token (or x-api-key) on /v1/* requests. Pass upstream provider credentials separately via X-Provider-Key.',
        codeTitle: 'Health & JWKS smoke check',
        code: `curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/ready
curl -fsS -H "Authorization: Bearer $WIRESEAL_SELFHOST_API_KEY" \\
  http://127.0.0.1:8787/v1/jwks`,
      },
    ] satisfies readonly GuideStep[],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail-closed ZDR on self-hosted egress',
        detail:
          'Appending :zdr returns HTTP 422 instead of spilling private payloads to non-ZDR upstreams even on a self-hosted instance.',
      },
      {
        modifier: ':redact',
        title: 'In-RAM secret scrubbing before upstream calls',
        detail:
          'Masks API keys, JWTs, and DB URLs before sending prompts out from your Railway, Render, or Docker host.',
      },
      {
        modifier: 'X-Provider-Key',
        title: 'Separate gateway auth from upstream keys',
        detail:
          'Keep WIRESEAL_SELFHOST_API_KEY solely for gateway access control and supply your upstream BYOK key per request via X-Provider-Key.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Which port should Railway and Render target?',
        answer:
          'Both Railway and Render inject PORT (commonly 8080). Keep HOST=:: on Railway for Private Networking compatibility, and use PORT=8080 with HOST=0.0.0.0 on Render (configured in render.yaml). Local Docker defaults to 8787.',
      },
      {
        question: 'What is the difference between /health and /ready?',
        answer:
          '/health verifies the HTTP server process is alive (configured as healthCheckPath in render.yaml). /ready confirms Ed25519 receipt signing is initialized and ready to serve traffic.',
      },
      {
        question: 'Can I configure persistent receipts on a self-hosted instance?',
        answer:
          'Yes. The standalone image defaults to RECEIPT_STORE_DRIVER=memory for zero-dependency startup; full Cloudflare Workers + D1 + Neon Postgres deployment instructions are documented in docs/SELF_HOSTING.md in the Wireseal GitHub repository.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'claude-code-gateway',
    group: 'setup',
    shortTitle: 'Claude Code Gateway',
    categoryBadge: 'Anthropic Messages',
    title: 'Claude Code Gateway: ANTHROPIC_BASE_URL Setup',
    metaDescription:
      'Configure ANTHROPIC_BASE_URL, unset ANTHROPIC_API_KEY and check Messages compatibility offline. Optionally verify a live Wireseal receipt.',
    headline: 'Configure Claude Code with a verified Anthropic Messages gateway',
    targetKeywords: [
      'anthropic_base_url anthropic_api_key',
      'Claude Code custom gateway',
      'wireseal doctor claude-code',
      'Anthropic Messages gateway discovery',
    ],
    tldr: `Set ANTHROPIC_BASE_URL to ${SEO_API_URL} and ANTHROPIC_AUTH_TOKEN to your Wireseal key, and unset ANTHROPIC_API_KEY so Claude Code does not send conflicting auth headers. Run wireseal doctor --client claude-code --report for a local compatibility check. Add --live to test /v1/messages and verify a receipt.`,
    matrixEndpoint: `${SEO_API_URL}/v1/messages`,
    matrixSlug: 'wireseal/auto-code:redact:zdr',
    matrixAdvantage: 'Messages protocol checks, no-redirect discovery, and ZDR enforcement',
    quickSpecs: [
      {
        label: 'ANTHROPIC_BASE_URL',
        value: SEO_API_URL,
        detail: 'Claude Code appends /v1/messages automatically',
        mono: true,
      },
      {
        label: 'ANTHROPIC_AUTH_TOKEN',
        value: '$WIRESEAL_API_KEY',
        detail: 'Unset ANTHROPIC_API_KEY to prevent header conflicts',
        mono: true,
      },
      {
        label: 'Discovery policy',
        value: 'No redirects',
        detail: 'Live diagnostics reject redirects when reading gateway metadata',
        mono: true,
      },
      {
        label: 'Diagnostic CLI',
        value: 'doctor --client claude-code --report',
        detail: 'Share the JSON report without prompts, keys, URLs or response headers',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Export ANTHROPIC_BASE_URL and unset ANTHROPIC_API_KEY',
        description:
          'When both ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are set, Claude Code can send competing credentials or fall back to direct Anthropic auth. Clear ANTHROPIC_API_KEY in the shell that runs Claude Code and pass your scoped Wireseal key via ANTHROPIC_AUTH_TOKEN.',
        codeTitle: 'Shell environment',
        code: `unset ANTHROPIC_API_KEY
export ANTHROPIC_BASE_URL="${SEO_API_URL}"
export ANTHROPIC_AUTH_TOKEN="$WIRESEAL_API_KEY"
export ANTHROPIC_MODEL="wireseal/auto-code:redact:zdr"`,
      },
      {
        stepNumber: 2,
        title: 'Use the gateway origin directly',
        description:
          'Live diagnostics reject HTTP 3xx redirects on gateway metadata probes. Point ANTHROPIC_BASE_URL directly at the canonical HTTPS origin with no trailing /v1 or /v1/messages suffix.',
        codeTitle: 'Probe /v1/messages directly',
        code: `curl -iS --max-time 3 ${SEO_API_URL}/v1/messages \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/auto-code:redact:zdr",
    "max_tokens": 32,
    "messages": [{"role":"user","content":"Reply with OK."}]
  }'`,
      },
      {
        stepNumber: 3,
        title: 'Run wireseal doctor --client claude-code',
        description:
          'Start with the local Messages request fixture. For a live check, append --live to authorize discovery and two strict-ZDR probes with your key. Check live.completion and live.streaming independently. A zdr_refused result means the gateway declined the request. Look for verified in verification.receipt to confirm the signed non-streaming exchange.',
        codeTitle: 'Client diagnostic',
        code: `npx wireseal-verify doctor --client claude-code --report`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'z-ai/glm-5.3:free',
      'qwen/qwen3.8-27b',
    ],
    safetyTips: [
      {
        modifier: ':zdr',
        title: 'Fail closed on private codebases',
        detail:
          'Using :zdr returns HTTP 422 rather than routing a private repository to a non-ZDR provider. Connect at least one ZDR route in /keys first.',
      },
      {
        modifier: ':redact',
        title: 'Strip local secrets before egress',
        detail:
          'Combining :redact with :zdr masks API keys, database URLs, and tokens in RAM before calling upstream providers.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why must I unset ANTHROPIC_API_KEY when setting ANTHROPIC_BASE_URL?',
        answer:
          'Keeping ANTHROPIC_API_KEY set alongside ANTHROPIC_AUTH_TOKEN can cause auth header ambiguity or route requests against the wrong credential. Unsetting ANTHROPIC_API_KEY ensures every request uses your scoped Wireseal token.',
      },
      {
        question: 'Should ANTHROPIC_BASE_URL include /v1 or /v1/messages?',
        answer:
          'No. Set ANTHROPIC_BASE_URL to https://api.wireseal.dev only. Claude Code appends /v1/messages automatically, so adding /v1 results in a 404 path mismatch.',
      },
      {
        question: 'What does wireseal doctor --client claude-code check?',
        answer:
          'The local check validates a Messages request fixture. With --live, doctor probes discovery, a completion and a stream. It checks the receipt signature, route and request and response hashes when a receipt is available. The MCP transport note describes setup options only.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'litellm-to-wireseal',
    group: 'setup',
    shortTitle: 'LiteLLM to Wireseal',
    categoryBadge: 'Migration',
    title: 'Migrate from LiteLLM to Wireseal',
    metaDescription:
      'Switch LiteLLM YAML, JSON, and env configs to Wireseal with npx @wireseal/cli migrate --from litellm, dry-run diffs, backups, and secret redaction.',
    headline: 'Reversible migration from LiteLLM configs to Wireseal',
    targetKeywords: [
      'migrate from LiteLLM',
      'litellm to wireseal',
      'wireseal migrate --from litellm',
      'LiteLLM alternative zero card',
    ],
    tldr: `Preview changes across YAML, JSON, and .env files with npx @wireseal/cli migrate --from litellm --dry-run. When you pass --apply, the CLI backs up every modified file, keeps raw secret values redacted from output, and switches endpoints to ${SEO_API_URL}/v1 with optional :zdr and :redact modifiers.`,
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'openai/wireseal/never-stop:redact:zdr',
    matrixAdvantage: 'Dry-run diff, automatic backups, and redacted migration reports',
    quickSpecs: [
      {
        label: 'Preview flag',
        value: '--dry-run',
        detail: 'Read-only scan across YAML, JSON, and .env files',
        mono: true,
      },
      {
        label: 'Apply flag',
        value: '--apply + backup',
        detail: 'Writes updates with automatic per-file backups',
        mono: true,
      },
      {
        label: 'Target Base URL',
        value: 'api.wireseal.dev/v1',
        detail: 'Drop-in OpenAI-compatible gateway endpoint',
        mono: true,
      },
      {
        label: 'Secret handling',
        value: 'Values redacted',
        detail: 'Only env var refs ($VAR, os.environ/VAR) print in diffs',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Preview the LiteLLM diff with --dry-run',
        description:
          'Run the migrator in read-only mode first. It scans up to 6 directories deep, skips symlinks and large files, ignores node_modules and .git, and masks raw tokens so stdout and --json output never print your keys.',
        codeTitle: 'Dry-run preview',
        code: `npx @wireseal/cli migrate --from litellm --dry-run --zdr --redact`,
      },
      {
        stepNumber: 2,
        title: 'Compare the reversible config diff',
        description:
          'For LiteLLM YAML configs, the migrator rewrites upstream base URLs to https://api.wireseal.dev/v1 and maps the target model to openai/wireseal/never-stop (adding :redact and :zdr when passed). Existing BYOK keys stay untouched on disk.',
        codeTitle: 'Example litellm_config.yaml diff',
        code: `# Before
- api_base: http://localhost:4000/v1
- model: openai/gpt-4o-mini
  api_key: os.environ/LITELLM_MASTER_KEY

# After
+ api_base: ${SEO_API_URL}/v1
+ model: openai/wireseal/never-stop:redact:zdr
  api_key: os.environ/WIRESEAL_API_KEY`,
      },
      {
        stepNumber: 3,
        title: 'Apply with automatic backups and verify',
        description:
          'Once the diff looks right, rerun with --apply. The CLI stores a backup copy of every original file and prints its exact path so you can revert cleanly at any time. Confirm live routing with a single curl check.',
        codeTitle: 'Apply and verify',
        code: `npx @wireseal/cli migrate --from litellm --apply --zdr --redact

curl -iS ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:redact:zdr",
    "messages": [{"role":"user","content":"Reply with OK."}],
    "max_tokens": 32
  }'`,
      },
    ],
    recommendedModelIds: [
      'deepseek/deepseek-v4.1-flash-1214',
      'qwen/qwen3.8-27b',
      'z-ai/glm-5.3:free',
    ],
    safetyTips: [
      {
        modifier: '--dry-run',
        title: 'Never combine --dry-run and --apply',
        detail:
          'The CLI rejects combining both flags so previews cannot write files accidentally. Review the dry-run summary and backup path first.',
      },
      {
        modifier: ':zdr',
        title: 'Keep privacy guarantees strict',
        detail:
          'Passing --zdr appends :zdr to the migrated model slug so private traffic fails closed with HTTP 422 instead of spilling to non-ZDR pools.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Can I roll back after running --apply?',
        answer:
          'Yes. Before modifying any file, migrate creates a backup copy and prints its exact path in the summary so you can restore the original LiteLLM configuration immediately.',
      },
      {
        question: 'Does migrate print or upload my existing API keys?',
        answer:
          'No. The migrator runs locally on your machine, leaves existing BYOK keys untouched on disk, and redacts raw key values from both terminal output and --json reports.',
      },
      {
        question: 'How does Wireseal differ from self-hosting LiteLLM?',
        answer:
          'LiteLLM requires you to operate your own proxy server and bring paid or free keys. Wireseal offers a hosted zero-card gateway with 0% BYOK markup, built-in Ed25519 receipts, fail-closed :zdr routing, and an AGPL-3.0 self-hostable Docker image if you still want your own node.',
      },
    ] satisfies readonly SeoFaqItem[],
  },
  {
    slug: 'helicone-to-wireseal',
    group: 'setup',
    shortTitle: 'Helicone to Wireseal',
    categoryBadge: 'Migration',
    title: 'Migrate from Helicone to Wireseal',
    metaDescription:
      'Replace oai.helicone.ai and Helicone-Auth with api.wireseal.dev/v1, 0% BYOK markup, fail-closed :zdr routing, and Ed25519 receipts without prompt logs.',
    headline: 'Switch from Helicone proxy headers to Wireseal in minutes',
    targetKeywords: [
      'helicone alternative',
      'helicone to wireseal',
      'replace oai.helicone.ai',
      'open source AI gateway no prompt logging',
    ],
    tldr: `Swap Helicone’s proxy URL (oai.helicone.ai/v1 or gateway.helicone.ai) and Helicone-Auth header for ${SEO_API_URL}/v1 and Authorization: Bearer $WIRESEAL_API_KEY — or bootstrap client configs with npx @wireseal/cli init --zdr. Wireseal keeps 0% BYOK markup, verifies routing with Ed25519 receipts without logging prompts, and fails closed on :zdr.`,
    matrixEndpoint: `${SEO_API_URL}/v1`,
    matrixSlug: 'qwen/qwen3.8-27b:zdr',
    matrixAdvantage: '0% BYOK markup · Ed25519 receipts without prompt logs · Fail-closed :zdr',
    quickSpecs: [
      {
        label: 'Replace Base URL',
        value: 'api.wireseal.dev/v1',
        detail: 'Replaces oai.helicone.ai/v1 and gateway.helicone.ai',
        mono: true,
      },
      {
        label: 'Auth Header',
        value: 'Authorization: Bearer',
        detail: 'Replaces Helicone-Auth with a scoped wsl_live_ key',
        mono: true,
      },
      {
        label: 'BYOK Markup',
        value: '0%',
        detail: 'Zero markup on your upstream provider keys',
        mono: true,
      },
      {
        label: 'Prompt Privacy',
        value: 'No prompt logging',
        detail: 'Ed25519 receipts verify route & model without storing bodies',
        mono: true,
      },
    ],
    steps: [
      {
        stepNumber: 1,
        title: 'Generate a scoped key or run the CLI setup',
        description:
          'Create a $0.00 virtual key in /keys (and connect your existing zero-card BYOK or OAuth providers with 0% markup), or let npx @wireseal/cli init --zdr update your local client config automatically.',
        codeTitle: 'Bootstrap with @wireseal/cli',
        code: `npx @wireseal/cli init --zdr`,
      },
      {
        stepNumber: 2,
        title: 'Replace Helicone’s base URL and headers',
        description:
          'Point OpenAI-compatible SDKs to https://api.wireseal.dev/v1 (or Anthropic clients to https://api.wireseal.dev/v1/messages). Remove Helicone-Auth, Helicone-Property-*, and proxy-only headers; Wireseal uses standard Bearer auth and model slug modifiers (:zdr, :redact, :never-stop) instead of custom headers.',
        codeTitle: 'OpenAI SDK diff (TypeScript)',
        code: `// Before (Helicone proxy)
- baseURL: "https://oai.helicone.ai/v1", // or https://gateway.helicone.ai/v1
- defaultHeaders: { "Helicone-Auth": \`Bearer \${process.env.HELICONE_API_KEY}\` },
- apiKey: process.env.OPENAI_API_KEY,

// After (Wireseal gateway)
+ baseURL: "${SEO_API_URL}/v1",
+ apiKey: process.env.WIRESEAL_API_KEY, // scoped Wireseal virtual key`,
      },
      {
        stepNumber: 3,
        title: 'Verify routing and Ed25519 receipts without prompt logs',
        description:
          'Send a single request and inspect the X-Wireseal-Receipt-* headers. Receipts prove which upstream provider and model answered without saving prompt text. Append :zdr whenever requests must fail closed with HTTP 422 instead of hitting non-ZDR pools.',
        codeTitle: 'Verify migration with curl',
        code: `curl -iS ${SEO_API_URL}/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:zdr:redact",
    "messages": [{"role":"user","content":"Reply with OK."}],
    "max_tokens": 32
  }'`,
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
        title: 'Fail-closed privacy instead of passive headers',
        detail:
          'Append :zdr to enforce zero-data-retention upstream routing. If no ZDR route is live, Wireseal returns HTTP 422 rather than silently falling back to a logging pool.',
      },
      {
        modifier: ':redact',
        title: 'Scrub secrets before upstream dispatch',
        detail:
          'Add :redact to strip API keys, tokens, and PII locally before forwarding requests upstream. Original values stay out of provider payloads and Wireseal does not log prompt bodies.',
      },
    ] satisfies readonly GuideSafetyTip[],
    faqs: [
      {
        question: 'Why are teams moving from Helicone to Wireseal?',
        answer:
          'With Helicone US sign-in disabling new signups, teams need an actively maintained open-source gateway they can onboard to immediately. Wireseal accepts GitHub, Google, X OAuth, or email magic links, routes across recurring zero-card providers with 0% BYOK markup, and supports AGPL-3.0 self-hosting.',
      },
      {
        question: 'Do I still get observability without prompt logging?',
        answer:
          'Yes. Instead of archiving prompt/response bodies, Wireseal emits Ed25519 cryptographic receipts backed by an RFC 6962 C2SP Merkle transparency log, plus per-key request counts, latency, and token metrics in /keys.',
      },
      {
        question: 'Can I replace Helicone gateway failover and Anthropic proxying?',
        answer:
          'Yes. Replace gateway.helicone.ai failover rules with :never-stop or custom ordered combos in /keys, and send Claude Code or Anthropic SDK traffic directly to https://api.wireseal.dev/v1/messages.',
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
