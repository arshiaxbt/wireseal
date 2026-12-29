// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const dePages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Open-Source-Gateway für kostenlose KI',
      absoluteTitle: true,
      description:
        'Auto-Failover bei OpenAI/Anthropic/Gemini-429s über Zero-Card-KI-Anbieter mit Ed25519-Belegen, RFC 6962-Transparenz und 0 % BYOK-Aufschlag.',
      ogAlt:
        'Wireseal — Kryptografisch verifiziertes Gratis-KI-API-Gateway mit Ed25519-Belegen und 0 % BYOK-Aufschlag',
    },
    '/models': {
      title: 'Verifizierte kostenlose KI-Modelle — LLMs & Medien',
      description:
        'Vergleiche live verifizierte Gratis-KI-Modelle ohne Kreditkarte: LLMs, Decision, Bild, Audio, 3D und RAG mit Ed25519-Belegen.',
      ogAlt: 'Wireseal — Verifizierte kostenlose KI-Modelle',
    },
    '/chat': {
      title: 'KI-Chat — Direktes Ed25519-verifiziertes Streaming',
      description:
        'Streame kostenlose KI-Modelle im Browser über Zero-Card-Anbieter mit lokalem IndexedDB-Verlauf, Vision, OCR, /imagine und Ed25519-Belegen.',
      ogAlt: 'Wireseal KI-Chat-Workspace',
    },
    '/keys': {
      title: 'API-Keys & verschlüsselter BYOK-Vault',
      description:
        'Erstelle kostenlose wsl_live_-Keys mit 1-Klick-OAuth, AES-256-GCM-BYOK-Vault, Failover-Kombos und 0 % Aufschlag ohne Kreditkarte.',
      ogAlt: 'Wireseal API-Keys & verschlüsselter BYOK-Vault',
    },
    '/verify': {
      title: 'Echtheitszentrum & Ed25519-Belegprüfer',
      description:
        'Prüfe Ed25519-Belege & RFC 6962 C2SP-Merkle-Proofs offline im Browser und inspiziere Live-Drift-Telemetrie & JWKS für {models} Modelle.',
      ogAlt: 'Wireseal Echtheitszentrum & Ed25519-Belegprüfer',
    },
    '/connect': {
      title: 'Wireseal MCP-Server, SDK & CLI Setup-Guide',
      description:
        'Wireseal MCP-Server, TypeScript/Python-SDK, CLI, Claude Code, Cursor, Cline und OpenAI/Anthropic-Setup für {models} kostenlose KI-Modelle.',
      ogAlt: 'Wireseal Setup-Guide für OpenAI, Anthropic, Claude Code & MCP',
    },
    '/status': {
      title: 'Live-Modellregister & Verfügbarkeit',
      description:
        'Live-Status für {models} kostenlose KI-Modelle bei {providers} Zero-Card-Anbietern: 24h-Uptime, p50 TTFT, Quantisierung, ZDR & Reset-Uhren.',
      ogAlt: 'Wireseal Live-Modellregister & Status',
    },
    '/observatory': {
      title: 'Free-AI-Observatorium — Tempo & Stabilität',
      description:
        'Live-24h-p50/p95-TTFT, Durchsatz, Erfolgsrate und 429-Telemetrie über kostenlose Zero-Card-KI-Anbieter für dynamisches Routing.',
      ogAlt: 'Wireseal Free-AI-Observatorium — Live-Tempo, TTFT & 429-Zuverlässigkeit',
    },
    '/pricing': {
      title: 'Preise — $0.00 Gateway & 0 % BYOK-Aufschlag',
      description:
        'Wireseal kostet $0.00/Monat mit 0 % BYOK-Aufschlag über {models} Modelle und {providers} Zero-Card-Anbieter. Vorankündigung bei Gebührenänderungen.',
      ogAlt: 'Wireseal Preise — $0.00 Gateway & 0 % BYOK-Aufschlag',
    },
    '/free-ai-api': {
      title: 'Kostenlose KI-APIs — Anbieter ohne Kreditkarte',
      description:
        'Vergleiche wiederkehrende $0.00-KI-APIs ohne Kreditkarte — 0 % BYOK-Aufschlag, Fail-Closed-ZDR-Routing, Auto-Failover und Ed25519-Belege.',
      ogAlt: 'Kostenlose KI-APIs — Wiederkehrende Anbieter ohne Kreditkarte & verifizierte Modelle auf Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Kostenlose Testumgebung · Wireseal',
      absoluteTitle: true,
      description:
        'Teste OpenAI, Anthropic (/v1/messages), Responses, SSE-Streaming, :redact & Ed25519-Belege auf sandbox.wireseal.dev ohne Zugangsdaten.',
      ogAlt: 'Wireseal Zero-Spend API-Sandbox',
    },
    '/about': {
      title: 'Über Wireseal — Open-Core-KI-Gateway',
      description:
        'Open-Source-KI-Gateway (AGPL-3.0-only/Apache-2.0) für Zero-Card-$0.00-Anbieter mit 0 % BYOK-Aufschlag, Ed25519-Belegen und C2SP-Merkle-Logs.',
      ogAlt: 'Über Wireseal',
    },
    '/contact': {
      title: 'Kontakt & Support — Wireseal',
      absoluteTitle: true,
      description:
        'Kontaktiere Wireseal über support@wireseal.dev, GitHub Issues, private Security Advisories oder X (@Wireseal). Open-Source-Support ohne Vertrieb.',
      ogAlt: 'Kontakt zu Wireseal',
    },
    '/security': {
      title: 'Sicherheitsarchitektur & Ed25519-Nachweise',
      description:
        'Wireseal-Sicherheit: Ed25519-Belege, RFC 6962 C2SP-Merkle-tlog-tiles, Anti-StealC-Tool-Firewall, AES-256-GCM-Vault und SSRF-Schutz.',
      ogAlt: 'Wireseal Sicherheitsarchitektur',
    },
  },
  pricing: {
    h1: 'Preise & Zero-Fee-Richtlinie',
    subtitleBeforePrice: 'Wireseal kostet ',
    subtitlePrice: '$0.00/Monat',
    subtitleMiddle: ' mit ',
    subtitleMarkup: '0 % BYOK-Aufschlag',
    subtitleAfterMarkup:
      ' und ohne Kreditkarte. Vor jeder Änderung der Gebührenrichtlinie erfolgt eine rechtzeitige Vorankündigung.',
    ctaMintKey: 'Gratis-Key erstellen ($0.00)',
    ctaBrowseModels: 'Modelle durchsuchen',
    hostedTitle: 'Gehostetes öffentliches Gateway',
    hostedPrice: '$0.00 / Monat',
    hostedDescBeforeHeader:
      'Nutze 1-Klick-OAuth, verschlüsselte BYOK-Keys (bis zu {maxCreds} Slots), Zero-Signup-Cloud-Pools oder zustandslose ',
    hostedDescAfterHeader: '-Header.',
    hostedBullet1Strong: '0 % BYOK-Aufschlag',
    hostedBullet1Rest: ' ($0.00 Gebühr)',
    hostedBullet2Template:
      '{total} Modelle ({llms} LLMs, {media} Medien, {decisions} Decision) bei {providers} Anbietern',
    hostedBullet3Template:
      '{maxKeys} aktive Scoped-Keys ({maxPerHour} neue Keys pro Stunde, 1–120 RPM) · {maxPresets} eigene Kombos ({maxSteps} Schritte)',
    hostedBullet4Prefix: 'Ed25519-Belege, C2SP-Merkle-Log, ',
    selfHostedTitle: 'Self-Hosted Open Core',
    selfHostedDesc:
      'Betreibe Gateway, Verifier und Portal auf deinen eigenen kostenlosen Cloudflare Workers- & Neon Postgres-Tarifen (~48K Anfr./Tag).',
    selfHostedBullet1Label: 'Gateway & Portal: ',
    selfHostedBullet2Label: 'TypeScript- & Python-SDKs + CLI: ',
    selfHostedBullet3: 'Keine Enterprise-Paywalls oder Feature-Sperren',
    selfHostedBullet4Prefix: 'Offline-Verifizierung über ',
    comparisonTitle: 'Gateway-Vergleich',
    comparisonAllLink: 'Alle Vergleiche →',
    colCapability: 'Funktion',
    rowByokMarkup: 'BYOK-Aufschlag',
    rowByokWireseal: '0 % ($0.00)',
    rowByokOpenRouter: '5 % Gebühr ab 25.000 $/Monat Inferenz',
    rowByokLiteLlm: 'Self-Hosted / kostenpflichtige Enterprise-Lizenz',
    rowOnline: 'Live-Websuche',
    rowOnlineWireseal: 'Inklusive ($0.00)',
    rowOnlineOpenRouter: '$4 pro 1.000 Suchergebnisse',
    rowOnlineLiteLlm: 'Externe Tool-Integration',
    rowProviders: 'Anbieter ohne Kreditkarte',
    rowProvidersWiresealTemplate: '{providers} wiederkehrende Pools + Failover',
    rowProvidersOpenRouter: '1 Aggregator (50 RPD bei $0)',
    rowProvidersLiteLlm: 'Eigene Zugangsdaten',
    rowProof: 'Kryptografischer Nachweis',
    rowProofWireseal: 'Ed25519-Belege + C2SP-Merkle-Log',
    rowProofNone: 'Keiner',
    policyTitle: 'Zero-Fee-Richtlinie',
    policyBodyBeforeTerms:
      'Die Inferenz läuft über deine eigenen verbundenen Free-Tier-Kontingente oder explizite Zero-Signup-Pools. Lies vor dem Produktiveinsatz unsere ',
    policyTerms: 'Nutzungsbedingungen',
    policyAnd: ' und ',
    policyPrivacy: 'Datenschutzerklärung',
    policyAfterPrivacy: ' durch.',
    supportTitle: 'Kommerzielle Lizenz & Hosting-Unterstützung',
    supportLicenseBeforeCode: 'Möchtest du das ',
    supportLicenseAfterCode:
      '-Gateway in proprietäre Software einbetten oder benötigst ein kommerzielles SLA? Kontaktiere ',
    supportCryptoPrefix:
      'Freiwillige Krypto-Unterstützung für die Cloudflare Workers- & Postgres-Hostingkosten (ETH / USDC auf Ethereum, Base oder Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Startseite',
    breadcrumbCurrent: 'Gratis-APIs',
    updatedPrefix: 'Aktualisiert',
    h1: 'Kostenlose KI-APIs — Anbieter ohne Kreditkarte',
    subtitleTemplate:
      'Ein Open-Source-Key für {providers} kostenlose Zero-Card-Pools mit Auto-Failover, :zdr und Ed25519-Belegen.',
    ctaGetKey: 'Gratis-Key holen',
    ctaAllModels: 'Alle Modelle',
    kpiCostLabel: 'Kosten & Aufschlag',
    kpiPoolsLabel: 'Zero-Card-Pools',
    kpiPoolsValueTemplate: '{providers} Anbieter',
    kpiZdrLabel: 'Gratis-ZDR-Pools',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protokolle',
    quickstartHeading: 'Schnellstart',
    quickstartAllConfigs: 'Alle SDK- & IDE-Configs →',
    quickstartCliCaption: 'Coding-Tools automatisch einrichten',
    hubsHeading: 'Nach Modellfamilie oder Modalität durchsuchen',
    topModelsHeading: 'Top-Gratis-Modelle',
    browseAllModelsTemplate: 'Alle {total} Modelle ansehen →',
    colModel: 'Modell',
    colContext: 'Kontext',
    colSpeed: 'Tempo',
    colPools: 'Pools',
    colPrivacy: 'Datenschutz',
    nonZdr: 'Kein ZDR',
    useZdr: ':zdr verwenden',
    guidesCompareHeading: 'Setup-Anleitungen & Gateway-Vergleiche',
    allGuidesLink: 'Alle Anleitungen →',
    allCompareLink: 'Alle Vergleiche →',
    faqSectionHeading: 'Anbieterverzeichnis & FAQ',
    openProvidersLink: '/providers öffnen →',
    allProvidersSummaryTemplate: 'Alle {providers} kostenlosen Anbieter ohne Kreditkarte & Kontingente',
    colProvider: 'Anbieter',
    colAccess: 'Zugang',
    colFreeLimits: 'Gratis-Limits',
    colModels: 'Modelle',
    faq1Q: 'Welche KI-APIs sind ohne Kreditkarte kostenlos?',
    faq1ATemplate:
      'Wireseal listet wiederkehrende $0.00-KI-Anbieter ohne Kreditkarte und ohne einmalige Startguthaben-Fallen. Dazu gehören 1-Klick-OAuth-Pools ({oauthNames}), Zero-Signup-Remote-Cloud-Pools (AI Horde, BlockRun, Kilo Gateway) sowie wiederkehrende kostenlose BYOK-Tarife wie Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD und Cohere Trial.',
    faq2Q: 'Wie vermeidet man Rate-Limits bei kostenlosen KI-APIs?',
    faq2ATemplate:
      'Bündle mehrere Zero-Card-Pools hinter einem Wireseal wsl_live_-Key mit 0 % BYOK-Aufschlag (bis zu {maxCreds} AES-256-GCM-verschlüsselte Slots unter /keys) und hänge :never-stop an oder nutze wireseal/never-stop. Liefert ein Upstream HTTP 402 oder 429, wechselt Wireseal automatisch auf einen gesunden Anbieter, während :compact wiederholte Stacktraces kürzt und :cache deterministische Wiederholungen aus dem Cloudflare Edge Cache ohne Upstream-Kontingent ausliefert.',
    faq3Q: 'Welche kostenlosen LLM-APIs unterstützen Zero Data Retention (ZDR)?',
    faq3ATemplate:
      'Wireseal routet Fail-Closed Zero Data Retention (kein Training, keine Prompt-Speicherung) über qualifizierte kostenlose ZDR-Anbieter, darunter {zdrNames}. Das Anhängen von :zdr (oder Aktivieren von Nur-ZDR auf einem Scoped Virtual Key) liefert HTTP 422 (zdr_route_unavailable), falls keine ZDR-Route verfügbar ist, und kombiniert sich mit RAM-only :redact-Geheimnisbereinigung sowie Ed25519-Belegen im 15-Min.-C2SP-Merkle-Log.',
    faq4Q: 'Kann ich kostenlose KI-APIs mit OpenAI SDK, Anthropic Claude Code, Cursor und MCP nutzen?',
    faq4ATemplate:
      'Ja. Wireseal bietet OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), native Anthropic Messages ({apiUrl}/v1/messages für Claude Code), Streamable HTTP MCP ({apiUrl}/mcp), Calibrated Decisions (/v1/decisions) und multimodale Endpoints hinter einem einzigen $0.00 wsl_live_-Key mit 0 % BYOK-Aufschlag und Anti-StealC-Tool-Call-Schutz.',
  },
  sandbox: {
    h1: 'Zero-Spend API-Sandbox',
    subtitleBeforeUrl: 'Deterministische Testumgebung unter ',
    subtitleAfterUrl: '. Kein API-Key, keine Kreditkarte und keine Änderung an Produktivkonten erforderlich.',
    endpointsHeading: 'Sandbox-Endpoints',
    colProtocol: 'Protokoll',
    colUrl: 'Sandbox-URL',
    colTestKey: 'Test-Key (optional)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Sandbox-Modellkatalog',
    authNone: 'Keiner (öffentlich)',
    quickTestHeading: 'Schnelltest (JSON, SSE & Ed25519-Belege)',
    quickTestBodyTemplate:
      'Jede Sandbox-Antwort setzt X-Wireseal-Sandbox: true, führt echtes :redact-Maskieren von Geheimnissen aus und signiert einen verifizierbaren Ed25519-Beleg (X-Wireseal-Signature).',
    curlHeader: 'cURL — OpenAI-Sandbox-Completion',
    navDevelopers: '← API- & Entwicklerportal',
    navMintKey: 'Produktiv-Key erstellen →',
    navVerify: 'Ed25519-Beleg prüfen →',
  },
  about: {
    h1: 'Über Wireseal',
    subtitle: 'Open-Source-KI-Gateway mit kryptografischer Prüfung für wiederkehrende Zero-Card-Anbieter bei 0 % Aufschlag.',
    whyTitle: 'Warum Wireseal',
    whyBody:
      'Kostenlose KI-Tarife sind verstreut, streng limitiert und anfällig für stille Modellwechsel. Wireseal routet OpenAI-, Anthropic-, Responses- und MCP-Aufrufe über Zero-Card-Pools mit striktem Modell-Pinning und optionalem Never-Stop-Failover.',
    quotasTitle: 'Eigene Kontingente & 0 % Gebühr',
    quotasBody:
      'Wireseal verkauft keine Tokens weiter und erhebt keinen BYOK-Aufschlag. Jede Anfrage läuft über deine eigenen 1-Klick-OAuth-Sitzungen, AES-256-GCM-verschlüsselte BYOK-Keys oder Zero-Signup-Remote-Cloud-Pools (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Kryptografische Verifizierung',
    verifyBodyBeforeLink:
      'Antworten erzeugen reine Digest-Ed25519-Belege (kein Prompt-Klartext), die alle 15 Min. in ein RFC 6962 C2SP-Merkle-Log kompaktiert werden — überprüfbar unter ',
    verifyBodyBetween: ' oder offline via ',
    licenseTitle: 'Open-Core-Lizenzierung',
    licenseBodyBeforeAgpl: 'Gateway, Verifier und Web-Portal stehen unter ',
    licenseBodyBetween: '; SDKs (@wireseal/sdk, Python wireseal) und CLI stehen unter ',
    licenseBodyAfterApache: '. Quellcode: ',
    linkDevelopers: 'Entwicklerportal →',
    linkSecurity: 'Sicherheit →',
    linkContact: 'Kontakt →',
  },
  contact: {
    h1: 'Kontakt & Support',
    subtitle: 'Direkter Open-Source-Support, Anbietervorschläge und Sicherheitsmeldungen.',
    emailTitle: 'E-Mail',
    emailSub: 'Kontohilfe, Förderungen, OAuth oder Sponsoring',
    bugsTitle: 'Bugs & Anbietervorschläge',
    bugsSub: 'Öffentlicher Issue-Tracker und Community-Q&A',
    securityTitle: 'Sicherheitsmeldung',
    securitySub: 'Vertrauliche Meldung von Kryptografie- oder Vault-Fehlern',
    updatesTitle: 'Updates & Status',
    updatesSub: 'Release-Notes und Live-Uptime-Telemetrie',
  },
  security: {
    h1: 'Sicherheitsarchitektur',
    subtitle: 'Kryptografische Antwortprüfung, verschlüsselte Nutzer-Keys und Fail-Closed-Schutzmaßnahmen.',
    receiptsTitle: 'Ed25519-Belege & C2SP-Merkle-Tiles',
    receiptsBodyBeforeJwks:
      'Antworten signieren SHA-256-Digests von Anfrage/Antwort, gepinnte Origin und das bediente Modell-Slug. Öffentliche Schlüssel: ',
    receiptsBodyAnd: ' und ',
    receiptsBodyMid: '. Gespeicherte Belege werden alle 15 Min. in RFC 6962-Tiles kompaktiert — überprüfbar unter ',
    receiptsBodyOr: ' oder ',
    firewallTitle: 'Anti-StealC-Tool-Firewall',
    firewallBody:
      'Jeder Upstream-Tool-Aufruf wird gegen die exakt in deiner Anfrage deklarierten Tools geprüft. Nicht deklarierte Aufrufe werden blockiert, bevor sie deine IDE oder deinen Agenten erreichen, und fehlerhaftes JSON wird in Headern und Belegen markiert.',
    ssrfTitle: 'SSRF & gepinnte Origins',
    ssrfBody:
      'Ausgehender Upstream-Traffic ist strikt auf geprüfte HTTPS-Anbieter-Origins beschränkt; Weiterleitungen sind beim Austausch von Zugangsdaten deaktiviert und private IP-Bereiche werden abgewiesen.',
    vaultTitle: 'Key-Hashing & AES-256-GCM-Vault',
    vaultBodyBeforeCode: 'Wireseal-Keys (',
    vaultBodyAfterCode:
      ') werden ausschließlich als SHA-256-Hashes gespeichert. Anbieter-Keys nutzen AES-256-GCM mit eigenem IV pro Eintrag, und Build-Pipelines bereinigen Server-Secrets vor jedem Deployment.',
    reportTitle: 'Schwachstellen melden',
    reportBodyBeforeEmail: 'Melde Sicherheitslücken verantwortungsvoll an ',
    reportBodyAfterEmail: ' inklusive Schritten zur Reproduktion. Hänge niemals aktive Keys oder private Geheimnisse an.',
  },
};
