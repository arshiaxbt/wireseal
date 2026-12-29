// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const ruPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Открытый шлюз бесплатного ИИ с проверкой',
      absoluteTitle: true,
      description:
        'Автообход 429 OpenAI/Anthropic/Gemini через бесплатные пулы без карты с квитанциями Ed25519, логом RFC 6962 и 0% наценки BYOK.',
      ogAlt:
        'Wireseal — Криптографически проверяемый шлюз бесплатных ИИ API с квитанциями Ed25519 и 0% наценки BYOK',
    },
    '/models': {
      title: 'Проверенные бесплатные модели ИИ — LLM и медиа',
      description:
        'Каталог и сравнение бесплатных моделей ИИ без карты: LLM, решения, изображения, аудио, 3D и RAG с квитанциями Ed25519.',
      ogAlt: 'Wireseal — Проверенные бесплатные модели ИИ',
    },
    '/chat': {
      title: 'ИИ-чат — Прямой стриминг с проверкой Ed25519',
      description:
        'Бесплатные проверенные модели ИИ в браузере с локальной историей в IndexedDB, Vision, OCR, /imagine и квитанциями Ed25519.',
      ogAlt: 'ИИ-чат Wireseal',
    },
    '/keys': {
      title: 'API-ключи и зашифрованное хранилище BYOK',
      description:
        'Выпускайте бесплатные ключи wsl_live_ с OAuth в 1 клик, хранилищем BYOK AES-256-GCM, комбо-фэйловером и 0% наценки без карты.',
      ogAlt: 'API-ключи и зашифрованное хранилище BYOK Wireseal',
    },
    '/verify': {
      title: 'Центр подлинности и проверка квитанций Ed25519',
      description:
        'Проверяйте квитанции Ed25519 и доказательства RFC 6962 C2SP Merkle офлайн в браузере, телеметрию подмен и JWKS по {models} моделям.',
      ogAlt: 'Центр подлинности и верификатор квитанций Ed25519 Wireseal',
    },
    '/connect': {
      title: 'Подключение Wireseal: MCP-сервер, SDK и CLI',
      description:
        'Настройка MCP-сервера Wireseal, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline и OpenAI/Anthropic для {models} бесплатных моделей.',
      ogAlt: 'Руководство по подключению Wireseal для OpenAI, Anthropic, Claude Code и MCP',
    },
    '/status': {
      title: 'Реестр и статус моделей в реальном времени',
      description:
        'Живой статус {models} бесплатных моделей у {providers} провайдеров без карты: аптайм 24ч, p50 TTFT, квантизация, ZDR и сброс квот.',
      ogAlt: 'Живой реестр и статус моделей Wireseal',
    },
    '/observatory': {
      title: 'Обсерватория бесплатного ИИ — Скорость и надёжность',
      description:
        'Телеметрия за 24ч: p50/p95 TTFT, скорость, успешность и доля 429 у бесплатных провайдеров без карты для динамической маршрутизации.',
      ogAlt: 'Обсерватория бесплатного ИИ Wireseal — Скорость, TTFT и надёжность 429',
    },
    '/pricing': {
      title: 'Тарифы — Шлюз $0.00 и 0% наценки на BYOK',
      description:
        'Wireseal стоит $0.00/мес с 0% наценки BYOK на {models} бесплатных моделей и {providers} провайдеров без карты. Уведомляем о смене условий заранее.',
      ogAlt: 'Тарифы Wireseal — Шлюз $0.00 и 0% наценки на BYOK',
    },
    '/free-ai-api': {
      title: 'Бесплатные ИИ API — Провайдеры без карты',
      description:
        'Сравните постоянные бесплатные ИИ API ($0.00) без карты: 0% наценки BYOK, fail-closed ZDR, автопереключение и квитанции Ed25519.',
      ogAlt: 'Бесплатные ИИ API — Постоянные провайдеры без карты и проверенные модели в Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Бесплатная тестовая среда · Wireseal',
      absoluteTitle: true,
      description:
        'Тестируйте OpenAI, Anthropic (/v1/messages), Responses, SSE, :redact и квитанции Ed25519 на sandbox.wireseal.dev без ключей и карты.',
      ogAlt: 'Бесплатная API-песочница Wireseal',
    },
    '/about': {
      title: 'О Wireseal — Открытый проверенный ИИ-шлюз',
      description:
        'Open-source шлюз AGPL-3.0/Apache-2.0, объединяющий бесплатные пулы $0.00 без карты с 0% наценки BYOK, Ed25519 и C2SP Merkle.',
      ogAlt: 'О Wireseal',
    },
    '/contact': {
      title: 'Контакты и поддержка — Wireseal',
      absoluteTitle: true,
      description:
        'Свяжитесь с Wireseal через support@wireseal.dev, GitHub Issues, приватные отчёты безопасности или X (@Wireseal). Открытая поддержка.',
      ogAlt: 'Контакты Wireseal',
    },
    '/security': {
      title: 'Архитектура безопасности и доказательства Ed25519',
      description:
        'Безопасность Wireseal: квитанции Ed25519, тайлы RFC 6962 C2SP Merkle, фаервол Anti-StealC, хранилище AES-256-GCM и защита от SSRF.',
      ogAlt: 'Архитектура безопасности Wireseal',
    },
  },
  pricing: {
    h1: 'Тарифы и политика нулевой комиссии',
    subtitleBeforePrice: 'Wireseal стоит ',
    subtitlePrice: '$0.00/мес',
    subtitleMiddle: ' с ',
    subtitleMarkup: '0% наценки на BYOK',
    subtitleAfterMarkup:
      ' и без привязки банковской карты. О любых изменениях в политике тарифов мы предупредим заранее.',
    ctaMintKey: 'Выпустить бесплатный ключ ($0.00)',
    ctaBrowseModels: 'Каталог моделей',
    hostedTitle: 'Публичный облачный шлюз',
    hostedPrice: '$0.00 / мес',
    hostedDescBeforeHeader:
      'Используйте OAuth в 1 клик, зашифрованные BYOK-ключи (до {maxCreds} слотов), облачные пулы без регистрации или stateless-заголовки ',
    hostedDescAfterHeader: '.',
    hostedBullet1Strong: '0% наценки на BYOK',
    hostedBullet1Rest: ' (комиссия $0.00)',
    hostedBullet2Template:
      '{total} моделей ({llms} LLM, {media} медиа, {decisions} решений) у {providers} провайдеров',
    hostedBullet3Template:
      '{maxKeys} активных ключей с ограничениями ({maxPerHour} новых ключей в час, 1–120 RPM) · {maxPresets} комбо-цепочек ({maxSteps} шагов)',
    hostedBullet4Prefix: 'Квитанции Ed25519, журнал C2SP Merkle, ',
    selfHostedTitle: 'Self-Hosted Open Core',
    selfHostedDesc:
      'Разверните шлюз, верификатор и портал на собственных бесплатных тарифах Cloudflare Workers и Neon Postgres (~48 тыс. запр./день).',
    selfHostedBullet1Label: 'Шлюз и портал: ',
    selfHostedBullet2Label: 'TypeScript и Python SDK + CLI: ',
    selfHostedBullet3: 'Без корпоративных пейволлов и искусственных ограничений',
    selfHostedBullet4Prefix: 'Офлайн-проверка через ',
    comparisonTitle: 'Сравнение шлюзов',
    comparisonAllLink: 'Все сравнения →',
    colCapability: 'Возможность',
    rowByokMarkup: 'Наценка на BYOK',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: 'Комиссия 5% свыше $25 000/мес инференса',
    rowByokLiteLlm: 'Self-hosted / платный enterprise',
    rowOnline: 'Живой поиск в сети',
    rowOnlineWireseal: 'Включён ($0.00)',
    rowOnlineOpenRouter: '$4 за 1 000 результатов поиска',
    rowOnlineLiteLlm: 'Внешняя интеграция инструментов',
    rowProviders: 'Провайдеры без карты',
    rowProvidersWiresealTemplate: 'Постоянные пулы ({providers}) + фэйловер',
    rowProvidersOpenRouter: '1 агрегатор (50 RPD при $0)',
    rowProvidersLiteLlm: 'Свои ключи вручную',
    rowProof: 'Криптографическое доказательство',
    rowProofWireseal: 'Квитанции Ed25519 + журнал C2SP Merkle',
    rowProofNone: 'Нет',
    policyTitle: 'Политика нулевой комиссии',
    policyBodyBeforeTerms:
      'Инференс работает за счёт ваших подключённых бесплатных квот или явных пулов без регистрации. Ознакомьтесь с ',
    policyTerms: 'Условиями использования',
    policyAnd: ' и ',
    policyPrivacy: 'Политикой конфиденциальности',
    policyAfterPrivacy: ' перед применением в продакшене.',
    supportTitle: 'Коммерческая лицензия и поддержка хостинга',
    supportLicenseBeforeCode: 'Нужно встроить шлюз под лицензией ',
    supportLicenseAfterCode:
      ' в проприетарный продукт или требуется коммерческий SLA? Напишите на ',
    supportCryptoPrefix:
      'Добровольная крипто-поддержка для оплаты хостинга Cloudflare Workers и Postgres (ETH / USDC в сетях Ethereum, Base или Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Главная',
    breadcrumbCurrent: 'Бесплатные API',
    updatedPrefix: 'Обновлено',
    h1: 'Бесплатные ИИ API — Провайдеры без карты',
    subtitleTemplate:
      'Один open-source ключ для {providers} бесплатных пулов без карты с автопереключением, :zdr и квитанциями Ed25519.',
    ctaGetKey: 'Получить бесплатный ключ',
    ctaAllModels: 'Все модели',
    kpiCostLabel: 'Цена и наценка',
    kpiPoolsLabel: 'Пулы без карты',
    kpiPoolsValueTemplate: 'Провайдеров: {providers}',
    kpiZdrLabel: 'Бесплатные ZDR-пулы',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Протоколы',
    quickstartHeading: 'Быстрый старт',
    quickstartAllConfigs: 'Все конфиги SDK и IDE →',
    quickstartCliCaption: 'Автонастройка инструментов разработки',
    hubsHeading: 'Обзор по семейству моделей или модальности',
    topModelsHeading: 'Лучшие бесплатные модели',
    browseAllModelsTemplate: 'Все модели ({total}) →',
    colModel: 'Модель',
    colContext: 'Контекст',
    colSpeed: 'Скорость',
    colPools: 'Пулы',
    colPrivacy: 'Приватность',
    nonZdr: 'Не-ZDR',
    useZdr: 'Укажите :zdr',
    guidesCompareHeading: 'Гайды по подключению и сравнение шлюзов',
    allGuidesLink: 'Все гайды →',
    allCompareLink: 'Все сравнения →',
    faqSectionHeading: 'Каталог провайдеров и FAQ',
    openProvidersLink: 'Открыть /providers →',
    allProvidersSummaryTemplate: 'Все бесплатные провайдеры без карты ({providers}) и квоты',
    colProvider: 'Провайдер',
    colAccess: 'Доступ',
    colFreeLimits: 'Бесплатные лимиты',
    colModels: 'Модели',
    faq1Q: 'Какие ИИ API бесплатны без привязки банковской карты?',
    faq1ATemplate:
      'Wireseal отслеживает постоянные бесплатные тарифы ($0.00) без карты и без ловушек с конечными стартовыми кредитами. Среди них пулы с OAuth в 1 клик ({oauthNames}), удалённые облачные пулы без регистрации (AI Horde, BlockRun, Kilo Gateway) и постоянные бесплатные BYOK-тарифы, такие как Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD и Cohere Trial.',
    faq2Q: 'Как не упираться в лимиты запросов бесплатных ИИ API?',
    faq2ATemplate:
      'Объедините несколько пулов без карты за одним ключом Wireseal wsl_live_ с 0% наценки BYOK (до {maxCreds} зашифрованных слотов AES-256-GCM в /keys) и добавьте :never-stop или используйте wireseal/never-stop. Когда один провайдер возвращает HTTP 402 или 429, Wireseal переключается на другой доступный пул, :compact сокращает повторяющиеся стектрейсы, а :cache отдаёт повторяющиеся детерминированные запросы из Cloudflare Edge Cache без расхода квоты провайдера.',
    faq3Q: 'Какие бесплатные LLM API поддерживают Zero Data Retention (ZDR)?',
    faq3ATemplate:
      'Wireseal обеспечивает строгую fail-closed маршрутизацию Zero Data Retention (без обучения и без хранения промптов) по совместимым бесплатным ZDR-провайдерам, включая {zdrNames}. Модификатор :zdr (или режим Только ZDR на ключе с ограничениями) возвращает HTTP 422 (zdr_route_unavailable), если ZDR-маршрута нет, и сочетается с очисткой секретов :redact только в RAM и квитанциями Ed25519, упаковываемыми каждые 15 мин в журнал C2SP Merkle.',
    faq4Q: 'Можно ли использовать бесплатные ИИ API с OpenAI SDK, Anthropic Claude Code, Cursor и MCP?',
    faq4ATemplate:
      'Да. Wireseal предоставляет OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), нативный Anthropic Messages ({apiUrl}/v1/messages для Claude Code), Streamable HTTP MCP ({apiUrl}/mcp), Calibrated Decisions (/v1/decisions) и мультимодальные эндпоинты за одним ключом wsl_live_ за $0.00 с 0% наценки BYOK и защитой вызовов инструментов Anti-StealC.',
  },
  sandbox: {
    h1: 'Бесплатная API-песочница',
    subtitleBeforeUrl: 'Детерминированная тестовая среда по адресу ',
    subtitleAfterUrl: '. Не требует API-ключа, карты и не затрагивает состояние вашей рабочей учётной записи.',
    endpointsHeading: 'Эндпоинты песочницы',
    colProtocol: 'Протокол',
    colUrl: 'URL песочницы',
    colTestKey: 'Тестовый ключ (опционально)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Каталог моделей песочницы',
    authNone: 'Не требуется (публичный)',
    quickTestHeading: 'Быстрый тест (JSON, SSE и квитанции Ed25519)',
    quickTestBodyTemplate:
      'Каждый ответ песочницы выставляет заголовок X-Wireseal-Sandbox: true, выполняет реальную очистку секретов :redact и подписывает проверяемую квитанцию Ed25519 (X-Wireseal-Signature).',
    curlHeader: 'cURL — Запрос OpenAI в песочнице',
    navDevelopers: '← Портал API и разработчиков',
    navMintKey: 'Выпустить рабочий ключ →',
    navVerify: 'Проверить квитанцию Ed25519 →',
  },
  about: {
    h1: 'О Wireseal',
    subtitle: 'Открытый проверенный ИИ-шлюз, объединяющий постоянные бесплатные провайдеры без карты с 0% наценки.',
    whyTitle: 'Зачем нужен Wireseal',
    whyBody:
      'Бесплатные тарифы ИИ разрознены, ограничены лимитами и подвержены скрытой подмене моделей. Wireseal маршрутизирует вызовы OpenAI, Anthropic, Responses и MCP через пулы без карты со строгим закреплением модели и опциональным автопереключением Never-Stop.',
    quotasTitle: 'Квоты пользователя и 0% комиссии',
    quotasBody:
      'Wireseal не перепродаёт токены и не добавляет наценку на BYOK. Каждый запрос выполняется через ваши сессии OAuth в 1 клик, зашифрованные AES-256-GCM BYOK-ключи или удалённые облачные пулы без регистрации (AI Horde, BlockRun, Kilo Gateway).',
    verifyTitle: 'Криптографическая проверка',
    verifyBodyBeforeLink:
      'Ответы сопровождаются квитанциями Ed25519 только с хеш-дайджестами (без текста промптов), которые каждые 15 мин упаковываются в журнал RFC 6962 C2SP Merkle, проверяемый в ',
    verifyBodyBetween: ' или офлайн через ',
    licenseTitle: 'Лицензирование Open-Core',
    licenseBodyBeforeAgpl: 'Шлюз, верификатор и веб-портал распространяются под ',
    licenseBodyBetween: '; SDK (@wireseal/sdk, Python wireseal) и CLI — под ',
    licenseBodyAfterApache: '. Исходный код: ',
    linkDevelopers: 'Портал разработчиков →',
    linkSecurity: 'Безопасность →',
    linkContact: 'Контакты →',
  },
  contact: {
    h1: 'Контакты и поддержка',
    subtitle: 'Прямая open-source поддержка, предложения провайдеров и ответственное раскрытие уязвимостей.',
    emailTitle: 'Email',
    emailSub: 'Помощь с аккаунтом, гранты, OAuth и спонсорство',
    bugsTitle: 'Баги и предложения провайдеров',
    bugsSub: 'Публичный баг-трекер и обсуждения сообщества',
    securityTitle: 'Сообщить об уязвимости',
    securitySub: 'Приватный канал для проблем криптографии и хранилища',
    updatesTitle: 'Обновления и статус',
    updatesSub: 'Релиз-ноты и телеметрия аптайма в реальном времени',
  },
  security: {
    h1: 'Архитектура безопасности',
    subtitle: 'Криптографическая проверка ответов, шифрование ключей пользователей и fail-closed защита шлюза.',
    receiptsTitle: 'Квитанции Ed25519 и тайлы C2SP Merkle',
    receiptsBodyBeforeJwks:
      'В ответах подписываются SHA-256 дайджесты запроса/ответа, закреплённый источник и фактически обслуженная модель. Публичные ключи: ',
    receiptsBodyAnd: ' и ',
    receiptsBodyMid: '. Сохранённые квитанции каждые 15 мин упаковываются в тайлы RFC 6962, проверяемые на ',
    receiptsBodyOr: ' или через ',
    firewallTitle: 'Фаервол инструментов Anti-StealC',
    firewallBody:
      'Каждый вызов инструмента от провайдера сверяется с точным списком инструментов, объявленных в вашем запросе. Необъявленные вызовы блокируются до попадания в IDE или агента, а некорректный JSON отмечается в заголовках и квитанциях.',
    ssrfTitle: 'Защита от SSRF и закреплённые источники',
    ssrfBody:
      'Исходящий трафик к провайдерам строго ограничен белым списком проверенных HTTPS-источников, с запретом редиректов при обмене учётными данными и блокировкой приватных IP-диапазонов.',
    vaultTitle: 'Хеширование ключей и хранилище AES-256-GCM',
    vaultBodyBeforeCode: 'Ключи Wireseal (',
    vaultBodyAfterCode:
      ') хранятся исключительно в виде SHA-256 хешей. Ключи провайдеров шифруются алгоритмом AES-256-GCM с уникальным IV на каждую запись, а сборочные пайплайны очищают серверные секреты перед деплоем.',
    reportTitle: 'Сообщения об уязвимостях',
    reportBodyBeforeEmail: 'Ответственно сообщайте о проблемах безопасности на ',
    reportBodyAfterEmail: ' с шагами воспроизведения. Никогда не прикрепляйте рабочие ключи или приватные секреты.',
  },
};
