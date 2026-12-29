// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const arPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — بوابة ذكاء اصطناعي مجانية مفتوحة المصدر وموثَّقة',
      absoluteTitle: true,
      description:
        'تجاوز حدود 429 في OpenAI وAnthropic وGemini تلقائياً عبر مزودين بدون بطاقة مع إيصالات Ed25519 وشفافية RFC 6962 و0% عمولة BYOK.',
      ogAlt:
        'Wireseal — بوابة AI API مجانية موثَّقة تشفيرياً مع إيصالات Ed25519 و0% عمولة BYOK',
    },
    '/models': {
      title: 'نماذج ذكاء اصطناعي مجانية موثَّقة — LLM والوسائط',
      description:
        'تصفح وقارن نماذج الذكاء الاصطناعي المجانية الموثَّقة عبر مزودين بدون بطاقة: LLM والقرار والصور والصوت و3D وRAG مع إيصالات Ed25519.',
      ogAlt: 'Wireseal — نماذج ذكاء اصطناعي مجانية موثَّقة',
    },
    '/chat': {
      title: 'محادثة ذكاء اصطناعي — بث مباشر موثَّق بـ Ed25519',
      description:
        'تحدث مع نماذج ذكاء اصطناعي مجانية موثَّقة في متصفحك عبر مزودين بدون بطاقة مع سجل IndexedDB محلي والرؤية وOCR و/imagine وإيصالات Ed25519.',
      ogAlt: 'مساحة محادثة الذكاء الاصطناعي في Wireseal',
    },
    '/keys': {
      title: 'مفاتيح API وخزنة BYOK المشفرة',
      description:
        'أنشئ مفاتيح wsl_live_ مجانية بـ OAuth بنقرة واحدة وخزنة BYOK مشفرة بـ AES-256-GCM وتركيبات تبديل تلقائي و0% عمولة عبر مزودين بدون بطاقة.',
      ogAlt: 'مفاتيح API وخزنة BYOK المشفرة في Wireseal',
    },
    '/verify': {
      title: 'مركز الأصالة ومدقق إيصالات Ed25519',
      description:
        'تحقق من إيصالات Ed25519 وإثباتات RFC 6962 C2SP Merkle دون اتصال في متصفحك، وراقب التبديل الصامت وJWKS عبر {models} نموذجاً.',
      ogAlt: 'مركز الأصالة ومدقق إيصالات Ed25519 في Wireseal',
    },
    '/connect': {
      title: 'دليل ربط خادم Wireseal MCP وSDK وCLI',
      description:
        'إعداد فوري لخادم Wireseal MCP وTypeScript/Python SDK وCLI وClaude Code وCursor وCline وOpenAI/Anthropic عبر {models} نموذجاً مجانياً.',
      ogAlt: 'دليل ربط Wireseal مع OpenAI وAnthropic وClaude Code وMCP',
    },
    '/status': {
      title: 'سجل النماذج الحية وحالة التشغيل',
      description:
        'سجل الحالة الحية لـ {models} نموذجاً مجانياً موثَّقاً عبر {providers} مزوداً بدون بطاقة: وقت التشغيل 24 ساعة وp50 TTFT والتكميم وZDR وإعادة الضبط.',
      ogAlt: 'سجل النماذج الحية وحالة التشغيل في Wireseal',
    },
    '/observatory': {
      title: 'مرصد الذكاء الاصطناعي المجاني — السرعة والموثوقية',
      description:
        'قياسات حية لآخر 24 ساعة لـ p50/p95 TTFT ومعدل التوكنات ونسبة النجاح و429 عبر مزودين مجانيين بدون بطاقة لتغذية التوجيه الديناميكي.',
      ogAlt: 'مرصد الذكاء الاصطناعي المجاني في Wireseal — السرعة وTTFT وموثوقية 429',
    },
    '/pricing': {
      title: 'الأسعار — بوابة بـ $0.00 و0% عمولة BYOK',
      description:
        'تبلغ تكلفة Wireseal $0.00 شهرياً مع 0% عمولة BYOK عبر {models} نموذجاً مجانياً موثَّقاً و{providers} مزوداً بدون بطاقة، مع إشعار مسبق لأي تغيير.',
      ogAlt: 'أسعار Wireseal — بوابة بـ $0.00 و0% عمولة BYOK',
    },
    '/free-ai-api': {
      title: 'واجهات AI API مجانية — مزودون متجددون بدون بطاقة',
      description:
        'قارن واجهات AI API المجانية المتجددة بـ $0.00 عبر مزودين بدون بطاقة — 0% عمولة BYOK وتوجيه ZDR آمن وتبديل تلقائي وإيصالات Ed25519.',
      ogAlt: 'واجهات AI API مجانية — مزودون متجددون بدون بطاقة ونماذج موثَّقة على Wireseal',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — بيئة اختبار مجانية · Wireseal',
      absoluteTitle: true,
      description:
        'اختبر OpenAI وAnthropic (/v1/messages) وResponses وبث SSE و:redact وإيصالات Ed25519 على sandbox.wireseal.dev دون أي مفاتيح.',
      ogAlt: 'بيئة اختبار Wireseal API المجانية دون تكلفة',
    },
    '/about': {
      title: 'عن Wireseal — بوابة ذكاء اصطناعي موثَّقة مفتوحة المصدر',
      description:
        'بوابة ذكاء اصطناعي مفتوحة المصدر (AGPL-3.0/Apache-2.0) توحّد مزودي $0.00 بدون بطاقة مع 0% عمولة BYOK وإيصالات Ed25519 وسجلات C2SP Merkle.',
      ogAlt: 'عن Wireseal',
    },
    '/contact': {
      title: 'التواصل والدعم — Wireseal',
      absoluteTitle: true,
      description:
        'تواصل مع Wireseal عبر support@wireseal.dev أو GitHub Issues أو البلاغات الأمنية الخاصة أو X (@Wireseal). دعم مفتوح المصدر دون حواجز مبيعات.',
      ogAlt: 'التواصل مع Wireseal',
    },
    '/security': {
      title: 'بنية الأمان وإثباتات Ed25519',
      description:
        'بنية أمان Wireseal: إيصالات Ed25519 الموقَّعة وبلاطات RFC 6962 C2SP Merkle وجدار أدوات Anti-StealC وخزنة AES-256-GCM وحماية SSRF.',
      ogAlt: 'بنية أمان Wireseal',
    },
  },
  pricing: {
    h1: 'الأسعار وسياسة الرسوم الصفرية',
    subtitleBeforePrice: 'تبلغ تكلفة Wireseal ',
    subtitlePrice: '$0.00 شهرياً',
    subtitleMiddle: ' مع ',
    subtitleMarkup: '0% عمولة BYOK',
    subtitleAfterMarkup:
      ' ودون الحاجة لبطاقة ائتمان. سيتم تقديم إشعار مسبق قبل أي تغيير في سياسة الرسوم.',
    ctaMintKey: 'إنشاء مفتاح مجاني ($0.00)',
    ctaBrowseModels: 'تصفح النماذج',
    hostedTitle: 'البوابة العامة المُستضافة',
    hostedPrice: '$0.00 / شهر',
    hostedDescBeforeHeader:
      'استخدم OAuth بنقرة واحدة، أو مفاتيح BYOK مشفرة (حتى {maxCreds} خانات)، أو مجموعات سحابية بدون تسجيل، أو ترويسات ',
    hostedDescAfterHeader: ' عديمة الحالة.',
    hostedBullet1Strong: '0% عمولة BYOK',
    hostedBullet1Rest: ' (رسوم $0.00)',
    hostedBullet2Template:
      '{total} نموذجاً ({llms} LLM، {media} وسائط، {decisions} قرار) عبر {providers} مزوداً',
    hostedBullet3Template:
      '{maxKeys} مفتاحاً نشطاً محدود الصلاحية ({maxPerHour} مفاتيح جديدة في الساعة، 1–120 RPM) · {maxPresets} تركيبة مخصصة ({maxSteps} خطوات)',
    hostedBullet4Prefix: 'إيصالات Ed25519، وسجل C2SP Merkle، و',
    selfHostedTitle: 'استضافة ذاتية مفتوحة النواة',
    selfHostedDesc:
      'انشر البوابة والمدقق وبوابة الويب على الطبقتين المجانيتين من Cloudflare Workers وNeon Postgres لديك (~48 ألف طلب/يوم).',
    selfHostedBullet1Label: 'البوابة وبوابة الويب: ',
    selfHostedBullet2Label: 'حزم TypeScript وPython SDK + CLI: ',
    selfHostedBullet3: 'دون حواجز دفع للمؤسسات أو ميزات مقفلة',
    selfHostedBullet4Prefix: 'تحقق دون اتصال عبر ',
    comparisonTitle: 'مقارنة البوابات',
    comparisonAllLink: 'جميع المقارنات ←',
    colCapability: 'الميزة',
    rowByokMarkup: 'عمولة BYOK',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: 'عمولة 5% فوق 25,000 دولار/شهر من الاستدلال',
    rowByokLiteLlm: 'استضافة ذاتية / نسخة مؤسسية مدفوعة',
    rowOnline: 'بحث حي على الويب',
    rowOnlineWireseal: 'مشمول ($0.00)',
    rowOnlineOpenRouter: '$4 لكل 1,000 نتيجة بحث',
    rowOnlineLiteLlm: 'يتطلب دمج أداة خارجية',
    rowProviders: 'مزودون بدون بطاقة',
    rowProvidersWiresealTemplate: '{providers} مجموعة متجددة + تبديل تلقائي',
    rowProvidersOpenRouter: 'مجمّع واحد (50 RPD بتكلفة $0)',
    rowProvidersLiteLlm: 'إدارة يدوية لبيانات الاعتماد',
    rowProof: 'الإثبات التشفيري',
    rowProofWireseal: 'إيصالات Ed25519 + سجل C2SP Merkle',
    rowProofNone: 'لا يوجد',
    policyTitle: 'سياسة الرسوم الصفرية',
    policyBodyBeforeTerms:
      'تعمل الاستدلالات على حصص الطبقة المجانية المرتبطة بك أو مجموعات بدون تسجيل مُعلَنة. راجع ',
    policyTerms: 'شروط الخدمة',
    policyAnd: ' و',
    policyPrivacy: 'سياسة الخصوصية',
    policyAfterPrivacy: ' قبل الاستخدام الإنتاجي.',
    supportTitle: 'الترخيص التجاري ودعم الاستضافة',
    supportLicenseBeforeCode: 'هل تحتاج إلى تضمين بوابة ',
    supportLicenseAfterCode:
      ' داخل برمجيات مغلقة المصدر، أو ترغب في اتفاقية مستوى خدمة تجارية (SLA)؟ تواصل عبر ',
    supportCryptoPrefix:
      'دعم اختياري بالعملات الرقمية للمساعدة في تغطية تكاليف استضافة Cloudflare Workers وPostgres (ETH / USDC على Ethereum أو Base أو Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'الرئيسية',
    breadcrumbCurrent: 'واجهات API مجانية',
    updatedPrefix: 'آخر تحديث',
    h1: 'واجهات AI API مجانية — مزودون بدون بطاقة',
    subtitleTemplate:
      'مفتاح واحد مفتوح المصدر عبر {providers} مجموعة مجانية بدون بطاقة مع تبديل تلقائي و:zdr وإيصالات Ed25519.',
    ctaGetKey: 'احصل على مفتاح مجاني',
    ctaAllModels: 'كل النماذج',
    kpiCostLabel: 'التكلفة والعمولة',
    kpiPoolsLabel: 'مجموعات بدون بطاقة',
    kpiPoolsValueTemplate: '{providers} مزوداً',
    kpiZdrLabel: 'مجموعات ZDR المجانية',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'البروتوكولات',
    quickstartHeading: 'البدء السريع',
    quickstartAllConfigs: 'كل إعدادات SDK وIDE ←',
    quickstartCliCaption: 'إعداد تلقائي لأدوات البرمجة',
    hubsHeading: 'تصفح حسب عائلة النموذج أو الوسائط',
    topModelsHeading: 'أبرز النماذج المجانية',
    browseAllModelsTemplate: 'تصفح جميع الـ {total} نموذجاً ←',
    colModel: 'النموذج',
    colContext: 'السياق',
    colSpeed: 'السرعة',
    colPools: 'المجموعات',
    colPrivacy: 'الخصوصية',
    nonZdr: 'غير ZDR',
    useZdr: 'استخدم :zdr',
    guidesCompareHeading: 'أدلة الإعداد ومقارنات البوابات',
    allGuidesLink: 'كل الأدلة ←',
    allCompareLink: 'كل المقارنات ←',
    faqSectionHeading: 'دليل المزودين والأسئلة الشائعة',
    openProvidersLink: 'افتح /providers ←',
    allProvidersSummaryTemplate: 'جميع الـ {providers} مزوداً مجانياً بدون بطاقة والحصص',
    colProvider: 'المزود',
    colAccess: 'الوصول',
    colFreeLimits: 'الحدود المجانية',
    colModels: 'النماذج',
    faq1Q: 'ما واجهات AI API المجانية دون بطاقة ائتمان؟',
    faq1ATemplate:
      'يتابع Wireseal مزودي الذكاء الاصطناعي المجانيين المتجددين بتكلفة $0.00 دون بطاقة ودون فخاخ رصيد ابتدائي محدود. يشمل ذلك مجموعات OAuth بنقرة واحدة ({oauthNames})، والمجموعات السحابية عن بُعد بدون تسجيل (AI Horde وBlockRun وKilo Gateway)، وطبقات BYOK المجانية المتجددة مثل Google AI Studio وGroq Free وNVIDIA NIM وMunito EU ZDR وVaaya AI وCLōD وCohere Trial.',
    faq2Q: 'كيف تتجنب الوصول إلى حدود المعدل في واجهات AI API المجانية؟',
    faq2ATemplate:
      'ادمج عدة مجموعات بدون بطاقة خلف مفتاح Wireseal wsl_live_ واحد بعمولة 0% BYOK (حتى {maxCreds} خانات مشفرة بـ AES-256-GCM في /keys) وأضف :never-stop أو استدعِ wireseal/never-stop. عندما يُرجع أحد المزودين HTTP 402 أو 429، يبدّل Wireseal تلقائياً إلى مزود سليم آخر، بينما يقلّص :compact مخرجات الأخطاء المتكررة، ويخدم :cache الطلبات الحتمية المتكررة من Cloudflare Edge Cache دون استهلاك حصة المزود ($0).',
    faq3Q: 'أي واجهات LLM API مجانية تدعم عدم الاحتفاظ بالبيانات (ZDR)؟',
    faq3ATemplate:
      'يوجّه Wireseal طلبات عدم الاحتفاظ بالبيانات (ZDR — دون تدريب ودون حفظ المُحفِّزات) بآلية التوقف الآمن عبر المزودين المؤهلين ومنهم {zdrNames}. يؤدي إلحاق :zdr (أو تفعيل ZDR فقط على مفتاح محدود الصلاحية) إلى إرجاع HTTP 422 (zdr_route_unavailable) عند غياب مسار ZDR، ويتكامل مع تنقيح الأسرار في RAM فقط عبر :redact وإيصالات Ed25519 المضغوطة كل 15 دقيقة في سجل C2SP Merkle.',
    faq4Q: 'هل يمكنني استخدام واجهات AI API المجانية مع OpenAI SDK وAnthropic Claude Code وCursor وMCP؟',
    faq4ATemplate:
      'نعم. يوفّر Wireseal واجهة OpenAI Chat Completions ({apiUrl}/v1/chat/completions)، وOpenAI Responses ({apiUrl}/v1/responses)، وAnthropic Messages الأصلية ({apiUrl}/v1/messages لـ Claude Code)، وخادم Streamable HTTP MCP ({apiUrl}/mcp)، ونقطة القرارات المعايرة (/v1/decisions)، ونقاط الوسائط المتعددة خلف مفتاح wsl_live_ واحد بتكلفة $0.00 و0% عمولة BYOK وحماية Anti-StealC لاستدعاءات الأدوات.',
  },
  sandbox: {
    h1: 'بيئة اختبار API دون تكلفة',
    subtitleBeforeUrl: 'بيئة اختبار حتمية على ',
    subtitleAfterUrl: '. لا يلزم وجود مفتاح API أو بطاقة ائتمان، ولا تُعدَّل أي حالة لحساب الإنتاج.',
    endpointsHeading: 'نقاط نهاية Sandbox',
    colProtocol: 'البروتوكول',
    colUrl: 'رابط Sandbox',
    colTestKey: 'مفتاح الاختبار (اختياري)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'دليل نماذج Sandbox',
    authNone: 'لا يوجد (عام)',
    quickTestHeading: 'اختبار سريع (JSON وSSE وإيصالات Ed25519)',
    quickTestBodyTemplate:
      'تُعيِّن كل استجابة في بيئة الاختبار X-Wireseal-Sandbox: true، وتُنفّذ تنقيح الأسرار :redact فعلياً، وتوقّع إيصال Ed25519 قابلاً للتحقق (X-Wireseal-Signature).',
    curlHeader: 'cURL — استدعاء اختباري لـ OpenAI Sandbox',
    navDevelopers: '→ بوابة API والمطورين',
    navMintKey: 'إنشاء مفتاح للإنتاج ←',
    navVerify: 'التحقق من إيصال Ed25519 ←',
  },
  about: {
    h1: 'عن Wireseal',
    subtitle: 'بوابة ذكاء اصطناعي موثَّقة مفتوحة المصدر توحّد المزودين المجانيين المتجددين بدون بطاقة بعمولة 0%.',
    whyTitle: 'لماذا Wireseal',
    whyBody:
      'الطبقات المجانية للذكاء الاصطناعي مبعثرة ومقيّدة بحدود معدل وعرضة للتبديل الصامت إلى نماذج أضعف. يوجّه Wireseal طلبات OpenAI وAnthropic وResponses وMCP عبر مجموعات بدون بطاقة مع تثبيت صارم للنموذج وتبديل تلقائي اختياري عبر Never-Stop.',
    quotasTitle: 'حصص يملكها المستخدم و0% عمولة',
    quotasBody:
      'لا يعيد Wireseal بيع التوكنات أبداً ولا يفرض أي رسوم إضافية على BYOK. يعمل كل طلب على جلسات OAuth بنقرة واحدة الخاصة بك، أو مفاتيح BYOK المشفرة بـ AES-256-GCM، أو المجموعات السحابية عن بُعد بدون تسجيل (AI Horde وBlockRun وKilo Gateway).',
    verifyTitle: 'التحقق التشفيري',
    verifyBodyBeforeLink:
      'تُصدر الاستجابات إيصالات Ed25519 بالبصمات الرقمية فقط (دون نص المُحفِّز الأصلي)، وتُضغط كل 15 دقيقة في سجل RFC 6962 C2SP Merkle قابل للتحقق في ',
    verifyBodyBetween: ' أو دون اتصال عبر ',
    licenseTitle: 'ترخيص مفتوح النواة (Open-Core)',
    licenseBodyBeforeAgpl: 'البوابة والمدقق وبوابة الويب مرخصة بموجب ',
    licenseBodyBetween: '؛ أما حزم SDK (@wireseal/sdk وwireseal لـ Python) وCLI فمرخصة بموجب ',
    licenseBodyAfterApache: '. الشيفرة المصدرية: ',
    linkDevelopers: 'بوابة المطورين ←',
    linkSecurity: 'الأمان ←',
    linkContact: 'التواصل ←',
  },
  contact: {
    h1: 'التواصل والدعم',
    subtitle: 'دعم مباشر مفتوح المصدر، واقتراحات المزودين، والإبلاغ عن الثغرات الأمنية.',
    emailTitle: 'البريد الإلكتروني',
    emailSub: 'مساعدة الحساب أو المنح أو OAuth أو الرعاية',
    bugsTitle: 'الأخطاء واقتراحات المزودين',
    bugsSub: 'متتبع المشكلات العام والأسئلة المجتمعية',
    securityTitle: 'الإبلاغ الأمني',
    securitySub: 'إبلاغ خاص عن ثغرات التشفير أو الخزنة',
    updatesTitle: 'التحديثات والحالة',
    updatesSub: 'ملاحظات الإصدارات وقياسات التشغيل الحية',
  },
  security: {
    h1: 'بنية الأمان',
    subtitle: 'التحقق التشفيري من الاستجابات، وتشفير مفاتيح المستخدمين، ودفاعات البوابة بالتوقف الآمن.',
    receiptsTitle: 'إيصالات Ed25519 وبلاطات C2SP Merkle',
    receiptsBodyBeforeJwks:
      'توقّع الاستجابات بصمات SHA-256 للطلب والاستجابة، والأصل المثبَّت، ومعرّف النموذج المخدوم. المفاتيح العامة: ',
    receiptsBodyAnd: ' و',
    receiptsBodyMid: '. تُضغط الإيصالات المحفوظة كل 15 دقيقة في بلاطات RFC 6962 قابلة للتحقق في ',
    receiptsBodyOr: ' أو عبر ',
    firewallTitle: 'جدار حماية الأدوات Anti-StealC',
    firewallBody:
      'يُفحص كل استدعاء أداة قادم من المزود مقابل الأدوات المعلنة بدقة في طلبك. تُحظر الاستدعاءات غير المعلنة قبل وصولها إلى IDE أو الوكيل، ويُشار إلى JSON غير الصالح في الترويسات والإيصالات.',
    ssrfTitle: 'حماية SSRF والأصول المثبَّتة',
    ssrfBody:
      'يقتصر خروج حركة البوابة بدقة على أصول HTTPS المعتمدة للمزودين مع تعطيل إعادة التوجيه أثناء تبادل بيانات الاعتماد ورفض نطاقات IP الخاصة.',
    vaultTitle: 'تجزئة المفاتيح وخزنة AES-256-GCM',
    vaultBodyBeforeCode: 'تُخزَّن مفاتيح Wireseal (',
    vaultBodyAfterCode:
      ') بصيغة بصمة SHA-256 فقط. وتُشفَّر مفاتيح المزودين باستخدام AES-256-GCM مع IV فريد لكل سجل، بينما تنظف خطوط البناء أسرار الخادم قبل النشر.',
    reportTitle: 'الإبلاغ عن الثغرات الأمنية',
    reportBodyBeforeEmail: 'يرجى الإبلاغ عن الثغرات الأمنية بمسؤولية إلى ',
    reportBodyAfterEmail: ' مع خطوات إعادة الإنتاج. لا تُرفق أبداً مفاتيح حية أو أسراراً خاصة.',
  },
};
