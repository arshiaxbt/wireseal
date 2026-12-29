// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const frPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Passerelle IA gratuite open source vérifiée',
      absoluteTitle: true,
      description:
        'Reprise auto sur les 429 OpenAI/Anthropic/Gemini via des fournisseurs IA sans carte, reçus Ed25519, transparence RFC 6962 et 0 % BYOK.',
      ogAlt:
        'Wireseal — Passerelle API IA gratuite vérifiée cryptographiquement avec reçus Ed25519 et 0 % BYOK',
    },
    '/models': {
      title: 'Modèles IA gratuits vérifiés — LLM & médias',
      description:
        'Comparez les modèles IA gratuits vérifiés sans carte : LLM, Décision, Image, Audio, 3D et RAG avec reçus cryptographiques Ed25519.',
      ogAlt: 'Wireseal — Modèles IA gratuits vérifiés',
    },
    '/chat': {
      title: 'Chat IA — Streaming direct vérifié Ed25519',
      description:
        'Streamez des modèles IA gratuits dans votre navigateur sans carte avec historique IndexedDB local, Vision, OCR, /imagine et reçus Ed25519.',
      ogAlt: 'Espace de discussion IA Wireseal',
    },
    '/keys': {
      title: 'Clés API & coffre BYOK chiffré',
      description:
        'Créez des clés wsl_live_ gratuites avec OAuth 1 clic, coffre BYOK AES-256-GCM, combos de bascule et 0 % de frais sur des fournisseurs sans carte.',
      ogAlt: 'Wireseal — Clés API & coffre BYOK chiffré',
    },
    '/verify': {
      title: 'Centre d’authenticité & vérificateur de reçus',
      description:
        'Vérifiez hors ligne les reçus Ed25519 et preuves Merkle C2SP RFC 6962 dans votre navigateur, suivez la dérive en direct et JWKS sur {models} modèles.',
      ogAlt: 'Wireseal — Centre d’authenticité & vérificateur de reçus Ed25519',
    },
    '/connect': {
      title: 'Guide Wireseal — Serveur MCP, SDK & CLI',
      description:
        'Serveur MCP Wireseal, SDK TypeScript/Python, CLI, Claude Code, Cursor, Cline et config OpenAI/Anthropic sur {models} modèles IA gratuits.',
      ogAlt: 'Guide de connexion Wireseal pour OpenAI, Anthropic, Claude Code & MCP',
    },
    '/status': {
      title: 'Registre des modèles & statut en direct',
      description:
        'Statut en direct de {models} modèles IA gratuits sur {providers} fournisseurs sans carte : uptime 24h, TTFT p50, quantification, ZDR et resets.',
      ogAlt: 'Wireseal — Registre des modèles & statut en direct',
    },
    '/observatory': {
      title: 'Observatoire IA gratuite — Vitesse & fiabilité',
      description:
        'TTFT p50/p95 24h en direct, débit, taux de succès et télémétrie 429 sur les fournisseurs IA gratuits sans carte du routage dynamique.',
      ogAlt: 'Wireseal — Observatoire IA gratuite : vitesse, TTFT & fiabilité 429 en direct',
    },
    '/pricing': {
      title: 'Tarifs — Passerelle à $0.00 & 0 % BYOK',
      description:
        'Wireseal est à $0.00/mois avec 0 % de frais BYOK sur {models} modèles vérifiés et {providers} fournisseurs sans carte. Préavis avant tout changement.',
      ogAlt: 'Tarifs Wireseal — Passerelle à $0.00 & 0 % BYOK',
    },
    '/free-ai-api': {
      title: 'APIs IA gratuites — Fournisseurs sans carte',
      description:
        'Comparez les APIs IA récurrentes à $0.00 sans carte : 0 % BYOK, routage ZDR fail-closed, bascule automatique et reçus Ed25519.',
      ogAlt: 'APIs IA gratuites — Fournisseurs sans carte récurrents & modèles vérifiés sur Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Environnement de test $0 · Wireseal',
      absoluteTitle: true,
      description:
        'Testez OpenAI, Anthropic (/v1/messages), Responses, streaming SSE, :redact et reçus Ed25519 sur sandbox.wireseal.dev sans identifiants.',
      ogAlt: 'Sandbox API gratuite Wireseal',
    },
    '/about': {
      title: 'À propos de Wireseal — Passerelle IA vérifiée',
      description:
        'Passerelle IA open source (AGPL-3.0-only/Apache-2.0) unifiant des fournisseurs sans carte à $0.00, 0 % BYOK, reçus Ed25519 et journaux C2SP.',
      ogAlt: 'À propos de Wireseal',
    },
    '/contact': {
      title: 'Contact & support — Wireseal',
      absoluteTitle: true,
      description:
        'Contactez Wireseal via support@wireseal.dev, GitHub Issues, avis de sécurité privés ou X (@Wireseal). Support open source direct, sans commercial.',
      ogAlt: 'Contacter Wireseal',
    },
    '/security': {
      title: 'Architecture de sécurité & preuves Ed25519',
      description:
        'Sécurité Wireseal : reçus signés Ed25519, tuiles Merkle C2SP RFC 6962, pare-feu d’outils Anti-StealC, coffre AES-256-GCM et filtres SSRF.',
      ogAlt: 'Architecture de sécurité Wireseal',
    },
  },
  pricing: {
    h1: 'Tarifs & politique zéro frais',
    subtitleBeforePrice: 'Wireseal est à ',
    subtitlePrice: '$0.00/mois',
    subtitleMiddle: ' avec ',
    subtitleMarkup: '0 % de majoration BYOK',
    subtitleAfterMarkup:
      ' et sans carte bancaire requise. Un préavis sera communiqué avant toute modification de la politique tarifaire.',
    ctaMintKey: 'Créer une clé gratuite ($0.00)',
    ctaBrowseModels: 'Parcourir les modèles',
    hostedTitle: 'Passerelle publique hébergée',
    hostedPrice: '$0.00 / mois',
    hostedDescBeforeHeader:
      'Utilisez OAuth 1 clic, des clés BYOK chiffrées (jusqu’à {maxCreds} emplacements), des pools cloud sans inscription ou des en-têtes sans état ',
    hostedDescAfterHeader: '.',
    hostedBullet1Strong: '0 % de majoration BYOK',
    hostedBullet1Rest: ' ($0.00 de frais)',
    hostedBullet2Template:
      '{total} modèles ({llms} LLM, {media} Médias, {decisions} Décision) sur {providers} fournisseurs',
    hostedBullet3Template:
      '{maxKeys} clés actives à portée limitée ({maxPerHour} nouvelles clés/heure, 1–120 RPM) · {maxPresets} combos personnalisés ({maxSteps} étapes)',
    hostedBullet4Prefix: 'Reçus Ed25519, journal Merkle C2SP, ',
    selfHostedTitle: 'Open Core auto-hébergé',
    selfHostedDesc:
      'Déployez passerelle, vérificateur et portail sur vos propres offres gratuites Cloudflare Workers & Neon Postgres (~48K req/jour).',
    selfHostedBullet1Label: 'Passerelle & portail : ',
    selfHostedBullet2Label: 'SDK TypeScript & Python + CLI : ',
    selfHostedBullet3: 'Aucun paywall entreprise ni fonctionnalité verrouillée',
    selfHostedBullet4Prefix: 'Vérification hors ligne via ',
    comparisonTitle: 'Comparatif des passerelles',
    comparisonAllLink: 'Tous les comparatifs →',
    colCapability: 'Fonctionnalité',
    rowByokMarkup: 'Majoration BYOK',
    rowByokWireseal: '0 % ($0.00)',
    rowByokOpenRouter: '5 % de frais au-delà de 25 000 $/mois d’inférence',
    rowByokLiteLlm: 'Auto-hébergé / entreprise payante',
    rowOnline: 'Recherche web en direct',
    rowOnlineWireseal: 'Incluse ($0.00)',
    rowOnlineOpenRouter: '$4 pour 1 000 résultats de recherche',
    rowOnlineLiteLlm: 'Intégration d’outil externe',
    rowProviders: 'Fournisseurs sans carte',
    rowProvidersWiresealTemplate: '{providers} pools récurrents + bascule',
    rowProvidersOpenRouter: '1 agrégateur (50 RPD à $0)',
    rowProvidersLiteLlm: 'Identifiants à gérer soi-même',
    rowProof: 'Preuve cryptographique',
    rowProofWireseal: 'Reçus Ed25519 + journal Merkle C2SP',
    rowProofNone: 'Aucune',
    policyTitle: 'Politique zéro frais',
    policyBodyBeforeTerms:
      'L’inférence s’exécute sur vos propres quotas gratuits connectés ou sur des pools sans inscription explicites. Consultez nos ',
    policyTerms: 'Conditions d’utilisation',
    policyAnd: ' et notre ',
    policyPrivacy: 'Politique de confidentialité',
    policyAfterPrivacy: ' avant toute utilisation en production.',
    supportTitle: 'Licence commerciale & soutien hébergement',
    supportLicenseBeforeCode: 'Besoin d’intégrer la passerelle ',
    supportLicenseAfterCode:
      ' dans un logiciel propriétaire ou d’un SLA commercial ? Contactez ',
    supportCryptoPrefix:
      'Soutien crypto facultatif pour aider à financer l’hébergement Cloudflare Workers & Postgres (ETH / USDC sur Ethereum, Base ou Arbitrum) : ',
  },
  freeAiApi: {
    breadcrumbHome: 'Accueil',
    breadcrumbCurrent: 'APIs gratuites',
    updatedPrefix: 'Mis à jour',
    h1: 'APIs IA gratuites — Fournisseurs sans carte',
    subtitleTemplate:
      'Une clé open source pour {providers} pools gratuits sans carte avec bascule auto, :zdr et reçus Ed25519.',
    ctaGetKey: 'Obtenir une clé gratuite',
    ctaAllModels: 'Tous les modèles',
    kpiCostLabel: 'Coût & frais',
    kpiPoolsLabel: 'Pools sans carte',
    kpiPoolsValueTemplate: '{providers} fournisseurs',
    kpiZdrLabel: 'Pools ZDR gratuits',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protocoles',
    quickstartHeading: 'Démarrage rapide',
    quickstartAllConfigs: 'Toutes les configs SDK & IDE →',
    quickstartCliCaption: 'Configuration auto des outils de code',
    hubsHeading: 'Parcourir par famille de modèles ou modalité',
    topModelsHeading: 'Meilleurs modèles gratuits',
    browseAllModelsTemplate: 'Voir les {total} modèles →',
    colModel: 'Modèle',
    colContext: 'Contexte',
    colSpeed: 'Vitesse',
    colPools: 'Pools',
    colPrivacy: 'Confidentialité',
    nonZdr: 'Non-ZDR',
    useZdr: 'Utilisez :zdr',
    guidesCompareHeading: 'Guides de configuration & comparatifs',
    allGuidesLink: 'Tous les guides →',
    allCompareLink: 'Tous les comparatifs →',
    faqSectionHeading: 'Répertoire des fournisseurs & FAQ',
    openProvidersLink: 'Ouvrir /providers →',
    allProvidersSummaryTemplate: 'Les {providers} fournisseurs gratuits sans carte & quotas',
    colProvider: 'Fournisseur',
    colAccess: 'Accès',
    colFreeLimits: 'Limites gratuites',
    colModels: 'Modèles',
    faq1Q: 'Quelles APIs IA sont gratuites sans carte bancaire ?',
    faq1ATemplate:
      'Wireseal recense des fournisseurs IA récurrents à $0.00 sans carte ni piège de crédits de départ épuisables : pools OAuth 1 clic ({oauthNames}), pools cloud distants sans inscription (AI Horde, BlockRun, Kilo Gateway) et offres BYOK gratuites récurrentes telles que Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD et Cohere Trial.',
    faq2Q: 'Comment éviter d’atteindre les limites de débit des APIs IA gratuites ?',
    faq2ATemplate:
      'Cumulez plusieurs pools sans carte derrière une clé Wireseal wsl_live_ à 0 % de frais BYOK (jusqu’à {maxCreds} emplacements chiffrés AES-256-GCM dans /keys) et ajoutez :never-stop ou appelez wireseal/never-stop. Lorsqu’un fournisseur renvoie HTTP 402 ou 429, Wireseal bascule vers un autre fournisseur sain, tandis que :compact réduit les traces répétitives et :cache sert les requêtes identiques depuis Cloudflare Edge Cache sans consommer de quota.',
    faq3Q: 'Quelles APIs LLM gratuites prennent en charge Zero Data Retention (ZDR) ?',
    faq3ATemplate:
      'Wireseal assure un routage Zero Data Retention fail-closed (aucun entraînement, aucune conservation des prompts) sur les fournisseurs ZDR gratuits éligibles dont {zdrNames}. L’ajout de :zdr (ou l’option ZDR uniquement sur une clé virtuelle) renvoie HTTP 422 (zdr_route_unavailable) si aucune route ZDR n’existe, et se combine avec le masquage RAM :redact et les reçus Ed25519 compactés toutes les 15 min dans un journal Merkle C2SP.',
    faq4Q: 'Puis-je utiliser ces APIs IA gratuites avec OpenAI SDK, Anthropic Claude Code, Cursor et MCP ?',
    faq4ATemplate:
      'Oui. Wireseal expose OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), Anthropic Messages natif ({apiUrl}/v1/messages pour Claude Code), MCP Streamable HTTP ({apiUrl}/mcp), Calibrated Decisions (/v1/decisions) et les endpoints multimodaux derrière une seule clé wsl_live_ à $0.00, 0 % BYOK et protection d’outils Anti-StealC.',
  },
  sandbox: {
    h1: 'Sandbox API à coût zéro',
    subtitleBeforeUrl: 'Environnement de test déterministe sur ',
    subtitleAfterUrl: '. Aucune clé API, aucune carte bancaire et aucune modification de compte de production.',
    endpointsHeading: 'Endpoints Sandbox',
    colProtocol: 'Protocole',
    colUrl: 'URL Sandbox',
    colTestKey: 'Clé de test (optionnelle)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Catalogue de modèles Sandbox',
    authNone: 'Aucune (public)',
    quickTestHeading: 'Test rapide (JSON, SSE & reçus Ed25519)',
    quickTestBodyTemplate:
      'Chaque réponse sandbox définit X-Wireseal-Sandbox: true, exécute le vrai masquage de secrets :redact et signe un reçu Ed25519 vérifiable (X-Wireseal-Signature).',
    curlHeader: 'cURL — Complétion OpenAI Sandbox',
    navDevelopers: '← Portail API & développeurs',
    navMintKey: 'Créer une clé de production →',
    navVerify: 'Vérifier un reçu Ed25519 →',
  },
  about: {
    h1: 'À propos de Wireseal',
    subtitle: 'Passerelle IA open source vérifiée unifiant des fournisseurs gratuits sans carte récurrents à 0 % de frais.',
    whyTitle: 'Pourquoi Wireseal',
    whyBody:
      'Les offres IA gratuites sont fragmentées, soumises à des limites strictes et exposées aux rétrogradations silencieuses. Wireseal route les appels OpenAI, Anthropic, Responses et MCP sur des pools sans carte avec épinglage strict des modèles et bascule Never-Stop optionnelle.',
    quotasTitle: 'Quotas contrôlés par l’utilisateur & 0 % de frais',
    quotasBody:
      'Wireseal ne revend jamais de tokens et n’ajoute aucune commission BYOK. Chaque requête utilise vos propres sessions OAuth 1 clic, vos clés BYOK chiffrées en AES-256-GCM ou des pools cloud sans inscription (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Vérification cryptographique',
    verifyBodyBeforeLink:
      'Les réponses émettent des reçus Ed25519 basés uniquement sur des empreintes (aucun prompt en clair), compactés toutes les 15 min dans un journal Merkle C2SP RFC 6962 vérifiable sur ',
    verifyBodyBetween: ' ou hors ligne via ',
    licenseTitle: 'Licences Open Core',
    licenseBodyBeforeAgpl: 'La passerelle, le vérificateur et le portail web sont sous ',
    licenseBodyBetween: ' ; les SDK (@wireseal/sdk, Python wireseal) et la CLI sont sous ',
    licenseBodyAfterApache: '. Code source : ',
    linkDevelopers: 'Portail développeurs →',
    linkSecurity: 'Sécurité →',
    linkContact: 'Contact →',
  },
  contact: {
    h1: 'Contact & support',
    subtitle: 'Support open source direct, propositions de fournisseurs et divulgations de sécurité.',
    emailTitle: 'E-mail',
    emailSub: 'Aide compte, subventions, OAuth ou sponsoring',
    bugsTitle: 'Bugs & suggestions de fournisseurs',
    bugsSub: 'Suivi public des tickets et Q&R communautaires',
    securityTitle: 'Divulgation de sécurité',
    securitySub: 'Signalement privé pour les failles cryptographiques ou du coffre',
    updatesTitle: 'Mises à jour & statut',
    updatesSub: 'Notes de version et télémétrie de disponibilité en direct',
  },
  security: {
    h1: 'Architecture de sécurité',
    subtitle: 'Vérification cryptographique des réponses, clés chiffrées et défenses fail-closed de la passerelle.',
    receiptsTitle: 'Reçus Ed25519 & tuiles Merkle C2SP',
    receiptsBodyBeforeJwks:
      'Les réponses signent les empreintes SHA-256 requête/réponse, l’origine épinglée et le slug du modèle servi. Clés publiques : ',
    receiptsBodyAnd: ' et ',
    receiptsBodyMid: '. Les reçus persistés sont compactés toutes les 15 min en tuiles RFC 6962 vérifiables sur ',
    receiptsBodyOr: ' ou ',
    firewallTitle: 'Pare-feu d’outils Anti-StealC',
    firewallBody:
      'Chaque appel d’outil en amont est vérifié par rapport aux outils exactement déclarés dans votre requête. Les invocations non déclarées sont bloquées avant d’atteindre votre IDE ou agent, et tout JSON malformé est signalé dans les en-têtes et les reçus.',
    ssrfTitle: 'SSRF & origines épinglées',
    ssrfBody:
      'Les appels sortants sont strictement limités à une liste blanche d’origines HTTPS auditées, avec redirections désactivées lors des échanges d’identifiants et rejet des plages IP privées.',
    vaultTitle: 'Hachage des clés & coffre AES-256-GCM',
    vaultBodyBeforeCode: 'Les clés Wireseal (',
    vaultBodyAfterCode:
      ') sont stockées uniquement sous forme de hachages SHA-256. Les clés fournisseurs utilisent AES-256-GCM avec un IV unique par enregistrement, et nos pipelines nettoient les secrets serveur avant déploiement.',
    reportTitle: 'Signaler une vulnérabilité',
    reportBodyBeforeEmail: 'Signalez de manière responsable tout problème de sécurité à ',
    reportBodyAfterEmail: ' avec les étapes de reproduction. N’incluez jamais de clés actives ni de secrets privés.',
  },
};
