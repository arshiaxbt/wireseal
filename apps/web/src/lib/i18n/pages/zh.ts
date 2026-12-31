// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const zhPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — 开源可验证免费 AI API 网关',
      absoluteTitle: true,
      description:
        '聚合免信用卡免费 AI 供应商，兼容 OpenAI、Anthropic 与 MCP，内置 429 自动故障转移、Ed25519 签名回执与 0% BYOK 加价。',
      ogAlt: 'Wireseal — 支持 Ed25519 签名回执与 0% BYOK 加价的开源免费 AI API 网关',
    },
    '/models': {
      title: '免费 AI 模型目录 — 大语言与多模态',
      description:
        '浏览并对比 {providers} 家免卡供应商的 {models} 个免费 AI 模型：涵盖大语言模型、决策、图像、音频、3D 与 RAG，支持 Ed25519 验证。',
      ogAlt: 'Wireseal — 免费 AI 模型目录',
    },
    '/chat': {
      title: 'AI 对话工作台 — Ed25519 实时流式验证',
      description:
        '在浏览器中直连免费 AI 模型流式对话，对话历史仅存本地 IndexedDB，支持视觉、OCR、/imagine 绘图与每条 Ed25519 签名回执。',
      ogAlt: 'Wireseal AI 对话工作台',
    },
    '/keys': {
      title: 'API 密钥与 AES-256-GCM 加密 BYOK 密钥库',
      description:
        '免费签发限权 wsl_live_ 虚拟密钥，支持一键 OAuth、AES-256-GCM 加密 BYOK 密钥库、自定义容灾组合，0% 平台加价。',
      ogAlt: 'Wireseal API 密钥与加密 BYOK 密钥库',
    },
    '/verify': {
      title: '真实性验证中心与 Ed25519 回执校验器',
      description:
        '在浏览器中离线验证 Ed25519 签名回执与 RFC 6962 C2SP 默克尔树证明，实时监控 {models} 个模型的静默替换与漂移遥测。',
      ogAlt: 'Wireseal 真实性验证中心与 Ed25519 回执校验器',
    },
    '/connect': {
      title: 'Wireseal MCP 服务器、SDK 与 CLI 接入指南',
      description:
        '一行命令配置 Claude Code、Grok Build、Cline、TypeScript/Python SDK 与 MCP 服务器，无缝接入 {models} 个免费 AI 模型。',
      ogAlt: 'Wireseal OpenAI、Anthropic、Claude Code 与 MCP 接入指南',
    },
    '/status': {
      title: '模型实时状态与免卡供应商注册表',
      description:
        '实时监控 {providers} 家免卡供应商的 {models} 个免费 AI 模型：24 小时在线率、p50 首字延迟、量化精度、ZDR 隐私与额度重置倒计时。',
      ogAlt: 'Wireseal 模型实时状态注册表',
    },
    '/observatory': {
      title: '免费 AI 观测台 — 延迟与可靠性排行',
      description:
        '免卡免费 AI 供应商 24 小时实测 p50/p95 首字延迟、吞吐速度、成功率与 429 限流遥测数据。',
      ogAlt: 'Wireseal 免费 AI 实时速度与可靠性观测台',
    },
    '/pricing': {
      title: '定价 — $0.00 免费网关与 0% BYOK 加价',
      description:
        'Wireseal 月费 $0.00、0% BYOK 加价，覆盖 {models} 个免费验证模型与 {providers} 家免卡供应商，策略变更前提前公告。',
      ogAlt: 'Wireseal 定价 — $0.00 网关与 0% BYOK 加价',
    },
    '/free-ai-api': {
      title: '免费 AI API 大全 — 免信用卡循环免费供应商',
      description:
        '对比免信用卡循环 $0.00 免费 AI API：0% BYOK 加价、严格 ZDR 隐私路由、429 自动故障转移与 Ed25519 签名回执。',
      ogAlt: 'Wireseal 免卡免费 AI API 完整指南',
    },
    '/sandbox': {
      title: 'Wireseal 零成本沙盒 — 免费 API 测试环境 · Wireseal',
      absoluteTitle: true,
      description:
        '在 sandbox.wireseal.dev 零凭证测试 OpenAI、Anthropic (/v1/messages)、SSE 流式、:redact 脱敏与真实 Ed25519 签名回执。',
      ogAlt: 'Wireseal 零成本 API 沙盒',
    },
    '/about': {
      title: '关于 Wireseal — 开源可验证 AI 网关',
      description:
        '基于 AGPL-3.0 / Apache-2.0 的开源 AI 网关，聚合免卡 $0.00 供应商，坚持 0% BYOK 加价、Ed25519 回执与 C2SP 默克尔透明日志。',
      ogAlt: '关于 Wireseal',
    },
    '/contact': {
      title: '联系与支持 — Wireseal',
      absoluteTitle: true,
      description:
        '通过 support@wireseal.dev、GitHub Issues、私密安全通告或 X (@Wireseal) 直接联系 Wireseal 开源团队。',
      ogAlt: '联系 Wireseal',
    },
    '/security': {
      title: '安全架构与 Ed25519 密码学证明',
      description:
        'Wireseal 安全架构：Ed25519 签名回执、RFC 6962 C2SP 默克尔透明日志、Anti-StealC 工具防火墙、AES-256-GCM 密钥库与 SSRF 防护。',
      ogAlt: 'Wireseal 安全架构',
    },
  },
  pricing: {
    h1: '定价与零加价政策',
    subtitleBeforePrice: 'Wireseal 现行 ',
    subtitlePrice: '$0.00/月',
    subtitleMiddle: '，坚持 ',
    subtitleMarkup: '0% BYOK 加价',
    subtitleAfterMarkup: '，无需绑定信用卡。任何费率政策变更前均会提前公示。',
    ctaMintKey: '免费生成密钥 ($0.00)',
    ctaBrowseModels: '浏览模型',
    hostedTitle: '托管公共网关',
    hostedPrice: '$0.00 / 月',
    hostedDescBeforeHeader:
      '支持一键 OAuth、AES-256-GCM 加密 BYOK（最多 {maxCreds} 个槽位）、免注册云池，或无状态 ',
    hostedDescAfterHeader: ' 请求头。',
    hostedBullet1Strong: '0% BYOK 加价',
    hostedBullet1Rest: '（零平台费）',
    hostedBullet2Template:
      '{total} 个模型（{llms} 语言模型、{media} 多模态、{decisions} 决策模型），覆盖 {providers} 家供应商',
    hostedBullet3Template:
      '{maxKeys} 把限权虚拟密钥（每小时最多新建 {maxPerHour} 把，1–120 RPM）· {maxPresets} 套自定义组合（每套 {maxSteps} 步）',
    hostedBullet4Prefix: 'Ed25519 回执、C2SP 默克尔日志、',
    selfHostedTitle: '开源自托管',
    selfHostedDesc:
      '将网关、验证器与门户部署到你自己的 Cloudflare Workers 与 Neon Postgres 免费层（约 4.8 万次/日）。',
    selfHostedBullet1Label: '网关与门户：',
    selfHostedBullet2Label: 'TypeScript / Python SDK 与 CLI：',
    selfHostedBullet3: '无企业版付费墙与功能阉割',
    selfHostedBullet4Prefix: '离线校验命令：',
    comparisonTitle: '网关横向对比',
    comparisonAllLink: '查看全部对比 →',
    colCapability: '能力项',
    rowByokMarkup: 'BYOK 加价',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: '每月推理金额超过 25,000 美元收取 5% 费用',
    rowByokLiteLlm: '自托管 / 企业版付费',
    rowOnline: '实时联网搜索',
    rowOnlineWireseal: '免费包含 ($0.00)',
    rowOnlineOpenRouter: '每 1,000 次搜索结果 $4',
    rowOnlineLiteLlm: '需接入外部搜索工具',
    rowProviders: '免卡供应商',
    rowProvidersWiresealTemplate: '{providers} 个循环免费池 + 自动故障转移',
    rowProvidersOpenRouter: '1 家聚合商（$0 账号每日 50 次）',
    rowProvidersLiteLlm: '自行配置各家密钥',
    rowProof: '密码学证明',
    rowProofWireseal: 'Ed25519 回执 + C2SP 默克尔日志',
    rowProofNone: '无',
    policyTitle: '零费用说明',
    policyBodyBeforeTerms:
      '推理流量运行在你自行连接的免费额度或明确标注的免注册云池之上。生产使用前请查阅 ',
    policyTerms: '服务条款',
    policyAnd: ' 与 ',
    policyPrivacy: '隐私政策',
    policyAfterPrivacy: '。',
    supportTitle: '商业许可与托管赞助',
    supportLicenseBeforeCode: '如需将 ',
    supportLicenseAfterCode: ' 网关嵌入闭源商业产品或获取商业 SLA，请联系 ',
    supportCryptoPrefix:
      '可选加密赞助用于分担 Cloudflare Workers 与 Postgres 托管成本（支持 Ethereum / Base / Arbitrum 的 ETH / USDC）：',
  },
  freeAiApi: {
    breadcrumbHome: '首页',
    breadcrumbCurrent: '免费 API',
    updatedPrefix: '更新于',
    h1: '免费 AI API — 免信用卡循环供应商',
    subtitleTemplate:
      '一把开源密钥贯通 {providers} 家免卡免费池，内置自动容灾、:zdr 零保留与 Ed25519 回执。',
    ctaGetKey: '获取免费密钥',
    ctaAllModels: '全部模型',
    kpiCostLabel: '成本与加价',
    kpiPoolsLabel: '免卡免费池',
    kpiPoolsValueTemplate: '{providers} 家供应商',
    kpiZdrLabel: 'ZDR 免费池',
    kpiZdrValueTemplate: '{zdr} 家 ZDR',
    kpiProtocolsLabel: '兼容协议',
    quickstartHeading: '快速开始',
    quickstartAllConfigs: '全部 SDK 与 IDE 配置 →',
    quickstartCliCaption: '自动配置主流编程工具',
    hubsHeading: '按模型家族或模态浏览',
    topModelsHeading: '热门免费模型',
    browseAllModelsTemplate: '浏览全部 {total} 个模型 →',
    colModel: '模型',
    colContext: '上下文',
    colSpeed: '速度',
    colPools: '免费池',
    colPrivacy: '隐私',
    nonZdr: '非 ZDR',
    useZdr: '使用 :zdr',
    guidesCompareHeading: '接入指南与网关对比',
    allGuidesLink: '全部指南 →',
    allCompareLink: '全部对比 →',
    faqSectionHeading: '供应商目录与常见问题',
    openProvidersLink: '打开 /providers →',
    allProvidersSummaryTemplate: '全部 {providers} 家免卡免费供应商与额度',
    colProvider: '供应商',
    colAccess: '接入方式',
    colFreeLimits: '免费额度',
    colModels: '模型数',
    faq1Q: '哪些 AI API 无需信用卡即可长期免费使用？',
    faq1ATemplate:
      'Wireseal 仅收录真正循环 $0.00 的免卡供应商，拒绝一次性试用金陷阱。包括一键 OAuth（{oauthNames}）、免注册云池（AI Horde、BlockRun、Kilo Gateway）以及 Google AI Studio、Groq Free、NVIDIA NIM、Munito EU ZDR、Vaaya AI、CLōD、Cohere Trial 等免费 BYOK 渠道。',
    faq2Q: '如何避免免费 AI API 触发 429 限流？',
    faq2ATemplate:
      '在 /keys 中将多个免费池挂载到同一把 wsl_live_ 密钥下（最多 {maxCreds} 个 AES-256-GCM 加密槽位，0% 加价），并在模型后追加 :never-stop 或直接调用 wireseal/never-stop。单家返回 402/429 时网关会自动切换至下一个健康通道。',
    faq3Q: '哪些免费 LLM API 支持零数据保留 (ZDR)？',
    faq3ATemplate:
      '符合条件的提供商包括 {zdrNames}。请添加 :zdr 后缀，或为密钥启用 ZDR-Only。如果没有符合条件的路由，Wireseal 会返回 HTTP 422。:zdr 可与 :redact 一起使用。',
    faq4Q: '能否在 OpenAI SDK、Claude Code、Grok Build 与 MCP 中使用这些免费 API？',
    faq4ATemplate:
      '完全可以。Wireseal 提供 OpenAI Chat ({apiUrl}/v1/chat/completions)、OpenAI Responses ({apiUrl}/v1/responses)、原生 Anthropic Messages ({apiUrl}/v1/messages)、Streamable HTTP MCP ({apiUrl}/mcp) 与多模态接口，一把免费密钥全打通。',
  },
  sandbox: {
    h1: '零成本 API 沙盒',
    subtitleBeforeUrl: '确定性测试环境位于 ',
    subtitleAfterUrl: '。无需 API 密钥、无需信用卡，也不会改动生产账号状态。',
    endpointsHeading: '沙盒端点',
    colProtocol: '协议',
    colUrl: '沙盒 URL',
    colTestKey: '测试密钥（可选）',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: '沙盒模型目录',
    authNone: '无需密钥（公开）',
    quickTestHeading: '快速测试（JSON、SSE 流与 Ed25519 回执）',
    quickTestBodyTemplate:
      '每个沙盒响应都会返回 X-Wireseal-Sandbox: true、执行真实的 :redact 密钥脱敏，并签发可验证的 Ed25519 回执（X-Wireseal-Signature）。',
    curlHeader: 'cURL — OpenAI 沙盒对话测试',
    navDevelopers: '← API 与开发者门户',
    navMintKey: '生成生产密钥 →',
    navVerify: '验证 Ed25519 回执 →',
  },
  about: {
    h1: '关于 Wireseal',
    subtitle: '开源可验证 AI 网关，0% 加价聚合免卡循环免费供应商。',
    whyTitle: '为什么打造 Wireseal',
    whyBody:
      '免费 AI 接口分散、易限流且存在静默替换风险。Wireseal 将 OpenAI、Anthropic、Responses 与 MCP 请求统一路由至免卡免费池，严格锁定模型并支持可选 Never-Stop 自动容灾。',
    quotasTitle: '用户自有额度 · 0% 平台费',
    quotasBody:
      'Wireseal 从不转售 Token，也不收取 BYOK 抽成。所有请求均通过你的一键 OAuth 会话、AES-256-GCM 加密 BYOK 密钥或免注册远程云池（AI Horde、BlockRun、Kilo Gateway）执行。',
    verifyTitle: '密码学真实性验证',
    verifyBodyBeforeLink:
      'Ed25519 回执用摘要代替提示词原文。只有已保存的回执才可能写入 C2SP Merkle 日志。请访问 ',
    verifyBodyBetween: ' 或离线使用 ',
    licenseTitle: '开源核心许可',
    licenseBodyBeforeAgpl: '网关、验证器与 Web 门户采用 ',
    licenseBodyBetween: '；SDK（@wireseal/sdk、Python wireseal）与 CLI 采用 ',
    licenseBodyAfterApache: '。源代码：',
    linkDevelopers: '开发者门户 →',
    linkSecurity: '安全架构 →',
    linkContact: '联系我们 →',
  },
  contact: {
    h1: '联系与支持',
    subtitle: '开源社区直连支持、新供应商提案与安全漏洞披露。',
    emailTitle: '电子邮件',
    emailSub: '账号协助、开源资助、OAuth 合作或赞助',
    bugsTitle: '缺陷反馈与供应商提案',
    bugsSub: '公开 Issue 跟踪与社区问答',
    securityTitle: '安全漏洞披露',
    securitySub: '密码学或密钥库漏洞私密上报通道',
    updatesTitle: '版本更新与实时状态',
    updatesSub: '更新日志与 24 小时在线遥测',
  },
  security: {
    h1: '安全架构',
    subtitle: '密码学响应校验、加密用户密钥库与默认拒绝式网关防御。',
    receiptsTitle: 'Ed25519 回执与 C2SP 默克尔分片',
    receiptsBodyBeforeJwks:
      '响应会对请求/响应 SHA-256 摘要、锁定上游源站与实际服务模型进行签名。公钥地址：',
    receiptsBodyAnd: ' 与 ',
    receiptsBodyMid: '。持久化回执每 15 分钟压缩入 RFC 6962 默克尔日志，可在 ',
    receiptsBodyOr: ' 或使用 ',
    firewallTitle: 'Anti-StealC 工具调用防火墙',
    firewallBody:
      '每条上游工具调用都会与请求中明确声明的工具清单逐项比对，未声明工具会在抵达 IDE 或智能体前直接拦截，格式异常的 JSON 也会在响应头与回执中标记。',
    ssrfTitle: 'SSRF 防护与源站白名单',
    ssrfBody:
      '上游出站严格限制在经审计的 HTTPS 供应商域名白名单内，凭证交换禁用重定向并拒绝私有 IP 网段。',
    vaultTitle: '密钥哈希与 AES-256-GCM 保险库',
    vaultBodyBeforeCode: 'Wireseal 密钥（',
    vaultBodyAfterCode:
      '）仅保存 SHA-256 哈希；上游密钥采用每条独立 IV 的 AES-256-GCM 加密，构建流水线在部署前自动清洗服务端机密。',
    reportTitle: '安全漏洞上报',
    reportBodyBeforeEmail: '请将复现步骤负责任地发送至 ',
    reportBodyAfterEmail: '，切勿附带真实密钥或私有凭证。',
  },
};
