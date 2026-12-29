// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const enPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Open-Source Verified Free AI Gateway',
      absoluteTitle: true,
      description:
        'Auto-recover from OpenAI/Anthropic/Gemini 429s across zero-card free AI providers with Ed25519 receipts, RFC 6962 transparency, and 0% BYOK markup.',
      ogAlt:
        'Wireseal — Cryptographically verified free AI API gateway with Ed25519 receipts and 0% BYOK markup',
    },
    '/models': {
      title: 'Verified Free AI Models — LLMs & Media',
      description:
        'Browse and compare live-verified free AI models across zero-card providers: LLMs, Decision, Image, Audio, 3D, and RAG with Ed25519 receipts.',
      ogAlt: 'Wireseal — Verified Free AI Models',
    },
    '/chat': {
      title: 'AI Chat — Direct Ed25519-Verified Streaming',
      description:
        'Stream free verified AI models in your browser across zero-card providers with local IndexedDB history, Vision, OCR, /imagine, and Ed25519 receipts.',
      ogAlt: 'Wireseal AI Chat Workspace',
    },
    '/keys': {
      title: 'API Keys & Encrypted BYOK Vault',
      description:
        'Mint free scoped wsl_live_ keys with 1-Click OAuth, encrypted AES-256-GCM BYOK vault, failover combos, and 0% markup across zero-card AI providers.',
      ogAlt: 'Wireseal API Keys & Encrypted BYOK Vault',
    },
    '/verify': {
      title: 'Authenticity Center & Receipt Verifier',
      description:
        'Verify Ed25519 receipts & RFC 6962 C2SP Merkle proofs offline in your browser, inspect live silent-swap drift telemetry & JWKS across {models} models.',
      ogAlt: 'Wireseal Authenticity Center & Ed25519 Receipt Verifier',
    },
    '/connect': {
      title: 'Wireseal MCP Server, SDK & CLI Connect Guide',
      description:
        'Drop-in Wireseal MCP server, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline, and OpenAI/Anthropic setup across {models} verified free AI models.',
      ogAlt: 'Wireseal Connect Guide for OpenAI, Anthropic, Claude Code & MCP',
    },
    '/status': {
      title: 'Live Model Registry & Status',
      description:
        'Live status registry for {models} verified free AI models across {providers} zero-card providers: 24h uptime, p50 TTFT, quantization, ZDR & quota reset clocks.',
      ogAlt: 'Wireseal Live Model Registry & Status',
    },
    '/observatory': {
      title: 'Free AI Observatory — Speed & Reliability',
      description:
        'Live 24h p50/p95 TTFT, throughput, success rate, and 429 telemetry across zero-card free AI providers powering dynamic routing.',
      ogAlt: 'Wireseal Free AI Observatory — Live Speed, TTFT & 429 Reliability Leaderboard',
    },
    '/pricing': {
      title: 'Pricing — $0.00 Gateway & 0% BYOK Markup',
      description:
        'Wireseal is $0.00/month with 0% BYOK markup across {models} verified free models and {providers} zero-card providers. Advance notice before any fee change.',
      ogAlt: 'Wireseal Pricing — $0.00 Gateway & 0% BYOK Markup',
    },
    '/free-ai-api': {
      title: 'Free AI APIs — Zero-Card Recurring Providers',
      description:
        'Compare recurring $0.00 free AI APIs across zero-card providers — 0% BYOK markup, fail-closed ZDR routing, auto-failover, and Ed25519 receipts.',
      ogAlt: 'Free AI APIs — Zero-Card Recurring Providers & Verified Models on Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Zero-Spend Test Environment · Wireseal',
      absoluteTitle: true,
      description:
        'Test OpenAI, Anthropic (/v1/messages), Responses, SSE streaming, :redact & Ed25519 receipts at sandbox.wireseal.dev with zero credentials.',
      ogAlt: 'Wireseal Zero-Spend API Sandbox',
    },
    '/about': {
      title: 'About Wireseal — Open-Core Verified AI Gateway',
      description:
        'Open-source AGPL-3.0/Apache-2.0 AI gateway unifying zero-card $0.00 providers with 0% BYOK markup, Ed25519 receipts, and C2SP Merkle logs.',
      ogAlt: 'About Wireseal',
    },
    '/contact': {
      title: 'Contact & Support — Wireseal',
      absoluteTitle: true,
      description:
        'Contact Wireseal via support@wireseal.dev, GitHub Issues, private Security Advisories, or X (@Wireseal). Open-source self-serve support, zero sales walls.',
      ogAlt: 'Contact Wireseal',
    },
    '/security': {
      title: 'Security Architecture & Ed25519 Proofs',
      description:
        'Wireseal security architecture: Ed25519 signed receipts, RFC 6962 C2SP Merkle tlog-tiles, Anti-StealC tool firewall, AES-256-GCM vault & SSRF controls.',
      ogAlt: 'Wireseal Security Architecture',
    },
  },
  pricing: {
    h1: 'Pricing & Zero-Fee Policy',
    subtitleBeforePrice: 'Wireseal is ',
    subtitlePrice: '$0.00/month',
    subtitleMiddle: ' with ',
    subtitleMarkup: '0% BYOK markup',
    subtitleAfterMarkup:
      ' and zero credit card required. Advance notice will be provided before any fee policy change.',
    ctaMintKey: 'Mint Free Key ($0.00)',
    ctaBrowseModels: 'Browse Models',
    hostedTitle: 'Hosted Public Gateway',
    hostedPrice: '$0.00 / mo',
    hostedDescBeforeHeader:
      'Use 1-Click OAuth, encrypted BYOK keys (up to {maxCreds} slots), zero-signup cloud pools, or stateless ',
    hostedDescAfterHeader: ' headers.',
    hostedBullet1Strong: '0% BYOK markup',
    hostedBullet1Rest: ' ($0.00 fee)',
    hostedBullet2Template:
      '{total} models ({llms} LLMs, {media} Media, {decisions} Decision) across {providers} providers',
    hostedBullet3Template:
      '{maxKeys} active scoped keys ({maxPerHour} new keys per hour, 1–120 RPM) · {maxPresets} custom combos ({maxSteps} steps)',
    hostedBullet4Prefix: 'Ed25519 receipts, C2SP Merkle log, ',
    selfHostedTitle: 'Self-Hosted Open Core',
    selfHostedDesc:
      'Deploy gateway, verifier, and portal on your own Cloudflare Workers & Neon Postgres free tiers (~48K req/day).',
    selfHostedBullet1Label: 'Gateway & portal: ',
    selfHostedBullet2Label: 'TypeScript & Python SDKs + CLI: ',
    selfHostedBullet3: 'No enterprise paywalls or feature gates',
    selfHostedBullet4Prefix: 'Offline verification via ',
    comparisonTitle: 'Gateway Comparison',
    comparisonAllLink: 'All comparisons →',
    colCapability: 'Capability',
    rowByokMarkup: 'BYOK Markup',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: '5% fee above $25,000/mo inference',
    rowByokLiteLlm: 'Self-hosted / paid enterprise',
    rowOnline: 'Live Web Search',
    rowOnlineWireseal: 'Included ($0.00)',
    rowOnlineOpenRouter: '$4 per 1,000 search results',
    rowOnlineLiteLlm: 'External tool integration',
    rowProviders: 'Zero-Card Providers',
    rowProvidersWiresealTemplate: '{providers} recurring pools + failover',
    rowProvidersOpenRouter: '1 aggregator (50 RPD at $0)',
    rowProvidersLiteLlm: 'DIY credentials',
    rowProof: 'Cryptographic Proof',
    rowProofWireseal: 'Ed25519 receipts + C2SP Merkle log',
    rowProofNone: 'None',
    policyTitle: 'Zero-Fee Policy',
    policyBodyBeforeTerms:
      'Inference runs on your own connected free-tier quotas or explicit zero-signup pools. Review our ',
    policyTerms: 'Terms of Service',
    policyAnd: ' and ',
    policyPrivacy: 'Privacy Policy',
    policyAfterPrivacy: ' before production use.',
    supportTitle: 'Commercial License & Hosting Support',
    supportLicenseBeforeCode: 'Need to embed the ',
    supportLicenseAfterCode:
      ' gateway inside closed-source software, or want a commercial SLA? Contact ',
    supportCryptoPrefix:
      'Optional crypto support to help cover Cloudflare Workers & Postgres hosting (ETH / USDC on Ethereum, Base, or Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Home',
    breadcrumbCurrent: 'Free APIs',
    updatedPrefix: 'Updated',
    h1: 'Free AI APIs — Zero-Card Providers',
    subtitleTemplate:
      'One open-source key across {providers} zero-card free pools with auto-failover, :zdr, and Ed25519 receipts.',
    ctaGetKey: 'Get Free Key',
    ctaAllModels: 'All Models',
    kpiCostLabel: 'Cost & Markup',
    kpiPoolsLabel: 'Zero-Card Pools',
    kpiPoolsValueTemplate: '{providers} Providers',
    kpiZdrLabel: 'ZDR Free Pools',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protocols',
    quickstartHeading: 'Quickstart',
    quickstartAllConfigs: 'All SDK & IDE configs →',
    quickstartCliCaption: 'Auto-setup coding tools',
    hubsHeading: 'Browse by Model Family or Modality',
    topModelsHeading: 'Top Free Models',
    browseAllModelsTemplate: 'Browse all {total} models →',
    colModel: 'Model',
    colContext: 'Context',
    colSpeed: 'Speed',
    colPools: 'Pools',
    colPrivacy: 'Privacy',
    nonZdr: 'Non-ZDR',
    useZdr: 'Use :zdr',
    guidesCompareHeading: 'Setup Guides & Gateway Comparisons',
    allGuidesLink: 'All Guides →',
    allCompareLink: 'All Comparisons →',
    faqSectionHeading: 'Providers Directory & FAQ',
    openProvidersLink: 'Open /providers →',
    allProvidersSummaryTemplate: 'All {providers} zero-card free providers & quotas',
    colProvider: 'Provider',
    colAccess: 'Access',
    colFreeLimits: 'Free Limits',
    colModels: 'Models',
    faq1Q: 'Which AI APIs are free without a credit card?',
    faq1ATemplate:
      'Wireseal tracks recurring $0.00 zero-card AI providers with no finite starter-credit traps. Highlights include 1-Click OAuth pools ({oauthNames}), zero-signup remote cloud pools (AI Horde, BlockRun, Kilo Gateway), and recurring free BYOK tiers such as Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD, and Cohere Trial.',
    faq2Q: 'How do you avoid hitting free AI API rate limits?',
    faq2ATemplate:
      'Stack multiple zero-card pools behind one Wireseal wsl_live_ key at 0% BYOK markup (up to {maxCreds} AES-256-GCM encrypted slots in /keys) and append :never-stop or call wireseal/never-stop. When one upstream returns HTTP 402 or 429, Wireseal fails over to another healthy provider, while :compact shrinks repetitive stack traces and :cache serves deterministic repeat prompts from Cloudflare Edge Cache at $0 upstream quota.',
    faq3Q: 'Which free LLM APIs support Zero Data Retention (ZDR)?',
    faq3ATemplate:
      'Wireseal routes fail-closed Zero Data Retention (no training, no prompt retention) across eligible ZDR free providers including {zdrNames}. Appending :zdr (or toggling ZDR-Only on a Scoped Virtual Key) returns HTTP 422 (zdr_route_unavailable) if no ZDR route exists, and pairs with RAM-only :redact secret scrubbing and Ed25519 receipts compacted every 15 min into a C2SP Merkle log.',
    faq4Q: 'Can I use free AI APIs with OpenAI SDK, Anthropic Claude Code, Cursor, and MCP?',
    faq4ATemplate:
      'Yes. Wireseal exposes OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), native Anthropic Messages ({apiUrl}/v1/messages for Claude Code), Streamable HTTP MCP ({apiUrl}/mcp), Calibrated Decisions (/v1/decisions), and multimodal endpoints behind a single $0.00 wsl_live_ key with 0% BYOK markup and Anti-StealC tool-call safety.',
  },
  sandbox: {
    h1: 'Zero-Spend API Sandbox',
    subtitleBeforeUrl: 'Deterministic test environment at ',
    subtitleAfterUrl: '. No API key, credit card, or production account state is required or modified.',
    endpointsHeading: 'Sandbox Endpoints',
    colProtocol: 'Protocol',
    colUrl: 'Sandbox URL',
    colTestKey: 'Test Key (Optional)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Sandbox Model Catalog',
    authNone: 'None (public)',
    quickTestHeading: 'Quick Test (JSON, SSE & Ed25519 Receipts)',
    quickTestBodyTemplate:
      'Every sandbox response sets X-Wireseal-Sandbox: true, executes real :redact secret scrubbing, and signs a verifiable Ed25519 receipt (X-Wireseal-Signature).',
    curlHeader: 'cURL — OpenAI Sandbox Completion',
    navDevelopers: '← API & Developer Portal',
    navMintKey: 'Mint Production Key →',
    navVerify: 'Verify Ed25519 Receipt →',
  },
  about: {
    h1: 'About Wireseal',
    subtitle: 'Open-source verified AI gateway unifying recurring zero-card free providers at 0% markup.',
    whyTitle: 'Why Wireseal',
    whyBody:
      'Free AI tiers are scattered, rate-limited, and prone to silent downgrades. Wireseal routes OpenAI, Anthropic, Responses, and MCP calls across zero-card pools with strict model pinning and opt-in Never-Stop failover.',
    quotasTitle: 'User-Owned Quotas & 0% Fee',
    quotasBody:
      'Wireseal never resells tokens or adds a BYOK surcharge. Every request runs on your own 1-Click OAuth sessions, AES-256-GCM encrypted BYOK keys, or zero-signup remote cloud pools (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Cryptographic Verification',
    verifyBodyBeforeLink:
      'Responses emit digest-only Ed25519 receipts (zero prompt plaintext) compacted every 15 min into an RFC 6962 C2SP Merkle log verifiable in ',
    verifyBodyBetween: ' or offline via ',
    licenseTitle: 'Open-Core Licensing',
    licenseBodyBeforeAgpl: 'Gateway, verifier, and web portal are ',
    licenseBodyBetween: '; SDKs (@wireseal/sdk, Python wireseal) and CLI are ',
    licenseBodyAfterApache: '. Source: ',
    linkDevelopers: 'Developer Portal →',
    linkSecurity: 'Security →',
    linkContact: 'Contact →',
  },
  contact: {
    h1: 'Contact & Support',
    subtitle: 'Direct open-source support, provider proposals, and security disclosures.',
    emailTitle: 'Email',
    emailSub: 'Account help, grants, OAuth, or sponsorships',
    bugsTitle: 'Bugs & Provider Proposals',
    bugsSub: 'Public issue tracker and community Q&A',
    securityTitle: 'Security Disclosure',
    securitySub: 'Private reporting for cryptographic or vault bugs',
    updatesTitle: 'Updates & Status',
    updatesSub: 'Release notes and live uptime telemetry',
  },
  security: {
    h1: 'Security Architecture',
    subtitle: 'Cryptographic response verification, encrypted user keys, and fail-closed gateway defenses.',
    receiptsTitle: 'Ed25519 Receipts & C2SP Merkle Tiles',
    receiptsBodyBeforeJwks:
      'Responses sign request/response SHA-256 digests, pinned origin, and served model slug. Public keys: ',
    receiptsBodyAnd: ' and ',
    receiptsBodyMid: '. Persisted receipts compact every 15 min into RFC 6962 tiles verifiable at ',
    receiptsBodyOr: ' or ',
    firewallTitle: 'Anti-StealC Tool Firewall',
    firewallBody:
      'Every upstream tool call is checked against the exact tools declared in your request. Undeclared invocations are blocked before reaching your IDE or agent, and malformed JSON is flagged in headers and receipts.',
    ssrfTitle: 'SSRF & Pinned Origins',
    ssrfBody:
      'Upstream egress is strictly allowlisted to audited HTTPS provider origins with redirects disabled on credential exchanges and private IP ranges rejected.',
    vaultTitle: 'Key Hashing & AES-256-GCM Vault',
    vaultBodyBeforeCode: 'Wireseal keys (',
    vaultBodyAfterCode:
      ') are stored as SHA-256 hashes only. Provider keys use AES-256-GCM with per-record IVs, and build pipelines scrub server secrets before deployment.',
    reportTitle: 'Vulnerability Reporting',
    reportBodyBeforeEmail: 'Report security issues responsibly to ',
    reportBodyAfterEmail: ' with reproduction steps. Never attach live keys or private secrets.',
  },
};
