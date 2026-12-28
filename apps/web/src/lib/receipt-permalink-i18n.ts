// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from './i18n/types';

export interface ReceiptPermalinkCopy {
  readonly backToVerifier: string;
  readonly invalidIdTitle: string;
  readonly invalidIdDescBefore: string;
  readonly invalidIdDescAfter: string;
  readonly validFormatNotFound: string;
  readonly notFoundDescBefore: string;
  readonly notFoundDescAfter: string;
  readonly openVerifyLedger: string;
  readonly verifyInBrowser: string;
  readonly copyPermalink: string;
  readonly copyInspectLink: string;
  readonly copyCli: string;
  readonly copied: string;
  readonly browserSigValid: string;
  readonly browserSigValidModelMismatch: string;
  readonly browserSigInvalid: string;
  readonly merkleVerified: string;
  readonly merklePendingLag: string;
  readonly merklePendingCompaction: string;
  readonly signatureLabel: string;
  readonly signatureValid: string;
  readonly signatureMissingKey: string;
  readonly signatureInvalid: string;
  readonly modelLabel: string;
  readonly modelMatched: string;
  readonly modelMismatch: string;
  readonly silentSwapDetected: string;
  readonly merkleLabel: string;
  readonly merkleCompacted: string;
  readonly merklePending: string;
  readonly zdrLabel: string;
  readonly zdrEnforced: string;
  readonly zdrModelPolicy: string;
  readonly logsNoTrain: string;
  readonly nonZdrStandard: string;
  readonly latencyUnit: string;
  readonly totalSuffix: string;
  readonly ttftSuffix: string;
  readonly issuedAt: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly latency: string;
  readonly tokens: string;
  readonly promptSuffix: string;
  readonly completionSuffix: string;
  readonly proofTier: string;
  readonly quotaSource: string;
  readonly failover: string;
  readonly signingKeyId: string;
  readonly requestSha256: string;
  readonly responseSha256: string;
  readonly ed25519Signature: string;
  readonly technicalProofToggle: string;
  readonly verifyOfflinePrefix: string;
  readonly verifyOfflineMiddle: string;
  readonly verifyOfflineFailed: string;
}

const EN_COPY: ReceiptPermalinkCopy = {
  backToVerifier: 'Back to Verifier',
  invalidIdTitle: 'Invalid receipt identifier',
  invalidIdDescBefore: 'Wireseal receipt IDs follow the format',
  invalidIdDescAfter: '. Check the link and try again from the authenticity center.',
  validFormatNotFound: 'Valid format · not found in ReceiptStore',
  notFoundDescBefore:
    'This receipt ID is properly formatted, but no matching record is currently persisted. Gateway requests default to 1% receipt sampling unless opted in via',
  notFoundDescAfter: ', and persisted lookup records expire after 7 days.',
  openVerifyLedger: 'Open /verify ledger',
  verifyInBrowser: 'Verify in browser',
  copyPermalink: 'Copy Permalink',
  copyInspectLink: 'Copy Inspect Link',
  copyCli: 'Copy CLI',
  copied: 'Copied',
  browserSigValid: 'Browser Ed25519 signature valid',
  browserSigValidModelMismatch: 'Signature valid · Model mismatch',
  browserSigInvalid: 'Browser cryptographic verification failed.',
  merkleVerified: 'Merkle proof verified',
  merklePendingLag: 'Checkpoint pending — retry shortly',
  merklePendingCompaction: 'Pending 15m C2SP compaction',
  signatureLabel: 'Signature',
  signatureValid: 'Ed25519 valid',
  signatureMissingKey: 'Public key unavailable',
  signatureInvalid: 'Ed25519 invalid',
  modelLabel: 'Model',
  modelMatched: 'Matched',
  modelMismatch: 'Mismatch',
  silentSwapDetected: 'Silent swap detected',
  merkleLabel: 'Merkle',
  merkleCompacted: 'Compacted',
  merklePending: 'Pending 15m compaction',
  zdrLabel: 'ZDR',
  zdrEnforced: 'Enforced (:zdr)',
  zdrModelPolicy: 'Policy: zdr (not request-enforced)',
  logsNoTrain: 'Logs · no train',
  nonZdrStandard: 'Standard (non-ZDR)',
  latencyUnit: 'ms',
  totalSuffix: 'total',
  ttftSuffix: 'TTFT',
  issuedAt: 'Issued at',
  modelRequested: 'Model requested',
  modelServed: 'Model served',
  upstreamProvider: 'Upstream provider',
  latency: 'Latency',
  tokens: 'Tokens',
  promptSuffix: 'prompt',
  completionSuffix: 'completion',
  proofTier: 'Proof tier',
  quotaSource: 'Quota source',
  failover: 'Failover',
  signingKeyId: 'Signing key ID',
  requestSha256: 'Request SHA-256',
  responseSha256: 'Response SHA-256',
  ed25519Signature: 'Ed25519 signature',
  technicalProofToggle: 'Technical proof',
  verifyOfflinePrefix: 'Independently verify offline via',
  verifyOfflineMiddle: 'using public keys from',
  verifyOfflineFailed: 'Merkle proof verification failed.',
};

const FA_COPY: ReceiptPermalinkCopy = {
  backToVerifier: 'بازگشت به مرکز راستی‌آزمایی',
  invalidIdTitle: 'شناسه رسید نامعتبر است',
  invalidIdDescBefore: 'شناسه‌های رسید وایر‌سیل از قالب زیر پیروی می‌کنند:',
  invalidIdDescAfter: '. پیوند را بررسی کنید و دوباره از بخش راستی‌آزمایی امتحان کنید.',
  validFormatNotFound: 'قالب معتبر · در مخزن رسید یافت نشد',
  notFoundDescBefore:
    'قالب این شناسه رسید درست است، اما رکوردی برای آن ذخیره نشده است. درخواست‌های درگاه به‌صورت پیش‌فرض با نمونه‌برداری ۱٪ ذخیره می‌شوند مگر اینکه هدر',
  notFoundDescAfter: ' فعال باشد، و رسیدهای ذخیره‌شده پس از ۷ روز منقضی می‌شوند.',
  openVerifyLedger: 'باز کردن دفتر کل رسیدها',
  verifyInBrowser: 'بررسی در مرورگر',
  copyPermalink: 'کپی پیوند یکتا',
  copyInspectLink: 'کپی لینک بررسی',
  copyCli: 'کپی دستور خط فرمان',
  copied: 'کپی شد',
  browserSigValid: 'امضای Ed25519 در مرورگر معتبر است',
  browserSigValidModelMismatch: 'امضا معتبر · عدم تطابق مدل',
  browserSigInvalid: 'بررسی رمزنگاری در مرورگر ناموفق بود.',
  merkleVerified: 'اثبات مرکل تأیید شد',
  merklePendingLag: 'چک‌پوینت در انتظار به‌روزرسانی — کمی بعد دوباره تلاش کنید',
  merklePendingCompaction: 'در انتظار فشرده‌سازی ۱۵ دقیقه‌ای C2SP',
  signatureLabel: 'امضا',
  signatureValid: 'Ed25519 معتبر',
  signatureMissingKey: 'کلید عمومی در دسترس نیست',
  signatureInvalid: 'Ed25519 نامعتبر',
  modelLabel: 'مدل',
  modelMatched: 'منطبق',
  modelMismatch: 'عدم تطابق',
  silentSwapDetected: 'تعویض پنهانی مدل شناسایی شد',
  merkleLabel: 'مرکل',
  merkleCompacted: 'ثبت‌شده در درخت',
  merklePending: 'در انتظار فشرده‌سازی ۱۵ دقیقه‌ای',
  zdrLabel: 'حریم خصوصی (ZDR)',
  zdrEnforced: 'اجراشده (:zdr)',
  zdrModelPolicy: 'سیاست کلی مدل: zdr (اجباری برای این درخواست نبوده)',
  logsNoTrain: 'ثبت گزارش بدون آموزش',
  nonZdrStandard: 'استاندارد (غیر ZDR)',
  latencyUnit: 'ms',
  totalSuffix: 'کل',
  ttftSuffix: 'TTFT',
  issuedAt: 'زمان صدور',
  modelRequested: 'مدل درخواستی',
  modelServed: 'مدل پاسخ‌دهنده',
  upstreamProvider: 'ارائه‌دهنده بالادستی',
  latency: 'تأخیر',
  tokens: 'توکن‌ها',
  promptSuffix: 'ورودی',
  completionSuffix: 'خروجی',
  proofTier: 'سطح اثبات',
  quotaSource: 'منبع سهمیه',
  failover: 'جایگزینی خودکار',
  signingKeyId: 'شناسه کلید امضا',
  requestSha256: 'هش SHA-256 درخواست',
  responseSha256: 'هش SHA-256 پاسخ',
  ed25519Signature: 'امضای Ed25519',
  technicalProofToggle: 'جزئیات فنی اثبات',
  verifyOfflinePrefix: 'راستی‌آزمایی مستقل و آفلاین با دستور',
  verifyOfflineMiddle: 'با استفاده از کلیدهای عمومی از نشانی',
  verifyOfflineFailed: 'بررسی اثبات مرکل ناموفق بود.',
};

const AR_COPY: ReceiptPermalinkCopy = {
  backToVerifier: 'العودة إلى مركز التحقق',
  invalidIdTitle: 'معرّف الإيصال غير صالح',
  invalidIdDescBefore: 'تتبع معرّفات إيصالات وايرسيل التنسيق',
  invalidIdDescAfter: '. تحقق من الرابط وأعد المحاولة من مركز التحقق.',
  validFormatNotFound: 'تنسيق صالح · غير موجود في سجل الإيصالات',
  notFoundDescBefore:
    'تنسيق معرّف الإيصال صحيح، لكن لا يوجد سجل محفوظ حالياً. تستخدم طلبات البوابة عيّنة ١٪ افتراضياً ما لم يتم التفعيل عبر',
  notFoundDescAfter: '، وتنتهي صلاحية السجلات المحفوظة بعد 7 أيام.',
  openVerifyLedger: 'فتح سجل التحقق',
  verifyInBrowser: 'التحقق في المتصفح',
  copyPermalink: 'نسخ الرابط الدائم',
  copyInspectLink: 'نسخ رابط الفحص',
  copyCli: 'نسخ أمر الطرفية',
  copied: 'تم النسخ',
  browserSigValid: 'توقيع Ed25519 صالح في المتصفح',
  browserSigValidModelMismatch: 'التوقيع صالح · عدم تطابق النموذج',
  browserSigInvalid: 'فشل التحقق التشفيري في المتصفح.',
  merkleVerified: 'تم التحقق من إثبات ميركل',
  merklePendingLag: 'نقطة التحقق قيد التحديث — أعد المحاولة بعد قليل',
  merklePendingCompaction: 'بانتظار ضغط C2SP كل 15 دقيقة',
  signatureLabel: 'التوقيع',
  signatureValid: 'Ed25519 صالح',
  signatureMissingKey: 'المفتاح العام غير متاح',
  signatureInvalid: 'Ed25519 غير صالح',
  modelLabel: 'النموذج',
  modelMatched: 'مطابق',
  modelMismatch: 'غير مطابق',
  silentSwapDetected: 'تم اكتشاف تبديل صامت للنموذج',
  merkleLabel: 'ميركل',
  merkleCompacted: 'مُدرج في السجل',
  merklePending: 'بانتظار الضغط (15 دقيقة)',
  zdrLabel: 'الخصوصية (ZDR)',
  zdrEnforced: 'مُطبّق (:zdr)',
  zdrModelPolicy: 'سياسة النموذج: zdr (غير مفروض لهذا الطلب)',
  logsNoTrain: 'سجلات بدون تدريب',
  nonZdrStandard: 'قياسي (غير ZDR)',
  latencyUnit: 'ms',
  totalSuffix: 'الإجمالي',
  ttftSuffix: 'TTFT',
  issuedAt: 'وقت الإصدار',
  modelRequested: 'النموذج المطلوب',
  modelServed: 'النموذج المُجيب',
  upstreamProvider: 'المزوّد الأعلى',
  latency: 'الكمون',
  tokens: 'الرموز',
  promptSuffix: 'إدخال',
  completionSuffix: 'إخراج',
  proofTier: 'مستوى الإثبات',
  quotaSource: 'مصدر الحصة',
  failover: 'التحويل الاحتياطي',
  signingKeyId: 'معرّف مفتاح التوقيع',
  requestSha256: 'تجزئة SHA-256 للطلب',
  responseSha256: 'تجزئة SHA-256 للاستجابة',
  ed25519Signature: 'توقيع Ed25519',
  technicalProofToggle: 'الإثبات التقني',
  verifyOfflinePrefix: 'تحقّق بشكل مستقل دون اتصال عبر',
  verifyOfflineMiddle: 'باستخدام المفاتيح العامة من',
  verifyOfflineFailed: 'فشل التحقق من إثبات ميركل.',
};

export function getReceiptPermalinkCopy(locale: Locale = 'en'): ReceiptPermalinkCopy {
  if (locale === 'fa') return FA_COPY;
  if (locale === 'ar') return AR_COPY;
  return EN_COPY;
}
