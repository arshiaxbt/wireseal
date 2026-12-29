// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const esPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Pasarela Open-Source de API de IA Gratis',
      absoluteTitle: true,
      description:
        'Unifica proveedores de IA gratuitos sin tarjeta tras OpenAI, Anthropic y MCP con recuperación 429, recibos Ed25519 y 0% comisión BYOK.',
      ogAlt: 'Wireseal — Pasarela de API de IA gratis verificada con recibos Ed25519 y 0% BYOK',
    },
    '/models': {
      title: 'Modelos de IA Gratis Verificados — LLMs y Multimedia',
      description:
        'Explora y compara {models} modelos de IA gratis en {providers} proveedores sin tarjeta: LLMs, Decisión, Imagen, Audio, 3D y RAG con recibos Ed25519.',
      ogAlt: 'Wireseal — Modelos de IA Gratis Verificados',
    },
    '/chat': {
      title: 'Chat IA — Streaming Directo Verificado con Ed25519',
      description:
        'Chatea en tu navegador con modelos de IA gratis en proveedores sin tarjeta: historial local IndexedDB, Visión, OCR, /imagine y recibos Ed25519.',
      ogAlt: 'Espacio de Chat IA de Wireseal',
    },
    '/keys': {
      title: 'Claves API y Bóveda BYOK Cifrada',
      description:
        'Genera claves wsl_live_ gratis con OAuth en 1 clic, bóveda BYOK cifrada AES-256-GCM, combos de respaldo y 0% comisión en proveedores sin tarjeta.',
      ogAlt: 'Claves API y Bóveda BYOK de Wireseal',
    },
    '/verify': {
      title: 'Centro de Autenticidad y Verificador Ed25519',
      description:
        'Verifica recibos Ed25519 y pruebas Merkle RFC 6962 C2SP sin conexión en el navegador e inspecciona telemetría anti-intercambio en {models} modelos.',
      ogAlt: 'Centro de Autenticidad y Verificador Ed25519 de Wireseal',
    },
    '/connect': {
      title: 'Guía de Conexión Wireseal MCP, SDK y CLI',
      description:
        'Configura en un comando Claude Code, Cursor, Cline, servidor MCP y SDK de TypeScript/Python con {models} modelos de IA gratis verificados.',
      ogAlt: 'Guía de Conexión Wireseal para OpenAI, Anthropic, Claude Code y MCP',
    },
    '/status': {
      title: 'Estado en Vivo y Registro de Modelos',
      description:
        'Registro en vivo de {models} modelos de IA gratis en {providers} proveedores sin tarjeta: uptime 24h, TTFT p50, cuantización, ZDR y reinicio de cuota.',
      ogAlt: 'Estado en Vivo y Registro de Modelos de Wireseal',
    },
    '/observatory': {
      title: 'Observatorio de IA Gratis — Velocidad y Fiabilidad',
      description:
        'Telemetría 24h en vivo de TTFT p50/p95, rendimiento, tasa de éxito y 429 en proveedores gratuitos sin tarjeta.',
      ogAlt: 'Observatorio Wireseal de Velocidad y Fiabilidad',
    },
    '/pricing': {
      title: 'Precios — Pasarela $0.00 y 0% Comisión BYOK',
      description:
        'Wireseal cuesta $0.00/mes con 0% comisión BYOK en {models} modelos gratuitos verificados y {providers} proveedores sin tarjeta.',
      ogAlt: 'Precios de Wireseal — Pasarela $0.00 y 0% BYOK',
    },
    '/free-ai-api': {
      title: 'APIs de IA Gratis — Proveedores Recurrentes sin Tarjeta',
      description:
        'Compara APIs de IA gratis recurrentes ($0.00) sin tarjeta: 0% comisión BYOK, enrutamiento ZDR estricto, failover automático y recibos Ed25519.',
      ogAlt: 'APIs de IA Gratis sin Tarjeta en Wireseal',
    },
    '/sandbox': {
      title: 'Sandbox de Wireseal — Entorno de Pruebas sin Coste · Wireseal',
      absoluteTitle: true,
      description:
        'Prueba OpenAI, Anthropic (/v1/messages), Responses, SSE, :redact y recibos Ed25519 reales en sandbox.wireseal.dev sin credenciales.',
      ogAlt: 'Sandbox de API sin Coste de Wireseal',
    },
    '/about': {
      title: 'Acerca de Wireseal — Pasarela IA Open-Core Verificada',
      description:
        'Pasarela open-source AGPL-3.0/Apache-2.0 que unifica proveedores gratuitos sin tarjeta con 0% comisión BYOK, recibos Ed25519 y logs Merkle C2SP.',
      ogAlt: 'Acerca de Wireseal',
    },
    '/contact': {
      title: 'Contacto y Soporte — Wireseal',
      absoluteTitle: true,
      description:
        'Contacta con Wireseal vía support@wireseal.dev, GitHub Issues, avisos privados de seguridad o X (@Wireseal).',
      ogAlt: 'Contacto de Wireseal',
    },
    '/security': {
      title: 'Arquitectura de Seguridad y Pruebas Ed25519',
      description:
        'Arquitectura de seguridad de Wireseal: recibos firmados Ed25519, logs Merkle RFC 6962 C2SP, firewall Anti-StealC, bóveda AES-256-GCM y control SSRF.',
      ogAlt: 'Arquitectura de Seguridad de Wireseal',
    },
  },
  pricing: {
    h1: 'Precios y Política de Cero Comisiones',
    subtitleBeforePrice: 'Wireseal cuesta ',
    subtitlePrice: '$0.00/mes',
    subtitleMiddle: ' con ',
    subtitleMarkup: '0% comisión BYOK',
    subtitleAfterMarkup:
      ' y sin tarjeta de crédito. Se avisará con antelación ante cualquier cambio de política.',
    ctaMintKey: 'Generar Clave Gratis ($0.00)',
    ctaBrowseModels: 'Explorar Modelos',
    hostedTitle: 'Pasarela Pública Alojada',
    hostedPrice: '$0.00 / mes',
    hostedDescBeforeHeader:
      'Usa OAuth en 1 clic, claves BYOK cifradas (hasta {maxCreds} espacios), pools sin registro o cabeceras sin estado ',
    hostedDescAfterHeader: '.',
    hostedBullet1Strong: '0% comisión BYOK',
    hostedBullet1Rest: ' (tarifa $0.00)',
    hostedBullet2Template:
      '{total} modelos ({llms} LLMs, {media} Media, {decisions} Decisión) en {providers} proveedores',
    hostedBullet3Template:
      '{maxKeys} claves activas con alcance ({maxPerHour} nuevas por hora, 1–120 RPM) · {maxPresets} combos propios ({maxSteps} pasos)',
    hostedBullet4Prefix: 'Recibos Ed25519, registro Merkle C2SP, ',
    selfHostedTitle: 'Autoalojado Open-Core',
    selfHostedDesc:
      'Despliega pasarela, verificador y portal en tus propios niveles gratuitos de Cloudflare Workers y Neon Postgres (~48K pet./día).',
    selfHostedBullet1Label: 'Pasarela y portal: ',
    selfHostedBullet2Label: 'SDKs TypeScript/Python + CLI: ',
    selfHostedBullet3: 'Sin muros de pago empresariales ni bloqueos de funciones',
    selfHostedBullet4Prefix: 'Verificación sin conexión mediante ',
    comparisonTitle: 'Comparativa de Pasarelas',
    comparisonAllLink: 'Todas las comparativas →',
    colCapability: 'Capacidad',
    rowByokMarkup: 'Comisión BYOK',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: '5% por encima de $25,000/mes en inferencia',
    rowByokLiteLlm: 'Autoalojado / empresa de pago',
    rowOnline: 'Búsqueda Web en Vivo',
    rowOnlineWireseal: 'Incluida ($0.00)',
    rowOnlineOpenRouter: '$4 por cada 1.000 resultados',
    rowOnlineLiteLlm: 'Requiere herramienta externa',
    rowProviders: 'Proveedores sin Tarjeta',
    rowProvidersWiresealTemplate: '{providers} pools recurrentes + failover',
    rowProvidersOpenRouter: '1 agregador (50 pet./día en $0)',
    rowProvidersLiteLlm: 'Credenciales manuales',
    rowProof: 'Prueba Criptográfica',
    rowProofWireseal: 'Recibos Ed25519 + log Merkle C2SP',
    rowProofNone: 'Ninguna',
    policyTitle: 'Política de Cero Comisiones',
    policyBodyBeforeTerms:
      'La inferencia corre sobre tus propias cuotas gratuitas conectadas o pools explícitos sin registro. Revisa nuestros ',
    policyTerms: 'Términos de Servicio',
    policyAnd: ' y la ',
    policyPrivacy: 'Política de Privacidad',
    policyAfterPrivacy: ' antes de pasar a producción.',
    supportTitle: 'Licencia Comercial y Apoyo al Alojamiento',
    supportLicenseBeforeCode: '¿Necesitas integrar la pasarela ',
    supportLicenseAfterCode:
      ' en software propietario o buscas un SLA comercial? Escribe a ',
    supportCryptoPrefix:
      'Apoyo cripto opcional para cubrir el alojamiento en Cloudflare Workers y Postgres (ETH / USDC en Ethereum, Base o Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Inicio',
    breadcrumbCurrent: 'APIs Gratis',
    updatedPrefix: 'Actualizado',
    h1: 'APIs de IA Gratis — Proveedores sin Tarjeta',
    subtitleTemplate:
      'Una clave open-source para {providers} pools gratuitos sin tarjeta con failover automático, :zdr y recibos Ed25519.',
    ctaGetKey: 'Obtener Clave Gratis',
    ctaAllModels: 'Todos los Modelos',
    kpiCostLabel: 'Coste y Comisión',
    kpiPoolsLabel: 'Pools sin Tarjeta',
    kpiPoolsValueTemplate: '{providers} Proveedores',
    kpiZdrLabel: 'Pools ZDR Gratis',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protocolos',
    quickstartHeading: 'Inicio Rápido',
    quickstartAllConfigs: 'Todas las configs de SDK e IDE →',
    quickstartCliCaption: 'Configura herramientas de código automáticamente',
    hubsHeading: 'Explorar por Familia de Modelo o Modalidad',
    topModelsHeading: 'Principales Modelos Gratis',
    browseAllModelsTemplate: 'Ver los {total} modelos →',
    colModel: 'Modelo',
    colContext: 'Contexto',
    colSpeed: 'Velocidad',
    colPools: 'Pools',
    colPrivacy: 'Privacidad',
    nonZdr: 'No ZDR',
    useZdr: 'Usa :zdr',
    guidesCompareHeading: 'Guías de Configuración y Comparativas',
    allGuidesLink: 'Todas las Guías →',
    allCompareLink: 'Todas las Comparativas →',
    faqSectionHeading: 'Directorio de Proveedores y Preguntas Frecuentes',
    openProvidersLink: 'Abrir /providers →',
    allProvidersSummaryTemplate: 'Los {providers} proveedores gratuitos sin tarjeta y sus cuotas',
    colProvider: 'Proveedor',
    colAccess: 'Acceso',
    colFreeLimits: 'Límites Gratis',
    colModels: 'Modelos',
    faq1Q: '¿Qué APIs de IA son gratis sin tarjeta de crédito?',
    faq1ATemplate:
      'Wireseal reúne únicamente proveedores gratuitos recurrentes de $0.00 sin tarjeta ni trampas de créditos iniciales finitos: OAuth en 1 clic ({oauthNames}), pools remotos sin registro (AI Horde, BlockRun, Kilo Gateway) y claves BYOK gratuitas como Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD y Cohere Trial.',
    faq2Q: '¿Cómo evitar los límites 429 de las APIs de IA gratuitas?',
    faq2ATemplate:
      'Combina varios pools gratuitos bajo una sola clave wsl_live_ con 0% comisión BYOK (hasta {maxCreds} ranuras cifradas AES-256-GCM en /keys) y añade :never-stop o usa wireseal/never-stop. Si un proveedor devuelve 402 o 429, Wireseal conmuta automáticamente al siguiente pool saludable.',
    faq3Q: '¿Qué APIs de LLM gratis admiten Cero Retención de Datos (ZDR)?',
    faq3ATemplate:
      'Wireseal aplica enrutamiento ZDR estricto (sin entrenamiento ni retención de prompts) entre proveedores elegibles como {zdrNames}. Con :zdr, si no existe una ruta ZDR activa devuelve HTTP 422 sin degradar jamás a pools que entrenan.',
    faq4Q: '¿Puedo usar estas APIs gratis con OpenAI SDK, Claude Code, Cursor y MCP?',
    faq4ATemplate:
      'Sí. Wireseal expone OpenAI Chat ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), Anthropic Messages nativo ({apiUrl}/v1/messages), Streamable HTTP MCP ({apiUrl}/mcp) y endpoints multimodales tras una sola clave wsl_live_ gratuita.',
  },
  sandbox: {
    h1: 'Sandbox de API sin Coste',
    subtitleBeforeUrl: 'Entorno de pruebas determinista en ',
    subtitleAfterUrl: '. No requiere clave API ni tarjeta y no modifica ningún dato de producción.',
    endpointsHeading: 'Endpoints del Sandbox',
    colProtocol: 'Protocolo',
    colUrl: 'URL del Sandbox',
    colTestKey: 'Clave de Prueba (Opcional)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Catálogo de Modelos Sandbox',
    authNone: 'Ninguna (público)',
    quickTestHeading: 'Prueba Rápida (JSON, SSE y Recibos Ed25519)',
    quickTestBodyTemplate:
      'Cada respuesta del sandbox establece X-Wireseal-Sandbox: true, ejecuta la limpieza real de secretos :redact y firma un recibo Ed25519 verificable (X-Wireseal-Signature).',
    curlHeader: 'cURL — Solicitud de prueba OpenAI Sandbox',
    navDevelopers: '← Portal de API y Desarrolladores',
    navMintKey: 'Generar Clave de Producción →',
    navVerify: 'Verificar Recibo Ed25519 →',
  },
  about: {
    h1: 'Acerca de Wireseal',
    subtitle: 'Pasarela open-source verificada que unifica proveedores gratuitos sin tarjeta con 0% comisión.',
    whyTitle: 'Por qué Wireseal',
    whyBody:
      'Los niveles gratuitos de IA están fragmentados, limitados y expuestos a cambios silenciosos de modelo. Wireseal enruta OpenAI, Anthropic, Responses y MCP con fijación estricta del modelo y failover opcional Never-Stop.',
    quotasTitle: 'Cuotas Propias y 0% Tarifa',
    quotasBody:
      'Wireseal nunca revende tokens ni cobra recargos BYOK. Cada petición usa tus sesiones OAuth en 1 clic, claves BYOK cifradas AES-256-GCM o pools remotos sin registro (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Verificación Criptográfica',
    verifyBodyBeforeLink:
      'Las respuestas emiten recibos Ed25519 solo con resúmenes hash (cero texto plano de prompts) compactados cada 15 min en un registro Merkle RFC 6962 C2SP verificable en ',
    verifyBodyBetween: ' o sin conexión con ',
    licenseTitle: 'Licencia Open-Core',
    licenseBodyBeforeAgpl: 'La pasarela, el verificador y el portal web usan ',
    licenseBodyBetween: '; los SDKs (@wireseal/sdk, wireseal de Python) y la CLI usan ',
    licenseBodyAfterApache: '. Código fuente: ',
    linkDevelopers: 'Portal de Desarrolladores →',
    linkSecurity: 'Seguridad →',
    linkContact: 'Contacto →',
  },
  contact: {
    h1: 'Contacto y Soporte',
    subtitle: 'Soporte directo open-source, propuestas de proveedores y reportes de seguridad.',
    emailTitle: 'Correo Electrónico',
    emailSub: 'Ayuda de cuenta, becas, OAuth o patrocinios',
    bugsTitle: 'Errores y Propuestas de Proveedores',
    bugsSub: 'Seguimiento público de incidencias y comunidad',
    securityTitle: 'Divulgación de Seguridad',
    securitySub: 'Reporte privado para fallos criptográficos o de bóveda',
    updatesTitle: 'Actualizaciones y Estado',
    updatesSub: 'Notas de versión y telemetría en vivo',
  },
  security: {
    h1: 'Arquitectura de Seguridad',
    subtitle: 'Verificación criptográfica de respuestas, bóveda cifrada de claves y defensas de bloqueo seguro.',
    receiptsTitle: 'Recibos Ed25519 y Bloques Merkle C2SP',
    receiptsBodyBeforeJwks:
      'Las respuestas firman los hashes SHA-256 de petición y respuesta, el origen fijado y el modelo servido. Claves públicas: ',
    receiptsBodyAnd: ' y ',
    receiptsBodyMid: '. Los recibos guardados se compactan cada 15 min en bloques RFC 6962 verificables en ',
    receiptsBodyOr: ' o mediante ',
    firewallTitle: 'Firewall de Herramientas Anti-StealC',
    firewallBody:
      'Cada llamada a herramienta del proveedor se contrasta con la lista exacta declarada en tu solicitud. Las invocaciones no declaradas se bloquean antes de llegar a tu IDE o agente.',
    ssrfTitle: 'SSRF y Orígenes Fijados',
    ssrfBody:
      'La salida hacia proveedores está estrictamente restringida a orígenes HTTPS auditados, con redirecciones desactivadas en intercambios de credenciales y rangos IP privados rechazados.',
    vaultTitle: 'Hashing de Claves y Bóveda AES-256-GCM',
    vaultBodyBeforeCode: 'Las claves de Wireseal (',
    vaultBodyAfterCode:
      ') se almacenan únicamente como hashes SHA-256. Las claves de proveedor usan AES-256-GCM con IV único por registro y limpieza de secretos antes del despliegue.',
    reportTitle: 'Reporte de Vulnerabilidades',
    reportBodyBeforeEmail: 'Envía reportes responsables con pasos de reproducción a ',
    reportBodyAfterEmail: '. Nunca adjuntes claves reales ni secretos privados.',
  },
};
