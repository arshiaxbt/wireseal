// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from './types';

// Recovery must work even when the current language bundle cannot be downloaded.
export const RELOAD_PAGE: Record<Locale, string> = {
  en: 'Reload page',
  ar: 'إعادة تحميل الصفحة',
  de: 'Seite neu laden',
  es: 'Recargar página',
  fa: 'بارگذاری دوبارهٔ صفحه',
  fr: 'Recharger la page',
  ja: 'ページを再読み込み',
  ko: '페이지 새로고침',
  pt: 'Recarregar página',
  ru: 'Обновить страницу',
  tr: 'Sayfayı yenile',
  zh: '重新加载页面',
};

// Keep boundary copy available independently of AppProviders and locale imports.
export const BOUNDARY_COPY: Record<Locale, readonly [title: string, detail: string, chunk: string, retry: string, back: string]> = {
  en: [
    'Something went wrong', 'Try again or return to Models.',
    'A page file failed to load. Reload to try again.',
    'Try Again', 'Back to Models',
  ],
  ar: [
    'حدث خطأ', 'حاول مرة أخرى أو ارجع إلى النماذج.',
    'تعذّر تحميل أحد ملفات الصفحة. أعد تحميل الصفحة للمحاولة مجددًا.',
    'حاول مرة أخرى', 'العودة إلى النماذج',
  ],
  de: [
    'Etwas ist schiefgegangen', 'Versuche es erneut oder kehre zu den Modellen zurück.',
    'Eine Datei konnte nicht geladen werden. Lade die Seite erneut.',
    'Erneut versuchen', 'Zurück zu den Modellen',
  ],
  es: [
    'Algo salió mal', 'Vuelve a intentarlo o regresa a Modelos.',
    'No se pudo cargar un archivo. Recarga la página para volver a intentarlo.',
    'Volver a intentar', 'Volver a Modelos',
  ],
  fa: [
    'خطایی رخ داد', 'دوباره تلاش کنید یا به مدل‌ها برگردید.',
    'یکی از فایل‌های صفحه بارگیری نشد. صفحه را دوباره بارگذاری کنید.',
    'تلاش دوباره', 'بازگشت به مدل‌ها',
  ],
  fr: [
    'Une erreur est survenue', 'Réessayez ou revenez aux modèles.',
    'Un fichier n’a pas pu être chargé. Rechargez la page pour réessayer.',
    'Réessayer', 'Retour aux modèles',
  ],
  ja: [
    'エラーが発生しました', 'もう一度試すか、モデル一覧に戻ってください。',
    '一部のファイルを読み込めませんでした。ページを再読み込みしてください。',
    '再試行', 'モデル一覧に戻る',
  ],
  ko: [
    '오류가 발생했습니다', '다시 시도하거나 모델 목록으로 돌아가세요.',
    '페이지 파일을 불러오지 못했습니다. 페이지를 새로고침하세요.',
    '다시 시도', '모델 목록으로',
  ],
  pt: [
    'Algo deu errado', 'Tente novamente ou volte para Modelos.',
    'Não foi possível carregar um arquivo. Recarregue a página para tentar novamente.',
    'Tentar novamente', 'Voltar para Modelos',
  ],
  ru: [
    'Произошла ошибка', 'Попробуйте ещё раз или вернитесь к списку моделей.',
    'Не удалось загрузить файл. Обновите страницу, чтобы повторить попытку.',
    'Повторить', 'К моделям',
  ],
  tr: [
    'Bir hata oluştu', 'Yeniden deneyin veya modellere dönün.',
    'Bir sayfa dosyası yüklenemedi. Yeniden denemek için sayfayı yenileyin.',
    'Tekrar dene', 'Modellere dön',
  ],
  zh: [
    '出了点问题', '请重试或返回模型列表。',
    '页面文件加载失败。请重新加载页面后再试。',
    '重试', '返回模型列表',
  ],
};
