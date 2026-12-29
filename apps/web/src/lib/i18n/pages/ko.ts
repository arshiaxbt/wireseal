// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const koPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — 오픈소스 검증된 무료 AI 게이트웨이',
      absoluteTitle: true,
      description:
        '카드 불필요 무료 AI 풀 간 OpenAI/Anthropic/Gemini 429 자동 복구. Ed25519 영수증, RFC 6962 투명성 로그, BYOK 수수료 0%.',
      ogAlt:
        'Wireseal — Ed25519 영수증과 BYOK 수수료 0%를 제공하는 암호화 검증 무료 AI API 게이트웨이',
    },
    '/models': {
      title: '검증된 무료 AI 모델 — LLM 및 멀티모달',
      description:
        '카드 불필요 프로바이더의 실시간 검증 무료 AI 모델을 비교하세요. LLM, 의사결정, 이미지, 오디오, 3D, RAG 및 Ed25519 영수증 지원.',
      ogAlt: 'Wireseal — 검증된 무료 AI 모델',
    },
    '/chat': {
      title: 'AI 채팅 — Ed25519 검증 실시간 스트리밍',
      description:
        '브라우저에서 카드 불필요 무료 AI 모델을 바로 스트리밍하세요. 로컬 IndexedDB 히스토리, 비전, OCR, /imagine, Ed25519 영수증 지원.',
      ogAlt: 'Wireseal AI 채팅 워크스페이스',
    },
    '/keys': {
      title: 'API 키 및 암호화 BYOK 볼트',
      description:
        '원클릭 OAuth, AES-256-GCM 암호화 BYOK 볼트, 페일오버 콤보와 BYOK 수수료 0%로 무료 wsl_live_ 키를 발급하세요.',
      ogAlt: 'Wireseal API 키 및 암호화 BYOK 볼트',
    },
    '/verify': {
      title: '진위 검증 센터 및 Ed25519 영수증 검증기',
      description:
        '브라우저에서 오프라인으로 Ed25519 영수증과 RFC 6962 C2SP Merkle 증명을 검증하고 {models}개 모델의 사일런트 스왑 및 JWKS를 확인하세요.',
      ogAlt: 'Wireseal 진위 검증 센터 및 Ed25519 영수증 검증기',
    },
    '/connect': {
      title: 'Wireseal MCP 서버, SDK 및 CLI 연동 가이드',
      description:
        '{models}개 검증된 무료 AI 모델에 MCP 서버, TypeScript/Python SDK, CLI, Claude Code, Cursor, Cline, OpenAI/Anthropic을 바로 연결하세요.',
      ogAlt: 'OpenAI, Anthropic, Claude Code, MCP용 Wireseal 연동 가이드',
    },
    '/status': {
      title: '실시간 모델 상태 및 레지스트리',
      description:
        '{providers}개 카드 불필요 프로바이더, {models}개 무료 AI 모델의 24시간 가동률, p50 TTFT, 양자화, ZDR, 할당량 리셋 시각을 확인하세요.',
      ogAlt: 'Wireseal 실시간 모델 상태 및 레지스트리',
    },
    '/observatory': {
      title: '무료 AI 옵저버토리 — 속도 및 안정성',
      description:
        '동적 라우팅에 반영되는 카드 불필요 무료 AI 프로바이더의 24시간 p50/p95 TTFT, 처리량, 성공률, 429 발생률 텔레메트리.',
      ogAlt: 'Wireseal 무료 AI 옵저버토리 — 실시간 속도, TTFT 및 429 안정성 순위',
    },
    '/pricing': {
      title: '요금 — $0.00 게이트웨이 및 BYOK 수수료 0%',
      description:
        'Wireseal은 {providers}개 카드 불필요 프로바이더와 {models}개 무료 모델에서 월 $0.00, BYOK 수수료 0%입니다. 요금 변경 시 사전 안내합니다.',
      ogAlt: 'Wireseal 요금 — $0.00 게이트웨이 및 BYOK 수수료 0%',
    },
    '/free-ai-api': {
      title: '무료 AI API — 카드 불필요 지속 무료 프로바이더',
      description:
        '카드 불필요 지속 $0.00 무료 AI API를 비교하세요. BYOK 수수료 0%, fail-closed ZDR 라우팅, 자동 페일오버, Ed25519 영수증 지원.',
      ogAlt: 'Wireseal 무료 AI API — 카드 불필요 지속 무료 프로바이더 및 검증된 모델',
    },
    '/sandbox': {
      title: 'Wireseal 샌드박스 — 무과금 API 테스트 환경 · Wireseal',
      absoluteTitle: true,
      description:
        '인증 정보 없이 sandbox.wireseal.dev에서 OpenAI, Anthropic(/v1/messages), Responses, SSE, :redact, Ed25519 영수증을 테스트하세요.',
      ogAlt: 'Wireseal 무과금 API 샌드박스',
    },
    '/about': {
      title: 'Wireseal 소개 — 오픈코어 검증된 AI 게이트웨이',
      description:
        'AGPL-3.0/Apache-2.0 오픈소스 AI 게이트웨이. 카드 불필요 $0.00 프로바이더를 BYOK 수수료 0%, Ed25519 영수증, C2SP Merkle 로그로 통합.',
      ogAlt: 'Wireseal 소개',
    },
    '/contact': {
      title: '문의 및 지원 — Wireseal',
      absoluteTitle: true,
      description:
        'support@wireseal.dev, GitHub Issues, 비공개 Security Advisories, X(@Wireseal)로 문의하세요. 영업 절차 없는 오픈소스 셀프서비스 지원.',
      ogAlt: 'Wireseal 문의',
    },
    '/security': {
      title: '보안 아키텍처 및 Ed25519 증명',
      description:
        'Wireseal 보안 아키텍처: Ed25519 서명 영수증, RFC 6962 C2SP Merkle 타일, Anti-StealC 도구 방화벽, AES-256-GCM 볼트 및 SSRF 차단.',
      ogAlt: 'Wireseal 보안 아키텍처',
    },
  },
  pricing: {
    h1: '요금 및 수수료 0% 정책',
    subtitleBeforePrice: 'Wireseal은 ',
    subtitlePrice: '월 $0.00',
    subtitleMiddle: ', ',
    subtitleMarkup: 'BYOK 수수료 0%',
    subtitleAfterMarkup:
      '이며 신용카드가 필요 없습니다. 요금 정책 변경 시 사전에 안내합니다.',
    ctaMintKey: '무료 키 발급 ($0.00)',
    ctaBrowseModels: '모델 둘러보기',
    hostedTitle: '호스팅 퍼블릭 게이트웨이',
    hostedPrice: '$0.00 / 월',
    hostedDescBeforeHeader:
      '원클릭 OAuth, 암호화된 BYOK 키(최대 {maxCreds}개 슬롯), 가입 불필요 클라우드 풀 또는 스테이트리스 ',
    hostedDescAfterHeader: ' 헤더로 사용할 수 있습니다.',
    hostedBullet1Strong: 'BYOK 수수료 0%',
    hostedBullet1Rest: ' ($0.00)',
    hostedBullet2Template:
      '{providers}개 프로바이더의 {total}개 모델(LLM {llms}, 미디어 {media}, 의사결정 {decisions})',
    hostedBullet3Template:
      '활성 스코프 키 최대 {maxKeys}개(시간당 신규 {maxPerHour}개, 1–120 RPM) · 커스텀 콤보 최대 {maxPresets}개(최대 {maxSteps}단계)',
    hostedBullet4Prefix: 'Ed25519 영수증, C2SP Merkle 로그, ',
    selfHostedTitle: '셀프 호스팅 오픈코어',
    selfHostedDesc:
      '직접 보유한 Cloudflare Workers 및 Neon Postgres 무료 티어(일 약 48K req)에 게이트웨이, Verifier, 포털을 배포할 수 있습니다.',
    selfHostedBullet1Label: '게이트웨이 및 포털: ',
    selfHostedBullet2Label: 'TypeScript / Python SDK 및 CLI: ',
    selfHostedBullet3: '엔터프라이즈 유료 장벽이나 기능 제한 없음',
    selfHostedBullet4Prefix: '오프라인 검증: ',
    comparisonTitle: '게이트웨이 비교',
    comparisonAllLink: '전체 비교 보기 →',
    colCapability: '항목',
    rowByokMarkup: 'BYOK 수수료',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: '월 $25,000 추론 초과 시 5% 수수료',
    rowByokLiteLlm: '셀프 호스팅 / 유료 엔터프라이즈',
    rowOnline: '실시간 웹 검색',
    rowOnlineWireseal: '기본 포함 ($0.00)',
    rowOnlineOpenRouter: '검색 결과 1,000건당 $4',
    rowOnlineLiteLlm: '외부 도구 연동 필요',
    rowProviders: '카드 불필요 프로바이더',
    rowProvidersWiresealTemplate: '{providers}개 지속 무료 풀 + 자동 페일오버',
    rowProvidersOpenRouter: '단일 애그리게이터($0 기준 50 RPD)',
    rowProvidersLiteLlm: '직접 키 구성 필요',
    rowProof: '암호화 증명',
    rowProofWireseal: 'Ed25519 영수증 + C2SP Merkle 로그',
    rowProofNone: '없음',
    policyTitle: '수수료 0% 정책',
    policyBodyBeforeTerms:
      '추론은 사용자가 직접 연결한 무료 티어 할당량 또는 명시적 가입 불필요 풀에서 실행됩니다. 프로덕션 사용 전 ',
    policyTerms: '이용약관',
    policyAnd: ' 및 ',
    policyPrivacy: '개인정보 처리방침',
    policyAfterPrivacy: '을 확인하세요.',
    supportTitle: '상용 라이선스 및 호스팅 후원',
    supportLicenseBeforeCode: '클로즈드 소스 소프트웨어에 ',
    supportLicenseAfterCode:
      ' 게이트웨이를 임베드하거나 상용 SLA가 필요한 경우 다음으로 문의하세요: ',
    supportCryptoPrefix:
      'Cloudflare Workers 및 Postgres 호스팅 비용을 지원하는 선택적 암호화폐 후원(Ethereum, Base, Arbitrum의 ETH / USDC): ',
  },
  freeAiApi: {
    breadcrumbHome: '홈',
    breadcrumbCurrent: '무료 API',
    updatedPrefix: '업데이트',
    h1: '무료 AI API — 카드 불필요 프로바이더',
    subtitleTemplate:
      '하나의 오픈소스 키로 {providers}개 카드 불필요 무료 풀을 자동 페일오버, :zdr, Ed25519 영수증과 함께 사용하세요.',
    ctaGetKey: '무료 키 받기',
    ctaAllModels: '전체 모델',
    kpiCostLabel: '비용 및 수수료',
    kpiPoolsLabel: '카드 불필요 풀',
    kpiPoolsValueTemplate: '{providers}개 프로바이더',
    kpiZdrLabel: 'ZDR 무료 풀',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: '프로토콜',
    quickstartHeading: '빠른 시작',
    quickstartAllConfigs: '전체 SDK 및 IDE 설정 →',
    quickstartCliCaption: '코딩 도구 자동 설정',
    hubsHeading: '모델 패밀리 또는 모달리티별 탐색',
    topModelsHeading: '인기 무료 모델',
    browseAllModelsTemplate: '전체 {total}개 모델 보기 →',
    colModel: '모델',
    colContext: '컨텍스트',
    colSpeed: '속도',
    colPools: '풀',
    colPrivacy: '프라이버시',
    nonZdr: '비-ZDR',
    useZdr: ':zdr 사용',
    guidesCompareHeading: '설정 가이드 및 게이트웨이 비교',
    allGuidesLink: '전체 가이드 →',
    allCompareLink: '전체 비교 →',
    faqSectionHeading: '프로바이더 디렉터리 및 FAQ',
    openProvidersLink: '/providers 열기 →',
    allProvidersSummaryTemplate: '전체 {providers}개 카드 불필요 무료 프로바이더 및 할당량',
    colProvider: '프로바이더',
    colAccess: '연결 방식',
    colFreeLimits: '무료 한도',
    colModels: '모델 수',
    faq1Q: '신용카드 없이 무료로 사용할 수 있는 AI API는 무엇인가요?',
    faq1ATemplate:
      'Wireseal은 일회성 체험 크레딧 함정이 없는 지속 $0.00 카드 불필요 AI 프로바이더만 추적합니다. 원클릭 OAuth 풀({oauthNames}), 가입 불필요 원격 클라우드 풀(AI Horde, BlockRun, Kilo Gateway), 그리고 Google AI Studio, Groq Free, NVIDIA NIM, Munito EU ZDR, Vaaya AI, CLōD, Cohere Trial 같은 지속 무료 BYOK 티어를 지원합니다.',
    faq2Q: '무료 AI API 요청 한도(429)를 어떻게 피할 수 있나요?',
    faq2ATemplate:
      'BYOK 수수료 0%로 여러 카드 불필요 풀을 하나의 Wireseal wsl_live_ 키 아래에 연결하고(/keys의 AES-256-GCM 암호화 볼트에 최대 {maxCreds}개 슬롯) :never-stop 을 붙이거나 wireseal/never-stop 을 호출하세요. 한 업스트림이 HTTP 402 또는 429를 반환하면 정상 프로바이더로 자동 페일오버하며, :compact 로 중복 스택 트레이스를 압축하고 :cache 로 결정론적 반복 요청을 업스트림 할당량 소모 $0의 Cloudflare Edge Cache에서 응답합니다.',
    faq3Q: '제로 데이터 보존(ZDR)을 지원하는 무료 LLM API가 있나요?',
    faq3ATemplate:
      'Wireseal은 {zdrNames} 등 ZDR 지원 무료 프로바이더에서 학습 및 프롬프트 저장을 차단하는 fail-closed ZDR 라우팅을 제공합니다. :zdr 을 붙이거나 스코프 가상 키에서 ZDR-Only를 켜면 ZDR 경로가 없을 때 HTTP 422(zdr_route_unavailable)를 반환하며, RAM 전용 :redact 시크릿 마스킹 및 15분마다 C2SP Merkle 로그로 컴팩션되는 Ed25519 영수증과 함께 동작합니다.',
    faq4Q: 'OpenAI SDK, Anthropic Claude Code, Cursor, MCP에서 무료 AI API를 쓸 수 있나요?',
    faq4ATemplate:
      '네. Wireseal은 $0.00 wsl_live_ 키 하나(BYOK 수수료 0%, Anti-StealC 도구 호출 보호 포함)로 OpenAI Chat Completions({apiUrl}/v1/chat/completions), OpenAI Responses({apiUrl}/v1/responses), 네이티브 Anthropic Messages(Claude Code용 {apiUrl}/v1/messages), Streamable HTTP MCP({apiUrl}/mcp), Calibrated Decisions(/v1/decisions) 및 멀티모달 엔드포인트를 모두 제공합니다.',
  },
  sandbox: {
    h1: '무과금 API 샌드박스',
    subtitleBeforeUrl: '결정론적 테스트 환경: ',
    subtitleAfterUrl:
      '. API 키, 신용카드, 프로덕션 계정 상태가 필요 없으며 변경되지도 않습니다.',
    endpointsHeading: '샌드박스 엔드포인트',
    colProtocol: '프로토콜',
    colUrl: '샌드박스 URL',
    colTestKey: '테스트 키(선택)',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: '샌드박스 모델 카탈로그',
    authNone: '없음(공개)',
    quickTestHeading: '빠른 테스트 (JSON, SSE 및 Ed25519 영수증)',
    quickTestBodyTemplate:
      '모든 샌드박스 응답은 X-Wireseal-Sandbox: true 헤더를 설정하고 실제 :redact 시크릿 마스킹을 실행하며 검증 가능한 Ed25519 영수증(X-Wireseal-Signature)에 서명합니다.',
    curlHeader: 'cURL — OpenAI 샌드박스 컴플리션',
    navDevelopers: '← API 및 개발자 포털',
    navMintKey: '프로덕션 키 발급 →',
    navVerify: 'Ed25519 영수증 검증 →',
  },
  about: {
    h1: 'Wireseal 소개',
    subtitle:
      '지속 $0.00 카드 불필요 무료 프로바이더를 수수료 0%로 통합하는 오픈소스 검증된 AI 게이트웨이.',
    whyTitle: '왜 Wireseal인가요?',
    whyBody:
      '무료 AI 티어는 흩어져 있고 요청 한도가 빡빡하며 무단 모델 다운그레이드에 취약합니다. Wireseal은 엄격한 모델 고정과 선택형 Never-Stop 페일오버를 통해 OpenAI, Anthropic, Responses, MCP 호출을 카드 불필요 풀로 라우팅합니다.',
    quotasTitle: '사용자 소유 할당량 & 수수료 0%',
    quotasBody:
      'Wireseal은 토큰을 재판매하거나 BYOK 수수료를 붙이지 않습니다. 모든 요청은 사용자의 원클릭 OAuth 세션, AES-256-GCM 암호화 BYOK 키, 또는 가입 불필요 원격 클라우드 풀(AI Horde, BlockRun, Kilo Gateway)에서 실행됩니다.',
    verifyTitle: '암호화 검증',
    verifyBodyBeforeLink:
      '각 응답은 프롬프트 평문 없이 다이제스트만 포함한 Ed25519 영수증을 발급하며, 15분마다 RFC 6962 C2SP Merkle 로그로 컴팩션됩니다. 검증은 ',
    verifyBodyBetween: ' 또는 오프라인 CLI ',
    licenseTitle: '오픈코어 라이선스',
    licenseBodyBeforeAgpl: '게이트웨이, Verifier, 웹 포털은 ',
    licenseBodyBetween: ', SDK(@wireseal/sdk, Python wireseal) 및 CLI는 ',
    licenseBodyAfterApache: ' 라이선스입니다. 소스 코드: ',
    linkDevelopers: '개발자 포털 →',
    linkSecurity: '보안 →',
    linkContact: '문의 →',
  },
  contact: {
    h1: '문의 및 지원',
    subtitle: '오픈소스 직접 지원, 프로바이더 제안, 보안 취약점 제보 채널입니다.',
    emailTitle: '이메일',
    emailSub: '계정 지원, 그랜트, OAuth 연동 또는 스폰서십',
    bugsTitle: '버그 제보 및 프로바이더 제안',
    bugsSub: '공개 이슈 트래커 및 커뮤니티 Q&A',
    securityTitle: '보안 취약점 제보',
    securitySub: '암호화 또는 볼트 취약점 비공개 제보',
    updatesTitle: '업데이트 및 상태',
    updatesSub: '릴리스 노트 및 실시간 가동률 텔레메트리',
  },
  security: {
    h1: '보안 아키텍처',
    subtitle: '응답의 암호화 검증, 사용자 키 암호화, fail-closed 게이트웨이 방어 체계.',
    receiptsTitle: 'Ed25519 영수증 및 C2SP Merkle 타일',
    receiptsBodyBeforeJwks:
      '모든 응답은 요청/응답 SHA-256 다이제스트, 고정 오리진, 실제 제공된 모델 슬러그에 서명합니다. 공개 키: ',
    receiptsBodyAnd: ' 및 ',
    receiptsBodyMid:
      '. 저장된 영수증은 15분마다 RFC 6962 타일로 컴팩션되며 다음에서 검증할 수 있습니다: ',
    receiptsBodyOr: ' 또는 ',
    firewallTitle: 'Anti-StealC 도구 방화벽',
    firewallBody:
      '모든 업스트림 도구 호출을 요청에 선언된 도구 목록과 정확히 대조합니다. 선언되지 않은 호출은 IDE나 에이전트에 도달하기 전에 차단되며, 잘못된 JSON은 헤더와 영수증에 표시됩니다.',
    ssrfTitle: 'SSRF 방어 및 고정 오리진',
    ssrfBody:
      '업스트림 송신 대상은 감사된 HTTPS 프로바이더 오리진으로만 엄격히 허용되며, 인증 교환 시 리다이렉트를 차단하고 사설 IP 대역을 거부합니다.',
    vaultTitle: '키 해싱 및 AES-256-GCM 볼트',
    vaultBodyBeforeCode: 'Wireseal 키(',
    vaultBodyAfterCode:
      ')는 SHA-256 해시로만 저장됩니다. 프로바이더 키는 레코드별 IV를 적용한 AES-256-GCM으로 암호화되며, 빌드 파이프라인이 배포 전 서버 시크릿을 제거합니다.',
    reportTitle: '취약점 제보',
    reportBodyBeforeEmail: '보안 취약점은 재현 단계와 함께 ',
    reportBodyAfterEmail:
      ' 으로 책임감 있게 제보해 주세요. 실제 키나 비공개 시크릿은 절대 첨부하지 마세요.',
  },
};
