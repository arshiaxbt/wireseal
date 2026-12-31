// SPDX-License-Identifier: AGPL-3.0-only
import { proseLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import Link from 'next/link';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

interface NoTokenSectionCopy {
  readonly title: string;
  readonly beforeDomain: string;
  readonly afterDomainBeforeAddress: string;
  readonly afterAddressBeforeFunding: string;
  readonly afterFunding: string;
}

const NO_TOKEN_SECTION: Readonly<Record<Locale, NoTokenSectionCopy>> = {
  en: {
    title: 'No official token or cryptocurrency',
    beforeDomain:
      'Wireseal is an open-source AI gateway and has no official cryptocurrency, memecoin, presale, or ICO on Solana or any other blockchain. Any token using the Wireseal name, logo, or ',
    afterDomainBeforeAddress:
      ' URL is unauthorized and unaffiliated with Wireseal; we receive no fees or allocation from it and accept no liability for losses. The maintainer’s only legitimate on-chain address is ',
    afterAddressBeforeFunding: ', used solely for voluntary open-source grants and donations (',
    afterFunding: ').',
  },
  fa: {
    title: 'نداشتن توکن رسمی یا رمزارز',
    beforeDomain:
      'پروژه Wireseal یک درگاه هوش مصنوعی متن‌باز است و هیچ رمزارز رسمی، میم‌کوین، پیش‌فروش یا ICO روی سولانا یا هیچ بلاکچین دیگری ندارد. هر توکنی که از نام، لوگو یا نشانی ',
    afterDomainBeforeAddress:
      ' استفاده کند غیرمجاز و بی‌ارتباط با Wireseal است؛ ما هیچ کارمزد یا سهمی از آن دریافت نمی‌کنیم و مسئولیتی در قبال زیان‌ها نمی‌پذیریم. تنها نشانی معتبر درون‌زنجیره‌ای نگه‌دارنده پروژه ',
    afterAddressBeforeFunding: ' است که صرفاً برای گرنت‌ها و حمایت‌های داوطلبانه متن‌باز (',
    afterFunding: ') استفاده می‌شود.',
  },
  zh: {
    title: '无官方代币或加密货币',
    beforeDomain:
      'Wireseal 是一个开源 AI 网关，在 Solana 或任何其他区块链上均无官方加密货币、模因币、预售或 ICO。任何使用 Wireseal 名称、徽标或 ',
    afterDomainBeforeAddress:
      ' 网址的代币均未经授权且与 Wireseal 无关；我们不收取任何费用或代币份额，亦不对任何损失承担责任。维护者唯一合法的链上地址为 ',
    afterAddressBeforeFunding: '，仅用于自愿开源资助与捐赠（',
    afterFunding: '）。',
  },
  es: {
    title: 'Sin token oficial ni criptomoneda',
    beforeDomain:
      'Wireseal es una pasarela de IA de código abierto y no tiene criptomoneda oficial, memecoin, preventa ni ICO en Solana ni en ninguna otra blockchain. Cualquier token que utilice el nombre de Wireseal, su logotipo o la URL ',
    afterDomainBeforeAddress:
      ' no está autorizado ni afiliado a Wireseal; no recibimos comisiones ni asignaciones y no asumimos responsabilidad por pérdidas. La única dirección legítima en cadena del mantenedor es ',
    afterAddressBeforeFunding: ', utilizada únicamente para subvenciones y donaciones voluntarias de código abierto (',
    afterFunding: ').',
  },
  ja: {
    title: '公式トークンおよび暗号資産の不存在',
    beforeDomain:
      'Wireseal はオープンソースの AI ゲートウェイであり、Solana その他のブロックチェーン上に公式の暗号資産、ミームコイン、プレセール、ICO は存在しません。Wireseal の名称、ロゴ、または ',
    afterDomainBeforeAddress:
      ' の URL を使用するトークンはすべて無許可であり Wireseal とは無関係です。当社は手数料や割当を一切受け取らず、損失について責任を負いません。メンテナーの正規オンチェーンアドレスは ',
    afterAddressBeforeFunding: ' のみで、任意のオープンソース助成・寄付専用です（',
    afterFunding: '）。',
  },
  ko: {
    title: '공식 토큰 또는 암호화폐 없음',
    beforeDomain:
      'Wireseal은 오픈소스 AI 게이트웨이이며 Solana 또는 기타 어떤 블록체인에도 공식 암호화폐, 밈코인, 프리세일 또는 ICO가 없습니다. Wireseal 이름, 로고 또는 ',
    afterDomainBeforeAddress:
      ' URL을 사용하는 모든 토큰은 무단이며 Wireseal과 무관합니다. 당사는 어떠한 수수료나 물량도 받지 않으며 손실에 책임을 지지 않습니다. 메인테이너의 유일한 공식 온체인 주소는 ',
    afterAddressBeforeFunding: '이며 자발적 오픈소스 지원금 및 후원 용도로만 사용됩니다(',
    afterFunding: ').',
  },
  de: {
    title: 'Kein offizieller Token oder Kryptowährung',
    beforeDomain:
      'Wireseal ist ein Open-Source-KI-Gateway und hat keine offizielle Kryptowährung, keinen Memecoin, keinen Presale und kein ICO auf Solana oder einer anderen Blockchain. Jeder Token, der den Namen Wireseal, das Logo oder die URL ',
    afterDomainBeforeAddress:
      ' verwendet, ist nicht autorisiert und nicht mit Wireseal verbunden; wir erhalten weder Gebühren noch Anteile und übernehmen keine Haftung für Verluste. Die einzige legitime On-Chain-Adresse des Betreuers ist ',
    afterAddressBeforeFunding: ', ausschließlich für freiwillige Open-Source-Zuschüsse und Spenden (',
    afterFunding: ').',
  },
  fr: {
    title: 'Aucun jeton officiel ni cryptomonnaie',
    beforeDomain:
      'Wireseal est une passerelle IA open source et ne dispose d’aucune cryptomonnaie officielle, d’aucun memecoin, d’aucune prévente ni ICO sur Solana ou toute autre blockchain. Tout jeton utilisant le nom Wireseal, son logo ou l’URL ',
    afterDomainBeforeAddress:
      ' est non autorisé et sans lien avec Wireseal ; nous ne percevons aucun frais ni allocation et déclinons toute responsabilité en cas de perte. La seule adresse on-chain légitime du mainteneur est ',
    afterAddressBeforeFunding: ', utilisée uniquement pour les subventions et dons open source volontaires (',
    afterFunding: ').',
  },
  pt: {
    title: 'Sem token oficial ou criptomoeda',
    beforeDomain:
      'A Wireseal é um gateway de IA de código aberto e não possui criptomoeda oficial, memecoin, pré-venda ou ICO em Solana ou qualquer outra blockchain. Qualquer token que use o nome Wireseal, logotipo ou a URL ',
    afterDomainBeforeAddress:
      ' não é autorizado nem afiliado à Wireseal; não recebemos taxas nem alocações e não assumimos responsabilidade por perdas. O único endereço on-chain legítimo do mantenedor é ',
    afterAddressBeforeFunding: ', usado exclusivamente para bolsas e doações voluntárias de código aberto (',
    afterFunding: ').',
  },
  ru: {
    title: 'Отсутствие официального токена и криптовалюты',
    beforeDomain:
      'Wireseal является открытым AI-шлюзом и не имеет официальной криптовалюты, мемкоина, пресейла или ICO в сети Solana или любом другом блокчейне. Любой токен, использующий название Wireseal, логотип или URL ',
    afterDomainBeforeAddress:
      ', является несанкционированным и не связан с Wireseal; мы не получаем никаких комиссий или долей и не несем ответственности за убытки. Единственный официальный ончейн-адрес сопровождающего: ',
    afterAddressBeforeFunding: ', используется исключительно для добровольных грантов и пожертвований на open source (',
    afterFunding: ').',
  },
  ar: {
    title: 'لا توجد عملة رسمية أو رمز مشفر',
    beforeDomain:
      'مشروع Wireseal عبارة عن بوابة ذكاء اصطناعي مفتوحة المصدر ولا يملك أي عملة رقمية رسمية أو ميم كوين أو بيع مسبق أو ICO على سولانا أو أي بلوكشين آخر. أي رمز يستخدم اسم Wireseal أو الشعار أو الرابط ',
    afterDomainBeforeAddress:
      ' غير مصرح به وغير مرتبط بـ Wireseal؛ نحن لا نتلقى أي رسوم أو حصص منه ولا نتحمل أي مسؤولية عن الخسائر. العنوان الوحيد المعتمد للمشرف على السلسلة هو ',
    afterAddressBeforeFunding: '، ويُستخدم حصرياً للمنح والتبرعات الطوعية للمصادر المفتوحة (',
    afterFunding: ').',
  },
  tr: {
    title: 'Resmi token veya kripto para yoktur',
    beforeDomain:
      'Wireseal açık kaynaklı bir yapay zeka geçididir ve Solana veya başka herhangi bir blokzincirde resmi kripto parası, memecoin’i, ön satışı veya ICO’su yoktur. Wireseal adını, logosunu veya ',
    afterDomainBeforeAddress:
      ' adresini kullanan herhangi bir token yetkisizdir ve Wireseal ile bağlantılı değildir; herhangi bir ücret veya pay almıyoruz ve kayıplar için sorumluluk kabul etmiyoruz. Geliştiricinin tek geçerli zincir üstü adresi ',
    afterAddressBeforeFunding: ' olup yalnızca gönüllü açık kaynak hibeleri ve bağışları için kullanılır (',
    afterFunding: ').',
  },
};

export function SecurityPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const s = getServerPagesCopy(locale).security;
  const noToken = NO_TOKEN_SECTION[locale] ?? NO_TOKEN_SECTION.en;
  const homePath = localizePath('/', locale);
  const secPath = localizePath('/security', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const secUrl = `https://wireseal.dev${secPath}`;

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: s.h1, item: secUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <div className={proseLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className={pageTitle}>{s.h1}</h1>
        <p className={pageSubtitle}>{s.subtitle}</p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">{s.receiptsTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.receiptsBodyBeforeJwks}
            <a
              dir="ltr"
              href="/api/jwks"
              rel="nofollow"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /api/jwks
            </a>
            {s.receiptsBodyAnd}
            <a
              dir="ltr"
              href="/.well-known/wireseal-jwks.json"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /.well-known/wireseal-jwks.json
            </a>
            {s.receiptsBodyMid}
            <Link
              href={localizePath('/verify', locale)}
              className="text-foreground underline underline-offset-4"
            >
              {localizePath('/verify', locale)}
            </Link>
            {s.receiptsBodyOr}
            <code dir="ltr" className="font-mono text-foreground">npx wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.firewallTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.firewallBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.ssrfTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.ssrfBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.vaultTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.vaultBodyBeforeCode}
            <code dir="ltr" className="font-mono text-foreground">wsl_live_...</code>
            {s.vaultBodyAfterCode}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.reportTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.reportBodyBeforeEmail}
            <a
              dir="ltr"
              href="mailto:security@wireseal.dev"
              className="font-mono text-verified underline underline-offset-4"
            >
              security@wireseal.dev
            </a>
            {s.reportBodyAfterEmail}
          </p>
        </section>

        <section id="no-token" className="scroll-mt-16 space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{noToken.title}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {noToken.beforeDomain}
            <code dir="ltr" className="font-mono text-foreground">wireseal.dev</code>
            {noToken.afterDomainBeforeAddress}
            <code dir="ltr" className="font-mono text-foreground">0xarshia.eth</code>
            {noToken.afterAddressBeforeFunding}
            <a
              dir="ltr"
              href="/funding.json"
              className="font-mono text-foreground underline underline-offset-4"
            >
              wireseal.dev/funding.json
            </a>
            {noToken.afterFunding}
          </p>
        </section>
      </article>
    </div>
  );
}
