// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const trPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — Açık Kaynak Doğrulanmış Ücretsiz AI Ağ Geçidi',
      absoluteTitle: true,
      description:
        'OpenAI/Anthropic/Gemini 429 limitlerinden kartsız ücretsiz AI sağlayıcılarla otomatik kurtulun; Ed25519 makbuzları, RFC 6962 ve %0 BYOK komisyonu.',
      ogAlt:
        'Wireseal — Ed25519 makbuzları ve %0 BYOK komisyonu ile kriptografik olarak doğrulanmış ücretsiz AI API ağ geçidi',
    },
    '/models': {
      title: 'Doğrulanmış Ücretsiz AI Modelleri — LLM ve Medya',
      description:
        'Kartsız sağlayıcılardaki canlı doğrulanmış ücretsiz AI modellerini karşılaştırın: LLM, Karar, Görüntü, Ses, 3D ve RAG, Ed25519 makbuzlarıyla.',
      ogAlt: 'Wireseal — Doğrulanmış Ücretsiz AI Modelleri',
    },
    '/chat': {
      title: 'AI Sohbet — Ed25519 Doğrulamalı Canlı Akış',
      description:
        'Kartsız sağlayıcılardaki ücretsiz doğrulanmış AI modellerini tarayıcıda kullanın: yerel IndexedDB geçmişi, Görsel, OCR, /imagine ve Ed25519.',
      ogAlt: 'Wireseal AI Sohbet Çalışma Alanı',
    },
    '/keys': {
      title: 'API Anahtarları ve Şifreli BYOK Kasası',
      description:
        'Tek Tık OAuth, AES-256-GCM şifreli BYOK kasası, yedek geçiş komboları ve %0 komisyonla kartsız AI sağlayıcılar için ücretsiz wsl_live_ anahtarları.',
      ogAlt: 'Wireseal API Anahtarları ve Şifreli BYOK Kasası',
    },
    '/verify': {
      title: 'Özgünlük Merkezi ve Ed25519 Makbuz Doğrulayıcı',
      description:
        'Ed25519 makbuzlarını ve RFC 6962 C2SP Merkle kanıtlarını tarayıcıda çevrimdışı doğrulayın; {models} modelde canlı sessiz değişim ve JWKS inceleyin.',
      ogAlt: 'Wireseal Özgünlük Merkezi ve Ed25519 Makbuz Doğrulayıcı',
    },
    '/connect': {
      title: 'Wireseal MCP Sunucusu, SDK ve CLI Bağlantı Rehberi',
      description:
        '{models} doğrulanmış ücretsiz AI modeli için hazır Wireseal MCP sunucusu, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline ve OpenAI/Anthropic.',
      ogAlt: 'OpenAI, Anthropic, Claude Code ve MCP için Wireseal Bağlantı Rehberi',
    },
    '/status': {
      title: 'Canlı Model Kaydı ve Durum Paneli',
      description:
        '{providers} kartsız sağlayıcıdaki {models} ücretsiz AI modeli için canlı durum: 24s çalışma süresi, p50 TTFT, kuantizasyon, ZDR ve kota sıfırlama.',
      ogAlt: 'Wireseal Canlı Model Kaydı ve Durum',
    },
    '/observatory': {
      title: 'Ücretsiz AI Gözlemevi — Hız ve Güvenilirlik',
      description:
        'Dinamik yönlendirmeyi besleyen kartsız ücretsiz AI sağlayıcılarında 24 saatlik canlı p50/p95 TTFT, hız, başarı oranı ve 429 telemetrisi.',
      ogAlt: 'Wireseal Ücretsiz AI Gözlemevi — Canlı Hız, TTFT ve 429 Güvenilirlik Sıralaması',
    },
    '/pricing': {
      title: 'Fiyatlandırma — $0.00 Ağ Geçidi ve %0 BYOK',
      description:
        'Wireseal {models} doğrulanmış ücretsiz model ve {providers} kartsız sağlayıcıda aylık $0.00 ve %0 BYOK komisyonludur; değişiklikte ön bildirim yapılır.',
      ogAlt: 'Wireseal Fiyatlandırma — $0.00 Ağ Geçidi ve %0 BYOK Komisyonu',
    },
    '/free-ai-api': {
      title: 'Ücretsiz AI API’ler — Kartsız Yenilenen Sağlayıcılar',
      description:
        'Kartsız sağlayıcılardaki $0.00 yenilenen ücretsiz AI API’leri karşılaştırın — %0 BYOK komisyonu, güvenli ZDR, otomatik geçiş ve Ed25519 makbuzları.',
      ogAlt: 'Ücretsiz AI API’ler — Wireseal’da Kartsız Yenilenen Sağlayıcılar ve Doğrulanmış Modeller',
    },
    '/sandbox': {
      title: 'Wireseal Sandbox — Sıfır Maliyetli Test Ortamı · Wireseal',
      absoluteTitle: true,
      description:
        'sandbox.wireseal.dev üzerinde kimlik bilgisi olmadan OpenAI, Anthropic (/v1/messages), Responses, SSE akışı, :redact ve Ed25519 makbuzlarını test edin.',
      ogAlt: 'Wireseal Sıfır Maliyetli API Test Ortamı',
    },
    '/about': {
      title: 'Wireseal Hakkında — Açık Çekirdek Doğrulanmış AI Ağ Geçidi',
      description:
        'Kartsız $0.00 sağlayıcıları %0 BYOK komisyonu, Ed25519 makbuzları ve C2SP Merkle günlükleriyle birleştiren açık kaynak AGPL-3.0/Apache-2.0 ağ geçidi.',
      ogAlt: 'Wireseal Hakkında',
    },
    '/contact': {
      title: 'İletişim ve Destek — Wireseal',
      absoluteTitle: true,
      description:
        'support@wireseal.dev, GitHub Issues, özel Güvenlik Bildirimleri veya X (@Wireseal) üzerinden ulaşın. Satış duvarı olmayan açık kaynak destek.',
      ogAlt: 'Wireseal İletişim',
    },
    '/security': {
      title: 'Güvenlik Mimarisi ve Ed25519 Kanıtları',
      description:
        'Wireseal güvenlik mimarisi: Ed25519 imzalı makbuzlar, RFC 6962 C2SP Merkle karoları, Anti-StealC araç duvarı, AES-256-GCM kasa ve SSRF koruması.',
      ogAlt: 'Wireseal Güvenlik Mimarisi',
    },
  },
  pricing: {
    h1: 'Fiyatlandırma ve Sıfır Ücret Politikası',
    subtitleBeforePrice: 'Wireseal ',
    subtitlePrice: 'aylık $0.00',
    subtitleMiddle: ' ve ',
    subtitleMarkup: '%0 BYOK komisyonu',
    subtitleAfterMarkup:
      ' ile kredi kartı gerektirmeden çalışır. Ücret politikasında herhangi bir değişiklik öncesinde mutlaka bildirim yapılır.',
    ctaMintKey: 'Ücretsiz Anahtar Oluştur ($0.00)',
    ctaBrowseModels: 'Modellere Göz At',
    hostedTitle: 'Barındırılan Genel Ağ Geçidi',
    hostedPrice: '$0.00 / ay',
    hostedDescBeforeHeader:
      'Tek Tık OAuth, şifreli BYOK anahtarları ({maxCreds} yuvaya kadar), kayıtsız bulut havuzları veya durumsuz ',
    hostedDescAfterHeader: ' başlıkları kullanın.',
    hostedBullet1Strong: '%0 BYOK komisyonu',
    hostedBullet1Rest: ' ($0.00 ücret)',
    hostedBullet2Template:
      '{providers} sağlayıcıda {total} model ({llms} LLM, {media} Medya, {decisions} Karar)',
    hostedBullet3Template:
      '{maxKeys} etkin kapsamlı anahtar (saatte {maxPerHour} yeni anahtar, 1–120 RPM) · {maxPresets} özel kombo ({maxSteps} adım)',
    hostedBullet4Prefix: 'Ed25519 makbuzları, C2SP Merkle günlüğü, ',
    selfHostedTitle: 'Kendi Sunucunuzda Açık Çekirdek',
    selfHostedDesc:
      'Ağ geçidi, doğrulayıcı ve portalı kendi Cloudflare Workers ve Neon Postgres ücretsiz katmanlarınızda barındırın (~48 bin istek/gün).',
    selfHostedBullet1Label: 'Ağ geçidi ve portal: ',
    selfHostedBullet2Label: 'TypeScript ve Python SDK’ları + CLI: ',
    selfHostedBullet3: 'Kurumsal ödeme duvarı veya özellik kilidi yok',
    selfHostedBullet4Prefix: 'Çevrimdışı doğrulama: ',
    comparisonTitle: 'Ağ Geçidi Karşılaştırması',
    comparisonAllLink: 'Tüm karşılaştırmalar →',
    colCapability: 'Özellik',
    rowByokMarkup: 'BYOK Komisyonu',
    rowByokWireseal: '%0 ($0.00)',
    rowByokOpenRouter: 'Aylık 25.000 $ çıkarım üzerinde %5 ücret',
    rowByokLiteLlm: 'Kendi sunucunuzda / ücretli kurumsal',
    rowOnline: 'Canlı Web Araması',
    rowOnlineWireseal: 'Dahil ($0.00)',
    rowOnlineOpenRouter: '1.000 arama sonucu başına $4',
    rowOnlineLiteLlm: 'Harici araç entegrasyonu',
    rowProviders: 'Kartsız Sağlayıcılar',
    rowProvidersWiresealTemplate: '{providers} yenilenen havuz + otomatik geçiş',
    rowProvidersOpenRouter: '1 toplayıcı ($0 ile 50 RPD)',
    rowProvidersLiteLlm: 'Kimlik bilgilerini kendiniz yönetin',
    rowProof: 'Kriptografik Kanıt',
    rowProofWireseal: 'Ed25519 makbuzları + C2SP Merkle günlüğü',
    rowProofNone: 'Yok',
    policyTitle: 'Sıfır Ücret Politikası',
    policyBodyBeforeTerms:
      'Çıkarım işlemleri bağlı kendi ücretsiz katman kotalarınız veya açık kayıtsız havuzlar üzerinden çalışır. Üretim kullanımından önce ',
    policyTerms: 'Hizmet Şartları',
    policyAnd: ' ve ',
    policyPrivacy: 'Gizlilik Politikası',
    policyAfterPrivacy: ' belgelerini inceleyin.',
    supportTitle: 'Ticari Lisans ve Barındırma Desteği',
    supportLicenseBeforeCode: 'Kapalı kaynaklı yazılıma ',
    supportLicenseAfterCode:
      ' ağ geçidini gömmek veya ticari SLA almak mı istiyorsunuz? İletişim: ',
    supportCryptoPrefix:
      'Cloudflare Workers ve Postgres barındırma giderlerine destek için isteğe bağlı kripto bağışı (Ethereum, Base veya Arbitrum üzerinde ETH / USDC): ',
  },
  freeAiApi: {
    breadcrumbHome: 'Ana Sayfa',
    breadcrumbCurrent: 'Ücretsiz API’ler',
    updatedPrefix: 'Güncellendi',
    h1: 'Ücretsiz AI API’ler — Kartsız Sağlayıcılar',
    subtitleTemplate:
      'Otomatik yedek geçiş, :zdr ve Ed25519 makbuzlarıyla {providers} kartsız ücretsiz havuz için tek açık kaynak anahtar.',
    ctaGetKey: 'Ücretsiz Anahtar Al',
    ctaAllModels: 'Tüm Modeller',
    kpiCostLabel: 'Maliyet ve Komisyon',
    kpiPoolsLabel: 'Kartsız Havuzlar',
    kpiPoolsValueTemplate: '{providers} Sağlayıcı',
    kpiZdrLabel: 'ZDR Ücretsiz Havuzlar',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: 'Protokoller',
    quickstartHeading: 'Hızlı Başlangıç',
    quickstartAllConfigs: 'Tüm SDK ve IDE yapılandırmaları →',
    quickstartCliCaption: 'Kodlama araçlarını otomatik yapılandır',
    hubsHeading: 'Model Ailesi veya Moda Göre Göz At',
    topModelsHeading: 'Öne Çıkan Ücretsiz Modeller',
    browseAllModelsTemplate: 'Tüm {total} modele göz at →',
    colModel: 'Model',
    colContext: 'Bağlam',
    colSpeed: 'Hız',
    colPools: 'Havuzlar',
    colPrivacy: 'Gizlilik',
    nonZdr: 'ZDR Dışı',
    useZdr: ':zdr kullanın',
    guidesCompareHeading: 'Kurulum Rehberleri ve Ağ Geçidi Karşılaştırmaları',
    allGuidesLink: 'Tüm Rehberler →',
    allCompareLink: 'Tüm Karşılaştırmalar →',
    faqSectionHeading: 'Sağlayıcı Dizini ve SSS',
    openProvidersLink: '/providers sayfasını aç →',
    allProvidersSummaryTemplate: 'Tüm {providers} kartsız ücretsiz sağlayıcı ve kotalar',
    colProvider: 'Sağlayıcı',
    colAccess: 'Erişim',
    colFreeLimits: 'Ücretsiz Limitler',
    colModels: 'Modeller',
    faq1Q: 'Kredi kartı olmadan hangi yapay zekâ API’leri ücretsizdir?',
    faq1ATemplate:
      'Wireseal, sınırlı başlangıç kredisi tuzağı olmayan yenilenen $0.00 kartsız AI sağlayıcılarını takip eder. Öne çıkanlar arasında Tek Tık OAuth havuzları ({oauthNames}), kayıtsız uzak bulut havuzları (AI Horde, BlockRun, Kilo Gateway) ve Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD ile Cohere Trial gibi yenilenen ücretsiz BYOK katmanları yer alır.',
    faq2Q: 'Ücretsiz AI API hız limitlerine takılmaktan nasıl kaçınılır?',
    faq2ATemplate:
      'Tek bir Wireseal wsl_live_ anahtarı arkasında %0 BYOK komisyonuyla birden fazla kartsız havuz bağlayın (/keys içinde {maxCreds} adede kadar AES-256-GCM şifreli yuva) ve :never-stop ekleyin ya da wireseal/never-stop çağırın. Bir sağlayıcı HTTP 402 veya 429 döndürdüğünde Wireseal sağlıklı başka bir sağlayıcıya geçer; :compact yinelenen yığın izlerini küçültür ve :cache deterministik tekrarlı istemleri Cloudflare Edge Cache üzerinden $0 sağlayıcı kotasıyla yanıtlar.',
    faq3Q: 'Hangi ücretsiz LLM API’leri Sıfır Veri Saklama (ZDR) destekler?',
    faq3ATemplate:
      'Wireseal; {zdrNames} dahil uygun ZDR ücretsiz sağlayıcıları üzerinden güvenli duruşlu Sıfır Veri Saklama (eğitim yok, istem saklama yok) yönlendirmesi yapar. :zdr eklemek (veya Kapsamlı Sanal Anahtarda Yalnızca ZDR’yi açmak), ZDR rotası yoksa HTTP 422 (zdr_route_unavailable) döndürür ve yalnızca RAM’de çalışan :redact sır maskeleme ile 15 dakikada bir C2SP Merkle günlüğüne sıkıştırılan Ed25519 makbuzlarıyla birlikte çalışır.',
    faq4Q: 'Ücretsiz AI API’leri OpenAI SDK, Anthropic Claude Code, Cursor ve MCP ile kullanabilir miyim?',
    faq4ATemplate:
      'Evet. Wireseal; OpenAI Chat Completions ({apiUrl}/v1/chat/completions), OpenAI Responses ({apiUrl}/v1/responses), yerleşik Anthropic Messages (Claude Code için {apiUrl}/v1/messages), Streamable HTTP MCP ({apiUrl}/mcp), Kalibreli Kararlar (/v1/decisions) ve çok modlu uç noktaları tek bir $0.00 wsl_live_ anahtarı, %0 BYOK komisyonu ve Anti-StealC araç çağrısı güvenliğiyle sunar.',
  },
  sandbox: {
    h1: 'Sıfır Maliyetli API Sandbox',
    subtitleBeforeUrl: 'Deterministik test ortamı: ',
    subtitleAfterUrl: '. API anahtarı, kredi kartı gerekmez ve üretim hesabı durumu değiştirilmez.',
    endpointsHeading: 'Sandbox Uç Noktaları',
    colProtocol: 'Protokol',
    colUrl: 'Sandbox URL',
    colTestKey: 'Test Anahtarı (İsteğe Bağlı)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'Sandbox Model Kataloğu',
    authNone: 'Yok (herkese açık)',
    quickTestHeading: 'Hızlı Test (JSON, SSE ve Ed25519 Makbuzları)',
    quickTestBodyTemplate:
      'Her sandbox yanıtı X-Wireseal-Sandbox: true başlığını ekler, gerçek :redact sır maskelemesini çalıştırır ve doğrulanabilir bir Ed25519 makbuzu (X-Wireseal-Signature) imzalar.',
    curlHeader: 'cURL — OpenAI Sandbox Tamamlama',
    navDevelopers: '← API ve Geliştirici Portalı',
    navMintKey: 'Üretim Anahtarı Oluştur →',
    navVerify: 'Ed25519 Makbuzunu Doğrula →',
  },
  about: {
    h1: 'Wireseal Hakkında',
    subtitle: 'Yenilenen kartsız ücretsiz sağlayıcıları %0 komisyonla birleştiren açık kaynak doğrulanmış AI ağ geçidi.',
    whyTitle: 'Neden Wireseal',
    whyBody:
      'Ücretsiz yapay zekâ katmanları dağınıktır, hız limitine çabuk takılır ve sessiz model düşürmelerine açıktır. Wireseal; OpenAI, Anthropic, Responses ve MCP çağrılarını katı model sabitleme ve isteğe bağlı Never-Stop yedek geçişiyle kartsız havuzlarda yönlendirir.',
    quotasTitle: 'Kullanıcıya Ait Kotalar ve %0 Ücret',
    quotasBody:
      'Wireseal asla token satışı yapmaz veya BYOK ek ücreti almaz. Her istek kendi Tek Tık OAuth oturumlarınız, AES-256-GCM şifreli BYOK anahtarlarınız veya kayıtsız uzak bulut havuzları (AI Horde, BlockRun, Kilo Gateway) üzerinden çalışır.',
    verifyTitle: 'Kriptografik Doğrulama',
    verifyBodyBeforeLink:
      'Yanıtlar yalnızca özet içeren Ed25519 makbuzları üretir (düz metin istem saklanmaz); her 15 dakikada bir RFC 6962 C2SP Merkle günlüğüne sıkıştırılır ve ',
    verifyBodyBetween: ' sayfasında veya çevrimdışı olarak şu araçla doğrulanabilir: ',
    licenseTitle: 'Açık Çekirdek Lisanslama',
    licenseBodyBeforeAgpl: 'Ağ geçidi, doğrulayıcı ve web portalı ',
    licenseBodyBetween: ' lisanslıdır; SDK’lar (@wireseal/sdk, Python wireseal) ve CLI ise ',
    licenseBodyAfterApache: ' lisanslıdır. Kaynak kod: ',
    linkDevelopers: 'Geliştirici Portalı →',
    linkSecurity: 'Güvenlik →',
    linkContact: 'İletişim →',
  },
  contact: {
    h1: 'İletişim ve Destek',
    subtitle: 'Doğrudan açık kaynak desteği, sağlayıcı önerileri ve güvenlik bildirimleri.',
    emailTitle: 'E-posta',
    emailSub: 'Hesap yardımı, hibeler, OAuth veya sponsorluk',
    bugsTitle: 'Hatalar ve Sağlayıcı Önerileri',
    bugsSub: 'Herkese açık sorun takipçisi ve topluluk soru-cevap',
    securityTitle: 'Güvenlik Bildirimi',
    securitySub: 'Kriptografi veya kasa hataları için özel bildirim',
    updatesTitle: 'Güncellemeler ve Durum',
    updatesSub: 'Sürüm notları ve canlı çalışma süresi telemetrisi',
  },
  security: {
    h1: 'Güvenlik Mimarisi',
    subtitle: 'Kriptografik yanıt doğrulama, şifreli kullanıcı anahtarları ve güvenli duruşlu ağ geçidi savunmaları.',
    receiptsTitle: 'Ed25519 Makbuzları ve C2SP Merkle Karoları',
    receiptsBodyBeforeJwks:
      'Yanıtlar istek/yanıt SHA-256 özetlerini, sabitlenmiş kaynağı ve hizmet verilen model slug’ını imzalar. Genel anahtarlar: ',
    receiptsBodyAnd: ' ve ',
    receiptsBodyMid: '. Kaydedilen makbuzlar her 15 dakikada bir RFC 6962 karolarına sıkıştırılır; doğrulama: ',
    receiptsBodyOr: ' veya ',
    firewallTitle: 'Anti-StealC Araç Güvenlik Duvarı',
    firewallBody:
      'Üst sağlayıcıdan gelen her araç çağrısı isteğinizde bildirilen kesin araç listesine göre denetlenir. Bildirilmemiş çağrılar IDE veya ajanınıza ulaşmadan engellenir; bozuk JSON başlık ve makbuzlarda işaretlenir.',
    ssrfTitle: 'SSRF ve Sabitlenmiş Kaynaklar',
    ssrfBody:
      'Dışa giden ağ trafiği yalnızca denetlenmiş HTTPS sağlayıcı kaynaklarına izin verir; kimlik doğrulama alışverişlerinde yönlendirmeler kapalıdır ve özel IP aralıkları reddedilir.',
    vaultTitle: 'Anahtar Özetleme ve AES-256-GCM Kasası',
    vaultBodyBeforeCode: 'Wireseal anahtarları (',
    vaultBodyAfterCode:
      ') yalnızca SHA-256 özeti olarak saklanır. Sağlayıcı anahtarları kayıt başına benzersiz IV ile AES-256-GCM ile şifrelenir ve derleme hatları dağıtım öncesinde sunucu sırlarını temizler.',
    reportTitle: 'Güvenlik Açığı Bildirimi',
    reportBodyBeforeEmail: 'Güvenlik sorunlarını yeniden oluşturma adımlarıyla birlikte sorumlu şekilde ',
    reportBodyAfterEmail: ' adresine bildirin. Asla canlı anahtar veya gizli sır eklemeyin.',
  },
};
