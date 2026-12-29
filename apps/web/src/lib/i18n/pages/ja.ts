// SPDX-License-Identifier: AGPL-3.0-only
import type { LocalizedPagesCopy } from '../pages-types';

export const jaPages: LocalizedPagesCopy = {
  meta: {
    '/': {
      title: 'Wireseal — オープンソース検証済み無料AIゲートウェイ',
      absoluteTitle: true,
      description:
        'OpenAI・Anthropic・Geminiの429制限をクレカ不要の無料AIプール間で自動復旧。Ed25519署名レシート、RFC 6962透明性ログ、BYOK手数料0%。',
      ogAlt:
        'Wireseal — Ed25519署名レシート・BYOK手数料0%の暗号検証済み無料AI APIゲートウェイ',
    },
    '/models': {
      title: '検証済み無料AIモデル一覧 — LLM・マルチモーダル',
      description:
        'クレカ不要プロバイダーの検証済み無料AIモデルを比較。LLM、意思決定、画像、音声、3D、RAGをEd25519レシート付きで利用可能。',
      ogAlt: 'Wireseal — 検証済み無料AIモデル一覧',
    },
    '/chat': {
      title: 'AIチャット — Ed25519検証済みストリーミング',
      description:
        'クレカ不要の無料AIモデルをブラウザで直接ストリーミング。ローカルIndexedDB履歴、ビジョン、OCR、/imagine、Ed25519レシート対応。',
      ogAlt: 'Wireseal AIチャットワークスペース',
    },
    '/keys': {
      title: 'APIキー管理＆暗号化BYOK Vault',
      description:
        'ワンクリックOAuth・AES-256-GCM暗号化BYOK Vault・フェイルオーバーコンボ対応の無料wsl_live_キーを発行。BYOK手数料0%。',
      ogAlt: 'Wireseal APIキー管理＆暗号化BYOK Vault',
    },
    '/verify': {
      title: '真正性センター＆Ed25519レシート検証',
      description:
        'Ed25519レシートとRFC 6962 C2SP Merkle証明をブラウザでオフライン検証。{models}モデルのサイレントスワップ監視とJWKSを公開。',
      ogAlt: 'Wireseal 真正性センター＆Ed25519レシート検証',
    },
    '/connect': {
      title: 'Wireseal MCPサーバー・SDK・CLI接続ガイド',
      description:
        '{models}個の検証済み無料AIモデル向けにMCPサーバー、TypeScript/Python SDK、CLI、Claude Code、Cursor、Clineを即座に接続。',
      ogAlt: 'OpenAI・Anthropic・Claude Code・MCP向けWireseal接続ガイド',
    },
    '/status': {
      title: 'ライブモデル稼働状況・ステータス一覧',
      description:
        '{providers}個のクレカ不要プロバイダー・{models}モデルの稼働状況。24時間稼働率、p50 TTFT、量子化、ZDR、クォータリセット時刻を表示。',
      ogAlt: 'Wireseal ライブモデル稼働状況レジストリ',
    },
    '/observatory': {
      title: '無料AIオブザーバトリ — 速度と信頼性',
      description:
        '動的ルーティングを支えるクレカ不要プロバイダーの24時間p50/p95 TTFT、スループット、成功率、429発生率をリアルタイム計測。',
      ogAlt: 'Wireseal 無料AIオブザーバトリ — 速度・TTFT・429信頼性ランキング',
    },
    '/pricing': {
      title: '料金 — 月額$0.00ゲートウェイ＆BYOK手数料0%',
      description:
        'Wiresealは月額$0.00・BYOK手数料0%で{providers}プロバイダー・{models}検証済み無料モデルに対応。料金方針変更時は事前告知します。',
      ogAlt: 'Wireseal 料金 — 月額$0.00ゲートウェイ＆BYOK手数料0%',
    },
    '/free-ai-api': {
      title: '無料AI API — クレカ不要・継続無料プロバイダー',
      description:
        'クレカ不要で継続$0.00の無料AI APIを比較。BYOK手数料0%、フェイルクローズZDRルーティング、自動フェイルオーバー、Ed25519レシート対応。',
      ogAlt: 'Wiresealのクレカ不要・継続無料AI APIと検証済みモデル',
    },
    '/sandbox': {
      title: 'Wiresealサンドボックス — コストゼロのAPIテスト環境 · Wireseal',
      absoluteTitle: true,
      description:
        '認証情報不要でsandbox.wireseal.devのOpenAI・Anthropic (/v1/messages)・Responses・SSE・:redact・Ed25519レシートを検証。',
      ogAlt: 'Wireseal コストゼロAPIサンドボックス',
    },
    '/about': {
      title: 'Wiresealについて — オープンコア検証済みAIゲートウェイ',
      description:
        'AGPL-3.0/Apache-2.0のオープンソースAIゲートウェイ。クレカ不要$0.00プロバイダーをBYOK手数料0%、Ed25519レシート、C2SP Merkleログで統合。',
      ogAlt: 'Wiresealについて',
    },
    '/contact': {
      title: 'お問い合わせ＆サポート — Wireseal',
      absoluteTitle: true,
      description:
        'support@wireseal.dev、GitHub Issues、非公開Security Advisories、X (@Wireseal)で連絡可能。営業窓口なしのオープンソースサポート。',
      ogAlt: 'Wiresealへのお問い合わせ',
    },
    '/security': {
      title: 'セキュリティアーキテクチャ＆Ed25519証明',
      description:
        'Wiresealのセキュリティ設計：Ed25519署名レシート、RFC 6962 C2SP Merkleタイル、Anti-StealCツール防御、AES-256-GCM Vault、SSRF対策。',
      ogAlt: 'Wireseal セキュリティアーキテクチャ',
    },
  },
  pricing: {
    h1: '料金＆手数料ゼロ方針',
    subtitleBeforePrice: 'Wiresealは',
    subtitlePrice: '月額$0.00',
    subtitleMiddle: '・',
    subtitleMarkup: 'BYOK手数料0%',
    subtitleAfterMarkup:
      '、クレジットカード不要で利用できます。料金ポリシーを変更する場合は事前に告知します。',
    ctaMintKey: '無料キーを発行 ($0.00)',
    ctaBrowseModels: 'モデル一覧を見る',
    hostedTitle: 'ホスト型パブリックゲートウェイ',
    hostedPrice: '$0.00 / 月',
    hostedDescBeforeHeader:
      'ワンクリックOAuth、暗号化BYOKキー（最大{maxCreds}スロット）、登録不要クラウドプール、またはステートレスな ',
    hostedDescAfterHeader: ' ヘッダーで利用できます。',
    hostedBullet1Strong: 'BYOK手数料0%',
    hostedBullet1Rest: '（利用料$0.00）',
    hostedBullet2Template:
      '{providers}プロバイダーの{total}モデル（LLM {llms}・メディア {media}・意思決定 {decisions}）',
    hostedBullet3Template:
      '有効スコープキー最大{maxKeys}件（1時間あたり新規{maxPerHour}件・1–120 RPM）・カスタムコンボ最大{maxPresets}件（最大{maxSteps}ステップ）',
    hostedBullet4Prefix: 'Ed25519レシート、C2SP Merkleログ、',
    selfHostedTitle: 'セルフホスト オープンコア',
    selfHostedDesc:
      'ご自身のCloudflare WorkersとNeon Postgresの無料枠（約4.8万req/日）にゲートウェイ・Verifier・ポータルをデプロイできます。',
    selfHostedBullet1Label: 'ゲートウェイ＆ポータル: ',
    selfHostedBullet2Label: 'TypeScript / Python SDK・CLI: ',
    selfHostedBullet3: 'エンタープライズ課金壁や機能制限なし',
    selfHostedBullet4Prefix: 'オフライン検証: ',
    comparisonTitle: 'ゲートウェイ比較',
    comparisonAllLink: 'すべての比較を見る →',
    colCapability: '機能・項目',
    rowByokMarkup: 'BYOK手数料',
    rowByokWireseal: '0% ($0.00)',
    rowByokOpenRouter: '月間推論25,000ドル超過で5%手数料',
    rowByokLiteLlm: 'セルフホスト / 有償エンタープライズ',
    rowOnline: 'ライブWeb検索',
    rowOnlineWireseal: '標準付属 ($0.00)',
    rowOnlineOpenRouter: '検索結果1,000件あたり$4',
    rowOnlineLiteLlm: '外部ツール連携が必要',
    rowProviders: 'クレカ不要プロバイダー',
    rowProvidersWiresealTemplate: '{providers}個の継続無料プール＋自動フェイルオーバー',
    rowProvidersOpenRouter: 'アグリゲーター1社（$0時 50 RPD）',
    rowProvidersLiteLlm: '各自で認証情報を手配',
    rowProof: '暗号学的証明',
    rowProofWireseal: 'Ed25519レシート＋C2SP Merkleログ',
    rowProofNone: 'なし',
    policyTitle: '手数料ゼロ方針',
    policyBodyBeforeTerms:
      '推論はユーザー自身が接続した無料枠クォータ、または明示的な登録不要プール上で実行されます。本番利用の前に',
    policyTerms: '利用規約',
    policyAnd: 'および',
    policyPrivacy: 'プライバシーポリシー',
    policyAfterPrivacy: 'をご確認ください。',
    supportTitle: '商用ライセンス＆ホスティング支援',
    supportLicenseBeforeCode: 'クローズドソース製品への ',
    supportLicenseAfterCode:
      ' ゲートウェイ組み込みや商用SLAをご希望の場合は、こちらまでご連絡ください: ',
    supportCryptoPrefix:
      'Cloudflare Workers・Postgresのホスティング費用を支援いただける任意の暗号資産寄付（Ethereum・Base・Arbitrum上のETH / USDC）: ',
  },
  freeAiApi: {
    breadcrumbHome: 'ホーム',
    breadcrumbCurrent: '無料API',
    updatedPrefix: '更新日',
    h1: '無料AI API — クレカ不要プロバイダー一覧',
    subtitleTemplate:
      '1つのオープンソースキーで{providers}個のクレカ不要無料プールを統合。自動フェイルオーバー、:zdr、Ed25519レシートに対応。',
    ctaGetKey: '無料キーを取得',
    ctaAllModels: 'すべてのモデル',
    kpiCostLabel: '利用料＆手数料',
    kpiPoolsLabel: 'クレカ不要プール',
    kpiPoolsValueTemplate: '{providers} プロバイダー',
    kpiZdrLabel: 'ZDR対応無料プール',
    kpiZdrValueTemplate: '{zdr} ZDR',
    kpiProtocolsLabel: '対応プロトコル',
    quickstartHeading: 'クイックスタート',
    quickstartAllConfigs: 'すべてのSDK・IDE設定 →',
    quickstartCliCaption: 'コーディングツールを自動セットアップ',
    hubsHeading: 'モデルファミリー・モダリティ別に探す',
    topModelsHeading: '注目の無料モデル',
    browseAllModelsTemplate: '全{total}モデルを見る →',
    colModel: 'モデル',
    colContext: 'コンテキスト',
    colSpeed: '速度',
    colPools: 'プール',
    colPrivacy: 'プライバシー',
    nonZdr: '非ZDR',
    useZdr: ':zdr を指定',
    guidesCompareHeading: 'セットアップガイド＆ゲートウェイ比較',
    allGuidesLink: 'ガイド一覧 →',
    allCompareLink: '比較一覧 →',
    faqSectionHeading: 'プロバイダー一覧＆よくある質問',
    openProvidersLink: '/providers を開く →',
    allProvidersSummaryTemplate: '全{providers}個のクレカ不要無料プロバイダーとクォータ上限',
    colProvider: 'プロバイダー',
    colAccess: '接続方式',
    colFreeLimits: '無料枠上限',
    colModels: 'モデル数',
    faq1Q: 'クレジットカードなしで使える無料AI APIはどれですか？',
    faq1ATemplate:
      'Wiresealは使い切りクレジットの罠がない、継続$0.00のクレカ不要AIプロバイダーのみを追跡しています。ワンクリックOAuthプール（{oauthNames}）、登録不要リモートクラウドプール（AI Horde、BlockRun、Kilo Gateway）、およびGoogle AI Studio、Groq Free、NVIDIA NIM、Munito EU ZDR、Vaaya AI、CLōD、Cohere Trialなどの継続無料BYOK枠に対応しています。',
    faq2Q: '無料AI APIのレート制限を回避するにはどうすればよいですか？',
    faq2ATemplate:
      '複数のクレカ不要プールを1つのWireseal wsl_live_キー配下にBYOK手数料0%で集約し（/keysのAES-256-GCM暗号化Vaultに最大{maxCreds}スロット）、モデル名に :never-stop を付与するか wireseal/never-stop を指定します。上流がHTTP 402や429を返すと別の正常プロバイダーへ自動フェイルオーバーし、:compact で冗長なスタックトレースを圧縮、:cache で決定論的な重複プロンプトを上流クォータ消費ゼロのCloudflare Edge Cacheから返却できます。',
    faq3Q: 'ゼロデータ保持（ZDR）に対応した無料LLM APIはありますか？',
    faq3ATemplate:
      'Wiresealは{zdrNames}を含むZDR対応無料プロバイダー間で、フェイルクローズなゼロデータ保持（学習なし・プロンプト非保存）ルーティングを提供します。:zdr を付与（またはスコープ付き仮想キーでZDR-Onlyを有効化）すると、ZDRルートが存在しない場合はHTTP 422 (zdr_route_unavailable) を返して安全に停止します。RAM完結の :redact シークレットマスキングや、15分ごとにC2SP MerkleログへコンパクションされるEd25519レシートとも併用できます。',
    faq4Q: 'OpenAI SDK、Anthropic Claude Code、Cursor、MCPで無料AI APIを使えますか？',
    faq4ATemplate:
      'はい。Wiresealは1つの$0.00 wsl_live_キー（BYOK手数料0%、Anti-StealCツール保護付き）でOpenAI Chat Completions ({apiUrl}/v1/chat/completions)、OpenAI Responses ({apiUrl}/v1/responses)、ネイティブAnthropic Messages (Claude Code向け {apiUrl}/v1/messages)、Streamable HTTP MCP ({apiUrl}/mcp)、Calibrated Decisions (/v1/decisions)、各種マルチモーダルエンドポイントを提供しています。',
  },
  sandbox: {
    h1: 'コストゼロAPIサンドボックス',
    subtitleBeforeUrl: '決定論的なテスト環境: ',
    subtitleAfterUrl:
      '。APIキー、クレジットカード、本番アカウント状態は一切不要で変更もされません。',
    endpointsHeading: 'サンドボックス エンドポイント',
    colProtocol: 'プロトコル',
    colUrl: 'サンドボックスURL',
    colTestKey: 'テストキー（任意）',
    protoOpenAi: 'OpenAI Chat Completions',
    protoAnthropic: 'Anthropic Messages',
    protoResponses: 'OpenAI Responses',
    protoCatalog: 'サンドボックス モデルカタログ',
    authNone: '不要（公開）',
    quickTestHeading: 'クイックテスト（JSON・SSE・Ed25519レシート）',
    quickTestBodyTemplate:
      'すべてのサンドボックス応答には X-Wireseal-Sandbox: true が付与され、実際の :redact シークレットマスキングを実行し、検証可能なEd25519レシート（X-Wireseal-Signature）に署名します。',
    curlHeader: 'cURL — OpenAIサンドボックス補完テスト',
    navDevelopers: '← API＆開発者ポータル',
    navMintKey: '本番用キーを発行 →',
    navVerify: 'Ed25519レシートを検証 →',
  },
  about: {
    h1: 'Wiresealについて',
    subtitle:
      '継続$0.00のクレカ不要プロバイダーをBYOK手数料0%で統合する、オープンソースの検証済みAIゲートウェイ。',
    whyTitle: 'なぜWiresealなのか',
    whyBody:
      '無料AI枠は分散しており、レート制限やサイレントなモデル劣化が起こりがちです。Wiresealは厳格なモデル固定とオプトインのNever-Stopフェイルオーバーを備え、OpenAI・Anthropic・Responses・MCPリクエストをクレカ不要プール間でルーティングします。',
    quotasTitle: 'ユーザー所有クォータ＆手数料0%',
    quotasBody:
      'Wiresealはトークンの転売やBYOKへの上乗せ課金を一切行いません。すべてのリクエストはユーザー自身のワンクリックOAuthセッション、AES-256-GCM暗号化BYOKキー、または登録不要リモートクラウドプール（AI Horde、BlockRun、Kilo Gateway）で実行されます。',
    verifyTitle: '暗号学的検証',
    verifyBodyBeforeLink:
      '各レスポンスはプロンプト平文を含まないダイジェストのみのEd25519レシートを発行し、15分ごとにRFC 6962 C2SP Merkleログへコンパクションされます。検証は ',
    verifyBodyBetween: ' またはオフラインCLIの ',
    licenseTitle: 'オープンコア ライセンス',
    licenseBodyBeforeAgpl: 'ゲートウェイ・Verifier・Webポータルは ',
    licenseBodyBetween: '、SDK（@wireseal/sdk、Python wireseal）とCLIは ',
    licenseBodyAfterApache: ' ライセンスです。ソースコード: ',
    linkDevelopers: '開発者ポータル →',
    linkSecurity: 'セキュリティ →',
    linkContact: 'お問い合わせ →',
  },
  contact: {
    h1: 'お問い合わせ＆サポート',
    subtitle: 'オープンソースでの直接サポート、プロバイダー提案、脆弱性報告の窓口です。',
    emailTitle: 'メール',
    emailSub: 'アカウント支援、助成、OAuth連携、スポンサー相談',
    bugsTitle: 'バグ報告＆プロバイダー提案',
    bugsSub: '公開IssueトラッカーとコミュニティQ&A',
    securityTitle: 'セキュリティ脆弱性報告',
    securitySub: '暗号検証やVaultに関する問題の非公開報告',
    updatesTitle: '更新情報＆稼働状況',
    updatesSub: 'リリースノートとリアルタイム稼働テレメトリ',
  },
  security: {
    h1: 'セキュリティアーキテクチャ',
    subtitle: '応答の暗号学的検証、ユーザーキーの暗号化、フェイルクローズなゲートウェイ防御。',
    receiptsTitle: 'Ed25519レシート＆C2SP Merkleタイル',
    receiptsBodyBeforeJwks:
      'レスポンスごとにリクエスト/レスポンスのSHA-256ダイジェスト、固定オリジン、提供モデルスラッグに署名します。公開鍵: ',
    receiptsBodyAnd: ' および ',
    receiptsBodyMid:
      '。永続化されたレシートは15分ごとにRFC 6962タイルへコンパクションされ、検証先: ',
    receiptsBodyOr: ' または ',
    firewallTitle: 'Anti-StealC ツールファイアウォール',
    firewallBody:
      '上流からのすべてのツール呼び出しを、リクエストで宣言されたツール定義と厳密照合します。未宣言の呼び出しはIDEやエージェントに届く前に遮断し、不正なJSONはヘッダーとレシートに記録します。',
    ssrfTitle: 'SSRF防御＆固定オリジン',
    ssrfBody:
      '上流への通信先は監査済みのHTTPSプロバイダーオリジンのみに厳格許可し、認証情報交換時のリダイレクト無効化とプライベートIP帯の遮断を徹底しています。',
    vaultTitle: 'キーハッシュ化＆AES-256-GCM Vault',
    vaultBodyBeforeCode: 'Wiresealキー（',
    vaultBodyAfterCode:
      '）はSHA-256ハッシュのみを保存します。プロバイダーキーはレコード固有IVを用いたAES-256-GCMで暗号化され、ビルドパイプラインがデプロイ前にサーバーシークレットを自動除去します。',
    reportTitle: '脆弱性の報告',
    reportBodyBeforeEmail: 'セキュリティ脆弱性は再現手順を添えて ',
    reportBodyAfterEmail:
      ' まで責任ある形で報告してください。本番キーや秘密情報は絶対に添付しないでください。',
  },
};
