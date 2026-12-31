// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const faPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — درگاه متن‌باز و تأییدشده API رایگان هوش مصنوعی',
      absoluteTitle: true,
      description:
        'یک کلید رایگان برای همه محدودیت‌های OpenAI، Anthropic و MCP بدون کارت بانکی، با سوییچ خودکار 429، امضای Ed25519 و ۰٪ کارمزد BYOK.',
      ogAlt: 'Wireseal — درگاه متن‌باز API رایگان هوش مصنوعی با رسید Ed25519 و ۰٪ کارمزد BYOK',
    },
    '/models': {
      title: 'فهرست مدل‌های رایگان هوش مصنوعی — LLM و چندرسانه‌ای',
      description:
        'مقایسه و بررسی {models} مدل رایگان هوش مصنوعی در {providers} سرویس‌دهنده بدون کارت بانکی: LLM، تصمیم‌گیری، تصویر، صدا و RAG با رسید Ed25519.',
      ogAlt: 'Wireseal — فهرست مدل‌های رایگان هوش مصنوعی',
    },
    '/chat': {
      title: 'گفتگوی هوش مصنوعی — استریم مستقیم با رسید Ed25519',
      description:
        'چت مستقیم در مرورگر با مدل‌های رایگان هوش مصنوعی، تاریخچه ۱۰۰٪ محلی در IndexedDB، بینایی، OCR، تولید تصویر و امضای رمزنگاری Ed25519.',
      ogAlt: 'فضای گفتگوی هوش مصنوعی Wireseal',
    },
    '/keys': {
      title: 'کلیدهای API و خزانه رمزنگاری‌شده BYOK',
      description:
        'ساخت کلید رایگان wsl_live_ با اتصال یک‌کلیکی OAuth، خزانه رمزنگاری‌شده AES-256-GCM برای BYOK، کمبوهای سوییچ خودکار و ۰٪ کارمزد.',
      ogAlt: 'کلیدهای API و خزانه BYOK در Wireseal',
    },
    '/verify': {
      title: 'مرکز اصالت و بررسی آفلاین رسید Ed25519',
      description:
        'راستی‌آزمایی آفلاین رسیدهای Ed25519 و اثبات مرکل RFC 6962 C2SP در مرورگر و رصد زنده جایگزینی پنهان در {models} مدل هوش مصنوعی.',
      ogAlt: 'مرکز راستی‌آزمایی رسید Ed25519 در Wireseal',
    },
    '/connect': {
      title: 'راهنمای اتصال MCP، SDK و CLI به Wireseal',
      description:
        'اتصال سریع Claude Code، Grok Build، Cline، سرور MCP و SDKهای TypeScript و Python به {models} مدل رایگان هوش مصنوعی با یک دستور CLI.',
      ogAlt: 'راهنمای اتصال Wireseal به OpenAI، Anthropic، Claude Code و MCP',
    },
    '/status': {
      title: 'وضعیت زنده مدل‌ها و رجیستری سرویس‌دهنده‌ها',
      description:
        'وضعیت آنلاین {models} مدل رایگان هوش مصنوعی در {providers} سرویس‌دهنده بدون کارت: آپتایم ۲۴ ساعته، تأخیر TTFT، وضعیت ZDR و ساعت ریست سهمیه.',
      ogAlt: 'وضعیت زنده مدل‌ها در Wireseal',
    },
    '/observatory': {
      title: 'رصدخانه سرعت و پایداری هوش مصنوعی رایگان',
      description:
        'تله‌متری زنده ۲۴ ساعته p50/p95 TTFT، سرعت توکن، نرخ موفقیت و خطای 429 میان سرویس‌دهنده‌های رایگان بدون کارت.',
      ogAlt: 'رصدخانه زنده سرعت و پایداری Wireseal',
    },
    '/pricing': {
      title: 'تعرفه — درگاه $0.00 و ۰٪ کارمزد BYOK',
      description:
        'استفاده از Wireseal با تعرفه $0.00 ماهانه و ۰٪ کارمزد BYOK روی {models} مدل رایگان و {providers} سرویس‌دهنده بدون کارت بانکی.',
      ogAlt: 'تعرفه Wireseal — رایگان با ۰٪ کارمزد BYOK',
    },
    '/free-ai-api': {
      title: 'بهترین APIهای رایگان هوش مصنوعی بدون کارت بانکی',
      description:
        'مقایسه APIهای رایگان دوره‌ای $0.00 بدون نیاز به کارت بانکی، با ۰٪ کارمزد BYOK، مسیریابی ZDR، سوییچ خودکار 429 و رسید Ed25519.',
      ogAlt: 'فهرست جامع APIهای رایگان هوش مصنوعی بدون کارت در Wireseal',
    },
    '/sandbox': {
      title: 'سندباکس رایگان تست API — محیط آزمایشی Wireseal',
      absoluteTitle: true,
      description:
        'تست رایگان OpenAI، Anthropic (/v1/messages)، استریم SSE، :redact و رسیدهای واقعی Ed25519 در sandbox.wireseal.dev بدون نیاز به کلید.',
      ogAlt: 'محیط آزمایشی رایگان Wireseal Sandbox',
    },
    '/about': {
      title: 'درباره Wireseal — درگاه متن‌باز و تأییدشده هوش مصنوعی',
      description:
        'درگاه متن‌باز AGPL-3.0 / Apache-2.0 برای یکپارچه‌سازی سرویس‌دهنده‌های رایگان بدون کارت با ۰٪ کارمزد BYOK، رسید Ed25519 و لاگ مرکل C2SP.',
      ogAlt: 'درباره Wireseal',
    },
    '/contact': {
      title: 'تماس و پشتیبانی — Wireseal',
      absoluteTitle: true,
      description:
        'ارتباط مستقیم با تیم متن‌باز Wireseal از طریق ایمیل support@wireseal.dev، GitHub Issues، گزارش امنیتی خصوصی یا X (@Wireseal).',
      ogAlt: 'تماس با Wireseal',
    },
    '/security': {
      title: 'معماری امنیت و اثبات رمزنگاری Ed25519',
      description:
        'معماری امنیتی Wireseal: رسیدهای امضاشده Ed25519، لاگ مرکل RFC 6962 C2SP، فایروال ابزار Anti-StealC، خزانه AES-256-GCM و کنترل SSRF.',
      ogAlt: 'معماری امنیتی Wireseal',
    },
  },
  pricing: {
    h1: 'تعرفه و سیاست کارمزد صفر',
    subtitleBeforePrice: 'استفاده از Wireseal ',
    subtitlePrice: '$0.00 در ماه',
    subtitleMiddle: ' با ',
    subtitleMarkup: '۰٪ کارمزد BYOK',
    subtitleAfterMarkup:
      ' و بدون نیاز به کارت بانکی است. پیش از هرگونه تغییر احتمالی در سیاست تعرفه، اطلاع‌رسانی قبلی انجام خواهد شد.',
    ctaMintKey: 'ساخت کلید رایگان ($0.00)',
    ctaBrowseModels: 'مشاهده مدل‌ها',
    hostedTitle: 'درگاه ابری عمومی',
    hostedPrice: '$0.00 / ماه',
    hostedDescBeforeHeader:
      'از اتصال یک‌کلیکی OAuth، خزانه رمزنگاری‌شده BYOK (تا {maxCreds} اسلات)، استخرهای ابری بدون ثبت‌نام یا هدر بدون‌حالت ',
    hostedDescAfterHeader: ' استفاده کنید.',
    hostedBullet1Strong: '۰٪ کارمزد BYOK',
    hostedBullet1Rest: ' (کاملاً رایگان)',
    hostedBullet2Template:
      '{total} مدل ({llms} مدل زبانی، {media} چندرسانه‌ای، {decisions} تصمیم‌گیری) در {providers} سرویس‌دهنده',
    hostedBullet3Template:
      '{maxKeys} کلید فعال با محدودیت دلخواه ({maxPerHour} کلید جدید در ساعت، ۱ تا ۱۲۰ RPM) · {maxPresets} کمبوی سفارشی ({maxSteps} مرحله)',
    hostedBullet4Prefix: 'رسیدهای Ed25519، لاگ مرکل C2SP، ',
    selfHostedTitle: 'میزبانی شخصی متن‌باز (Self-Hosted)',
    selfHostedDesc:
      'درگاه، سرویس راستی‌آزمایی و پنل وب را روی پلن‌های رایگان Cloudflare Workers و Neon Postgres خودتان اجرا کنید (حدود ۴۸ هزار درخواست در روز).',
    selfHostedBullet1Label: 'درگاه و پنل وب: ',
    selfHostedBullet2Label: 'SDKهای TypeScript و Python + CLI: ',
    selfHostedBullet3: 'بدون دیوار پرداخت سازمانی یا قفل امکانات',
    selfHostedBullet4Prefix: 'راستی‌آزمایی آفلاین با ',
    comparisonTitle: 'مقایسه با سایر درگاه‌ها',
    comparisonAllLink: 'همه مقایسه‌ها ←',
    colCapability: 'قابلیت',
    rowByokMarkup: 'کارمزد BYOK',
    rowByokWireseal: '۰٪ ($0.00)',
    rowByokOpenRouter: '۵٪ کارمزد بالای ۲۵٬۰۰۰ دلار استنتاج ماهانه',
    rowByokLiteLlm: 'میزبانی شخصی / نسخه سازمانی پولی',
    rowOnline: 'جستجوی زنده وب',
    rowOnlineWireseal: 'رایگان ($0.00)',
    rowOnlineOpenRouter: '$4 به ازای هر ۱۰۰۰ نتیجه جستجو',
    rowOnlineLiteLlm: 'نیازمند ابزار خارجی',
    rowProviders: 'سرویس‌دهنده‌های بدون کارت',
    rowProvidersWiresealTemplate: '{providers} استخر رایگان دوره‌ای + سوییچ خودکار',
    rowProvidersOpenRouter: '۱ تجمیع‌کننده (۵۰ درخواست روزانه در پلن $0)',
    rowProvidersLiteLlm: 'مدیریت دستی کلیدها',
    rowProof: 'اثبات رمزنگاری',
    rowProofWireseal: 'رسیدهای Ed25519 + لاگ مرکل C2SP',
    rowProofNone: 'ندارد',
    policyTitle: 'سیاست هزینه صفر',
    policyBodyBeforeTerms:
      'پردازش مدل‌ها روی سهمیه‌های رایگان متصل‌شده خود شما یا استخرهای شفاف بدون ثبت‌نام انجام می‌شود. پیش از استفاده در محیط تولید، ',
    policyTerms: 'شرایط استفاده',
    policyAnd: ' و ',
    policyPrivacy: 'سیاست حریم خصوصی',
    policyAfterPrivacy: ' را مطالعه کنید.',
    supportTitle: 'لایسنس تجاری و حمایت از میزبانی',
    supportLicenseBeforeCode: 'اگر قصد دارید درگاه ',
    supportLicenseAfterCode:
      ' را داخل نرم‌افزار متن‌بسته استفاده کنید یا SLA تجاری می‌خواهید، تماس بگیرید: ',
    supportCryptoPrefix:
      'حمایت اختیاری کریپتو برای کمک به هزینه سرورهای Cloudflare Workers و Postgres (ETH / USDC روی شبکه‌های Ethereum، Base یا Arbitrum): ',
  },
  freeAiApi: {
    breadcrumbHome: 'خانه',
    breadcrumbCurrent: 'APIهای رایگان',
    updatedPrefix: 'به‌روزرسانی',
    h1: 'APIهای رایگان هوش مصنوعی — سرویس‌دهنده‌های بدون کارت',
    subtitleTemplate:
      'یک کلید متن‌باز برای {providers} سرویس‌دهنده رایگان بدون کارت با سوییچ خودکار، :zdr و رسیدهای Ed25519.',
    ctaGetKey: 'دریافت کلید رایگان',
    ctaAllModels: 'همه مدل‌ها',
    kpiCostLabel: 'هزینه و کارمزد',
    kpiPoolsLabel: 'استخرهای بدون کارت',
    kpiPoolsValueTemplate: '{providers} سرویس‌دهنده',
    kpiZdrLabel: 'مسیرهای رایگان ZDR',
    kpiZdrValueTemplate: '{zdr} مسیر ZDR',
    kpiProtocolsLabel: 'پروتکل‌ها',
    quickstartHeading: 'شروع سریع',
    quickstartAllConfigs: 'همه تنظیمات SDK و IDE ←',
    quickstartCliCaption: 'پیکربندی خودکار ابزارهای کدنویسی',
    hubsHeading: 'مرور بر اساس خانواده مدل یا نوع داده',
    topModelsHeading: 'برترین مدل‌های رایگان',
    browseAllModelsTemplate: 'مشاهده همه {total} مدل ←',
    colModel: 'مدل',
    colContext: 'زمینه',
    colSpeed: 'سرعت',
    colPools: 'مسیرها',
    colPrivacy: 'حریم خصوصی',
    nonZdr: 'غیر ZDR',
    useZdr: 'از :zdr استفاده کنید',
    guidesCompareHeading: 'راهنماهای اتصال و مقایسه درگاه‌ها',
    allGuidesLink: 'همه راهنماها ←',
    allCompareLink: 'همه مقایسه‌ها ←',
    faqSectionHeading: 'فهرست سرویس‌دهنده‌ها و پرسش‌های متداول',
    openProvidersLink: 'مشاهده /providers ←',
    allProvidersSummaryTemplate: 'همه {providers} سرویس‌دهنده رایگان بدون کارت و سهمیه‌ها',
    colProvider: 'سرویس‌دهنده',
    colAccess: 'روش اتصال',
    colFreeLimits: 'سهمیه رایگان',
    colModels: 'مدل‌ها',
    faq1Q: 'کدام APIهای هوش مصنوعی بدون کارت بانکی رایگان هستند؟',
    faq1ATemplate:
      'Wireseal فقط سرویس‌دهنده‌های رایگان دوره‌ای $0.00 بدون کارت بانکی و بدون تله اعتبار محدود اولیه را پوشش می‌دهد؛ شامل اتصال یک‌کلیکی OAuth ({oauthNames})، استخرهای ابری بدون ثبت‌نام (AI Horde، BlockRun، Kilo Gateway) و کلیدهای رایگان BYOK مانند Google AI Studio، Groq Free، NVIDIA NIM، Munito EU ZDR، Vaaya AI، CLōD و Cohere Trial.',
    faq2Q: 'چطور از خوردن به محدودیت (429) APIهای رایگان جلوگیری کنیم؟',
    faq2ATemplate:
      'چند استخر رایگان بدون کارت را زیر یک کلید wsl_live_ با ۰٪ کارمزد BYOK (تا {maxCreds} اسلات رمزنگاری‌شده AES-256-GCM در /keys) ترکیب کنید و پسوند :never-stop یا مدل wireseal/never-stop را صدا بزنید. هرگاه یک سرویس‌دهنده خطای 402 یا 429 برگرداند، Wireseal خودکار به مسیر سالم بعدی سوییچ می‌کند.',
    faq3Q: 'کدام APIهای رایگان LLM از عدم ذخیره داده (ZDR) پشتیبانی می‌کنند؟',
    faq3ATemplate:
      'ارائه‌دهندگان واجد شرایط شامل {zdrNames} هستند. پسوند ‎:zdr را اضافه کنید یا حالت ZDR-Only را برای کلیدتان فعال کنید. اگر مسیر واجد شرایطی در دسترس نباشد، Wireseal خطای HTTP 422 را برمی‌گرداند. می‌توانید ‎:zdr را با ‎:redact ترکیب کنید.',
    faq4Q: 'آیا می‌توان از این APIهای رایگان در OpenAI SDK، Claude Code، Grok Build و MCP استفاده کرد؟',
    faq4ATemplate:
      'بله. Wireseal اندپوینت‌های OpenAI Chat ({apiUrl}/v1/chat/completions)، OpenAI Responses ({apiUrl}/v1/responses)، Anthropic Messages ({apiUrl}/v1/messages برای Claude Code)، سرور MCP ({apiUrl}/mcp) و اندپوینت‌های چندرسانه‌ای را پشت یک کلید رایگان wsl_live_ ارائه می‌دهد.',
  },
  sandbox: {
    h1: 'سندباکس رایگان تست API',
    subtitleBeforeUrl: 'محیط آزمایشی قطعی در نشانی ',
    subtitleAfterUrl: '. بدون نیاز به کلید API، کارت بانکی یا تغییر در وضعیت حساب اصلی.',
    endpointsHeading: 'اندپوینت‌های سندباکس',
    colProtocol: 'پروتکل',
    colUrl: 'نشانی سندباکس',
    colTestKey: 'کلید آزمایشی (اختیاری)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'فهرست مدل‌های سندباکس',
    authNone: 'ندارد (عمومی)',
    quickTestHeading: 'تست سریع (JSON، استریم SSE و رسید Ed25519)',
    quickTestBodyTemplate:
      'هر پاسخ سندباکس هدر X-Wireseal-Sandbox: true را برمی‌گرداند، حذف اسرار :redact را اجرا می‌کند و یک رسید قابل‌تایید Ed25519 (X-Wireseal-Signature) امضا می‌کند.',
    curlHeader: 'cURL — درخواست آزمایشی OpenAI Sandbox',
    navDevelopers: '← پورتال API و توسعه‌دهندگان',
    navMintKey: 'ساخت کلید اصلی ←',
    navVerify: 'بررسی رسید Ed25519 ←',
  },
  about: {
    h1: 'درباره Wireseal',
    subtitle: 'درگاه متن‌باز و تأییدشده هوش مصنوعی برای یکپارچه‌سازی سرویس‌دهنده‌های رایگان بدون کارت با ۰٪ کارمزد.',
    whyTitle: 'چرا Wireseal',
    whyBody:
      'سرویس‌های رایگان هوش مصنوعی پراکنده‌اند، سریع به محدودیت می‌خورند و گاهی بی‌سروصدا مدل ضعیف‌تر برمی‌گردانند. Wireseal درخواست‌های OpenAI، Anthropic، Responses و MCP را با قفل دقیق مدل و سوییچ خودکار اختیاری Never-Stop مدیریت می‌کند.',
    quotasTitle: 'سهمیه‌های متعلق به کاربر و ۰٪ کارمزد',
    quotasBody:
      'Wireseal هرگز توکن بازفروش نمی‌کند و کارمزد BYOK نمی‌گیرد. همه درخواست‌ها روی نشست‌های OAuth یک‌کلیکی، کلیدهای رمزنگاری‌شده AES-256-GCM خودتان یا استخرهای ابری بدون ثبت‌نام (AI Horde، BlockRun، Kilo Gateway) اجرا می‌شوند.',
    verifyTitle: 'راستی‌آزمایی رمزنگاری',
    verifyBodyBeforeLink:
      'رسیدهای Ed25519 به‌جای متن درخواست، هش آن را دارند. فقط رسیدهای ذخیره‌شده می‌توانند در گزارش مرکل C2SP ثبت شوند. بررسی آنلاین در ',
    verifyBodyBetween: ' یا بررسی آفلاین با ',
    licenseTitle: 'لایسنس متن‌باز (Open-Core)',
    licenseBodyBeforeAgpl: 'درگاه، سرویس راستی‌آزمایی و پنل وب با لایسنس ',
    licenseBodyBetween: ' و SDKها (@wireseal/sdk، پایتون wireseal) و CLI با لایسنس ',
    licenseBodyAfterApache: ' منتشر شده‌اند. کد منبع: ',
    linkDevelopers: 'پورتال توسعه‌دهندگان ←',
    linkSecurity: 'امنیت ←',
    linkContact: 'تماس ←',
  },
  contact: {
    h1: 'تماس و پشتیبانی',
    subtitle: 'پشتیبانی مستقیم متن‌باز، پیشنهاد سرویس‌دهنده جدید و گزارش امنیتی.',
    emailTitle: 'ایمیل',
    emailSub: 'پشتیبانی حساب، گرنت‌ها، OAuth یا اسپانسری',
    bugsTitle: 'گزارش باگ و پیشنهاد سرویس‌دهنده',
    bugsSub: 'رهگیری عمومی مسائل و پرسش و پاسخ جامعه',
    securityTitle: 'گزارش آسیب‌پذیری امنیتی',
    securitySub: 'گزارش خصوصی برای باگ‌های رمزنگاری یا خزانه کلید',
    updatesTitle: 'به‌روزرسانی‌ها و وضعیت زنده',
    updatesSub: 'یادداشت‌های انتشار و تله‌متری آنلاین سرویس',
  },
  security: {
    h1: 'معماری امنیت',
    subtitle: 'تأیید رمزنگاری پاسخ‌ها، کلیدهای رمزنگاری‌شده کاربران و دفاع‌های توقف-ایمن درگاه.',
    receiptsTitle: 'رسیدهای Ed25519 و تایل‌های مرکل C2SP',
    receiptsBodyBeforeJwks:
      'پاسخ‌ها هش SHA-256 درخواست و پاسخ، مبدا قفل‌شده و شناسه مدل سرو‌شده را امضا می‌کنند. کلیدهای عمومی: ',
    receiptsBodyAnd: ' و ',
    receiptsBodyMid: '. رسیدهای ذخیره‌شده هر ۱۵ دقیقه در تایل‌های RFC 6962 فشرده می‌شوند؛ مسیر راستی‌آزمایی: ',
    receiptsBodyOr: ' یا ',
    firewallTitle: 'فایروال ابزار Anti-StealC',
    firewallBody:
      'هر فراخوانی ابزار از سمت سرویس‌دهنده با فهرست دقیق ابزارهای اعلام‌شده در درخواست شما تطبیق داده می‌شود. فراخوانی‌های اعلام‌نشده پیش از رسیدن به IDE یا عامل شما مسدود می‌شوند.',
    ssrfTitle: 'محافظت SSRF و دامنه‌های قفل‌شده',
    ssrfBody:
      'خروجی شبکه درگاه صرفاً به دامنه‌های HTTPS ممیزی‌شده سرویس‌دهنده‌ها محدود است، ریدایرکت در تبادل اعتبارنامه‌ها بسته است و رنج IPهای خصوصی مسدود می‌شوند.',
    vaultTitle: 'هش کلیدها و خزانه AES-256-GCM',
    vaultBodyBeforeCode: 'کلیدهای Wireseal (',
    vaultBodyAfterCode:
      ') فقط به‌صورت هش SHA-256 ذخیره می‌شوند. کلیدهای سرویس‌دهنده‌ها با AES-256-GCM و IV اختصاصی برای هر رکورد رمزنگاری می‌شوند.',
    reportTitle: 'گزارش آسیب‌پذیری',
    reportBodyBeforeEmail: 'مسائل امنیتی را مسئولانه با مراحل بازتولید به نشانی ',
    reportBodyAfterEmail: ' ارسال کنید. هرگز کلید واقعی یا اسرار خصوصی پیوست نکنید.',
  },
};
