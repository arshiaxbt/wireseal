// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const ptPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Gateway de IA Gratuita Verificado e Open-Source',
      absoluteTitle: true,
      description:
        'Recupere 429 da OpenAI/Anthropic/Gemini em provedores gratuitos sem cartão com recibos Ed25519, transparência RFC 6962 e 0% de taxa BYOK.',
      ogAlt:
        'Wireseal — Gateway de API de IA gratuita verificada criptograficamente com recibos Ed25519 e 0% de taxa BYOK',
    },
    '/models': {
      title: 'Modelos de IA Gratuitos Verificados — LLMs e Mídia',
      description:
        'Explore e compare modelos de IA gratuitos verificados sem cartão: LLMs, Decisão, Imagem, Áudio, 3D e RAG com recibos Ed25519.',
      ogAlt: 'Wireseal — Modelos de IA Gratuitos Verificados',
    },
    '/chat': {
      title: 'Chat de IA — Streaming Direto Verificado por Ed25519',
      description:
        'Use modelos de IA gratuitos no navegador com histórico local em IndexedDB, Visão, OCR, /imagine e recibos Ed25519 em provedores sem cartão.',
      ogAlt: 'Workspace de Chat de IA do Wireseal',
    },
    '/keys': {
      title: 'Chaves de API e Cofre BYOK Criptografado',
      description:
        'Gere chaves wsl_live_ gratuitas com OAuth em 1 clique, cofre BYOK AES-256-GCM, combos de failover e 0% de taxa em provedores sem cartão.',
      ogAlt: 'Chaves de API e Cofre BYOK Criptografado do Wireseal',
    },
    '/verify': {
      title: 'Central de Autenticidade e Verificador de Recibos',
      description:
        'Verifique recibos Ed25519 e provas Merkle RFC 6962 C2SP offline no navegador, com telemetria de troca silenciosa e JWKS em {models} modelos.',
      ogAlt: 'Central de Autenticidade e Verificador de Recibos Ed25519 do Wireseal',
    },
    '/connect': {
      title: 'Guia Wireseal: Servidor MCP, SDK e CLI',
      description:
        'Configure o servidor MCP Wireseal, SDK TypeScript/Python, CLI, Claude Code, Cursor, Cline e OpenAI/Anthropic em {models} modelos de IA gratuitos.',
      ogAlt: 'Guia de Conexão Wireseal para OpenAI, Anthropic, Claude Code e MCP',
    },
    '/status': {
      title: 'Registro e Status dos Modelos em Tempo Real',
      description:
        'Status ao vivo de {models} modelos gratuitos em {providers} provedores sem cartão: uptime 24h, TTFT p50, quantização, ZDR e reset de cota.',
      ogAlt: 'Registro e Status ao Vivo de Modelos do Wireseal',
    },
    '/observatory': {
      title: 'Observatório de IA Gratuita — Velocidade e Estabilidade',
      description:
        'Telemetria ao vivo 24h de TTFT p50/p95, velocidade, taxa de sucesso e erros 429 em provedores gratuitos sem cartão para roteamento dinâmico.',
      ogAlt: 'Observatório de IA Gratuita do Wireseal — Velocidade, TTFT e Confiabilidade 429',
    },
    '/pricing': {
      title: 'Preços — Gateway $0.00 e 0% de Taxa BYOK',
      description:
        'O Wireseal custa $0.00/mês com 0% de taxa BYOK em {models} modelos gratuitos e {providers} provedores sem cartão. Aviso prévio antes de mudanças.',
      ogAlt: 'Preços do Wireseal — Gateway $0.00 e 0% de Taxa BYOK',
    },
    '/free-ai-api': {
      title: 'APIs de IA Gratuitas — Provedores Sem Cartão',
      description:
        'Compare APIs de IA gratuitas recorrentes ($0.00) sem cartão: 0% de taxa BYOK, roteamento ZDR fail-closed, auto-failover e recibos Ed25519.',
      ogAlt: 'APIs de IA Gratuitas — Provedores Sem Cartão e Modelos Verificados no Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Ambiente de Testes Gratuito · Wireseal',
      absoluteTitle: true,
      description:
        'Teste OpenAI, Anthropic (/v1/messages), Responses, SSE, :redact e recibos Ed25519 em sandbox.wireseal.dev sem precisar de credenciais.',
      ogAlt: 'Sandbox de API Sem Custo do Wireseal',
    },
    '/about': {
      title: 'Sobre o Wireseal — Gateway de IA Verificado Open-Core',
      description:
        'Gateway open-source AGPL-3.0/Apache-2.0 que une provedores gratuitos $0.00 sem cartão com 0% de taxa BYOK, recibos Ed25519 e logs C2SP Merkle.',
      ogAlt: 'Sobre o Wireseal',
    },
    '/contact': {
      title: 'Contato e Suporte — Wireseal',
      absoluteTitle: true,
      description:
        'Fale com o Wireseal via support@wireseal.dev, GitHub Issues, alertas privados de segurança ou X (@Wireseal). Suporte open-source direto.',
      ogAlt: 'Contato Wireseal',
    },
    '/security': {
      title: 'Arquitetura de Segurança e Provas Ed25519',
      description:
        'Segurança do Wireseal: recibos Ed25519, tiles Merkle RFC 6962 C2SP, firewall Anti-StealC, cofre AES-256-GCM e proteção contra SSRF.',
      ogAlt: 'Arquitetura de Segurança do Wireseal',
    },
  },
  pricing: {
    h1: 'Preços e Política de Taxa Zero',
    subtitleBeforePrice: 'O Wireseal custa ',
    subtitlePrice: '$0.00/mês',
    subtitleMiddle: ' com ',
    subtitleMarkup: '0% de taxa BYOK',
    subtitleAfterMarkup:
      ' e sem cartão de crédito. Qualquer alteração na política de taxas será comunicada com antecedência.',
    ctaMintKey: 'Gerar chave grátis ($0.00)',
    ctaBrowseModels: 'Explorar modelos',
    hostedTitle: 'Gateway público hospedado',
    hostedPrice: '$0.00 / mês',
    hostedDescBeforeHeader:
      'Use OAuth em 1 clique, chaves BYOK criptografadas (até {maxCreds} slots), pools na nuvem sem cadastro ou headers stateless ',
    hostedDescAfterHeader: '.',
    hostedBullet1Strong: '0% de taxa BYOK',
    hostedBullet1Rest: ' (tarifa de $0.00)',
    hostedBullet2Template:
      '{total} modelos ({llms} LLMs, {media} Mídia, {decisions} Decisão) em {providers} provedores',
    hostedBullet3Template:
      '{maxKeys} chaves ativas com escopo ({maxPerHour} novas chaves por hora, 1–120 RPM) · {maxPresets} combos personalizados ({maxSteps} etapas)',
    hostedBullet4Prefix: 'Recibos Ed25519, log C2SP Merkle, ',
    selfHostedTitle: 'Open Core auto-hospedado',
    selfHostedDesc:
      'Implante o gateway, o verificador e o portal nas suas próprias contas gratuitas da Cloudflare Workers e Neon Postgres (~48K req/dia).',
    selfHostedBullet1Label: 'Gateway e portal: ',
    selfHostedBullet2Label: 'SDKs TypeScript e Python + CLI: ',
    selfHostedBullet3: 'Sem paywalls corporativos ou recursos bloqueados',
    selfHostedBullet4Prefix: 'Verificação offline via ',
    comparisonTitle: 'Comparação de Gateways',
    comparisonAllLink: 'Todas as comparações →',
    colCapability: 'Recurso',
    rowByokMarkup: 'Taxa BYOK',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: 'Taxa de 5% acima de US$ 25.000/mês em inferência',
    rowByokLiteLlm: 'Auto-hospedado / enterprise pago',
    rowOnline: 'Busca na web ao vivo',
    rowOnlineWireseal: 'Inclusa ($0.00)',
    rowOnlineOpenRouter: '$4 por 1.000 resultados de busca',
    rowOnlineLiteLlm: 'Integração externa de ferramenta',
    rowProviders: 'Provedores sem cartão',
    rowProvidersWiresealTemplate: '{providers} pools recorrentes + failover',
    rowProvidersOpenRouter: '1 agregador (50 RPD a $0)',
    rowProvidersLiteLlm: 'Credenciais por conta própria',
    rowProof: 'Prova criptográfica',
    rowProofWireseal: 'Recibos Ed25519 + log C2SP Merkle',
    rowProofNone: 'Nenhuma',
    policyTitle: 'Política de Taxa Zero',
    policyBodyBeforeTerms:
      'A inferência roda nas suas próprias cotas gratuitas conectadas ou em pools explícitos sem cadastro. Consulte nossos ',
    policyTerms: 'Termos de Serviço',
    policyAnd: ' e ',
    policyPrivacy: 'Política de Privacidade',
    policyAfterPrivacy: ' antes de usar em produção.',
    supportTitle: 'Licença comercial e apoio à hospedagem',
    supportLicenseBeforeCode: 'Precisa incorporar o gateway ',
    supportLicenseAfterCode:
      ' em software de código fechado ou contratar um SLA comercial? Fale com ',
    supportCryptoPrefix:
      'Apoio opcional em cripto para ajudar a cobrir custos de hospedagem em Cloudflare Workers e Postgres (ETH / USDC em Ethereum, Base ou Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Início',
    breadcrumbCurrent: 'APIs gratuitas',
    updatedPrefix: 'Atualizado em',
    h1: 'APIs de IA Gratuitas — Provedores Sem Cartão',
    subtitleTemplate:
      'Uma chave open-source para {providers} pools gratuitos sem cartão com auto-failover, :zdr e recibos Ed25519.',
    ctaGetKey: 'Obter chave grátis',
    ctaAllModels: 'Todos os modelos',
    kpiCostLabel: 'Custo e taxa',
    kpiPoolsLabel: 'Pools sem cartão',
    kpiPoolsValueTemplate: '{providers} Provedores',
    kpiZdrLabel: 'Pools gratuitos ZDR',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protocolos',
    quickstartHeading: 'Início rápido',
    quickstartAllConfigs: 'Todas as configs de SDK e IDE →',
    quickstartCliCaption: 'Configure ferramentas de código automaticamente',
    hubsHeading: 'Explorar por família de modelo ou modalidade',
    topModelsHeading: 'Principais modelos gratuitos',
    browseAllModelsTemplate: 'Ver todos os {total} modelos →',
    colModel: 'Modelo',
    colContext: 'Contexto',
    colSpeed: 'Velocidade',
    colPools: 'Pools',
    colPrivacy: 'Privacidade',
    nonZdr: 'Não-ZDR',
    useZdr: 'Use :zdr',
    guidesCompareHeading: 'Guias de configuração e comparações de gateways',
    allGuidesLink: 'Todos os guias →',
    allCompareLink: 'Todas as comparações →',
    faqSectionHeading: 'Diretório de provedores e FAQ',
    openProvidersLink: 'Abrir /providers →',
    allProvidersSummaryTemplate: 'Todos os {providers} provedores gratuitos sem cartão e cotas',
    colProvider: 'Provedor',
    colAccess: 'Acesso',
    colFreeLimits: 'Limites gratuitos',
    colModels: 'Modelos',
    faq1Q: 'Quais APIs de IA são gratuitas sem cartão de crédito?',
    faq1ATemplate:
      'O Wireseal reúne provedores de IA recorrentes de $0.00 sem cartão e sem armadilhas de créditos iniciais finitos. Os destaques incluem pools OAuth em 1 clique ({oauthNames}), pools remotos na nuvem sem cadastro (AI Horde, BlockRun, Kilo Gateway) e camadas BYOK gratuitas recorrentes como Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD e Cohere Trial.',
    faq2Q: 'Como evitar atingir os limites de taxa (rate limits) de APIs de IA gratuitas?',
    faq2ATemplate:
      'Combine vários pools sem cartão atrás de uma única chave Wireseal wsl_live_ com 0% de taxa BYOK (até {maxCreds} slots criptografados com AES-256-GCM em /keys) e adicione :never-stop ou chame wireseal/never-stop. Quando um upstream retorna HTTP 402 ou 429, o Wireseal faz failover para outro provedor saudável, enquanto :compact reduz stack traces repetitivos e :cache serve prompts determinísticos repetidos do Cloudflare Edge Cache sem gastar cota do upstream.',
    faq3Q: 'Quais APIs gratuitas de LLM oferecem Retenção Zero de Dados (ZDR)?',
    faq3ATemplate:
      'O Wireseal aplica roteamento fail-closed de Retenção Zero de Dados (sem treino, sem armazenamento de prompts) nos provedores gratuitos ZDR elegíveis, incluindo {zdrNames}. Adicionar :zdr (ou ativar Apenas ZDR em uma chave virtual com escopo) retorna HTTP 422 (zdr_route_unavailable) se não houver rota ZDR disponível, combinando-se com o mascaramento de segredos :redact somente em RAM e recibos Ed25519 compactados a cada 15 min em um log C2SP Merkle.',
    faq4Q: 'Posso usar APIs de IA gratuitas com OpenAI SDK, Anthropic Claude Code, Cursor e MCP?',
    faq4ATemplate:
      'Sim. O Wireseal expõe OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), Anthropic Messages nativo ({apiUrl}/v1/messages para Claude Code), Streamable HTTP MCP ({apiUrl}/mcp), Calibrated Decisions (/v1/decisions) e endpoints multimodais atrás de uma única chave wsl_live_ de $0.00 com 0% de taxa BYOK e proteção Anti-StealC contra chamadas indevidas de ferramentas.',
  },
  sandbox: {
    h1: 'Sandbox de API Sem Custo',
    subtitleBeforeUrl: 'Ambiente determinístico de testes em ',
    subtitleAfterUrl: '. Não requer chave de API, cartão de crédito nem altera qualquer estado da sua conta em produção.',
    endpointsHeading: 'Endpoints do Sandbox',
    colProtocol: 'Protocolo',
    colUrl: 'URL do Sandbox',
    colTestKey: 'Chave de teste (opcional)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Catálogo de modelos do Sandbox',
    authNone: 'Nenhuma (público)',
    quickTestHeading: 'Teste rápido (JSON, SSE e Recibos Ed25519)',
    quickTestBodyTemplate:
      'Cada resposta do sandbox define X-Wireseal-Sandbox: true, executa o mascaramento real de segredos :redact e assina um recibo Ed25519 verificável (X-Wireseal-Signature).',
    curlHeader: 'cURL — Completion OpenAI no Sandbox',
    navDevelopers: '← Portal da API e Desenvolvedores',
    navMintKey: 'Gerar chave de produção →',
    navVerify: 'Verificar recibo Ed25519 →',
  },
  about: {
    h1: 'Sobre o Wireseal',
    subtitle: 'Gateway de IA open-source verificado que unifica provedores gratuitos recorrentes sem cartão com 0% de taxa.',
    whyTitle: 'Por que o Wireseal',
    whyBody:
      'Os planos gratuitos de IA são fragmentados, sofrem com rate limits e podem fazer downgrades silenciosos. O Wireseal roteia chamadas OpenAI, Anthropic, Responses e MCP entre pools sem cartão com fixação estrita de modelo e failover opt-in Never-Stop.',
    quotasTitle: 'Cotas do usuário e 0% de taxa',
    quotasBody:
      'O Wireseal nunca revende tokens nem cobra sobrecarga em BYOK. Toda requisição roda nas suas próprias sessões OAuth em 1 clique, chaves BYOK criptografadas com AES-256-GCM ou pools remotos na nuvem sem cadastro (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Verificação criptográfica',
    verifyBodyBeforeLink:
      'As respostas emitem recibos Ed25519 baseados apenas em digests (zero texto de prompt), compactados a cada 15 min em um log RFC 6962 C2SP Merkle verificável em ',
    verifyBodyBetween: ' ou offline via ',
    licenseTitle: 'Licenciamento Open-Core',
    licenseBodyBeforeAgpl: 'Gateway, verificador e portal web são ',
    licenseBodyBetween: '; SDKs (@wireseal/sdk, Python wireseal) e CLI são ',
    licenseBodyAfterApache: '. Código-fonte: ',
    linkDevelopers: 'Portal do desenvolvedor →',
    linkSecurity: 'Segurança →',
    linkContact: 'Contato →',
  },
  contact: {
    h1: 'Contato e Suporte',
    subtitle: 'Suporte open-source direto, sugestões de provedores e divulgação responsável de vulnerabilidades.',
    emailTitle: 'E-mail',
    emailSub: 'Ajuda com conta, bolsas, OAuth ou patrocínios',
    bugsTitle: 'Bugs e sugestões de provedores',
    bugsSub: 'Rastreador público de issues e perguntas da comunidade',
    securityTitle: 'Divulgação de segurança',
    securitySub: 'Reporte privado para falhas criptográficas ou do cofre',
    updatesTitle: 'Novidades e status',
    updatesSub: 'Notas de versão e telemetria de uptime em tempo real',
  },
  security: {
    h1: 'Arquitetura de Segurança',
    subtitle: 'Verificação criptográfica de respostas, chaves criptografadas do usuário e defesas fail-closed no gateway.',
    receiptsTitle: 'Recibos Ed25519 e Tiles C2SP Merkle',
    receiptsBodyBeforeJwks:
      'As respostas assinam digests SHA-256 de requisição/resposta, origem fixada e slug do modelo atendido. Chaves públicas: ',
    receiptsBodyAnd: ' e ',
    receiptsBodyMid: '. Recibos persistidos são compactados a cada 15 min em tiles RFC 6962 verificáveis em ',
    receiptsBodyOr: ' ou ',
    firewallTitle: 'Firewall de ferramentas Anti-StealC',
    firewallBody:
      'Toda chamada de ferramenta do upstream é validada contra as ferramentas exatas declaradas na sua requisição. Invocações não declaradas são bloqueadas antes de chegarem ao seu IDE ou agente, e JSON malformado é sinalizado nos headers e recibos.',
    ssrfTitle: 'SSRF e origens fixadas',
    ssrfBody:
      'O tráfego de saída para upstreams é restrito por allowlist a origens HTTPS auditadas de provedores, com redirecionamentos bloqueados em trocas de credenciais e faixas de IP privadas rejeitadas.',
    vaultTitle: 'Hash de chaves e cofre AES-256-GCM',
    vaultBodyBeforeCode: 'As chaves Wireseal (',
    vaultBodyAfterCode:
      ') são armazenadas apenas como hashes SHA-256. As chaves de provedores usam AES-256-GCM com IV exclusivo por registro, e os pipelines de build limpam segredos de servidor antes do deploy.',
    reportTitle: 'Reporte de vulnerabilidades',
    reportBodyBeforeEmail: 'Reporte problemas de segurança de forma responsável para ',
    reportBodyAfterEmail: ' com passos para reprodução. Nunca anexe chaves reais ou segredos privados.',
  },
};
